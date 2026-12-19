import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { asUuid, timedNameBasedId } from '@/db/uuid'
import type { ImportLine, Transaction } from '@/db/types'
import type { ImportLineWrite } from '@/db/repositories/ImportLinesRepository'
import type {
  NewTagInput,
  TransactionCreateInput,
  TransactionUpdateInput,
} from '@/db/repositories/TransactionsRepository'
import { autoSummary } from '../autoSummary'
import {
  MAX_BATCH,
  batchSizes,
  batchesOf,
  leavingRefs,
  planCommit,
  RowTakenTwiceError,
  type CommitUnit,
} from '../commitPlan'
import { importLineId, importTransactionId, rawOf } from '../keys'
import { allAsIsRefs, buildReview, tickedRefs, type ReviewSnapshot } from '../review'
import { patched, rowChange } from '../reviewPatch'
import { setupOf } from '../reviewSetup'
import type { Decision, LineChoice, ParsedLine, Review, ReviewLine } from '../types'
import {
  amd,
  ANSWERED,
  CASH,
  CSV_FILE,
  CSV_FILE_2,
  csv,
  csvFile,
  eur,
  expense,
  FEES,
  FOOD,
  GROCERIES,
  HOLIDAY,
  HOUSEHOLD,
  IDBANK,
  JOINT,
  JOINT_FILE,
  linked,
  NO_FEE_CATEGORY,
  OWN_MOVES,
  pdf,
  PDF_FILE,
  pdfFile,
  RAINY,
  recorded,
  refOf,
  REVOLUT,
  REWE,
  rule,
  snapshot,
  staged,
  tag,
  TAGS,
  textRule,
  wall,
} from './reviewFixtures'

// Every value is made up, in the layouts of the formats (never copied from a real statement).

const STAMP = '2026-11-20T10:00:00.000Z'
const NO_DETAILS = {
  address: null,
  position: null,
  merchant_id: null,
  radius_metres: null,
  auto_match: null,
  is_online: null,
  default_category_id: null,
  start_date: null,
  end_date: null,
  currency: null,
}
const usd = (cents: number) => moneyAmount(cents, 2, 'USD')
const decide = (decision: Decision, more: LineChoice = {}): LineChoice => ({ decision, ...more })

/** The review of a snapshot and the units Import selected makes of it. */
function commit(
  over: Partial<ReviewSnapshot>,
  mode: 'import' | 'ignore' = 'import',
  refs?: string[],
) {
  const s = snapshot(over)
  const review = buildReview(s)
  const units = planCommit(review, refs ?? tickedRefs(review), mode, s, STAMP)
  return { s, review, units }
}
const keyOf = (s: ReviewSnapshot, ref: string) => setupOf(s).keys.keyed.get(ref)!
function lineOf(review: Review, ref: string): ReviewLine {
  const found = review.lines.find((l) => l.ref === ref || l.refs.includes(ref))
  if (!found) throw new Error(`No review line for ${ref}`)
  return found
}
const only = (units: CommitUnit[]) => {
  expect(units).toHaveLength(1)
  return units[0]!
}
const parts = (...p: [string, number][]) =>
  p.map(([id, cents]) => ({
    category_id: asShortId(id),
    amount__from: eur(cents),
    amount__to: eur(cents),
  }))
const moment = (at: string) => {
  const m = wall(at)
  return { local: m.local, zone: m.zone }
}
/** A recorded line as the table of lines holds it after the commit. */
const asRow = (w: ImportLineWrite): ImportLine => ({
  ...w,
  decision: w.decision.length === 0 ? null : { records: w.decision },
  created_at_utc: new Date(STAMP),
  updated_at_utc: new Date(STAMP),
  deleted_at_utc: null,
})
/** A unit of `size` lines, for the batches. */
const unitOf = (name: string, size: number): CommitUnit => ({
  refs: Array.from({ length: size }, (_, i) => `${name}:${i}`),
  writes: [],
  records: [],
  newTags: [],
  outcome: 'created',
})

describe('batches', () => {
  it('splits 302 lines into two batches of 151', () => {
    expect(MAX_BATCH).toBe(300)
    expect(batchSizes(302)).toEqual([151, 151])
    expect(batchSizes(300)).toEqual([300])
    expect(batchSizes(601)).toEqual([201, 201, 199])
    expect(batchSizes(1)).toEqual([1])
    expect(batchSizes(0)).toEqual([])
  })

  it('batches never split a unit, and none passes 300', () => {
    // 599 singles, a pair at lines 300–301.
    const units = [
      ...Array.from({ length: 299 }, (_, i) => unitOf(`a${i}`, 1)),
      unitOf('pair', 2),
      ...Array.from({ length: 300 }, (_, i) => unitOf(`b${i}`, 1)),
    ]
    const batches = batchesOf(units)
    expect(batches.flat()).toEqual(units)
    for (const b of batches)
      expect(b.reduce((n, u) => n + u.refs.length, 0)).toBeLessThanOrEqual(300)
    expect(batches.map((b) => b.reduce((n, u) => n + u.refs.length, 0))).toEqual([201, 201, 199])

    // Filled up to the even size, a pair crossing it would pass the limit: one more batch.
    const small = [unitOf('a', 1), unitOf('b', 1), unitOf('c', 2), unitOf('d', 1), unitOf('e', 1)]
    expect(batchesOf(small, 3).map((b) => b.map((u) => u.refs.length))).toEqual([
      [1, 1],
      [2],
      [1, 1],
    ])
    // A unit bigger than the limit gets a batch of its own.
    expect(
      batchesOf([unitOf('a', 1), unitOf('big', 3), unitOf('c', 1)], 1).map((b) => b.length),
    ).toEqual([1, 1, 1])
    expect(batchesOf([])).toEqual([])
  })
})

describe('planCommit: what each line writes', () => {
  it('a new line creates a transaction with an id from its line', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop')
    const ref = refOf(CSV_FILE, line)
    const { s, units } = commit({
      lines: [staged(CSV_FILE, line)],
      rules: [textRule('1', 'Corner Shop', GROCERIES)],
    })
    const k = keyOf(s, ref)
    const id = importTransactionId([k])
    expect(id).toBe(timedNameBasedId(k.line_at, 'import_transaction', k.id))
    const unit = only(units)
    expect(unit).toMatchObject({ outcome: 'created', refs: [ref], newTags: [] })
    expect(unit.writes).toEqual([
      {
        op: 'create',
        id,
        input: expect.objectContaining({
          account_id__from: REVOLUT,
          amount__from: eur(1478),
          categories: parts([GROCERIES, 1478]),
          transaction_at: wall('2026-11-07 18:30:20'),
          transaction_at_source: 'bank',
        }),
      },
    ])
    expect(unit.records).toEqual([
      {
        id: k.id,
        source: 'revolut-csv',
        account_id: REVOLUT,
        line_key: k.line_key,
        occurrence: 1,
        line_at_utc: k.line_at,
        state: 'imported',
        replaced_by: null,
        transaction_id: id,
        text_match: k.text_match,
        kind: 'card_payment',
        raw: rawOf(line),
        written: {
          amount__from: eur(1478),
          amount__to: eur(1478),
          transaction_at: moment('2026-11-07 18:30:20'),
          description__auto: autoSummary(line),
        },
        decision: [
          expect.objectContaining({
            at: STAMP,
            chosen: { outcome: 'create', transaction_id: id, by: 'app' },
          }),
        ],
        exception: false,
      },
    ])
  })

  it('a pending line is recorded pending', () => {
    const line = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { state: 'pending' })
    const { units } = commit({
      lines: [staged(CSV_FILE, line)],
      rules: [textRule('1', 'Uber', HOUSEHOLD)],
    })
    expect(only(units).records.map((r) => r.state)).toEqual(['pending'])
  })

  it('a pair creates one transaction from the smaller line id', () => {
    const at = '2026-11-07 13:00:00'
    const out = csv(0, at, -10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      completed: at,
    })
    const into = csv(1, at, 10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Rainy day',
      completed: at,
    })
    const { s, units } = commit({
      lines: [staged(CSV_FILE, out), staged(CSV_FILE, into)],
      answers: ANSWERED,
    })
    const [a, b] = [keyOf(s, refOf(CSV_FILE, out)), keyOf(s, refOf(CSV_FILE, into))]
    const smaller = a.id < b.id ? a : b
    const id = timedNameBasedId(smaller.line_at, 'import_transaction', smaller.id)
    const unit = only(units)
    expect(unit.outcome).toBe('pair')
    expect(unit.writes).toEqual([
      {
        op: 'create',
        id,
        input: expect.objectContaining({ account_id__from: REVOLUT, account_id__to: RAINY }),
      },
    ])
    expect(unit.records.map((r) => [r.id, r.account_id, r.state, r.transaction_id])).toEqual([
      [a.id, REVOLUT, 'imported', id],
      [b.id, RAINY, 'imported', id],
    ])
  })

  it('an add fills only what the row lacks', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop')
    const rules = [
      rule(
        '1',
        { type: 'text', text: 'Corner Shop', prefix: false, kind: null, sign: null },
        { merchant_id: REWE, category_id: HOUSEHOLD },
      ),
    ]
    const bare = expense(-1478, '2026-11-07 18:30:20')
    const { units } = commit({ lines: [staged(CSV_FILE, line)], transactions: [bare], rules })
    const unit = only(units)
    expect(unit.outcome).toBe('added')
    expect(unit.writes).toEqual([
      {
        op: 'update',
        id: bare.id,
        patch: { merchant_id: REWE, description__auto: autoSummary(line) },
      },
    ])
    expect(unit.records[0]).toMatchObject({
      state: 'joined',
      transaction_id: bare.id,
      written: { merchant_id: REWE, description__auto: autoSummary(line) },
    })

    // A row with its own merchant and summary keeps them; nothing else of it is touched.
    const full = expense(-1478, '2026-11-07 18:30:20', {
      merchant_id: asShortId('mrcZara00001'),
      description__auto: { text: 'mine' },
    })
    const kept = only(
      commit({ lines: [staged(CSV_FILE, line)], transactions: [full], rules }).units,
    )
    expect(kept.writes).toEqual([{ op: 'update', id: full.id, patch: {} }])
    expect(kept.records[0]!.written).toEqual({})
  })

  it('an add gives a one-currency row the paid foreign amount', () => {
    const line = pdf(
      0,
      '2026-11-09',
      -1478,
      'Corner Shop',
      { balance: eur(40000) },
      { card: null, purchase: usd(-1700) },
    )
    const row = expense(-1478, '2026-11-09 17:20:00', {
      categories: parts([GROCERIES, 1000], [HOUSEHOLD, 478]),
    })
    const { review, units } = commit({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, line)],
      transactions: [row],
    })
    expect(lineOf(review, refOf(PDF_FILE, line)).group).toBe('adds')
    const write = only(units).writes[0]!
    expect(write).toMatchObject({
      op: 'update',
      id: row.id,
      patch: {
        amount__from: eur(1478),
        amount__to: usd(1700),
        categories: [
          { category_id: GROCERIES, amount__from: eur(1000), amount__to: usd(1150) },
          { category_id: HOUSEHOLD, amount__from: eur(478), amount__to: usd(550) },
        ],
      },
    })
  })

  it("using the bank's amount changes every part in proportion", () => {
    const line = csv(0, '2026-11-07 18:30:20', -1862, 'Corner Shop')
    const use = (row: Transaction) =>
      only(
        commit({
          lines: [
            staged(
              CSV_FILE,
              line,
              decide({ kind: 'add', transaction_id: row.id, use_bank_amount: true }),
            ),
          ],
          transactions: [row],
        }).units,
      ).writes[0]
    const two = expense(-1830, '2026-11-07 18:30:20', {
      categories: parts([GROCERIES, 1500], [HOUSEHOLD, 330]),
    })
    expect(use(two)).toMatchObject({
      patch: {
        amount__from: eur(1862),
        amount__to: eur(1862),
        categories: parts([GROCERIES, 1526], [HOUSEHOLD, 336]),
      },
    })
    // The cent of rounding goes to the largest part.
    const line2 = csv(0, '2026-11-07 18:30:20', -3020, 'Corner Shop')
    const three = expense(-3000, '2026-11-07 18:30:20', {
      categories: parts([GROCERIES, 2000], [HOUSEHOLD, 500], [FOOD, 500]),
    })
    const units = commit({
      lines: [
        staged(
          CSV_FILE,
          line2,
          decide({ kind: 'add', transaction_id: three.id, use_bank_amount: true }),
        ),
      ],
      transactions: [three],
    }).units
    expect(only(units).writes[0]).toMatchObject({
      patch: {
        amount__from: eur(3020),
        categories: parts([GROCERIES, 2014], [HOUSEHOLD, 503], [FOOD, 503]),
      },
    })
  })

  it('TZ-12.7 a time typed as now takes the bank’s moment', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop')
    const row = expense(-1478, '2026-11-07 18:42:00', { transaction_at_source: 'now' })
    const { review, units } = commit({
      lines: [staged(CSV_FILE, line, { ticked: true })],
      transactions: [row],
    })
    expect(lineOf(review, refOf(CSV_FILE, line))).toMatchObject({
      group: 'waits',
      reason: 'now_time',
    })
    expect(only(units).writes[0]).toMatchObject({
      patch: { transaction_at: wall('2026-11-07 18:30:20'), transaction_at_source: 'bank' },
    })
    expect(only(units).records[0]!.written).toMatchObject({
      transaction_at: moment('2026-11-07 18:30:20'),
    })
  })

  it('TZ-12.7 a typed time to the minute gains the seconds', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop')
    const row = expense(-1478, '2026-11-07 18:30:00')
    const write = only(commit({ lines: [staged(CSV_FILE, line)], transactions: [row] }).units)
      .writes[0]!
    expect(write).toMatchObject({
      op: 'update',
      patch: { transaction_at: wall('2026-11-07 18:30:20') },
    })
    expect(write.op === 'update' && 'transaction_at_source' in write.patch).toBe(false)
  })

  it('a lone first leg becomes a transfer', () => {
    const at = '2026-11-07 15:00:00'
    const first = csv(0, at, -5000, 'To Pavel Joint', { kind: 'transfer', type: 'Transfer' })
    const [leg] = recorded([{ line: first, account: REVOLUT }])
    const expenseRow = expense(-5000, at, {
      id: leg!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const arrives = csv(0, at, 5000, 'From Pavel', { kind: 'transfer', type: 'Transfer' })
    const { units } = commit({
      files: [
        csvFile({ id: JOINT_FILE, answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } } }),
      ],
      lines: [staged(JOINT_FILE, arrives, { ticked: true })],
      loneLegs: [{ transaction: expenseRow, line: leg! }],
    })
    const unit = only(units)
    expect(unit.outcome).toBe('pair')
    expect(unit.writes).toEqual([
      {
        op: 'update',
        id: expenseRow.id,
        patch: {
          account_id__to: JOINT,
          amount__to: eur(5000),
          categories: parts([GROCERIES, 5000]),
        },
      },
    ])
    expect(unit.records[0]).toMatchObject({
      account_id: JOINT,
      state: 'joined',
      transaction_id: expenseRow.id,
    })
  })
})

