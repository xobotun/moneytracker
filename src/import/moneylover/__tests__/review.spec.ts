import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { ImportLine, ImportRule, Transaction } from '@/db/types'
import {
  CASH,
  FEES,
  FOOD,
  GROCERIES,
  HOLIDAY,
  HOUSEHOLD,
  JOINT,
  RAINY,
  REVOLUT,
  CSV_FILE,
  csv,
  expense,
  rule,
  snapshot,
  staged,
  tid,
} from '@/import/__tests__/reviewFixtures'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { otherZone } from '@/test-utils/zones'
import { buildReview } from '../../review'
import type { ReviewSnapshot } from '../../reviewSetup'
import type {
  LineChoice,
  MoneyLoverChoice,
  MoneyLoverExtras,
  ParsedLine,
  Review,
  StagedFile,
  StagedLine,
} from '../../types'
import { importLineId, importTransactionId, rawOf as rawOfLine } from '../../keys'
import { writeCommit } from '../../commit'
import { undoImport } from '../../undo'
import { closeWorld, newWorld, stage, type World as CommitWorld } from '../../__tests__/commitWorld'
import { asUuid } from '@/db/uuid'
import { MONEYLOVER_SOURCE } from '../types'
import { mlLineKey } from '../keys'
import { planMoneyLoverCommit } from '../commitPlan'
import { patched } from '../../reviewPatch'
import { tickedRefs } from '../../review'
import type { TransactionUpdateInput } from '@/db/repositories/TransactionsRepository'
import { assertTransactionRules } from '@/db/repositories/transactionRules'
import type { SqlExecutor } from '@/db/Database'
import {
  buildMoneyLoverReview,
  joinReviews,
  missingRef,
  moneyLoverRowRefusal,
  type MlReviewLine,
} from '../review'
import {
  ML_WORDS,
  WHY,
  aloneWords,
  groupOrRowWords,
  oneChargeWords,
  rowOrGroupWords,
} from '../words'
import { ML_FILE, eur, mlFile, mlLine, mlRecorded, mlSnapshot, mlStaged } from './mlFixtures'

// The MoneyLover review over hand-built snapshots: one test per row of the build plan's Task 16
// decision table, titled with the row's story ID. Every value is made up.

const PART = (account = 'Wallet', currency = 'EUR') => `moneylover-csv|${account}|${currency}|`
const augmentOn = (account: ShortId) => ({ account_id: account, mode: 'augment' as const })
const addOn = (account: ShortId) => ({ account_id: account, mode: 'add' as const })
const categoryRule = (id: string, name: string, category: ShortId | null) =>
  rule(
    id,
    { type: 'ml_category', name },
    category === null ? {} : { category_id: category },
  ) as ImportRule

interface World {
  lines: ParsedLine[]
  answers?: StagedFile['answers']
  choices?: Record<number, LineChoice>
  rows?: Transaction[]
  recorded?: ImportLine[]
  rules?: ImportRule[]
  statementDays?: Map<ShortId, string>
  stagedStatement?: Set<string>
  statementLines?: Map<UUID, ImportLine[]>
  missingChoices?: Map<string, LineChoice>
  file?: Partial<StagedFile>
}

/** A snapshot of one MoneyLover export, Wallet answered Augment on Revolut EUR unless `answers` say otherwise. */
function world(w: World): ReviewSnapshot {
  const file = mlFile({ answers: w.answers ?? { [PART()]: augmentOn(REVOLUT) }, ...w.file })
  const staged: StagedLine[] = w.lines.map((l) =>
    mlStaged(file.id, l, w.choices?.[l.position] ?? null),
  )
  return mlSnapshot({
    rules: w.rules ?? [],
    moneylover: {
      files: [file],
      lines: staged,
      missingChoices: w.missingChoices ?? new Map(),
      recorded: w.recorded ?? [],
      rows: w.rows ?? [],
      statementLines: w.statementLines ?? new Map(),
      // Revolut EUR's statements reach 30 Nov: an unmatched Augment line before it is asked (M15).
      statementDays: w.statementDays ?? new Map([[REVOLUT, '2026-11-30']]),
      stagedStatement: w.stagedStatement ?? new Set(),
      homeZone: 'Europe/Berlin',
    },
  })
}

const refOf = (line: ParsedLine) => `${ML_FILE}:${line.position}`
const review = (w: World) => buildMoneyLoverReview(world(w))
/** The review line holding `line`. */
function lineOf(lines: readonly MlReviewLine[], line: ParsedLine): MlReviewLine {
  const ref = refOf(line)
  const found = lines.find((l) => l.refs.includes(ref))
  if (found === undefined) throw new Error(`No review line holds ${ref}`)
  return found
}
const PATCH_KEYS = new Set(['description__user', 'categories'])
const STAMP = '2026-11-20T10:00:00.000Z'
/** A bank review with no line: the MoneyLover lines joined on their own. */
const emptyBank: Review = {
  lines: [],
  counts: { waits: 0, new: 0, pair: 0, completes: 0, adds: 0, seen: 0, dropped: 0 },
  prompts: [],
  before: [],
  new_tags: [],
}
/** A MoneyLover row's extras: a plain row in "Meals" unless `over` says otherwise. */
const extras = (over: Partial<MoneyLoverExtras>): MoneyLoverExtras => ({
  category: 'Meals',
  transfer: null,
  transfer_category: false,
  adjustment: false,
  ...over,
})
const pickOf = (id: UUID): LineChoice => ({ decision: { kind: 'pick', transaction_id: id } })
const addOf = (id: UUID): LineChoice => ({
  decision: { kind: 'add', transaction_id: id, use_bank_amount: false },
})
const mlChoice = (ml: MoneyLoverChoice): LineChoice => ({ ml })

/** A recorded line of `line` (its key, its raw) on `row`, under `account`. */
function recordedOf(
  line: ParsedLine,
  over: Partial<ImportLine> & { account?: ShortId } = {},
): ImportLine {
  const { account = REVOLUT, ...rest } = over
  return mlRecorded({
    date: line.date!,
    account,
    line_key: mlLineKey(line),
    raw: { ...line.raw },
    state: 'joined',
    ...rest,
  })
}

