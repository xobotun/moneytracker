import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  BERLIN,
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { momentFromWallSeconds, wallOf } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { leavingRefs, planCommit } from '@/import/commitPlan'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import { missingRef } from '@/import/moneylover/review'
import type { MoneyLoverLineView } from '@/import/moneylover/types'
import { ML_ACCOUNTS, ML_CATEGORIES, ML_BANK_LINES } from '@/import/moneylover/__tests__/mlWorld'
import type { LineChoice, MoneyLoverMode, ReviewLine } from '@/import/types'
import { seedTag } from '@/sync/__tests__/helpers'
import { useAccountsStore } from '../accounts'
import { ML_NOT_COMBINED, useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)
// The bank's planner, spied on as it is (M3): it must be given the bank's half of the review only.
vi.mock('@/import/commitPlan', async (original) => {
  const m = await original<typeof import('@/import/commitPlan')>()
  return { ...m, planCommit: vi.fn(m.planCommit), leavingRefs: vi.fn(m.leavingRefs) }
})

// The import store over MoneyLover exports (moneylover build plan, Task 19; store contract G1–G4,
// G6, G12–G14, G17): what it reads, how it builds the review and how one Import commits the bank's
// and MoneyLover's lines. The device is in Berlin (the harness); a MoneyLover line is its date at
// 12:00 UTC whatever the zone. Every export, row and amount is made up.

let h: ImportHarness
/** A second tab's stores, disposed before the harness closes the databases. */
let other: { dispose(): void } | null = null
beforeEach(async () => {
  h = await setupImportHarness()
})
afterEach(async () => {
  other?.dispose()
  other = null
  setActivePinia(h.pinia)
  await teardownImportHarness(h)
})

type MlLine = ReviewLine & { ml: MoneyLoverLineView }

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
/** A MoneyLover row in EUR, `date` as the export writes it ('DD/MM/YYYY'). */
const mlRow = (
  id: number,
  note: string,
  amount: string,
  category: string,
  account: string,
  date: string,
) => `${id},${note},${amount},${category},${account},EUR,${date},,false`
const mlCsv = (...rows: string[]) => [HEADER, ...rows].join('\n') + '\n'
const partOf = (account: string) => `moneylover-csv|${account}|EUR|`

/** Live rules, as a device that answered them before holds them. */
async function rules(...list: ImportRuleInput[]) {
  h.tick()
  const stamp = new Date().toISOString()
  await held.db!.transaction((tx) => held.importRules!.saveIn(tx, list, stamp))
}
const accountRule = (account: string, id: ShortId, mode: MoneyLoverMode) =>
  moneyLoverPartRule(partOf(account), { account_id: id, mode }, [])
const categoryRule = (name: string, id: ShortId | null): ImportRuleInput => ({
  source: 'moneylover-csv',
  account_id: null,
  pattern: { type: 'ml_category', name },
  outcome: id === null ? {} : { category_id: id },
})

/** "Main card" augments Revolut EUR, "Wallet" adds to Cash EUR; Groceries and Household mapped. */
async function answered() {
  await rules(
    accountRule('Main card', h.ids.revolut, 'augment'),
    accountRule('Wallet', h.ids.cash, 'add'),
    categoryRule('Groceries', h.ids.groceries),
    categoryRule('Household', h.ids.household),
  )
}

/** Stages a MoneyLover export; resolves its file as the store lists it. */
const dropExport = (text: string, name = 'moneylover.csv') => h.drop(text, name)

/** A bank CSV of Revolut EUR's Current, staged and answered. */
async function dropBank(...rows: string[]) {
  const file = await h.drop(csv(...rows), `bank-${rows.length}-${Date.now()}.csv`)
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  return file
}

const mlLines = (): MlLine[] =>
  (h.store.review?.lines ?? []).filter((l): l is MlLine => l.ml !== undefined)
const bankLines = () => (h.store.review?.lines ?? []).filter((l) => l.ml === undefined)
/** The MoneyLover review line of the export row whose note is `note`. */
function mlLine(note: string): MlLine {
  const staged = h.store.moneyloverStaged.find((l) => l.line.text === note)
  if (staged === undefined) throw new Error(`no MoneyLover line "${note}" is staged`)
  const line = mlLines().find((l) => l.refs.includes(staged.ref))
  if (line === undefined) throw new Error(`no review line shows "${note}"`)
  return line
}
const liveRows = () => held.transactions!.list()
const rowOf = async (id: UUID) => (await held.transactions!.findById(id))!
const stagedChoice = async (ref: string): Promise<LineChoice | null> =>
  (await held.staging!.lines()).find((l) => l.ref === ref)?.choice ?? null