describe('planCommit: pending lines', () => {
  /** A pending line recorded earlier, its transaction as the import created it, `written` as it wrote it. */
  function pendingAt(
    started: string,
    cents: number,
    text: string,
    over: Partial<ImportLine> = {},
    t: Partial<Transaction> = {},
  ) {
    const pending = csv(0, started, cents, text, { state: 'pending' })
    const amount = eur(Math.abs(cents))
    const [row] = recorded([
      {
        line: pending,
        account: REVOLUT,
        over: {
          written: { amount__from: amount, amount__to: amount, transaction_at: moment(started) },
          ...over,
        },
      },
    ])
    const tx = expense(cents, started, {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      ...t,
    })
    return { row: row!, t: tx }
  }

  it('completing a pending row replaces it in the same unit and rescales item parts', () => {
    // A receipt-like edit split the pending row into items.
    const { row, t } = pendingAt(
      '2026-11-07 18:30:20',
      -1478,
      'Corner Shop',
      {},
      { categories: parts([GROCERIES, 1000], [HOUSEHOLD, 478]) },
    )
    const done = csv(0, '2026-11-07 18:30:20', -1512, 'Corner Shop')
    const ref = refOf(CSV_FILE, done)
    const { s, units } = commit({
      lines: [staged(CSV_FILE, done)],
      recorded: [row],
      linked: linked(t),
    })
    const k = keyOf(s, ref)
    const unit = only(units)
    expect(unit.outcome).toBe('completed')
    expect(unit.writes).toEqual([
      {
        op: 'update',
        id: t.id,
        patch: expect.objectContaining({
          amount__from: eur(1512),
          amount__to: eur(1512),
          categories: parts([GROCERIES, 1023], [HOUSEHOLD, 489]),
        }),
      },
    ])
    expect(unit.records.map((r) => [r.id, r.state, r.transaction_id, r.replaced_by])).toEqual([
      [k.id, 'imported', t.id, null],
      [row.id, 'replaced', t.id, k.id],
    ])
    // The pending row keeps what it was; only its state and replaced_by change, with no new decision.
    expect(unit.records[1]).toMatchObject({ raw: row.raw, written: row.written, decision: [] })
  })

  it('a categories edit does not block a pending update of the amount', () => {
    // `written` holds the amount and the fee part only; Pavel split the purchase into two parts.
    const pendingLine = csv(0, '2026-11-07 18:30:20', -1478, 'Bakery', {
      state: 'pending',
      fee: eur(15),
    })
    const fee = { category_id: FEES, amount__from: eur(15), amount__to: eur(15) }
    const [row] = recorded([
      {
        line: pendingLine,
        account: REVOLUT,
        over: { written: { amount__from: eur(1493), amount__to: eur(1493), fee_part: fee } },
      },
    ])
    const t = expense(-1493, '2026-11-07 18:30:20', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      categories: [...parts([GROCERIES, 1000], [HOUSEHOLD, 478]), fee],
    })
    const done = csv(0, '2026-11-07 18:30:20', -1500, 'Bakery', { fee: eur(15) })
    const { review, units } = commit({
      lines: [staged(CSV_FILE, done)],
      recorded: [row!],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(CSV_FILE, done)).group).toBe('completes')
    const unit = only(units)
    expect(unit.writes[0]).toMatchObject({
      patch: {
        amount__from: eur(1515),
        categories: [...parts([GROCERIES, 1015], [HOUSEHOLD, 485]), fee],
      },
    })
    expect(unit.records[0]!.written).toMatchObject({ amount__from: eur(1515), fee_part: fee })
  })

  it('a completion replaces every pending row of its hold', () => {
    // A CSV and a PDF pending row of one hold on one transaction, and another hold Pavel combined into it.
    const started = '2026-11-07 18:30:20'
    const csvPending = csv(0, started, -790, 'Uber', { state: 'pending' })
    const pdfPending = pdf(0, '2026-11-07', -790, 'Uber', { state: 'pending', balance: null })
    const otherHold = csv(1, '2026-11-07 19:10:00', -300, 'Uber', { state: 'pending' })
    const t = expense(-1090, started, { transaction_at_source: 'bank' })
    const rows = recorded([
      { line: csvPending, account: REVOLUT, over: { transaction_id: t.id } },
      { line: pdfPending, account: REVOLUT, over: { transaction_id: t.id } },
      { line: otherHold, account: REVOLUT, over: { transaction_id: t.id } },
    ])
    const done = csv(0, started, -790, 'Uber')
    const { s, units } = commit({
      lines: [staged(CSV_FILE, done)],
      recorded: rows,
      linked: linked(t),
    })
    const k = keyOf(s, refOf(CSV_FILE, done))
    const unit = only(units)
    expect(unit.outcome).toBe('completed')
    expect(unit.records.map((r) => [r.id, r.state, r.replaced_by])).toEqual([
      [k.id, 'imported', null],
      [rows[0]!.id, 'replaced', k.id],
      [rows[1]!.id, 'replaced', k.id],
    ])
  })

  it('deleting a reverted pending row records the reverted line as ignored', () => {
    const { row, t } = pendingAt('2026-11-07 18:30:20', -790, 'Uber')
    const undo = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { state: 'reverted' })
    const ref = refOf(CSV_FILE, undo)
    const { s, units } = commit({
      lines: [staged(CSV_FILE, undo, decide({ kind: 'delete_pending' }))],
      recorded: [row],
      linked: linked(t),
    })
    const k = keyOf(s, ref)
    const unit = only(units)
    expect(unit).toMatchObject({ outcome: 'deleted', writes: [{ op: 'delete', id: t.id }] })
    expect(unit.records.map((r) => [r.id, r.state, r.transaction_id, r.replaced_by])).toEqual([
      [k.id, 'skipped', null, null],
      [row.id, 'replaced', t.id, k.id],
    ])
    expect(unit.records[0]!.decision[0]!.chosen).toEqual({
      outcome: 'delete',
      transaction_id: t.id,
      by: 'pavel',
    })
  })

  it('an accepted revert marks its pending row so no later line completes it', () => {
    // A PDF's reverted line knows only its day: alone it would leave the hold to a completed line
    // at the pending row's own second.
    const { row, t } = pendingAt('2026-11-07 18:30:20', -790, 'Uber')
    const undo = pdf(0, '2026-11-07', -790, 'Uber', { state: 'reverted', balance: null })
    const first = commit({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, undo, { ticked: true })],
      recorded: [row],
      linked: linked(t),
    })
    expect(lineOf(first.review, refOf(PDF_FILE, undo))).toMatchObject({
      reason: 'pending_reverted',
    })
    const records = only(first.units).records.map(asRow)
    expect(records.find((r) => r.id === row.id)?.state).toBe('replaced')

    const done = csv(0, '2026-11-07 18:30:20', -790, 'Uber')
    const later = buildReview(
      snapshot({
        lines: [staged(CSV_FILE, done)],
        recorded: records,
        rules: [textRule('1', 'Uber', HOUSEHOLD)],
      }),
    )
    const line = lineOf(later, refOf(CSV_FILE, done))
    expect(line.proposal?.action).toBe('create')
    expect(line.group).toBe('new')
  })
})

describe('planCommit: ignoring', () => {
  it('ignore records the line without a transaction', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop')
    const ref = refOf(CSV_FILE, line)
    const { s, units } = commit({ lines: [staged(CSV_FILE, line)] }, 'ignore', [ref])
    const unit = only(units)
    expect(unit).toMatchObject({ outcome: 'ignored', refs: [ref], writes: [], newTags: [] })
    expect(unit.records).toEqual([
      expect.objectContaining({
        id: keyOf(s, ref).id,
        state: 'skipped',
        transaction_id: null,
        written: null,
        raw: rawOf(line),
      }),
    ])
    expect(unit.records[0]!.decision[0]!.chosen).toEqual({
      outcome: 'ignore',
      transaction_id: null,
      by: 'pavel',
    })
  })

  it('ignoring a line naming no pocket records it under the file’s first pocket account', () => {
    // The file's Deposit lines name their pockets, but one.
    const named = csv(0, '2026-11-07 08:00:00', 5000, 'To EUR Holiday', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Holiday',
    })
    const none = csv(1, '2026-11-07 09:30:00', -1200, 'RevPayment supporting withdrawal', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: null,
    })
    const file = csvFile({
      answers: {
        'revolut-csv|Current|EUR|': { account_id: REVOLUT },
        'revolut-csv|Deposit|EUR|Rainy day': { account_id: RAINY },
        'revolut-csv|Deposit|EUR|Holiday': { account_id: HOLIDAY },
      },
    })
    const ref = refOf(CSV_FILE, none)
    // Two pocket accounts answered: the one with the smaller id.
    expect(HOLIDAY < RAINY).toBe(true)
    const waiting = commit(
      { files: [file], lines: [staged(CSV_FILE, named), staged(CSV_FILE, none)] },
      'ignore',
      [ref],
    )
    expect(lineOf(waiting.review, ref)).toMatchObject({ reason: 'no_pocket', key: null })
    const selected = only(waiting.units)
    const decided = only(
      commit({
        files: [file],
        lines: [staged(CSV_FILE, named), staged(CSV_FILE, none, decide({ kind: 'ignore' }))],
      }).units.filter((u) => u.refs.includes(ref)),
    )
    for (const unit of [selected, decided]) {
      const [record] = unit.records
      expect(record).toMatchObject({ account_id: HOLIDAY, state: 'skipped', transaction_id: null })
      expect(record!.id).toBe(importLineId('revolut-csv', HOLIDAY, record!.line_key, 1))
    }
  })

  it('a line already recorded is never recorded again as ignored', () => {
    const seenLine = csv(0, '2026-11-07 10:00:00', -1000, 'Bakery')
    const [row] = recorded([{ line: seenLine, account: REVOLUT }])
    const t = expense(-1000, '2026-11-07 10:00:00', { id: row!.transaction_id! })
    const ref = refOf(CSV_FILE, seenLine)
    const unit = only(
      commit(
        { lines: [staged(CSV_FILE, seenLine)], recorded: [row!], linked: linked(t) },
        'ignore',
        [ref],
      ).units,
    )
    expect(unit).toMatchObject({ refs: [ref], records: [], writes: [] })
  })
})

describe("planCommit: Pavel's picks and groups", () => {
  it('a pick corrects the row and logs Pavel’s choice', () => {
    const line = csv(0, '2026-11-07 18:31:04', -1862, 'Yerevan City')
    const ref = refOf(CSV_FILE, line)
    const row = expense(-1830, '2026-11-07 15:30:00')
    const base = { transactions: [row], pickable: new Map([[ref, [row]]]) }
    const { units } = commit({
      ...base,
      lines: [staged(CSV_FILE, line, decide({ kind: 'pick', transaction_id: row.id }))],
    })
    const unit = only(units)
    expect(unit.outcome).toBe('added')
    expect(unit.writes[0]).toMatchObject({
      op: 'update',
      id: row.id,
      patch: {
        amount__from: eur(1862),
        amount__to: eur(1862),
        transaction_at: wall('2026-11-07 18:31:04'),
        transaction_at_source: 'bank',
      },
    })
    const decision = unit.records[0]!.decision[0]!
    expect(decision.chosen).toEqual({ outcome: 'add', transaction_id: row.id, by: 'pavel' })
    // What the app proposed is what it proposes without the pick: never the row Pavel picked.
    const app = lineOf(buildReview(snapshot({ ...base, lines: [staged(CSV_FILE, line)] })), ref)
    expect(decision.proposed.outcome).toBe(app.group === 'waits' ? 'wait' : app.proposal!.action)
    expect(decision.proposed.outcome).not.toBe('add')
    expect(decision.proposed.candidates.map((c) => c.transaction_id)).not.toContain(row.id)
  })

  /** Three taxi rides of one account, combined into one by Pavel. */
  function taxis(choice: (head: string, i: number) => LineChoice) {
    const file = csvFile({ answers: { 'revolut-csv|Current|AMD|': { account_id: IDBANK } } })
    const rides = [200000, 150000, 200000].map((luma, i) =>
      csv(i, `2026-11-07 2${i}:00:00`, -luma, 'Yandex Go', {
        currency: 'AMD',
        amount: amd(-luma),
        fee: amd(0),
        balance: amd(1000000 - i),
      }),
    )
    const head = refOf(CSV_FILE, rides[0]!)
    return { file, rides, head, lines: rides.map((l, i) => staged(CSV_FILE, l, choice(head, i))) }
  }

  it('a combined group creates one transaction of their sum', () => {
    const { file, rides, lines } = taxis((head) => ({ combine: head }))
    const { s, units } = commit({
      files: [file],
      lines,
      rules: [textRule('1', 'Yandex Go', HOUSEHOLD)],
    })
    const keys = rides.map((l) => keyOf(s, refOf(CSV_FILE, l)))
    const id = importTransactionId(keys)
    const unit = only(units)
    expect(unit.outcome).toBe('created')
    expect(unit.writes).toEqual([
      {
        op: 'create',
        id,
        input: expect.objectContaining({ account_id__from: IDBANK, amount__from: amd(550000) }),
      },
    ])
    expect(unit.records.map((r) => [r.id, r.state, r.transaction_id])).toEqual(
      keys.map((k) => [k.id, 'imported', id]),
    )
    expect(unit.records.every((r) => r.decision[0]!.chosen.by === 'pavel')).toBe(true)
  })

  it('a line its group left alone goes in as the app’s: a stale edit or combine is no choice of Pavel’s (R5)', () => {
    const rules = [textRule('1', 'Yandex Go', HOUSEHOLD)]
    const { file, rides, head } = taxis((h) => ({ combine: h }))
    const all = rides.map((l) => refOf(CSV_FILE, l))
    const plan = lineOf(
      commit({ files: [file], lines: taxis((h) => ({ combine: h })).lines, rules }).review,
      head,
    ).proposal
    const input = plan && 'input' in plan ? plan.input : null
    const edit = { input: { ...input!, description__user: 'one ride' }, newTags: [] }
    const byOf = (choice: LineChoice, lines = 1) => {
      const staged1 = rides
        .slice(0, lines)
        .map((l, i) => staged(CSV_FILE, l, i === 0 ? choice : { combine: head }))
      const { review, units } = commit({ files: [file], lines: staged1, rules })
      expect(lineOf(review, head)).toMatchObject({ refs: all.slice(0, lines) })
      return only(units).records.map((r) => r.decision[0]!.chosen.by)
    }
    // Alone, with the edit kept for the three: not used, so the app's line.
    expect(byOf({ edit, edit_refs: all })).toEqual(['app'])
    // Alone, with its group's combine: no group, so the app's line; with both, the same.
    expect(byOf({ combine: head })).toEqual(['app'])
    expect(byOf({ combine: head, edit, edit_refs: all })).toEqual(['app'])
    // The group whole, with the edit kept for it: Pavel's.
    expect(byOf({ combine: head, edit, edit_refs: all }, 3)).toEqual(['pavel', 'pavel', 'pavel'])
    // Two of the three left: still his group, though the edit is not used.
    expect(byOf({ combine: head, edit, edit_refs: all }, 2)).toEqual(['pavel', 'pavel'])
  })

  it('a combined group picked adds all lines to one row', () => {
    const row = expense(-500000, '2026-11-07 21:30:00', {
      account_id__from: IDBANK,
      amount__from: amd(500000),
      amount__to: amd(500000),
      categories: [{ category_id: HOUSEHOLD, amount__from: amd(500000), amount__to: amd(500000) }],
    })
    const { file, rides, head, lines } = taxis((h, i) =>
      i === 0 ? { combine: h, decision: { kind: 'pick', transaction_id: row.id } } : { combine: h },
    )
    const { units } = commit({
      files: [file],
      lines,
      transactions: [row],
      pickable: new Map([[head, [row]]]),
    })
    const unit = only(units)
    expect(unit.outcome).toBe('added')
    expect(unit.writes).toEqual([
      { op: 'update', id: row.id, patch: expect.objectContaining({ amount__from: amd(550000) }) },
    ])
    expect(unit.records.map((r) => [r.state, r.transaction_id])).toEqual(
      rides.map(() => ['joined', row.id]),
    )
  })
})

describe('planCommit: fees', () => {
  it('a row holding the fee gets its fee part split out', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const row = expense(-1493, '2026-11-07 18:30:00')
    const unit = only(commit({ lines: [staged(CSV_FILE, line)], transactions: [row] }).units)
    expect(unit.writes[0]).toMatchObject({
      op: 'update',
      id: row.id,
      patch: {
        amount__from: eur(1493),
        amount__to: eur(1493),
        categories: parts([GROCERIES, 1478], [FEES, 15]),
      },
    })
    expect(unit.records[0]!.written).toMatchObject({
      fee_part: { category_id: FEES, amount__from: eur(15), amount__to: eur(15) },
    })
  })

  it('a row holding the price without the fee gets the fee added', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const row = expense(-1478, '2026-11-07 18:30:00')
    const unit = only(commit({ lines: [staged(CSV_FILE, line)], transactions: [row] }).units)
    expect(unit.writes[0]).toMatchObject({
      patch: {
        amount__from: eur(1493),
        amount__to: eur(1493),
        categories: parts([GROCERIES, 1478], [FEES, 15]),
      },
    })
  })

  it('a fee part Pavel already had is not claimed as written', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const row = expense(-1493, '2026-11-07 18:30:00', {
      categories: parts([GROCERIES, 1478], [FEES, 15]),
    })
    const unit = only(commit({ lines: [staged(CSV_FILE, line)], transactions: [row] }).units)
    expect(unit.records[0]!.written).not.toHaveProperty('fee_part')

    // With the bank's amount the patch writes the parts again; his fee part keeps what it held.
    const off = expense(-1830, '2026-11-07 18:30:00', {
      categories: parts([GROCERIES, 1815], [FEES, 15]),
    })
    const bank = only(
      commit({
        lines: [
          staged(
            CSV_FILE,
            line,
            decide({ kind: 'add', transaction_id: off.id, use_bank_amount: true }),
          ),
        ],
        transactions: [off],
      }).units,
    )
    expect(bank.writes[0]).toMatchObject({
      patch: { amount__from: eur(1493), categories: parts([GROCERIES, 1478], [FEES, 15]) },
    })
    expect(bank.records[0]!.written).not.toHaveProperty('fee_part')
  })

  it('what an add changes of his own row: the total, only the parts, the time, or nothing (call 5)', () => {
    const NOTHING = { total: false, parts: false, time: false }
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const changeOn = (row: Transaction, l = line) => {
      const update = only(commit({ lines: [staged(CSV_FILE, l)], transactions: [row] }).units)
        .writes[0] as { patch: TransactionUpdateInput }
      return rowChange(row, update.patch)
    }
    // The till's price: the fee is added and the total rises; what left the account: the fee splits off.
    expect(changeOn(expense(-1478, '2026-11-07 18:30:00'))).toEqual({ ...NOTHING, total: true })
    expect(changeOn(expense(-1493, '2026-11-07 18:30:00'))).toEqual({ ...NOTHING, parts: true })
    // His fee part already there: only the bank's data and the seconds, nothing of his.
    expect(
      changeOn(
        expense(-1493, '2026-11-07 18:30:00', { categories: parts([GROCERIES, 1478], [FEES, 15]) }),
      ),
    ).toEqual(NOTHING)
    // A typed minute the bank's moment falls just before: the minute moves, as the picker shows it.
    const early = csv(0, '2026-11-07 18:30:40', -1493, 'Corner Shop')
    expect(changeOn(expense(-1493, '2026-11-07 18:31:00'), early)).toEqual({
      ...NOTHING,
      time: true,
    })
    // A paid foreign side the row lacked is filled in, not his amount changed.
    const abroad = pdf(
      0,
      '2026-11-09',
      -1478,
      'Corner Shop',
      { balance: eur(40000) },
      { card: null, purchase: usd(-1700) },
    )
    const row = expense(-1478, '2026-11-09 17:20:00', {
      categories: parts([GROCERIES, 1000], [HOUSEHOLD, 478]),
    })
    const filled = only(
      commit({ files: [pdfFile()], lines: [staged(PDF_FILE, abroad)], transactions: [row] }).units,
    ).writes[0] as { patch: TransactionUpdateInput }
    expect(filled.patch.amount__to).toEqual(usd(1700))
    expect(rowChange(row, filled.patch)).toEqual(NOTHING)
    // A row with a date only (stored at noon) that takes a real time has its time changed, even
    // within noon's minute (call-188's time source `date`).
    const dated = {
      ...expense(-1493, '2026-11-07 12:00:00'),
      transaction_at_source: 'date' as unknown as Transaction['transaction_at_source'],
    }
    expect(
      rowChange(dated, {
        transaction_at: wall('2026-11-07 12:00:20'),
        transaction_at_source: 'bank',
      }),
    ).toEqual({ ...NOTHING, time: true })
  })
})

