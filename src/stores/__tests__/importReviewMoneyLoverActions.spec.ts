import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  cardPayment,
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { balanceBefore } from '@/db/balances'
import { localMoment, momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { ruleId, type ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { newShortId, type ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import { csv } from '@/import/__tests__/csvFixtures'
import { RowTakenTwiceError } from '@/import/commitPlan'
import { moneyLoverAnswerRefusal, moneyLoverPartRule } from '@/import/moneylover/accounts'
import { buildMoneyLoverReview, missingRef } from '@/import/moneylover/review'
import type { MoneyLoverLineView, MoneyLoverOffer } from '@/import/moneylover/types'
import { ML_WORDS, REFUSAL } from '@/import/moneylover/words'
import type { KeptEdit, LineChoice, MoneyLoverMode, ReviewLine } from '@/import/types'
import { useAccountsStore } from '../accounts'
import {
  DecisionRefusedError,
  LINE_GONE,
  ML_CORRECTION_GONE,
  ML_NO_CATEGORY_REFUSAL,
  ML_NO_MERCHANT,
  ML_NO_ZONE,
  ML_NOT_THIS_CHOICE,
  ML_OFFERS_ONLY,
  ML_OWN_ACCOUNT,
  ML_OWN_QUESTION,
  MoneyLoverAnswerRefusedError,
  useImportStore,
} from '../importReview'
import { useTagsStore } from '../tags'
import { useTimeSettingsStore } from '../timeSettings'
import { useTransactionsStore } from '../transactions'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)
// The MoneyLover review as it is, spied on: an answer builds it once.
vi.mock('@/import/moneylover/review', async (original) => {
  const m = await original<typeof import('@/import/moneylover/review')>()
  return { ...m, buildMoneyLoverReview: vi.fn(m.buildMoneyLoverReview) }
})

// The import store's MoneyLover actions (moneylover build plan, Task 20; store contract G5, G7–G11,
// G15, G16): answering a MoneyLover account and category, deciding a MoneyLover line, its offers,
// "Pick one of my rows…", the dialog of an Add line, the choices of rows no longer in MoneyLover and
// MoneyLover's balance after an Import. The device is in Berlin (the harness); a MoneyLover line is
// its date at 12:00 UTC whatever the zone. Every export, row and amount is made up.

let h: ImportHarness
/** A second tab's stores, disposed before the harness closes the databases. */
let other: { dispose(): void } | null = null
let otherPinia: ReturnType<typeof createPinia> | null = null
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
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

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

const dropExport = (text: string, name = 'moneylover.csv') => h.drop(text, name)

/** A bank CSV of Revolut EUR's Current, staged and answered. */
async function dropBank(...rows: string[]) {
  const file = await h.drop(csv(...rows), `bank-${rows.length}-${Date.now()}.csv`)
  await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
  return file
}

const mlLines = (): MlLine[] =>
  (h.store.review?.lines ?? []).filter((l): l is MlLine => l.ml !== undefined)
/** The MoneyLover review line of the export row whose note is `note`. */
function mlLine(note: string): MlLine {
  const staged = h.store.moneyloverStaged.find((l) => l.line.text === note)
  if (staged === undefined) throw new Error(`no MoneyLover line "${note}" is staged`)
  const line = mlLines().find((l) => l.refs.includes(staged.ref))
  if (line === undefined) throw new Error(`no review line shows "${note}"`)
  return line
}
/** The ref of the staged MoneyLover line whose note is `note`. */
const refOf = (note: string) => h.store.moneyloverStaged.find((l) => l.line.text === note)!.ref
const lineOf = (ref: string) => mlLines().find((l) => l.ref === ref)!
const liveRows = () => held.transactions!.list()
const stagedChoice = async (ref: string): Promise<LineChoice | null> =>
  (await held.staging!.lines()).find((l) => l.ref === ref)?.choice ?? null
const stagedRules = async () => (await held.staging!.value<ImportRuleInput[]>('rules')) ?? []
const mlMissing = () => held.staging!.value<Record<string, LineChoice>>('ml_missing')
const stagedFile = async (id: UUID) => (await held.staging!.files()).find((f) => f.id === id)!
/** Everything an action may write in staging, for "nothing written". */
async function stagingNow() {
  return {
    files: await held.staging!.files(),
    lines: await held.staging!.lines(),
    rules: await held.staging!.value('rules'),
    missing: await mlMissing(),
  }
}

/** A second tab: its own stores over the same two databases. */
async function secondTab() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const tab = useImportStore()
  await tab.load()
  otherPinia = pinia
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

describe('the account question (answerMoneyLoverPart)', () => {
  it('MLOVER-02.1 an account and a mode answered: the file keeps the answer and its rule is staged, in one staging transaction, the review built once', async () => {
    const file = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
    )
    const answer = { account_id: h.ids.cash, mode: 'add' as const }
    const builds = vi.mocked(buildMoneyLoverReview).mock.calls.length
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), answer)
    expect(vi.mocked(buildMoneyLoverReview).mock.calls.length - builds).toBe(1)
    expect((await stagedFile(file.id)).answers).toEqual({ [partOf('Wallet')]: answer })
    expect(await stagedRules()).toEqual([moneyLoverPartRule(partOf('Wallet'), answer, [])])
    expect(h.store.moneyloverParts.find((p) => p.key === partOf('Wallet'))).toMatchObject({
      answer,
      answer_source: 'asked',
    })
    expect(mlLine('Bus').ml.mode).toBe('add')
  })

  it('MLOVER-02.1 the answer and its rule go in one staging transaction: a rule that cannot be staged leaves the answer out too', async () => {
    const file = await dropExport(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')),
    )
    const before = await stagingNow()
    const write = held.staging!.valueIn.bind(held.staging!)
    vi.spyOn(held.staging!, 'valueIn').mockImplementation((tx, key, value) =>
      key === 'rules' ? Promise.reject(new Error('disk full')) : write(tx, key, value),
    )
    await expect(
      h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), {
        account_id: h.ids.cash,
        mode: 'add',
      }),
    ).rejects.toThrow('disk full')
    expect(await stagingNow()).toEqual(before)
  })

  it('MLOVER-02.4 an account other than the one its rows are recorded under is refused in plain words, nothing written', async () => {
    await answered()
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')), 'a.csv')
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const file = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
      'b.csv',
    )
    const view = h.store.moneyloverParts.find((p) => p.key === partOf('Wallet'))!
    expect(view.recorded_on).toEqual([h.ids.cash])
    const answer = { account_id: h.ids.joint, mode: 'add' as const }
    const words = moneyLoverAnswerRefusal(
      'b.csv',
      view,
      answer,
      (id) => useAccountsStore().byId.get(id)!.name,
    )
    expect(words).toContain('Joint EUR')
    const before = await stagingNow()
    const refusal = h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), answer)
    await expect(refusal).rejects.toBeInstanceOf(MoneyLoverAnswerRefusedError)
    await expect(refusal).rejects.toThrow(words!)
    expect(await stagingNow()).toEqual(before)
  })

  it('MLOVER-02.7 a mode change keeps the staged rule and its id', async () => {
    const file = await dropExport(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')),
    )
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), {
      account_id: h.ids.cash,
      mode: 'add',
    })
    const [first] = await stagedRules()
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), {
      account_id: h.ids.cash,
      mode: 'augment',
    })
    const now = await stagedRules()
    expect(now).toHaveLength(1)
    expect(ruleId(now[0]!)).toBe(ruleId(first!))
    expect(now[0]!.outcome).toEqual({ account_id: h.ids.cash, mode: 'augment' })
  })

  it('MLOVER-02.7 Ignore changed to an account: the staged rule replaces the ignore rule, which the Import retires', async () => {
    const ignore = moneyLoverPartRule(partOf('Wallet'), { ignore: true }, [])
    await rules(ignore, categoryRule('Household', h.ids.household))
    const file = await dropExport(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')),
    )
    expect(mlLine('Bus').ml.fold).toBe('account_ignored')
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), {
      account_id: h.ids.cash,
      mode: 'add',
    })
    const [staged] = await stagedRules()
    expect(staged!.replaces).toEqual([ruleId(ignore)])
    await h.store.importAllAsIs()
    const live = (await held.importRules!.list()).filter((r) => r.pattern.type === 'part')
    expect(live.map((r) => r.outcome)).toEqual([{ account_id: h.ids.cash, mode: 'add' }])
    expect(await held.importRules!.deletedAmong([ruleId(ignore)])).toEqual(
      new Set([ruleId(ignore)]),
    )
  })

  it('MLOVER-02.7 an account answered twice before an Import: the rule staged the first time goes, and the Import saves the last answer only', async () => {
    await rules(categoryRule('Household', h.ids.household))
    const file = await dropExport(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')),
    )
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), {
      account_id: h.ids.joint,
      mode: 'add',
    })
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), { ignore: true })
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), {
      account_id: h.ids.cash,
      mode: 'add',
    })
    expect((await stagedRules()).map((r) => r.outcome)).toEqual([
      { account_id: h.ids.cash, mode: 'add' },
    ])
    await h.store.importAllAsIs()
    const live = (await held.importRules!.list()).filter((r) => r.pattern.type === 'part')
    expect(live.map((r) => r.outcome)).toEqual([{ account_id: h.ids.cash, mode: 'add' }])
  })
})