describe('Task 19 decision table', () => {
  it('MLOVER-06.2 the bank review over a review with a MoneyLover file equals the bank review without it', async () => {
    await answered()
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household)
    const bank = await dropBank(
      cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'),
      cardPayment('Lidl', '2026-11-12 10:00:00', '-12.34'),
    )
    const lines = h.store.review!.lines
    const counts = { ...h.store.review!.counts }
    const staged = h.store.staged
    const file = h.store.files.find((f) => f.id === bank.id)

    await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(3, 'Weekly shop', '-31.20', 'Groceries', 'Main card', '09/11/2026'),
      ),
    )

    expect(mlLines()).toHaveLength(3)
    expect(bankLines()).toEqual(lines)
    expect(h.store.staged).toEqual(staged)
    expect(h.store.files.find((f) => f.id === bank.id)).toEqual(file)
    // The counts gain the MoneyLover lines that do not wait folded, and nothing else.
    const added = { ...counts }
    for (const l of mlLines()) if (l.ml.fold === null) added[l.group] += 1
    expect(h.store.review!.counts).toEqual(added)
  })

  it('MLOVER-06.2 a MoneyLover export is staged apart: its lines in moneyloverStaged, none in staged', async () => {
    await answered()
    await dropBank(cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'))
    const ml = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
    )
    expect(h.store.staged.map((l) => l.line.source)).toEqual(['revolut-csv'])
    expect(h.store.moneyloverStaged.map((l) => [l.file_id, l.line.text])).toEqual([
      [ml.id, 'Bus'],
      [ml.id, 'Tram'],
    ])
  })

  it('MLOVER-06.2 only a staged statement line of the account, not dropped, within three days folds a MoneyLover line', async () => {
    await answered()
    await rules(accountRule('Joint', h.ids.joint, 'augment'))
    // A row for every line, so none waits for having no row (M14): only a statement line folds one.
    await h.typed(-800, '2026-11-12 12:00:00', h.ids.household)
    const far = await h.typed(-500, '2026-11-13 12:00:00', h.ids.household)
    const dropped = await h.typed(-700, '2026-11-20 12:00:00', h.ids.household)
    const joint = await h.typed(-400, '2026-11-09 12:00:00', h.ids.household, {
      account_id__from: h.ids.joint,
    })
    await dropBank(
      cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'),
      row({
        Description: 'Kiosk',
        'Started Date': '2026-11-20 14:00:00',
        'Completed Date': '',
        Amount: '-5.00',
        State: 'REVERTED',
        Balance: '',
      }),
    )
    await dropExport(
      mlCsv(
        mlRow(1, 'Ink', '-8.00', 'Household', 'Main card', '12/11/2026'),
        mlRow(2, 'Paper', '-5.00', 'Household', 'Main card', '13/11/2026'),
        mlRow(3, 'Stamps', '-7.00', 'Household', 'Main card', '20/11/2026'),
        mlRow(4, 'Pens', '-4.00', 'Household', 'Joint', '09/11/2026'),
      ),
    )
    // Three days after the REWE line: folded, though its row is there.
    expect(mlLine('Ink').ml).toMatchObject({ fold: 'waits_for_statement', outcome: null })
    expect(mlLine('Paper').ml.outcome).toMatchObject({ kind: 'augment', transaction_id: far.id })
    expect(mlLine('Stamps').ml.outcome).toMatchObject({
      kind: 'augment',
      transaction_id: dropped.id,
    })
    expect(mlLine('Pens').ml.outcome).toMatchObject({ kind: 'augment', transaction_id: joint.id })
  })

  it('MLOVER-06.2 both accounts of a staged pair fold their MoneyLover lines, and a statement day is read in the home zone', async () => {
    await answered()
    await rules(accountRule('Savings', h.ids.rainy, 'augment'))
    // A row for every line, so none waits for having no row (M14).
    await h.typed(-300, '2026-11-08 12:00:00', h.ids.household)
    await h.typed(-400, '2026-11-08 12:00:00', h.ids.household, { account_id__from: h.ids.rainy })
    await h.typed(-600, '2026-11-13 12:00:00', h.ids.household)
    const pocketMove = (product: string, amount: string) =>
      row({
        Type: 'Transfer',
        Product: product,
        Description: 'To EUR Rainy day',
        'Started Date': '2026-11-05 09:00:00',
        'Completed Date': '2026-11-05 09:00:00',
        Amount: amount,
      })
    const bank = await h.drop(
      csv(
        pocketMove('Current', '-200.00'),
        pocketMove('Deposit', '200.00'),
        // 00:30 in Berlin (the home zone) on 10 Nov: still 9 Nov in UTC.
        cardPayment('Kiosk', '2026-11-10 00:30:00', '-5.00'),
      ),
    )
    await h.store.answerPart(bank.id, CURRENT_PART, { account_id: h.ids.revolut })
    await h.store.answerPart(bank.id, 'revolut-csv|Deposit|EUR|Rainy day', {
      account_id: h.ids.rainy,
    })
    expect(bankLines().find((l) => l.refs.length === 2)).toBeDefined() // the pocket move, one pair
    await dropExport(
      mlCsv(
        mlRow(1, 'Cards', '-3.00', 'Household', 'Main card', '08/11/2026'),
        mlRow(2, 'Fee', '-4.00', 'Household', 'Savings', '08/11/2026'),
        mlRow(3, 'Lunch', '-6.00', 'Household', 'Main card', '13/11/2026'),
      ),
    )
    expect(['Cards', 'Fee', 'Lunch'].map((n) => mlLine(n).ml.fold)).toEqual([
      'waits_for_statement',
      'waits_for_statement',
      'waits_for_statement',
    ])
  })

  it('MLOVER-06.2 a staged statement line recorded before folds no MoneyLover line', async () => {
    await answered()
    await dropBank(cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const made = (await liveRows()).find((t) => t.amount__from.value === 3120)!
    // The same statement line again, with a line three weeks later: seen before, and waiting.
    await dropBank(
      cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'),
      cardPayment('Lidl', '2026-11-30 10:00:00', '-12.34'),
    )
    expect(
      bankLines()
        .map((l) => l.group)
        .sort(),
    ).toEqual(['seen', 'waits'])
    await dropExport(
      mlCsv(mlRow(1, 'Weekly shop', '-31.20', 'Groceries', 'Main card', '09/11/2026')),
    )
    expect(mlLine('Weekly shop').ml).toMatchObject({
      fold: null,
      outcome: { kind: 'augment', transaction_id: made.id },
    })
  })

  it('MLOVER-06.7 the held review joins the MoneyLover lines after the bank lines, and the bank holds still refuse a row taken twice', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-09 18:00:00', h.ids.household)
    await dropBank(
      cardPayment('Lidl', '2026-11-09 18:00:00', '-12.40'),
      cardPayment('Kiosk', '2026-11-11 10:00:00', '-5.00'),
    )
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    const lines = h.store.review!.lines
    expect(lines.map((l) => l.ml !== undefined)).toEqual([false, false, true])
    const adds = bankLines().find((l) => l.group === 'adds')!
    const other = bankLines().find((l) => l.group === 'waits')!
    expect(adds.proposal).toMatchObject({ action: 'add', transaction_id: typed.id })
    await expect(
      h.store.decide(other.ref, { kind: 'pick', transaction_id: typed.id }),
    ).rejects.toMatchObject({ name: 'RowTakenTwiceError' })
  })

  it('MLOVER-06.2 a choice on a MoneyLover line is in the held review at once, before the review is built again', async () => {
    await answered()
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    const ref = mlLine('Bus').ref
    await h.store.decide(ref, { kind: 'ignore' }, { later: true })
    // Patched, not built: the held snapshot's MoneyLover line holds the choice already.
    expect(h.store.moneyloverStaged[0]!.choice).toMatchObject({ decision: { kind: 'ignore' } })
    await h.store.settled()
    expect(mlLine('Bus').ml.outcome).toMatchObject({ kind: 'skip' })
    expect(await stagedChoice(ref)).toMatchObject({ decision: { kind: 'ignore' }, ticked: true })
  })

  it('MLOVER-02.6 an Add account counts the rows it will create, an unticked line too, and those waiting for a category apart; a tick is written to its staged line', async () => {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
        // No category answered: it waits, no Import creates it yet, but the Add will create it.
        mlRow(3, 'Flowers', '-8.00', 'Gifts', 'Wallet', '06/11/2026'),
      ),
    )
    const wallet = () => h.store.moneyloverParts.find((p) => p.key === partOf('Wallet'))!
    expect(wallet().add_count).toBe(3)
    expect(wallet().add_need_category).toBe(1)
    const ref = mlLine('Bus').ref
    await h.store.setTicked([ref], false)
    expect(mlLine('Bus').ticked).toBe(false)
    expect(await stagedChoice(ref)).toMatchObject({ ticked: false })
    // Import all as is still takes the unticked new row: the count says so.
    expect(wallet().add_count).toBe(3)
    await h.store.load()
    expect(wallet().add_count).toBe(3)
    const result = await h.store.importAllAsIs()
    expect(result.created).toBe(2)
  })

  it('MLOVER-06.2 Import all as is takes the bank and the MoneyLover lines in one Import', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household)
    await dropBank(cardPayment('REWE.de', '2026-11-20 10:00:00', '-31.20'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    const result = await h.store.importAllAsIs()
    expect(result).toMatchObject({
      lines: 3,
      files: 2,
      created: 2,
      added: 0,
      ml_added: 1,
      still_waiting: 0,
    })
    const rows = await liveRows()
    expect((await rowOf(typed.id)).description__user).toBe('Bakery')
    expect(rows.filter((t) => t.account_id__from === h.ids.cash)).toHaveLength(1)
    expect(rows.filter((t) => t.amount__from.value === 3120)).toHaveLength(1)
    // One stamp: the bank's line and MoneyLover's two are one Import, the one Undo takes.
    const stamps = (await held.importLines!.ofSource('moneylover-csv'))
      .concat(await held.importLines!.ofSource('revolut-csv'))
      .flatMap((l) => (l.decision as { records: { at: string }[] }).records.map((r) => r.at))
    expect(new Set(stamps)).toEqual(new Set([result.stamp]))
    expect(h.store.undoStamp).toBe(result.stamp)
    expect(h.store.staged).toEqual([])
    expect(h.store.moneyloverStaged).toEqual([])
  })

  it('MLOVER-06.2 a MoneyLover line on a row a bank line writes in the same Import waits for the next review', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household)
    // A bank line a week away, picked onto that row: outside the fold window.
    await dropBank(cardPayment('Lidl', '2026-11-10 10:00:00', '-12.40'))
    await h.store.decide(bankLines()[0]!.ref, { kind: 'pick', transaction_id: typed.id })
    await dropExport(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    expect(mlLine('Bakery').ml.outcome).toMatchObject({ kind: 'augment', transaction_id: typed.id })
    await h.store.importAllAsIs()
    // The bank's pick took the row (its time is the bank's now); MoneyLover's line wrote nothing on
    // it and stays in the review, for the next build to meet the row as the bank left it.
    const after = await rowOf(typed.id)
    expect(wallOf(after.transaction_at).day).toBe('2026-11-10')
    expect(after.description__user).toBeNull()
    expect(h.store.moneyloverStaged.map((l) => l.line.text)).toEqual(['Bakery'])
    expect(await held.importLines!.ofSource('moneylover-csv')).toEqual([])
    expect(mlLine('Bakery').refs).toHaveLength(1)
  })

  it('MLOVER-06.2 the file list shows a MoneyLover export with its lines and its accounts, no parts', async () => {
    await answered()
    const bank = await dropBank(cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'))
    const ml = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
        mlRow(3, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
      ),
    )
    expect(h.store.files.map((f) => f.id)).toEqual([bank.id, ml.id])
    expect(h.store.files[1]).toMatchObject({
      format: 'moneylover-csv',
      lines: 3,
      parts: [],
      ml_accounts: 2,
      missing_pockets: [],
      zone_note: null,
    })
    expect(h.store.files[0]!.ml_accounts).toBeUndefined()
    expect(h.store.moneyloverParts.map((p) => [p.key, p.answer_source])).toEqual([
      [partOf('Wallet'), 'rule'],
      [partOf('Main card'), 'rule'],
    ])
  })

  it('MLOVER-01.3 Discard takes the MoneyLover lines and ml_missing out with the rest', async () => {
    await answered()
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    await held.staging!.setValue('ml_missing', { 'x:missing-y': { ticked: true } })
    await h.store.discard()
    expect(await held.staging!.value('ml_missing')).toBeNull()
    expect(h.store.moneyloverStaged).toEqual([])
    expect(h.store.files).toEqual([])
  })

  it('MLOVER-06.2 Combine and Split up refuse a MoneyLover line in plain words, writing nothing; a bulk edit leaves it as it is', async () => {
    await answered()
    await dropBank(cardPayment('Lidl', '2026-11-20 10:00:00', '-12.34'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
    )
    const bus = mlLine('Bus').ref
    const tram = mlLine('Tram').ref
    const before = await held.staging!.lines()
    await expect(h.store.combine([bus, tram])).rejects.toThrow(ML_NOT_COMBINED)
    await expect(h.store.combine([bankLines()[0]!.ref, bus])).rejects.toThrow(ML_NOT_COMBINED)
    await expect(h.store.uncombine(bus)).rejects.toThrow(ML_NOT_COMBINED)
    const result = await h.store.bulkEdit([bus, tram], { category: h.ids.groceries })
    expect(result).toMatchObject({ changed: 0, skipped: { not_own: 2 } })
    expect(await held.staging!.lines()).toEqual(before)
  })

  it('MLOVER-06.2 the bank planner reads no MoneyLover line: an augment has no draft of its own, an Add line its row, and its note gives no text rule and no followers', async () => {
    await answered()
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household)
    // A bank line of the Add line's text, with no category of its own: it would follow a choice.
    await dropBank(cardPayment('Bus', '2026-11-20 10:00:00', '-2.40'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    const augment = mlLine('Bakery')
    expect(h.store.draftInputOf(augment.ref)).toBeNull()
    expect(h.store.feeSlotsOf(augment.ref)).toEqual([])
    const add = mlLine('Bus')
    const proposal = add.proposal
    if (proposal?.action !== 'create') throw new Error('the Bus line proposes no row')
    expect(h.store.draftInputOf(add.ref)).toEqual(proposal.input)
    const edit = h.editOf(add, h.ids.groceries)
    expect(h.store.followersOf(add.ref, edit)).toBe(0)
    await h.store.keep(add.ref, edit, { always: true })
    const staged = (await held.staging!.value<ImportRuleInput[]>('rules')) ?? []
    expect(staged.filter((r) => r.pattern.type === 'text')).toEqual([])
  })

  it('MLOVER-04.6 Import all as is takes no Add line the review leaves unticked: a row of the account two days away is not added twice', async () => {
    await answered()
    const typed = await h.typed(-240, '2026-11-06 12:00:00', h.ids.household, {
      account_id__from: h.ids.cash,
    })
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    expect(mlLine('Bus')).toMatchObject({ ticked: false, proposal: null })
    await h.store.importAllAsIs()
    const cash = (await liveRows()).filter((t) => t.account_id__from === h.ids.cash)
    expect(cash.map((t) => t.id)).toEqual([typed.id])
    expect(h.store.moneyloverStaged.map((l) => l.line.text)).toEqual(['Bus'])
  })

  it('MLOVER-02.2 an Add only pre-picked holds the account question; a pre-picked Augment or Ignore goes straight to the review', async () => {
    await rules(categoryRule('Household', h.ids.household))
    // Revolut EUR has statement lines recorded: its pre-pick is Augment.
    await dropBank(cardPayment('REWE.de', '2026-11-02 10:00:00', '-31.20'))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    await dropExport(
      mlCsv(
        mlRow(1, 'Paper', '-2.00', 'Household', 'Revolut EUR', '04/11/2026'),
        mlRow(2, 'Toys', '-9.00', 'Household', 'Old card', '04/11/2026'),
      ),
      'augment-ignore.csv',
    )
    expect(h.store.moneyloverParts.map((p) => [p.answer_source, p.answer])).toEqual([
      ['suggested', { account_id: h.ids.revolut, mode: 'augment' }],
      ['suggested', { ignore: true }],
    ])
    expect(h.store.phase).toBe('review')

    // Cash EUR is a cash account: its pre-pick is Add, which creates rows.
    await h.store.discard()
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Cash EUR', '04/11/2026')), 'add.csv')
    expect(h.store.moneyloverParts.map((p) => [p.answer_source, p.answer])).toEqual([
      ['suggested', { account_id: h.ids.cash, mode: 'add' }],
    ])
    expect(h.store.phase).toBe('accounts')
  })

  it('MLOVER-02.2 an Add answered by a rule or by Pavel goes to the review', async () => {
    await rules(categoryRule('Household', h.ids.household))
    const file = await dropExport(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Cash EUR', '04/11/2026')),
    )
    expect(h.store.phase).toBe('accounts')
    // Pavel's answer, staged on the file as the account question stages it.
    await held.staging!.updateFile(file.id, {
      answers: { [partOf('Cash EUR')]: { account_id: h.ids.cash, mode: 'add' } },
    })
    await h.store.load()
    expect(h.store.moneyloverParts[0]).toMatchObject({ answer_source: 'asked' })
    expect(h.store.phase).toBe('review')

    await held.staging!.updateFile(file.id, { answers: {} })
    await rules(accountRule('Cash EUR', h.ids.cash, 'add'))
    await h.store.load()
    expect(h.store.moneyloverParts[0]).toMatchObject({ answer_source: 'rule' })
    expect(h.store.phase).toBe('review')
  })
})