describe('planCommit: the decision log', () => {
  it('every record carries its decision', () => {
    // Two rows of the same amount that day, hours away: the line waits, Pavel ticks it.
    const late = csv(0, '2026-11-07 09:12:30', -1240, 'Lidl')
    const fresh = csv(1, '2026-11-07 12:00:00', -800, 'Lidl')
    const rows = [expense(-1240, '2026-11-07 19:40:00'), expense(-1240, '2026-11-07 21:10:00')]
    const rules = [textRule('1', 'Lidl', GROCERIES)]
    const { review, units } = commit({
      lines: [staged(CSV_FILE, late, { ticked: true }), staged(CSV_FILE, fresh)],
      transactions: rows,
      rules,
    })
    const waited = lineOf(review, refOf(CSV_FILE, late))
    expect(waited).toMatchObject({ group: 'waits', reason: 'same_day_far' })
    const byRef = new Map(units.map((u) => [u.refs[0], u.records[0]!.decision[0]!]))
    const ticked = byRef.get(refOf(CSV_FILE, late))!
    expect(ticked.chosen.by).toBe('pavel')
    expect(ticked.proposed).toMatchObject({ outcome: 'wait', reason: 'same_day_far' })
    expect(ticked.proposed.candidates).toEqual(
      waited.candidates.map((c) => ({
        transaction_id: c.transaction.id,
        score: c.score,
        reasons: c.reasons,
      })),
    )
    expect(ticked.proposed.candidates.map((c) => c.transaction_id).sort()).toEqual(
      rows.map((r) => r.id).sort(),
    )
    expect(ticked.proposed.candidates.every((c) => c.reasons.length > 0)).toBe(true)
    expect(ticked.proposed.guesses).toContainEqual({
      field: 'category',
      value: GROCERIES,
      source: { kind: 'rule', rule_id: rules[0]!.id },
    })
    const plain = byRef.get(refOf(CSV_FILE, fresh))!
    expect(plain.chosen.by).toBe('app')
    expect(plain.proposed).toMatchObject({ outcome: 'create', reason: null, candidates: [] })
  })
})

describe('planCommit: ids', () => {
  it('an imported transaction’s id is the same on every device and sorts by its line’s moment', () => {
    const early = csv(0, '2026-11-07 08:00:00', -1000, 'Corner Shop')
    const late = csv(1, '2026-11-07 20:00:00', -2000, 'Corner Shop')
    const rules = [textRule('1', 'Corner Shop', GROCERIES)]
    const ids = () =>
      commit({ lines: [staged(CSV_FILE, late), staged(CSV_FILE, early)], rules }).units.map((u) =>
        u.writes[0]!.op === 'create' ? u.writes[0]!.id : null,
      )
    const one = ids()
    expect(ids()).toEqual(one) // another device, the same file
    const s = snapshot({ lines: [staged(CSV_FILE, early)], rules })
    const created = one.map((id) => id!)
    const atOf = (id: string) => parseInt(id.replace(/-/g, '').slice(0, 12), 16)
    expect(created.map(atOf).sort()).toEqual(
      [
        keyOf(s, refOf(CSV_FILE, early)).line_at.getTime(),
        new Date(wall('2026-11-07 20:00:00').local).getTime(),
      ].sort(),
    )
    expect([...created].sort()).toEqual(created.sort((a, b) => atOf(a) - atOf(b)))
  })

  it('twins of one key at one moment get different ids', () => {
    const first = csv(0, '2026-11-07 18:30:20', -790, 'Uber')
    const twin = csv(1, '2026-11-07 18:30:20', -790, 'Uber')
    const { s, units } = commit({
      lines: [staged(CSV_FILE, first), staged(CSV_FILE, twin)],
      rules: [textRule('1', 'Uber', HOUSEHOLD)],
    })
    const keys = [first, twin].map((l) => keyOf(s, refOf(CSV_FILE, l)))
    expect(keys[0]!.line_key).toBe(keys[1]!.line_key)
    expect(keys.map((k) => k.occurrence).sort()).toEqual([1, 2])
    const ids = units.map((u) => (u.writes[0]!.op === 'create' ? u.writes[0]!.id : ''))
    expect(new Set(ids).size).toBe(2)
    expect(ids.map((id) => id.slice(0, 13))).toEqual([ids[0]!.slice(0, 13), ids[0]!.slice(0, 13)])
  })
})

describe('planCommit: what is never written', () => {
  it('two of Pavel’s picks of one row are refused, naming both lines', () => {
    const a = csv(0, '2026-11-07 10:00:00', -1000, 'Bakery')
    const b = csv(1, '2026-11-07 11:00:00', -2000, 'Butcher')
    const row = expense(-1500, '2026-11-07 08:00:00')
    const pick = decide({ kind: 'pick', transaction_id: row.id })
    const pickable = new Map([
      [refOf(CSV_FILE, a), [row]],
      [refOf(CSV_FILE, b), [row]],
    ])
    const s = snapshot({
      lines: [staged(CSV_FILE, a, pick), staged(CSV_FILE, b, pick)],
      transactions: [row],
      pickable,
    })
    const review = buildReview(s)
    // The review gives the row to the first pick; one that reached the commit anyway is Pavel's
    // conflict, never the app's: the commit is refused and names both lines.
    expect(lineOf(review, refOf(CSV_FILE, a)).proposal).toMatchObject({
      action: 'add',
      transaction_id: row.id,
    })
    const picked = lineOf(review, refOf(CSV_FILE, a)).proposal!
    const lines = review.lines.map((l) =>
      l.ref === refOf(CSV_FILE, b) ? { ...l, group: 'adds' as const, proposal: picked } : l,
    )
    const refs = [refOf(CSV_FILE, a), refOf(CSV_FILE, b)]
    for (const l of lines) l.missing = []
    expect(() => planCommit({ ...review, lines }, refs, 'import', s, STAMP)).toThrow(
      RowTakenTwiceError,
    )
    expect(() => planCommit({ ...review, lines }, refs, 'import', s, STAMP)).toThrow(
      new RegExp(`${refs[0]}.*${refs[1]}`),
    )
  })

  it('a line still missing its rate is never written', () => {
    const line = csv(0, '2026-11-12 09:00:00', -20000, 'Transfer to ****5678', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const ref = refOf(CSV_FILE, line)
    const rules = [
      rule('9', { type: 'identifier', identifier: '****5678' }, { account_id: IDBANK }),
    ]
    const { s, review, units } = commit(
      { lines: [staged(CSV_FILE, line, { ticked: true })], rules, rateOn: () => null },
      'import',
      [ref],
    )
    expect(lineOf(review, ref).missing).toContain('rate')
    expect(units).toEqual([])

    // Complete by its input, never by its missing fields: a line that has an input, its far side
    // at 0, is still not written while it misses the rate.
    const planned = buildReview(
      snapshot({ lines: [staged(CSV_FILE, line, { ticked: true })], rules }),
    )
    const withInput = lineOf(planned, ref)
    expect(withInput.proposal?.action).toBe('create')
    const lines = review.lines.map((l) =>
      l.ref === ref ? { ...l, proposal: withInput.proposal } : l,
    )
    expect(planCommit({ ...review, lines }, [ref], 'import', s, STAMP)).toEqual([])
  })

  it('STAGE-08.19 a ticked line missing only its category is not written, and no category is made for it', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Nobody Knows')
    const { review, units } = commit({ lines: [staged(CSV_FILE, line, { ticked: true })] })
    expect(review.new_tags).toEqual([])
    expect(units).toEqual([])
  })
})