describe('the category question (answerMoneyLoverCategory)', () => {
  it('MLOVER-09.1 a category answered is staged as its rule and frees the lines that wait on it', async () => {
    await rules(accountRule('Wallet', h.ids.cash, 'add'))
    await dropExport(mlCsv(mlRow(1, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026')))
    expect(mlLine('Flowers').ml.waits_on).toEqual([{ kind: 'ml_category', name: 'Gifts' }])
    expect(h.store.prompts).toContainEqual({ kind: 'ml_category', name: 'Gifts' })
    await h.store.answerMoneyLoverCategory('Gifts', h.ids.household)
    expect(await stagedRules()).toEqual([categoryRule('Gifts', h.ids.household)])
    expect(mlLine('Flowers').ml.waits_on).toEqual([])
    expect(mlLine('Flowers').ml.outcome).toMatchObject({ kind: 'create' })
    expect(h.store.prompts).not.toContainEqual({ kind: 'ml_category', name: 'Gifts' })
  })

  it('MLOVER-09.1 "No category" for a transfer category the export learned stages a rule with no category', async () => {
    await rules(accountRule('Wallet', h.ids.cash, 'add'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Send to Piggy', '-50.00', 'Money out', 'Wallet', '05/11/2026'),
        mlRow(2, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026'),
      ),
    )
    expect(h.store.mlTransferCategories.has('Money out')).toBe(true)
    await h.store.answerMoneyLoverCategory('Money out', null)
    expect(await stagedRules()).toEqual([categoryRule('Money out', null)])
  })

  it('MLOVER-09.1 "No category" for any other category is refused, nothing written', async () => {
    await rules(accountRule('Wallet', h.ids.cash, 'add'))
    await dropExport(mlCsv(mlRow(1, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026')))
    const before = await stagingNow()
    const refusal = h.store.answerMoneyLoverCategory('Gifts', null)
    await expect(refusal).rejects.toBeInstanceOf(MoneyLoverAnswerRefusedError)
    await expect(refusal).rejects.toThrow(ML_NO_CATEGORY_REFUSAL)
    expect(await stagingNow()).toEqual(before)
  })
})

describe("a MoneyLover line's offers (decideMoneyLover)", () => {
  it('MLOVER-06.1 an offer is merged into the MoneyLover choice of each of its lines, key by key, and ticks them', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, {
      description__user: 'Bread and milk',
    })
    await dropExport(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    const line = mlLine('Bakery')
    const both = line.ml.offers.find((o) => o.label === ML_WORDS.keepBoth)!
    expect(both.refs).toEqual([line.ref])
    // Another tab took the category offer meanwhile, and unticked the line.
    await held.staging!.updateChoices([
      { ref: line.ref, update: () => ({ ml: { category: true }, ticked: false }) },
    ])
    await h.store.decideMoneyLover(both)
    expect(await stagedChoice(line.ref)).toEqual({
      ml: { category: true, note: 'both' },
      ticked: true,
    })
    expect(mlLine('Bakery').ml.outcome).toMatchObject({
      kind: 'augment',
      transaction_id: typed.id,
      patch: { description__user: 'Bread and milk; Bakery' },
    })
    expect(mlLine('Bakery').ticked).toBe(true)
  })

  it('MLOVER-01.3 an offer on a line another tab took out of the review (a newer export) is refused, nothing written', async () => {
    await answered()
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, {
      description__user: 'Bread and milk',
    })
    await dropExport(
      mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')),
      'monday.csv',
    )
    const both = mlLine('Bakery').ml.offers.find((o) => o.label === ML_WORDS.keepBoth)!
    const b = await secondTab()
    h.tick() // a later drop
    await b.addFiles([
      new File(
        [
          mlCsv(
            mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
            mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
          ),
        ],
        'friday.csv',
        { type: 'text/csv' },
      ),
    ])
    const before = await stagingNow()
    const refusal = h.store.decideMoneyLover(both)
    await expect(refusal).rejects.toBeInstanceOf(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(LINE_GONE)
    expect(await stagingNow()).toEqual(before)
  })
})

describe('rows no longer in MoneyLover (ml_missing)', () => {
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
    return { tram, line, file: newer, ref: missingRef(newer.id, line.id) }
  }
  const offerOf = (ref: string, label: string): MoneyLoverOffer =>
    lineOf(ref).ml.offers.find((o) => o.label === label)!

  it('MLOVER-03.4 an offer and a tick on a row no longer in MoneyLover are kept in ml_missing, never on a staged line', async () => {
    const { tram, ref } = await missingWorld()
    const lines = await held.staging!.lines()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.deleteRow))
    expect(await mlMissing()).toEqual({ [ref]: { ml: { missing: 'delete' }, ticked: true } })
    expect(await held.staging!.lines()).toEqual(lines)
    expect(lineOf(ref)).toMatchObject({ ticked: true, proposal: { action: 'delete' } })

    await h.store.setTicked([ref], false)
    expect(await mlMissing()).toEqual({ [ref]: { ml: { missing: 'delete' }, ticked: false } })
    expect(await held.staging!.lines()).toEqual(lines)
    expect(lineOf(ref).ticked).toBe(false)
    await h.store.importAllAsIs()
    expect(await held.transactions!.findById(tram.id)).toMatchObject({ deleted_at_utc: null })
  })

  it('MLOVER-03.4 a row no longer in MoneyLover that an Import holds back as changed since comes back unticked: the next Import needs a fresh tick', async () => {
    const { tram, ref } = await missingWorld()
    expect(lineOf(ref).proposal).toBeNull()
    // Another tab chooses "Delete the row it made" while this tab shows the line undecided.
    await held.staging!.setValue('ml_missing', {
      [ref]: { ml: { missing: 'delete' }, ticked: true },
    })
    await h.store.importAllAsIs()
    expect(h.store.changedSince).toContain(ref)
    expect(await mlMissing()).toEqual({ [ref]: { ml: { missing: 'delete' }, ticked: false } })
    h.store.dismissResult()
    expect(lineOf(ref)).toMatchObject({ ticked: false, proposal: { action: 'delete' } })
    await h.store.importAllAsIs()
    expect(await held.transactions!.findById(tram.id)).toMatchObject({ deleted_at_utc: null })
    // Ticked again, the next Import takes it.
    h.store.dismissResult()
    await h.store.setTicked([ref], true)
    await h.store.importAllAsIs()
    expect(await held.transactions!.findById(tram.id)).toBeNull()
  })

  it('MLOVER-01.3 a choice on a row no longer in MoneyLover moves with the row to the newer export that shows it now', async () => {
    const { line, ref, file } = await missingWorld()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.keepIt))
    const newest = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
        mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
        mlRow(4, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026'),
        mlRow(5, 'Kiosk', '-1.00', 'Household', 'Wallet', '07/11/2026'),
      ),
      'export-3.csv',
    )
    const moved = missingRef(newest.id, line.id)
    expect(h.store.files.map((f) => f.id)).not.toContain(file.id)
    expect(await mlMissing()).toEqual({ [moved]: { ml: { missing: 'keep' }, ticked: true } })
    expect(lineOf(moved).ml.outcome).toMatchObject({ kind: 'missing', delete: false })
    expect(lineOf(moved).ml.offers.find((o) => o.chosen)?.label).toBe(ML_WORDS.keepIt)
  })

  it('MLOVER-01.3 Remove file of the export that shows a row no longer in MoneyLover forgets its choice', async () => {
    const { ref, file } = await missingWorld()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.deleteRow))
    await held.staging!.updateMissingChoices([
      { ref: 'elsewhere:missing-x', update: () => ({ ticked: false }) },
    ])
    await h.store.removeFile(file.id)
    expect(await mlMissing()).toEqual({ 'elsewhere:missing-x': { ticked: false } })
  })

  it('MLOVER-01.3 an offer on a row no longer in MoneyLover that another tab moved to a newer export is refused, nothing written', async () => {
    const { ref } = await missingWorld()
    const keep = offerOf(ref, ML_WORDS.keepIt)
    const b = await secondTab()
    h.tick() // a later drop
    await b.addFiles([
      new File(
        [
          mlCsv(
            mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
            mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
            mlRow(4, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026'),
            mlRow(5, 'Kiosk', '-1.00', 'Household', 'Wallet', '07/11/2026'),
          ),
        ],
        'export-3.csv',
        { type: 'text/csv' },
      ),
    ])
    const refusal = h.store.decideMoneyLover(keep)
    await expect(refusal).rejects.toBeInstanceOf(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(LINE_GONE)
    expect(await mlMissing()).toBeNull()
    expect(mlLines().find((l) => l.ml.missing_line !== null)?.ml.outcome).toBeNull()
  })

  it('MLOVER-03.4 a row no longer in MoneyLover takes only its offers: a row decision on it is refused, nothing written', async () => {
    const { ref } = await missingWorld()
    const before = await stagingNow()
    const refusal = h.store.decide(ref, { kind: 'ignore' })
    await expect(refusal).rejects.toBeInstanceOf(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(ML_OFFERS_ONLY)
    expect(await stagingNow()).toEqual(before)
  })

  /** The drop of a newer export of Wallet in another tab: the missing line moves to it. */
  async function newerInOtherTab() {
    const b = await secondTab()
    h.tick() // a later drop
    await b.addFiles([
      new File(
        [
          mlCsv(
            mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
            mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
            mlRow(4, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026'),
            mlRow(5, 'Kiosk', '-1.00', 'Household', 'Wallet', '07/11/2026'),
          ),
        ],
        'export-3.csv',
        { type: 'text/csv' },
      ),
    ])
    return b.files.find((f) => f.name === 'export-3.csv')!
  }

  it('MLOVER-03.4 MLOVER-01.3 an untick by the ref this tab showed, after another tab moved the row to a newer export, unticks it there, and the next Import keeps the row', async () => {
    const { tram, line, ref } = await missingWorld()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.deleteRow))
    const newest = await newerInOtherTab()
    const moved = missingRef(newest.id, line.id)
    expect(await mlMissing()).toEqual({ [moved]: { ml: { missing: 'delete' }, ticked: true } })
    await h.store.setTicked([ref], false)
    // Never under the old ref, which the next build's move would drop.
    expect(await mlMissing()).toEqual({ [moved]: { ml: { missing: 'delete' }, ticked: false } })
    expect(lineOf(moved).ticked).toBe(false)
    await h.store.importAllAsIs()
    expect(await held.transactions!.findById(tram.id)).toMatchObject({ deleted_at_utc: null })
  })

  it('MLOVER-03.4 MLOVER-01.3 a tick by the ref this tab showed is refused once the row moved with another choice, nothing written', async () => {
    const { line, ref } = await missingWorld()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.keepIt))
    await h.store.setTicked([ref], false)
    const newest = await newerInOtherTab()
    const moved = missingRef(newest.id, line.id)
    // The other tab changes the choice to "delete the row it made" (unticked).
    await held.staging!.updateMissingChoices([
      { ref: moved, update: () => ({ ml: { missing: 'delete' }, ticked: false }) },
    ])
    const before = await stagingNow()
    const refusal = h.store.setTicked([ref], true)
    await expect(refusal).rejects.toBeInstanceOf(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(LINE_GONE)
    expect(await stagingNow()).toEqual(before)
  })

  it('MLOVER-03.4 one untick of a staged line and a row no longer in MoneyLover writes each where it belongs', async () => {
    const { ref } = await missingWorld()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.keepIt))
    const bus = refOf('Bus')
    await h.store.setTicked([bus, ref], false)
    expect(await stagedChoice(bus)).toEqual({ ticked: false })
    expect(await mlMissing()).toEqual({ [ref]: { ml: { missing: 'keep' }, ticked: false } })
  })

  it('MLOVER-03.4 a tick of a row no longer shown at all is refused, nothing written', async () => {
    const { ref, file } = await missingWorld()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.keepIt))
    const b = await secondTab()
    await b.removeFile(file.id)
    const before = await stagingNow()
    const refusal = h.store.setTicked([ref], false)
    await expect(refusal).rejects.toBeInstanceOf(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(LINE_GONE)
    expect(await stagingNow()).toEqual(before)
  })

  it('MLOVER-01.3 a choice written under the old ref that races the move comes back unticked where it differs from the moved one', async () => {
    const { line, ref } = await missingWorld()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.deleteRow))
    const newest = await newerInOtherTab()
    const moved = missingRef(newest.id, line.id)
    // A write that raced the move: this tab's untick, still under the old ref.
    await held.staging!.updateMissingChoices([
      { ref, update: () => ({ ml: { missing: 'delete' }, ticked: false }) },
    ])
    await h.store.load()
    expect(await mlMissing()).toEqual({ [moved]: { ml: { missing: 'delete' }, ticked: false } })
    expect(lineOf(moved).ticked).toBe(false)
  })

  it('MLOVER-01.3 a move of a choice that fails is not followed by the forget: the next build moves it', async () => {
    const { line, ref } = await missingWorld()
    await h.store.decideMoneyLover(offerOf(ref, ML_WORDS.deleteRow))
    const write = held.staging!.valueIn.bind(held.staging!)
    let failed = 0
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const spy = vi.spyOn(held.staging!, 'valueIn').mockImplementation((tx, key, value) => {
      const moving =
        key === 'ml_missing' &&
        value !== null &&
        Object.keys(value as object).some((k) => !k.startsWith(ref.split(':')[0]!))
      if (moving && failed === 0) {
        failed += 1
        return Promise.reject(new Error('disk full'))
      }
      return write(tx, key, value)
    })
    const newest = await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '02/11/2026'),
        mlRow(3, 'Ferry', '-6.00', 'Household', 'Wallet', '06/11/2026'),
        mlRow(4, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026'),
        mlRow(5, 'Kiosk', '-1.00', 'Household', 'Wallet', '07/11/2026'),
      ),
      'export-3.csv',
    )
    expect(failed).toBe(1)
    expect(warn).toHaveBeenCalled()
    expect(await mlMissing()).toEqual({ [ref]: { ml: { missing: 'delete' }, ticked: true } })
    spy.mockRestore()
    await h.store.load()
    const moved = missingRef(newest.id, line.id)
    expect(await mlMissing()).toEqual({ [moved]: { ml: { missing: 'delete' }, ticked: true } })
    expect(lineOf(moved).ml.offers.find((o) => o.chosen)?.label).toBe(ML_WORDS.deleteRow)
  })
})