describe('the store contract gaps', () => {
  it('MLOVER-02.7 a MoneyLover account two rules answer differently keeps the page on the account question (G2)', async () => {
    await answered()
    await rules(accountRule('Wallet', h.ids.joint, 'augment'))
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    expect(h.store.moneyloverParts[0]).toMatchObject({ answer: null })
    expect(h.store.phase).toBe('accounts')
    expect(mlLine('Bus').ml.fold).toBe('account_asked')
  })

  it('MLOVER-07.1 a MoneyLover line within three days of a staged statement line of its account waits folded, and after the statement Import it matches the row it made', async () => {
    await answered()
    await dropBank(
      cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'),
      cardPayment('nahkauf', '2026-11-25 10:00:00', '-11.99'),
    )
    await dropExport(
      mlCsv(
        mlRow(1, 'Weekly shop', '-31.20', 'Groceries', 'Main card', '09/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(3, 'Snacks', '-11.99', 'Groceries', 'Main card', '26/11/2026'),
      ),
    )
    const shop = mlLine('Weekly shop')
    const snacks = mlLine('Snacks')
    expect(shop).toMatchObject({
      group: 'waits',
      reason: 'ml_folded',
      ticked: false,
      proposal: null,
    })
    expect([shop.ml.fold, snacks.ml.fold]).toEqual(['waits_for_statement', 'waits_for_statement'])
    expect([...h.store.foldedRefs].sort()).toEqual([...shop.refs, ...snacks.refs].sort())
    // A folded line counts as waiting nowhere (G3): only nahkauf, which lacks a category, is left.
    expect(h.store.allAsIsCounts).toMatchObject({ waitingLeft: 1, incompleteLeft: 1 })

    // A tick does not take a folded line, not even in the held review, and neither Import does.
    await h.store.setTicked(shop.refs, true)
    expect(mlLine('Weekly shop').ticked).toBe(false)
    await h.store.settled()
    expect(mlLine('Weekly shop').ticked).toBe(false)
    const result = await h.store.importAllAsIs()
    // The statement's REWE line is imported; nahkauf waits, and so does Snacks, folded beside it,
    // which is staged but not counted as waiting; Weekly shop, its statement imported, now
    // matches its row and is counted.
    expect(result.still_waiting).toBe(2)
    expect(h.store.foldedRefs).toEqual(new Set(snacks.refs))
    expect(await held.importLines!.ofSource('moneylover-csv')).toHaveLength(1) // the Bus line
    const made = (await liveRows()).find((t) => t.amount__from.value === 3120)!
    h.store.dismissResult()
    expect(mlLine('Weekly shop').ml).toMatchObject({
      fold: null,
      outcome: { kind: 'augment', transaction_id: made.id },
    })
    await h.store.importSelected()
    expect((await rowOf(made.id)).description__user).toBe('Weekly shop')
  })

  it('MLOVER-06.2 Ignore selected leaves a ticked MoneyLover line staged and ticked, recording nothing for it (G4)', async () => {
    await answered()
    await dropBank(cardPayment('Lidl', '2026-11-20 10:00:00', '-12.34'))
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    const bus = mlLine('Bus').ref
    await h.store.setTicked([bankLines()[0]!.ref, bus], true)
    await h.store.settled()
    expect(await h.store.ignoreSelected()).not.toBeNull()
    expect(await held.importLines!.ofSource('revolut-csv')).toMatchObject([{ state: 'skipped' }])
    expect(await held.importLines!.ofSource('moneylover-csv')).toEqual([])
    expect(mlLine('Bus').ticked).toBe(true)
    expect(await stagedChoice(bus)).toMatchObject({ ticked: true })
  })

  it('MLOVER-06.2 the result counts an augment that writes MoneyLover’s category as a row whose categories changed, apart from the bank’s adds (G17)', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household)
    await dropExport(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    const ref = mlLine('Bakery').ref
    // "Use MoneyLover's category", as the panel stores it.
    await held.staging!.updateChoices([
      { ref, update: (c) => ({ ...c, ml: { category: true }, ticked: true }) },
    ])
    await h.store.load()
    const result = await h.store.importAllAsIs()
    expect(result).toMatchObject({
      added: 0,
      added_parts: 0,
      ml_added: 1,
      ml_added_parts: 1,
      ml_matched: 0,
    })
    expect((await rowOf(typed.id)).categories.map((c) => c.category_id)).toEqual([h.ids.groceries])
  })
})