describe('planCommit: lines the app gives one row', () => {
  it('two CSV exports, one with the payment pending and one completed, make one transaction', () => {
    // Neither export was imported before: the pending line is the completed line's, recorded replaced by it.
    const started = '2026-11-07 18:30:20'
    const held = csv(0, started, -790, 'Uber', { state: 'pending' })
    const done = csv(0, started, -810, 'Uber')
    const { s, review, units } = commit({
      files: [
        csvFile(),
        csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }),
      ],
      lines: [staged(CSV_FILE, held), staged(CSV_FILE_2, done)],
      rules: [textRule('1', 'Uber', HOUSEHOLD)],
    })
    expect(review.lines).toHaveLength(1)
    expect(review.lines[0]).toMatchObject({
      ref: refOf(CSV_FILE_2, done),
      group: 'new',
      merged: [refOf(CSV_FILE, held)],
    })
    const unit = only(units)
    const id = (unit.writes[0] as { id: string }).id
    expect(unit).toMatchObject({
      outcome: 'created',
      writes: [{ op: 'create', input: { amount__from: eur(810) } }],
    })
    expect([...unit.refs].sort()).toEqual([refOf(CSV_FILE, held), refOf(CSV_FILE_2, done)].sort())
    const completed = keyOf(s, refOf(CSV_FILE_2, done))
    expect(unit.records.map((r) => [r.id, r.state, r.transaction_id, r.replaced_by])).toEqual([
      [completed.id, 'imported', id, null],
      [keyOf(s, refOf(CSV_FILE, held)).id, 'replaced', id, completed.id],
    ])
    expect(unit.records[1]).toMatchObject({ raw: rawOf(held), written: null })
  })

  it('a pending line the table of lines keeps apart from the completed line stays apart', () => {
    // Its row was recorded with a transaction of its own, and a reverted line ended that hold.
    const started = '2026-11-07 18:30:20'
    const held = csv(0, started, -790, 'Uber', { state: 'pending' })
    const undone = csv(1, started, -790, 'Uber', { state: 'reverted' })
    const rows = recorded([
      { line: held, account: REVOLUT },
      { line: undone, account: REVOLUT, over: { state: 'skipped', transaction_id: null } },
    ])
    const t = expense(-790, started, {
      id: rows[0]!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const done = csv(0, started, -810, 'Uber')
    const { review, units } = commit({
      files: [
        csvFile(),
        csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }),
      ],
      lines: [staged(CSV_FILE, held), staged(CSV_FILE_2, done)],
      recorded: rows,
      linked: linked(t),
      rules: [textRule('1', 'Uber', HOUSEHOLD)],
    })
    expect(review.lines.map((l) => [l.ref, l.group, l.merged])).toEqual([
      [refOf(CSV_FILE_2, done), 'new', []],
      [refOf(CSV_FILE, held), 'seen', []],
    ])
    // Its row keeps its own transaction: nothing records it again.
    expect(units.flatMap((u) => u.records).map((r) => r.id)).not.toContain(rows[0]!.id)
  })

  it('a CSV pending line and the PDF’s completed line of its hold make one transaction', () => {
    const held = csv(0, '2026-11-07 18:30:20', -790, 'Uber', { state: 'pending' })
    const booked = pdf(0, '2026-11-09', -790, 'Uber', { balance: eur(40000) })
    const { s, review, units } = commit({
      files: [csvFile(), pdfFile()],
      lines: [staged(CSV_FILE, held), staged(PDF_FILE, booked)],
      rules: [textRule('1', 'Uber', HOUSEHOLD)],
    })
    expect(review.lines.map((l) => [l.ref, l.merged])).toEqual([
      [refOf(PDF_FILE, booked), [refOf(CSV_FILE, held)]],
    ])
    const unit = only(units)
    const completed = keyOf(s, refOf(PDF_FILE, booked))
    expect(unit.writes.map((w) => w.op)).toEqual(['create'])
    expect(unit.records.map((r) => [r.source, r.state, r.replaced_by])).toEqual([
      ['revolut-pdf', 'imported', null],
      ['revolut-csv', 'replaced', completed.id],
    ])
  })

  it('a hold recorded pending and staged again in two sources follows its completed line', () => {
    // The CSV pending row was imported; the same CSV export, the account PDF still listing the
    // hold, and the export with it completed are dropped together.
    const started = '2026-11-07 18:30:20'
    const held = csv(0, started, -790, 'Uber', { state: 'pending' })
    const [row] = recorded([
      {
        line: held,
        account: REVOLUT,
        over: {
          state: 'pending',
          written: {
            amount__from: eur(790),
            amount__to: eur(790),
            transaction_at: moment(started),
          },
        },
      },
    ])
    const t = expense(-790, started, { id: row!.transaction_id!, transaction_at_source: 'bank' })
    const listed = pdf(0, '2026-11-07', -790, 'Uber', { state: 'pending', balance: null })
    const done = csv(0, started, -810, 'Uber')
    const { s, review, units } = commit({
      files: [
        csvFile(),
        pdfFile(),
        csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }),
      ],
      lines: [staged(CSV_FILE, held), staged(PDF_FILE, listed), staged(CSV_FILE_2, done)],
      recorded: [row!],
      linked: linked(t),
    })
    expect(review.lines.map((l) => [l.ref, l.group, [...l.merged].sort()])).toEqual([
      [
        refOf(CSV_FILE_2, done),
        'completes',
        [refOf(CSV_FILE, held), refOf(PDF_FILE, listed)].sort(),
      ],
    ])
    const completed = keyOf(s, refOf(CSV_FILE_2, done))
    // The pending row is replaced once; the PDF's line goes into its raw, as a bridged lesser does.
    const unit = only(units)
    expect(unit.records.map((r) => [r.id, r.state, r.replaced_by])).toEqual([
      [completed.id, 'imported', null],
      [row!.id, 'replaced', completed.id],
    ])
    // The completed line's own fields: the pending lines add nothing to it, nor to its summary.
    expect(unit.records[0]!.raw).toEqual(rawOf(done))
    expect(unit.writes[0]).toMatchObject({
      op: 'update',
      patch: { description__auto: autoSummary(done) },
    })
  })

  it('a pending line of one leg of a pair is replaced by that leg', () => {
    // A move into the Rainy day pocket, listed pending in an earlier export.
    const at = '2026-11-07 13:00:00'
    const out = csv(0, at, -10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      completed: at,
    })
    const into = csv(1, at, 10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Rainy day',
      completed: at,
    })
    const earlier = csv(0, at, -10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      state: 'pending',
    })
    const { s, review, units } = commit({
      files: [
        csvFile(),
        csvFile({ id: CSV_FILE_2, name: 'earlier.csv', content_hash: 'hash-earlier' }),
      ],
      lines: [staged(CSV_FILE, out), staged(CSV_FILE, into), staged(CSV_FILE_2, earlier)],
      answers: ANSWERED,
    })
    expect(review.lines.map((l) => [l.group, l.refs.length, l.merged])).toEqual([
      ['pair', 2, [refOf(CSV_FILE_2, earlier)]],
    ])
    const unit = only(units)
    const leg = keyOf(s, refOf(CSV_FILE, out))
    expect(unit.records.map((r) => [r.account_id, r.state, r.replaced_by])).toEqual([
      [REVOLUT, 'imported', null],
      [RAINY, 'imported', null],
      [REVOLUT, 'replaced', leg.id],
    ])
  })

  it('a pending line of one of a combined group’s lines is replaced by that line', () => {
    const answers = { 'revolut-csv|Current|AMD|': { account_id: IDBANK } }
    const rides = [200000, 150000, 200000].map((luma, i) =>
      csv(i, `2026-11-07 2${i}:00:00`, -luma, 'Yandex Go', {
        currency: 'AMD',
        amount: amd(-luma),
        fee: amd(0),
        balance: amd(1000000 - i),
      }),
    )
    const head = refOf(CSV_FILE, rides[0]!)
    const earlier = csv(0, '2026-11-07 21:00:00', -150000, 'Yandex Go', {
      currency: 'AMD',
      amount: amd(-150000),
      fee: amd(0),
      state: 'pending',
    })
    const { s, review, units } = commit({
      files: [
        csvFile({ answers }),
        csvFile({ id: CSV_FILE_2, name: 'earlier.csv', content_hash: 'hash-earlier', answers }),
      ],
      lines: [
        ...rides.map((l) => staged(CSV_FILE, l, { combine: head })),
        staged(CSV_FILE_2, earlier),
      ],
      rules: [textRule('1', 'Yandex Go', HOUSEHOLD)],
    })
    expect(review.lines.map((l) => [l.refs.length, l.merged])).toEqual([
      [3, [refOf(CSV_FILE_2, earlier)]],
    ])
    const unit = only(units)
    const second = keyOf(s, refOf(CSV_FILE, rides[1]!))
    const id = (unit.writes[0] as { id: string }).id
    expect(unit.records.map((r) => [r.state, r.transaction_id, r.replaced_by])).toEqual([
      ['imported', id, null],
      ['imported', id, null],
      ['imported', id, null],
      ['replaced', id, second.id],
    ])
  })

  it('the pending line follows its completed line: unticked it stays, ignored it is ignored', () => {
    const started = '2026-11-07 18:30:20'
    const held = csv(0, started, -790, 'Uber', { state: 'pending' })
    const done = csv(0, started, -810, 'Uber')
    const files = [
      csvFile(),
      csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }),
    ]
    const rules = [textRule('1', 'Uber', HOUSEHOLD)]
    const unticked = commit({
      files,
      rules,
      lines: [staged(CSV_FILE, held), staged(CSV_FILE_2, done, { ticked: false })],
    })
    expect(unticked.units).toEqual([])
    expect(leavingRefs(unticked.review, unticked.s, [])).toEqual([])
    const ignored = commit({
      files,
      rules,
      lines: [staged(CSV_FILE, held), staged(CSV_FILE_2, done, decide({ kind: 'ignore' }))],
    })
    const unit = only(ignored.units)
    expect(unit.records.map((r) => [r.source, r.state, r.transaction_id])).toEqual([
      ['revolut-csv', 'skipped', null],
      ['revolut-csv', 'skipped', null],
    ])
    expect(unit.records.map((r) => r.id)).toEqual([
      keyOf(ignored.s, refOf(CSV_FILE_2, done)).id,
      keyOf(ignored.s, refOf(CSV_FILE, held)).id,
    ])
  })

  it('a pending line of a hold another line completes is recorded replaced, with no patch of its own', () => {
    // A CSV pending row recorded earlier; now its completed line and the account PDF that still
    // lists the hold as pending are dropped together.
    const started = '2026-11-07 18:30:20'
    const pendingLine = csv(0, started, -790, 'Uber', { state: 'pending' })
    const [row] = recorded([
      {
        line: pendingLine,
        account: REVOLUT,
        over: {
          written: {
            amount__from: eur(790),
            amount__to: eur(790),
            transaction_at: moment(started),
          },
        },
      },
    ])
    const t = expense(-790, started, { id: row!.transaction_id!, transaction_at_source: 'bank' })
    const done = csv(0, started, -810, 'Uber')
    const held = pdf(0, '2026-11-07', -790, 'Uber', { state: 'pending', balance: null })
    const { s, review, units } = commit({
      files: [csvFile(), pdfFile()],
      lines: [staged(CSV_FILE, done), staged(PDF_FILE, held)],
      recorded: [row!],
      linked: linked(t),
    })
    // The review shows it as the completed line's (one payment), no longer on its own as seen before.
    expect(review.lines.map((l) => [l.ref, l.group, l.merged])).toEqual([
      [refOf(CSV_FILE, done), 'completes', [refOf(PDF_FILE, held)]],
    ])
    const completed = keyOf(s, refOf(CSV_FILE, done))
    const pdfKey = keyOf(s, refOf(PDF_FILE, held))
    const unit = only(units)
    expect(unit.outcome).toBe('completed')
    expect([...unit.refs].sort()).toEqual([refOf(CSV_FILE, done), refOf(PDF_FILE, held)].sort())
    // One write: the completion's, which the pending line adds nothing to.
    const completion = lineOf(review, refOf(CSV_FILE, done)).proposal as { patch: object }
    expect(unit.writes).toEqual([{ op: 'update', id: t.id, patch: completion.patch }])
    expect(unit.records.map((r) => [r.id, r.state, r.transaction_id, r.replaced_by])).toEqual([
      [completed.id, 'imported', t.id, null],
      [row!.id, 'replaced', t.id, completed.id],
      [pdfKey.id, 'replaced', t.id, completed.id],
    ])
    expect(unit.records[2]).toMatchObject({
      source: 'revolut-pdf',
      raw: rawOf(held),
      written: null,
    })
  })

  it('an accepted revert replaces a PDF’s pending line of its hold too', () => {
    const started = '2026-11-07 18:30:20'
    const pendingLine = csv(0, started, -790, 'Uber', { state: 'pending' })
    const [row] = recorded([{ line: pendingLine, account: REVOLUT }])
    const t = expense(-790, started, { id: row!.transaction_id!, transaction_at_source: 'bank' })
    const undo = csv(0, started, -790, 'Uber', { state: 'reverted' })
    const held = pdf(0, '2026-11-07', -790, 'Uber', { state: 'pending', balance: null })
    const { s, units } = commit({
      files: [csvFile(), pdfFile()],
      lines: [staged(CSV_FILE, undo, decide({ kind: 'delete_pending' })), staged(PDF_FILE, held)],
      recorded: [row!],
      linked: linked(t),
    })
    const reverted = keyOf(s, refOf(CSV_FILE, undo))
    const unit = only(units)
    expect(unit).toMatchObject({ outcome: 'deleted', writes: [{ op: 'delete', id: t.id }] })
    expect(unit.records.map((r) => [r.id, r.state, r.replaced_by])).toEqual([
      [reverted.id, 'skipped', null],
      [row!.id, 'replaced', reverted.id],
      [keyOf(s, refOf(PDF_FILE, held)).id, 'replaced', reverted.id],
    ])
  })

  it('a PDF’s pending line of a hold a revert ends says it is recorded replaced with the reverted line, and adds alone', () => {
    const started = '2026-11-07 18:30:20'
    const pendingLine = csv(0, started, -790, 'Uber', { state: 'pending' })
    const [row] = recorded([{ line: pendingLine, account: REVOLUT }])
    const t = expense(-790, started, { id: row!.transaction_id!, transaction_at_source: 'bank' })
    const undo = csv(0, started, -790, 'Uber', { state: 'reverted' })
    const held = pdf(0, '2026-11-07', -790, 'Uber', { state: 'pending', balance: null })
    const words =
      'Default: imported with the reverted line, recorded as replaced by it; alone, adds what this statement has to your row'
    for (const choice of [decide({ kind: 'delete_pending' }), null]) {
      const { s, review, units } = commit({
        files: [csvFile(), pdfFile()],
        lines: [staged(CSV_FILE, undo, choice), staged(PDF_FILE, held)],
        recorded: [row!],
        linked: linked(t),
      })
      expect(lineOf(review, refOf(PDF_FILE, held))).toMatchObject({
        group: 'seen',
        bridged: true,
        default_text: words,
      })
      const pdfRecord = units
        .flatMap((u) => u.records)
        .find((r) => r.id === keyOf(s, refOf(PDF_FILE, held)).id)
      // With the reverted line it is recorded replaced; alone (the revert waiting, unticked) it adds.
      expect(pdfRecord?.state).toBe(choice === null ? 'joined' : 'replaced')
    }
  })

  it('a bridged line over a row another line deletes stays staged, and leavingRefs keeps it', () => {
    const started = '2026-11-07 18:30:20'
    const pendingLine = csv(0, started, -790, 'Uber', { state: 'pending' })
    const [row] = recorded([{ line: pendingLine, account: REVOLUT }])
    const t = expense(-790, started, { id: row!.transaction_id!, transaction_at_source: 'bank' })
    const undo = csv(0, started, -790, 'Uber', { state: 'reverted' })
    const held = pdf(0, '2026-11-07', -790, 'Uber', { state: 'pending', balance: null })
    const s = snapshot({
      files: [csvFile(), pdfFile()],
      lines: [staged(CSV_FILE, undo, decide({ kind: 'delete_pending' })), staged(PDF_FILE, held)],
      recorded: [row!],
      linked: linked(t),
    })
    const review = buildReview(s)
    // Seen through its bridge as a row that is not of the hold the revert ends: nothing to add to a deleted row.
    const other = { ...row!, id: asUuid('0194b000-0000-7000-8000-0000000000aa') }
    const lines = review.lines.map((l) =>
      l.ref === refOf(PDF_FILE, held) ? { ...l, recorded: other } : l,
    )
    const hacked = { ...review, lines }
    const units = planCommit(hacked, tickedRefs(review), 'import', s, STAMP)
    expect(units.flatMap((u) => u.refs)).toEqual([refOf(CSV_FILE, undo)])
    expect(units.flatMap((u) => u.records).map((r) => r.source)).toEqual([
      'revolut-csv',
      'revolut-csv',
    ])
    expect(
      leavingRefs(
        hacked,
        s,
        units.flatMap((u) => u.refs),
      ),
    ).toEqual([])
  })

  it('a changed line and its bridged line go in as one unit, each line’s fields on the row', () => {
    // A CSV line recorded with a fee of 0.10; now a later export with a fee of 0.15, and the
    // account PDF of the same payment, with the amount paid in dollars.
    const at = '2026-11-07 13:04:10'
    const first = csv(0, at, -1478, 'Yerevan City', {
      completed: '2026-11-08 09:00:00',
      balance: eur(50000),
      fee: eur(10),
    })
    const feePart = { category_id: FEES, amount__from: eur(10), amount__to: eur(10) }
    const [row] = recorded([
      {
        line: first,
        account: REVOLUT,
        over: { written: { amount__from: eur(1488), amount__to: eur(1488), fee_part: feePart } },
      },
    ])
    const t = expense(-1488, at, {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
      categories: [...parts([GROCERIES, 1478]), feePart],
      description__auto: { text: 'Yerevan City', source: 'Revolut CSV' },
    })
    const changed = csv(0, at, -1478, 'Yerevan City', {
      completed: '2026-11-08 09:00:00',
      balance: eur(50000),
      fee: eur(15),
    })
    const booked = pdf(
      0,
      '2026-11-08',
      -1493,
      'Yerevan City',
      { balance: eur(50000) },
      { purchase: usd(-1700), city: 'Yerevan', fee: eur(15) },
    )
    const { review, units } = commit({
      files: [csvFile(), pdfFile()],
      lines: [staged(CSV_FILE, changed, { ticked: true }), staged(PDF_FILE, booked)],
      recorded: [row!],
      linked: linked(t),
    })
    const csvLine = lineOf(review, refOf(CSV_FILE, changed))
    const pdfLine = lineOf(review, refOf(PDF_FILE, booked))
    expect(csvLine).toMatchObject({
      group: 'waits',
      reason: 'changed',
      proposal: { action: 'record' },
    })
    expect(pdfLine).toMatchObject({
      group: 'seen',
      bridged: true,
      proposal: { action: 'add', transaction_id: t.id },
    })
    const unit = only(units)
    expect(unit.outcome).toBe('recorded')
    expect([...unit.refs].sort()).toEqual(
      [refOf(CSV_FILE, changed), refOf(PDF_FILE, booked)].sort(),
    )
    expect(unit.writes).toHaveLength(1)
    const write = unit.writes[0]!
    // The new fee (the changed line's) and the dollars paid and the place (the PDF line's) are all on the row.
    expect(write).toMatchObject({
      op: 'update',
      id: t.id,
      patch: {
        amount__from: eur(1493),
        amount__to: usd(1700),
        categories: [
          { category_id: GROCERIES, amount__from: eur(1478), amount__to: usd(1700) },
          { category_id: FEES, amount__from: eur(15), amount__to: usd(0) },
        ],
        description__auto: expect.objectContaining({
          text: 'Yerevan City',
          source: 'Revolut CSV',
          paid: '-17.00 USD',
          at: 'Yerevan',
        }),
      },
    })
    expect(unit.records.map((r) => [r.source, r.state])).toEqual([
      ['revolut-csv', 'imported'],
      ['revolut-pdf', 'joined'],
    ])
    expect(unit.records[0]!.written).toMatchObject({
      fee_part: { category_id: FEES, amount__from: eur(15) },
    })
    expect(unit.records[1]!.written).toMatchObject({ amount__to: usd(1700) })
  })
})

