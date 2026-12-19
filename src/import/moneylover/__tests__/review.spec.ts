import { describe, expect, it } from 'vitest'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { ImportLine, ImportRule, Transaction } from '@/db/types'
import {
  CASH,
  FOOD,
  GROCERIES,
  HOLIDAY,
  HOUSEHOLD,
  JOINT,
  REVOLUT,
  expense,
  rule,
  tid,
} from '@/import/__tests__/reviewFixtures'
import { otherZone } from '@/test-utils/zones'
import type { ReviewSnapshot } from '../../reviewSetup'
import type {
  LineChoice,
  MoneyLoverChoice,
  ParsedLine,
  Review,
  StagedFile,
  StagedLine,
} from '../../types'
import { mlLineKey } from '../keys'
import {
  buildMoneyLoverReview,
  joinReviews,
  missingRef,
  moneyLoverRowRefusal,
  type MlReviewLine,
} from '../review'
import { ML_WORDS, WHY } from '../words'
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
          { ref: refOf(line), category: 'Meals', note: 'Lunch', amount: eur(-1250), date: '2026-11-10' },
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
    const l = lineOf(review({ lines: [line], rows: [row] }).lines, line)
    expect(l.group).toBe('adds')
    expect(l.ticked).toBe(true)
    expect(l.ml.outcome).toMatchObject({ kind: 'augment', patch: {} })
    // "Meals" has no category of Pavel's yet: it is offered too (taken, it waits for its question).
    expect(l.ml.offers.map((o) => [o.label, o.set, o.chosen])).toEqual([
      [ML_WORDS.useMoneyLovers, { note: 'moneylover' }, false],
      [ML_WORDS.keepBoth, { note: 'both' }, false],
      [ML_WORDS.useCategory, { category: true }, false],
    ])
    // Taken, "Keep both" writes his, then MoneyLover's.
    const both = lineOf(
      review({ lines: [line], rows: [row], choices: { 1: mlChoice({ note: 'both' }) } }).lines,
      line,
    )
    expect(both.ml.outcome).toMatchObject({ patch: { description__user: 'Bread and milk; Lunch' } })
    expect(both.ml.offers.find((o) => o.label === ML_WORDS.keepBoth)?.chosen).toBe(true)
    expect(both.ml.by).toBe('pavel')
  })

  it("MLOVER-06.6 (M1, another category) offers \"Use MoneyLover's category\" and keeps the row's", () => {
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
      patch: { categories: [{ category_id: FOOD, amount__from: eur(1250), amount__to: eur(1250) }] },
    })
  })

  it('MLOVER-06.7 (M1, the same category and note) still shows both apps side by side', () => {
    const line = mlLine({ position: 1 })
    const row = expense(-1250, '2026-11-10 13:05:00', { description__user: 'Lunch' })
    const l = lineOf(
      review({ lines: [line], rows: [row], rules: [categoryRule('1', 'Meals', GROCERIES)] })
        .lines,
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
      expect(l.preselected, why).toEqual({ kind: 'add', transaction_id: row.id, use_bank_amount: false })
      expect(l.candidates.map((c) => c.transaction.id), why).toEqual([row.id])
      expect(l.ml.compare.map((c) => c.transaction_id), why).toEqual([row.id])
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
    const l = lineOf(review({ lines: [line], rows: [row], choices: { 1: pickOf(row.id) } }).lines, line)
    expect(l.group).toBe('adds')
    expect(l.ticked).toBe(true)
    expect(l.ml.by).toBe('pavel')
    expect(l.ml.outcome).toMatchObject({ kind: 'augment', transaction_id: row.id, leg: REVOLUT })
    const o = l.ml.outcome as Extract<NonNullable<typeof l.ml.outcome>, { kind: 'augment' }>
    expect(Object.keys(o.patch).every((k) => PATCH_KEYS.has(k))).toBe(true)
    expect(o.patch).toEqual({ description__user: 'Lunch' })
  })

  describe('groups found by their sums', () => {
    const household = mlLine({ position: 1, date: '2026-11-07', amount: eur(-1800), text: 'Pots', ml: { category: 'Household' } })
    const garden = mlLine({ position: 2, date: '2026-11-07', amount: eur(-1200), text: 'Seeds', ml: { category: 'Garden' } })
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
      expect(l.choices).toContainEqual({ kind: 'add', transaction_id: row.id, use_bank_amount: false })
      expect(l.ml.compare).toHaveLength(1)
      expect(l.ml.compare[0]!.moneylover.map((m) => [m.ref, m.category, m.note])).toEqual([
        [refOf(household), 'Household', 'Pots'],
        [refOf(garden), 'Garden', 'Seeds'],
      ])
      expect(l.ml.outcome).toBeNull()
    })

    it('MLOVER-05.1 (M7 confirmed, every category mapped) augments the row with the group\'s parts', () => {
      const row = expense(-3000, '2026-11-07 16:00:00')
      const choices = { 1: addOf(row.id), 2: addOf(row.id) }
      const l = lineOf(review({ lines: [household, garden], rows: [row], rules: mapped, choices }).lines, household)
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

    it("MLOVER-05.3 (S5) waits on a row he split himself: Keep mine by default, Use MoneyLover's split offered", () => {
      const row = expense(-3000, '2026-11-07 16:00:00', {
        categories: [
          { category_id: GROCERIES, amount__from: eur(2000), amount__to: eur(2000) },
          { category_id: HOUSEHOLD, amount__from: eur(1000), amount__to: eur(1000) },
        ],
      })
      const choices = { 1: addOf(row.id), 2: addOf(row.id) }
      const l = lineOf(review({ lines: [household, garden], rows: [row], rules: mapped, choices }).lines, household)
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
          choices: { 1: { ...addOf(row.id), ml: { split: 'mine' } }, 2: { ...addOf(row.id), ml: { split: 'mine' } } },
        }).lines,
        household,
      )
      expect(kept.group).toBe('adds')
      expect(kept.ml.outcome).toMatchObject({ kind: 'augment', patch: { description__user: 'Pots; Seeds' } })
      expect((kept.ml.outcome as { patch: object }).patch).not.toHaveProperty('categories')
    })

    const taxi = mlLine({ position: 3, date: '2026-11-08', amount: eur(-3000), text: 'Taxi', ml: { category: 'Transport' } })

    it('MLOVER-05.4 (M10 preselected) waits with the cover pre-picked, both apps compared per covered row', () => {
      const a = expense(-1800, '2026-11-08 08:00:00', { merchant_id: 'mrcRewe00001' as ShortId })
      const b = expense(-1200, '2026-11-08 19:00:00', { merchant_id: 'mrcRewe00001' as ShortId })
      const l = lineOf(review({ lines: [taxi], rows: [a, b] }).lines, taxi)
      expect(l.group).toBe('waits')
      expect(l.ticked).toBe(false)
      expect(l.ml.offers).toEqual([
        { label: 'Covers 2 of your rows', set: { covers: [a.id, b.id].sort() }, refs: [refOf(taxi)], chosen: true },
      ])
      expect(l.ml.by).toBe('app')
      expect(l.ml.compare.map((c) => c.transaction_id).sort()).toEqual([a.id, b.id].sort())
      expect(l.ml.outcome).toBeNull()
    })

    it('MLOVER-05.4 (M10 confirmed) writes the cover: its note on each covered row', () => {
      const a = expense(-1800, '2026-11-08 08:00:00')
      const b = expense(-1200, '2026-11-08 19:00:00')
      const l = lineOf(
        review({ lines: [taxi], rows: [a, b], choices: { 3: mlChoice({ covers: [a.id, b.id] }) } }).lines,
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
})