describe("a MoneyLover line's row decisions (decide)", () => {
  it('MLOVER-04.2 add onto a row a day away that the review takes is stored, and the line augments that row', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-04 18:00:00', h.ids.groceries)
    await dropExport(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    const ref = refOf('Bakery')
    expect(mlLine('Bakery')).toMatchObject({ group: 'waits', proposal: null })
    const decision = { kind: 'add', transaction_id: typed.id, use_bank_amount: false } as const
    await h.store.decide(ref, decision)
    expect(await stagedChoice(ref)).toEqual({ decision, ticked: true })
    expect(mlLine('Bakery').ml.outcome).toMatchObject({
      kind: 'augment',
      transaction_id: typed.id,
    })
    expect(mlLine('Bakery').ticked).toBe(true)
  })

  it('MLOVER-04.2 add onto a row the review refuses: DecisionRefusedError in its words, nothing written', async () => {
    await answered()
    const joint = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, {
      account_id__from: h.ids.joint,
    })
    await dropExport(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    const before = await stagingNow()
    const refusal = h.store.decide(refOf('Bakery'), {
      kind: 'add',
      transaction_id: joint.id,
      use_bank_amount: false,
    })
    await expect(refusal).rejects.toBeInstanceOf(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(REFUSAL.otherAccount)
    expect(await stagingNow()).toEqual(before)
  })

  it('MLOVER-04.2 add onto a row another MoneyLover line matched: RowTakenTwiceError naming both lines, nothing written', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bread', '-12.40', 'Groceries', 'Main card', '04/11/2026'),
      ),
    )
    expect(mlLine('Bakery').ml.outcome).toMatchObject({ transaction_id: typed.id })
    const before = await stagingNow()
    const refusal = h.store.decide(refOf('Bread'), {
      kind: 'add',
      transaction_id: typed.id,
      use_bank_amount: false,
    })
    await expect(refusal).rejects.toBeInstanceOf(RowTakenTwiceError)
    const e = (await refusal.catch((x: unknown) => x)) as RowTakenTwiceError
    expect(e.transactionId).toBe(typed.id)
    expect(new Set(e.refs)).toEqual(new Set([refOf('Bakery'), refOf('Bread')]))
    expect(await stagingNow()).toEqual(before)
  })

  it('MLOVER-04.2 add onto a row another line decided onto already: RowTakenTwiceError, nothing written', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-05 18:00:00', h.ids.groceries)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bread', '-12.40', 'Groceries', 'Main card', '04/11/2026'),
      ),
    )
    const add = { kind: 'add', transaction_id: typed.id, use_bank_amount: false } as const
    await h.store.decide(refOf('Bakery'), add)
    const before = await stagingNow()
    const refusal = h.store.decide(refOf('Bread'), add)
    await expect(refusal).rejects.toBeInstanceOf(RowTakenTwiceError)
    expect(await stagingNow()).toEqual(before)
    expect(mlLine('Bakery').ml.outcome).toMatchObject({ transaction_id: typed.id })
  })

  it("MLOVER-04.2 add onto a row a line of a split waits on, adding up to more than the row: refused in the review's words, nothing written", async () => {
    await answered()
    // Revolut EUR's statement reaches 20 Nov: an unmatched Main card row before it is asked.
    await dropBank(cardPayment('REWE.de', '2026-11-20 10:00:00', '-1.00'))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const typed = await h.typed(-1500, '2026-11-03 18:00:00', h.ids.household)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bread', '-10.00', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Soap', '-8.00', 'Household', 'Main card', '03/11/2026'),
      ),
    )
    const add = { kind: 'add', transaction_id: typed.id, use_bank_amount: false } as const
    await h.store.decide(refOf('Bread'), add)
    expect(mlLine('Bread').ml.outcome).toBeNull() // waits for the rest of its split
    const before = await stagingNow()
    const refusal = h.store.decide(refOf('Soap'), add)
    await expect(refusal).rejects.toBeInstanceOf(DecisionRefusedError)
    await expect(refusal).rejects.toThrow(REFUSAL.tooMuch)
    expect(await stagingNow()).toEqual(before)
  })

  it('MLOVER-04.2 a pick of a row of another amount the review takes is stored on the line alone', async () => {
    await answered()
    await dropBank(cardPayment('REWE.de', '2026-11-20 10:00:00', '-1.00'))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const typed = await h.typed(-1200, '2026-11-03 18:00:00', h.ids.household)
    await dropExport(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    const pick = { kind: 'pick', transaction_id: typed.id } as const
    await h.store.decide(refOf('Bakery'), pick)
    expect(await stagedChoice(refOf('Bakery'))).toEqual({ decision: pick, ticked: true })
    expect(mlLine('Bakery').ml.outcome).toMatchObject({
      kind: 'augment',
      transaction_id: typed.id,
    })
  })

  it('MLOVER-05.1 Ignore on a proposed split ignores every line of it', async () => {
    await answered()
    await h.typed(-1500, '2026-11-03 18:00:00', h.ids.groceries)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bread', '-10.00', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Soap', '-5.00', 'Household', 'Main card', '03/11/2026'),
      ),
    )
    expect(mlLine('Bread').refs).toEqual([refOf('Bread'), refOf('Soap')])
    await h.store.decide(refOf('Bread'), { kind: 'ignore' })
    for (const note of ['Bread', 'Soap']) {
      expect(await stagedChoice(refOf(note))).toEqual({
        decision: { kind: 'ignore' },
        ticked: true,
      })
      expect(mlLine(note).ml.outcome).toMatchObject({ kind: 'skip' })
    }
  })

  it('MLOVER-05.1 add on a line of a proposed split confirms it: every line of it decides the row', async () => {
    await answered()
    const typed = await h.typed(-1500, '2026-11-03 18:00:00', h.ids.groceries)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bread', '-10.00', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Soap', '-5.00', 'Household', 'Main card', '03/11/2026'),
      ),
    )
    const shown = mlLine('Bread')
    expect(shown.refs).toEqual([refOf('Bread'), refOf('Soap')])
    expect(shown.ml.outcome).toBeNull()
    const add = { kind: 'add', transaction_id: typed.id, use_bank_amount: false } as const
    await h.store.decide(refOf('Bread'), add)
    expect(await stagedChoice(refOf('Bread'))).toEqual({ decision: add, ticked: true })
    expect(await stagedChoice(refOf('Soap'))).toEqual({ decision: add, ticked: true })
    expect(mlLine('Bread').ml.outcome).toMatchObject({
      kind: 'augment',
      transaction_id: typed.id,
      refs: [refOf('Bread'), refOf('Soap')],
    })
  })

  it('MLOVER-07.2 "Add as a new row" and Ignore on an unmatched line are stored and the review built again', async () => {
    await answered()
    // Revolut EUR's statement reaches 20 Nov: an unmatched Main card row before it is asked.
    await dropBank(cardPayment('REWE.de', '2026-11-20 10:00:00', '-1.00'))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    await dropExport(mlCsv(mlRow(1, 'Ink', '-7.00', 'Household', 'Main card', '02/11/2026')))
    const ref = refOf('Ink')
    expect(mlLine('Ink')).toMatchObject({ group: 'waits', proposal: null })
    expect(mlLine('Ink').choices.map((c) => c.kind)).toEqual(
      expect.arrayContaining(['separate', 'ignore']),
    )
    await h.store.decide(ref, { kind: 'separate' })
    expect(await stagedChoice(ref)).toEqual({ decision: { kind: 'separate' }, ticked: true })
    expect(mlLine('Ink').ml.outcome).toMatchObject({ kind: 'create' })
    await h.store.decide(ref, { kind: 'ignore' }, { later: true })
    expect(await stagedChoice(ref)).toEqual({ decision: { kind: 'ignore' }, ticked: true })
    expect(mlLine('Ink').ml.outcome).toMatchObject({ kind: 'skip' })
  })

  it("MLOVER-06.2 a MoneyLover line takes no pocket or account, no merchant to make, no bank line's choice, and its export no zone and no bank account answer: each refused, nothing written", async () => {
    await answered()
    const file = await dropExport(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')),
    )
    const ref = refOf('Bus')
    expect(h.store.feeSlotsOf(ref)).toEqual([])
    const before = await stagingNow()
    const refused = async (p: Promise<unknown>, words: string) => {
      await expect(p).rejects.toThrow(words)
      expect(await stagingNow()).toEqual(before)
    }
    await refused(h.store.setLineAccount(ref, h.ids.joint), ML_OWN_ACCOUNT)
    await refused(h.store.decide(ref, { kind: 'account', account_id: h.ids.joint }), ML_OWN_ACCOUNT)
    await refused(h.store.setCreateMerchant(ref, true), ML_NO_MERCHANT)
    await refused(h.store.decide(ref, { kind: 'import_again' }), ML_NOT_THIS_CHOICE)
    await refused(h.store.setZone(file.id, 'Asia/Tokyo'), ML_NO_ZONE)
    await refused(
      h.store.answerPart(file.id, partOf('Wallet'), { account_id: h.ids.joint }),
      ML_OWN_QUESTION,
    )
  })

  it('MLOVER-07.4 a transfer side linked as the other side of a row of the app (T5) is stored on that line and fills the row in', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      accountRule('Wallet', h.ids.cash, 'add'),
      categoryRule('Money out', null),
      categoryRule('Money in', null),
    )
    const row = await h.typed(-5000, '2026-11-03 10:00:00', h.ids.household)
    await dropExport(
      mlCsv(
        mlRow(1, 'Send to Wallet', '-50.00', 'Money out', 'Main card', '03/11/2026'),
        mlRow(2, 'Received from Main card', '50.00', 'Money in', 'Wallet', '03/11/2026'),
      ),
    )
    const ref = refOf('Received from Main card')
    const link = { kind: 'link_transfer', transaction_id: row.id } as const
    expect(mlLine('Received from Main card').choices).toContainEqual(link)
    await h.store.decide(ref, link)
    expect(await stagedChoice(ref)).toEqual({ decision: link, ticked: true })
    expect(await stagedChoice(refOf('Send to Wallet'))).toBeNull()
    const outcome = mlLine('Received from Main card').ml.outcome
    expect(outcome).toMatchObject({ transaction_id: row.id })
    expect(outcome !== null && 'patch' in outcome ? outcome.patch.account_id__to : null).toBe(
      h.ids.cash,
    )
  })

  it('MLOVER-07.6 "Add as a new row" and a new transfer on a proposed split are stored on every line of it', async () => {
    await answered()
    await h.typed(-1500, '2026-11-03 18:00:00', h.ids.groceries)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bread', '-10.00', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Soap', '-5.00', 'Household', 'Main card', '03/11/2026'),
      ),
    )
    expect(mlLine('Bread').refs).toEqual([refOf('Bread'), refOf('Soap')])
    await h.store.decide(refOf('Bread'), { kind: 'separate' })
    for (const note of ['Bread', 'Soap']) {
      expect(await stagedChoice(refOf(note))).toEqual({
        decision: { kind: 'separate' },
        ticked: true,
      })
      expect(mlLine(note).ml.outcome).toMatchObject({ kind: 'create' })
    }
    await h.store.discard()
    await dropExport(
      mlCsv(
        mlRow(1, 'Bread', '-10.00', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Soap', '-5.00', 'Household', 'Main card', '03/11/2026'),
      ),
      'again.csv',
    )
    await h.store.decide(refOf('Soap'), { kind: 'new_transfer' })
    for (const note of ['Bread', 'Soap'])
      expect(await stagedChoice(refOf(note))).toEqual({
        decision: { kind: 'new_transfer' },
        ticked: true,
      })
  })
})