describe('planCommit: fix round 1', () => {
  /** Two lines of one statement: yesterday's coffee, booked today, and today's, still pending. */
  it('one file never pairs its own pending and completed lines', () => {
    const yesterday = pdf(0, '2026-11-07', -350, 'Coffee Bar', { balance: eur(40000) })
    const today = pdf(1, '2026-11-07', -350, 'Coffee Bar', { state: 'pending', balance: null })
    const { review, units } = commit({
      files: [pdfFile()],
      lines: [staged(PDF_FILE, yesterday), staged(PDF_FILE, today)],
      rules: [textRule('1', 'Coffee Bar', GROCERIES)],
    })
    expect(review.lines.map((l) => [l.ref, l.group, l.merged])).toEqual([
      [refOf(PDF_FILE, yesterday), 'new', []],
      [refOf(PDF_FILE, today), 'new', []],
    ])
    expect(
      units.map((u) => [u.outcome, u.writes.map((w) => w.op), u.records.map((r) => r.state)]),
    ).toEqual([
      ['created', ['create'], ['imported']],
      ['created', ['create'], ['pending']],
    ])
  })

  /** An earlier PDF lists the coffee pending; a later one lists two such coffees completed. */
  function twoCoffees(choice: LineChoice | null = null) {
    const earlierFile = pdfFile({
      id: asUuid('0194a000-0000-7000-8000-0000000000d2'),
      name: 'earlier.pdf',
      content_hash: 'hash-earlier',
    })
    const held = pdf(0, '2026-11-07', -350, 'Coffee Bar', { state: 'pending', balance: null })
    const first = pdf(0, '2026-11-07', -350, 'Coffee Bar', { balance: eur(40000) })
    const second = pdf(1, '2026-11-08', -350, 'Coffee Bar', { balance: eur(39650) })
    const over = {
      files: [earlierFile, pdfFile()],
      lines: [
        staged(earlierFile.id, held, choice),
        staged(PDF_FILE, first),
        staged(PDF_FILE, second),
      ],
      rules: [textRule('1', 'Coffee Bar', GROCERIES)],
    }
    return {
      over,
      held: refOf(earlierFile.id, held),
      first: refOf(PDF_FILE, first),
      second: refOf(PDF_FILE, second),
    }
  }

  it('a pending line two completed lines may complete waits, and is never imported by default', () => {
    const { over, held, first, second } = twoCoffees()
    const { review, units } = commit(over)
    const waiting = lineOf(review, held)
    expect(waiting).toMatchObject({
      group: 'waits',
      reason: 'pending_completed',
      locked: true,
      ticked: false,
      proposal: null,
    })
    expect(waiting.choices).toEqual([
      { kind: 'completed_by', ref: first },
      { kind: 'completed_by', ref: second },
      { kind: 'ignore' },
    ])
    expect([lineOf(review, first).group, lineOf(review, second).group]).toEqual(['new', 'new'])
    expect(units.map((u) => [u.refs, u.writes.map((w) => w.op)])).toEqual([
      [[first], ['create']],
      [[second], ['create']],
    ])
    const all = buildReview(snapshot(over))
    expect(
      planCommit(all, allAsIsRefs(all), 'import', snapshot(over), STAMP).flatMap((u) => u.refs),
    ).not.toContain(held)
  })

  it('a pending line Pavel says is one of the completed lines is replaced by it; ignored, it is ignored', () => {
    const chosen = twoCoffees()
    const decided = twoCoffees(decide({ kind: 'completed_by', ref: chosen.second }))
    const { s, review, units } = commit(decided.over)
    expect(lineOf(review, decided.second).merged).toEqual([decided.held])
    const unit = units.find((u) => u.refs.includes(decided.second))!
    expect(unit.records.map((r) => [r.id, r.state, r.replaced_by])).toEqual([
      [keyOf(s, decided.second).id, 'imported', null],
      [keyOf(s, decided.held).id, 'replaced', keyOf(s, decided.second).id],
    ])
    expect(unit.records[1]!.decision[0]!.chosen.by).toBe('pavel')

    const ignored = twoCoffees(decide({ kind: 'ignore' }))
    const quiet = commit(ignored.over)
    expect(lineOf(quiet.review, ignored.held)).toMatchObject({
      group: 'seen',
      proposal: { action: 'ignore' },
    })
    const skip = quiet.units.find((u) => u.refs.includes(ignored.held))!
    expect(skip.records.map((r) => [r.id, r.state])).toEqual([
      [keyOf(quiet.s, ignored.held).id, 'skipped'],
    ])
  })

  /** A completed CSV line recorded at an earlier import, and its transaction. */
  function completedEarlier(started: string, cents: number) {
    const line = csv(0, started, cents, 'Uber')
    const [row] = recorded([{ line, account: REVOLUT }])
    const t = expense(cents, started, { id: row!.transaction_id!, transaction_at_source: 'bank' })
    return { line, row: row!, t }
  }
  const laterFile = csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' })

  it('an older export’s pending line whose completed line is recorded is recorded replaced by it', () => {
    const started = '2026-11-07 18:30:20'
    const { row, t } = completedEarlier(started, -810)
    const held = csv(0, started, -790, 'Uber', { state: 'pending' })
    const { s, review, units } = commit({
      lines: [staged(CSV_FILE, held)],
      recorded: [row],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(CSV_FILE, held))).toMatchObject({
      group: 'seen',
      bridged: true,
      proposal: { action: 'replace', transaction_id: t.id, line_id: row.id },
    })
    expect(allAsIsRefs(review)).toEqual([refOf(CSV_FILE, held)])
    const unit = only(units)
    expect(unit).toMatchObject({ outcome: 'recorded', writes: [], refs: [refOf(CSV_FILE, held)] })
    expect(unit.records.map((r) => [r.id, r.state, r.transaction_id, r.replaced_by])).toEqual([
      [keyOf(s, refOf(CSV_FILE, held)).id, 'replaced', t.id, row.id],
    ])
    expect(unit.records[0]!.decision[0]!.chosen).toEqual({
      outcome: 'replace',
      transaction_id: t.id,
      by: 'app',
    })
  })

  it('a replace line also offers two separate transactions and Ignore', () => {
    const started = '2026-11-07 18:30:20'
    const { row, t } = completedEarlier(started, -810)
    const held = csv(0, started, -790, 'Uber', { state: 'pending' })
    const ref = refOf(CSV_FILE, held)
    const base = { recorded: [row], linked: linked(t), rules: [textRule('1', 'Uber', HOUSEHOLD)] }
    expect(
      lineOf(commit({ ...base, lines: [staged(CSV_FILE, held)] }).review, ref).choices,
    ).toEqual([{ kind: 'separate' }, { kind: 'ignore' }])
    // Two separate transactions: its own pending transaction.
    const own = commit({ ...base, lines: [staged(CSV_FILE, held, decide({ kind: 'separate' }))] })
    expect(lineOf(own.review, ref)).toMatchObject({ group: 'new', proposal: { action: 'create' } })
    expect(only(own.units)).toMatchObject({ outcome: 'created', writes: [{ op: 'create' }] })
    expect(only(own.units).records.map((r) => [r.state, r.replaced_by])).toEqual([
      ['pending', null],
    ])
    // Ignore: recorded skipped.
    const ignored = commit({ ...base, lines: [staged(CSV_FILE, held, decide({ kind: 'ignore' }))] })
    expect(lineOf(ignored.review, ref)).toMatchObject({
      group: 'seen',
      proposal: { action: 'ignore' },
    })
    expect(only(ignored.units).records.map((r) => [r.state, r.transaction_id])).toEqual([
      ['skipped', null],
    ])
  })

  it('a completed line seen again beside the older pending line: the pending line is recorded replaced by it', () => {
    const started = '2026-11-07 18:30:20'
    const { line: done, row, t } = completedEarlier(started, -810)
    const held = csv(0, started, -790, 'Uber', { state: 'pending' })
    const { s, review, units } = commit({
      files: [csvFile(), laterFile],
      lines: [staged(CSV_FILE, held), staged(CSV_FILE_2, done)],
      recorded: [row],
      linked: linked(t),
    })
    expect(review.lines.map((l) => [l.ref, l.group, l.proposal?.action ?? null])).toEqual([
      [refOf(CSV_FILE, held), 'seen', 'replace'],
      [refOf(CSV_FILE_2, done), 'seen', null],
    ])
    expect(only(units).records.map((r) => [r.id, r.state, r.replaced_by])).toEqual([
      [keyOf(s, refOf(CSV_FILE, held)).id, 'replaced', row.id],
    ])
    // The completed line, seen again, leaves unrecorded; the pending line never leaves unrecorded.
    expect(
      leavingRefs(
        review,
        s,
        units.flatMap((u) => u.refs),
      ),
    ).toEqual([refOf(CSV_FILE_2, done)])
  })

  it('a pending line Pavel says is a recorded line, seen again, is recorded replaced by it, his decision logged', () => {
    // Two completed coffees: one imported earlier and staged again, one new in a third file.
    const earlierFile = pdfFile({
      id: asUuid('0194a000-0000-7000-8000-0000000000d2'),
      name: 'earlier.pdf',
      content_hash: 'hash-earlier',
    })
    const held = pdf(0, '2026-11-07', -350, 'Coffee Bar', { state: 'pending', balance: null })
    const first = pdf(0, '2026-11-07', -350, 'Coffee Bar', { balance: eur(40000) })
    const second = csv(0, '2026-11-07 20:10:00', -350, 'Coffee Bar')
    const [row] = recorded([{ line: first, account: REVOLUT }])
    const t = expense(-350, '2026-11-07 12:00:00', {
      id: row!.transaction_id!,
      transaction_at_source: 'bank',
    })
    const base = {
      files: [earlierFile, pdfFile(), csvFile()],
      recorded: [row!],
      linked: linked(t),
      rules: [textRule('1', 'Coffee Bar', GROCERIES)],
    }
    const lines = (choice: LineChoice | null) => [
      staged(earlierFile.id, held, choice),
      staged(PDF_FILE, first),
      staged(CSV_FILE, second),
    ]
    const waiting = lineOf(
      commit({ ...base, lines: lines(null) }).review,
      refOf(earlierFile.id, held),
    )
    expect(waiting).toMatchObject({ group: 'waits', reason: 'pending_completed' })
    expect(waiting.choices).toEqual([
      { kind: 'completed_by', line_id: row!.id },
      { kind: 'completed_by', ref: refOf(CSV_FILE, second) },
      { kind: 'ignore' },
    ])
    const { s, review, units } = commit({
      ...base,
      lines: lines(decide({ kind: 'completed_by', line_id: row!.id })),
    })
    expect(lineOf(review, refOf(earlierFile.id, held))).toMatchObject({
      group: 'seen',
      proposal: { action: 'replace', line_id: row!.id },
    })
    const unit = units.find((u) => u.refs.includes(refOf(earlierFile.id, held)))!
    expect(unit.records.map((r) => [r.id, r.state, r.replaced_by])).toEqual([
      [keyOf(s, refOf(earlierFile.id, held)).id, 'replaced', row!.id],
    ])
    expect(unit.records[0]!.decision[0]!.chosen).toEqual({
      outcome: 'replace',
      transaction_id: t.id,
      by: 'pavel',
    })
  })

  /** Pavel's typed transfer of 50.00 from Revolut EUR to Joint EUR, at 15:00. */
  const typedTransfer = () =>
    expense(-5000, '2026-11-07 15:00:00', {
      account_id__to: JOINT,
      categories: [{ category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) }],
    })
  const jointFile = csvFile({
    id: JOINT_FILE,
    name: 'joint.csv',
    content_hash: 'hash-joint',
    answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
  })
  const outLeg = () =>
    pdf(
      0,
      '2026-11-07',
      -5000,
      'To Pavel Joint',
      { kind: 'transfer', balance: eur(40000) },
      { card: null },
    )
  const inLeg = (at: string) =>
    csv(0, at, 4999, 'From Pavel', { kind: 'transfer', type: 'Transfer' })
  /** What importing the legs one after the other writes: the out leg, then the in leg over the row as it left it. */
  function oneAfterTheOther(
    row: Transaction,
    inLine: ReturnType<typeof inLeg>,
    inChoice: LineChoice | null,
  ) {
    const base = { answers: ANSWERED }
    const first = buildReview(
      snapshot({
        ...base,
        files: [pdfFile()],
        lines: [staged(PDF_FILE, outLeg())],
        transactions: [row],
      }),
    )
    const p1 = (
      lineOf(first, refOf(PDF_FILE, outLeg())).proposal as { patch: TransactionUpdateInput }
    ).patch
    const after = { ...row, ...p1 }
    const second = buildReview(
      snapshot({
        ...base,
        files: [jointFile],
        lines: [staged(JOINT_FILE, inLine, inChoice)],
        transactions: [after],
      }),
    )
    const p2 = (
      lineOf(second, refOf(JOINT_FILE, inLine)).proposal as { patch: TransactionUpdateInput }
    ).patch
    return { ...p1, ...p2 }
  }

  it('the two legs of Pavel’s typed transfer, not paired, both add to his row under a plain Import', () => {
    const row = typedTransfer()
    const inLine = inLeg('2026-11-07 15:00:30')
    const over = {
      files: [pdfFile(), jointFile],
      lines: [staged(PDF_FILE, outLeg()), staged(JOINT_FILE, inLine)],
      transactions: [row],
      answers: ANSWERED,
    }
    const s = snapshot(over)
    const review = buildReview(s)
    for (const refsOf of [tickedRefs, allAsIsRefs]) {
      const unit = only(planCommit(review, refsOf(review), 'import', s, STAMP))
      expect([...unit.refs].sort()).toEqual(
        [refOf(PDF_FILE, outLeg()), refOf(JOINT_FILE, inLine)].sort(),
      )
      // The out leg's summary and the in leg's seconds are both on his row.
      expect(unit.writes).toEqual([
        { op: 'update', id: row.id, patch: oneAfterTheOther(row, inLine, null) },
      ])
      expect(unit.writes[0]).toMatchObject({
        patch: {
          description__auto: autoSummary(outLeg()),
          transaction_at: wall('2026-11-07 15:00:30'),
        },
      })
      expect(unit.records.map((r) => [r.account_id, r.state, r.transaction_id])).toEqual([
        [REVOLUT, 'joined', row.id],
        [JOINT, 'joined', row.id],
      ])
    }
  })

  it('a later in leg Pavel ticks adds to his row beside the out leg', () => {
    for (const at of ['2026-11-07 15:40:00', '2026-11-07 18:00:00', '2026-11-08 15:00:00']) {
      const row = typedTransfer()
      const inLine = inLeg(at)
      const over = {
        files: [pdfFile(), jointFile],
        lines: [staged(PDF_FILE, outLeg()), staged(JOINT_FILE, inLine, { ticked: true })],
        transactions: [row],
        answers: ANSWERED,
      }
      const { review, units } = commit(over)
      expect(lineOf(review, refOf(JOINT_FILE, inLine))).toMatchObject({
        group: 'waits',
        ticked: true,
        proposal: { action: 'add' },
      })
      const unit = only(units)
      expect(unit.writes).toEqual([
        { op: 'update', id: row.id, patch: oneAfterTheOther(row, inLine, { ticked: true }) },
      ])
      expect(unit.records.map((r) => [r.account_id, r.state])).toEqual([
        [REVOLUT, 'joined'],
        [JOINT, 'joined'],
      ])
    }
  })

  it('STAGE-08.17 a fee waiting on its question is not written into a staged To sort either', () => {
    // An earlier commit made the staged "To sort"; it was merged into "Unsorted" since.
    const STAGED = asShortId('stagedToSort')
    const UNSORTED = asShortId('catUnsorted1')
    const tags = [
      ...TAGS,
      tag(STAGED, 'category', 'To sort', {
        merged_into_id: UNSORTED,
        deleted_at_utc: new Date('2026-11-15T09:00:00.000Z'),
      }),
      tag(UNSORTED, 'category', 'Unsorted'),
    ]
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop', { fee: eur(15) })
    const { units } = commit({
      tags,
      newTags: [{ id: STAGED, kind: 'category', name: 'To sort' }],
      lines: [staged(CSV_FILE, line, { ticked: true })],
      answers: NO_FEE_CATEGORY,
      rules: [textRule('1', 'Corner Shop', GROCERIES)],
    })
    // The line waits for the fee category: nothing is written, not even with the staged To sort.
    expect(units).toEqual([])
  })
})

describe('planCommit: new tags', () => {
  it('a kept edit’s new tags are made with the transaction, the ones they name first', () => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop')
    const ref = refOf(CSV_FILE, line)
    const plan = buildReview(
      snapshot({
        lines: [staged(CSV_FILE, line)],
        rules: [textRule('1', 'Corner Shop', GROCERIES)],
      }),
    )
    const input = (lineOf(plan, ref).proposal as { input: TransactionCreateInput }).input
    // Pavel typed a new category under a new parent, and a new merchant whose default it is.
    const parent: NewTagInput = {
      id: asShortId('newParent001'),
      input: { kind: 'category', name: 'Hobbies' },
    }
    const child: NewTagInput = {
      id: asShortId('newChild0001'),
      input: { kind: 'category', name: 'Paint', parent_id: parent.id },
    }
    const shop: NewTagInput = {
      id: asShortId('newShop00001'),
      input: {
        kind: 'merchant',
        name: 'Art Shop',
        details: { ...NO_DETAILS, default_category_id: child.id },
      },
    }
    const edit = {
      input: { ...input, merchant_id: shop.id, categories: parts([child.id, 1478]) },
      newTags: [shop, child, parent],
    }
    const { units } = commit({
      lines: [staged(CSV_FILE, line, { edit })],
      rules: [textRule('1', 'Corner Shop', GROCERIES)],
    })
    const unit = only(units)
    expect(unit.writes[0]).toMatchObject({
      op: 'create',
      input: { merchant_id: shop.id, categories: [{ category_id: child.id }] },
    })
    const order = unit.newTags.map((t) => t.id)
    expect([...order].sort()).toEqual([parent.id, child.id, shop.id].sort())
    expect(order.indexOf(parent.id)).toBeLessThan(order.indexOf(child.id))
    expect(order.indexOf(child.id)).toBeLessThan(order.indexOf(shop.id))
  })
})

describe('planCommit: exception lines', () => {
  const setup = (exception: boolean | undefined) => {
    const line = csv(0, '2026-11-07 18:30:20', -1478, 'Corner Shop')
    const plan = buildReview(
      snapshot({
        lines: [staged(CSV_FILE, line)],
        rules: [textRule('1', 'Corner Shop', GROCERIES)],
      }),
    )
    const input = (lineOf(plan, refOf(CSV_FILE, line)).proposal as { input: TransactionCreateInput })
      .input
    const edit = {
      input: { ...input, description__user: 'a one-off' },
      newTags: [],
      ...(exception === undefined ? {} : { exception }),
    }
    return commit({
      lines: [staged(CSV_FILE, line, { edit })],
      rules: [textRule('1', 'Corner Shop', GROCERIES)],
    })
  }
  it('STAGE-04.18 a kept edit marked as an exception records its line as one', () => {
    expect(only(setup(true).units).records[0]).toMatchObject({ exception: true })
  })
  it('STAGE-04.18 a line with no mark in its edit, or no edit, is written unmarked, so a re-import clears an old mark', () => {
    expect(only(setup(undefined).units).records[0]!.exception).toBe(false)
    expect(only(setup(false).units).records[0]!.exception).toBe(false)
  })
})

describe('leavingRefs', () => {
  it('leavingRefs takes the unticked seen lines but never a bridged one', () => {
    const seenLine = csv(0, '2026-11-07 10:00:00', -1000, 'Bakery')
    const copy = { ...seenLine } // the same line in a second export of the account
    const zero = csv(1, '2026-11-07 11:00:00', 0, 'Closing transaction')
    const fresh = csv(2, '2026-11-07 12:00:00', -500, 'Corner Shop')
    const paid = csv(3, '2026-11-06 13:04:10', -1862, 'Yerevan City', {
      completed: '2026-11-07 09:00:00',
      balance: eur(50000),
    })
    const booked = pdf(0, '2026-11-07', -1862, 'Yerevan City', { balance: eur(50000) })
    const rows = recorded([
      { line: seenLine, account: REVOLUT },
      { line: paid, account: REVOLUT },
    ])
    const t = expense(-1000, '2026-11-07 10:00:00', { id: rows[0]!.transaction_id! })
    const p = expense(-1862, '2026-11-06 13:04:10', { id: rows[1]!.transaction_id! })
    const s = snapshot({
      files: [csvFile(), csvFile({ id: CSV_FILE_2 }), pdfFile()],
      lines: [
        staged(CSV_FILE, seenLine),
        staged(CSV_FILE, zero),
        staged(CSV_FILE, fresh),
        staged(CSV_FILE_2, copy),
        staged(PDF_FILE, booked),
      ],
      recorded: rows,
      linked: linked(t, p),
      rules: [textRule('1', 'Corner Shop', GROCERIES)],
    })
    const review = buildReview(s)
    const bridged = lineOf(review, refOf(PDF_FILE, booked))
    expect(bridged).toMatchObject({ group: 'seen', bridged: true })
    const committed = planCommit(review, tickedRefs(review), 'import', s, STAMP).flatMap(
      (u) => u.refs,
    )
    expect(committed.sort()).toEqual([refOf(CSV_FILE, fresh), refOf(PDF_FILE, booked)].sort())
    expect(leavingRefs(review, s, committed).sort()).toEqual(
      [refOf(CSV_FILE, seenLine), refOf(CSV_FILE, zero), refOf(CSV_FILE_2, copy)].sort(),
    )
  })

  it('a line Pavel chose to ignore and then unticked stays staged', () => {
    const line = csv(0, '2026-11-07 12:00:00', -500, 'Corner Shop')
    const ref = refOf(CSV_FILE, line)
    const s = snapshot({
      lines: [staged(CSV_FILE, line, decide({ kind: 'ignore' }, { ticked: false }))],
    })
    const review = buildReview(s)
    expect(lineOf(review, ref)).toMatchObject({
      group: 'seen',
      ticked: false,
      proposal: { action: 'ignore' },
    })
    // Neither imported nor ignored: unticking a line is not ignoring it (design §9.5).
    expect(planCommit(review, tickedRefs(review), 'import', s, STAMP)).toEqual([])
    expect(leavingRefs(review, s, [])).toEqual([])
  })
})