describe('missing lines (ml_missing)', () => {
  /**
   * Wallet's three rows imported by an Add export, then a newer export without the 4 Nov one, with
   * a row whose category is not answered yet (it waits, so the newer export stays in the review).
   */
  async function missingWorld() {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '04/11/2026'),
        mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
      ),
      'export-1.csv',
    )
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const tram = (await liveRows()).find((t) => t.amount__from.value === 300)!
    const line = (await held.importLines!.ofSource('moneylover-csv')).find(
      (l) => l.transaction_id === tram.id,
    )!
    const newer = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
        mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
        mlRow(4, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026'),
      ),
      'export-2.csv',
    )
    return { tram, ref: missingRef(newer.id, line.id) }
  }
  const lineOf = (ref: string) => mlLines().find((l) => l.ref === ref)!

  it('MLOVER-03.4 a missing line choice kept in ml_missing reaches its review line', async () => {
    const { ref } = await missingWorld()
    expect(lineOf(ref).ml.outcome).toBeNull() // asked, nothing chosen
    await held.staging!.setValue('ml_missing', {
      [ref]: { ml: { missing: 'delete' }, ticked: true },
    })
    await h.store.load()
    expect(lineOf(ref)).toMatchObject({ ticked: true, proposal: { action: 'delete' } })
    expect(lineOf(ref).ml.outcome).toMatchObject({ kind: 'missing', delete: true })
  })

  it('MLOVER-03.4 after the Import that takes a missing line, its choice leaves ml_missing', async () => {
    const { tram, ref } = await missingWorld()
    const otherChoice = { ticked: false }
    await held.staging!.setValue('ml_missing', {
      [ref]: { ml: { missing: 'delete' }, ticked: true },
      'elsewhere:missing-x': otherChoice,
    })
    await h.store.load()
    await h.store.importAllAsIs()
    expect(await held.transactions!.findById(tram.id)).toBeNull() // deleted
    expect(await held.staging!.value('ml_missing')).toEqual({ 'elsewhere:missing-x': otherChoice })
    // The lines seen before left with the Import; Flowers waits for its category.
    expect(h.store.moneyloverStaged.map((l) => l.line.text)).toEqual(['Flowers'])
  })

  it('MLOVER-10.1 Undo of the Import that deleted a missing line row brings the row back and asks about the line again, nothing chosen', async () => {
    const { tram, ref } = await missingWorld()
    await held.staging!.setValue('ml_missing', {
      [ref]: { ml: { missing: 'delete' }, ticked: true },
    })
    await h.store.load()
    const result = await h.store.importAllAsIs()
    expect(await held.transactions!.findById(tram.id)).toBeNull()
    await h.store.undoLast(result.stamp)
    expect(await rowOf(tram.id)).toMatchObject({ deleted_at_utc: null })
    expect(lineOf(ref)).toMatchObject({ ticked: false, proposal: null, group: 'waits' })
    expect(lineOf(ref).ml.outcome).toBeNull()
  })

  it('MLOVER-03.4 a missing line named as changed since stays named while it is shown (G13)', async () => {
    const { ref } = await missingWorld()
    expect(lineOf(ref).proposal).toBeNull()
    // Another tab chooses "Delete the row it made" while this tab shows the line undecided.
    await held.staging!.setValue('ml_missing', {
      [ref]: { ml: { missing: 'delete' }, ticked: true },
    })
    await h.store.importAllAsIs()
    expect(h.store.changedSince).toContain(ref)
    h.store.dismissResult()
    expect(lineOf(ref).proposal).toMatchObject({ action: 'delete' })
    expect(h.store.lineMark(ref)).toBe('changed_since')
  })
})