describe('"Pick one of my rows…" for a MoneyLover line', () => {
  it('MLOVER-04.4 pickableFor lists the live rows of its account and currency within PICK_DAYS, less those another MoneyLover line holds; a bank line holding one is no obstacle', async () => {
    await answered()
    // A row the bank's statement made, and holds.
    await dropBank(cardPayment('REWE.de', '2026-11-05 10:00:00', '-7.00'))
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const bank = (await liveRows()).find((t) => t.amount__from.value === 700)!
    const near = await h.typed(-450, '2026-11-02 12:00:00', h.ids.household)
    const taken = await h.typed(-1240, '2026-11-04 12:00:00', h.ids.groceries)
    await h.typed(-300, '2026-11-25 12:00:00', h.ids.household) // beyond PICK_DAYS
    await h.typed(-200, '2026-11-03 12:00:00', h.ids.household, { account_id__from: h.ids.joint })
    await dropExport(
      mlCsv(
        mlRow(1, 'Ink', '-9.99', 'Household', 'Main card', '03/11/2026'),
        mlRow(2, 'Bakery', '-12.40', 'Groceries', 'Main card', '04/11/2026'),
      ),
    )
    expect(mlLine('Bakery').ml.outcome).toMatchObject({ transaction_id: taken.id })
    const ids = h.store.pickableFor([refOf('Ink')]).map((t) => t.id)
    expect(new Set(ids)).toEqual(new Set([bank.id, near.id]))
    // The row it augments itself stays on its own list.
    expect(h.store.pickableFor([refOf('Bakery')]).map((t) => t.id)).toContain(taken.id)
  })

  it("MLOVER-06.2 pickPreview of a MoneyLover line shows the augment's note and category, its amount and moment as they are; nothing written", async () => {
    await answered()
    const typed = await h.typed(-1200, '2026-11-03 18:00:00', h.ids.household)
    const joint = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, {
      account_id__from: h.ids.joint,
    })
    await dropExport(mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')))
    const before = await stagingNow()
    const preview = h.store.pickPreview([refOf('Bakery')], typed.id)
    expect(preview).toEqual({
      transaction_id: typed.id,
      side: 'from',
      amount: { before: eur(1200), after: eur(1200) },
      far: null,
      at: { before: typed.transaction_at, after: typed.transaction_at },
      ml: {
        note: { before: null, after: 'Bakery' },
        categories: { before: typed.categories, after: typed.categories },
      },
    })
    expect(h.store.pickPreview([refOf('Bakery')], joint.id)).toBeNull()
    expect(await stagingNow()).toEqual(before)
  })

  it('MLOVER-04.4 pickPreview of a row another MoneyLover line holds is null: decide would refuse it', async () => {
    await answered()
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries)
    await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bread', '-12.40', 'Groceries', 'Main card', '04/11/2026'),
      ),
    )
    expect(mlLine('Bakery').ml.outcome).toMatchObject({ transaction_id: typed.id })
    expect(h.store.pickPreview([refOf('Bread')], typed.id)).toBeNull()
  })
})