describe('planCommit: each leg of a transfer on its own side (R1)', () => {
  /** Pavel's transfer of 50.00 from Revolut EUR to Joint EUR, typed at 15:00, in Own moves. */
  const typedTransfer = (over: Partial<Transaction> = {}) =>
    expense(-5000, '2026-11-07 15:00:00', {
      account_id__to: JOINT,
      categories: [{ category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) }],
      ...over,
    })
  const jointFile = csvFile({
    id: JOINT_FILE,
    name: 'joint.csv',
    content_hash: 'hash-joint',
    answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
  })
  const outLeg = (over: Partial<ParsedLine> = {}) =>
    csv(0, '2026-11-07 15:00:20', -5000, 'To Pavel Joint', {
      kind: 'transfer',
      type: 'Transfer',
      ...over,
    })
  const inLeg = (cents: number) =>
    csv(0, '2026-11-07 15:00:20', cents, 'From Pavel', { kind: 'transfer', type: 'Transfer' })
  const updateOf = (unit: CommitUnit) =>
    unit.writes[0] as Extract<CommitUnit['writes'][number], { op: 'update' }>

  it('a pending out leg on his typed transfer completes its own side only', () => {
    const row = typedTransfer()
    const [held] = recorded([
      {
        line: outLeg({ state: 'pending' }),
        account: REVOLUT,
        over: { state: 'joined', written: {} },
      },
    ])
    const pending = { ...held!, transaction_id: row.id }
    const done = outLeg({ fee: eur(30) })
    const { review, units } = commit({
      lines: [staged(CSV_FILE, done)],
      recorded: [pending],
      linked: linked(row),
      transactions: [row],
    })
    expect(lineOf(review, refOf(CSV_FILE, done))).toMatchObject({
      group: 'completes',
      proposal: { action: 'complete', transaction_id: row.id },
    })
    const patch = updateOf(only(units)).patch
    expect(patch).toMatchObject({
      amount__from: eur(5030),
      categories: [
        { category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) },
        { category_id: FEES, amount__from: eur(30), amount__to: eur(0) },
      ],
    })
    expect(patch).not.toHaveProperty('amount__to')
  })

  it('a changed fee on an out leg seen before changes its own side only', () => {
    // His row as the first export left it, the fee part on both sides as he had typed it.
    const row = typedTransfer({
      amount__from: eur(5030),
      amount__to: eur(5030),
      categories: [
        { category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) },
        { category_id: FEES, amount__from: eur(30), amount__to: eur(30) },
      ],
    })
    const first = outLeg({ fee: eur(30) })
    const [seen] = recorded([
      {
        line: first,
        account: REVOLUT,
        over: {
          state: 'joined',
          written: { fee_part: { category_id: FEES, amount__from: eur(30), amount__to: eur(30) } },
        },
      },
    ])
    const again = outLeg({ fee: eur(40) })
    const { review, units } = commit({
      lines: [staged(CSV_FILE, again, { ticked: true })],
      recorded: [{ ...seen!, transaction_id: row.id }],
      linked: linked(row),
    })
    expect(lineOf(review, refOf(CSV_FILE, again))).toMatchObject({
      reason: 'changed',
      proposal: { action: 'record' },
    })
    const patch = updateOf(only(units)).patch
    expect(patch).toMatchObject({
      amount__from: eur(5040),
      categories: [
        { category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) },
        { category_id: FEES, amount__from: eur(40), amount__to: eur(30) },
      ],
    })
    expect(patch).not.toHaveProperty('amount__to')
  })

  it('a fee that fell to 0 leaves a fee part the other side still holds, at 0 on its own side', () => {
    const row = typedTransfer({
      amount__from: eur(5030),
      amount__to: eur(5030),
      categories: [
        { category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) },
        { category_id: FEES, amount__from: eur(30), amount__to: eur(30) },
      ],
    })
    const [seen] = recorded([
      {
        line: outLeg({ fee: eur(30) }),
        account: REVOLUT,
        over: {
          state: 'joined',
          written: { fee_part: { category_id: FEES, amount__from: eur(30), amount__to: eur(30) } },
        },
      },
    ])
    const again = outLeg({ fee: eur(0) })
    const { units } = commit({
      lines: [staged(CSV_FILE, again, { ticked: true })],
      recorded: [{ ...seen!, transaction_id: row.id }],
      linked: linked(row),
    })
    const after = patched(row, updateOf(only(units)).patch)
    expect(after).toMatchObject({ amount__from: eur(5000), amount__to: eur(5030) })
    // Each side's parts still add up to that side's amount.
    expect(after.categories).toEqual([
      { category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) },
      { category_id: FEES, amount__from: eur(0), amount__to: eur(30) },
    ])
  })

  it('each leg previews his row as the two legs together leave it', () => {
    const row = typedTransfer()
    const out = outLeg({ fee: eur(30) })
    const into = inLeg(4999)
    const both = (choice: LineChoice | null) =>
      commit({
        files: [csvFile(), jointFile],
        lines: [staged(CSV_FILE, out), staged(JOINT_FILE, into, choice)],
        transactions: [row],
      })
    // "Use the bank's amount" on the in leg: the joined write keeps the out leg's 50.30.
    const { review, units } = both(
      decide({ kind: 'add', transaction_id: row.id, use_bank_amount: true }),
    )
    const joined = patched(row, updateOf(only(units)).patch)
    expect(joined).toMatchObject({ amount__from: eur(5030), amount__to: eur(4999) })
    expect(lineOf(review, refOf(CSV_FILE, out)).preview).toEqual(joined)
    expect(lineOf(review, refOf(JOINT_FILE, into)).preview).toEqual(joined)
    // The in leg unticked, Import takes the out leg alone: its preview is its own add.
    const alone = both({ ticked: false })
    expect(lineOf(alone.review, refOf(CSV_FILE, out)).preview).toEqual(
      patched(row, updateOf(only(alone.units)).patch),
    )
    expect(lineOf(alone.review, refOf(JOINT_FILE, into)).preview).toMatchObject({
      amount__from: eur(5000),
      amount__to: eur(5000),
    })
  })
})

