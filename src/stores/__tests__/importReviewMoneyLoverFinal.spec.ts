import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { moneyAmount } from '@/db/MoneyAmount'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import { ML_WORDS } from '@/import/moneylover/words'
import type { MoneyLoverLineView } from '@/import/moneylover/types'
import type { MoneyLoverMode, ReviewLine } from '@/import/types'
import { useAccountsStore } from '../accounts'
import { DecisionRefusedError, ML_OFFER_GONE, useImportStore } from '../importReview'
import { useTagsStore } from '../tags'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The final fix round of the MoneyLover import (MTKR-366): the store end to end over made-up
// exports. The device is in Berlin (the harness); every export, row and amount is invented.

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

/** A second tab: its own stores over the same two databases, loaded; the harness's stays active. */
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
  return { tab, pinia }
}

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

const mlLines = (): MlLine[] =>
  (h.store.review?.lines ?? []).filter((l): l is MlLine => l.ml !== undefined)
/** The refs of the staged MoneyLover lines whose note is `note`, in file order. */
const refsOf = (note: string) =>
  h.store.moneyloverStaged.filter((l) => l.line.text === note).map((l) => l.ref)
/** The MoneyLover review line of the (first) export row whose note is `note`. */
function mlLine(note: string): MlLine {
  const ref = refsOf(note)[0]
  if (ref === undefined) throw new Error(`no MoneyLover line "${note}" is staged`)
  const line = mlLines().find((l) => l.refs.includes(ref))
  if (line === undefined) throw new Error(`no review line shows "${note}"`)
  return line
}
const live = async (): Promise<Transaction[]> =>
  (await held.transactions!.list()).filter((t) => t.deleted_at_utc === null)
const rowOf = async (id: string) => (await held.transactions!.findById(id as never))!
const liveMlLines = async () =>
  (await held.importLines!.ofSource('moneylover-csv')).filter((l) => l.deleted_at_utc === null)