describe('the dialog of an Add line', () => {
  it('MLOVER-07.3 an Add line opens on its new row; Keep for import keeps an edit the review uses, and Save now imports that line alone', async () => {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
      ),
    )
    const bus = mlLine('Bus')
    const proposal = bus.proposal
    if (proposal?.action !== 'create') throw new Error('the Bus line proposes no row')
    expect(h.store.draftInputOf(bus.ref)).toEqual(proposal.input)
    const edit = h.editOf(bus, h.ids.groceries, { description__user: 'Bus to work' })
    await h.store.keep(bus.ref, edit, { always: false })
    expect((await stagedChoice(bus.ref))?.edit?.input.description__user).toBe('Bus to work')
    expect(mlLine('Bus').proposal).toMatchObject({
      action: 'create',
      input: { description__user: 'Bus to work' },
    })
    expect(h.store.draftInputOf(bus.ref)).toMatchObject({ description__user: 'Bus to work' })

    const stamp = await h.store.saveNow(bus.ref, null, { always: false })
    expect(stamp).not.toBeNull()
    const made = (await liveRows()).filter((t) => t.account_id__from === h.ids.cash)
    expect(made.map((t) => t.description__user)).toEqual(['Bus to work'])
    expect(made[0]!.categories.map((c) => c.category_id)).toEqual([h.ids.groceries])
    expect(h.store.moneyloverStaged.map((l) => l.line.text)).toEqual(['Tram'])
  })

  it('MLOVER-07.3 a kept edit of an Add line that makes a new category makes it with the row', async () => {
    await answered()
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    const bus = mlLine('Bus')
    const id = newShortId()
    const base = h.editOf(bus, h.ids.household)
    const edit: KeptEdit = {
      ...base,
      input: {
        ...base.input,
        categories: [
          {
            category_id: id,
            amount__from: base.input.amount__from,
            amount__to: base.input.amount__to,
          },
        ],
      },
      newTags: [{ id, input: { kind: 'category', name: 'Commute' } }],
    }
    await h.store.keep(bus.ref, edit, { always: false })
    await h.store.importAllAsIs()
    const row = (await liveRows()).find((t) => t.account_id__from === h.ids.cash)!
    expect(row.categories.map((c) => c.category_id)).toEqual([id])
    expect((await held.tags!.findById(id))?.name).toBe('Commute')
  })

  it('MLOVER-01.3 a newer export staged in another tab: Save now of the older line says it is no longer in the review, writing nothing', async () => {
    await answered()
    await dropExport(
      mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')),
      'monday.csv',
    )
    const ref = refOf('Bus')
    const b = await secondTab()
    h.tick() // a later drop
    await b.addFiles([
      new File(
        [
          mlCsv(
            mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
            mlRow(2, 'Tram', '-3.00', 'Household', 'Wallet', '05/11/2026'),
          ),
        ],
        'friday.csv',
        { type: 'text/csv' },
      ),
    ])
    await expect(h.store.saveNow(ref, null, { always: false })).rejects.toThrow(LINE_GONE)
    expect(await liveRows()).toEqual([])
    expect(await held.importLines!.ofSource('moneylover-csv')).toEqual([])
  })

  it('MLOVER-07.3 a kept edit of an Add line naming a merchant the import stages to make: Save now makes the merchant with the row', async () => {
    await answered()
    await dropExport(mlCsv(mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026')))
    // As a bank line's merchant to make: staged in `new_tags`, which the dialog offers.
    const kiosk = newShortId()
    await held.staging!.setValue('new_tags', [{ id: kiosk, kind: 'merchant', name: 'Kiosk' }])
    await h.store.load()
    const bus = mlLine('Bus')
    await h.store.keep(bus.ref, h.editOf(bus, h.ids.household, { merchant_id: kiosk }), {
      always: false,
    })
    await h.store.saveNow(bus.ref, null, { always: false })
    const row = (await liveRows()).find((t) => t.account_id__from === h.ids.cash)
    expect(row?.merchant_id).toBe(kiosk)
    expect((await held.tags!.findById(kiosk))?.name).toBe('Kiosk')
  })
})