describe('planCommit: a pair the import finds beside Pavel’s typed transfer (R1)', () => {
  /** Pavel's transfer of 50.00 from Revolut EUR to `to`, typed at `at`, in Own moves. */
  const typedTransfer = (at = '2026-11-07 15:00:00', to = JOINT, over: Partial<Transaction> = {}) =>
    expense(-5000, at, {
      account_id__to: to,
      categories: [{ category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) }],
      ...over,
    })
  const jointFile = csvFile({
    id: JOINT_FILE,
    name: 'joint.csv',
    content_hash: 'hash-joint',
    answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
  })
  /** The two legs Revolut writes for a move to Joint: one line in each account's file, the same second. */
  const legs = (at = '2026-11-07 15:00:20') => ({
    out: csv(0, at, -5000, 'To Pavel Joint', { kind: 'transfer', type: 'Transfer' }),
    into: csv(0, at, 5000, 'From Pavel', { kind: 'transfer', type: 'Transfer' }),
  })
  const over = (
    rows: Transaction[],
    choices: { out?: LineChoice; into?: LineChoice } = {},
    at?: string,
  ) => {
    const { out, into } = legs(at)
    return {
      files: [csvFile(), jointFile],
      lines: [
        staged(CSV_FILE, out, choices.out ?? null),
        staged(JOINT_FILE, into, choices.into ?? null),
      ],
      transactions: rows,
      answers: ANSWERED,
    }
  }
  const OUT = refOf(CSV_FILE, legs().out)
  const IN = refOf(JOINT_FILE, legs().into)
  /** A category for each leg alone, so a leg split off its pair is complete. */
  const LEG_RULES = [
    textRule('1', 'To Pavel Joint', HOUSEHOLD),
    textRule('2', 'From Pavel', GROCERIES),
  ]
  /** The writes Import selected and Import all as is make of a snapshot, each. */
  const writesOf = (snap: Partial<ReviewSnapshot>) => {
    const s = snapshot(snap)
    const review = buildReview(s)
    return [tickedRefs, allAsIsRefs].map((refsOf) =>
      planCommit(review, refsOf(review), 'import', s, STAMP).flatMap((u) => u.writes),
    )
  }
  /** Which accounts each created transaction is between, sorted. */
  const createdBetween = (writes: CommitUnit['writes']) =>
    writes
      .map((w) => {
        if (w.op !== 'create') throw new Error(`Not a create: ${w.op} ${w.id}`)
        return `${w.input.account_id__from} → ${w.input.account_id__to}`
      })
      .sort()

  it('the two legs of one move add to his typed transfer as one unit', () => {
    const row = typedTransfer()
    const { review } = commit(over([row]))
    expect(review.lines).toHaveLength(1)
    const line = lineOf(review, OUT)
    expect(line).toMatchObject({
      refs: [OUT, IN],
      group: 'adds',
      ticked: true,
      proposal: { action: 'add', transaction_id: row.id },
    })
    expect(line.candidates.map((c) => c.transaction.id)).toEqual([row.id])
    expect(line.choices).toContainEqual({ kind: 'separate' })
    expect(line.choices).toContainEqual({ kind: 'ignore' })
    for (const refsOf of [tickedRefs, allAsIsRefs]) {
      const unit = only(planCommit(review, refsOf(review), 'import', snapshot(over([row])), STAMP))
      expect(unit.outcome).toBe('pair')
      expect([...unit.refs].sort()).toEqual([OUT, IN].sort())
      // The bank's precision of time, and the out leg's summary, on his row; no new transaction.
      expect(unit.writes).toEqual([
        {
          op: 'update',
          id: row.id,
          patch: {
            transaction_at: wall('2026-11-07 15:00:20'),
            description__auto: autoSummary(legs().out),
          },
        },
      ])
      expect(unit.records.map((r) => [r.account_id, r.state, r.transaction_id])).toEqual([
        [REVOLUT, 'joined', row.id],
        [JOINT, 'joined', row.id],
      ])
      // Each leg records what it wrote: the in leg, over the row as the out leg left it, nothing.
      expect(unit.records[0]!.written).toEqual({
        transaction_at: moment('2026-11-07 15:00:20'),
        description__auto: autoSummary(legs().out),
      })
      expect(unit.records[1]!.written).toEqual({})
      expect(
        unit.records[0]!.decision[0]!.proposed.candidates.map((c) => c.transaction_id),
      ).toEqual([row.id])
    }
  })

  it("the bank's amount or a pick on a pair's head: each leg takes the bank's amount on its own side", () => {
    // His 50.00, the bank's 49.99 on both legs: within a cent, so the pair adds to his row by itself.
    const row = typedTransfer()
    const out = csv(0, '2026-11-07 15:00:20', -4999, 'To Pavel Joint', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const into = csv(0, '2026-11-07 15:00:20', 4999, 'From Pavel', {
      kind: 'transfer',
      type: 'Transfer',
    })
    for (const decision of [
      { kind: 'add', transaction_id: row.id, use_bank_amount: true },
      { kind: 'pick', transaction_id: row.id },
    ] as const) {
      const { review, units } = commit({
        files: [csvFile(), jointFile],
        lines: [staged(CSV_FILE, out, decide(decision)), staged(JOINT_FILE, into)],
        transactions: [row],
        answers: ANSWERED,
      })
      expect(lineOf(review, OUT)).toMatchObject({ refs: [OUT, IN], group: 'adds', highlight: true })
      const unit = only(units)
      const after = patched(row, (unit.writes[0] as { patch: TransactionUpdateInput }).patch)
      expect(after).toMatchObject({ amount__from: eur(4999), amount__to: eur(4999) })
      expect(after.categories).toEqual([
        { category_id: OWN_MOVES, amount__from: eur(4999), amount__to: eur(4999) },
      ])
      // A pick takes the bank's time too; the bank's amount alone gives the typed minute its seconds.
      expect(after).toMatchObject({
        transaction_at: wall('2026-11-07 15:00:20'),
        transaction_at_source: decision.kind === 'pick' ? 'bank' : 'typed',
      })
      const [o, i] = unit.records
      expect(o!.written).toMatchObject({ amount__from: eur(4999) })
      expect(o!.written).not.toHaveProperty('amount__to')
      expect(i!.written).toMatchObject({ amount__to: eur(4999) })
      expect(i!.written).not.toHaveProperty('amount__from')
      expect(unit.records.map((r) => r.decision[0]!.chosen.by)).toEqual(['pavel', 'pavel'])
    }
  })

  it('a pair with no transfer of his that fits still creates one transfer', () => {
    // His transfer is a week earlier: beyond every window a single leg uses.
    const row = typedTransfer('2026-10-30 15:00:00')
    const { s, review, units } = commit(over([row]))
    expect(lineOf(review, OUT)).toMatchObject({ refs: [OUT, IN], group: 'pair', candidates: [] })
    const unit = only(units)
    expect(unit.writes).toEqual([
      expect.objectContaining({
        op: 'create',
        id: importTransactionId([keyOf(s, OUT), keyOf(s, IN)]),
      }),
    ])
  })

  it('a pair only one of whose legs fits his transfer creates a transfer of its own, as before', () => {
    // His transfer of that moment went to Rainy day, not Joint: the out leg fits it, the in leg does not.
    const row = typedTransfer('2026-11-07 15:00:00', RAINY)
    const { review, units } = commit(over([row]))
    expect(lineOf(review, OUT)).toMatchObject({
      refs: [OUT, IN],
      group: 'pair',
      proposal: { action: 'create' },
    })
    expect(only(units).writes).toEqual([expect.objectContaining({ op: 'create' })])
  })

  it('"Two separate transactions" on a pair no transfer of his fits splits it, as before', () => {
    const { review, units } = commit({
      ...over([], { out: decide({ kind: 'separate' }) }),
      rules: LEG_RULES,
    })
    expect(lineOf(review, OUT).refs).toEqual([OUT])
    expect(lineOf(review, IN).refs).toEqual([IN])
    // Each leg a transaction of its own, in the category its text gives.
    expect(units.flatMap((u) => u.writes.map((w) => w.op))).toEqual(['create', 'create'])
  })

  it('two typed transfers that both fit: the pair waits, and Pavel’s choice adds it to one', () => {
    const first = typedTransfer()
    const second = typedTransfer()
    const waiting = commit(over([first, second]))
    const line = lineOf(waiting.review, OUT)
    expect(line).toMatchObject({
      refs: [OUT, IN],
      group: 'waits',
      reason: 'ambiguous',
      locked: true,
      ticked: false,
      proposal: null,
    })
    expect(line.candidates.map((c) => c.transaction.id).sort()).toEqual(
      [first.id, second.id].sort(),
    )
    expect(line.choices).toEqual(
      expect.arrayContaining([
        { kind: 'link_transfer', transaction_id: first.id },
        { kind: 'link_transfer', transaction_id: second.id },
        { kind: 'new_transfer' },
        { kind: 'separate' },
        { kind: 'ignore' },
      ]),
    )
    expect(waiting.units).toEqual([])
    expect(
      planCommit(waiting.review, allAsIsRefs(waiting.review), 'import', waiting.s, STAMP),
    ).toEqual([])

    // He says it is the second: rebuilt, the pair adds to it, one unit.
    const picked = commit(
      over([first, second], { out: decide({ kind: 'link_transfer', transaction_id: second.id }) }),
    )
    expect(lineOf(picked.review, OUT)).toMatchObject({
      refs: [OUT, IN],
      group: 'adds',
      ticked: true,
      proposal: { action: 'add', transaction_id: second.id },
    })
    const unit = only(picked.units)
    expect(unit.writes.map((w) => w.id)).toEqual([second.id])
    expect(
      unit.records.map((r) => [r.account_id, r.state, r.transaction_id, r.decision[0]!.chosen.by]),
    ).toEqual([
      [REVOLUT, 'joined', second.id, 'pavel'],
      [JOINT, 'joined', second.id, 'pavel'],
    ])

    // "A new transfer, not my row": a transfer of its own, neither of his rows touched (call 343).
    const own = commit(over([first, second], { out: decide({ kind: 'new_transfer' }) }))
    expect(lineOf(own.review, OUT)).toMatchObject({
      refs: [OUT, IN],
      group: 'pair',
      ticked: true,
      proposal: { action: 'create' },
    })
    expect(only(own.units).writes).toEqual([expect.objectContaining({ op: 'create' })])

    // "Two separate transactions": an expense and an income, neither of his rows touched.
    const split = commit({
      ...over([first, second], { out: decide({ kind: 'separate' }) }),
      rules: LEG_RULES,
    })
    const writes = split.units.flatMap((u) => u.writes)
    expect(writes.filter((w) => w.id === first.id || w.id === second.id)).toEqual([])
    expect(createdBetween(writes)).toEqual([`${REVOLUT} → null`, `null → ${JOINT}`].sort())

    // Ignore: both legs recorded ignored.
    const ignored = commit(over([first, second], { out: decide({ kind: 'ignore' }) }))
    expect(only(ignored.units).records.map((r) => [r.account_id, r.state])).toEqual([
      [REVOLUT, 'skipped'],
      [JOINT, 'skipped'],
    ])
  })

  it('a kept edit of a pair one of his transfers fits waits; added to his transfer, its note goes into the summary', () => {
    const planned = lineOf(commit(over([])).review, OUT).proposal as {
      input: TransactionCreateInput
    }
    const edit = { input: { ...planned.input, description__user: 'Rent share' }, newTags: [] }
    // Kept on the pair: made for both its lines.
    const kept = { edit, edit_refs: [OUT, IN] }
    const row = typedTransfer()
    const waiting = commit(over([row], { out: kept }))
    expect(lineOf(waiting.review, OUT)).toMatchObject({
      refs: [OUT, IN],
      group: 'waits',
      reason: 'edit_and_row',
      locked: true,
      proposal: null,
    })
    expect(lineOf(waiting.review, OUT).choices).toEqual(
      expect.arrayContaining([
        { kind: 'link_transfer', transaction_id: row.id },
        { kind: 'new_transfer' },
        { kind: 'separate' },
        { kind: 'ignore' },
      ]),
    )
    expect(waiting.units).toEqual([])
    const added = commit(
      over([row], {
        out: { ...kept, decision: { kind: 'link_transfer', transaction_id: row.id } },
      }),
    )
    const unit = only(added.units)
    expect(unit.writes).toEqual([
      expect.objectContaining({
        id: row.id,
        patch: expect.objectContaining({
          description__auto: { ...autoSummary(legs().out), note: 'Rent share' },
        }),
      }),
    ])
    // "A new transfer, not my row": his edit becomes a transfer of its own (call 343).
    const own = commit(over([row], { out: { ...kept, decision: { kind: 'new_transfer' } } }))
    expect(only(own.units).writes).toEqual([
      expect.objectContaining({
        op: 'create',
        input: expect.objectContaining({ description__user: 'Rent share' }),
      }),
    ])
    // "Two separate transactions": an expense and an income, his row untouched; the edit, made
    // for the move, is the move's, so neither leg takes it.
    const split = commit({
      ...over([row], { out: { ...kept, decision: { kind: 'separate' } } }),
      rules: LEG_RULES,
    })
    const writes = split.units.flatMap((u) => u.writes)
    expect(writes.filter((w) => w.id === row.id)).toEqual([])
    expect(createdBetween(writes)).toEqual([`${REVOLUT} → null`, `null → ${JOINT}`].sort())
    for (const w of writes) {
      expect((w as { input: TransactionCreateInput }).input.description__user ?? null).toBeNull()
    }
  })

  it('an edit kept of the out leg alone, before it paired, gives the pair added to his transfer no note (R5)', () => {
    const alone = lineOf(commit({ ...over([]), lines: [over([]).lines[0]!] }).review, OUT)
      .proposal as { input: TransactionCreateInput }
    const edit = { input: { ...alone.input, description__user: 'Rent share' }, newTags: [] }
    const row = typedTransfer()
    const link: Decision = { kind: 'link_transfer', transaction_id: row.id }
    const added = commit(over([row], { out: { edit, edit_refs: [OUT], decision: link } }))
    expect(lineOf(added.review, OUT)).toMatchObject({ refs: [OUT, IN], group: 'adds' })
    const unit = only(added.units)
    // Neither the write nor what the out leg records it wrote holds the stale edit's note.
    expect(unit.writes).toEqual([
      expect.objectContaining({
        id: row.id,
        patch: expect.objectContaining({ description__auto: autoSummary(legs().out) }),
      }),
    ])
    expect(unit.records[0]!.written?.description__auto).toEqual(autoSummary(legs().out))
  })

  it('a transfer of his the pair adds to is offered to no other line', () => {
    const row = typedTransfer()
    const other = csv(1, '2026-11-07 18:00:00', -1200, 'Corner Shop')
    const base = over([row])
    const { review } = commit({
      ...base,
      lines: [...base.lines, staged(CSV_FILE, other)],
      pickable: new Map([[refOf(CSV_FILE, other), [row]]]),
    })
    expect(lineOf(review, OUT)).toMatchObject({
      group: 'adds',
      proposal: { action: 'add', transaction_id: row.id },
    })
    expect(lineOf(review, refOf(CSV_FILE, other)).choices).not.toContainEqual({
      kind: 'pick',
      transaction_id: row.id,
    })
  })

  it('a transfer of his a waiting pair lists is given to no single line', () => {
    // Both his transfers fit the pair; a Rewe payment of the same amount and moment leads on the first by its merchant.
    const first = typedTransfer('2026-11-07 15:00:00', JOINT, { merchant_id: REWE })
    const second = typedTransfer()
    const rewe = csv(1, '2026-11-07 15:00:20', -5000, 'REWE.de')
    const base = over([first, second])
    const { review } = commit({ ...base, lines: [...base.lines, staged(CSV_FILE, rewe)] })
    expect(lineOf(review, OUT)).toMatchObject({ group: 'waits', reason: 'ambiguous' })
    expect(lineOf(review, OUT).choices).toContainEqual({
      kind: 'link_transfer',
      transaction_id: first.id,
    })
    expect(lineOf(review, refOf(CSV_FILE, rewe)).proposal).toMatchObject({ action: 'create' })
  })

  it('his transfer a few minutes away is proposed and waits; the pair never makes a second transfer by default', () => {
    const row = typedTransfer('2026-11-07 15:05:00')
    const { s, review, units } = commit(over([row]))
    const line = lineOf(review, OUT)
    expect(line).toMatchObject({
      refs: [OUT, IN],
      group: 'waits',
      reason: 'transfer_suggested',
      ticked: false,
      preselected: { kind: 'link_transfer', transaction_id: row.id },
      proposal: { action: 'add', transaction_id: row.id },
    })
    expect(units).toEqual([])
    expect(planCommit(review, allAsIsRefs(review), 'import', s, STAMP)).toEqual([])
    // Ticked, it adds to his row; his typed time stays (the bank's moment is minutes away).
    const ticked = commit(over([row], { out: { ticked: true } }))
    const unit = only(ticked.units)
    expect(unit.writes).toEqual([
      { op: 'update', id: row.id, patch: { description__auto: autoSummary(legs().out) } },
    ])
  })

  it('a pair in the add window takes his transfer before a pair that is only days near it', () => {
    const row = typedTransfer()
    // The same move two days later, which he did not type: a pocket top-up of the same amount, say.
    const later = (position: number) => ({
      out: csv(position, '2026-11-09 10:00:00', -5000, 'To Pavel Joint', {
        kind: 'transfer',
        type: 'Transfer',
      }),
      into: csv(position, '2026-11-09 10:00:00', 5000, 'From Pavel', {
        kind: 'transfer',
        type: 'Transfer',
      }),
    })
    const now = (position: number) => ({
      out: csv(position, '2026-11-07 15:00:20', -5000, 'To Pavel Joint', {
        kind: 'transfer',
        type: 'Transfer',
      }),
      into: csv(position, '2026-11-07 15:00:20', 5000, 'From Pavel', {
        kind: 'transfer',
        type: 'Transfer',
      }),
    })
    // Both staging orders: the later move's lines first, and last.
    for (const [a, b] of [
      [now(1), later(0)],
      [now(0), later(1)],
    ] as const) {
      const { review, units } = commit({
        files: [csvFile(), jointFile],
        lines: [a, b].flatMap((m) => [staged(CSV_FILE, m.out), staged(JOINT_FILE, m.into)]),
        transactions: [row],
        answers: ANSWERED,
      })
      expect(lineOf(review, refOf(CSV_FILE, a.out))).toMatchObject({
        group: 'adds',
        proposal: { action: 'add', transaction_id: row.id },
      })
      expect(lineOf(review, refOf(CSV_FILE, b.out))).toMatchObject({
        group: 'pair',
        proposal: { action: 'create' },
      })
      expect(
        units.map((u) => u.writes.map((w) => [w.op, w.op === 'update' ? w.id : 'new'])),
      ).toEqual(expect.arrayContaining([[['update', row.id]], [['create', 'new']]]))
    }
  })

  it('a pair only days near a transfer of his an earlier pair is still choosing among waits, listing it', () => {
    // His two transfers either side of midnight both fit the move at 23:59:50; the move six days later is near only the second.
    const first = typedTransfer('2026-11-07 23:59:00')
    const second = typedTransfer('2026-11-08 00:00:00')
    const now = legs('2026-11-07 23:59:50')
    const later = {
      out: csv(1, '2026-11-13 10:00:00', -5000, 'To Pavel Joint', {
        kind: 'transfer',
        type: 'Transfer',
      }),
      into: csv(1, '2026-11-13 10:00:00', 5000, 'From Pavel', {
        kind: 'transfer',
        type: 'Transfer',
      }),
    }
    const { review, units } = commit({
      files: [csvFile(), jointFile],
      lines: [now, later].flatMap((m) => [staged(CSV_FILE, m.out), staged(JOINT_FILE, m.into)]),
      transactions: [first, second],
      answers: ANSWERED,
    })
    expect(lineOf(review, refOf(CSV_FILE, now.out))).toMatchObject({
      group: 'waits',
      reason: 'ambiguous',
      proposal: null,
    })
    const waiting = lineOf(review, refOf(CSV_FILE, later.out))
    expect(waiting).toMatchObject({
      group: 'waits',
      reason: 'transfer_suggested',
      preselected: null,
      proposal: null,
      locked: true,
    })
    expect(waiting.candidates.map((c) => c.transaction.id)).toEqual([second.id])
    expect(units).toEqual([])
  })

  it('a transfer of his that two pairs fit goes to neither by default', () => {
    const row = typedTransfer()
    const a = legs('2026-11-07 15:00:10')
    const b = {
      out: csv(1, '2026-11-07 15:00:40', -5000, 'To Pavel Joint', {
        kind: 'transfer',
        type: 'Transfer',
      }),
      into: csv(1, '2026-11-07 15:00:40', 5000, 'From Pavel', {
        kind: 'transfer',
        type: 'Transfer',
      }),
    }
    const { review, units } = commit({
      files: [csvFile(), jointFile],
      lines: [
        staged(CSV_FILE, a.out),
        staged(JOINT_FILE, a.into),
        staged(CSV_FILE, b.out),
        staged(JOINT_FILE, b.into),
      ],
      transactions: [row],
      answers: ANSWERED,
    })
    for (const out of [a.out, b.out]) {
      expect(lineOf(review, refOf(CSV_FILE, out))).toMatchObject({
        group: 'waits',
        reason: 'ambiguous',
        ticked: false,
        proposal: null,
      })
    }
    expect(units).toEqual([])
  })

  // Call 343, Pavel's option (c): where a transfer of his fits, "A new transfer, not my row" and
  // "Two separate transactions" are both offered; where none fits, only the latter, as before.
  it('where his transfer fits, the pair offers a new transfer beside two separate transactions; where none fits, only the latter (call 343)', () => {
    const fits = lineOf(commit(over([typedTransfer()])).review, OUT)
    expect(fits).toMatchObject({ group: 'adds' })
    expect(fits.choices).toContainEqual({ kind: 'new_transfer' })
    expect(fits.choices).toContainEqual({ kind: 'separate' })
    // His transfer a week earlier fits nothing: the pair is a transfer of its own by default.
    const none = lineOf(commit(over([typedTransfer('2026-10-30 15:00:00')])).review, OUT)
    expect(none).toMatchObject({ group: 'pair', candidates: [], proposal: { action: 'create' } })
    expect(none.choices).toContainEqual({ kind: 'separate' })
    expect(none.choices).not.toContainEqual({ kind: 'new_transfer' })
  })

  it('"A new transfer, not my row" where his transfer fits: one transfer of its own, his row untouched (call 343)', () => {
    const row = typedTransfer()
    const snap = over([row], { out: decide({ kind: 'new_transfer' }) })
    const { s, review } = commit(snap)
    expect(lineOf(review, OUT)).toMatchObject({
      refs: [OUT, IN],
      group: 'pair',
      ticked: true,
      why: 'A move between your accounts: Revolut EUR → Joint EUR; a transfer of its own, as you chose.',
      proposal: { action: 'create' },
    })
    expect(lineOf(review, OUT).choices).toEqual(
      expect.arrayContaining([
        { kind: 'link_transfer', transaction_id: row.id },
        { kind: 'new_transfer' },
        { kind: 'separate' },
      ]),
    )
    for (const writes of writesOf(snap)) {
      expect(writes.map((w) => w.id)).toEqual([importTransactionId([keyOf(s, OUT), keyOf(s, IN)])])
      expect(createdBetween(writes)).toEqual([`${REVOLUT} → ${JOINT}`])
    }
  })

  it('"Two separate transactions" where his transfer fits: an expense and an income, his row untouched (call 343)', () => {
    const row = typedTransfer()
    const snap = { ...over([row], { out: decide({ kind: 'separate' }) }), rules: LEG_RULES }
    const { review } = commit(snap)
    // Two lines now, each a transaction of its own, complete and ticked; neither adds to his row.
    expect(lineOf(review, OUT)).toMatchObject({
      refs: [OUT],
      ticked: true,
      missing: [],
      why: 'Two separate transactions, as you chose.',
      proposal: { action: 'create' },
    })
    expect(lineOf(review, IN)).toMatchObject({
      refs: [IN],
      ticked: true,
      missing: [],
      why: 'Two separate transactions, as you chose.',
      proposal: { action: 'create' },
    })
    for (const writes of writesOf(snap)) {
      expect(writes.some((w) => w.id === row.id)).toBe(false)
      expect(createdBetween(writes)).toEqual([`${REVOLUT} → null`, `null → ${JOINT}`].sort())
    }
    // The decision log: both legs chosen by Pavel, over the app's proposal to add to his row.
    const records = commit(snap).units.flatMap((u) => u.records)
    expect(
      records.map((r) => [r.account_id, r.decision[0]!.proposed.outcome, r.decision[0]!.chosen]),
    ).toEqual([
      [REVOLUT, 'add', { outcome: 'create', transaction_id: expect.any(String), by: 'pavel' }],
      [JOINT, 'add', { outcome: 'create', transaction_id: expect.any(String), by: 'pavel' }],
    ])
  })

  // Pavel, 2026-12-09: "Fine, let's have both choices by default there." The page offers them on
  // the pair that adds to his transfer by default; either one takes the place of the add.
  it('from the add a pair makes to his transfer by default, either choice takes its place, his row untouched', () => {
    const row = typedTransfer()
    const byDefault = writesOf({ ...over([row]), rules: LEG_RULES })
    for (const writes of byDefault)
      expect(writes).toEqual([expect.objectContaining({ op: 'update', id: row.id })])
    const own = writesOf({
      ...over([row], { out: decide({ kind: 'new_transfer' }) }),
      rules: LEG_RULES,
    })
    const split = writesOf({
      ...over([row], { out: decide({ kind: 'separate' }) }),
      rules: LEG_RULES,
    })
    for (const writes of own) expect(createdBetween(writes)).toEqual([`${REVOLUT} → ${JOINT}`])
    for (const writes of split)
      expect(createdBetween(writes)).toEqual([`${REVOLUT} → null`, `null → ${JOINT}`].sort())
  })

  it('legs that name each other’s account by an identifier split into an expense and an income too, never two transfers (call 343)', () => {
    const row = typedTransfer()
    const out = csv(0, '2026-11-07 15:00:20', -5000, 'Transfer to ****4321', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const into = csv(0, '2026-11-07 15:00:20', 5000, 'Transfer from ****1234', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const snap = (choice: LineChoice | null) => ({
      files: [csvFile(), jointFile],
      lines: [staged(CSV_FILE, out, choice), staged(JOINT_FILE, into)],
      transactions: [row],
      answers: ANSWERED,
      rules: [
        rule('7', { type: 'identifier', identifier: '****4321' }, { account_id: JOINT }),
        rule('8', { type: 'identifier', identifier: '****1234' }, { account_id: REVOLUT }),
        // A category for each leg alone: an expense and an income need one (MTKR-291).
        textRule('1', 'Transfer to ****4321', HOUSEHOLD),
        textRule('2', 'Transfer from ****1234', GROCERIES),
      ],
    })
    expect(lineOf(commit(snap(null)).review, refOf(CSV_FILE, out))).toMatchObject({
      refs: [refOf(CSV_FILE, out), refOf(JOINT_FILE, into)],
      proposal: { action: 'add', transaction_id: row.id },
    })
    for (const writes of writesOf(snap(decide({ kind: 'separate' })))) {
      expect(writes.some((w) => w.id === row.id)).toBe(false)
      expect(createdBetween(writes)).toEqual([`${REVOLUT} → null`, `null → ${JOINT}`].sort())
    }
  })

  it('a choice of a new transfer left on a leg whose partner is no longer staged: the leg alone, a transaction of its own (call 343)', () => {
    const { out } = legs()
    const { review, units } = commit({
      files: [csvFile()],
      lines: [staged(CSV_FILE, out, decide({ kind: 'new_transfer' }))],
      transactions: [typedTransfer()],
      answers: ANSWERED,
      rules: LEG_RULES,
    })
    expect(lineOf(review, OUT)).toMatchObject({
      refs: [OUT],
      ticked: true,
      proposal: { action: 'create' },
    })
    expect(only(units).writes).toEqual([expect.objectContaining({ op: 'create' })])
  })
})

describe('planCommit: a line naming the far account of a transfer of his (call 343)', () => {
  const line = csv(0, '2026-11-12 09:00:00', -20000, 'Transfer to ****5678', {
    kind: 'transfer',
    type: 'Transfer',
  })
  const ref = refOf(CSV_FILE, line)
  /** Pavel's transfer of that money to IDBank, typed the next day. */
  const typed = () =>
    expense(-20000, '2026-11-13 10:00:00', {
      account_id__to: IDBANK,
      amount__to: amd(7760000),
      categories: [{ category_id: HOUSEHOLD, amount__from: eur(20000), amount__to: amd(7760000) }],
    })
  const NAMES_IDBANK = rule(
    '9',
    { type: 'identifier', identifier: '****5678' },
    { account_id: IDBANK },
  )
  const over = (row: Transaction, choice: LineChoice | null, rules = [NAMES_IDBANK]) => ({
    lines: [staged(CSV_FILE, line, choice)],
    transactions: [row],
    rules,
  })
  const writesOf = (snap: Partial<ReviewSnapshot>) => commit(snap).units.flatMap((u) => u.writes)

  it('adds to his transfer by default, offering both choices', () => {
    const row = typed()
    const l = lineOf(commit(over(row, null)).review, ref)
    expect(l.proposal).toMatchObject({ action: 'add', transaction_id: row.id })
    expect(l.choices).toContainEqual({ kind: 'new_transfer' })
    expect(l.choices).toContainEqual({ kind: 'separate' })
  })

  it('"A new transfer, not my row": a transfer of its own to IDBank, his row untouched', () => {
    const row = typed()
    const writes = writesOf(over(row, decide({ kind: 'new_transfer' })))
    expect(writes).toEqual([
      expect.objectContaining({
        op: 'create',
        input: expect.objectContaining({ account_id__from: REVOLUT, account_id__to: IDBANK }),
      }),
    ])
  })

  it('"Two separate transactions": an expense of its own, his row untouched', () => {
    const row = typed()
    // An expense needs a category (MTKR-291): the text gives it one.
    const rules = [NAMES_IDBANK, textRule('3', 'Transfer to ****5678', HOUSEHOLD)]
    const writes = writesOf(over(row, decide({ kind: 'separate' }), rules))
    expect(writes).toEqual([
      expect.objectContaining({
        op: 'create',
        input: expect.objectContaining({ account_id__from: REVOLUT, account_id__to: null }),
      }),
    ])
  })

  it('a line that names no account is offered no new transfer, only two separate transactions', () => {
    const l = lineOf(commit(over(typed(), null, [])).review, ref)
    expect(l).toMatchObject({ group: 'waits', reason: 'transfer_suggested' })
    expect(l.choices).toContainEqual({ kind: 'separate' })
    expect(l.choices).not.toContainEqual({ kind: 'new_transfer' })
  })
})

describe('planCommit: a far side the line itself wrote follows it (R1 fix round 0)', () => {
  const started = '2026-11-07 15:00:20'
  const toJoint = (cents: number, over: Partial<ParsedLine> = {}) =>
    csv(0, started, cents, 'Transfer to ****5678', { kind: 'transfer', type: 'Transfer', ...over })
  /**
   * A transfer the import made from one pending line to Joint (the identifier named it), with what
   * the line wrote: both sides, the far one derived from the line; `to` what the far side holds now.
   */
  function madeFromOneLine(to = eur(5000)) {
    const sent = eur(5000)
    const [row] = recorded([
      {
        line: toJoint(-5000, { state: 'pending' }),
        account: REVOLUT,
        over: {
          written: { amount__from: sent, amount__to: sent, transaction_at: moment(started) },
        },
      },
    ])
    const t = expense(-5000, started, {
      id: row!.transaction_id!,
      account_id__to: JOINT,
      amount__to: to,
      categories: [{ category_id: OWN_MOVES, amount__from: sent, amount__to: to }],
      transaction_at_source: 'bank',
    })
    return { row: row!, t }
  }
  const patchOf = (units: CommitUnit[]) =>
    (only(units).writes[0] as { patch: TransactionUpdateInput }).patch

  it('completed at another amount, both sides follow the line', () => {
    const { row, t } = madeFromOneLine()
    // Completed at 52.00 with a 0.30 fee: 52.30 leaves, 52.00 is sent.
    const done = toJoint(-5200, { fee: eur(30) })
    const { review, units } = commit({
      lines: [staged(CSV_FILE, done)],
      recorded: [row],
      linked: linked(t),
    })
    expect(lineOf(review, refOf(CSV_FILE, done))).toMatchObject({ group: 'completes' })
    const patch = patchOf(units)
    expect(patch).toMatchObject({
      amount__from: eur(5230),
      amount__to: eur(5200),
      categories: [
        { category_id: OWN_MOVES, amount__from: eur(5200), amount__to: eur(5200) },
        { category_id: FEES, amount__from: eur(30), amount__to: eur(0) },
      ],
    })
    // What the line wrote still names both sides, so the next version follows too.
    expect(only(units).records[0]!.written).toMatchObject({
      amount__from: eur(5230),
      amount__to: eur(5200),
    })
  })

  it('a deleted line of the far account no longer bounds: both sides follow (F1b)', () => {
    const { row, t } = madeFromOneLine()
    const [gone] = recorded([
      {
        line: csv(3, started, 5000, 'From Pavel', { kind: 'transfer', type: 'Transfer' }),
        account: JOINT,
        over: { state: 'joined', deleted_at_utc: new Date('2026-11-15T09:00:00.000Z') },
      },
    ])
    const done = toJoint(-5200, { fee: eur(30) })
    const { units } = commit({
      lines: [staged(CSV_FILE, done)],
      recorded: [row, { ...gone!, transaction_id: t.id }],
      linked: linked(t),
    })
    expect(patchOf(units)).toMatchObject({ amount__from: eur(5230), amount__to: eur(5200) })
  })

  it('after Pavel typed the far side, it stays as he typed it', () => {
    const { row, t } = madeFromOneLine(eur(5100))
    const done = toJoint(-5200)
    const { review } = commit({
      lines: [staged(CSV_FILE, done)],
      recorded: [row],
      linked: linked(t),
    })
    const line = lineOf(review, refOf(CSV_FILE, done))
    // He edited a field the line wrote: it waits, the update proposed, his far side kept.
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'pending_edited',
      proposal: { action: 'complete' },
    })
    const patch = (line.proposal as { patch: TransactionUpdateInput }).patch
    expect(patch).toMatchObject({
      amount__from: eur(5200),
      categories: [{ category_id: OWN_MOVES, amount__from: eur(5200), amount__to: eur(5100) }],
    })
    expect(patch).not.toHaveProperty('amount__to')
  })

  it('each leg of a pair the import made writes only its own side', () => {
    const at = '2026-11-07 13:00:00'
    const out = csv(0, at, -10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      completed: at,
    })
    const into = csv(1, at, 10000, 'To EUR Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Rainy day',
      completed: at,
    })
    const { units } = commit({
      lines: [staged(CSV_FILE, out), staged(CSV_FILE, into)],
      answers: ANSWERED,
    })
    const [o, i] = only(units).records
    expect(o!.written).toMatchObject({ amount__from: eur(10000) })
    expect(o!.written).not.toHaveProperty('amount__to')
    expect(i!.written).toMatchObject({ amount__to: eur(10000) })
    expect(i!.written).not.toHaveProperty('amount__from')
  })
})