describe('both import orders', () => {
  it('MLOVER-07.5 MoneyLover first: a row Add made on a day, then the bank statement: its line adds to that date-only row and makes no second one', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'add'),
      categoryRule('Groceries', h.ids.groceries),
    )
    await dropExport(mlCsv(mlRow(1, 'Kiosk', '-9.99', 'Groceries', 'Main card', '05/11/2026')))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const added = (await liveRows()).find((t) => t.amount__from.value === 999)!
    expect(added.transaction_at_source).toBe('date')

    await dropBank(cardPayment('Kiosk 24', '2026-11-05 14:00:00', '-9.99'))
    expect(bankLines()[0]!.proposal).toMatchObject({ action: 'add', transaction_id: added.id })
    await h.store.importAllAsIs()
    const kiosk = (await liveRows()).filter((t) => t.amount__from.value === 999)
    expect(kiosk.map((t) => t.id)).toEqual([added.id])
    expect(kiosk[0]!.transaction_at_source).toBe('bank')
  })

  it('MLOVER-03.6 after that, a re-import of the export offers no amount update or delete of the row', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'add'),
      categoryRule('Groceries', h.ids.groceries),
    )
    await dropExport(mlCsv(mlRow(1, 'Kiosk', '-9.99', 'Groceries', 'Main card', '05/11/2026')))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const added = (await liveRows()).find((t) => t.amount__from.value === 999)!
    await dropBank(cardPayment('Kiosk 24', '2026-11-05 14:00:00', '-9.99'))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const held1 = await rowOf(added.id)

    // The row changed in MoneyLover: its amount is the bank's now, never MoneyLover's.
    await dropExport(
      mlCsv(mlRow(1, 'Kiosk', '-10.50', 'Groceries', 'Main card', '05/11/2026')),
      'changed.csv',
    )
    for (const l of mlLines()) {
      const o = l.ml.outcome
      expect(
        o?.kind === 'update' || o?.kind === 'augment' ? o.patch.amount__from : undefined,
      ).toBeUndefined()
      expect(l.ml.offers.some((x) => x.set.update_fields?.includes('amount'))).toBe(false)
    }
    await h.store.importAllAsIs()
    h.store.dismissResult()
    expect((await rowOf(added.id)).amount__from).toEqual(held1.amount__from)

    // The row gone from MoneyLover: nothing offers to delete it.
    await h.store.discard()
    await dropExport(
      mlCsv(
        mlRow(1, 'Paper', '-1.00', 'Groceries', 'Main card', '01/11/2026'),
        mlRow(2, 'Pens', '-2.00', 'Groceries', 'Main card', '10/11/2026'),
      ),
      'without.csv',
    )
    expect(mlLines().filter((l) => l.ml.missing_line !== null)).toEqual([])
    await h.store.importAllAsIs()
    expect(await held.transactions!.findById(added.id)).toMatchObject({ deleted_at_utc: null })
  })
})

describe('two tabs', () => {
  async function secondTab() {
    const pinia = createPinia()
    setActivePinia(pinia)
    const tab = useImportStore()
    await tab.load()
    other = {
      dispose: () => {
        for (const s of [
          tab,
          useTransactionsStore(pinia),
          useAccountsStore(pinia),
          useTagsStore(pinia),
        ])
          s.$dispose()
      },
    }
    setActivePinia(h.pinia)
    return tab
  }

  it('MLOVER-06.2 two tabs: a choice made in the other tab on a MoneyLover line is not lost', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    const ref = mlLine('Bakery').ref
    expect(mlLine('Bakery').ml.outcome).toMatchObject({ kind: 'augment' })
    const b = await secondTab()
    await b.decide(ref, { kind: 'ignore' })
    // This tab still shows the line adding MoneyLover's note; its tick write keeps the other tab's
    // choice, and its Import holds the line back as changed since.
    await h.store.setTicked([ref], true)
    expect(await stagedChoice(ref)).toMatchObject({ decision: { kind: 'ignore' }, ticked: true })
    await h.store.importAllAsIs()
    expect(h.store.changedSince).toContain(ref)
    expect((await rowOf(typed.id)).description__user).toBeNull()
    expect(await stagedChoice(ref)).toMatchObject({ decision: { kind: 'ignore' } })
    h.store.dismissResult()
    expect(mlLine('Bakery').ml.outcome).toMatchObject({ kind: 'skip' })
  })
})