describe("MoneyLover's balance after an Import (MLOVER-08.1)", () => {
  /**
   * Where the correction goes: one millisecond after Cash's last row dated on or before the
   * export's last day, a row an Add line made at noon of its day in Berlin (the harness's zone).
   */
  const justAfterNoon = (day: string) => localMoment(`${day}T12:00:00.001+01:00`, 'Europe/Berlin')
  const cashAt = (wall: string) =>
    balanceBefore(
      held.db!,
      h.ids.cash,
      new Date(momentFromWallSeconds(wall.slice(0, 10), wall.slice(11), 'Europe/Berlin').local),
    )

  it("MLOVER-08.1 an Import that skipped an adjustment on an Add account whose balance differs offers MoneyLover's balance at the end of the export's last day; correctToMoneyLover makes it, and Undo leaves it", async () => {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Bus', '-2.40', 'Household', 'Wallet', '06/11/2026'),
      ),
    )
    expect(mlLine('Adjust Balance').ml.outcome).toMatchObject({ kind: 'skip' })
    const result = await h.store.importAllAsIs()
    const at = justAfterNoon('2026-11-06') // Bus, Cash's last row of the export's days
    expect(result.ml_corrections).toEqual([{ account_id: h.ids.cash, amount: eur(-1120), at }])
    expect(await cashAt('2026-11-07 00:00:00')).toEqual(eur(-1440))

    await h.store.correctToMoneyLover(h.ids.cash)
    expect(h.store.result?.ml_corrections).toEqual([
      { account_id: h.ids.cash, amount: eur(-1120), at, done: true },
    ])
    const [correction] = await held.balanceCorrections!.list([h.ids.cash])
    expect(correction).toMatchObject({ balance: eur(-1120), corrected_at: at })
    expect(await cashAt('2026-11-07 00:00:00')).toEqual(eur(-1120))
    // Made once: the offer is done.
    await expect(h.store.correctToMoneyLover(h.ids.cash)).rejects.toThrow(ML_CORRECTION_GONE)
    expect(await held.balanceCorrections!.list([h.ids.cash])).toHaveLength(1)

    // The correction is no write of the Import: its Undo stays offered, and leaves it.
    await h.store.settled()
    expect(h.store.canUndo).toBe(true)
    await h.store.undoLast(result.stamp)
    expect((await liveRows()).filter((t) => t.account_id__from === h.ids.cash)).toEqual([])
    expect(await held.balanceCorrections!.findById(correction!.id)).toMatchObject({
      deleted_at_utc: null,
    })
  })

  it("MLOVER-08.1 two MoneyLover accounts answered Add onto one account: MoneyLover's balance is the sum over both", async () => {
    await answered()
    await rules(accountRule('Purse', h.ids.cash, 'add'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Coins', '-1.50', 'Household', 'Purse', '04/11/2026'),
        mlRow(4, 'Adjust Balance', '0.70', 'Household', 'Purse', '05/11/2026'),
      ),
    )
    const result = await h.store.importAllAsIs()
    expect(result.ml_corrections).toEqual([
      {
        account_id: h.ids.cash,
        amount: eur(-960),
        at: justAfterNoon('2026-11-04'), // Coins: no row of Cash on the 5th
      },
    ])
  })

  it("MLOVER-08.1 rows an earlier Import of the export took still count in MoneyLover's balance", async () => {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Bus', '-2.40', 'Household', 'Wallet', '06/11/2026'),
      ),
    )
    await h.store.setTicked([refOf('Adjust Balance'), refOf('Bus')], false)
    await h.store.importSelected()
    h.store.dismissResult()
    expect(h.store.moneyloverStaged.map((l) => l.line.text)).toEqual(['Adjust Balance', 'Bus'])
    await h.store.setTicked([refOf('Adjust Balance'), refOf('Bus')], true)
    const result = await h.store.importAllAsIs()
    expect(result.ml_corrections).toEqual([
      {
        account_id: h.ids.cash,
        amount: eur(-1120),
        at: justAfterNoon('2026-11-06'),
      },
    ])
  })

  it('MLOVER-08.1 a MoneyLover account answered Add whose rows all left with an earlier Import still counts, by its rule', async () => {
    await answered()
    await rules(accountRule('Purse', h.ids.cash, 'add'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Coins', '-1.50', 'Household', 'Purse', '04/11/2026'),
      ),
    )
    await h.store.setTicked([refOf('Lunch'), refOf('Adjust Balance')], false)
    await h.store.importSelected()
    h.store.dismissResult()
    expect(h.store.moneyloverParts.map((p) => p.key)).toEqual([partOf('Wallet')])
    await h.store.setTicked([refOf('Lunch'), refOf('Adjust Balance')], true)
    const result = await h.store.importAllAsIs()
    expect(result.ml_corrections).toEqual([
      {
        account_id: h.ids.cash,
        amount: eur(-1030),
        at: justAfterNoon('2026-11-04'),
      },
    ])
  })

  it('MLOVER-08.1 an Import that skipped no adjustment offers none, whatever the balances', async () => {
    await answered()
    await h.holds(h.ids.cash, '5.00', '2026-11-01 09:00:00')
    await dropExport(mlCsv(mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026')))
    const result = await h.store.importAllAsIs()
    expect(await cashAt('2026-11-03 00:00:00')).toEqual(eur(-700))
    expect(result.ml_corrections).toBeUndefined()
  })

  it('MLOVER-08.1 a MoneyLover account answered Add onto the account that the export lacks offers none: its balance is not in the export', async () => {
    await answered()
    await rules(accountRule('Purse', h.ids.cash, 'add'))
    await dropExport(
      mlCsv(mlRow(1, 'Coins', '-1.50', 'Household', 'Purse', '02/11/2026')),
      'purse.csv',
    )
    await h.store.importAllAsIs()
    h.store.dismissResult()
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
      ),
      'wallet.csv',
    )
    const result = await h.store.importAllAsIs()
    expect(result.ml_corrections).toBeUndefined()
  })

  it('MLOVER-08.1 an export with rows it could not read offers none', async () => {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Bus', 'lots', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    expect(h.store.files[0]!.note).toContain('1 row not read')
    const result = await h.store.importAllAsIs()
    expect(result.ml_corrections).toBeUndefined()
  })

  it('MLOVER-08.1 an export that starts after the earliest row imported from those accounts offers none (R17)', async () => {
    await answered()
    await dropExport(
      mlCsv(mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026')),
      'october.csv',
    )
    await h.store.importAllAsIs()
    h.store.dismissResult()
    await dropExport(
      mlCsv(
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '10/11/2026'),
        mlRow(3, 'Bus', '-2.40', 'Household', 'Wallet', '12/11/2026'),
      ),
      'november.csv',
    )
    const result = await h.store.importAllAsIs()
    expect(result.ml_corrections).toBeUndefined()
  })

  it("MLOVER-08.1 balances that agree at the end of the export's last day offer none", async () => {
    await answered()
    await h.holds(h.ids.cash, '3.20', '2026-11-01 09:00:00')
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
      ),
    )
    const result = await h.store.importAllAsIs()
    expect(await cashAt('2026-11-04 00:00:00')).toEqual(eur(-880))
    expect(result.ml_corrections).toBeUndefined()
  })

  it("MLOVER-08.1 a row of the export's last day made in a zone far west of home comes before the correction: after it the account holds MoneyLover's balance", async () => {
    await answered()
    await useTimeSettingsStore().setHomeZone('Asia/Tbilisi')
    await h.store.load()
    // Pavel's card payment in Los Angeles on 6 Nov: the Add rows of that day are made there.
    await h.typed(-100, '2026-11-06 12:00:00', h.ids.household, {
      transaction_at: momentFromWallSeconds('2026-11-06', '10:00:00', 'America/Los_Angeles'),
    })
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Bus', '-2.40', 'Household', 'Wallet', '06/11/2026'),
      ),
    )
    const result = await h.store.importAllAsIs()
    const bus = (await liveRows()).find((t) => t.amount__from.value === 240)!
    expect(bus.transaction_at.zone).toBe('America/Los_Angeles')
    expect(result.ml_corrections).toEqual([
      {
        account_id: h.ids.cash,
        amount: eur(-1120),
        at: localMoment('2026-11-06T12:00:00.001-08:00', 'America/Los_Angeles'),
      },
    ])
    await h.store.correctToMoneyLover(h.ids.cash)
    expect((await held.accounts!.findById(h.ids.cash))!.balance).toEqual(eur(-1120))
  })

  it("MLOVER-08.1 balances that agree in the statement's order offer none, a row of the export's last day made far west of home included", async () => {
    await answered()
    await useTimeSettingsStore().setHomeZone('Asia/Tbilisi')
    await h.store.load()
    await h.holds(h.ids.cash, '3.20', '2026-11-01 09:00:00')
    await h.typed(-100, '2026-11-06 12:00:00', h.ids.household, {
      transaction_at: momentFromWallSeconds('2026-11-06', '10:00:00', 'America/Los_Angeles'),
    })
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Bus', '-2.40', 'Household', 'Wallet', '06/11/2026'),
      ),
    )
    const result = await h.store.importAllAsIs()
    // 3.20 − 12.00 − 2.40 in the app, −12.00 + 3.20 − 2.40 in MoneyLover: Bus, at noon in Los
    // Angeles on the 6th, is the 7th already in Tbilisi, and still counts.
    expect((await held.accounts!.findById(h.ids.cash))!.balance).toEqual(eur(-1120))
    expect(result.ml_corrections).toBeUndefined()
  })

  it('MLOVER-08.1 balances that agree at the end of the last day offer none, whatever a later row of the account changes', async () => {
    await answered()
    await h.holds(h.ids.cash, '3.20', '2026-11-01 09:00:00')
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Bus', '-2.40', 'Household', 'Wallet', '06/11/2026'),
      ),
    )
    await h.typed(-500, '2026-11-08 09:00:00', h.ids.household, { account_id__from: h.ids.cash })
    const result = await h.store.importAllAsIs()
    expect((await held.accounts!.findById(h.ids.cash))!.balance).toEqual(eur(-1620))
    expect(result.ml_corrections).toBeUndefined()
  })

  it('MLOVER-08.1 a row of a later day stays out of the comparison and after the correction', async () => {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
        mlRow(3, 'Bus', '-2.40', 'Household', 'Wallet', '06/11/2026'),
      ),
    )
    // Pavel's cash row of 8 Nov, after the export's last day.
    await h.typed(-500, '2026-11-08 09:00:00', h.ids.household, { account_id__from: h.ids.cash })
    const result = await h.store.importAllAsIs()
    expect(result.ml_corrections).toEqual([
      { account_id: h.ids.cash, amount: eur(-1120), at: justAfterNoon('2026-11-06') },
    ])
    await h.store.correctToMoneyLover(h.ids.cash)
    expect((await held.accounts!.findById(h.ids.cash))!.balance).toEqual(eur(-1620))
  })

  it('MLOVER-08.1 two MoneyLover accounts answered Add onto one account, each in its own export in review, offer none', async () => {
    await answered()
    await rules(accountRule('Purse', h.ids.cash, 'add'))
    await dropExport(
      mlCsv(
        mlRow(1, 'Lunch', '-12.00', 'Household', 'Wallet', '02/11/2026'),
        mlRow(2, 'Adjust Balance', '3.20', 'Household', 'Wallet', '03/11/2026'),
      ),
      'wallet.csv',
    )
    await dropExport(
      mlCsv(
        mlRow(1, 'Coins', '-1.50', 'Household', 'Purse', '04/11/2026'),
        mlRow(2, 'Adjust Balance', '0.70', 'Household', 'Purse', '05/11/2026'),
      ),
      'purse.csv',
    )
    expect(h.store.files.map((f) => f.name)).toEqual(['wallet.csv', 'purse.csv'])
    const result = await h.store.importAllAsIs()
    expect(result.ignored).toBe(2)
    expect(result.ml_corrections).toBeUndefined()
  })
})