describe('planCommit: R1 fix round 1', () => {
  const patchOf = (unit: CommitUnit) => (unit.writes[0] as { patch: TransactionUpdateInput }).patch
  const jointFile = csvFile({
    id: JOINT_FILE,
    name: 'joint.csv',
    content_hash: 'hash-joint',
    answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
  })
  /** Pavel's transfer of 50.00 from Revolut EUR to Joint EUR, typed at 15:00, in Own moves. */
  const typedTransfer = () =>
    expense(-5000, '2026-11-07 15:00:00', {
      account_id__to: JOINT,
      categories: [{ category_id: OWN_MOVES, amount__from: eur(5000), amount__to: eur(5000) }],
    })

  describe('"Use the bank\'s amount" on a cash withdrawal he typed', () => {
    /** Pavel's withdrawal of 100.00 from Revolut EUR into Cash EUR, typed at 10:00. */
    const withdrawal = () =>
      expense(-10000, '2026-11-07 10:00:00', {
        account_id__to: CASH,
        categories: [{ category_id: HOUSEHOLD, amount__from: eur(10000), amount__to: eur(10000) }],
      })
    const atm = (cents: number, fee: number) =>
      csv(0, '2026-11-07 10:00:20', cents, 'Cash at Sparkasse', {
        kind: 'atm',
        type: 'ATM',
        fee: eur(fee),
      })
    const bankAmount = (row: Transaction, line: ParsedLine, recordedRows: ImportLine[] = []) => {
      const { units } = commit({
        lines: [
          staged(
            CSV_FILE,
            line,
            decide({ kind: 'add', transaction_id: row.id, use_bank_amount: true }),
          ),
        ],
        transactions: [row],
        recorded: recordedRows,
      })
      return patched(row, patchOf(only(units)))
    }

    it('sets the cash side to what came out of the machine', () => {
      const row = withdrawal()
      const after = bankAmount(row, atm(-9800, 0))
      expect(after).toMatchObject({ amount__from: eur(9800), amount__to: eur(9800) })
      expect(after.categories).toEqual([
        { category_id: HOUSEHOLD, amount__from: eur(9800), amount__to: eur(9800) },
      ])
    })

    it('with a fee, the cash side takes the price without it', () => {
      const row = withdrawal()
      const after = bankAmount(row, atm(-10000, 200))
      expect(after).toMatchObject({ amount__from: eur(10200), amount__to: eur(10000) })
      expect(after.categories).toEqual([
        { category_id: HOUSEHOLD, amount__from: eur(10000), amount__to: eur(10000) },
        { category_id: FEES, amount__from: eur(200), amount__to: eur(0) },
      ])
    })

    it('a line of the cash account recorded on it bounds that side', () => {
      const row = withdrawal()
      const [cashLine] = recorded([
        {
          line: csv(5, '2026-11-07 10:00:20', 10000, 'Cash in'),
          account: CASH,
          over: { state: 'joined' },
        },
      ])
      const after = bankAmount(row, atm(-9800, 0), [{ ...cashLine!, transaction_id: row.id }])
      expect(after).toMatchObject({ amount__from: eur(9800), amount__to: eur(10000) })
      expect(after.categories).toEqual([
        { category_id: HOUSEHOLD, amount__from: eur(9800), amount__to: eur(10000) },
      ])
    })
  })

  it("\"Use the bank's amount\" on Joint's line leaves Revolut's side to Revolut's own line staged beside it, ticked or not", () => {
    const row = typedTransfer()
    const out = csv(0, '2026-11-07 15:00:20', -5000, 'To Pavel Joint', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const into = csv(0, '2026-11-07 15:00:30', 4999, 'From Pavel', {
      kind: 'transfer',
      type: 'Transfer',
    })
    for (const outChoice of [null, { ticked: false }]) {
      const { review, units } = commit({
        files: [csvFile(), jointFile],
        lines: [
          staged(CSV_FILE, out, outChoice),
          staged(
            JOINT_FILE,
            into,
            decide({ kind: 'add', transaction_id: row.id, use_bank_amount: true }),
          ),
        ],
        transactions: [row],
        answers: ANSWERED,
      })
      const write = patched(
        row,
        patchOf(units.find((u) => u.refs.includes(refOf(JOINT_FILE, into)))!),
      )
      expect(write).toMatchObject({ amount__from: eur(5000), amount__to: eur(4999) })
      expect(lineOf(review, refOf(JOINT_FILE, into)).preview).toMatchObject({
        amount__from: eur(5000),
        amount__to: eur(4999),
      })
    }
  })

  it('"Use the bank\'s amount" on a transfer into another currency keeps the far side as it is (F2b)', () => {
    const row = expense(-5000, '2026-11-07 15:00:00', {
      account_id__to: IDBANK,
      amount__to: amd(2000000),
      categories: [{ category_id: OWN_MOVES, amount__from: eur(5000), amount__to: amd(2000000) }],
    })
    const line = csv(0, '2026-11-07 15:00:20', -4999, 'Transfer to idbank', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const { units } = commit({
      lines: [
        staged(
          CSV_FILE,
          line,
          decide({ kind: 'add', transaction_id: row.id, use_bank_amount: true }),
        ),
      ],
      transactions: [row],
    })
    const patch = patchOf(only(units))
    expect(patch).not.toHaveProperty('amount__to')
    expect(patched(row, patch)).toMatchObject({ amount__from: eur(4999), amount__to: amd(2000000) })
    expect(patched(row, patch).categories).toEqual([
      { category_id: OWN_MOVES, amount__from: eur(4999), amount__to: amd(2000000) },
    ])
  })

  describe('mutants the earlier tests let live', () => {
    const legs = () => ({
      out: csv(0, '2026-11-07 15:00:20', -5000, 'To Pavel Joint', {
        kind: 'transfer',
        type: 'Transfer',
      }),
      into: csv(0, '2026-11-07 15:00:20', 5000, 'From Pavel', {
        kind: 'transfer',
        type: 'Transfer',
      }),
    })
    const OUT = refOf(CSV_FILE, legs().out)
    const IN = refOf(JOINT_FILE, legs().into)
    const pairOver = (row: Transaction, outChoice: LineChoice | null = null) => ({
      files: [csvFile(), jointFile],
      lines: [staged(CSV_FILE, legs().out, outChoice), staged(JOINT_FILE, legs().into)],
      transactions: [row],
      answers: ANSWERED,
      // A line of Joint's statement is recorded on his transfer already.
      claimed: new Map([[JOINT, new Set([row.id])]]),
    })

    it('M1: a pair never takes a transfer of his that Joint’s statement claims already', () => {
      const row = typedTransfer()
      const { review, units } = commit(pairOver(row))
      expect(lineOf(review, OUT)).toMatchObject({ refs: [OUT, IN], proposal: { action: 'create' } })
      expect(only(units).writes).toEqual([expect.objectContaining({ op: 'create' })])
    })

    it('M2: Pavel’s choice of a transfer Joint’s statement claims takes no second Joint line', () => {
      const row = typedTransfer()
      const { units } = commit(
        pairOver(row, decide({ kind: 'link_transfer', transaction_id: row.id })),
      )
      const onRow = units
        .filter((u) => u.writes.some((w) => w.id === row.id))
        .flatMap((u) => u.records.map((r) => r.account_id))
      expect(onRow).toEqual([REVOLUT])
    })

    it('M4: a one-line transfer into another currency keeps its far side when the line completes', () => {
      const started = '2026-11-07 15:00:20'
      const toIdbank = (cents: number, over: Partial<ParsedLine> = {}) =>
        csv(0, started, cents, 'Transfer to ****5678', {
          kind: 'transfer',
          type: 'Transfer',
          ...over,
        })
      const [row] = recorded([
        {
          line: toIdbank(-5000, { state: 'pending' }),
          account: REVOLUT,
          over: {
            written: {
              amount__from: eur(5000),
              amount__to: amd(2000000),
              transaction_at: moment(started),
            },
          },
        },
      ])
      const t = expense(-5000, started, {
        id: row!.transaction_id!,
        account_id__to: IDBANK,
        amount__to: amd(2000000),
        categories: [{ category_id: OWN_MOVES, amount__from: eur(5000), amount__to: amd(2000000) }],
        transaction_at_source: 'bank',
      })
      const { units } = commit({
        lines: [staged(CSV_FILE, toIdbank(-5200))],
        recorded: [row!],
        linked: linked(t),
      })
      const patch = patchOf(only(units))
      expect(patch).not.toHaveProperty('amount__to')
      expect(patched(t, patch).categories).toEqual([
        { category_id: OWN_MOVES, amount__from: eur(5200), amount__to: amd(2000000) },
      ])
    })

    it('M15: a ticked in leg arriving later previews the write it joins with the out leg', () => {
      const out = pdf(
        0,
        '2026-11-07',
        -5000,
        'To Pavel Joint',
        { kind: 'transfer', balance: eur(40000) },
        { card: null },
      )
      for (const at of ['2026-11-07 15:40:00', '2026-11-07 18:00:00', '2026-11-08 15:00:00']) {
        const row = typedTransfer()
        const into = csv(0, at, 4999, 'From Pavel', { kind: 'transfer', type: 'Transfer' })
        const { review, units } = commit({
          files: [pdfFile(), jointFile],
          lines: [staged(PDF_FILE, out), staged(JOINT_FILE, into, { ticked: true })],
          transactions: [row],
          answers: ANSWERED,
        })
        expect(lineOf(review, refOf(JOINT_FILE, into))).toMatchObject({
          group: 'waits',
          ticked: true,
        })
        const joined = patched(row, patchOf(only(units)))
        expect(lineOf(review, refOf(PDF_FILE, out)).preview).toEqual(joined)
        expect(lineOf(review, refOf(JOINT_FILE, into)).preview).toEqual(joined)
      }
    })
  })
})

describe('planCommit: a fee on money in, on a transfer of Pavel’s (MTKR-327)', () => {
  const patchOf = (unit: CommitUnit) => (unit.writes[0] as { patch: TransactionUpdateInput }).patch
  const jointFile = csvFile({
    id: JOINT_FILE,
    name: 'joint.csv',
    content_hash: 'hash-joint',
    answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
  })
  /** Pavel's transfer of 50.00 € from Revolut EUR to Joint EUR, typed at 15:00, with no category. */
  const typedTransfer = () =>
    expense(-5000, '2026-11-07 15:00:00', {
      account_id__to: JOINT,
      categories: [{ category_id: null, amount__from: eur(5000), amount__to: eur(5000) }],
    })
  /** Joint's line: 50.00 € sent, a 0.20 € fee taken on the way, 49.80 € arrived. */
  const into = csv(0, '2026-11-07 15:00:30', 5000, 'From Pavel', {
    kind: 'transfer',
    type: 'Transfer',
    fee: eur(20),
  })
  const shaped = [
    { category_id: null, amount__from: eur(4980), amount__to: eur(4980) },
    { category_id: FEES, amount__from: eur(20), amount__to: eur(0) },
  ]

  it('MATCH-07.11 the fee goes into its part on the transfer, as the review shows it', () => {
    const row = typedTransfer()
    const { review, units } = commit({
      files: [csvFile(), jointFile],
      lines: [staged(JOINT_FILE, into)],
      transactions: [row],
      answers: ANSWERED,
    })
    const write = patched(row, patchOf(only(units)))
    expect(write).toMatchObject({ amount__from: eur(5000), amount__to: eur(4980) })
    expect(write.categories).toEqual(shaped)
    expect(lineOf(review, refOf(JOINT_FILE, into)).preview).toEqual(write)
  })

  it('MATCH-07.11 MATCH-10.9 with Revolut’s own line in the same Import, the one write holds both lines’ sides and the fee part, as each line previews it', () => {
    const row = typedTransfer()
    const out = csv(0, '2026-11-07 15:00:20', -5000, 'To Pavel Joint', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const { review, units } = commit({
      files: [csvFile(), jointFile],
      lines: [staged(CSV_FILE, out), staged(JOINT_FILE, into)],
      transactions: [row],
      answers: ANSWERED,
    })
    expect([...only(units).refs].sort()).toEqual(
      [refOf(CSV_FILE, out), refOf(JOINT_FILE, into)].sort(),
    )
    const write = patched(row, patchOf(only(units)))
    expect(write).toMatchObject({ amount__from: eur(5000), amount__to: eur(4980) })
    expect(write.categories).toEqual(shaped)
    expect(lineOf(review, refOf(CSV_FILE, out)).preview).toEqual(write)
    expect(lineOf(review, refOf(JOINT_FILE, into)).preview).toEqual(write)
  })

  it('STAGE-08.17 MATCH-07.11 while the fee question is open the line is not imported', () => {
    const row = typedTransfer()
    const { review, units } = commit({
      files: [csvFile(), jointFile],
      lines: [staged(JOINT_FILE, into, { ticked: true })],
      transactions: [row],
      answers: NO_FEE_CATEGORY,
    })
    expect(lineOf(review, refOf(JOINT_FILE, into))).toMatchObject({
      group: 'waits',
      missing: ['fee_category'],
      locked: true,
    })
    expect(units).toEqual([])
  })
})