describe('the MoneyLover review, one row of the decision table each', () => {
  it('MLOVER-04.1 (M1, W1) adds its note to the one row of its day and amount, ticked, both apps compared', () => {
    const line = mlLine({ position: 1 })
    const row = expense(-1250, '2026-11-10 13:05:00')
    const r = review({ lines: [line], rows: [row] })
    const l = lineOf(r.lines, line)
    expect(l.group).toBe('adds')
    expect(l.ticked).toBe(true)
    expect(l.ml.outcome).toMatchObject({
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [refOf(line)],
      patch: { description__user: 'Lunch' },
    })
    expect(l.proposal).toEqual({
      action: 'add',
      transaction_id: row.id,
      patch: { description__user: 'Lunch' },
    })
    expect(l.ml.compare).toEqual([
      {
        transaction_id: row.id,
        app: { categories: [GROCERIES], note: null, amount: eur(-1250), when: row.transaction_at },
        moneylover: [
          {
            ref: refOf(line),
            category: 'Meals',
            note: 'Lunch',
            amount: eur(-1250),
            date: '2026-11-10',
          },
        ],
      },
    ])
    expect(l.ml.keys[refOf(line)]?.id).toBe(l.key?.id)
    expect(l.ml.proposed).toBe('augment')
    expect(l.ml.by).toBe('app')
  })

  it('MLOVER-06.1 (M1, W3) keeps his note, ticked, offering "Use MoneyLover\'s" and "Keep both"', () => {
    const line = mlLine({ position: 1 })
    const row = expense(-1250, '2026-11-10 13:05:00', { description__user: 'Bread and milk' })
    const rules = [categoryRule('1', 'Meals', GROCERIES)]
    const l = lineOf(review({ lines: [line], rows: [row], rules }).lines, line)
    expect(l.group).toBe('adds')
    expect(l.ticked).toBe(true)
    expect(l.ml.outcome).toMatchObject({ kind: 'augment', patch: {} })
    expect(l.ml.offers.map((o) => [o.label, o.set, o.chosen])).toEqual([
      [ML_WORDS.useMoneyLovers, { note: 'moneylover' }, false],
      [ML_WORDS.keepBoth, { note: 'both' }, false],
    ])
    // Taken, "Keep both" writes his, then MoneyLover's.
    const both = lineOf(
      review({ lines: [line], rows: [row], rules, choices: { 1: mlChoice({ note: 'both' }) } })
        .lines,
      line,
    )
    expect(both.ml.outcome).toMatchObject({ patch: { description__user: 'Bread and milk; Lunch' } })
    expect(both.ml.offers.find((o) => o.label === ML_WORDS.keepBoth)?.chosen).toBe(true)
    expect(both.ml.by).toBe('pavel')
  })

  it('MLOVER-06.6 (M1, another category) offers "Use MoneyLover\'s category" and keeps the row\'s', () => {
    const line = mlLine({ position: 1 })
    const row = expense(-1250, '2026-11-10 13:05:00', { description__user: 'Lunch' })
    const rules = [categoryRule('1', 'Meals', FOOD)]
    const l = lineOf(review({ lines: [line], rows: [row], rules }).lines, line)
    expect(l.group).toBe('adds')
    expect(l.ticked).toBe(true)
    expect(l.ml.outcome).toMatchObject({ kind: 'augment', patch: {} })
    expect(l.ml.offers).toEqual([
      { label: ML_WORDS.useCategory, set: { category: true }, refs: [refOf(line)], chosen: false },
    ])
    const taken = lineOf(
      review({ lines: [line], rows: [row], rules, choices: { 1: mlChoice({ category: true }) } })
        .lines,
      line,
    )
    expect(taken.ml.outcome).toMatchObject({
      patch: {
        categories: [{ category_id: FOOD, amount__from: eur(1250), amount__to: eur(1250) }],
      },
    })
  })

  it('MLOVER-06.7 (M1, the same category and note) still shows both apps side by side', () => {
    const line = mlLine({ position: 1 })
    const row = expense(-1250, '2026-11-10 13:05:00', { description__user: 'Lunch' })
    const l = lineOf(
      review({ lines: [line], rows: [row], rules: [categoryRule('1', 'Meals', GROCERIES)] }).lines,
      line,
    )
    expect(l.group).toBe('adds')
    expect(l.ml.offers).toEqual([])
    expect(l.ml.compare).toHaveLength(1)
    expect(l.ml.compare[0]!.app).toMatchObject({ categories: [GROCERIES], note: 'Lunch' })
    expect(l.ml.compare[0]!.moneylover).toMatchObject([{ category: 'Meals', note: 'Lunch' }])
  })

  it('MLOVER-04.2 (M3, M3a, M5, M6) waits with the one row proposed, its add preselected, both apps compared', () => {
    const line = mlLine({ position: 1 })
    const purse = mlLine({ position: 2, product: 'Purse', date: '2026-11-20', amount: eur(-300) })
    const answers = { [PART()]: augmentOn(REVOLUT), [PART('Purse')]: augmentOn(CASH) }
    const cases: [string, Transaction][] = [
      ['near_day', expense(-1250, '2026-11-11 09:00:00')],
      ['days_2_3', expense(-1250, '2026-11-13 09:00:00')],
      ['minor_unit', expense(-1251, '2026-11-10 09:00:00')],
      ['other_account', expense(-1250, '2026-11-10 09:00:00', { account_id__from: CASH })],
    ]
    for (const [why, row] of cases) {
      const l = lineOf(review({ lines: [line, purse], rows: [row], answers }).lines, line)
      expect(l.group, why).toBe('waits')
      expect(l.ticked, why).toBe(false)
      expect(l.proposal, why).toBeNull()
      expect(l.ml.outcome, why).toBeNull()
      expect(l.preselected, why).toEqual({
        kind: 'add',
        transaction_id: row.id,
        use_bank_amount: false,
      })
      expect(
        l.candidates.map((c) => c.transaction.id),
        why,
      ).toEqual([row.id])
      expect(
        l.ml.compare.map((c) => c.transaction_id),
        why,
      ).toEqual([row.id])
      expect(l.ml.proposed, why).toBe('wait')
    }
  })

  it('MLOVER-04.2 (M4) waits with no preselected row, both apps compared for each candidate', () => {
    const line = mlLine({ position: 1 })
    const a = expense(-1250, '2026-11-10 09:00:00')
    const b = expense(-1250, '2026-11-10 18:00:00')
    const l = lineOf(review({ lines: [line], rows: [a, b] }).lines, line)
    expect(l.group).toBe('waits')
    expect(l.ticked).toBe(false)
    expect(l.preselected).toBeNull()
    expect(l.ml.compare.map((c) => c.transaction_id)).toEqual([a.id, b.id])
    expect(l.choices).toEqual(
      expect.arrayContaining([
        { kind: 'add', transaction_id: a.id, use_bank_amount: false },
        { kind: 'add', transaction_id: b.id, use_bank_amount: false },
      ]),
    )
  })

  it('MLOVER-04.5 (M5a, either mode) offers the near row under Pick and "Add as a new row", nothing chosen', () => {
    const line = mlLine({ position: 1 })
    for (const answers of [{ [PART()]: augmentOn(REVOLUT) }, { [PART()]: addOn(REVOLUT) }]) {
      const near = expense(-1400, '2026-11-10 09:00:00')
      const l = lineOf(review({ lines: [line], rows: [near], answers }).lines, line)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.preselected).toBeNull()
      expect(l.choices[0]).toEqual({ kind: 'pick', transaction_id: near.id })
      expect(l.choices).toContainEqual({ kind: 'separate' })
      expect(l.ml.compare.map((c) => c.transaction_id)).toEqual([near.id])
    }
  })

  it('MLOVER-06.2 a pick of a row is an augment of that row: its note and category only', () => {
    const line = mlLine({ position: 1 })
    const row = expense(-3000, '2026-11-12 09:00:00')
    const l = lineOf(
      review({ lines: [line], rows: [row], choices: { 1: pickOf(row.id) } }).lines,
      line,
    )
    expect(l.group).toBe('adds')
    expect(l.ticked).toBe(true)
    expect(l.ml.by).toBe('pavel')
    expect(l.ml.outcome).toMatchObject({ kind: 'augment', transaction_id: row.id, leg: REVOLUT })
    const o = l.ml.outcome as Extract<NonNullable<typeof l.ml.outcome>, { kind: 'augment' }>
    expect(Object.keys(o.patch).every((k) => PATCH_KEYS.has(k))).toBe(true)
    expect(o.patch).toEqual({ description__user: 'Lunch' })
  })

  describe('groups found by their sums', () => {
    const household = mlLine({
      position: 1,
      date: '2026-11-07',
      amount: eur(-1800),
      text: 'Pots',
      ml: extras({ category: 'Household' }),
    })
    const garden = mlLine({
      position: 2,
      date: '2026-11-07',
      amount: eur(-1200),
      text: 'Seeds',
      ml: extras({ category: 'Garden' }),
    })
    const mapped = [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', FOOD)]

    it('MLOVER-05.1 (M7) proposes "These rows are one charge" as one waiting line, both apps compared per member', () => {
      const row = expense(-3000, '2026-11-07 16:00:00')
      const r = review({ lines: [household, garden], rows: [row], rules: mapped })
      const l = lineOf(r.lines, household)
      expect(lineOf(r.lines, garden)).toBe(l)
      expect(l.refs).toEqual([refOf(household), refOf(garden)])
      expect(l.group).toBe('waits')
      expect(l.reason).toBe('ml_group')
      expect(l.ticked).toBe(false)
      expect(l.preselected).toBeNull()
      expect(l.why).toContain(ML_WORDS.oneCharge)
      expect(l.choices).toContainEqual({
        kind: 'add',
        transaction_id: row.id,
        use_bank_amount: false,
      })
      expect(l.ml.compare).toHaveLength(1)
      expect(l.ml.compare[0]!.moneylover.map((m) => [m.ref, m.category, m.note])).toEqual([
        [refOf(household), 'Household', 'Pots'],
        [refOf(garden), 'Garden', 'Seeds'],
      ])
      expect(l.ml.outcome).toBeNull()
    })

    it("MLOVER-05.1 (M7 confirmed, every category mapped) augments the row with the group's parts", () => {
      const row = expense(-3000, '2026-11-07 16:00:00')
      const choices = { 1: addOf(row.id), 2: addOf(row.id) }
      const l = lineOf(
        review({ lines: [household, garden], rows: [row], rules: mapped, choices }).lines,
        household,
      )
      expect(l.group).toBe('adds')
      expect(l.ticked).toBe(true)
      expect(l.ml.by).toBe('pavel')
      expect(l.ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
        refs: [refOf(household), refOf(garden)],
        patch: {
          description__user: 'Pots; Seeds',
          categories: [
            { category_id: HOUSEHOLD, amount__from: eur(1800), amount__to: eur(1800) },
            { category_id: FOOD, amount__from: eur(1200), amount__to: eur(1200) },
          ],
        },
      })
      expect(Object.keys(l.ml.keys)).toEqual([refOf(household), refOf(garden)])
    })

    it('MLOVER-05.1 (S6: M7 confirmed, a member unmapped) waits on its category question', () => {
      const row = expense(-3000, '2026-11-07 16:00:00')
      const choices = { 1: addOf(row.id), 2: addOf(row.id) }
      const r = review({
        lines: [household, garden],
        rows: [row],
        rules: [categoryRule('1', 'Household', HOUSEHOLD)],
        choices,
      })
      const l = lineOf(r.lines, household)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.missing).toEqual(['ml_category'])
      expect(l.ml.waits_on).toEqual([{ kind: 'ml_category', name: 'Garden' }])
      expect(l.ml.outcome).toBeNull()
      expect(r.prompts).toContainEqual({ kind: 'ml_category', name: 'Garden' })
    })

    it('MLOVER-09.1 a split waits, saying why, on a category deleted since or answered "No category" on an expense', () => {
      const row = expense(-3000, '2026-11-07 16:00:00')
      const choices = { 1: addOf(row.id), 2: addOf(row.id) }
      const gone = 'catGone00001' as ShortId
      const deleted = review({
        lines: [household, garden],
        rows: [row],
        rules: [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', gone)],
        choices,
      })
      // A rule naming a tag the tags table holds deleted: asked again.
      const s = world({
        lines: [household, garden],
        rows: [row],
        rules: [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', gone)],
        choices,
      })
      const withGone = buildMoneyLoverReview({
        ...s,
        tags: [
          ...s.tags,
          { ...s.tags[0]!, id: gone, deleted_at_utc: new Date('2026-11-01T00:00:00Z') },
        ],
      })
      expect(lineOf(deleted.lines, household).group).toBe('adds') // an id the tags do not hold is kept
      const l = lineOf(withGone.lines, household)
      expect(l.group).toBe('waits')
      expect(l.ml.waits_on).toEqual([{ kind: 'ml_category', name: 'Garden' }])
      // "No category" (a transfer category's answer) cannot be a part of an expense.
      const none = lineOf(
        review({
          lines: [household, garden],
          rows: [row],
          rules: [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', null)],
          choices,
        }).lines,
        household,
      )
      expect(none.group).toBe('waits')
      expect(none.missing).toEqual(['ml_category'])
      expect(none.why).toBe(WHY.noCategoryPart('Garden'))
      expect(none.ml.waits_on).toEqual([{ kind: 'ml_category', name: 'Garden' }])
    })

    it("MLOVER-05.3 (S5) waits on a row he split himself: Keep mine by default, Use MoneyLover's split offered", () => {
      const row = expense(-3000, '2026-11-07 16:00:00', {
        categories: [
          { category_id: GROCERIES, amount__from: eur(2000), amount__to: eur(2000) },
          { category_id: HOUSEHOLD, amount__from: eur(1000), amount__to: eur(1000) },
        ],
      })
      const choices = { 1: addOf(row.id), 2: addOf(row.id) }
      const l = lineOf(
        review({ lines: [household, garden], rows: [row], rules: mapped, choices }).lines,
        household,
      )
      expect(l.group).toBe('waits')
      expect(l.reason).toBe('ml_his_split')
      expect(l.ticked).toBe(false)
      expect(l.ml.offers.map((o) => [o.label, o.chosen])).toEqual([
        [ML_WORDS.keepMine, true],
        [ML_WORDS.useSplit, false],
      ])
      // Keep mine taken: the note goes in, his parts stay.
      const kept = lineOf(
        review({
          lines: [household, garden],
          rows: [row],
          rules: mapped,
          choices: {
            1: { ...addOf(row.id), ml: { split: 'mine' } },
            2: { ...addOf(row.id), ml: { split: 'mine' } },
          },
        }).lines,
        household,
      )
      expect(kept.group).toBe('adds')
      expect(kept.ml.outcome).toMatchObject({
        kind: 'augment',
        patch: { description__user: 'Pots; Seeds' },
      })
      expect((kept.ml.outcome as { patch: object }).patch).not.toHaveProperty('categories')
    })

    const taxi = mlLine({
      position: 3,
      date: '2026-11-08',
      amount: eur(-3000),
      text: 'Taxi',
      ml: extras({ category: 'Transport' }),
    })

    it('MLOVER-05.4 (M10 preselected) waits with the cover pre-picked, both apps compared per covered row', () => {
      const a = expense(-1800, '2026-11-08 08:00:00', { merchant_id: 'mrcRewe00001' as ShortId })
      const b = expense(-1200, '2026-11-08 19:00:00', { merchant_id: 'mrcRewe00001' as ShortId })
      const l = lineOf(review({ lines: [taxi], rows: [a, b] }).lines, taxi)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.ml.offers).toEqual([
        {
          label: 'Covers 2 of your rows',
          set: { covers: [a.id, b.id].sort() },
          refs: [refOf(taxi)],
          chosen: true,
        },
      ])
      expect(l.ml.by).toBe('app')
      expect(l.ml.compare.map((c) => c.transaction_id).sort()).toEqual([a.id, b.id].sort())
      expect(l.ml.outcome).toBeNull()
    })

    it('MLOVER-05.4 (M10 confirmed) writes the cover: its note on each covered row', () => {
      const a = expense(-1800, '2026-11-08 08:00:00')
      const b = expense(-1200, '2026-11-08 19:00:00')
      const l = lineOf(
        review({ lines: [taxi], rows: [a, b], choices: { 3: mlChoice({ covers: [a.id, b.id] }) } })
          .lines,
        taxi,
      )
      expect(l.group).toBe('adds')
      expect(l.ticked).toBe(true)
      expect(l.ml.outcome).toMatchObject({
        kind: 'cover',
        ref: refOf(taxi),
        rows: [
          { transaction_id: a.id, leg: REVOLUT, patch: { description__user: 'Taxi' } },
          { transaction_id: b.id, leg: REVOLUT, patch: { description__user: 'Taxi' } },
        ],
      })
    })

    it('MLOVER-05.1 (M11) lists each grouping that competes for the same rows, none preselected', () => {
      const x = expense(-3000, '2026-11-07 09:00:00')
      const y = expense(-3000, '2026-11-07 17:00:00')
      const r = review({ lines: [household, garden], rows: [x, y], rules: mapped })
      for (const line of [household, garden]) {
        const l = lineOf(r.lines, line)
        expect(l.refs).toEqual([refOf(line)])
        expect(l.group).toBe('waits')
        expect(l.reason).toBe('ml_group')
        expect(l.preselected).toBeNull()
        expect(l.choices).toEqual(
          expect.arrayContaining([
            { kind: 'add', transaction_id: x.id, use_bank_amount: false },
            { kind: 'add', transaction_id: y.id, use_bank_amount: false },
          ]),
        )
      }
    })
  })

  describe('lines that match nothing, by mode, and the folds', () => {
    const folded = (l: MlReviewLine, fold: string) => {
      expect(l.group).toBe('waits')
      expect(l.reason).toBe('ml_folded')
      expect(l.ticked).toBe(false)
      expect(l.proposal).toBeNull()
      expect(l.ml.outcome).toBeNull()
      expect(l.ml.fold).toBe(fold)
      expect(l.locked).toBe(true)
    }

    it('MLOVER-07.1 (M14) folds under "Waits for the bank\'s statement" on or after the newest statement day', () => {
      const line = mlLine({ position: 1 })
      const l = lineOf(
        review({ lines: [line], statementDays: new Map([[REVOLUT, '2026-11-10']]) }).lines,
        line,
      )
      folded(l, 'waits_for_statement')
      expect(l.why).toBe("Waits for the bank's statement")
    })

    it('MLOVER-07.1 (§4) folds a line 2 days from a staged statement line of its account, before any match', () => {
      const line = mlLine({ position: 1 })
      const row = expense(-1250, '2026-11-10 13:05:00')
      const l = lineOf(
        review({ lines: [line], rows: [row], stagedStatement: new Set([`${REVOLUT}|2026-11-12`]) })
          .lines,
        line,
      )
      folded(l, 'waits_for_statement')
      expect(l.ml.keys[refOf(line)]).toBeDefined()
    })

    it('MLOVER-07.2 (M15) asks "Add as a new row", "Pick one of my rows…" or Ignore, nothing chosen', () => {
      const line = mlLine({ position: 1 })
      const older = expense(-4000, '2026-11-05 10:00:00')
      const l = lineOf(review({ lines: [line], rows: [older] }).lines, line)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.preselected).toBeNull()
      expect(l.choices).toEqual([
        { kind: 'separate' },
        { kind: 'pick', transaction_id: older.id },
        { kind: 'ignore' },
      ])
      expect(l.ml.outcome).toBeNull()
    })

    it("MLOVER-07.3 (M16) adds a new row at noon of its date in zoneFor's zone, ticked once its category is mapped", () => {
      const line = mlLine({ position: 1 })
      const answers = { [PART()]: addOn(CASH) }
      const rules = [categoryRule('1', 'Meals', FOOD)]
      const l = lineOf(review({ lines: [line], answers, rules }).lines, line)
      expect(l.group).toBe('new')
      expect(l.ticked).toBe(true)
      expect(l.ml.outcome).toMatchObject({
        kind: 'create',
        refs: [refOf(line)],
        input: {
          account_id__from: CASH,
          amount__from: eur(1250),
          transaction_at: momentFromWallSeconds('2026-11-10', '12:00:00', 'Europe/Berlin'),
          transaction_at_source: 'date',
          categories: [{ category_id: FOOD, amount__from: eur(1250), amount__to: eur(1250) }],
          description__user: 'Lunch',
        },
      })
      // A row he typed elsewhere that morning gives the zone (zoneFor).
      const { zone } = otherZone(new Date('2026-11-10T12:00:00Z'))
      const typed = expense(-500, '2026-11-10 09:00:00', {
        account_id__from: JOINT,
        transaction_at: momentFromWallSeconds('2026-11-10', '09:00:00', zone),
      })
      const there = lineOf(review({ lines: [line], answers, rules, rows: [typed] }).lines, line)
      expect(there.ml.outcome).toMatchObject({
        input: { transaction_at: momentFromWallSeconds('2026-11-10', '12:00:00', zone) },
      })
      // With no category mapped, it waits for its question.
      const waits = lineOf(review({ lines: [line], answers }).lines, line)
      expect(waits.group).toBe('waits')
      expect(waits.missing).toEqual(['ml_category'])
      expect(waits.ml.waits_on).toEqual([{ kind: 'ml_category', name: 'Meals' }])
    })

    it('MLOVER-04.6 (M16 with a candidate within 3 days) waits, the new row offered, unticked', () => {
      const line = mlLine({ position: 1 })
      const row = expense(-1250, '2026-11-12 10:00:00', { account_id__from: CASH })
      const l = lineOf(
        review({
          lines: [line],
          rows: [row],
          answers: { [PART()]: addOn(CASH) },
          rules: [categoryRule('1', 'Meals', FOOD)],
        }).lines,
        line,
      )
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.ml.outcome).toBeNull()
      expect(l.choices).toContainEqual({ kind: 'separate' })
    })

    it('MLOVER-02.3 (M17) folds the lines of an ignored account under "Account ignored", unkeyed', () => {
      const line = mlLine({ position: 1 })
      const row = expense(-1250, '2026-11-10 13:05:00')
      const l = lineOf(
        review({ lines: [line], rows: [row], answers: { [PART()]: { ignore: true } } }).lines,
        line,
      )
      folded(l, 'account_ignored')
      expect(l.why).toBe('Account ignored')
      expect(l.key).toBeNull()
      expect(l.ml.keys).toEqual({})
    })

    it('MLOVER-02.7 folds the lines of an account still asked (two devices answered it differently)', () => {
      const line = mlLine({ position: 1 })
      const rules = [
        rule('10', { type: 'part', part: PART() }, { account_id: REVOLUT, mode: 'augment' }),
        rule('11', { type: 'part', part: PART() }, { account_id: CASH, mode: 'add' }),
      ]
      const l = lineOf(review({ lines: [line], answers: {}, rules }).lines, line)
      folded(l, 'account_asked')
      expect(l.ml.mode).toBeNull()
      expect(l.ml.keys).toEqual({})
    })

    it("MLOVER-08.1 (M13) ignores MoneyLover's balance adjustment by default, in any mode", () => {
      const line = mlLine({ position: 1, text: 'Adjust Balance', ml: extras({ adjustment: true }) })
      for (const answers of [{ [PART()]: augmentOn(REVOLUT) }, { [PART()]: addOn(CASH) }]) {
        const row = expense(-1250, '2026-11-10 13:05:00')
        const l = lineOf(review({ lines: [line], rows: [row], answers }).lines, line)
        expect(l.group).toBe('new')
        expect(l.ticked).toBe(true)
        expect(l.why).toBe(WHY.adjustment)
        expect(l.why).toBe("MoneyLover's balance adjustment: ignored")
        expect(l.ml.outcome).toEqual({ kind: 'skip', ref: refOf(line) })
      }
    })
  })

  describe('transfers', () => {
    const send = mlLine({
      position: 1,
      amount: eur(-5000),
      text: 'Send to Kids',
      ml: extras({ category: 'Money out', transfer: 'send', transfer_category: true }),
    })
    const receive = mlLine({
      position: 2,
      product: 'Kids',
      amount: eur(5000),
      text: 'Received from Wallet',
      ml: extras({ category: 'Money in', transfer: 'receive', transfer_category: true }),
    })
    const noCategory = [categoryRule('1', 'Money out', null), categoryRule('2', 'Money in', null)]

    it('MLOVER-07.4 (T1) makes one transfer of both sides on Add accounts, one review line', () => {
      const r = review({
        lines: [send, receive],
        answers: { [PART()]: addOn(CASH), [PART('Kids')]: addOn(HOLIDAY) },
        rules: noCategory,
      })
      const l = lineOf(r.lines, send)
      expect(lineOf(r.lines, receive)).toBe(l)
      expect(r.lines.filter((x) => x === l)).toHaveLength(1)
      expect(l.group).toBe('new')
      expect(l.ticked).toBe(true)
      expect(l.ml.outcome).toMatchObject({
        kind: 'create',
        refs: [refOf(send), refOf(receive)],
        input: {
          account_id__from: CASH,
          account_id__to: HOLIDAY,
          amount__from: eur(5000),
          amount__to: eur(5000),
        },
      })
      expect(Object.keys(l.ml.keys).sort()).toEqual([refOf(send), refOf(receive)].sort())
    })

    it('MLOVER-05.6 a new transfer writes its two notes as one text, as an update of its row joins them (S7)', () => {
      const rent = mlLine({ ...send, text: 'Rent 50', raw: undefined })
      const share = mlLine({ ...receive, text: 'Rent share', raw: undefined })
      const l = lineOf(
        review({
          lines: [rent, share],
          answers: { [PART()]: addOn(CASH), [PART('Kids')]: addOn(HOLIDAY) },
          rules: noCategory,
        }).lines,
        rent,
      )
      // The total is taken out of "Rent 50", and "Rent" stands in "Rent share" as whole words.
      expect(l.ml.outcome).toMatchObject({
        kind: 'create',
        input: { description__user: 'Rent share' },
      })
    })

    it('MLOVER-07.4 (T5) proposes the line as the other side of the expense its partner filled in', () => {
      const out = mlLine({
        position: 1,
        product: 'Main',
        amount: eur(-5000),
        text: 'Send to Wallet',
        ml: extras({ category: 'Money out', transfer: 'send', transfer_category: true }),
      })
      const into = mlLine({
        position: 2,
        amount: eur(5000),
        text: 'Received from Main',
        ml: extras({ category: 'Money in', transfer: 'receive', transfer_category: true }),
      })
      const row = expense(-5000, '2026-11-10 11:00:00')
      const r = review({
        lines: [out, into],
        rows: [row],
        answers: { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) },
        rules: noCategory,
      })
      expect(lineOf(r.lines, out).ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
      })
      const l = lineOf(r.lines, into)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.preselected).toEqual({ kind: 'link_transfer', transaction_id: row.id })
      // Taken, the line gives the row its other side.
      const taken = lineOf(
        review({
          lines: [out, into],
          rows: [row],
          answers: { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) },
          rules: noCategory,
          choices: { 2: { decision: { kind: 'link_transfer', transaction_id: row.id } } },
        }).lines,
        into,
      )
      expect(taken.group).toBe('pair')
      expect(taken.ticked).toBe(true)
      // Its partner fills in the row in this build: one outcome writes both (fix round 1, I2).
      expect(taken.ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
        patch: { account_id__to: CASH },
        written: { [refOf(into)]: { leg: CASH } },
      })
      // Its partner seen before (its line recorded on the row): the other side alone.
      const seen = recordedOf(out, { transaction_id: row.id, written: { leg: REVOLUT } })
      const alone = lineOf(
        review({
          lines: [out, into],
          rows: [row],
          recorded: [seen],
          answers: { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) },
          rules: noCategory,
          choices: { 2: { decision: { kind: 'link_transfer', transaction_id: row.id } } },
        }).lines,
        into,
      )
      expect(alone.refs).toEqual([refOf(into)])
      expect(alone.ml.outcome).toMatchObject({
        kind: 'other_side',
        transaction_id: row.id,
        patch: { account_id__to: CASH },
        written: { leg: CASH },
      })
    })
  })

  describe('a re-import', () => {
    const statement = (row: Transaction) =>
      new Map([
        [row.id, [mlRecorded({ source: 'revolut-csv', transaction_id: row.id, account: REVOLUT })]],
      ])

    it('MLOVER-03.3 (R1, R9, R10) shows a row seen before under Seen before and writes nothing', () => {
      const line = mlLine({ position: 1 })
      const row = expense(-1250, '2026-11-10 13:05:00', { description__user: 'Lunch' })
      const cases: [string, ImportLine, Transaction[]][] = [
        [
          'R1',
          recordedOf(line, {
            transaction_id: row.id,
            written: { leg: REVOLUT, description__user: 'Lunch' },
          }),
          [row],
        ],
        ['R9', recordedOf(line, { transaction_id: tid(), written: { leg: REVOLUT } }), [row]],
        ['R10', recordedOf(line, { state: 'skipped', transaction_id: null }), [row]],
      ]
      for (const [name, recorded, rows] of cases) {
        const l = lineOf(review({ lines: [line], rows, recorded: [recorded] }).lines, line)
        expect(l.group, name).toBe('seen')
        expect(l.ticked, name).toBe(false)
        expect(l.ml.outcome, name).toBeNull()
        expect(l.recorded?.id, name).toBe(recorded.id)
        expect(l.ml.proposed, name).toBe('seen')
      }
    })

    it('MLOVER-06.3 (R2) updates the note MoneyLover gave while the row still holds it, ticked', () => {
      const line = mlLine({ position: 1, text: 'Lunch with Anna' })
      const row = expense(-1250, '2026-11-10 13:05:00', { description__user: 'Lunch' })
      const recorded = recordedOf(line, {
        transaction_id: row.id,
        raw: { ...line.raw, Note: 'Lunch' },
        written: { leg: REVOLUT, description__user: 'Lunch' },
      })
      const l = lineOf(review({ lines: [line], rows: [row], recorded: [recorded] }).lines, line)
      expect(l.group).toBe('adds')
      expect(l.ticked).toBe(true)
      expect(l.why).toBe('Updates the note MoneyLover gave')
      expect(l.ml.outcome).toMatchObject({
        kind: 'update',
        transaction_id: row.id,
        refs: [refOf(line)],
        patch: { description__user: 'Lunch with Anna' },
      })
      expect(l.ml.proposed).toBe('update')
    })

    it('MLOVER-06.3 (R6) waits on parts he edited since: Keep mine by default, both splits compared', () => {
      const line = mlLine({ position: 1, ml: extras({ category: 'Groceries' }) })
      const row = expense(-1250, '2026-11-10 13:05:00', {
        categories: [
          { category_id: FOOD, amount__from: eur(1000), amount__to: eur(1000) },
          { category_id: HOUSEHOLD, amount__from: eur(250), amount__to: eur(250) },
        ],
      })
      const recorded = recordedOf(line, {
        transaction_id: row.id,
        raw: { ...line.raw, Category: 'Meals' },
        written: {
          leg: REVOLUT,
          categories: [{ category_id: FOOD, amount__from: eur(1250), amount__to: eur(1250) }],
        },
      })
      const l = lineOf(
        review({
          lines: [line],
          rows: [row],
          recorded: [recorded],
          rules: [categoryRule('1', 'Groceries', GROCERIES)],
        }).lines,
        line,
      )
      expect(l.group).toBe('waits')
      expect(l.reason).toBe('ml_his_split')
      expect(l.ml.offers.map((o) => [o.label, o.chosen])).toEqual([
        [ML_WORDS.keepMine, true],
        [ML_WORDS.useSplit, false],
      ])
      expect(l.ml.compare[0]!.app.categories).toEqual([FOOD, HOUSEHOLD])
      expect(l.ml.compare[0]!.moneylover).toMatchObject([{ category: 'Groceries' }])
    })

    // The old line of an edited row: the same note and category, another amount.
    const was = mlLine({ position: 9, amount: eur(-1240) })
    const oldOf = (over: Partial<ImportLine> & { account?: ShortId }) =>
      recordedOf(was, { raw: { ...was.raw }, ...over })

    it('MLOVER-03.5 (R8 on a row its Add made) waits, offering "Changed in MoneyLover: 12.40 → 14.20", no default', () => {
      const line = mlLine({ position: 1, amount: eur(-1420) })
      const row = expense(-1240, '2026-11-10 12:00:00', {
        account_id__from: CASH,
        transaction_at_source: 'date',
      })
      const old = oldOf({
        account: CASH,
        state: 'imported',
        transaction_id: row.id,
        written: { leg: CASH },
      })
      const w: World = {
        lines: [line],
        rows: [row],
        recorded: [old],
        answers: { [PART()]: addOn(CASH) },
      }
      const r = review(w)
      const l = lineOf(r.lines, line)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.preselected).toBeNull()
      expect(l.ml.outcome).toBeNull()
      expect(l.ml.offers).toEqual([
        {
          label: 'Changed in MoneyLover: 12.40 → 14.20',
          set: { update: true },
          refs: [refOf(line)],
          chosen: false,
        },
      ])
      // No second row, and the old line is not asked about.
      expect(r.lines.some((x) => x.ml.missing_line === old.id)).toBe(false)
      // Taken: an update of its row that replaces the old line.
      const taken = lineOf(review({ ...w, choices: { 1: mlChoice({ update: true }) } }).lines, line)
      expect(taken.group).toBe('adds')
      expect(taken.ml.outcome).toMatchObject({
        kind: 'update',
        transaction_id: row.id,
        replaces: [{ line_id: old.id, by: refOf(line) }],
        patch: { amount__from: eur(1420), amount__to: eur(1420) },
      })
    })

    it('MLOVER-03.5 (R8 whose old line augmented) is matched afresh: an augment of its old leg, replacing the old line', () => {
      const line = mlLine({ position: 1, amount: eur(-1240) })
      const bus = mlLine({ position: 2, date: '2026-11-08', amount: eur(-300), text: 'Bus' })
      const row = expense(-1240, '2026-11-10 08:00:00')
      const before = mlLine({ position: 9, date: '2026-11-09', amount: eur(-1240) })
      const old = recordedOf(before, { transaction_id: row.id, written: { leg: REVOLUT } })
      const l = lineOf(review({ lines: [line, bus], rows: [row], recorded: [old] }).lines, line)
      expect(l.group).toBe('adds')
      expect(l.ticked).toBe(true)
      expect(l.ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
        leg: REVOLUT,
        replaces: [{ line_id: old.id, by: refOf(line) }],
      })
    })

    it('MLOVER-03.6 (R8 on a row a statement line holds) takes the row as an augment, no amount update offered', () => {
      const line = mlLine({ position: 1, amount: eur(-1420) })
      const row = expense(-1240, '2026-11-10 12:00:00')
      const old = oldOf({ state: 'imported', transaction_id: row.id, written: { leg: REVOLUT } })
      const l = lineOf(
        review({ lines: [line], rows: [row], recorded: [old], statementLines: statement(row) })
          .lines,
        line,
      )
      expect(l.group).toBe('adds')
      expect(l.ticked).toBe(true)
      expect(l.ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
        replaces: [{ line_id: old.id, by: refOf(line) }],
      })
      expect((l.ml.outcome as { patch: object }).patch).not.toHaveProperty('amount__from')
      expect(l.ml.offers.some((o) => o.set.update === true)).toBe(false)
    })

    it('MLOVER-03.7 (R8a) finds the leg its missing old line held under another app account, replacing it', () => {
      const line = mlLine({ position: 1, product: 'Main' })
      const bus = mlLine({ position: 2, date: '2026-11-09', amount: eur(-300), text: 'Bus' })
      const row = expense(-1250, '2026-11-10 08:00:00')
      const before = mlLine({ position: 9 })
      const old = recordedOf(before, {
        account: CASH,
        transaction_id: row.id,
        written: { leg: REVOLUT },
      })
      const l = lineOf(
        review({
          lines: [line, bus],
          rows: [row],
          recorded: [old],
          answers: { [PART('Main')]: augmentOn(REVOLUT), [PART()]: augmentOn(CASH) },
        }).lines,
        line,
      )
      expect(l.ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
        leg: REVOLUT,
        replaces: [{ line_id: old.id, by: refOf(line) }],
      })
    })

    it('MLOVER-03.8 (R8b) keeps a row ignored before ignored: Seen before, unticked, forgetting the old line', () => {
      const line = mlLine({ position: 1, amount: eur(-1420) })
      const old = oldOf({ state: 'skipped', transaction_id: null })
      const l = lineOf(review({ lines: [line], recorded: [old] }).lines, line)
      expect(l.group).toBe('seen')
      expect(l.ticked).toBe(false)
      expect(l.ml.outcome).toEqual({ kind: 'skip', ref: refOf(line), forgets: old.id })
    })

    it('MLOVER-03.2 (R12) waits when a twin is gone and the survivor changed: both rows shown, no default', () => {
      const line = mlLine({ position: 1, text: 'Green tea' })
      const a = expense(-1250, '2026-11-10 09:00:00')
      const b = expense(-1250, '2026-11-10 16:00:00')
      const coffee = recordedOf(line, {
        transaction_id: a.id,
        raw: { ...line.raw, Note: 'Coffee' },
        occurrence: 1,
        written: { leg: REVOLUT },
      })
      const tea = recordedOf(line, {
        transaction_id: b.id,
        raw: { ...line.raw, Note: 'Tea' },
        occurrence: 2,
        written: { leg: REVOLUT },
      })
      const l = lineOf(review({ lines: [line], rows: [a, b], recorded: [coffee, tea] }).lines, line)
      expect(l.group).toBe('waits')
      expect(l.reason).toBe('ml_update')
      expect(l.preselected).toBeNull()
      expect(l.ml.outcome).toBeNull()
      expect(l.ml.compare.map((c) => c.transaction_id).sort()).toEqual([a.id, b.id].sort())
      expect(l.ml.offers.map((o) => [o.set, o.chosen])).toEqual([
        [{ order: 'take' }, false],
        [{ order: 'new' }, false],
      ])
    })

    it('MLOVER-03.4 (R14) asks about a row its Add made that is no longer in MoneyLover: delete or keep, no default', () => {
      const lines = [
        mlLine({ position: 1, date: '2026-11-09', amount: eur(-300), text: 'Bus' }),
        mlLine({ position: 2, date: '2026-11-11', amount: eur(-400), text: 'Tram' }),
      ]
      const row = expense(-1250, '2026-11-10 12:00:00', { account_id__from: CASH })
      const gone = recordedOf(mlLine({ position: 9 }), {
        account: CASH,
        state: 'imported',
        transaction_id: row.id,
        written: { leg: CASH },
      })
      const r = review({ lines, rows: [row], recorded: [gone], answers: { [PART()]: addOn(CASH) } })
      const l = r.lines.find((x) => x.ml.missing_line === gone.id)!
      expect(l.ref).toBe(missingRef(ML_FILE, gone.id))
      expect(l.group).toBe('waits')
      expect(l.reason).toBe('ml_missing')
      expect(l.ticked).toBe(false)
      expect(l.preselected).toBeNull()
      expect(l.ml.outcome).toBeNull()
      expect(l.ml.offers.map((o) => [o.label, o.set, o.chosen])).toEqual([
        [ML_WORDS.deleteRow, { missing: 'delete' }, false],
        [ML_WORDS.keepIt, { missing: 'keep' }, false],
      ])
      expect(l.ml.keys).toEqual({})
      // Answered "delete" (staged in `ml_missing`): the row is deleted on Import.
      const answered = buildMoneyLoverReview(
        world({
          lines,
          rows: [row],
          recorded: [gone],
          answers: { [PART()]: addOn(CASH) },
          missingChoices: new Map([[l.ref, mlChoice({ missing: 'delete' })]]),
        }),
      ).lines.find((x) => x.ref === l.ref)!
      expect(answered.ticked).toBe(true)
      expect(answered.ml.outcome).toEqual({ kind: 'missing', line_ids: [gone.id], delete: true })
      expect(answered.proposal).toEqual({ action: 'delete', transaction_id: row.id })
    })
  })

  describe('also built here', () => {
    const food = (position: number, day: string) =>
      mlLine({
        position,
        date: day,
        amount: eur(-1000 - position),
        text: 'Shop',
        ml: extras({ category: 'Food' }),
      })
    const rowFor = (line: ParsedLine) => expense(line.amount.value, `${line.date} 10:00:00`)

    it('MLOVER-09.1 pre-fills "Food" with Groceries when three one-to-one matches agree', () => {
      const lines = [food(1, '2026-11-03'), food(2, '2026-11-05'), food(3, '2026-11-07')]
      const r = review({ lines, rows: lines.map(rowFor) })
      expect(r.suggestions.get('Food')).toBe(GROCERIES)
    })

    it('MLOVER-09.1 pre-fills nothing when only two agree', () => {
      const lines = [food(1, '2026-11-03'), food(2, '2026-11-05')]
      const r = review({ lines, rows: lines.map(rowFor) })
      expect(r.suggestions.has('Food')).toBe(false)
    })

    it('MLOVER-09.1 lists the learned transfer categories of the staged lines', () => {
      const out = mlLine({
        position: 1,
        text: 'Send to Kids',
        ml: extras({ category: 'Money out', transfer: 'send', transfer_category: true }),
      })
      const into = mlLine({
        position: 2,
        product: 'Kids',
        amount: eur(1250),
        text: 'Received from Wallet',
        ml: extras({ category: 'Money in', transfer: 'receive', transfer_category: true }),
      })
      const plain = mlLine({ position: 3 })
      const r = review({
        lines: [out, into, plain],
        answers: { [PART()]: augmentOn(REVOLUT), [PART('Kids')]: { ignore: true } },
      })
      expect([...r.transferCategories].sort()).toEqual(['Money in', 'Money out'])
    })

    it('MLOVER-02.6 counts the new rows an Add answer creates: three ticked on Wallet', () => {
      const lines = [food(1, '2026-11-03'), food(2, '2026-11-05'), food(3, '2026-11-07')]
      const r = review({
        lines,
        answers: { [PART()]: addOn(CASH) },
        rules: [categoryRule('1', 'Food', FOOD)],
      })
      expect(r.parts.get(ML_FILE)?.find((p) => p.key === PART())?.add_count).toBe(3)
      // Unticked, a create counts no more.
      const unticked = review({
        lines,
        answers: { [PART()]: addOn(CASH) },
        rules: [categoryRule('1', 'Food', FOOD)],
        choices: { 2: { ticked: false } },
      })
      expect(unticked.parts.get(ML_FILE)?.find((p) => p.key === PART())?.add_count).toBe(2)
    })

    it('MLOVER-06.2 no augment names an amount, a time, an account, a merchant, a place, a journey or tags (but a T5 link’s account_id__to and amount__to)', () => {
      const line = mlLine({ position: 1 })
      const household = mlLine({
        position: 2,
        date: '2026-11-07',
        amount: eur(-1800),
        text: 'Pots',
        ml: extras({ category: 'Household' }),
      })
      const garden = mlLine({
        position: 3,
        date: '2026-11-07',
        amount: eur(-1200),
        text: 'Seeds',
        ml: extras({ category: 'Garden' }),
      })
      const taxi = mlLine({ position: 4, date: '2026-11-08', amount: eur(-3000), text: 'Taxi' })
      const row = expense(-1250, '2026-11-10 13:05:00', { description__user: 'Bread' })
      const split = expense(-3000, '2026-11-07 16:00:00')
      const [a, b] = [expense(-1800, '2026-11-08 08:00:00'), expense(-1200, '2026-11-08 19:00:00')]
      const rules = [
        categoryRule('1', 'Household', HOUSEHOLD),
        categoryRule('2', 'Garden', FOOD),
        categoryRule('3', 'Meals', FOOD),
      ]
      const patches: object[] = []
      for (const choice of [
        {},
        { note: 'both' },
        { note: 'moneylover' },
        { category: true },
      ] as MoneyLoverChoice[]) {
        const r = review({
          lines: [line, household, garden, taxi],
          rows: [row, split, a, b],
          rules,
          choices: {
            1: mlChoice(choice),
            2: addOf(split.id),
            3: addOf(split.id),
            4: mlChoice({ ...choice, covers: [a.id, b.id] }),
          },
        })
        for (const l of r.lines) {
          const o = l.ml.outcome
          if (o?.kind === 'augment' || o?.kind === 'update') patches.push(o.patch)
          if (o?.kind === 'cover') for (const x of o.rows) patches.push(x.patch)
        }
      }
      expect(patches.length).toBeGreaterThanOrEqual(12)
      for (const patch of patches) {
        expect(Object.keys(patch).every((k) => PATCH_KEYS.has(k))).toBe(true)
      }
      expect(patches.some((p) => 'categories' in p)).toBe(true)
      expect(patches.some((p) => 'description__user' in p)).toBe(true)
    })
  })

  it('MLOVER-06.7 joinReviews keeps every bank line as it was, and counts no folded line', () => {
    const bankSnapshot = snapshot({
      lines: [staged(CSV_FILE, csv(1, '2026-11-10 12:00:00', -900, 'Bakery'))],
    })
    const bank: Review = buildReview(bankSnapshot)
    const matched = mlLine({ position: 1 })
    const quiet = mlLine({ position: 2, date: '2026-11-20', amount: eur(-700), text: 'Late' })
    const ml = review({
      lines: [matched, quiet],
      rows: [expense(-1250, '2026-11-10 13:05:00')],
      statementDays: new Map([[REVOLUT, '2026-11-15']]),
    })
    expect(ml.lines.map((l) => l.ml.fold)).toEqual([null, 'waits_for_statement'])
    const joined = joinReviews(bank, ml)
    expect(joined.lines.slice(0, bank.lines.length)).toEqual(bank.lines)
    joined.lines.slice(0, bank.lines.length).forEach((l, i) => expect(l).toBe(bank.lines[i]))
    expect(joined.lines.slice(bank.lines.length)).toEqual(ml.lines)
    expect(joined.counts).toEqual({ ...bank.counts, adds: bank.counts.adds + 1 })
    expect(joined.before).toBe(bank.before)
    expect(joined.new_tags).toBe(bank.new_tags)
  })

  it('MLOVER-04.4 moneyLoverRowRefusal names the line holding a picked leg', () => {
    const line = mlLine({ position: 1 })
    const row = expense(-1250, '2026-11-03 09:00:00')
    const bakery = recordedOf(mlLine({ position: 9, date: '2026-11-03', text: 'Bakery' }), {
      transaction_id: row.id,
      written: { leg: REVOLUT },
    })
    const r = review({
      lines: [line],
      rows: [row],
      recorded: [bakery],
      choices: { 1: pickOf(row.id) },
    })
    expect(moneyLoverRowRefusal(refOf(line), r)).toBe(
      "The row you chose is held by MoneyLover's “Bakery” of 3 Nov.",
    )
    expect(lineOf(r.lines, line).ml.outcome).toBeNull()
    // A pick that stands is no refusal.
    const free = review({ lines: [line], rows: [row], choices: { 1: pickOf(row.id) } })
    expect(moneyLoverRowRefusal(refOf(line), free)).toBeNull()
  })

  describe("the other transfer outcomes (T12's contract)", () => {
    const sendTo = (position: number, product: string, to: string, cents = -5000) =>
      mlLine({
        position,
        product,
        amount: eur(cents),
        text: `Send to ${to}`,
        ml: extras({ category: 'Money out', transfer: 'send', transfer_category: true }),
      })
    const receiveFrom = (position: number, product: string, from: string, cents = 5000) =>
      mlLine({
        position,
        product,
        amount: eur(cents),
        text: `Received from ${from}`,
        ml: extras({ category: 'Money in', transfer: 'receive', transfer_category: true }),
      })
    const noCategory = [categoryRule('1', 'Money out', null), categoryRule('2', 'Money in', null)]

    it("MLOVER-07.4 (T4) a side whose partner's account is still asked waits with it", () => {
      const send = sendTo(1, 'Wallet', 'Kids')
      const receive = receiveFrom(2, 'Kids', 'Wallet')
      const rules = [
        ...noCategory,
        rule('10', { type: 'part', part: PART('Kids') }, { account_id: HOLIDAY, mode: 'add' }),
        rule('11', { type: 'part', part: PART('Kids') }, { account_id: JOINT, mode: 'add' }),
      ]
      const r = review({ lines: [send, receive], answers: { [PART()]: addOn(CASH) }, rules })
      const l = lineOf(r.lines, send)
      expect(l.group).toBe('waits')
      expect(l.ml.outcome).toBeNull()
      expect(l.why).toContain('Waits with its other side')
      expect(lineOf(r.lines, receive).ml.fold).toBe('account_asked')
    })

    it('MLOVER-07.6 (T1a) both sides wait with the route\'s transfers offered; "Add as a new row" on either makes one transfer', () => {
      const send = sendTo(1, 'Main', 'Wallet')
      const receive = receiveFrom(2, 'Wallet', 'Main')
      const route = expense(-4000, '2026-11-11 10:00:00', { account_id__to: CASH, categories: [] })
      const answers = { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) }
      const r = review({ lines: [send, receive], rows: [route], answers, rules: noCategory })
      for (const line of [send, receive]) {
        const l = lineOf(r.lines, line)
        expect(l.refs).toEqual([refOf(line)])
        expect(l.group).toBe('waits')
        expect(l.preselected).toBeNull()
        expect(l.choices[0]).toEqual({ kind: 'pick', transaction_id: route.id })
      }
      const made = review({
        lines: [send, receive],
        rows: [route],
        answers,
        rules: noCategory,
        choices: { 2: { decision: { kind: 'separate' } } },
      })
      const l = lineOf(made.lines, send)
      expect(lineOf(made.lines, receive)).toBe(l)
      expect(l.ml.outcome).toMatchObject({
        kind: 'create',
        input: { account_id__from: REVOLUT, account_id__to: CASH },
      })
      expect(l.ticked).toBe(true)
    })

    it("MLOVER-04.3 (T3, leg held) a side whose own leg of its partner's transfer another MoneyLover row holds waits", () => {
      const send = sendTo(1, 'Main', 'Wallet')
      const receive = receiveFrom(2, 'Wallet', 'Main')
      const atm = expense(-5000, '2026-11-10 10:00:00', { account_id__to: CASH, categories: [] })
      const other = recordedOf(mlLine({ position: 9, product: 'Old wallet', text: 'Cash' }), {
        account: CASH,
        transaction_id: atm.id,
        written: { leg: CASH },
        raw: { ...mlLine({ product: 'Old wallet' }).raw, Account: 'Old wallet' },
      })
      const l = lineOf(
        review({
          lines: [send, receive],
          rows: [atm],
          recorded: [other],
          answers: { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) },
          rules: noCategory,
        }).lines,
        receive,
      )
      expect(l.group).toBe('waits')
      expect(l.choices).toEqual([{ kind: 'separate' }, { kind: 'ignore' }])
      expect(l.ml.outcome).toBeNull()
    })

    it('MLOVER-07.4 (T6) a side with no partner is an expense on its Add account: ticked when mapped, else it waits', () => {
      const send = sendTo(1, 'Wallet', 'Old card')
      const answers = { [PART()]: addOn(CASH) }
      const mapped = lineOf(
        review({ lines: [send], answers, rules: [categoryRule('1', 'Money out', FOOD)] }).lines,
        send,
      )
      expect(mapped.group).toBe('new')
      expect(mapped.ticked).toBe(true)
      expect(mapped.ml.outcome).toMatchObject({
        kind: 'create',
        input: {
          account_id__from: CASH,
          account_id__to: null,
          categories: [{ category_id: FOOD }],
        },
      })
      const unanswered = lineOf(review({ lines: [send], answers }).lines, send)
      expect(unanswered.group).toBe('waits')
      expect(unanswered.missing).toEqual(['ml_category'])
      expect(unanswered.ml.waits_on).toEqual([{ kind: 'ml_category', name: 'Money out' }])
      // Answered "No category": an expense needs one, so it waits for an edit that gives it one (F27).
      const none = lineOf(review({ lines: [send], answers, rules: noCategory }).lines, send)
      expect(none.group).toBe('waits')
      expect(none.missing).toEqual(['category'])
      expect(none.ml.waits_on).toEqual([])
      const edited = lineOf(
        review({
          lines: [send],
          answers,
          rules: noCategory,
          choices: {
            1: {
              edit: {
                input: {
                  ...(none.preview as Transaction),
                  categories: [
                    { category_id: FOOD, amount__from: eur(5000), amount__to: eur(5000) },
                  ],
                },
                newTags: [],
              },
            },
          },
        }).lines,
        send,
      )
      expect(edited.group).toBe('new')
      expect(edited.missing).toEqual([])
      expect(edited.ml.outcome).toMatchObject({
        kind: 'create',
        input: { categories: [{ category_id: FOOD }] },
      })
    })

    it('MLOVER-07.4 a side whose partners are unclear waits, each candidate offered, none chosen', () => {
      const send = sendTo(1, 'Wallet', 'Box')
      const kids = receiveFrom(2, 'Kids', 'Wallet')
      const jar = receiveFrom(3, 'Jar', 'Wallet')
      const answers = {
        [PART()]: addOn(CASH),
        [PART('Kids')]: addOn(HOLIDAY),
        [PART('Jar')]: addOn(JOINT),
      }
      const r = review({ lines: [send, kids, jar], answers, rules: noCategory })
      const l = lineOf(r.lines, send)
      expect(l.group).toBe('waits')
      expect(l.ml.offers.map((o) => o.chosen)).toEqual([false, false])
      expect(l.ml.offers.map((o) => o.set.partner)).toEqual([
        lineOf(r.lines, kids).key!.id,
        lineOf(r.lines, jar).key!.id,
      ])
    })

    it('MLOVER-07.4 two MoneyLover accounts on one account of the app move nothing: skipped by default', () => {
      const send = sendTo(1, 'Wallet', 'Purse')
      const receive = receiveFrom(2, 'Purse', 'Wallet')
      const r = review({
        lines: [send, receive],
        answers: { [PART()]: addOn(CASH), [PART('Purse')]: addOn(CASH) },
        rules: noCategory,
      })
      for (const line of [send, receive]) {
        const l = lineOf(r.lines, line)
        expect(l.group).toBe('new')
        expect(l.ticked).toBe(true)
        expect(l.ml.outcome).toEqual({ kind: 'skip', ref: refOf(line) })
      }
    })
  })

  describe('what a sync or an older export leaves', () => {
    it('MLOVER-03.4 offers a row a MoneyLover Add made that no line holds for deletion, unticked', () => {
      const bus = mlLine({ position: 1, amount: eur(-300), text: 'Bus' })
      const kept = expense(-1250, '2026-11-10 12:00:00', { account_id__from: CASH })
      const made = recordedOf(mlLine({ position: 9 }), {
        account: CASH,
        state: 'imported',
        transaction_id: kept.id,
        written: { leg: CASH },
      })
      const stray = expense(-1250, '2026-11-10 12:00:00', {
        id: importTransactionId([{ id: made.id, line_at: made.line_at_utc }]),
        account_id__from: CASH,
      })
      const r = review({
        lines: [bus],
        rows: [kept, stray],
        recorded: [made],
        answers: { [PART()]: addOn(CASH) },
      })
      const l = r.lines.find((x) => x.ml.outcome?.kind === 'stray')!
      expect(l.ref).toBe(`${ML_FILE}:stray-${stray.id}`)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.proposal).toEqual({ action: 'delete', transaction_id: stray.id })
      const ticked = buildMoneyLoverReview(
        world({
          lines: [bus],
          rows: [kept, stray],
          recorded: [made],
          answers: { [PART()]: addOn(CASH) },
          missingChoices: new Map([[l.ref, { ticked: true }]]),
        }),
      ).lines.find((x) => x.ref === l.ref)!
      expect(ticked.ticked).toBe(true)
    })

    it('MLOVER-06.4 a row two MoneyLover lines hold is listed as a conflict, and neither writes to it', () => {
      const line = mlLine({ position: 1, text: 'Lunch with Anna' })
      const row = expense(-1250, '2026-11-10 13:05:00', { description__user: 'Lunch' })
      const first = recordedOf(line, {
        transaction_id: row.id,
        raw: { ...line.raw, Note: 'Lunch' },
        written: { leg: REVOLUT, description__user: 'Lunch' },
      })
      const second = recordedOf(mlLine({ position: 9, product: 'Old wallet' }), {
        state: 'imported',
        transaction_id: row.id,
        written: { leg: REVOLUT },
        raw: { ...line.raw, Account: 'Old wallet', Date: '2026-11-09' },
        line_key: 'ml|2026-11-09|-12.50|EUR',
        line_at_utc: new Date('2026-11-09T12:00:00.000Z'),
      })
      const r = review({ lines: [line], rows: [row], recorded: [first, second] })
      const l = lineOf(r.lines, line)
      expect(l.group).toBe('seen')
      expect(l.ml.outcome).toBeNull()
      const twice = r.lines.find((x) => x.ref === `${ML_FILE}:twice-${row.id}`)!
      expect(twice.group).toBe('seen')
      expect(twice.ml.outcome).toBeNull()
      expect(twice.ml.compare[0]!.moneylover).toHaveLength(2)
    })

    it('MLOVER-03.4 MLOVER-06.7 in an older export, a row not seen before waits, nothing preselected, its row compared', () => {
      const line = mlLine({ position: 1 })
      const row = expense(-1250, '2026-11-10 13:05:00')
      const newer = recordedOf(mlLine({ position: 9, date: '2026-11-20', text: 'Dinner' }), {
        transaction_id: tid(),
        written: { leg: REVOLUT },
      })
      const l = lineOf(review({ lines: [line], rows: [row], recorded: [newer] }).lines, line)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.ml.outcome).toBeNull()
      expect(l.preselected).toBeNull()
      expect(l.choices[0]).toEqual({ kind: 'add', transaction_id: row.id, use_bank_amount: false })
      expect(l.ml.compare.map((c) => c.transaction_id)).toEqual([row.id])
      expect(l.candidates.map((c) => c.transaction.id)).toEqual([row.id])
      expect(l.why).toBe(WHY.olderExport)
      // A row a day away (M3) is not preselected either, and is compared.
      const dayAway = expense(-1250, '2026-11-11 13:05:00')
      const m3 = lineOf(review({ lines: [line], rows: [dayAway], recorded: [newer] }).lines, line)
      expect(m3.group).toBe('waits')
      expect(m3.preselected).toBeNull()
      expect(m3.ml.compare.map((c) => c.transaction_id)).toEqual([dayAway.id])
    })

    it('MLOVER-03.4 a row deleted by "No longer in MoneyLover" and back in MoneyLover comes in again at its own id', () => {
      const line = mlLine({ position: 1 })
      const old = recordedOf(line, {
        id: importLineId(MONEYLOVER_SOURCE, CASH, mlLineKey(line), 1),
        account: CASH,
        state: 'imported',
        transaction_id: tid(),
        written: { leg: CASH },
        decision: {
          records: [
            {
              at: '2026-11-15T10:00:00.000Z',
              proposed: { outcome: 'wait', reason: 'ml_missing', candidates: [], guesses: [] },
              chosen: { outcome: 'delete', transaction_id: null, by: 'pavel' },
            },
          ],
        },
      })
      const l = lineOf(
        review({
          lines: [line],
          recorded: [old],
          answers: { [PART()]: addOn(CASH) },
          rules: [categoryRule('1', 'Meals', FOOD)],
        }).lines,
        line,
      )
      expect(l.group).toBe('new')
      expect(l.ml.outcome).toMatchObject({
        kind: 'create',
        id: importTransactionId([{ id: old.id, line_at: old.line_at_utc }]),
      })
    })

    it('MLOVER-06.3 a covering line updates each covered row that still holds its note, and keeps his on one he edited', () => {
      const line = mlLine({
        position: 1,
        date: '2026-11-08',
        amount: eur(-3000),
        text: 'Taxi home',
      })
      const a = expense(-1800, '2026-11-08 08:00:00', { description__user: 'Taxi' })
      const b = expense(-1200, '2026-11-08 19:00:00', { description__user: 'Taxi to the station' })
      const [head, other] = a.id < b.id ? [a, b] : [b, a]
      const rec = recordedOf(line, {
        transaction_id: head.id,
        raw: { ...line.raw, Note: 'Taxi' },
        written: {
          leg: REVOLUT,
          description__user: 'Taxi',
          covers: [
            { transaction_id: other.id, leg: REVOLUT, written: { description__user: 'Taxi' } },
          ],
        },
      })
      const l = lineOf(review({ lines: [line], rows: [a, b], recorded: [rec] }).lines, line)
      expect(l.ml.outcome?.kind).toBe('cover')
      const rows = (l.ml.outcome as Extract<NonNullable<typeof l.ml.outcome>, { kind: 'cover' }>)
        .rows
      expect(rows.find((x) => x.transaction_id === a.id)?.patch).toEqual({
        description__user: 'Taxi home',
      })
      expect(rows.find((x) => x.transaction_id === b.id)?.patch).toEqual({})
    })
  })

  describe('proposals beside groups', () => {
    it('MLOVER-05.1 (I1) a proposal and a group over the same line are both listed, neither preselected', () => {
      const a = mlLine({ position: 1, date: '2026-11-07', amount: eur(-1800), text: 'Pots' })
      const p = mlLine({ position: 2, date: '2026-11-06', amount: eur(-1200), text: 'Seeds' })
      const x = expense(-3000, '2026-11-07 16:00:00')
      const y = expense(-1200, '2026-11-07 09:00:00')
      const r = review({ lines: [a, p], rows: [x, y] })
      const l = lineOf(r.lines, p)
      expect(l.refs).toEqual([refOf(p)])
      expect(l.preselected).toBeNull()
      expect(l.choices).toEqual(
        expect.arrayContaining([
          { kind: 'add', transaction_id: x.id, use_bank_amount: false },
          { kind: 'add', transaction_id: y.id, use_bank_amount: false },
        ]),
      )
      expect(lineOf(r.lines, a).preselected).toBeNull()
    })

    it('MLOVER-04.2 one row proposed to two lines is preselected for neither', () => {
      const q1 = mlLine({ position: 1, date: '2026-11-09', amount: eur(-1240) })
      const q2 = mlLine({ position: 2, date: '2026-11-11', amount: eur(-1240) })
      const row = expense(-1240, '2026-11-10 10:00:00')
      const r = review({ lines: [q1, q2], rows: [row] })
      for (const line of [q1, q2]) {
        const l = lineOf(r.lines, line)
        expect(l.group).toBe('waits')
        expect(l.preselected).toBeNull()
        expect(l.choices).toContainEqual({
          kind: 'add',
          transaction_id: row.id,
          use_bank_amount: false,
        })
      }
    })

    it('MLOVER-04.7 (M6a) a match whose note names the total of a split it completes waits, the split beside it', () => {
      const m = mlLine({ position: 1, date: '2026-11-07', amount: eur(-1200), text: 'Seeds 30' })
      const n = mlLine({ position: 2, date: '2026-11-07', amount: eur(-1800), text: 'Pots' })
      const z = expense(-1200, '2026-11-07 09:00:00')
      const x = expense(-3000, '2026-11-07 16:00:00')
      const r = review({ lines: [m, n], rows: [z, x] })
      const l = lineOf(r.lines, m)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.preselected).toBeNull()
      expect(l.ml.outcome).toBeNull()
      expect(l.choices).toEqual(
        expect.arrayContaining([
          { kind: 'add', transaction_id: z.id, use_bank_amount: false },
          { kind: 'add', transaction_id: x.id, use_bank_amount: false },
        ]),
      )
      expect(lineOf(r.lines, n).choices).toContainEqual({
        kind: 'add',
        transaction_id: x.id,
        use_bank_amount: false,
      })
    })
  })

  describe('more of the contract', () => {
    it('MLOVER-06.6 offers "Use MoneyLover\'s category" before the category has an answer; taken, it waits for its question', () => {
      const line = mlLine({ position: 1 })
      const row = expense(-1250, '2026-11-10 13:05:00')
      const l = lineOf(review({ lines: [line], rows: [row] }).lines, line)
      expect(l.ml.offers.map((o) => o.label)).toContain(ML_WORDS.useCategory)
      const taken = lineOf(
        review({ lines: [line], rows: [row], choices: { 1: mlChoice({ category: true }) } }).lines,
        line,
      )
      expect(taken.group).toBe('waits')
      expect(taken.missing).toEqual(['ml_category'])
      expect(taken.ml.waits_on).toEqual([{ kind: 'ml_category', name: 'Meals' }])
    })

    it("MLOVER-07.3 a kept edit that moves the row off its line's account is not used", () => {
      const line = mlLine({ position: 1 })
      const answers = { [PART()]: addOn(CASH) }
      const rules = [categoryRule('1', 'Meals', FOOD)]
      const plain = lineOf(review({ lines: [line], answers, rules }).lines, line)
      const input = plain.preview as Transaction
      const moved = { ...input, account_id__from: JOINT, description__user: 'Typed' }
      const kept = { ...input, description__user: 'Typed' }
      const withMoved = lineOf(
        review({
          lines: [line],
          answers,
          rules,
          choices: { 1: { edit: { input: moved, newTags: [] } } },
        }).lines,
        line,
      )
      expect(withMoved.ml.outcome).toMatchObject({
        kind: 'create',
        input: { account_id__from: CASH, description__user: 'Lunch' },
      })
      const withKept = lineOf(
        review({
          lines: [line],
          answers,
          rules,
          choices: { 1: { edit: { input: kept, newTags: [] } } },
        }).lines,
        line,
      )
      expect(withKept.ml.outcome).toMatchObject({
        kind: 'create',
        input: { description__user: 'Typed' },
      })
      expect(withKept.ml.by).toBe('pavel')
    })

    it('MLOVER-02.2 a pre-picked account answer is acted on: an Add pre-pick makes its rows', () => {
      const line = mlLine({ position: 1, product: 'Cash EUR' })
      const l = lineOf(
        review({ lines: [line], answers: {}, rules: [categoryRule('1', 'Meals', FOOD)] }).lines,
        line,
      )
      expect(l.ml.mode).toBe('add')
      expect(l.ml.outcome).toMatchObject({ kind: 'create', input: { account_id__from: CASH } })
    })

    it('MLOVER-03.5 R8 over an amount he changed keeps his, offering "Use MoneyLover\'s amount"; taken, it writes it', () => {
      const line = mlLine({ position: 1, amount: eur(-1420) })
      const was = mlLine({ position: 9, amount: eur(-1240) })
      const row = expense(-1300, '2026-11-10 12:00:00', {
        account_id__from: CASH,
        transaction_at_source: 'date',
      })
      const old = recordedOf(was, {
        account: CASH,
        state: 'imported',
        transaction_id: row.id,
        written: { leg: CASH, amount__from: eur(1240), amount__to: eur(1240) },
      })
      const w: World = {
        lines: [line],
        rows: [row],
        recorded: [old],
        answers: { [PART()]: addOn(CASH) },
      }
      const taken = lineOf(review({ ...w, choices: { 1: mlChoice({ update: true }) } }).lines, line)
      expect(taken.group).toBe('adds')
      expect((taken.ml.outcome as { patch: object }).patch).not.toHaveProperty('amount__from')
      expect(taken.ml.offers.find((o) => o.label === "Use MoneyLover's amount")).toMatchObject({
        set: { update: true, update_fields: ['amount'] },
        chosen: false,
      })
      const over = lineOf(
        review({ ...w, choices: { 1: mlChoice({ update: true, update_fields: ['amount'] }) } })
          .lines,
        line,
      )
      expect(over.ml.outcome).toMatchObject({
        kind: 'update',
        patch: { amount__from: eur(1420) },
        replaces: [{ line_id: old.id, by: refOf(line) }],
      })
      expect(over.ml.offers.find((o) => o.label === "Use MoneyLover's amount")?.chosen).toBe(true)
    })

    it('MLOVER-03.5 a row changed in MoneyLover that more than one row made before fits waits, no default', () => {
      const line = mlLine({ position: 1, amount: eur(-1420) })
      const r1 = expense(-1240, '2026-11-10 12:00:00', { account_id__from: CASH })
      const r2 = expense(-1300, '2026-11-10 12:00:00', { account_id__from: CASH })
      const l1 = recordedOf(mlLine({ position: 8, amount: eur(-1240) }), {
        account: CASH,
        state: 'imported',
        transaction_id: r1.id,
        written: { leg: CASH },
      })
      const l2 = recordedOf(mlLine({ position: 9, amount: eur(-1300) }), {
        account: CASH,
        state: 'imported',
        transaction_id: r2.id,
        written: { leg: CASH },
      })
      const r = review({
        lines: [line],
        rows: [r1, r2],
        recorded: [l1, l2],
        answers: { [PART()]: addOn(CASH) },
        rules: [categoryRule('1', 'Meals', FOOD)],
      })
      const l = lineOf(r.lines, line)
      expect(l.group).toBe('waits')
      expect(l.reason).toBe('ml_update')
      expect(l.ml.outcome).toBeNull()
      expect(l.choices).toEqual([{ kind: 'separate' }, { kind: 'ignore' }])
      expect(l.ml.compare.map((c) => c.transaction_id).sort()).toEqual([r1.id, r2.id].sort())
    })

    it('MLOVER-03.5 in an older export, the earlier form of a row changed since is seen before', () => {
      const line = mlLine({ position: 1 })
      const replaced = recordedOf(line, {
        state: 'replaced',
        transaction_id: tid(),
        written: { leg: REVOLUT },
      })
      const newest = recordedOf(mlLine({ position: 9, date: '2026-11-20', text: 'Dinner' }), {
        transaction_id: tid(),
        written: { leg: REVOLUT },
      })
      const l = lineOf(review({ lines: [line], recorded: [replaced, newest] }).lines, line)
      expect(l.group).toBe('seen')
      expect(l.why).toBe(WHY.earlierForm)
      expect(l.recorded?.id).toBe(replaced.id)
      expect(l.ml.outcome).toBeNull()
    })

    it('MLOVER-06.4 a change of one line of a split updates through every line of the export on the row', () => {
      const pots = mlLine({
        position: 1,
        date: '2026-11-07',
        amount: eur(-1800),
        text: 'Big pots',
        ml: extras({ category: 'Household' }),
      })
      const seeds = mlLine({
        position: 2,
        date: '2026-11-07',
        amount: eur(-1200),
        text: 'Seeds',
        ml: extras({ category: 'Garden' }),
      })
      const parts = [
        { category_id: HOUSEHOLD, amount__from: eur(1800), amount__to: eur(1800) },
        { category_id: FOOD, amount__from: eur(1200), amount__to: eur(1200) },
      ]
      const row = expense(-3000, '2026-11-07 16:00:00', {
        description__user: 'Pots; Seeds',
        categories: parts,
      })
      const written = { leg: REVOLUT, description__user: 'Pots; Seeds', categories: parts }
      const a = recordedOf(pots, {
        transaction_id: row.id,
        raw: { ...pots.raw, Note: 'Pots' },
        written,
      })
      const b = recordedOf(seeds, { transaction_id: row.id, written })
      const r = review({
        lines: [pots, seeds],
        rows: [row],
        recorded: [a, b],
        rules: [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', FOOD)],
      })
      const l = lineOf(r.lines, pots)
      expect(lineOf(r.lines, seeds)).toBe(l)
      expect(l.refs).toEqual([refOf(pots), refOf(seeds)])
      expect(l.ml.outcome).toMatchObject({
        kind: 'update',
        patch: { description__user: 'Big pots; Seeds' },
        written: {
          [refOf(pots)]: { description__user: 'Big pots; Seeds' },
          [refOf(seeds)]: { description__user: 'Big pots; Seeds' },
        },
      })
    })

    const sendTo = (position: number, product: string, to: string) =>
      mlLine({
        position,
        product,
        amount: eur(-5000),
        text: `Send to ${to}`,
        ml: extras({ category: 'Money out', transfer: 'send', transfer_category: true }),
      })
    const receiveFrom = (position: number, product: string, from: string) =>
      mlLine({
        position,
        product,
        amount: eur(5000),
        text: `Received from ${from}`,
        ml: extras({ category: 'Money in', transfer: 'receive', transfer_category: true }),
      })
    const noCategory = [categoryRule('1', 'Money out', null), categoryRule('2', 'Money in', null)]
    const mainAndWallet = { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) }

    it("MLOVER-04.3 a chain: its account's legs from the third account offered, nothing chosen", () => {
      const send = sendTo(1, 'Main', 'Wallet')
      const receive = receiveFrom(2, 'Wallet', 'Main')
      const toJoint = expense(-5000, '2026-11-10 10:00:00', {
        account_id__to: JOINT,
        categories: [],
      })
      const onward = expense(-6000, '2026-11-11 10:00:00', {
        account_id__from: JOINT,
        account_id__to: CASH,
        categories: [],
      })
      const l = lineOf(
        review({
          lines: [send, receive],
          rows: [toJoint, onward],
          answers: mainAndWallet,
          rules: noCategory,
        }).lines,
        receive,
      )
      expect(l.group).toBe('waits')
      expect(l.preselected).toBeNull()
      expect(l.choices[0]).toEqual({ kind: 'pick', transaction_id: onward.id })
      expect(l.why).toBe(WHY.chain)
    })

    it("MLOVER-04.3 (T3, out of reach) offers its leg of its partner's transfer under Pick, nothing chosen", () => {
      const send = sendTo(1, 'Main', 'Wallet')
      const receive = receiveFrom(2, 'Wallet', 'Main')
      const atm = expense(-5000, '2026-11-10 10:00:00', {
        account_id__to: CASH,
        amount__to: eur(4500),
        categories: [],
      })
      const l = lineOf(
        review({ lines: [send, receive], rows: [atm], answers: mainAndWallet, rules: noCategory })
          .lines,
        receive,
      )
      expect(l.group).toBe('waits')
      expect(l.choices).toEqual([
        { kind: 'pick', transaction_id: atm.id },
        { kind: 'separate' },
        { kind: 'ignore' },
      ])
    })

    it('MLOVER-07.4 (T4) a side whose partner waits on a proposal waits with it', () => {
      const send = sendTo(1, 'Main', 'Wallet')
      const receive = receiveFrom(2, 'Wallet', 'Main')
      const dayAfter = expense(-5000, '2026-11-11 10:00:00')
      const r = review({
        lines: [send, receive],
        rows: [dayAfter],
        answers: mainAndWallet,
        rules: noCategory,
      })
      expect(lineOf(r.lines, send).preselected).toEqual({
        kind: 'add',
        transaction_id: dayAfter.id,
        use_bank_amount: false,
      })
      const l = lineOf(r.lines, receive)
      expect(l.group).toBe('waits')
      expect(l.why).toContain('Waits with its other side')
    })

    it('MLOVER-07.2 an Augment side whose partners are unclear is asked with its candidates offered', () => {
      const send = sendTo(1, 'Main', 'Box')
      const kids = receiveFrom(2, 'Kids', 'Main')
      const jar = receiveFrom(3, 'Jar', 'Main')
      const answers = {
        [PART('Main')]: augmentOn(REVOLUT),
        [PART('Kids')]: addOn(HOLIDAY),
        [PART('Jar')]: addOn(JOINT),
      }
      const l = lineOf(review({ lines: [send, kids, jar], answers, rules: noCategory }).lines, send)
      expect(l.group).toBe('waits')
      expect(l.ml.offers).toHaveLength(2)
      expect(l.choices).toContainEqual({ kind: 'separate' })
      expect(l.choices).toContainEqual({ kind: 'ignore' })
    })

    it('MLOVER-04.4 refuses a row decision on a row gone, going the other way, taken twice, or covers that no longer add up', () => {
      const line = mlLine({ position: 1 })
      const other = mlLine({ position: 2, date: '2026-11-11', text: 'Dinner' })
      const row = expense(-1250, '2026-11-10 13:05:00')
      const income = expense(-1250, '2026-11-10 09:00:00', {
        account_id__from: null,
        account_id__to: REVOLUT,
      })
      const gone = review({ lines: [line], rows: [row], choices: { 1: pickOf(tid()) } })
      expect(moneyLoverRowRefusal(refOf(line), gone)).toBe('The row you chose is no longer there.')
      const side = review({ lines: [line], rows: [row, income], choices: { 1: pickOf(income.id) } })
      expect(moneyLoverRowRefusal(refOf(line), side)).toBe(
        'The row you chose puts money into the account; this line takes money out.',
      )
      const twice = review({
        lines: [line, other],
        rows: [row],
        choices: { 1: pickOf(row.id), 2: pickOf(row.id) },
      })
      expect(moneyLoverRowRefusal(refOf(line), twice)).toBe(
        "Another line takes the row you chose: MoneyLover's “Dinner” of 11 Nov.",
      )
      expect(moneyLoverRowRefusal(refOf(other), twice)).toBe(
        "Another line takes the row you chose: MoneyLover's “Lunch” of 10 Nov.",
      )
      const taxi = mlLine({ position: 3, date: '2026-11-08', amount: eur(-3000), text: 'Taxi' })
      const a = expense(-1800, '2026-11-08 08:00:00')
      const covers = review({
        lines: [taxi],
        rows: [a],
        choices: { 3: mlChoice({ covers: [a.id] }) },
      })
      expect(moneyLoverRowRefusal(refOf(taxi), covers)).toBe(
        'The rows you chose for this line no longer add up to it.',
      )
    })
  })

  it('reads 1,500 lines against 5,000 rows, a first import and a re-import, well within two seconds', () => {
    const random = seededRandom(1616)
    const cases = distinctCases()
    const days = Array.from({ length: 60 }, (_, i) =>
      new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10),
    )
    const lines: ParsedLine[] = []
    const rows: Transaction[] = []
    for (let i = 0; i < 1500; i++) {
      const day = random.pick(days)
      const cents = -random.int(100, 20000)
      const product = random.int(0, 1) === 0 ? 'Main' : 'Wallet'
      cases.add(`${product}|${day}|${cents}`)
      lines.push(
        mlLine({
          position: i + 1,
          date: day,
          amount: eur(cents),
          product,
          text: `Row ${i % 97}`,
          ml: extras({ category: `Cat ${i % 13}` }),
        }),
      )
      if (i % 2 === 0) {
        rows.push(
          expense(cents, `${day} 10:00:00`, {
            account_id__from: product === 'Main' ? REVOLUT : CASH,
          }),
        )
      }
    }
    while (rows.length < 5000) {
      const day = random.pick(days)
      rows.push(
        expense(-random.int(100, 20000), `${day} 11:00:00`, {
          account_id__from: random.int(0, 1) === 0 ? REVOLUT : CASH,
        }),
      )
    }
    expect(cases.count).toBeGreaterThan(1400)
    const answers = { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) }
    const first = world({ lines, rows, answers })
    let started = performance.now()
    const r = buildMoneyLoverReview(first)
    const firstMs = performance.now() - started
    expect(r.lines.length).toBeGreaterThan(1000)
    const recorded = r.lines.flatMap((l) => {
      const o = l.ml.outcome
      if (o?.kind !== 'augment') return []
      return o.refs.map((ref) =>
        mlRecorded({
          id: l.ml.keys[ref]!.id,
          account: l.ml.keys[ref]!.account_id,
          line_key: l.ml.keys[ref]!.line_key,
          occurrence: l.ml.keys[ref]!.occurrence,
          line_at_utc: l.ml.keys[ref]!.line_at,
          raw: { ...lines.find((x) => refOf(x) === ref)!.raw },
          state: 'joined',
          transaction_id: o.transaction_id,
          written: o.written[ref] as Record<string, unknown>,
        }),
      )
    })
    expect(recorded.length).toBeGreaterThan(300)
    started = performance.now()
    const again = buildMoneyLoverReview(world({ lines, rows, answers, recorded }))
    const againMs = performance.now() - started
    expect(again.lines.filter((l) => l.group === 'seen').length).toBeGreaterThanOrEqual(
      recorded.length,
    )
    expect(firstMs).toBeLessThan(2000)
    expect(againMs).toBeLessThan(2000)
  })

  describe('fix round 1', () => {
    const newer = (account: ShortId) =>
      recordedOf(mlLine({ position: 99, date: '2026-11-20', text: 'Dinner' }), {
        account,
        transaction_id: tid(),
        written: { leg: account },
      })
    const sendTo = (position: number, product: string, to: string) =>
      mlLine({
        position,
        product,
        amount: eur(-5000),
        text: `Send to ${to}`,
        ml: extras({ category: 'Money out', transfer: 'send', transfer_category: true }),
      })
    const receiveFrom = (position: number, product: string, from: string) =>
      mlLine({
        position,
        product,
        amount: eur(5000),
        text: `Received from ${from}`,
        ml: extras({ category: 'Money in', transfer: 'receive', transfer_category: true }),
      })
    const noCategory = [categoryRule('1', 'Money out', null), categoryRule('2', 'Money in', null)]

    it("MLOVER-07.4 (T5 taken) the other side goes in with its partner's augment of the row: one outcome, either file order", () => {
      const atm = expense(-5000, '2026-11-10 11:00:00')
      for (const [outAt, intoAt] of [
        [1, 2],
        [2, 1],
      ]) {
        const out = sendTo(outAt!, 'Main', 'Wallet')
        const into = receiveFrom(intoAt!, 'Wallet', 'Main')
        const r = review({
          lines: [out, into],
          rows: [atm],
          answers: { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) },
          rules: noCategory,
          choices: { [intoAt!]: { decision: { kind: 'link_transfer', transaction_id: atm.id } } },
        })
        const l = lineOf(r.lines, into)
        expect(lineOf(r.lines, out), `${outAt}`).toBe(l)
        expect(l.group).toBe('pair')
        expect(l.ticked).toBe(true)
        expect(l.ml.outcome).toMatchObject({
          kind: 'augment',
          transaction_id: atm.id,
          leg: REVOLUT,
          patch: { account_id__to: CASH, amount__to: eur(5000) },
          written: { [refOf(into)]: { leg: CASH } },
        })
        expect(Object.keys((l.ml.outcome as { written: object }).written).sort()).toEqual(
          [refOf(out), refOf(into)].sort(),
        )
        // One outcome writes the row, and no line offers it a second time.
        const onRow = r.lines.filter((x) => {
          const o = x.ml.outcome
          return o !== null && 'transaction_id' in o && o.transaction_id === atm.id
        })
        expect(onRow).toEqual([l])
        expect(r.lines.some((x) => x.ml.outcome?.kind === 'create')).toBe(false)
        expect(moneyLoverRowRefusal(refOf(into), r)).toBeNull()
      }
    })

    it('MLOVER-03.4 in an older export, only "Add as a new row" of Pavel\'s goes in: a T1 pair and a T6 side', () => {
      const send = sendTo(1, 'Wallet', 'Kids')
      const receive = receiveFrom(2, 'Kids', 'Wallet')
      const lone = mlLine({
        ...sendTo(3, 'Wallet', 'Old card'),
        date: '2026-11-12',
        raw: undefined,
      })
      const answers = { [PART()]: addOn(CASH), [PART('Kids')]: addOn(HOLIDAY) }
      const rules = [categoryRule('1', 'Money out', FOOD), categoryRule('2', 'Money in', null)]
      const w: World = { lines: [send, receive, lone], answers, rules, recorded: [newer(CASH)] }
      const waiting = review(w)
      for (const line of [send, lone]) {
        const l = lineOf(waiting.lines, line)
        expect(l.group).toBe('waits')
        expect(l.ticked).toBe(false)
        expect(l.preselected).toBeNull()
        expect(l.ml.outcome).toBeNull()
      }
      const chosen = review({
        ...w,
        choices: { 1: { decision: { kind: 'separate' } }, 3: { decision: { kind: 'separate' } } },
      })
      const pair = lineOf(chosen.lines, send)
      expect(pair.refs.sort()).toEqual([refOf(send), refOf(receive)].sort())
      expect(pair.ticked).toBe(true)
      expect(pair.ml.outcome).toMatchObject({
        kind: 'create',
        input: { account_id__from: CASH, account_id__to: HOLIDAY },
      })
      const side = lineOf(chosen.lines, lone)
      expect(side.ticked).toBe(true)
      expect(side.ml.outcome).toMatchObject({
        kind: 'create',
        input: { account_id__from: CASH, account_id__to: null },
      })
    })

    it('MLOVER-03.4 in an older export, a new row of an Add account waits unticked, nothing preselected', () => {
      const line = mlLine({ position: 1 })
      const l = lineOf(
        review({
          lines: [line],
          answers: { [PART()]: addOn(CASH) },
          rules: [categoryRule('1', 'Meals', FOOD)],
          recorded: [newer(CASH)],
        }).lines,
        line,
      )
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.proposal).toBeNull()
      expect(l.ml.outcome).toBeNull()
      expect(l.preselected).toBeNull()
      expect(l.why).toBe(WHY.olderExport)
      expect(l.choices).toContainEqual({ kind: 'separate' })
    })

    it('MLOVER-03.2 MLOVER-06.3 an offered Ignore works on an R12 line and on a seen line that waits', () => {
      const line = mlLine({ position: 1, text: 'Green tea' })
      const a = expense(-1250, '2026-11-10 09:00:00')
      const b = expense(-1250, '2026-11-10 16:00:00')
      const coffee = recordedOf(line, {
        transaction_id: a.id,
        raw: { ...line.raw, Note: 'Coffee' },
        occurrence: 1,
        written: { leg: REVOLUT },
      })
      const tea = recordedOf(line, {
        transaction_id: b.id,
        raw: { ...line.raw, Note: 'Tea' },
        occurrence: 2,
        written: { leg: REVOLUT },
      })
      const r12 = lineOf(
        review({ lines: [line], rows: [a, b], recorded: [coffee, tea] }).lines,
        line,
      )
      expect(r12.choices).toContainEqual({ kind: 'ignore' })
      const ignored = lineOf(
        review({
          lines: [line],
          rows: [a, b],
          recorded: [coffee, tea],
          choices: { 1: { decision: { kind: 'ignore' } } },
        }).lines,
        line,
      )
      expect(ignored.group).toBe('seen')
      expect(ignored.ticked).toBe(true)
      expect(ignored.ml.outcome).toEqual({ kind: 'skip', ref: refOf(line) })
      expect(ignored.ml.by).toBe('pavel')
      // R6: a seen line waiting on parts he edited.
      const groceries = mlLine({ position: 1, ml: extras({ category: 'Groceries' }) })
      const split = expense(-1250, '2026-11-10 13:05:00', {
        categories: [
          { category_id: FOOD, amount__from: eur(1000), amount__to: eur(1000) },
          { category_id: HOUSEHOLD, amount__from: eur(250), amount__to: eur(250) },
        ],
      })
      const rec = recordedOf(groceries, {
        transaction_id: split.id,
        raw: { ...groceries.raw, Category: 'Meals' },
        written: {
          leg: REVOLUT,
          categories: [{ category_id: FOOD, amount__from: eur(1250), amount__to: eur(1250) }],
        },
      })
      const w: World = {
        lines: [groceries],
        rows: [split],
        recorded: [rec],
        rules: [categoryRule('1', 'Groceries', GROCERIES)],
      }
      expect(lineOf(review(w).lines, groceries).choices).toContainEqual({ kind: 'ignore' })
      const r6 = lineOf(
        review({ ...w, choices: { 1: { decision: { kind: 'ignore' } } } }).lines,
        groceries,
      )
      expect(r6.group).toBe('seen')
      expect(r6.ml.outcome).toEqual({ kind: 'skip', ref: refOf(groceries) })
      expect(r6.ml.proposed).toBe('seen')
    })

    it('MLOVER-03.4 in an older export, a T5 side, an adjustment and a split member Pavel ignores', () => {
      // T5: the Augment side's match waits, and the other side is preselected for nothing.
      const out = sendTo(1, 'Main', 'Wallet')
      const into = receiveFrom(2, 'Wallet', 'Main')
      const atm = expense(-5000, '2026-11-10 11:00:00')
      const r = review({
        lines: [out, into],
        rows: [atm],
        answers: { [PART('Main')]: augmentOn(REVOLUT), [PART()]: addOn(CASH) },
        rules: noCategory,
        recorded: [newer(REVOLUT)],
      })
      expect(lineOf(r.lines, out).group).toBe('waits')
      const other = lineOf(r.lines, into)
      expect(other.group).toBe('waits')
      expect(other.preselected).toBeNull()
      expect(other.choices[0]).toEqual({ kind: 'link_transfer', transaction_id: atm.id })
      // M13: the adjustment waits, Ignore offered, nothing preselected.
      const adjust = mlLine({
        position: 3,
        text: 'Adjust Balance',
        ml: extras({ adjustment: true }),
      })
      const a = lineOf(review({ lines: [adjust], recorded: [newer(REVOLUT)] }).lines, adjust)
      expect(a.group).toBe('waits')
      expect(a.preselected).toBeNull()
      expect(a.choices[0]).toEqual({ kind: 'ignore' })
      expect(a.ml.outcome).toBeNull()
    })

    it("MLOVER-06.4 a member of a split Pavel ignores leaves the group; the other member's change still goes in", () => {
      const pots = mlLine({
        position: 1,
        date: '2026-11-07',
        amount: eur(-1800),
        text: 'Big pots',
        ml: extras({ category: 'Household' }),
      })
      const seeds = mlLine({
        position: 2,
        date: '2026-11-07',
        amount: eur(-1200),
        text: 'Seeds',
        ml: extras({ category: 'Garden' }),
      })
      const parts = [
        { category_id: HOUSEHOLD, amount__from: eur(1800), amount__to: eur(1800) },
        { category_id: FOOD, amount__from: eur(1200), amount__to: eur(1200) },
      ]
      const row = expense(-3000, '2026-11-07 16:00:00', {
        description__user: 'Pots; Seeds',
        categories: parts,
      })
      const written = { leg: REVOLUT, description__user: 'Pots; Seeds', categories: parts }
      const a = recordedOf(pots, {
        transaction_id: row.id,
        raw: { ...pots.raw, Note: 'Pots' },
        written,
      })
      const b = recordedOf(seeds, { transaction_id: row.id, written })
      const r = review({
        lines: [pots, seeds],
        rows: [row],
        recorded: [a, b],
        rules: [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', FOOD)],
        choices: { 2: { decision: { kind: 'ignore' } } },
      })
      const ignored = lineOf(r.lines, seeds)
      expect(ignored.refs).toEqual([refOf(seeds)])
      expect(ignored.ml.outcome).toEqual({ kind: 'skip', ref: refOf(seeds) })
      const l = lineOf(r.lines, pots)
      expect(l.refs).toEqual([refOf(pots)])
      expect(l.ml.outcome).toMatchObject({ patch: { description__user: 'Big pots; Seeds' } })
      // The ignored member's part stays a member: the parts are not rewritten as one category.
      expect((l.ml.outcome as { patch: object }).patch).not.toHaveProperty('categories')
    })

    it("MLOVER-04.2 (M5) names one minor unit of the line's currency", () => {
      const line = mlLine({ position: 1 })
      const row = expense(-1251, '2026-11-10 09:00:00')
      expect(lineOf(review({ lines: [line], rows: [row] }).lines, line).why).toBe(
        'Your row of 10 Nov is 0.01 EUR off.',
      )
    })
  })

  describe('fix round 1, part B', () => {
    const transferOf = (cents: number, sendAt = 1, receiveAt = 2) =>
      [
        mlLine({
          position: sendAt,
          amount: eur(-cents),
          text: 'Send to Kids',
          ml: extras({ category: 'Money out', transfer: 'send', transfer_category: true }),
        }),
        mlLine({
          position: receiveAt,
          product: 'Kids',
          amount: eur(cents),
          text: 'Received from Wallet',
          ml: extras({ category: 'Money in', transfer: 'receive', transfer_category: true }),
        }),
      ] as const
    const answers = { [PART()]: addOn(CASH), [PART('Kids')]: addOn(HOLIDAY) }
    const noCategory = [categoryRule('1', 'Money out', null), categoryRule('2', 'Money in', null)]
    /** The transfer of 10.00 an Add made from both lines, as an earlier Import recorded it. */
    function madeBefore() {
      const [send, receive] = transferOf(1000, 8, 9)
      const row = expense(-1000, '2026-11-10 12:00:00', {
        account_id__from: CASH,
        account_id__to: HOLIDAY,
        transaction_at_source: 'date',
        categories: [{ category_id: null, amount__from: eur(1000), amount__to: eur(1000) }],
      })
      const at = { local: row.transaction_at.local, zone: row.transaction_at.zone }
      const parts = row.categories
      const sent = recordedOf(send, {
        account: CASH,
        state: 'imported',
        transaction_id: row.id,
        written: { leg: CASH, amount__from: eur(1000), transaction_at: at, categories: parts },
      })
      const got = recordedOf(receive, {
        account: HOLIDAY,
        state: 'imported',
        transaction_id: row.id,
        written: { leg: HOLIDAY, amount__to: eur(1000), transaction_at: at, categories: parts },
      })
      return { row, sent, got }
    }

    it('MLOVER-03.5 (I1, P7) a transfer its Add made, changed on both sides in MoneyLover, is one R8 line writing both legs', () => {
      const { row, sent, got } = madeBefore()
      const [send, receive] = transferOf(1200)
      const w: World = {
        lines: [send, receive],
        rows: [row],
        recorded: [sent, got],
        answers,
        rules: noCategory,
      }
      const waiting = review(w)
      const l = lineOf(waiting.lines, send)
      expect(lineOf(waiting.lines, receive)).toBe(l)
      expect(l.group).toBe('waits')
      expect(l.ml.offers).toEqual([
        {
          label: 'Changed in MoneyLover: 10.00 → 12.00',
          set: { update: true },
          refs: [refOf(send), refOf(receive)],
          chosen: false,
        },
      ])
      // Taken (on one line or both), one update writes both legs: the transfer stays whole.
      const taking: Record<number, LineChoice>[] = [
        { 1: mlChoice({ update: true }) },
        { 1: mlChoice({ update: true }), 2: mlChoice({ update: true }) },
      ]
      for (const choices of taking) {
        const s = world({ ...w, choices })
        const r = buildMoneyLoverReview(s)
        const taken = lineOf(r.lines, send)
        expect(lineOf(r.lines, receive)).toBe(taken)
        expect(taken.ml.outcome).toMatchObject({
          kind: 'update',
          transaction_id: row.id,
          refs: [refOf(send), refOf(receive)],
          patch: { amount__from: eur(1200), amount__to: eur(1200) },
          replaces: [
            { line_id: sent.id, by: refOf(send) },
            { line_id: got.id, by: refOf(receive) },
          ],
          written: {
            [refOf(send)]: { leg: CASH, amount__from: eur(1200) },
            [refOf(receive)]: { leg: HOLIDAY, amount__to: eur(1200) },
          },
        })
        const after = patched(row, (taken.ml.outcome as { patch: TransactionUpdateInput }).patch)
        expect([after.amount__from.value, after.amount__to.value]).toEqual([1200, 1200])
        expect(after.categories.map((c) => [c.amount__from.value, c.amount__to.value])).toEqual([
          [1200, 1200],
        ])
        // One Import writes it in one unit.
        const plan = planMoneyLoverCommit(
          joinReviews(emptyBank, r),
          tickedRefs(joinReviews(emptyBank, r)),
          'import',
          s,
          STAMP,
          'review',
          new Set(),
        )
        expect(plan.units.filter((u) => u.writes.some((x) => x.id === row.id))).toHaveLength(1)
        expect(plan.units[0]!.refs.sort()).toEqual([refOf(send), refOf(receive)].sort())
      }
    })

    it('MLOVER-03.4 the two missing lines of a transfer its Add made are one question, and the answer names both', () => {
      const { row, sent, got } = madeBefore()
      const lines = [
        mlLine({ position: 1, date: '2026-11-09', amount: eur(-300), text: 'Bus' }),
        mlLine({ position: 2, date: '2026-11-11', amount: eur(-400), text: 'Tram' }),
        mlLine({
          position: 3,
          product: 'Kids',
          date: '2026-11-11',
          amount: eur(200),
          text: 'Pocket money',
        }),
      ]
      const w: World = {
        lines,
        rows: [row],
        recorded: [sent, got],
        answers,
        rules: [...noCategory, categoryRule('3', 'Meals', FOOD)],
      }
      const asked = review(w).lines.filter((l) => l.ml.missing_line !== null)
      expect(asked).toHaveLength(1)
      const [first, second] = [sent, got].sort((a, b) => (a.id < b.id ? -1 : 1))
      expect(asked[0]!.ml.missing_line).toBe(first!.id)
      const answered = buildMoneyLoverReview(
        world({ ...w, missingChoices: new Map([[asked[0]!.ref, mlChoice({ missing: 'keep' })]]) }),
      ).lines.find((l) => l.ref === asked[0]!.ref)!
      expect(answered.ml.outcome).toEqual({
        kind: 'missing',
        line_ids: [first!.id, second!.id],
        delete: false,
      })
    })

    it('MLOVER-03.5 MLOVER-05.1 a split whose members both replace old lines goes in, one replace for each', () => {
      const pots = mlLine({
        position: 1,
        date: '2026-11-07',
        amount: eur(-1800),
        text: 'Pots',
        ml: extras({ category: 'Household' }),
      })
      const seeds = mlLine({
        position: 2,
        date: '2026-11-07',
        amount: eur(-1200),
        text: 'Seeds',
        ml: extras({ category: 'Garden' }),
      })
      const bus = mlLine({ position: 3, date: '2026-11-05', amount: eur(-300), text: 'Bus' })
      const row = expense(-3000, '2026-11-07 16:00:00')
      const oldPots = recordedOf(mlLine({ ...pots, date: '2026-11-06', raw: undefined }), {
        transaction_id: row.id,
        written: { leg: REVOLUT },
      })
      const oldSeeds = recordedOf(mlLine({ ...seeds, date: '2026-11-06', raw: undefined }), {
        transaction_id: row.id,
        written: { leg: REVOLUT },
      })
      const r = review({
        lines: [pots, seeds, bus],
        rows: [row],
        recorded: [oldPots, oldSeeds],
        rules: [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', FOOD)],
        choices: { 1: addOf(row.id), 2: addOf(row.id) },
      })
      const l = lineOf(r.lines, pots)
      expect(l.group).toBe('adds')
      expect(l.ml.outcome).toMatchObject({
        kind: 'augment',
        refs: [refOf(pots), refOf(seeds)],
        replaces: [
          { line_id: oldPots.id, by: refOf(pots) },
          { line_id: oldSeeds.id, by: refOf(seeds) },
        ],
      })
    })

    it('MLOVER-03.5 an R8 line Pavel ignores leaves as ignored; an edited row whose old row is gone is new, replacing its old line', () => {
      const line = mlLine({ position: 1, amount: eur(-1420) })
      const was = mlLine({ position: 9, amount: eur(-1240) })
      const row = expense(-1240, '2026-11-10 12:00:00', {
        account_id__from: CASH,
        transaction_at_source: 'date',
      })
      const old = recordedOf(was, {
        account: CASH,
        state: 'imported',
        transaction_id: row.id,
        written: { leg: CASH },
      })
      const ignored = lineOf(
        review({
          lines: [line],
          rows: [row],
          recorded: [old],
          answers: { [PART()]: addOn(CASH) },
          choices: { 1: { decision: { kind: 'ignore' } } },
        }).lines,
        line,
      )
      expect(ignored.group).toBe('seen')
      // I1: the old line gives way to the ignored one, which keeps its row as it is.
      expect(ignored.ml.outcome).toEqual({
        kind: 'skip',
        ref: refOf(line),
        replaces: [{ line_id: old.id, by: refOf(line) }],
      })
      // The row the old line made is gone: the edited row comes in as new, in the old line's place.
      const made = lineOf(
        review({
          lines: [line],
          recorded: [old],
          answers: { [PART()]: addOn(CASH) },
          rules: [categoryRule('1', 'Meals', FOOD)],
        }).lines,
        line,
      )
      expect(made.ml.outcome).toMatchObject({
        kind: 'create',
        replaces: [{ line_id: old.id, by: refOf(line) }],
      })
    })
  })

  it('MLOVER-04.4 MLOVER-05.1 two lines a sync left on one leg that do not add up to it are a conflict, never a split (T18 seed 61)', () => {
    const lunch = mlLine({ position: 1, amount: eur(-380), text: 'Lunch' })
    const tea = mlLine({
      position: 2,
      amount: eur(-380),
      text: 'Tea',
      ml: extras({ category: 'Health' }),
    })
    const row = expense(-380, '2026-11-10 12:00:00')
    // Two devices each recorded one of the twins on the same row (joined, the leg only).
    const a = recordedOf(lunch, {
      transaction_id: row.id,
      raw: { ...lunch.raw, Note: 'Coffee' },
      occurrence: 1,
      written: { leg: REVOLUT },
    })
    const b = recordedOf(tea, {
      transaction_id: row.id,
      raw: { ...tea.raw, Note: 'Cake' },
      occurrence: 2,
      written: { leg: REVOLUT },
    })
    const r = review({
      lines: [lunch, tea],
      rows: [row],
      recorded: [a, b],
      rules: [categoryRule('1', 'Meals', FOOD), categoryRule('2', 'Health', HOUSEHOLD)],
    })
    for (const line of [lunch, tea]) {
      const l = lineOf(r.lines, line)
      expect(l.group).toBe('seen')
      expect(l.ticked).toBe(false)
      expect(l.ml.outcome).toBeNull()
    }
    const onRow = r.lines.filter((x) => {
      const o = x.ml.outcome
      return o !== null && 'transaction_id' in o && o.transaction_id === row.id
    })
    expect(onRow).toEqual([])
    const conflict = r.lines.find((x) => x.ref === `${ML_FILE}:twice-${row.id}`)!
    expect(conflict.group).toBe('seen')
    expect(conflict.ml.compare[0]!.moneylover).toHaveLength(2)
    // A split that adds up to its row stays one split (MLOVER-06.4's update goes through).
    const big = expense(-760, '2026-11-10 12:00:00')
    const parts = [
      { category_id: FOOD, amount__from: eur(380), amount__to: eur(380) },
      { category_id: HOUSEHOLD, amount__from: eur(380), amount__to: eur(380) },
    ]
    const both = { ...big, categories: parts, description__user: 'Coffee; Cake' }
    const written = { leg: REVOLUT, description__user: 'Coffee; Cake', categories: parts }
    const split = review({
      lines: [lunch, tea],
      rows: [both],
      recorded: [
        { ...a, transaction_id: both.id, written },
        { ...b, transaction_id: both.id, written },
      ],
      rules: [categoryRule('1', 'Meals', FOOD), categoryRule('2', 'Health', HOUSEHOLD)],
    })
    expect(lineOf(split.lines, lunch).ml.outcome).toMatchObject({
      kind: 'update',
      patch: { description__user: 'Lunch; Tea' },
    })
  })

  describe('N2: an Ignore of a change is remembered (end to end)', () => {
    let w: CommitWorld
    beforeEach(async () => {
      w = await newWorld()
    })
    afterEach(async () => {
      await closeWorld(w)
    })

    it('MLOVER-03.3 MLOVER-10.1 an ignored MoneyLover change goes in as seen: the next export offers it no more, Undo puts the old record back', async () => {
      const SEEDED = '2026-11-15T09:00:00.000Z'
      const STAMP_1 = '2026-11-20T10:00:00.000Z'
      const UNDONE = '2026-11-20T10:05:00.000Z'
      const pots = mlLine({
        position: 1,
        date: '2026-11-07',
        amount: eur(-1800),
        text: 'Pots',
        ml: extras({ category: 'Household' }),
      })
      const seedsWas = mlLine({
        position: 2,
        date: '2026-11-07',
        amount: eur(-1200),
        text: 'Seeds',
        ml: extras({ category: 'Garden' }),
      })
      const seeds = mlLine({ ...seedsWas, ml: extras({ category: 'Tools' }), raw: undefined })
      const parts = [
        { category_id: HOUSEHOLD, amount__from: eur(1800), amount__to: eur(1800) },
        { category_id: FOOD, amount__from: eur(1200), amount__to: eur(1200) },
      ]
      const row = expense(-3000, '2026-11-07 16:00:00', {
        categories: parts,
        description__user: 'Pots; Seeds',
      })
      const { id, created_at_utc: _c, updated_at_utc: _u, deleted_at_utc: _d, ...input } = row
      await w.transactions.writeBatch([{ op: 'create', id, input }], [], SEEDED)
      const written = { leg: REVOLUT, description__user: 'Pots; Seeds', categories: parts }
      const recs = [pots, seedsWas].map((l) =>
        mlRecorded({
          id: importLineId(MONEYLOVER_SOURCE, REVOLUT, mlLineKey(l), 1),
          account: REVOLUT,
          line_key: mlLineKey(l),
          line_at_utc: new Date(`${l.date}T12:00:00.000Z`),
          raw: rawOfLine(l),
          state: 'joined',
          transaction_id: row.id,
          written,
        }),
      )
      await w.lines.recordIn(
        w.db,
        recs.map(
          ({ created_at_utc: _a, updated_at_utc: _b, deleted_at_utc: _e, decision: _f, ...r }) => ({
            ...r,
            decision: [],
          }),
        ),
        SEEDED,
      )
      const rules = [
        categoryRule('1', 'Household', HOUSEHOLD),
        categoryRule('2', 'Garden', FOOD),
        categoryRule('3', 'Tools', GROCERIES),
      ]
      const file = mlFile({ answers: { [PART()]: augmentOn(REVOLUT) } })
      const readRecorded = async () => {
        const ids = (
          await w.db.exec<{ id: UUID }>(
            "SELECT id FROM import_lines WHERE source = 'moneylover-csv' AND deleted_at_utc IS NULL",
          )
        ).map((r) => r.id)
        return w.lines.storedIn(w.db, ids)
      }
      const snapshotNow = async (
        choices: Record<string, LineChoice> = {},
      ): Promise<ReviewSnapshot> => {
        const staged = (await w.staging.lines()).map((l) => ({
          ...l,
          choice: choices[l.ref] ?? l.choice,
        }))
        const rowNow = (await w.transactions.findById(row.id))!
        return mlSnapshot({
          rules,
          moneylover: {
            files: [file],
            lines: staged,
            missingChoices: new Map(),
            recorded: await readRecorded(),
            rows: [rowNow],
            statementLines: new Map(),
            statementDays: new Map([[REVOLUT, '2026-11-30']]),
            stagedStatement: new Set(),
            homeZone: 'Europe/Berlin',
          },
        })
      }
      // export-2: Seeds' category changed in MoneyLover (R5, the row still holds the parts).
      await stage(w, file, [pots, seeds])
      const before = await snapshotNow()
      const offered = buildMoneyLoverReview(before)
      expect(lineOf(offered.lines, seeds).ml.outcome?.kind).toBe('update')
      // Pavel ignores it; Import selected.
      const s1 = await snapshotNow({ [refOf(seeds)]: { decision: { kind: 'ignore' } } })
      const r1 = joinReviews(emptyBank, buildMoneyLoverReview(s1))
      const plan = planMoneyLoverCommit(
        r1,
        tickedRefs(r1),
        'import',
        s1,
        STAMP_1,
        'review',
        new Set(),
      )
      const seedsId = recs[1]!.id
      const rawBefore = (await w.lines.storedIn(w.db, [seedsId]))[0]!.raw
      expect(lineOf(r1.lines as MlReviewLine[], seeds).why).toBe(WHY.ignoredChange)
      const out = await writeCommit(
        w.deps,
        plan.units,
        { rules: [], leaving: plan.leaving, left: plan.left },
        STAMP_1,
        'review',
      )
      expect(out.error).toBeNull()
      const after = (await w.lines.storedIn(w.db, [seedsId]))[0]!
      expect(after.raw).toEqual(rawOfLine(seeds))
      expect(after.written).toEqual(recs[1]!.written)
      expect(after.state).toBe('joined')
      expect((await w.transactions.findById(row.id))!.categories).toEqual(parts)
      // The same export staged again: nothing is offered, ticked or written.
      await stage(
        w,
        { ...file, id: asUuid('0194a000-0000-7000-8000-0000000000b2'), content_hash: 'again' },
        [pots, seeds],
      )
      const s2 = await snapshotNow()
      const again = buildMoneyLoverReview({
        ...s2,
        moneylover: {
          ...s2.moneylover!,
          files: [{ ...file, id: asUuid('0194a000-0000-7000-8000-0000000000b2') }],
        },
      })
      expect(again.lines.filter((l) => l.ml.outcome !== null)).toEqual([])
      expect(again.lines.filter((l) => l.ticked)).toEqual([])
      // Undo puts the old record back.
      const undone = await undoImport(w.deps, STAMP_1, UNDONE)
      expect(undone.stagingError).toBeNull()
      expect((await w.lines.storedIn(w.db, [seedsId]))[0]!.raw).toEqual(rawBefore)
    })

    it("MLOVER-03.3 an ignored change folds into another unit's write of the line; Ignore selected remembers it too", () => {
      const pots = mlLine({
        position: 1,
        date: '2026-11-07',
        amount: eur(-1800),
        text: 'Big pots',
        ml: extras({ category: 'Household' }),
      })
      const seeds = mlLine({
        position: 2,
        date: '2026-11-07',
        amount: eur(-1200),
        text: 'Seeds',
        ml: extras({ category: 'Tools' }),
      })
      const parts = [
        { category_id: HOUSEHOLD, amount__from: eur(1800), amount__to: eur(1800) },
        { category_id: FOOD, amount__from: eur(1200), amount__to: eur(1200) },
      ]
      const row = expense(-3000, '2026-11-07 16:00:00', {
        description__user: 'Pots; Seeds',
        categories: parts,
      })
      const written = { leg: REVOLUT, description__user: 'Pots; Seeds', categories: parts }
      const idOf = (l: ParsedLine) => importLineId(MONEYLOVER_SOURCE, REVOLUT, mlLineKey(l), 1)
      const a = recordedOf(pots, {
        id: idOf(pots),
        transaction_id: row.id,
        raw: rawOfLine({ ...pots, raw: { ...pots.raw, Note: 'Pots' } }),
        written,
      })
      const b = recordedOf(seeds, {
        id: idOf(seeds),
        transaction_id: row.id,
        raw: rawOfLine({ ...seeds, raw: { ...seeds.raw, Category: 'Garden' } }),
        written,
      })
      const rules = [
        categoryRule('1', 'Household', HOUSEHOLD),
        categoryRule('2', 'Garden', FOOD),
        categoryRule('3', 'Tools', GROCERIES),
      ]
      const w: World = { lines: [pots, seeds], rows: [row], recorded: [a, b], rules }
      // Pots' note changed and goes in; Seeds' category change Pavel ignores.
      const s = world({ ...w, choices: { 2: { decision: { kind: 'ignore' } } } })
      const r = joinReviews(emptyBank, buildMoneyLoverReview(s))
      const plan = planMoneyLoverCommit(r, tickedRefs(r), 'import', s, STAMP, 'review', new Set())
      const seedsRecords = plan.units.flatMap((u) => u.records).filter((x) => x.id === b.id)
      expect(seedsRecords).toHaveLength(1)
      expect(seedsRecords[0]!.raw).toEqual(rawOfLine(seeds))
      // Ignore selected over the changed line: its record takes the export's raw, nothing else.
      const ignored = planMoneyLoverCommit(
        r,
        [refOf(seeds)],
        'ignore',
        s,
        STAMP,
        'review',
        new Set(),
      )
      const only = ignored.units.flatMap((u) => u.records)
      expect(only.map((x) => [x.id, x.state, x.transaction_id])).toEqual([[b.id, 'joined', row.id]])
      expect(only[0]!.raw).toEqual(rawOfLine(seeds))
      expect(only[0]!.written).toEqual(b.written)
      expect(ignored.units.flatMap((u) => u.writes)).toEqual([])
    })
  })

  describe('a leg a missing line holds (T18 seeds 385, 832)', () => {
    it('MLOVER-04.4 MLOVER-05.4 a cover over a row a missing line holds is offered, and replaces that line (S1)', () => {
      const taxi = mlLine({ position: 1, date: '2026-11-08', amount: eur(-3000), text: 'Taxi' })
      const bus = mlLine({ position: 2, date: '2026-11-07', amount: eur(-300), text: 'Bus' })
      const a = expense(-1800, '2026-11-08 08:00:00')
      const b = expense(-1200, '2026-11-08 19:00:00')
      // An earlier export's line on A, gone from this export (missing): it still holds A's leg.
      const gone = recordedOf(
        mlLine({ position: 9, date: '2026-11-07', amount: eur(-1800), text: 'Ride' }),
        {
          transaction_id: a.id,
          written: { leg: REVOLUT, description__user: 'Ride' },
        },
      )
      const w: World = { lines: [taxi, bus], rows: [a, b], recorded: [gone] }
      const offered = lineOf(review(w).lines, taxi)
      expect(offered.ml.offers.some((o) => o.set.covers !== undefined)).toBe(true)
      const r = review({ ...w, choices: { 1: mlChoice({ covers: [a.id, b.id] }) } })
      expect(moneyLoverRowRefusal(refOf(taxi), r)).toBeNull()
      expect(lineOf(r.lines, taxi).ml.outcome).toMatchObject({
        kind: 'cover',
        replaces: [{ line_id: gone.id, by: refOf(taxi) }],
      })
    })

    it("MLOVER-04.4 MLOVER-03.5 a leg R8 keeps for the edited row's line is never picked by another line", () => {
      const edited = mlLine({ position: 1, date: '2026-11-10', amount: eur(-1240), text: 'Lunch' })
      const other = mlLine({ position: 2, date: '2026-11-11', amount: eur(-1240), text: 'Coffee' })
      const bus = mlLine({ position: 3, date: '2026-11-08', amount: eur(-300), text: 'Bus' })
      const row = expense(-1240, '2026-11-10 12:00:00')
      // The row's old line: the same note and amount a day earlier (edited in MoneyLover, R8).
      const old = recordedOf(
        mlLine({ position: 9, date: '2026-11-09', amount: eur(-1240), text: 'Lunch' }),
        {
          transaction_id: row.id,
          written: { leg: REVOLUT, description__user: 'Lunch' },
        },
      )
      const r = review({
        lines: [edited, other, bus],
        rows: [row],
        recorded: [old],
        choices: { 2: pickOf(row.id) },
      })
      // The refusal names the line that keeps the row, as it is now: never a row gone from MoneyLover.
      expect(moneyLoverRowRefusal(refOf(other), r)).toBe(
        "Another line takes the row you chose: MoneyLover's “Lunch” of 10 Nov.",
      )
      // Nor does its pick list offer that row (S2).
      const plain = review({ lines: [edited, other, bus], rows: [row], recorded: [old] })
      expect(lineOf(plain.lines, other).choices).not.toContainEqual({
        kind: 'pick',
        transaction_id: row.id,
      })
      expect(lineOf(r.lines, edited).ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
        replaces: [{ line_id: old.id, by: refOf(edited) }],
      })
      const onRow = r.lines.filter((l) => {
        const o = l.ml.outcome
        return o !== null && 'transaction_id' in o && o.transaction_id === row.id
      })
      expect(onRow).toHaveLength(1)
    })

    /** A confirmed split Pots 18 + Seeds 12 on a 30.00 row, recorded by an earlier Import. */
    function splitBefore(account: ShortId, rowDay = '2026-11-10') {
      const parts = [
        { category_id: HOUSEHOLD, amount__from: eur(1800), amount__to: eur(1800) },
        { category_id: FOOD, amount__from: eur(1200), amount__to: eur(1200) },
      ]
      const row = expense(-3000, `${rowDay} 16:00:00`, {
        account_id__from: account,
        categories: parts,
        description__user: 'Pots; Seeds',
      })
      const written = { leg: account, description__user: 'Pots; Seeds', categories: parts }
      const [pots, seeds] = [
        mlLine({
          position: 8,
          date: '2026-11-10',
          amount: eur(-1800),
          text: 'Pots',
          ml: extras({ category: 'Household' }),
        }),
        mlLine({
          position: 9,
          date: '2026-11-10',
          amount: eur(-1200),
          text: 'Seeds',
          ml: extras({ category: 'Garden' }),
        }),
      ]
      const lines = [pots!, seeds!].map((l) =>
        recordedOf(l, { account, transaction_id: row.id, written }),
      )
      return { row, lines }
    }

    it('MLOVER-03.5 (Q1) two MoneyLover rows of a split merged into one go onto their row, replacing both lines, on Augment and Add', () => {
      for (const [account, answer] of [
        [REVOLUT, augmentOn(REVOLUT)],
        [CASH, addOn(CASH)],
      ] as const) {
        const { row, lines } = splitBefore(account)
        const market = mlLine({
          position: 1,
          date: '2026-11-10',
          amount: eur(-3000),
          text: 'Market',
        })
        const r = review({
          lines: [market],
          rows: [row],
          recorded: lines,
          answers: { [PART()]: answer },
          rules: [categoryRule('1', 'Meals', FOOD)],
        })
        const l = lineOf(r.lines, market)
        expect(l.group, account).toBe('adds')
        expect(l.ml.outcome, account).toMatchObject({
          kind: 'augment',
          transaction_id: row.id,
          replaces: lines.map((x) => ({ line_id: x.id, by: refOf(market) })),
        })
        expect(
          r.lines.some((x) => x.ml.outcome?.kind === 'create'),
          account,
        ).toBe(false)
      }
    })

    it('MLOVER-04.4 (Q1) a pick of a row whose split lines are all gone replaces them both', () => {
      const { row, lines } = splitBefore(REVOLUT)
      const market = mlLine({ position: 1, date: '2026-11-11', amount: eur(-2990), text: 'Market' })
      const bus = mlLine({ position: 2, date: '2026-11-10', amount: eur(-300), text: 'Bus' })
      const w: World = { lines: [market, bus], rows: [row], recorded: lines }
      expect(lineOf(review(w).lines, market).choices).toContainEqual({
        kind: 'pick',
        transaction_id: row.id,
      })
      const r = review({ ...w, choices: { 1: pickOf(row.id) } })
      expect(moneyLoverRowRefusal(refOf(market), r)).toBeNull()
      expect(lineOf(r.lines, market).ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
        replaces: lines.map((x) => ({ line_id: x.id, by: refOf(market) })),
        // New to the row: its note and parts stay, MoneyLover's offered (no write without a choice).
        patch: {},
      })
    })

    it('MLOVER-04.4 (S3) a split that loses its row to another line gives back the missing line it was to replace', () => {
      const row = expense(-3000, '2026-11-10 16:00:00')
      const gone = recordedOf(
        mlLine({ position: 9, date: '2026-11-10', amount: eur(-3000), text: 'Shop' }),
        {
          transaction_id: row.id,
          written: { leg: REVOLUT },
        },
      )
      const whole = mlLine({ position: 1, date: '2026-11-11', amount: eur(-3000), text: 'Whole' })
      const one = mlLine({ position: 2, date: '2026-11-10', amount: eur(-1800), text: 'Part one' })
      const two = mlLine({ position: 3, date: '2026-11-10', amount: eur(-1200), text: 'Part two' })
      const r = review({
        lines: [whole, one, two],
        rows: [row],
        recorded: [gone],
        choices: { 1: pickOf(row.id), 2: addOf(row.id), 3: addOf(row.id) },
      })
      // Both claims are refused; the row is open again to what the matching and the groups offer.
      for (const line of [whole, one, two]) {
        expect(moneyLoverRowRefusal(refOf(line), r)).toMatch(
          /^Another line takes the row you chose/,
        )
        expect(lineOf(r.lines, line).choices, line.text).toContainEqual({
          kind: 'add',
          transaction_id: row.id,
          use_bank_amount: false,
        })
      }
    })

    it("MLOVER-03.5 (Q1) a merged row R8 pairs with one of the split's lines is still new to the row: its parts are not rewritten", () => {
      const { row, lines } = splitBefore(REVOLUT)
      // The merged row keeps Pots' note and category, so R8 pairs it with Pots' old line.
      const merged = mlLine({
        position: 1,
        date: '2026-11-10',
        amount: eur(-3000),
        text: 'Pots',
        ml: extras({ category: 'Household' }),
      })
      const r = review({
        lines: [merged],
        rows: [row],
        recorded: lines,
        rules: [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', FOOD)],
      })
      const o = lineOf(r.lines, merged).ml.outcome as Extract<
        NonNullable<MlReviewLine['ml']['outcome']>,
        { kind: 'augment' }
      >
      expect(o.kind).toBe('augment')
      expect(o.replaces?.map((x) => x.line_id).sort()).toEqual(lines.map((x) => x.id).sort())
      expect(o.patch).not.toHaveProperty('categories')
    })
  })

  describe('groups on the acceptance run', () => {
    const pots = mlLine({
      position: 1,
      date: '2026-11-07',
      amount: eur(-1800),
      text: 'Pots',
      ml: extras({ category: 'Household' }),
    })
    const seeds = mlLine({
      position: 2,
      date: '2026-11-07',
      amount: eur(-1200),
      text: 'Seeds',
      ml: extras({ category: 'Garden' }),
    })
    const rules = [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', FOOD)]

    it('MLOVER-05.1 a MoneyLover transfer row next to a split is no part of it and does not contest it', () => {
      const send = mlLine({
        position: 3,
        date: '2026-11-07',
        amount: eur(-1200),
        text: 'Send to Kids',
        ml: extras({ category: 'Money out', transfer: 'send', transfer_category: true }),
      })
      const row = expense(-3000, '2026-11-07 16:00:00')
      const r = review({ lines: [pots, seeds, send], rows: [row], rules })
      const l = lineOf(r.lines, pots)
      expect(l.refs).toEqual([refOf(pots), refOf(seeds)])
      expect(l.why).toBe(WHY.oneCharge)
      expect(lineOf(r.lines, send).reason).not.toBe('ml_group')
      expect(lineOf(r.lines, send).refs).toEqual([refOf(send)])
    })

    it('MLOVER-05.1 (M11) a contested pair offers both groupings; taking one settles both lines', () => {
      const x = expense(-3000, '2026-11-07 09:00:00')
      const y = expense(-3000, '2026-11-07 17:00:00')
      const r = review({ lines: [pots, seeds], rows: [x, y], rules })
      for (const line of [pots, seeds]) {
        const l = lineOf(r.lines, line)
        expect(l.why).toBe(WHY.contested)
        expect(l.ml.offers.map((o) => [o.set, o.refs, o.chosen])).toEqual([
          [{ join: x.id }, [refOf(pots), refOf(seeds)], false],
          [{ join: y.id }, [refOf(pots), refOf(seeds)], false],
        ])
      }
      // Pavel takes the first grouping on one line: the store writes its `set` on every ref.
      const offer = lineOf(r.lines, pots).ml.offers[0]!
      const choices = Object.fromEntries(
        offer.refs.map((ref) => [Number(ref.split(':')[1]), mlChoice(offer.set)]),
      )
      const settled = review({ lines: [pots, seeds], rows: [x, y], rules, choices })
      const l = lineOf(settled.lines, pots)
      expect(lineOf(settled.lines, seeds)).toBe(l)
      expect(l.group).toBe('adds')
      expect(l.ticked).toBe(true)
      expect(l.ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: x.id,
        refs: [refOf(pots), refOf(seeds)],
      })
      expect(settled.lines.filter((z) => z.why === WHY.contested)).toEqual([])
    })

    it("MLOVER-04.4 an edited row's line never takes its old row while another line of the export still holds it (property seed 172)", () => {
      const parts = [
        { category_id: HOUSEHOLD, amount__from: eur(1800), amount__to: eur(1800) },
        { category_id: FOOD, amount__from: eur(1200), amount__to: eur(1200) },
      ]
      const row = expense(-3000, '2026-11-07 16:00:00', {
        categories: parts,
        description__user: 'Pots; Seeds',
      })
      const written = { leg: REVOLUT, description__user: 'Pots; Seeds', categories: parts }
      const oldPots = recordedOf(pots, { transaction_id: row.id, written })
      const seedsRec = recordedOf(seeds, { transaction_id: row.id, written })
      // Pots now reads 30.00 in MoneyLover (R8 pairs it with its old line); Seeds is unchanged.
      const bigPots = mlLine({ ...pots, amount: eur(-3000), raw: undefined })
      const r = review({
        lines: [bigPots, seeds],
        rows: [row],
        recorded: [oldPots, seedsRec],
        rules,
      })
      const onRow = r.lines.filter((l) => {
        const o = l.ml.outcome
        return o !== null && 'transaction_id' in o && o.transaction_id === row.id
      })
      expect(onRow).toEqual([])
      expect(lineOf(r.lines, bigPots).ml.outcome).toBeNull()
    })
  })

  describe('groups on the acceptance re-run: transfer rows', () => {
    const moneyOut = extras({ category: 'Money out', transfer: 'send', transfer_category: true })
    const moneyIn = extras({ category: 'Money in', transfer: 'receive', transfer_category: true })
    const noCategory = [categoryRule('1', 'Money out', null), categoryRule('2', 'Money in', null)]
    /** A transfer of the bank between two accounts of the app, `cents` out of `from` (a transfer row: both accounts set). */
    const bankTransfer = (
      cents: number,
      at: string,
      from: ShortId,
      to: ShortId,
      over: Partial<Transaction> = {},
    ) =>
      expense(-cents, at, {
        account_id__from: from,
        account_id__to: to,
        categories: [{ category_id: null, amount__from: eur(cents), amount__to: eur(cents) }],
        ...over,
      })

    it('MLOVER-05.4 a MoneyLover transfer row covers two bank transfers on one route, on each side, proposed', () => {
      const send = mlLine({
        position: 1,
        amount: eur(-30000),
        text: 'Send to Savings',
        ml: moneyOut,
      })
      const receive = mlLine({
        position: 2,
        product: 'Savings',
        amount: eur(30000),
        text: 'Received from Wallet',
        ml: moneyIn,
      })
      const t1 = bankTransfer(20000, '2026-11-10 09:00:00', REVOLUT, RAINY)
      const t2 = bankTransfer(10000, '2026-11-10 15:00:00', REVOLUT, RAINY)
      const answers = { [PART()]: augmentOn(REVOLUT), [PART('Savings')]: augmentOn(RAINY) }
      const w = { lines: [send, receive], rows: [t1, t2], answers, rules: noCategory }
      const r = review(w)
      const both = [t1.id, t2.id].sort()
      for (const line of [send, receive]) {
        const l = lineOf(r.lines, line)
        expect(l.refs).toEqual([refOf(line)])
        expect(l.group).toBe('waits')
        expect(l.reason).toBe('ml_group')
        expect(l.why).toBe('Covers 2 of your rows')
        expect(l.ml.offers.map((o) => [o.label, o.set, o.chosen])).toEqual([
          ['Covers 2 of your rows', { covers: both }, false],
        ])
      }
      // Both confirmed: each covers the legs on its own account, and the plan refuses neither. One
      // unit per row: the side planned second stays staged for the next Import, as any second
      // unit on a row does (design §16, the limit kept).
      const s = world({
        ...w,
        choices: { 1: mlChoice({ covers: both }), 2: mlChoice({ covers: both }) },
      })
      const confirmed = buildMoneyLoverReview(s)
      for (const line of [send, receive]) {
        expect(lineOf(confirmed.lines, line).ml.outcome).toMatchObject({
          kind: 'cover',
          ref: refOf(line),
        })
      }
      const joined = joinReviews(emptyBank, confirmed)
      const plan = planMoneyLoverCommit(
        joined,
        tickedRefs(joined),
        'import',
        s,
        STAMP,
        'review',
        new Set(),
      )
      expect(plan.units.map((u) => u.refs)).toEqual([[refOf(send)]])
      // The next Import: the send's line is recorded on the REVOLUT legs; the receive's cover goes in.
      const covered = (leg: ShortId) =>
        [t1, t2].map((t) => ({ transaction_id: t.id, leg, written: {} }))
      const sent = recordedOf(send, {
        transaction_id: t1.id,
        written: { leg: REVOLUT, covers: covered(REVOLUT) },
      })
      const s2 = world({
        ...w,
        lines: [receive],
        recorded: [sent],
        choices: { 2: mlChoice({ covers: both }) },
      })
      const next = joinReviews(emptyBank, buildMoneyLoverReview(s2))
      expect(lineOf(next.lines as MlReviewLine[], receive).ml.outcome).toMatchObject({
        kind: 'cover',
      })
      const plan2 = planMoneyLoverCommit(
        next,
        tickedRefs(next),
        'import',
        s2,
        STAMP,
        'review',
        new Set(),
      )
      expect(plan2.units.map((u) => u.refs)).toEqual([[refOf(receive)]])
    })

    it('MLOVER-07.4 a side whose partner waits in a cover waits with it, never added alone', () => {
      const send = mlLine({
        position: 1,
        amount: eur(-30000),
        text: 'Send to Kids',
        ml: moneyOut,
      })
      const receive = mlLine({
        position: 2,
        product: 'Kids',
        amount: eur(30000),
        text: 'Received from Wallet',
        ml: moneyIn,
      })
      const t1 = bankTransfer(20000, '2026-11-10 09:00:00', REVOLUT, RAINY)
      const t2 = bankTransfer(10000, '2026-11-10 15:00:00', REVOLUT, RAINY)
      const r = review({
        lines: [send, receive],
        rows: [t1, t2],
        answers: { [PART()]: augmentOn(REVOLUT), [PART('Kids')]: addOn(CASH) },
        rules: noCategory,
      })
      expect(lineOf(r.lines, send).why).toBe('Covers 2 of your rows')
      const l = lineOf(r.lines, receive)
      expect(l.refs).toEqual([refOf(receive)])
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.ml.outcome).toBeNull()
    })

    it('MLOVER-05.1 MLOVER-05.4 a transfer row joins no split of a card payment, and a plain row covers no bank transfer', () => {
      const pots = mlLine({ position: 1, amount: eur(-1800), text: 'Pots' })
      const send = mlLine({ position: 2, amount: eur(-1200), text: 'Send to Kids', ml: moneyOut })
      const card = expense(-3000, '2026-11-10 16:00:00')
      const r = review({ lines: [pots, send], rows: [card], rules: noCategory })
      for (const line of [pots, send]) {
        const l = lineOf(r.lines, line)
        expect(l.refs).toEqual([refOf(line)])
        expect(l.reason).not.toBe('ml_group')
      }
      // A plain row of 30.00 beside a card payment of 18.00 and a bank transfer of 12.00.
      const taxi = mlLine({ position: 1, amount: eur(-3000), text: 'Taxi' })
      const paid = expense(-1800, '2026-11-10 08:00:00')
      const moved = bankTransfer(1200, '2026-11-10 19:00:00', REVOLUT, RAINY)
      const l = lineOf(review({ lines: [taxi], rows: [paid, moved] }).lines, taxi)
      expect(l.reason).not.toBe('ml_group')
      expect(l.ml.offers.filter((o) => o.set.covers !== undefined)).toEqual([])
    })

    it('MLOVER-05.1 (T7) a send row and its fee row are one charge on the bank transfer that paid both', async () => {
      const send = mlLine({ position: 1, amount: eur(-1000), text: 'Send to Joint', ml: moneyOut })
      const fee = mlLine({
        position: 2,
        amount: eur(-50),
        text: 'Transfer fee',
        ml: extras({ category: 'Fees' }),
      })
      const feePart = { category_id: FEES, amount__from: eur(50), amount__to: eur(0) }
      const row = bankTransfer(1050, '2026-11-10 10:00:00', REVOLUT, JOINT, {
        amount__to: eur(1000),
        categories: [
          { category_id: null, amount__from: eur(1000), amount__to: eur(1000) },
          feePart,
        ],
      })
      const statementLines = new Map([
        [
          row.id,
          [
            mlRecorded({
              source: 'revolut-csv',
              transaction_id: row.id,
              account: REVOLUT,
              written: { fee_part: feePart },
            }),
          ],
        ],
      ])
      const rules = [...noCategory, categoryRule('3', 'Fees', FEES)]
      const w = { lines: [send, fee], rows: [row], rules, statementLines }
      const l = lineOf(review(w).lines, send)
      expect(lineOf(review(w).lines, fee)).toEqual(l)
      expect(l.refs).toEqual([refOf(send), refOf(fee)])
      expect(l.reason).toBe('ml_group')
      expect(l.why).toBe(WHY.oneCharge)
      // Confirmed: the send's "No category" part and the bank's fee part (S4, the fee line) are
      // the row's own parts, so only the note goes in; each line records those parts.
      const taken = lineOf(
        review({ ...w, choices: { 1: addOf(row.id), 2: addOf(row.id) } }).lines,
        send,
      )
      expect(taken.refs).toEqual([refOf(send), refOf(fee)])
      const outcome = taken.ml.outcome as {
        kind: string
        transaction_id: UUID
        patch: TransactionUpdateInput
        written: Record<string, { categories?: unknown }>
      }
      expect(outcome).toMatchObject({
        kind: 'augment',
        transaction_id: row.id,
        patch: { description__user: 'Transfer fee' },
      })
      expect(outcome.patch).not.toHaveProperty('categories')
      expect(outcome.written[refOf(send)]!.categories).toEqual(row.categories)
      expect(outcome.written[refOf(fee)]!.categories).toEqual(row.categories)
      // The row as the patch leaves it passes the app's own rules.
      const categoriesOnly = {
        exec: async (_sql: string, params: unknown[] = []) =>
          (JSON.parse(String(params[0])) as string[]).map((id) => ({
            id,
            kind: 'category',
            name: id,
            deleted_at_utc: null,
          })),
      } as unknown as SqlExecutor
      await expect(
        assertTransactionRules(categoriesOnly, patched(row, outcome.patch), row),
      ).resolves.toBeUndefined()
    })
  })

  describe('groups on the acceptance re-run: what contests a grouping', () => {
    const pots = mlLine({
      position: 1,
      date: '2026-11-07',
      amount: eur(-1800),
      text: 'Pots',
      ml: extras({ category: 'Household' }),
    })
    const seeds = mlLine({
      position: 2,
      date: '2026-11-07',
      amount: eur(-1200),
      text: 'Seeds',
      ml: extras({ category: 'Garden' }),
    })
    const rules = [categoryRule('1', 'Household', HOUSEHOLD), categoryRule('2', 'Garden', FOOD)]

    it('MLOVER-05.7 a split only a member\'s own row competes with reads "this row or this group", not contested', () => {
      // Seeds is typed a day before: your 12.00 of 7 Nov is its own row a day away (M3).
      const early = mlLine({ ...seeds, date: '2026-11-06', raw: undefined })
      const x = expense(-3000, '2026-11-07 16:00:00')
      const y = expense(-1200, '2026-11-07 09:00:00')
      const r = review({ lines: [pots, early], rows: [x, y], rules })
      // Each line's offer names its partner, so two offers on one line never read the same.
      const join = (partner: string) => ({
        label: oneChargeWords(eur(-3000), '2026-11-07', [partner]),
        set: { join: x.id },
      })
      const group = { kind: 'split', others: 1, day: '2026-11-07' } as const
      const own = lineOf(r.lines, early)
      expect(own.refs).toEqual([refOf(early)])
      expect(own.why).toBe(rowOrGroupWords(['2026-11-07'], group))
      expect(own.why).toBe(
        'Your row of 7 Nov alone, or this group: with 1 more MoneyLover row it is one charge on your row of 7 Nov. None is chosen.',
      )
      expect(own.preselected).toBeNull()
      expect(own.choices).toEqual(
        expect.arrayContaining([
          { kind: 'add', transaction_id: x.id, use_bank_amount: false },
          { kind: 'add', transaction_id: y.id, use_bank_amount: false },
        ]),
      )
      // Its own row alone has a button of its own, beside the group's.
      expect(own.ml.offers).toEqual([
        {
          ...join('Pots'),
          set: { join: x.id, alone: undefined },
          refs: [refOf(pots), refOf(early)],
          chosen: false,
        },
        {
          label: aloneWords(eur(-1200), '2026-11-07'),
          set: { alone: y.id, join: undefined },
          refs: [refOf(early)],
          chosen: false,
        },
      ])
      expect(own.ml.offers[0]!.label).toBe(
        'These rows are one charge: your 30.00 of 7 Nov, with “Pots”',
      )
      expect(own.ml.offers[1]!.label).toBe('Your 12.00 of 7 Nov alone')
      const other = lineOf(r.lines, pots)
      expect(other.refs).toEqual([refOf(pots)])
      expect(other.why).toBe(groupOrRowWords([{ note: 'Seeds', day: '2026-11-06' }], group))
      expect(other.ml.offers).toMatchObject([join('Seeds')])
      expect(r.lines.filter((l) => l.why === WHY.contested)).toEqual([])
      // "This group" taken (its offer written on both lines): one split of the 30.00.
      const grouped = review({
        lines: [pots, early],
        rows: [x, y],
        rules,
        choices: { 1: mlChoice({ join: x.id }), 2: mlChoice({ join: x.id }) },
      })
      const g = lineOf(grouped.lines, pots)
      expect(lineOf(grouped.lines, early)).toBe(g)
      expect(g.ml.outcome).toMatchObject({
        kind: 'augment',
        transaction_id: x.id,
        refs: [refOf(pots), refOf(early)],
      })
      // "Your row" taken on Seeds, by Decide or by its button: it fills in the 12.00, and Pots is in
      // no grouping any more.
      for (const choice of [addOf(y.id), mlChoice({ alone: y.id })]) {
        const alone = review({ lines: [pots, early], rows: [x, y], rules, choices: { 2: choice } })
        expect(lineOf(alone.lines, early).ml.outcome).toMatchObject({
          kind: 'augment',
          transaction_id: y.id,
        })
        expect(lineOf(alone.lines, pots).refs).toEqual([refOf(pots)])
        expect(lineOf(alone.lines, pots).reason).not.toBe('ml_group')
      }
    })

    it('MLOVER-05.7 a member near its own charge competes with nothing: the split and the cover are shown whole', () => {
      // 28.50 is near the 30.00 it is a part of (M5a): no other row, no other grouping.
      const most = mlLine({ ...pots, amount: eur(-2850), raw: undefined })
      const rest = mlLine({ ...seeds, amount: eur(-150), raw: undefined })
      const x = expense(-3000, '2026-11-07 16:00:00')
      const l = lineOf(review({ lines: [most, rest], rows: [x], rules }).lines, most)
      expect(l.refs).toEqual([refOf(most), refOf(rest)])
      expect(l.why).toBe(WHY.oneCharge)
      // A 30.00 row of MoneyLover's over your 28.50 and 1.50 of a shop: near the 28.50, still whole.
      const taxi = mlLine({ position: 3, date: '2026-11-08', amount: eur(-3000), text: 'Taxi' })
      const a = expense(-2850, '2026-11-08 08:00:00', { merchant_id: 'mrcRewe00001' as ShortId })
      const b = expense(-150, '2026-11-08 19:00:00', { merchant_id: 'mrcRewe00001' as ShortId })
      const c = lineOf(review({ lines: [taxi], rows: [a, b] }).lines, taxi)
      expect(c.why).toBe('Covers 2 of your rows')
      expect(c.ml.offers.map((o) => o.chosen)).toEqual([true])
    })

    it("MLOVER-05.7 another line's proposal on a covered row contests no cover: shown whole, nothing preselected", () => {
      const taxi = mlLine({ position: 1, date: '2026-11-08', amount: eur(-3000), text: 'Taxi' })
      // A 12.00 row of MoneyLover's a day later: the covered 12.00 is its own row a day away (M3).
      const later = mlLine({ position: 2, date: '2026-11-09', amount: eur(-1200), text: 'Bus' })
      const a = expense(-1800, '2026-11-08 08:00:00', { merchant_id: 'mrcRewe00001' as ShortId })
      const b = expense(-1200, '2026-11-08 19:00:00', { merchant_id: 'mrcRewe00001' as ShortId })
      const r = review({ lines: [taxi, later], rows: [a, b] })
      const c = lineOf(r.lines, taxi)
      expect(c.why).toBe('Covers 2 of your rows')
      expect(c.ml.offers.map((o) => [o.set, o.chosen])).toEqual([
        [{ covers: [a.id, b.id].sort() }, false],
      ])
      const p = lineOf(r.lines, later)
      expect(p.reason).toBe('ml_unmatched')
      expect(p.preselected).toBeNull()
      expect(p.choices).toContainEqual({
        kind: 'add',
        transaction_id: b.id,
        use_bank_amount: false,
      })
    })

    it('MLOVER-04.7 MLOVER-05.7 a one-to-one match whose note names no total contests no split', () => {
      // "Seeds" names no number: no M6a, though Pots and it would add up to the 30.00 too.
      const early = mlLine({ ...seeds, date: '2026-11-06', position: 3, raw: undefined })
      const z = expense(-1200, '2026-11-07 09:00:00')
      const x = expense(-3000, '2026-11-07 16:00:00')
      const r = review({ lines: [pots, seeds, early], rows: [z, x], rules })
      const matched = lineOf(r.lines, seeds)
      expect(matched.refs).toEqual([refOf(seeds)])
      expect(matched.ticked).toBe(true)
      expect(matched.ml.outcome).toMatchObject({ kind: 'augment', transaction_id: z.id })
      const split = lineOf(r.lines, pots)
      expect(split.refs).toEqual([refOf(pots), refOf(early)])
      expect(split.why).toBe(WHY.oneCharge)
    })

    it('MLOVER-04.7 MLOVER-05.7 an M6a match beside its split reads "this row or this group"', () => {
      const m = mlLine({ position: 1, date: '2026-11-07', amount: eur(-1200), text: 'Seeds 30' })
      const n = mlLine({ position: 2, date: '2026-11-07', amount: eur(-1800), text: 'Pots' })
      const z = expense(-1200, '2026-11-07 09:00:00')
      const x = expense(-3000, '2026-11-07 16:00:00')
      const r = review({ lines: [m, n], rows: [z, x] })
      const group = { kind: 'split', others: 1, day: '2026-11-07' } as const
      expect(lineOf(r.lines, m).why).toBe(rowOrGroupWords(['2026-11-07'], group))
      expect(lineOf(r.lines, n).why).toBe(
        groupOrRowWords([{ note: 'Seeds 30', day: '2026-11-07' }], group),
      )
    })

    it("MLOVER-05.7 (M11) two groupings that share lines stay contested, both offered, beside a member's own row", () => {
      const x = expense(-3000, '2026-11-07 09:00:00')
      const y = expense(-3000, '2026-11-07 17:00:00')
      // Seeds' own row a day later (M3), beside the two splits that compete for both lines.
      const z = expense(-1200, '2026-11-08 10:00:00')
      const r = review({ lines: [pots, seeds], rows: [x, y, z], rules })
      for (const line of [pots, seeds]) {
        const l = lineOf(r.lines, line)
        expect(l.refs).toEqual([refOf(line)])
        expect(l.why).toBe(WHY.contested)
        expect(l.preselected).toBeNull()
        expect(l.ml.offers.map((o) => [o.set, o.refs])).toEqual([
          [{ join: x.id }, [refOf(pots), refOf(seeds)]],
          [{ join: y.id }, [refOf(pots), refOf(seeds)]],
        ])
      }
      expect(lineOf(r.lines, seeds).choices).toContainEqual({
        kind: 'add',
        transaction_id: z.id,
        use_bank_amount: false,
      })
    })
  })
})