describe('the rules list (saveRule)', () => {
  it('MLOVER-02.7 a MoneyLover part rule saved from the rules list: a mode change in place, an account or Ignore with replaces, which retires the old rule in the same write', async () => {
    const add = accountRule('Wallet', h.ids.cash, 'add')
    await rules(add)
    const partRules = async () =>
      (await held.importRules!.list()).filter((r) => r.source === 'moneylover-csv')
    const [saved] = await partRules()
    await h.store.saveRule({ ...add, outcome: { account_id: h.ids.cash, mode: 'augment' } })
    const inPlace = await partRules()
    expect(inPlace.map((r) => [r.id, r.outcome])).toEqual([
      [saved!.id, { account_id: h.ids.cash, mode: 'augment' }],
    ])
    const ignore = moneyLoverPartRule(partOf('Wallet'), { ignore: true }, inPlace)
    expect(ignore.replaces).toEqual([saved!.id])
    await h.store.saveRule(ignore)
    const now = await partRules()
    expect(now.map((r) => [r.id, r.outcome])).toEqual([[ruleId(ignore), { ignore: true }]])
    expect(h.store.rules.filter((r) => r.source === 'moneylover-csv').map((r) => r.id)).toEqual([
      ruleId(ignore),
    ])
  })
})

describe('sequences across the actions (test-writer, task 20)', () => {
  it('MLOVER-02.1 MLOVER-06.1 MLOVER-09.1 an account and a category answered and an offer taken, the page read again in another tab: the Import in it saves the rules and writes the line; Undo, then the same export again is the one in review and asks nothing', async () => {
    await rules(accountRule('Main card', h.ids.revolut, 'augment'))
    const typed = await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, {
      description__user: 'Bread and milk',
    })
    const file = await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), {
      account_id: h.ids.cash,
      mode: 'add',
    })
    await h.store.answerMoneyLoverCategory('Groceries', h.ids.groceries)
    await h.store.answerMoneyLoverCategory('Household', h.ids.household)
    await h.store.decideMoneyLover(
      mlLine('Bakery').ml.offers.find((o) => o.label === ML_WORDS.keepBoth)!,
    )

    // Nothing but staging holds it yet; another tab reads it all again.
    expect(
      (await held.importRules!.list()).filter((r) => r.pattern.type === 'ml_category'),
    ).toEqual([])
    const b = await secondTab()
    setActivePinia(otherPinia!)
    expect(b.moneyloverStaged.map((l) => l.line.text).sort()).toEqual(['Bakery', 'Bus'])
    expect(b.prompts).toEqual([])
    const result = await b.importAllAsIs()
    setActivePinia(h.pinia)
    expect(result.stamp).not.toBeNull()
    const rowsAfter = await liveRows()
    expect(rowsAfter.find((t) => t.id === typed.id)?.description__user).toBe(
      'Bread and milk; Bakery',
    )
    expect(rowsAfter.filter((t) => t.account_id__from === h.ids.cash)).toHaveLength(1)
    const live = (await held.importRules!.list()).filter((r) => r.source === 'moneylover-csv')
    expect(live.map((r) => r.pattern.type).sort()).toEqual([
      'ml_category',
      'ml_category',
      'part',
      'part',
    ])

    setActivePinia(otherPinia!)
    await b.undoLast(result.stamp!)
    setActivePinia(h.pinia)
    const rowsUndone = await liveRows()
    expect(rowsUndone.filter((t) => t.account_id__from === h.ids.cash)).toEqual([])
    expect(rowsUndone.find((t) => t.id === typed.id)?.description__user).toBe('Bread and milk')

    // Undo brought the export back into the review with its lines; the same export dropped again
    // is the one in review, nothing is staged twice, and nothing is asked: the rules stay answered.
    await h.store.load()
    expect(h.store.files.map((x) => x.name)).toEqual(['moneylover.csv'])
    await h.store.addFiles([
      new File(
        [
          mlCsv(
            mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
            mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
          ),
        ],
        'again.csv',
        { type: 'text/csv' },
      ),
    ])
    expect(h.store.files.map((x) => x.name)).toEqual(['moneylover.csv'])
    expect(h.store.moneyloverStaged.map((l) => l.line.text).sort()).toEqual(['Bakery', 'Bus'])
    expect(h.store.prompts).toEqual([])
    expect(mlLine('Bus').proposal).toMatchObject({ action: 'create' })
  })

  it('MLOVER-09.1 a category answered, then merged into another in Tags: the saved rule gives the one it was merged into', async () => {
    await rules(accountRule('Wallet', h.ids.cash, 'add'))
    await dropExport(mlCsv(mlRow(1, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026')))
    await h.store.answerMoneyLoverCategory('Gifts', h.ids.household)
    await h.store.importAllAsIs()
    h.store.dismissResult()
    const gifts = () =>
      held.importRules!.list().then((l) => l.find((r) => r.pattern.type === 'ml_category')!)
    expect((await gifts()).outcome).toEqual({ category_id: h.ids.household })

    await useTagsStore().merge(h.ids.household, h.ids.groceries)
    expect((await gifts()).outcome).toEqual({ category_id: h.ids.groceries })

    // A later export proposes the category it was merged into.
    await dropExport(mlCsv(mlRow(2, 'Roses', '-9.00', 'Gifts', 'Wallet', '08/11/2026')), 'next.csv')
    const roses = mlLine('Roses').proposal
    if (roses?.action !== 'create') throw new Error('the line proposes no row')
    expect(roses.input.categories.map((c) => c.category_id)).toEqual([h.ids.groceries])
  })

  it('MLOVER-09.1 a category answered and merged before any Import: the staged rule is saved with the merged tag too', async () => {
    await rules(accountRule('Wallet', h.ids.cash, 'add'))
    await dropExport(mlCsv(mlRow(1, 'Flowers', '-8.00', 'Gifts', 'Wallet', '05/11/2026')))
    await h.store.answerMoneyLoverCategory('Gifts', h.ids.household)
    await useTagsStore().merge(h.ids.household, h.ids.groceries)
    await h.store.importAllAsIs()
    const rule = (await held.importRules!.list()).find((r) => r.pattern.type === 'ml_category')!
    expect(rule.outcome).toEqual({ category_id: h.ids.groceries })
    const row = (await liveRows()).find((t) => t.account_id__from === h.ids.cash)!
    expect(row.categories.map((c) => c.category_id)).toEqual([h.ids.groceries])
  })

  it('MLOVER-07.3 G10 Keep for import with "Always" on a MoneyLover line keeps the edit and stages no text rule: the app never learns one from a MoneyLover note; no other line follows it', async () => {
    await answered()
    await dropExport(
      mlCsv(
        mlRow(1, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
        mlRow(2, 'Bus', '-2.60', 'Household', 'Wallet', '05/11/2026'),
      ),
    )
    const bus = mlLines().find((l) => l.proposal?.action === 'create')!
    const edit = h.editOf(bus, h.ids.groceries)
    expect(h.store.followersOf(bus.ref, edit)).toBe(0)
    await h.store.keep(bus.ref, edit, { always: true })
    expect((await stagedChoice(bus.ref))?.edit?.input.categories[0]?.category_id).toBe(
      h.ids.groceries,
    )
    expect((await stagedRules()).filter((r) => r.pattern.type === 'text')).toEqual([])
    const other = mlLines().find((l) => l.ref !== bus.ref)!
    expect(other.proposal).toMatchObject({
      action: 'create',
      input: { categories: [{ category_id: h.ids.household }] },
    })
    await h.store.importAllAsIs()
    expect((await held.importRules!.list()).filter((r) => r.pattern.type === 'text')).toEqual([])
  })

  it('MLOVER-07.3 G10 Keep for import "Always" on a bank line still stages its text rule: the MoneyLover routing leaves the bank alone', async () => {
    await answered()
    await dropBank(cardPayment('Corner Cafe', '2026-11-03 18:00:00', '-4.00'))
    const line = (h.store.review?.lines ?? []).find(
      (l) => l.ml === undefined && l.proposal?.action === 'create',
    )
    if (line === undefined) throw new Error('no bank line proposes a row')
    await h.store.keep(line.ref, h.editOf(line, h.ids.groceries), { always: true })
    expect((await stagedRules()).filter((r) => r.pattern.type === 'text')).toHaveLength(1)
  })

  it('MLOVER-01.3 Remove file of an export holding answers and offers: its lines and its answers go, the live rules stay, and a later export asks the account again only for what no rule answers', async () => {
    await rules(
      accountRule('Main card', h.ids.revolut, 'augment'),
      categoryRule('Groceries', h.ids.groceries),
    )
    await h.typed(-1240, '2026-11-03 18:00:00', h.ids.groceries, { description__user: 'Bread' })
    const file = await dropExport(
      mlCsv(
        mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026'),
        mlRow(2, 'Bus', '-2.40', 'Household', 'Wallet', '04/11/2026'),
      ),
    )
    await h.store.answerMoneyLoverPart(file.id, partOf('Wallet'), {
      account_id: h.ids.cash,
      mode: 'add',
    })
    await h.store.decideMoneyLover(
      mlLine('Bakery').ml.offers.find((o) => o.label === ML_WORDS.keepBoth)!,
    )
    await h.store.removeFile(file.id)
    expect(await held.staging!.files()).toEqual([])
    expect(await held.staging!.lines()).toEqual([])
    expect(h.store.moneyloverStaged).toEqual([])
    expect(
      (await held.importRules!.list()).filter((r) => r.source === 'moneylover-csv'),
    ).toHaveLength(2)
    expect(await mlMissing()).toBeNull()
    // The same export again: the choices went with the file, the offer is back undecided.
    await dropExport(
      mlCsv(mlRow(1, 'Bakery', '-12.40', 'Groceries', 'Main card', '03/11/2026')),
      'again.csv',
    )
    expect(mlLine('Bakery').ml.offers.some((o) => o.chosen)).toBe(false)
  })
})