describe('a row left staged after an Import took another row of its key (MLOVER-03.2)', () => {
  it('MLOVER-03.2 MLOVER-05.7 the leftover of a contested grouping is a new row of its export: it never takes the line of the row the split recorded, and never rewrites the split', async () => {
    const { revolut, household, groceries } = h.ids
    await rules(
      accountRule('Main card', revolut, 'augment'),
      categoryRule('Household', household),
      categoryRule('Garden', groceries),
      categoryRule('Tools', household),
    )
    const row = await h.typed(-3000, '2026-11-05 14:00:00', household)
    await h.drop(
      mlCsv(
        mlRow(1, 'Hardware shop paint', '-18.00', 'Household', 'Main card', '05/11/2026'),
        mlRow(2, 'Hardware shop seeds', '-12.00', 'Garden', 'Main card', '05/11/2026'),
        mlRow(3, 'Hardware shop tools', '-12.00', 'Tools', 'Main card', '05/11/2026'),
      ),
      'ml.csv',
    )
    // Paint with seeds and paint with tools both make the 30.00: contested. Take paint and seeds.
    const seeds = refsOf('Hardware shop seeds')[0]!
    const offer = mlLine('Hardware shop paint').ml.offers.find(
      (o) => 'join' in o.set && o.refs.includes(seeds),
    )!
    await h.store.decideMoneyLover(offer)
    h.tick()
    await h.store.importSelected()
    const split = await rowOf(row.id)
    expect(split.description__user).toBe('Hardware shop paint; Hardware shop seeds')
    expect(split.categories).toHaveLength(2)

    // Tools stays staged: a row of its export of its own, not the seeds line seen again.
    const tools = mlLine('Hardware shop tools')
    expect(tools.recorded).toBeNull()
    expect(tools.ml.outcome).toBeNull()
    expect(tools.ml.fold).toBe('waits_for_statement')
    h.tick()
    await h.store.importAllAsIs()
    const after = await rowOf(row.id)
    expect(after.description__user).toBe('Hardware shop paint; Hardware shop seeds')
    expect(after.categories).toEqual(split.categories)
    expect((await liveMlLines()).map((l) => l.raw['Note']).sort()).toEqual([
      'Hardware shop paint',
      'Hardware shop seeds',
    ])
  })

  it('MLOVER-03.2 of two identical rows, the one left staged after the other was imported is added too, never seen as its twin', async () => {
    const { cash, groceries } = h.ids
    await rules(accountRule('Wallet', cash, 'add'), categoryRule('Groceries', groceries))
    await h.drop(
      mlCsv(
        mlRow(1, 'Coffee', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
        mlRow(2, 'Coffee', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
      ),
      'ml.csv',
    )
    const [first, second] = refsOf('Coffee')
    await h.store.setTicked([second!], false)
    h.tick()
    const r1 = await h.store.importSelected()
    expect(r1.created).toBe(1)
    // The second coffee is still a new row of the export: it is not the first one seen again.
    expect(h.store.moneyloverStaged.map((l) => l.ref)).toEqual([second])
    void first
    const left = mlLines().find((l) => l.refs.includes(second!))!
    expect(left.group).toBe('new')
    expect(left.ml.outcome?.kind).toBe('create')
    h.tick()
    const r2 = await h.store.importAllAsIs()
    expect(r2.created).toBe(1)
    const coffees = (await live()).filter((t) => t.description__user === 'Coffee')
    expect(coffees).toHaveLength(2)
    expect(new Set((await liveMlLines()).map((l) => l.occurrence))).toEqual(new Set([1, 2]))
  })
})

describe('"Changed in MoneyLover" ignored on a row an Add made (I1, MLOVER-03.5)', () => {
  const bus = (amount: string, date = '04/11/2026') =>
    mlRow(1, 'Bus', amount, 'Household', 'Wallet', date)
  const paper = mlRow(2, 'Paper', '-3.00', 'Household', 'Wallet', '11/11/2026')
  /** Wallet adds to Cash EUR; the bus row 2.40 is made by the first export's Import. */
  async function madeBus(): Promise<Transaction> {
    await rules(
      accountRule('Wallet', h.ids.cash, 'add'),
      categoryRule('Household', h.ids.household),
    )
    await h.drop(mlCsv(bus('-2.40'), paper), 'ml-1.csv')
    h.tick()
    await h.store.importAllAsIs()
    const made = (await live()).find((t) => t.description__user === 'Bus')!
    expect(made.amount__from.value).toBe(240)
    return made
  }
  /** The review lines that ask to delete a row (R14) or offer a stray row (R18). */
  const deleting = () => mlLines().filter((l) => l.reason === 'ml_missing')
  const busLines = async () =>
    (await liveMlLines())
      .filter((l) => l.raw['Note'] === 'Bus')
      .sort((a, b) => a.occurrence - b.occurrence || (a.state < b.state ? -1 : 1))

  /** Export 2 changes the bus from 2.40 to 2.80; Pavel ignores the change and imports. */
  async function ignoreChange() {
    await h.drop(mlCsv(bus('-2.80'), paper), 'ml-2.csv')
    const line = mlLine('Bus')
    expect(line.reason).toBe('ml_update')
    expect(line.why).toBe('Changed in MoneyLover: 2.40 → 2.80')
    expect(line.choices).toEqual([{ kind: 'ignore' }])
    await h.store.decide(line.ref, { kind: 'ignore' })
    h.tick()
    await h.store.importAllAsIs()
    h.tick()
    await h.store.dismissResult()
  }
  const withoutStamp = (lines: Awaited<ReturnType<typeof busLines>>) =>
    lines.map(({ updated_at_utc: _u, ...rest }) => rest)

  it('MLOVER-03.5 MLOVER-03.4 ignored: the old line is replaced by the skipped new one, and the next export neither asks to delete the row nor offers it as a stray row', async () => {
    const made = await madeBus()
    await ignoreChange()
    const [old, edited] = await busLines()
    expect(edited).toMatchObject({ state: 'skipped', transaction_id: null })
    expect(old).toMatchObject({
      state: 'replaced',
      replaced_by: edited!.id,
      transaction_id: made.id,
    })
    expect(await rowOf(made.id)).toEqual(made)

    // MoneyLover still has the edited row; a new row of the old amount and day comes beside it.
    await h.drop(
      mlCsv(bus('-2.80'), paper, mlRow(3, 'Tram', '-2.40', 'Household', 'Wallet', '04/11/2026')),
      'ml-3.csv',
    )
    expect(deleting()).toEqual([])
    expect(mlLine('Bus').group).toBe('seen')
    // The row the old line made is still held by it: the tram is no match for it.
    expect(mlLine('Tram').ml.outcome?.kind).toBe('create')
    h.tick()
    await h.store.importAllAsIs()
    expect(await rowOf(made.id)).toEqual(made)
    expect((await live()).filter((t) => t.amount__from.value === 240)).toHaveLength(2)
  })

  it('MLOVER-10.1 Undo of the Import that ignored the change puts the old line back as it was, and the line is staged again with his Ignore', async () => {
    const made = await madeBus()
    const before = await busLines()
    await h.drop(mlCsv(bus('-2.80'), paper), 'ml-2.csv')
    await h.store.decide(mlLine('Bus').ref, { kind: 'ignore' })
    h.tick()
    await h.store.importAllAsIs()
    h.tick()
    await h.store.undoLast(h.store.undoStamp!)
    expect(withoutStamp(await busLines())).toEqual(withoutStamp(before))
    expect(mlLine('Bus').ml.outcome).toMatchObject({ kind: 'skip' })
    expect(mlLine('Bus').ml.by).toBe('pavel')
    expect(await rowOf(made.id)).toEqual(made)
  })

  it('MLOVER-03.8 MLOVER-03.5 edited again in MoneyLover after the change was ignored: it stays ignored, the old line follows the newest edit when it is recorded, and the row is never offered for deletion', async () => {
    const made = await madeBus()
    await ignoreChange()
    await h.drop(mlCsv(bus('-3.00'), paper), 'ml-3.csv')
    const again = mlLine('Bus')
    expect(again.group).toBe('seen')
    expect(deleting()).toEqual([])
    await h.store.setTicked([again.ref], true)
    h.tick()
    await h.store.importSelected()
    const lines = await busLines()
    const newest = lines.find((l) => l.raw['Amount'] === '-3.00')!
    expect(newest.state).toBe('skipped')
    expect(lines.find((l) => l.raw['Amount'] === '-2.80')).toBeUndefined() // forgotten (R8b)
    expect(lines.find((l) => l.transaction_id === made.id)).toMatchObject({
      state: 'replaced',
      replaced_by: newest.id,
    })
    h.tick()
    await h.store.dismissResult()
    await h.drop(
      mlCsv(bus('-3.00'), paper, mlRow(4, 'Stamps', '-1.00', 'Household', 'Wallet', '12/11/2026')),
      'ml-4.csv',
    )
    expect(deleting()).toEqual([])
    expect(await rowOf(made.id)).toEqual(made)
  })

  it('MLOVER-03.5 edited back to its old amount after the change was ignored: the row is the old line seen, nothing is asked', async () => {
    const made = await madeBus()
    await ignoreChange()
    await h.drop(
      mlCsv(bus('-2.40'), paper, mlRow(3, 'Stamps', '-1.00', 'Household', 'Wallet', '12/11/2026')),
      'ml-3.csv',
    )
    expect(deleting()).toEqual([])
    expect(mlLine('Bus').group).toBe('seen')
    h.tick()
    await h.store.importAllAsIs()
    expect(await rowOf(made.id)).toEqual(made)
    expect((await live()).filter((t) => t.description__user === 'Bus')).toHaveLength(1)
  })
})

describe('the Add count (m4, MLOVER-02.6)', () => {
  it('MLOVER-02.6 a line proposed onto a row of another account counts as no new row, though it waits for its category too: the count is what Import creates once the categories are answered', async () => {
    const { revolut, cash, household } = h.ids
    await rules(
      accountRule('Main card', revolut, 'augment'),
      accountRule('Wallet', cash, 'add'),
      categoryRule('Household', household),
    )
    // Market's row is on Main card in the app (M6): proposed there, never a new row by itself.
    await h.typed(-1500, '2026-11-02 12:00:00', household)
    await h.drop(
      mlCsv(
        mlRow(1, 'Market', '-15.00', 'Groceries', 'Wallet', '02/11/2026'),
        mlRow(2, 'Flowers', '-8.00', 'Gifts', 'Wallet', '06/11/2026'),
        mlRow(3, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        // Main card in the export: its app account is one a Wallet row may be proposed onto.
        mlRow(4, 'Lunch', '-8.00', 'Household', 'Main card', '20/10/2026'),
      ),
      'ml.csv',
    )
    const wallet = () => h.store.moneyloverParts.find((p) => p.key === partOf('Wallet'))!
    expect(mlLine('Market').ml.waits_on).not.toEqual([])
    expect(wallet()).toMatchObject({ add_count: 2, add_need_category: 1 })
    await h.store.answerMoneyLoverCategory('Groceries', household)
    await h.store.answerMoneyLoverCategory('Gifts', household)
    expect(mlLine('Market').group).toBe('waits')
    expect(wallet()).toMatchObject({ add_count: 2, add_need_category: 0 })
    h.tick()
    const result = await h.store.importAllAsIs()
    expect(result.created).toBe(2)
  })
})

describe('a cover of the app’s transfers (m1 and the browser pass)', () => {
  /** Main card and Savings augment Revolut EUR and Rainy day; two transfers of 200.00 and 100.00 on 12 Nov. */
  async function move() {
    const { revolut, rainy, household, groceries } = h.ids
    await rules(
      accountRule('Main card', revolut, 'augment'),
      accountRule('Savings', rainy, 'augment'),
      categoryRule('Money out', household),
      categoryRule('Money in', groceries),
    )
    const transfer = (cents: number, wall: string) =>
      h.typed(-cents, wall, household, {
        account_id__to: rainy,
        categories: [
          {
            category_id: null,
            amount__from: moneyAmount(cents, 2, 'EUR'),
            amount__to: moneyAmount(cents, 2, 'EUR'),
          },
        ],
      })
    return [
      await transfer(20000, '2026-11-12 09:00:00'),
      await transfer(10000, '2026-11-12 15:00:00'),
    ]
  }
  const coverOffer = (note: string) => mlLine(note).ml.offers.find((o) => 'covers' in o.set)!

  it('MLOVER-05.4 MLOVER-06.6 a transfer keeps its own category: neither cover of one move offers MoneyLover’s, and a category choice stored on both writes none over the other', async () => {
    const rows = await move()
    await h.drop(
      mlCsv(
        mlRow(1, 'Send to Savings', '-300.00', 'Money out', 'Main card', '12/11/2026'),
        mlRow(2, 'Received from Main card', '300.00', 'Money in', 'Savings', '12/11/2026'),
      ),
      'ml.csv',
    )
    for (const note of ['Send to Savings', 'Received from Main card']) {
      await h.store.decideMoneyLover(coverOffer(note))
      expect(mlLine(note).ml.offers.map((o) => o.label)).not.toContain(ML_WORDS.useCategory)
    }
    // "Use MoneyLover's category" on both, as a device before this fix may have stored it.
    await held.staging!.updateChoices(
      h.store.moneyloverStaged.map((l) => ({
        ref: l.ref,
        update: (c) => ({ ...c!, ml: { ...c!.ml, category: true as const }, ticked: true }),
      })),
    )
    await h.store.load()
    const categories = async () =>
      Promise.all(rows.map(async (t) => (await rowOf(t.id)).categories))
    const before = await categories()
    h.tick()
    await h.store.importSelected()
    expect(await categories()).toEqual(before)
    h.tick()
    await h.store.importSelected()
    expect(h.store.moneyloverStaged).toEqual([])
    expect(await categories()).toEqual(before)
  })

  it('MLOVER-05.4 MLOVER-06.8 a cover is drawn at MoneyLover’s whole amount, and one that wrote nothing is counted as matched, not as the bank’s data', async () => {
    await move()
    await h.drop(
      mlCsv(mlRow(1, 'Send to Savings', '-300.00', 'Money out', 'Main card', '12/11/2026')),
      'ml.csv',
    )
    await h.store.decideMoneyLover(coverOffer('Send to Savings'))
    const line = mlLine('Send to Savings')
    expect(line.ml.outcome?.kind).toBe('cover')
    expect(line.preview!.amount__from.value).toBe(30000)
    expect(line.preview!.amount__to.value).toBe(30000)
    h.tick()
    const result = await h.store.importSelected()
    // "Send to Savings" is MoneyLover's own wording: nothing to write (design §6.1).
    expect(result).toMatchObject({ added: 0, ml_added: 0, ml_matched: 1 })
  })

  it('MLOVER-05.4 MLOVER-06.1 a transfer row with a note of its own writes it on each transfer it covers', async () => {
    const rows = await move()
    await h.drop(
      mlCsv(
        // "Send to Savings" teaches the file that Money out is a transfer category.
        mlRow(1, 'Send to Savings', '-50.00', 'Money out', 'Main card', '02/11/2026'),
        mlRow(2, 'Rent pot', '-300.00', 'Money out', 'Main card', '12/11/2026'),
      ),
      'ml.csv',
    )
    await h.store.decideMoneyLover(coverOffer('Rent pot'))
    h.tick()
    const result = await h.store.importSelected()
    for (const t of rows) expect((await rowOf(t.id)).description__user).toBe('Rent pot')
    expect(result).toMatchObject({ added: 0, ml_added: 2, ml_added_parts: 0, ml_matched: 0 })
  })
})

describe('a group taken from its offer (m2, m3, MLOVER-05.7)', () => {
  /** Pots and Seeds add up to x (30.00, 7 Nov); Seeds has its own row y (12.00, 7 Nov). */
  async function garden() {
    const { revolut, household, groceries } = h.ids
    await rules(
      accountRule('Main card', revolut, 'augment'),
      categoryRule('Household', household),
      categoryRule('Garden', groceries),
    )
    const x = await h.typed(-3000, '2026-11-07 16:00:00', household)
    const y = await h.typed(-1200, '2026-11-07 09:00:00', household)
    await h.drop(
      mlCsv(
        mlRow(1, 'Pots', '-18.00', 'Household', 'Main card', '07/11/2026'),
        mlRow(2, 'Seeds', '-12.00', 'Garden', 'Main card', '06/11/2026'),
      ),
      'ml.csv',
    )
    expect(mlLine('Seeds').why).toBe(
      'Your row of 7 Nov alone, or this group: with 1 more MoneyLover row it is one charge on your row of 7 Nov. None is chosen.',
    )
    return { x, y }
  }
  const joinOf = (note: string) => mlLine(note).ml.offers.find((o) => 'join' in o.set)!
  const choices = async () =>
    (await held.staging!.lines()).map((l) => [
      l.line.text,
      l.choice?.ml ?? null,
      l.choice?.decision ?? null,
    ])

  it('MLOVER-05.7 a group offer another tab made stale (it took a member’s own row) is refused, nothing written', async () => {
    const { y } = await garden()
    const stale = joinOf('Pots')
    const { tab, pinia } = await secondTab()
    setActivePinia(pinia)
    const seeds = tab.review!.lines.find(
      (l) => l.ml !== undefined && l.refs.includes(refsOf('Seeds')[0]!),
    )!
    await tab.decide(
      seeds.ref,
      seeds.choices.find((c) => c.kind === 'add' && c.transaction_id === y.id)!,
    )
    setActivePinia(h.pinia)
    const before = await choices()
    const refusal = h.store.decideMoneyLover(stale)
    await expect(refusal).rejects.toBeInstanceOf(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(ML_OFFER_GONE)
    expect(await choices()).toEqual(before)
    // This tab now shows Seeds on its own row, and Pots waits with nothing joined.
    expect(mlLine('Pots').ml.offers.some((o) => 'join' in o.set && o.chosen)).toBe(false)
  })

  it('MLOVER-05.7 a group taken from its offer is undone in the review: “These rows are not one charge” gives each line its choices back, none chosen', async () => {
    const { x } = await garden()
    await h.store.decideMoneyLover(joinOf('Seeds'))
    const split = mlLine('Seeds')
    expect(split.refs).toHaveLength(2)
    expect(split.ml.outcome).toMatchObject({ kind: 'augment', transaction_id: x.id })
    const undo = split.ml.offers.find((o) => o.label === ML_WORDS.notOneCharge)!
    expect(undo.refs.sort()).toEqual([...refsOf('Pots'), ...refsOf('Seeds')].sort())
    await h.store.decideMoneyLover(undo)
    expect(mlLine('Seeds').refs).toHaveLength(1)
    expect(mlLine('Seeds').why).toMatch(/^Your row of 7 Nov alone, or this group/)
    expect(mlLine('Seeds').ml.outcome).toBeNull()
    expect(joinOf('Seeds').chosen).toBe(false)
    expect((await choices()).every(([, ml]) => ml === null || !('join' in (ml as object)))).toBe(
      true,
    )
  })
})

describe('the offers of a line that waits between groupings or its own row (the browser pass)', () => {
  it('MLOVER-05.7 two groupings offered on one line name their partners, so their buttons differ', async () => {
    const { revolut, household, groceries } = h.ids
    await rules(
      accountRule('Main card', revolut, 'augment'),
      categoryRule('Household', household),
      categoryRule('Garden', groceries),
      categoryRule('Tools', household),
    )
    await h.typed(-3000, '2026-11-05 14:00:00', household)
    await h.drop(
      mlCsv(
        mlRow(1, 'Hardware shop paint', '-18.00', 'Household', 'Main card', '05/11/2026'),
        mlRow(2, 'Hardware shop seeds', '-12.00', 'Garden', 'Main card', '05/11/2026'),
        mlRow(3, 'Hardware shop tools', '-12.00', 'Tools', 'Main card', '05/11/2026'),
      ),
      'ml.csv',
    )
    expect(
      mlLine('Hardware shop paint')
        .ml.offers.map((o) => o.label)
        .sort(),
    ).toEqual([
      'These rows are one charge: your 30.00 of 5 Nov, with “Hardware shop seeds”',
      'These rows are one charge: your 30.00 of 5 Nov, with “Hardware shop tools”',
    ])
    expect(mlLine('Hardware shop seeds').ml.offers.map((o) => o.label)).toEqual([
      'These rows are one charge: your 30.00 of 5 Nov, with “Hardware shop paint”',
    ])
  })

  it('MLOVER-05.7 two covers offered on one line name their rows, so their buttons differ', async () => {
    const { revolut, household } = h.ids
    await rules(accountRule('Main card', revolut, 'augment'), categoryRule('Transport', household))
    for (const [cents, wall] of [
      [1800, '2026-11-08 09:00:00'],
      [1200, '2026-11-08 10:00:00'],
      [2000, '2026-11-08 11:00:00'],
      [1000, '2026-11-08 12:00:00'],
    ] as const)
      await h.typed(-cents, wall, household)
    await h.drop(
      mlCsv(mlRow(1, 'Taxi to the airport', '-30.00', 'Transport', 'Main card', '08/11/2026')),
      'ml.csv',
    )
    expect(
      mlLine('Taxi to the airport')
        .ml.offers.map((o) => o.label)
        .sort(),
    ).toEqual([
      'Covers 2 of your rows: 18.00 and 12.00 of 8 Nov',
      'Covers 2 of your rows: 20.00 and 10.00 of 8 Nov',
    ])
  })

  it('MLOVER-05.7 MLOVER-04.5 “this row or this group”: the line’s own row alone has its own button, and taking it fills in that row, the group’s row untouched', async () => {
    const { revolut, household } = h.ids
    await rules(
      accountRule('Main card', revolut, 'augment'),
      categoryRule('Gifts', household),
      categoryRule('Eating out', household),
    )
    const group = await h.typed(-4000, '2026-11-10 12:00:00', household)
    const near = await h.typed(-2600, '2026-11-10 18:00:00', household)
    await h.drop(
      mlCsv(
        mlRow(1, 'Tickets', '-25.00', 'Gifts', 'Main card', '10/11/2026'),
        mlRow(2, 'Snacks', '-15.00', 'Eating out', 'Main card', '10/11/2026'),
      ),
      'ml.csv',
    )
    const tickets = mlLine('Tickets')
    expect(tickets.why).toMatch(/^Your row of 10 Nov alone, or this group/)
    const alone = tickets.ml.offers.find((o) => o.label === 'Your 26.00 of 10 Nov alone')!
    expect(alone).toMatchObject({ refs: [tickets.ref], chosen: false })
    await h.store.decideMoneyLover(alone)
    expect(mlLine('Tickets').ml.outcome).toMatchObject({ kind: 'augment', transaction_id: near.id })
    expect(mlLine('Snacks').reason).not.toBe('ml_group')
    h.tick()
    await h.store.importSelected()
    expect((await rowOf(near.id)).description__user).toBe('Tickets')
    expect(await rowOf(group.id)).toEqual(group)
  })
})

describe('the lines an export left staging as, after an Undo (fix 1, its other paths)', () => {
  it('MLOVER-03.2 MLOVER-10.1 Undo of an Import that let seen rows leave and updated a note: the rows staged again are their recorded lines, and Import all as is creates none', async () => {
    const { cash, household } = h.ids
    await rules(accountRule('Wallet', cash, 'add'), categoryRule('Household', household))
    const rows1 = [
      mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      mlRow(3, 'Coffee', '-3.80', 'Household', 'Wallet', '06/11/2026'),
      mlRow(4, 'Coffee', '-3.80', 'Household', 'Wallet', '06/11/2026'),
    ]
    await h.drop(mlCsv(...rows1), 'ml-1.csv')
    h.tick()
    expect((await h.store.importAllAsIs()).created).toBe(4)
    h.tick()
    await h.store.dismissResult()
    const made = (await live()).length
    // Export 2: the same rows, Tram's note changed in MoneyLover (R2), and one new row.
    await h.drop(
      mlCsv(
        rows1[0]!,
        mlRow(2, 'Tram to work', '-3.00', 'Household', 'Wallet', '05/11/2026'),
        rows1[2]!,
        rows1[3]!,
        mlRow(5, 'Paper', '-1.00', 'Household', 'Wallet', '07/11/2026'),
      ),
      'ml-2.csv',
    )
    h.tick()
    const r2 = await h.store.importAllAsIs()
    expect(r2.created).toBe(1)
    h.tick()
    await h.store.undoLast(h.store.undoStamp!)
    expect((await live()).length).toBe(made)
    // Each row staged again is its recorded line; only Paper is new.
    const recorded = ['Bus', 'Tram to work', 'Coffee', 'Paper'].map((note) => [
      note,
      mlLine(note).recorded !== null,
    ])
    expect(recorded).toEqual([
      ['Bus', true],
      ['Tram to work', true],
      ['Coffee', true],
      ['Paper', false],
    ])
    const coffees = refsOf('Coffee').map((r) => mlLines().find((l) => l.refs.includes(r))!)
    expect(coffees.map((l) => l.recorded !== null)).toEqual([true, true])
    h.tick()
    const again = await h.store.importAllAsIs()
    expect(again.created).toBe(1) // Paper only
    expect((await live()).length).toBe(made + 1)
  })

  it('MLOVER-03.2 MLOVER-10.1 the same with a row left waiting in the export: its file keeps the lines it left, and after the Undo the rows staged again are still their recorded lines', async () => {
    const { cash, household } = h.ids
    await rules(accountRule('Wallet', cash, 'add'), categoryRule('Household', household))
    const rows1 = [
      mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      mlRow(2, 'Coffee', '-3.80', 'Household', 'Wallet', '06/11/2026'),
      mlRow(3, 'Coffee', '-3.80', 'Household', 'Wallet', '06/11/2026'),
    ]
    await h.drop(mlCsv(...rows1), 'ml-1.csv')
    h.tick()
    await h.store.importAllAsIs()
    h.tick()
    await h.store.dismissResult()
    const made = (await live()).length
    // Export 2: Bus's note changed (R2), and Flowers waits for its category, so the file stays.
    await h.drop(
      mlCsv(
        mlRow(1, 'Bus home', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        rows1[1]!,
        rows1[2]!,
        mlRow(4, 'Flowers', '-8.00', 'Gifts', 'Wallet', '07/11/2026'),
      ),
      'ml-2.csv',
    )
    h.tick()
    await h.store.importAllAsIs()
    const file = (await held.staging!.files()).find((f) => f.name === 'ml-2.csv')!
    expect(file.left_lines!.length).toBeGreaterThan(0)
    expect(h.store.moneyloverStaged.map((l) => l.line.text)).toEqual(['Flowers'])
    h.tick()
    await h.store.undoLast(h.store.undoStamp!)
    expect(h.store.moneyloverStaged.map((l) => l.line.text).sort()).toEqual([
      'Bus home',
      'Coffee',
      'Coffee',
      'Flowers',
    ])
    for (const note of ['Bus home', 'Coffee']) expect(mlLine(note).recorded).not.toBeNull()
    await h.store.answerMoneyLoverCategory('Gifts', household)
    h.tick()
    const again = await h.store.importAllAsIs()
    expect(again.created).toBe(1) // Flowers only
    expect((await live()).length).toBe(made + 1)
  })
})

describe('keying against the lines an export left: the final review’s K1–K4 (C1, I2)', () => {
  const onCash = async () =>
    JSON.stringify(
      (await live())
        .filter((t) => t.account_id__from === h.ids.cash)
        .map((t) => [t.description__user, t.amount__from.value, t.transaction_at.local])
        .sort(),
    )
  const named = async (note: string) =>
    (await live()).filter((t) => t.description__user === note).length

  it('MLOVER-03.2 MLOVER-03.3 the same export again, as the same bytes while staged, after Remove file and after Discard, adds no row twice (K1)', async () => {
    const { cash, groceries } = h.ids
    await rules(accountRule('Wallet', cash, 'add'), categoryRule('Groceries', groceries))
    const e = mlCsv(
      mlRow(1, 'Coffee', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
      mlRow(2, 'Coffee', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
      mlRow(3, 'Bread', '-2.10', 'Groceries', 'Wallet', '05/11/2026'),
      mlRow(4, 'Milk', '-1.20', 'Groceries', 'Wallet', '05/11/2026'),
      mlRow(5, 'Tea', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
    )
    await h.drop(e, 'e.csv')
    // One coffee and the tea (same key as the coffees) stay staged.
    await h.store.setTicked([refsOf('Coffee')[1]!, ...refsOf('Tea')], false)
    h.tick()
    await h.store.importSelected()
    h.tick()
    await h.store.addFiles([new File([e], 'e-copy.csv', { type: 'text/csv' })])
    h.tick()
    await h.store.importAllAsIs()
    const after = await onCash()
    expect(await named('Coffee')).toBe(2)
    expect(await named('Tea')).toBe(1)
    await h.store.dismissResult()
    // Each file's id first: Remove file changes the list.
    for (const id of h.store.files.map((f) => f.id)) await h.store.removeFile(id)
    h.tick()
    await h.store.addFiles([new File([e], 'e-again.csv', { type: 'text/csv' })])
    h.tick()
    await h.store.importAllAsIs()
    expect(await onCash()).toBe(after)
    await h.store.dismissResult()
    await h.store.discard()
    h.tick()
    await h.store.addFiles([new File([e], 'e-third.csv', { type: 'text/csv' })])
    h.tick()
    await h.store.importAllAsIs()
    expect(await onCash()).toBe(after)
  })

  it('MLOVER-03.2 MLOVER-01.3 a newer export after a partial Import of the older one: the twin left staged comes in once, an Undo and a third export add none twice (K2)', async () => {
    const { cash, groceries } = h.ids
    await rules(accountRule('Wallet', cash, 'add'), categoryRule('Groceries', groceries))
    const base = [
      mlRow(1, 'Coffee', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
      mlRow(2, 'Coffee', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
      mlRow(3, 'Tea', '-3.80', 'Groceries', 'Wallet', '04/11/2026'),
      mlRow(4, 'Bread', '-2.10', 'Groceries', 'Wallet', '05/11/2026'),
    ]
    const jam = mlRow(5, 'Jam', '-4.00', 'Groceries', 'Wallet', '06/11/2026')
    await h.drop(mlCsv(...base), 'a.csv')
    await h.store.setTicked([refsOf('Coffee')[0]!], false)
    h.tick()
    await h.store.importSelected()
    await h.store.dismissResult()
    await h.drop(mlCsv(...base, jam), 'b.csv')
    h.tick()
    await h.store.importAllAsIs()
    expect(await named('Coffee')).toBe(2)
    expect(await named('Tea')).toBe(1)
    h.tick()
    await h.store.undoLast(h.store.undoStamp!)
    h.tick()
    await h.store.importAllAsIs()
    const rows = JSON.parse(await onCash()) as unknown[]
    await h.store.dismissResult()
    await h.drop(
      mlCsv(...base, jam, mlRow(6, 'Gum', '-1.00', 'Groceries', 'Wallet', '07/11/2026')),
      'c.csv',
    )
    h.tick()
    await h.store.importAllAsIs()
    expect((JSON.parse(await onCash()) as unknown[]).length).toBe(rows.length + 1)
  })

  it('MLOVER-03.2 MLOVER-01.3 two MoneyLover accounts on one app account: a row an older export left staged never keeps a newer export’s row from its own line (K3, I2)', async () => {
    const { cash, groceries } = h.ids
    await rules(
      accountRule('Wallet', cash, 'add'),
      accountRule('Coins', cash, 'add'),
      categoryRule('Groceries', groceries),
    )
    // Older export A: Wallet's Bus and Coins' Bun, one key on Cash EUR; Bun stays staged.
    await h.drop(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Groceries', 'Wallet', '04/11/2026'),
        mlRow(2, 'Bun', '-2.40', 'Groceries', 'Coins', '04/11/2026'),
      ),
      'a.csv',
    )
    await h.store.setTicked(refsOf('Bun'), false)
    h.tick()
    await h.store.importSelected()
    await h.store.dismissResult()
    // A newer export of Wallet only: Bus again. A's Bun stays staged.
    await h.drop(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Groceries', 'Wallet', '04/11/2026'),
        mlRow(3, 'Gum', '-1.00', 'Groceries', 'Wallet', '05/11/2026'),
      ),
      'b.csv',
    )
    expect(mlLine('Bus').group).toBe('seen')
    h.tick()
    await h.store.importAllAsIs()
    expect(await named('Bus')).toBe(1)
    expect(await named('Bun')).toBe(1)
    expect(await named('Gum')).toBe(1)
  })

  it('MLOVER-03.2 MLOVER-03.3 an export imported in full and dropped again is all seen before: nothing is added twice, nothing waits (K4, C1)', async () => {
    const { cash, groceries, revolut, household } = h.ids
    await rules(
      accountRule('Wallet', cash, 'add'),
      accountRule('Main card', revolut, 'augment'),
      categoryRule('Groceries', groceries),
    )
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', household)
    const e = mlCsv(
      mlRow(1, 'Bread', '-2.10', 'Groceries', 'Wallet', '05/11/2026'),
      mlRow(2, 'Milk', '-1.20', 'Groceries', 'Wallet', '05/11/2026'),
      mlRow(3, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
    )
    await h.drop(e, 'e.csv')
    h.tick()
    await h.store.importAllAsIs()
    await h.store.dismissResult()
    const before = await live()
    h.tick()
    await h.store.addFiles([new File([e], 'e.csv', { type: 'text/csv' })])
    expect(mlLines().map((l) => l.group)).toEqual(['seen', 'seen', 'seen'])
    h.tick()
    await h.store.importAllAsIs()
    expect(await live()).toEqual(before)
    expect((await rowOf(typed.id)).description__user).toBe('Bakery')
  })
})