describe('Undo', () => {
  /** The world of `mlWorld.ts` in the app's database, with ids; the bank's rows as the app holds them. */
  async function fixtureWorld() {
    const SEEDED = '2026-10-01T09:00:00.000Z'
    for (const a of Object.values(ML_ACCOUNTS)) {
      await held.db!.run(
        `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale, is_cash, colour, icon,
           created_at_utc, updated_at_utc)
         VALUES (?, ?, ?, 0, 2, ?, '#000000', '{"kind":"set","set":"pi","name":"wallet"}', ?, ?)`,
        [a.id, a.name, a.balance.currency, a.is_cash ? 1 : 0, SEEDED, SEEDED],
      )
    }
    for (const c of Object.values(ML_CATEGORIES)) {
      await seedTag(held.db!, {
        id: c.id,
        kind: 'category',
        name: c.name,
        created: SEEDED,
        updated: SEEDED,
      })
    }
    const main = ML_ACCOUNTS.main.id
    const eur = (cents: number) => moneyAmount(Math.abs(cents), 2, 'EUR')
    const rows: Transaction[] = []
    for (const b of ML_BANK_LINES) {
      h.tick()
      const atm = b.type === 'ATM'
      rows.push(
        await held.transactions!.create({
          account_id__from: main,
          account_id__to: atm ? ML_ACCOUNTS.wallet.id : null,
          amount__from: eur(b.amount),
          amount__to: eur(b.amount),
          transaction_at: momentFromWallSeconds(b.day, '12:00:00', BERLIN),
          transaction_at_source: 'bank',
          date_override: null,
          tags: [],
          categories: atm
            ? []
            : [
                {
                  category_id: ML_CATEGORIES.household.id,
                  amount__from: eur(b.amount),
                  amount__to: eur(b.amount),
                },
              ],
          location_lat: null,
          location_lon: null,
          location_id: null,
          description__user: b.day === '2026-11-02' && b.amount === -700 ? 'Bread and milk' : null,
        }),
      )
    }
    const c = ML_CATEGORIES
    await rules(
      accountRule('Main card', main, 'augment'),
      accountRule('Wallet', ML_ACCOUNTS.wallet.id, 'add'),
      accountRule('Kids wallet', ML_ACCOUNTS.kids.id, 'add'),
      moneyLoverPartRule(partOf('Old card'), { ignore: true }, []),
      moneyLoverPartRule('moneylover-csv|Travel card|USD|', { ignore: true }, []),
      categoryRule('Groceries', c.groceries.id),
      categoryRule('Eating out', c.eatingOut.id),
      categoryRule('Household', c.household.id),
      categoryRule('Garden', c.garden.id),
      categoryRule('Tools', c.tools.id),
      categoryRule('Transport', c.transport.id),
      categoryRule('Fees', c.fees.id),
      categoryRule('Money out', null),
      categoryRule('Money in', null),
    )
    await Promise.all([useAccountsStore(h.pinia).load(), useTagsStore(h.pinia).load()])
    return rows
  }
  const fixture = (name: string) =>
    readFileSync(join(__dirname, '../../import/moneylover/__tests__/fixtures', name), 'utf-8')
  /** What Undo must give back of each live row. */
  const shape = (t: Transaction) => ({
    id: t.id,
    from: t.account_id__from,
    to: t.account_id__to,
    amount: [t.amount__from, t.amount__to],
    at: t.transaction_at,
    note: t.description__user,
    auto: t.description__auto,
    parts: t.categories,
  })

  it('MLOVER-10.1 Import, then Undo, of a MoneyLover export over the fixture world', async () => {
    await fixtureWorld()
    await dropExport(fixture('export-1.csv'), 'export-1.csv')
    const before = (await liveRows()).map(shape)
    const staged = h.store.moneyloverStaged.length
    expect(staged).toBeGreaterThan(20)

    const result = await h.store.importAllAsIs()
    expect(result.created).toBeGreaterThan(0)
    expect(result.ml_added).toBeGreaterThan(0)
    const imported = await liveRows()
    expect(imported.map(shape)).not.toEqual(before)
    expect(imported.find((t) => t.description__user === 'Bakery')).toBeDefined()
    expect(await held.importLines!.ofSource('moneylover-csv')).not.toEqual([])

    expect(h.store.canUndo).toBe(true)
    await h.store.undoLast(result.stamp)
    expect((await liveRows()).map(shape)).toEqual(before)
    expect(await held.importLines!.ofSource('moneylover-csv')).toEqual([])
    expect(h.store.moneyloverStaged).toHaveLength(staged)
    expect(h.store.phase).toBe('review')
  })
})

describe('Task 19 test-writer: store-level journeys', () => {
  /** A fresh tab's store, as after a reload: it reads staging again. */
  async function reload() {
    const pinia = createPinia()
    setActivePinia(pinia)
    const tab = useImportStore()
    await tab.load()
    other = {
      dispose: () => {
        for (const s of [
          tab,
          useTransactionsStore(pinia),
          useAccountsStore(pinia),
          useTagsStore(pinia),
        ])
          s.$dispose()
      },
    }
    return tab
  }

  it('MLOVER-06.2 Import selected takes the ticked bank line and leaves an unticked MoneyLover line staged', async () => {
    await answered()
    await dropBank(cardPayment('REWE.de', '2026-11-20 10:00:00', '-31.20'))
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    const bank = h.store.staged.map((l) => l.ref)
    await h.store.setTicked(bank, true)
    await h.store.setTicked([mlLine('Bus').ref], false)
    await h.store.importSelected()
    expect(h.store.staged).toEqual([])
    expect(h.store.moneyloverStaged.map((l) => l.line.text)).toEqual(['Bus'])
    expect((await liveRows()).filter((t) => t.account_id__from === h.ids.cash)).toEqual([])
  })

  it('MLOVER-06.2 G3 a folded MoneyLover line is counted as waiting nowhere: not in the Import all counts, not left over after it', async () => {
    await answered()
    await dropBank(cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Weekly shop', '-31.20', 'Groceries', 'Main card', '09/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    expect(mlLine('Weekly shop').ml.fold).toBe('waits_for_statement')
    const folded = mlLine('Weekly shop').ref
    expect(h.store.foldedRefs.has(folded)).toBe(true)
    expect(h.store.foldedRefs.size).toBe(1)
    expect(h.store.allAsIsCounts.waitingLeft).toBe(0)
    // Take only the Wallet add: the statement line stays staged, the folded line is not "still waiting".
    await h.store.setTicked(
      h.store.staged.map((l) => l.ref),
      false,
    )
    const result = await h.store.importSelected()
    expect(result.still_waiting).toBe(1)
    expect(h.store.moneyloverStaged.map((l) => l.line.text)).toEqual(['Weekly shop'])
  })

  it('MLOVER-06.2 G3 the unfinished-import count over the bank lines never includes MoneyLover lines, folded or not', async () => {
    await answered()
    await dropBank(cardPayment('REWE.de', '2026-11-09 10:00:00', '-31.20'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Weekly shop', '-31.20', 'Groceries', 'Main card', '09/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    const { resumeOf } = await import('@/components/import/resume')
    expect(resumeOf(h.store.staged, '2026-11-28').waiting).toBe(1)
    const tab = await reload()
    expect(resumeOf(tab.staged, '2026-11-28').waiting).toBe(1)
    expect(tab.foldedRefs.size).toBe(1)
    expect(tab.allAsIsCounts.waitingLeft).toBe(0)
  })

  it('MLOVER-06.2 G14 a reload mid-review keeps every choice on a MoneyLover line, a tick and a decision', async () => {
    await answered()
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(3, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
    )
    const bakery = mlLine('Bakery').ref
    const bus = mlLine('Bus').ref
    const tram = mlLine('Tram').ref
    await h.store.decide(bakery, { kind: 'ignore' })
    await h.store.setTicked([bus], false)
    const ticks = (r: typeof h.store) =>
      Object.fromEntries(
        r.moneyloverStaged.map((l) => [
          l.line.text,
          r.review!.lines.find((x) => x.ref === l.ref)!.ticked,
        ]),
      )
    const decisions = async () =>
      Object.fromEntries(
        (await held.staging!.lines()).map((l) => [l.ref, l.choice?.decision ?? null]),
      )
    const before = { ticks: ticks(h.store), decisions: await decisions() }
    const tab = await reload()
    expect(ticks(tab)).toEqual(before.ticks)
    expect(await decisions()).toEqual(before.decisions)
    expect(tab.review!.lines.find((l) => l.ref === bakery)!.ml!.outcome).toMatchObject({
      kind: 'skip',
    })
    expect(tab.review!.lines.find((l) => l.ref === bus)!.ticked).toBe(false)
    expect(tab.review!.lines.find((l) => l.ref === tram)!.ticked).toBe(true)
    expect(tab.files.map((f) => f.parts)).toEqual([[]])
  })

  it('MLOVER-10.1 Import, then Undo, then the same export again: its lines come back and import once more with the same result', async () => {
    await answered()
    const text = mlCsv(
      mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
    )
    await dropExport(text)
    const first = await h.store.importAllAsIs()
    h.store.dismissResult()
    await h.store.undoLast(first.stamp)
    expect(await liveRows()).toEqual([])
    expect(h.store.moneyloverStaged).toHaveLength(2)
    // The same export dropped again adds nothing twice: the lines are the ones Undo restored.
    await dropExport(text)
    expect(h.store.moneyloverStaged).toHaveLength(2)
    expect(
      h.store.files.filter((f) => f.parts.length === 0 && f.lines > 0).length,
    ).toBeLessThanOrEqual(2)
    const again = await h.store.importAllAsIs()
    expect(again).toMatchObject({ created: 2 })
    expect((await liveRows()).filter((t) => t.account_id__from === h.ids.cash)).toHaveLength(2)
    expect(await held.importLines!.ofSource('moneylover-csv')).toHaveLength(2)
  })

  it('MLOVER-06.2 Remove file on a MoneyLover export takes its lines and its ml_missing, and the review has none left', async () => {
    await answered()
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.household)
    await dropBank(cardPayment('Lidl', '2026-11-20 10:00:00', '-12.34'))
    const ml = await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    const bankBefore = bankLines().map((l) => l.ref)
    await h.store.removeFile(ml.id)
    expect(h.store.moneyloverStaged).toEqual([])
    expect(h.store.files.map((f) => f.id)).not.toContain(ml.id)
    expect(mlLines()).toEqual([])
    expect(bankLines().map((l) => l.ref)).toEqual(bankBefore)
    expect((await held.staging!.lines()).filter((l) => l.file_id === ml.id)).toEqual([])
    const tab = await reload()
    expect(tab.moneyloverStaged).toEqual([])
    expect(tab.files).toHaveLength(1)
  })

  it('MLOVER-01.1 a Revolut CSV beside a MoneyLover export stays a Revolut file with its parts, never a MoneyLover one', async () => {
    await answered()
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    const bank = await dropBank(cardPayment('Lidl', '2026-11-20 10:00:00', '-12.34'))
    const view = h.store.files.find((f) => f.id === bank.id)!
    expect(view.parts.map((p) => p.key)).toEqual([CURRENT_PART])
    expect(h.store.staged.map((l) => l.line.source)).toEqual(['revolut-csv'])
    expect(h.store.moneyloverStaged.map((l) => l.line.source)).toEqual(['moneylover-csv'])
    expect(h.store.moneyloverParts.map((p) => p.key)).toEqual([partOf('Wallet')])
  })
})

describe('the newest export wins (fix round 1, R2)', () => {
  it('MLOVER-01.3 a newer export takes the older one’s lines out of the review, and a choice moves to the same line of the newer one', async () => {
    await answered()
    const older = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
      'old.csv',
    )
    await h.store.decide(mlLine('Bus').ref, { kind: 'ignore' })
    const newer = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
        mlRow(3, 'Taxi', '-9.00', 'Household', 'Wallet', '06/11/2026'),
      ),
      'new.csv',
    )
    expect(h.store.moneyloverStaged.every((l) => l.file_id === newer.id)).toBe(true)
    expect(h.store.moneyloverStaged.map((l) => l.line.text).sort()).toEqual(['Bus', 'Taxi', 'Tram'])
    expect(h.store.files.some((f) => f.id === older.id)).toBe(false)
    expect(mlLine('Bus').ml.outcome).toMatchObject({ kind: 'skip' })
    expect(mlLines().find((l) => l.refs.some((r) => r.startsWith(older.id)))).toBeUndefined()
  })
})

describe('the newest export wins: the paths it reaches (fix round 1, R2)', () => {
  it('MLOVER-01.3 the lines of an account the newer export lacks stay, with their export', async () => {
    await answered()
    const older = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
      ),
      'old.csv',
    )
    const newer = await dropExport(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')),
      'new.csv',
    )
    expect(h.store.moneyloverStaged.map((l) => [l.file_id, l.line.text])).toEqual([
      [older.id, 'Bakery'],
      [newer.id, 'Bus'],
    ])
    expect(h.store.files.map((f) => f.id)).toEqual([older.id, newer.id])
  })

  it('MLOVER-01.3 an older export an Import read stays on the device, out of the review', async () => {
    await answered()
    const older = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
      'old.csv',
    )
    await h.store.setTicked([mlLine('Tram').ref], false)
    await h.store.importSelected() // Bus only
    h.store.dismissResult()
    const newer = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
        mlRow(3, 'Taxi', '-9.00', 'Household', 'Wallet', '06/11/2026'),
      ),
      'new.csv',
    )
    expect(h.store.files.map((f) => f.id)).toEqual([newer.id])
    expect(h.store.deviceFiles.map((f) => f.id)).toContain(older.id)
    expect(mlLine('Bus').group).toBe('seen')
    expect(mlLine('Tram').ml.outcome).toMatchObject({ kind: 'create' })
  })

  it('MLOVER-01.3 two exports dropped at once: the later one wins, a bank statement beside them is untouched', async () => {
    await answered()
    const toFile = (text: string, name: string) => new File([text], name, { type: 'text/csv' })
    h.tick()
    await h.store.addFiles([
      toFile(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')), 'first.csv'),
      toFile(csv(cardPayment('REWE.de', '2026-11-20 10:00:00', '-31.20')), 'bank.csv'),
      toFile(
        mlCsv(
          mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
          mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
        ),
        'second.csv',
      ),
    ])
    expect(h.store.files.map((f) => f.name)).toEqual(['bank.csv', 'second.csv'])
    expect(h.store.staged.map((l) => l.line.text)).toEqual(['REWE.de'])
    const second = h.store.files[1]!.id
    expect(h.store.moneyloverStaged.map((l) => [l.file_id, l.line.text])).toEqual([
      [second, 'Bus'],
      [second, 'Tram'],
    ])
  })

  it('MLOVER-01.3 Undo of the Import of an older export after a newer one took its place adds no row twice', async () => {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
      'old.csv',
    )
    const first = await h.store.importAllAsIs()
    h.store.dismissResult()
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
        mlRow(3, 'Taxi', '-9.00', 'Household', 'Wallet', '06/11/2026'),
      ),
      'new.csv',
    )
    // The older export's lines come back with the Undo, beside the newer export's.
    await h.store.undoLast(first.stamp)
    expect(await liveRows()).toEqual([])
    await h.store.importAllAsIs()
    const rows = (await liveRows()).filter((t) => t.account_id__from === h.ids.cash)
    expect(rows.map((t) => t.amount__from.value).sort((a, b) => a - b)).toEqual([240, 300, 900])
  })

  it('MLOVER-01.3 three exports dropped at once: per account, only the newest that holds it keeps its lines', async () => {
    await answered()
    const toFile = (text: string, name: string) => new File([text], name, { type: 'text/csv' })
    h.tick()
    await h.store.addFiles([
      toFile(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')), 'a.csv'),
      toFile(
        mlCsv(
          mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
          mlRow(2, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        ),
        'b.csv',
      ),
      toFile(mlCsv(mlRow(2, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')), 'c.csv'),
    ])
    const nameOf = new Map(h.store.files.map((f) => [f.id as string, f.name]))
    expect(h.store.moneyloverStaged.map((l) => [nameOf.get(l.file_id), l.line.text])).toEqual([
      ['b.csv', 'Bus'],
      ['c.csv', 'Bakery'],
    ])
    expect([...nameOf.values()]).toEqual(['b.csv', 'c.csv'])
  })

  it('MLOVER-01.3 a second tab still showing the older export imports nothing of it', async () => {
    await answered()
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')), 'old.csv')
    const pinia = createPinia()
    setActivePinia(pinia)
    const b = useImportStore()
    await b.load()
    other = {
      dispose: () => {
        for (const s of [b, useTransactionsStore(pinia), useAccountsStore(pinia), useTagsStore(pinia)])
          s.$dispose()
      },
    }
    setActivePinia(h.pinia)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
      'new.csv',
    )
    // Tab B builds again at Import: the older export's line is no longer in the review, and the
    // newer one's, which tab B never showed, are held back as changed since.
    const result = await b.importAllAsIs()
    expect(result.lines).toBe(0)
    expect(await liveRows()).toEqual([])
    expect(await held.importLines!.ofSource('moneylover-csv')).toEqual([])
    expect(b.moneyloverStaged.map((l) => l.line.text)).toEqual(['Bus', 'Tram'])
  })
})

describe('fix round 1: what the result counts, ml_missing around the write, the bank half', () => {
  /** Wallet's Tram row imported by an Add export, then a newer export without it, its row's deletion chosen. */
  async function tramDeleteChosen() {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '04/11/2026'),
        mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
      ),
      'export-1.csv',
    )
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const tram = (await liveRows()).find((t) => t.amount__from.value === 300)!
    const line = (await held.importLines!.ofSource('moneylover-csv')).find(
      (l) => l.transaction_id === tram.id,
    )!
    const newer = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
        mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
        mlRow(4, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026'),
      ),
      'export-2.csv',
    )
    const ref = missingRef(newer.id, line.id)
    const choice: LineChoice = { ml: { missing: 'delete' }, ticked: true }
    await held.staging!.setValue('ml_missing', { [ref]: choice })
    await h.store.load()
    return { tram, ref, choice }
  }

  it('MLOVER-03.4 an Import that deletes a row no longer in MoneyLover counts it as deleted, never as a pending row completed (I1)', async () => {
    await tramDeleteChosen()
    const result = await h.store.importAllAsIs()
    expect(result).toMatchObject({ deleted: 1, completed: 0, created: 0 })
  })

  it('MATCH-12.7 a pending row a reverted bank line deletes still counts as completed, none as deleted', async () => {
    const unsettled = { 'Completed Date': '', Balance: '' }
    await dropBank(
      cardPayment('REWE.de', '2026-11-10 10:00:00', '-31.20', { State: 'PENDING', ...unsettled }),
    )
    expect((await h.store.importSelected()).created).toBe(1)
    h.store.dismissResult()
    const later = await dropBank(
      cardPayment('REWE.de', '2026-11-10 10:00:00', '-31.20', { State: 'REVERTED', ...unsettled }),
    )
    await h.store.setTicked([`${later.id}:0`], true)
    const result = await h.store.importSelected()
    expect(result).toMatchObject({ completed: 1, deleted: 0 })
    expect(await liveRows()).toEqual([])
  })

  it('MLOVER-03.4 a missing line choice that cannot be set aside imports nothing (M1)', async () => {
    const { tram, ref, choice } = await tramDeleteChosen()
    vi.spyOn(held.staging!, 'transaction').mockRejectedValueOnce(new Error('disk full'))
    await expect(h.store.importAllAsIs()).rejects.toThrow(/^Nothing was imported: .*disk full/)
    expect(await rowOf(tram.id)).toMatchObject({ deleted_at_utc: null })
    expect(await held.staging!.value('ml_missing')).toEqual({ [ref]: choice })
  })

  it('MLOVER-03.4 a missing line choice is set aside before the app is written, and put back when the write fails (M1)', async () => {
    const { tram, ref, choice } = await tramDeleteChosen()
    const write = vi
      .spyOn(held.transactions!, 'writePlannedBatch')
      .mockImplementationOnce(async () => {
        // Set aside already, before the app's database is written.
        expect(await held.staging!.value('ml_missing')).toBeNull()
        throw new Error('disk full')
      })
    await expect(h.store.importAllAsIs()).rejects.toThrow('disk full')
    expect(write).toHaveBeenCalled()
    expect(await rowOf(tram.id)).toMatchObject({ deleted_at_utc: null })
    expect(await held.staging!.value('ml_missing')).toEqual({ [ref]: choice })
  })

  it('MLOVER-06.2 the bank planner is given the bank half of the review and the bank refs only (M3)', async () => {
    await answered()
    await dropBank(cardPayment('REWE.de', '2026-11-20 10:00:00', '-31.20'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
    )
    vi.mocked(planCommit).mockClear()
    vi.mocked(leavingRefs).mockClear()
    await h.store.importAllAsIs()
    const [review, refs] = vi.mocked(planCommit).mock.calls[0]!
    expect(review.lines.map((l) => l.ml)).toEqual([undefined])
    expect(refs).toHaveLength(1)
    const [leavingReview] = vi.mocked(leavingRefs).mock.calls[0]!
    expect(leavingReview.lines.every((l) => l.ml === undefined)).toBe(true)
  })
})
