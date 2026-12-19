import { describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { CategoryPart, ImportLine, Transaction } from '@/db/types'
import {
  CASH,
  expense,
  FOOD,
  GROCERIES,
  HOUSEHOLD,
  REVOLUT,
} from '@/import/__tests__/reviewFixtures'
import { tagResolver } from '../../reviewSetup'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { importLineId, importTransactionId } from '../../keys'
import type { DecisionRecord, ParsedLine, StagedFile, StagedLine, WrittenFields } from '../../types'
import { keyMoneyLover, mlLineKey } from '../keys'
import {
  earlierForms,
  editedCandidates,
  editedPairs,
  missingLines,
  missingOutcome,
  missingWindow,
  olderExports,
  seenOutcome,
  type MlFresh,
} from '../reimport'
import { MONEYLOVER_SOURCE } from '../types'
import { eur, ML_FILE, mlFile, mlLine, mlRecorded, mlStaged } from './mlFixtures'

// Re-import (moneylover design §8, R1–R18, O5): one test per row of the build plan's Task 13 table,
// then the review's deferred items (D1, D3, D6 of Task 6's review) and two devices with different
// histories meeting at the next import. Every value is made up.

const same = (id: ShortId) => id
const CARD_FILE = asUuid('0194a000-0000-7000-8000-0000000000b2')
const OLD_FILE = asUuid('0194a000-0000-7000-8000-0000000000b3')

const part = (category_id: ShortId | null, cents: number): CategoryPart => ({
  category_id,
  amount__from: eur(cents),
  amount__to: eur(cents),
})

/** A row of the app on `account` (Cash by default) of `cents` (negative), with a note and one category. */
function row(
  cents: number,
  note: string | null,
  category: ShortId = GROCERIES,
  over: Partial<Transaction> = {},
  day = '2026-11-04',
): Transaction {
  return expense(cents, `${day} 12:00:00`, {
    account_id__from: CASH,
    description__user: note,
    categories: [part(category, Math.abs(cents))],
    ...over,
  })
}

/** A MoneyLover row of Wallet on `date`, `cents` (signed), its note and category. */
function ml(
  date: string,
  cents: number,
  note: string,
  category = 'Meals',
  over: Partial<Omit<ParsedLine, 'ml'>> = {},
) {
  const ml = { category, transfer: null, transfer_category: false, adjustment: false }
  return mlLine({ date, amount: eur(cents), text: note, ml, ...over })
}

/** The line `line` was recorded as under `account` (Cash by default), its `raw` the row as last seen. */
function recordedOf(line: ParsedLine, over: Partial<ImportLine> = {}): ImportLine {
  const account = over.account_id ?? CASH
  const line_key = mlLineKey(line)
  const occurrence = over.occurrence ?? 1
  return mlRecorded({
    id: importLineId(MONEYLOVER_SOURCE, account, line_key, occurrence),
    date: line.date!,
    account,
    line_key,
    occurrence,
    raw: { ...line.raw },
    text_match: line.text.toLowerCase(),
    ...over,
  })
}

/** One record of a line's decision log: what was proposed, and what was chosen. */
function record(
  reason: DecisionRecord['proposed']['reason'],
  outcome: DecisionRecord['chosen']['outcome'],
  over: Partial<DecisionRecord> = {},
): DecisionRecord {
  return {
    at: '2026-11-21T10:00:00.000Z',
    proposed: { outcome: 'wait', reason, candidates: [], guesses: [] },
    chosen: { outcome, transaction_id: null, by: 'pavel' },
    ...over,
  }
}

const fresh = (staged: StagedLine, account: ShortId = CASH): MlFresh => ({
  ref: staged.ref,
  line: staged.line,
  account,
})

/** An export of the rows `lines` (each a staged line of `file`). */
function exportOf(lines: ParsedLine[], file: StagedFile = mlFile()): { file: StagedFile; staged: StagedLine[] } {
  return {
    file,
    staged: lines.map((l, i) => mlStaged(file.id, { ...l, position: i + 1 })),
  }
}

describe('Task 13 decision table: a row seen before', () => {
  it('MLOVER-03.3 a row seen before and unchanged writes nothing, and his edit since stands (R1)', () => {
    const line = ml('2026-11-04', -1250, 'Lunch')
    const t = row(-1250, 'Dinner with Ann')
    const recorded = recordedOf(line, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Lunch', categories: [part(GROCERIES, 1250)] },
    })
    expect(seenOutcome(line, recorded, t, same, null)).toEqual({ kind: 'unchanged' })
  })

  it('MLOVER-06.3 a changed note the row still holds is updated (R2)', () => {
    const was = ml('2026-11-04', -1250, 'Lunch')
    const t = row(-1250, 'Lunch')
    const recorded = recordedOf(was, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Lunch' },
    })
    const now = ml('2026-11-04', -1250, 'Lunch with Ann')
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'note', holds: true, wrote: true })
  })

  it('MLOVER-06.3 a changed note against a note he edited since: his stands (R3)', () => {
    const was = ml('2026-11-04', -1250, 'Lunch')
    const t = row(-1250, 'Team lunch')
    const recorded = recordedOf(was, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Lunch' },
    })
    const now = ml('2026-11-04', -1250, 'Lunch with Ann')
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'note', holds: false, wrote: true })
  })

  it('MLOVER-06.3 a changed note where the line wrote none goes as on a first import (R4)', () => {
    const was = ml('2026-11-04', -1250, 'Lunch')
    const t = row(-1250, 'Bread and milk', GROCERIES, { account_id__from: REVOLUT })
    const recorded = recordedOf(was, {
      account_id: REVOLUT,
      state: 'joined',
      transaction_id: t.id,
      written: { leg: REVOLUT }, // W3: his note stayed
    })
    const now = ml('2026-11-04', -1250, 'Lunch with Ann')
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'note', holds: true, wrote: false })
  })

  it('MLOVER-06.3 a changed category whose parts the row still holds is rewritten (R5)', () => {
    const was = ml('2026-11-04', -1250, 'Lunch', 'Meals')
    const t = row(-1250, 'Lunch', GROCERIES)
    const recorded = recordedOf(was, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Lunch', categories: [part(GROCERIES, 1250)] },
    })
    const now = ml('2026-11-04', -1250, 'Lunch', 'Home')
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'category', holds: true, wrote: true })
  })

  it('MLOVER-06.3 a changed category whose parts he edited since: they wait (R6)', () => {
    const was = ml('2026-11-04', -1250, 'Lunch', 'Meals')
    const t = row(-1250, 'Lunch', HOUSEHOLD) // he moved it to Household
    const recorded = recordedOf(was, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Lunch', categories: [part(GROCERIES, 1250)] },
    })
    const now = ml('2026-11-04', -1250, 'Lunch', 'Home')
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'category', holds: false, wrote: true })
  })

  it('MLOVER-06.3 a changed category where the line wrote none is offered as before (R7)', () => {
    const was = ml('2026-11-04', -1250, 'Lunch', 'Meals')
    const t = row(-1250, 'Lunch', GROCERIES, { account_id__from: REVOLUT })
    const recorded = recordedOf(was, {
      account_id: REVOLUT,
      state: 'joined',
      transaction_id: t.id,
      written: { leg: REVOLUT, description__user: 'Lunch' }, // W5: offered, not written
    })
    const now = ml('2026-11-04', -1250, 'Lunch', 'Home')
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'category', holds: true, wrote: false })
  })

  it('MLOVER-03.3 a row seen before whose row he deleted is not offered again (R9)', () => {
    const line = ml('2026-11-04', -1250, 'Lunch')
    const t = row(-1250, 'Lunch', GROCERIES, { deleted_at_utc: new Date('2026-11-12T09:00:00.000Z') })
    const recorded = recordedOf(line, { transaction_id: t.id, written: { leg: CASH, description__user: 'Lunch' } })
    expect(seenOutcome(line, recorded, null, same, null)).toEqual({ kind: 'row_deleted' })
    expect(seenOutcome(line, recorded, t, same, null)).toEqual({ kind: 'row_deleted' })
  })

  it('MLOVER-03.3 a row recorded as ignored is seen as ignored earlier (R10)', () => {
    const line = ml('2026-11-04', -900, 'Snack')
    const recorded = recordedOf(line, { state: 'skipped', transaction_id: null })
    expect(seenOutcome(line, recorded, null, same, null)).toEqual({ kind: 'ignored_before' })
    // Its note changed in MoneyLover: still ignored earlier.
    const now = ml('2026-11-04', -900, 'Snack bar')
    expect(seenOutcome(now, recorded, null, same, null)).toEqual({ kind: 'ignored_before' })
  })

  it('MLOVER-06.5 a changed category whose written category was merged since still holds', () => {
    const SNACKS = asShortId('catSnacks001')
    const was = ml('2026-11-04', -1250, 'Crisps', 'Snacks')
    const t = row(-1250, 'Crisps', FOOD) // the merge rewrote the part to Food
    const recorded = recordedOf(was, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Crisps', categories: [part(SNACKS, 1250)] },
    })
    const resolve = tagResolver([
      { id: SNACKS, merged_into_id: FOOD, deleted_at_utc: new Date('2026-11-12T10:00:00.000Z') },
      { id: FOOD, merged_into_id: null, deleted_at_utc: null },
    ])
    const now = ml('2026-11-04', -1250, 'Crisps', 'Drinks')
    expect(seenOutcome(now, recorded, t, resolve, null)).toEqual({ kind: 'category', holds: true, wrote: true })
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'category', holds: false, wrote: true })
  })
})

describe('Task 13 decision table: rows edited in MoneyLover (R8)', () => {
  it("MLOVER-03.5 an Add row's amount changed (12.40 → 14.20) is paired with its old line", () => {
    const old = recordedOf(ml('2026-11-04', -1240, 'Lunch'))
    const { staged } = exportOf([ml('2026-11-04', -1420, 'Lunch')])
    expect(editedPairs([fresh(staged[0]!)], [old])).toEqual(new Map([[staged[0]!.ref, old]]))
  })

  it('MLOVER-03.5 two new lines that fit one missing line pair with none', () => {
    const old = recordedOf(ml('2026-11-04', -1240, 'Lunch'))
    const { staged } = exportOf([ml('2026-11-04', -1420, 'Lunch'), ml('2026-11-04', -1500, 'Lunch')])
    const lines = staged.map((s) => fresh(s))
    expect(editedPairs(lines, [old]).size).toBe(0)
    // Both wait: each lists the old line.
    expect(editedCandidates(lines, [old])).toEqual(
      new Map([
        [staged[0]!.ref, [old]],
        [staged[1]!.ref, [old]],
      ]),
    )
  })

  it('MLOVER-03.7 a row moved to an account mapped to another app account pairs with no old line (R8a)', () => {
    // Kept on Wallet (Cash) in MoneyLover, now on Card, which maps to Revolut EUR.
    const old = recordedOf(ml('2026-11-04', -2000, 'Shoes'))
    const { staged } = exportOf([ml('2026-11-04', -2000, 'Shoes', 'Meals', { product: 'Card' })])
    expect(editedPairs([fresh(staged[0]!, REVOLUT)], [old]).size).toBe(0)
    // On the same app account, a row moved between two MoneyLover accounts is no edit either.
    expect(editedPairs([fresh(staged[0]!, CASH)], [old]).size).toBe(0)
    // Nor is a row of the same MoneyLover account recorded under another app account.
    const { staged: wallet } = exportOf([ml('2026-11-04', -2100, 'Shoes')])
    expect(editedPairs([fresh(wallet[0]!, REVOLUT)], [old]).size).toBe(0)
    expect(editedPairs([fresh(wallet[0]!, CASH)], [old]).size).toBe(1)
  })
})

describe('Task 13 decision table: missing lines', () => {
  it('MLOVER-03.4 a missing line that augmented stays, nothing asked (R13)', () => {
    const t = row(-1250, 'Lunch', GROCERIES, { account_id__from: REVOLUT })
    const line = recordedOf(ml('2026-11-04', -1250, 'Lunch'), {
      account_id: REVOLUT,
      state: 'joined',
      transaction_id: t.id,
    })
    expect(missingOutcome(line, t, [])).toEqual({ kind: 'stays' })
  })

  it('MLOVER-03.4 a missing line that made its row, which no statement line holds, asks (R14)', () => {
    const t = row(-800, 'Market')
    const line = recordedOf(ml('2026-11-04', -800, 'Market'), { transaction_id: t.id })
    expect(missingOutcome(line, t, [])).toEqual({ kind: 'ask' })
  })

  it('MLOVER-03.4 a missing line whose log keeps "Keep it" is not asked again (R14)', () => {
    const t = row(-800, 'Market')
    const line = recordedOf(ml('2026-11-04', -800, 'Market'), {
      transaction_id: t.id,
      decision: { records: [record('ml_missing', 'record')] },
    })
    expect(missingOutcome(line, t, [])).toEqual({ kind: 'kept' })
  })

  it('MLOVER-03.6 a missing Add row that a statement line now holds stays, nothing asked (R14, O5)', () => {
    const t = row(-800, 'Market')
    const line = recordedOf(ml('2026-11-04', -800, 'Market'), { transaction_id: t.id })
    const bank = mlRecorded({ source: 'revolut-csv', state: 'joined', transaction_id: t.id, account: CASH })
    expect(missingOutcome(line, t, [bank])).toEqual({ kind: 'stays' })
  })

  it('MLOVER-03.4 an export older than the newest recorded line of its accounts judges nothing missing (R16)', () => {
    const { file, staged } = exportOf([ml('2026-11-01', -300, 'Bus'), ml('2026-11-10', -400, 'Tram')])
    const gone = recordedOf(ml('2026-11-05', -500, 'Coffee'))
    const newest = recordedOf(ml('2026-11-20', -600, 'Lunch'))
    const missing = missingWindow([file], staged, [gone, newest])
    expect(missing(gone)).toBe(false)
    expect(olderExports([file], staged, [gone, newest])).toEqual(new Set([file.id]))
    // Without the newer line the same export judges it missing.
    expect(missingWindow([file], staged, [gone])(gone)).toBe(true)
    expect(olderExports([file], staged, [gone]).size).toBe(0)
  })

  it("MLOVER-03.4 an export of Wallet only judges only Wallet's lines within its dates (R17)", () => {
    const { file, staged } = exportOf([ml('2026-11-01', -300, 'Bus'), ml('2026-11-10', -400, 'Tram')])
    const card = (date: string) =>
      recordedOf(ml(date, -500, 'Coffee', 'Meals', { product: 'Card' }), { account_id: REVOLUT })
    const within = recordedOf(ml('2026-11-05', -500, 'Coffee'))
    const before = recordedOf(ml('2026-10-20', -500, 'Coffee'))
    const cardWithin = card('2026-11-05')
    const cardLater = card('2026-11-20') // another account's newer line makes it no older
    const recorded = [within, before, cardWithin, cardLater]
    const missing = missingWindow([file], staged, recorded)
    expect(recorded.map(missing)).toEqual([true, false, false, false])
  })

  it('MLOVER-03.4 of two lines one row got from two devices, the one this export lacks is missing (R18)', () => {
    // Device A recorded Tram at 1; device B, which also had a Bus since deleted, at 2.
    const tram = ml('2026-11-04', -250, 'Tram')
    const { file, staged } = exportOf([tram, ml('2026-11-06', -300, 'Coffee')])
    const keys = (lines: ImportLine[]) =>
      keyMoneyLover(
        staged.map((s) => ({ ref: s.ref, account_id: CASH, line: s.line, file_order: s.line.position })),
        lines,
      )
    for (const state of ['imported', 'joined'] as const) {
      const rowA = row(-250, 'Tram')
      const rowB = row(-250, 'Tram')
      const a = recordedOf(tram, { state, transaction_id: rowA.id, occurrence: 1 })
      const b = recordedOf(tram, { state, transaction_id: rowB.id, occurrence: 2 })
      const coffee = recordedOf(ml('2026-11-06', -300, 'Coffee'))
      const recorded = [a, b, coffee]
      const k = keys(recorded)
      expect(k.keyed.get(staged[0]!.ref)!.recorded).toBe(a)
      const missing = missingLines(k, recorded, missingWindow([file], staged, recorded))
      expect(missing).toEqual([b])
      expect(missingOutcome(b, rowB, [])).toEqual({ kind: state === 'imported' ? 'ask' : 'stays' })
    }
  })
})

describe('the calls made beside the table', () => {
  it('MLOVER-03.3 a changed account, event, Exclude Report or ID changes nothing (R1)', () => {
    const was = ml('2026-11-04', -1250, 'Lunch')
    const t = row(-1250, 'Lunch')
    const recorded = recordedOf(was, { transaction_id: t.id, written: { leg: CASH, description__user: 'Lunch' } })
    const now = ml('2026-11-04', -1250, 'Lunch', 'Meals', {
      product: 'Pocket money',
      raw: { ...was.raw, ID: '917', Account: 'Pocket money', Event: 'Trip', 'Exclude Report': 'True' },
    })
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'unchanged' })
  })

  it("MLOVER-03.3 MoneyLover's transfer wording is no note: a changed one changes nothing", () => {
    const was = ml('2026-11-04', -5000, 'Send to Card', 'Money out')
    const t = row(-5000, null)
    const recorded = recordedOf(was, { transaction_id: t.id, written: { leg: CASH } })
    const now = ml('2026-11-04', -5000, ' send to Savings ', 'Money out')
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'unchanged' })
  })

  it('MLOVER-06.3 a changed note and category are both told', () => {
    const was = ml('2026-11-04', -1250, 'Lunch', 'Meals')
    const t = row(-1250, 'Team lunch', GROCERIES)
    const recorded = recordedOf(was, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Lunch', categories: [part(GROCERIES, 1250)] },
    })
    const now = ml('2026-11-04', -1250, 'Lunch with Ann', 'Home')
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({
      kind: 'note_and_category',
      note: { holds: false, wrote: true },
      category: { holds: true, wrote: true },
    })
  })

  it("MLOVER-06.3 the bank's fee part is left out of whether the parts hold", () => {
    const was = ml('2026-11-04', -1250, 'Lunch', 'Meals')
    const FEES = asShortId('catBankFees1')
    const t = row(-1300, 'Lunch', GROCERIES, {
      account_id__from: REVOLUT,
      categories: [part(GROCERIES, 1250), part(FEES, 50)],
    })
    const recorded = recordedOf(was, {
      account_id: REVOLUT,
      state: 'joined',
      transaction_id: t.id,
      written: { leg: REVOLUT, categories: [part(GROCERIES, 1250)] },
    })
    const now = ml('2026-11-04', -1250, 'Lunch', 'Home')
    const fee = part(FEES, 50)
    expect(seenOutcome(now, recorded, t, same, fee)).toEqual({ kind: 'category', holds: true, wrote: true })
    expect(seenOutcome(now, recorded, t, same, null)).toEqual({ kind: 'category', holds: false, wrote: true })
  })

  it('MLOVER-03.4 an older export changes nothing on a row seen before (R16)', () => {
    const was = ml('2026-11-04', -1250, 'Lunch with Ann')
    const t = row(-1250, 'Lunch with Ann')
    const recorded = recordedOf(was, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Lunch with Ann' },
    })
    const then = ml('2026-11-04', -1250, 'Lunch') // what an older export still says
    expect(seenOutcome(then, recorded, t, same, null, true)).toEqual({ kind: 'unchanged' })
    expect(seenOutcome(then, recorded, t, same, null)).toEqual({ kind: 'note', holds: true, wrote: true })
  })

  it('MLOVER-03.4 a missing line whose row is gone already stays, nothing asked', () => {
    const line = recordedOf(ml('2026-11-04', -800, 'Market'), {
      decision: { records: [record('ml_missing', 'delete')] },
    })
    expect(missingOutcome(line, null, [])).toEqual({ kind: 'stays' })
    const t = row(-800, 'Market', GROCERIES, { deleted_at_utc: new Date('2026-11-21T10:00:00.000Z') })
    expect(missingOutcome(line, t, [])).toEqual({ kind: 'stays' })
  })

  it('MLOVER-03.4 a missing Add line whose row a line still in the export holds stays, nothing asked', () => {
    // Wallet → Card made one transfer from its two rows; the export lost the send row only.
    const t = row(-5000, null, GROCERIES, { account_id__to: REVOLUT })
    const send = recordedOf(ml('2026-11-04', -5000, 'Send to Card', 'Money out'), { transaction_id: t.id })
    const receive = recordedOf(
      ml('2026-11-04', 5000, 'Received from Wallet', 'Money in', { product: 'Card' }),
      { account_id: REVOLUT, transaction_id: t.id },
    )
    expect(missingOutcome(send, t, [], [receive])).toEqual({ kind: 'stays' })
    expect(missingOutcome(send, t, [])).toEqual({ kind: 'ask' })
    // A line holding another row, a replaced one, a tombstone, or the line itself holds nothing here.
    const coffee = recordedOf(ml('2026-11-06', -300, 'Coffee'), { transaction_id: row(-300, 'Coffee').id })
    const replaced = { ...receive, state: 'replaced' as const, replaced_by: coffee.id }
    const gone = { ...receive, deleted_at_utc: new Date('2026-11-21T10:00:00.000Z') }
    expect(missingOutcome(send, t, [], [coffee, replaced, gone, send])).toEqual({ kind: 'ask' })
    // A line covering the row (M10) holds it.
    const covering = recordedOf(ml('2026-11-04', -7000, 'Shop', 'Meals', { product: 'Card' }), {
      account_id: REVOLUT,
      state: 'joined',
      transaction_id: coffee.transaction_id,
      written: { leg: REVOLUT, covers: [{ transaction_id: t.id, leg: CASH, written: {} }] },
    })
    expect(missingOutcome(send, t, [], [covering])).toEqual({ kind: 'stays' })
  })

  it('MLOVER-03.4 a missing line that was ignored stays, nothing asked', () => {
    const line = recordedOf(ml('2026-11-04', -900, 'Snack'), { state: 'skipped', transaction_id: null })
    expect(missingOutcome(line, null, [])).toEqual({ kind: 'stays' })
  })

  it('MLOVER-03.4 "Keep it" taken back by an Undo is asked again', () => {
    const t = row(-800, 'Market')
    const line = recordedOf(ml('2026-11-04', -800, 'Market'), {
      transaction_id: t.id,
      decision: { records: [record('ml_missing', 'record', { undone_at: '2026-11-21T11:00:00.000Z' })] },
    })
    expect(missingOutcome(line, t, [])).toEqual({ kind: 'ask' })
  })

  it("MLOVER-03.6 another MoneyLover line or a deleted statement line on the row is no bank's hold", () => {
    const t = row(-800, 'Market')
    const line = recordedOf(ml('2026-11-04', -800, 'Market'), { transaction_id: t.id })
    const other = mlRecorded({ state: 'joined', transaction_id: t.id, account: CASH })
    const gone = mlRecorded({
      source: 'revolut-csv',
      state: 'joined',
      transaction_id: t.id,
      account: CASH,
      deleted_at_utc: new Date('2026-11-21T10:00:00.000Z'),
    })
    expect(missingOutcome(line, t, [other, gone])).toEqual({ kind: 'ask' })
  })

  it('MLOVER-03.5 a row moved to another day keeps its amount and is paired too', () => {
    const old = recordedOf(ml('2026-11-04', -1240, 'Lunch'))
    const { staged } = exportOf([ml('2026-11-05', -1240, 'Lunch')])
    expect(editedPairs([fresh(staged[0]!)], [old])).toEqual(new Map([[staged[0]!.ref, old]]))
  })

  it('MLOVER-03.5 a row whose date and amount both changed, or whose note changed with them, is no edit', () => {
    const old = recordedOf(ml('2026-11-04', -1240, 'Lunch'))
    const { staged } = exportOf([
      ml('2026-11-05', -1420, 'Lunch'),
      ml('2026-11-04', -1420, 'Lunch at work'),
      ml('2026-11-04', -1420, 'Lunch', 'Home'),
      ml('2026-11-04', -1420, 'Lunch', 'Meals', { raw: { ...ml('2026-11-04', -1420, 'Lunch').raw, Event: 'Trip' } }),
    ])
    expect(editedCandidates(staged.map((s) => fresh(s)), [old]).size).toBe(0)
  })

  it('MLOVER-03.5 one new line that fits two missing lines pairs with none', () => {
    const a = recordedOf(ml('2026-11-04', -1240, 'Lunch'))
    const b = recordedOf(ml('2026-11-06', -1420, 'Lunch'))
    const { staged } = exportOf([ml('2026-11-04', -1420, 'Lunch')])
    expect(editedPairs([fresh(staged[0]!)], [a, b]).size).toBe(0)
    expect(editedCandidates([fresh(staged[0]!)], [b, a]).get(staged[0]!.ref)).toEqual(
      [a, b].sort((x, y) => (x.id < y.id ? -1 : 1)),
    )
  })

  it('MLOVER-03.8 a missing line recorded as ignored pairs with its edit, which stays ignored (R8b)', () => {
    const old = recordedOf(ml('2026-11-04', -900, 'Snack'), { state: 'skipped', transaction_id: null })
    const { staged } = exportOf([ml('2026-11-04', -950, 'Snack')])
    expect(editedPairs([fresh(staged[0]!)], [old])).toEqual(new Map([[staged[0]!.ref, old]]))
  })

  it('MLOVER-03.5 the pairs do not depend on the order of the lines', () => {
    const rnd = seededRandom(13)
    const cases = distinctCases()
    const notes = ['Bus', 'Tram', 'bus']
    const days = ['2026-11-04', '2026-11-05']
    const amounts = [-250, -270, -300]
    let paired = 0
    for (let n = 0; n < 300; n++) {
      const missing = Array.from({ length: rnd.int(0, 4) }, (_, i) =>
        recordedOf(ml(rnd.pick(days), rnd.pick(amounts), rnd.pick(notes)), { occurrence: i + 1 }),
      )
      const { staged } = exportOf(
        Array.from({ length: rnd.int(1, 4) }, () => ml(rnd.pick(days), rnd.pick(amounts), rnd.pick(notes))),
      )
      const lines = staged.map((s) => fresh(s))
      cases.add(JSON.stringify([missing.map((m) => [m.line_key, m.raw.Note]), lines.map((l) => [mlLineKey(l.line), l.line.text])]))
      const pairs = editedPairs(lines, missing)
      expect(editedPairs(rnd.shuffle(lines), rnd.shuffle(missing))).toEqual(pairs)
      // One to one, both ways.
      expect(new Set([...pairs.values()].map((m) => m.id)).size).toBe(pairs.size)
      paired += pairs.size
    }
    expect(cases.count).toBeGreaterThan(250)
    expect(paired).toBeGreaterThan(30)
  })
})

describe("Task 6 review's deferred items", () => {
  it('MLOVER-03.5 a replaced line under a key no row meets is never missing (D1)', () => {
    // Bus −2.50 was edited to −2.70 in MoneyLover; its old line is replaced by the new one.
    const now = ml('2026-11-04', -270, 'Bus')
    const t = row(-270, 'Bus')
    const replacer = recordedOf(now, { transaction_id: t.id })
    const old = recordedOf(ml('2026-11-04', -250, 'Bus'), {
      state: 'replaced',
      replaced_by: replacer.id,
      transaction_id: t.id,
    })
    const { file, staged } = exportOf([now, ml('2026-11-06', -300, 'Coffee')])
    const recorded = [old, replacer]
    const inWindow = missingWindow([file], staged, recorded)
    expect(inWindow(old)).toBe(false)
    const keys = keyMoneyLover(
      staged.map((s) => ({ ref: s.ref, account_id: CASH, line: s.line, file_order: s.line.position })),
      recorded,
    )
    expect(missingLines(keys, recorded, inWindow)).toEqual([])
    // Its replacer, missing in turn, is missing.
    const { staged: without } = exportOf([ml('2026-11-06', -300, 'Coffee')], file)
    expect(missingWindow([file], without, recorded)(replacer)).toBe(false) // out of the export's dates
    const wide = exportOf([ml('2026-11-01', -100, 'Gum'), ml('2026-11-06', -300, 'Coffee')], file)
    expect(missingWindow([file], wide.staged, recorded)(replacer)).toBe(true)
    expect(missingWindow([file], wide.staged, recorded)(old)).toBe(false)
  })

  it('MLOVER-03.3 MLOVER-03.4 a row back in MoneyLover after its R14 delete is offered again (D3)', () => {
    const line = ml('2026-11-04', -800, 'Market')
    const t = row(-800, 'Market', GROCERIES, { deleted_at_utc: new Date('2026-11-21T10:00:00.000Z') })
    const created = record(null, 'create', { at: '2026-11-10T10:00:00.000Z', chosen: { outcome: 'create', transaction_id: t.id, by: 'app' } })
    const deleted = record('ml_missing', 'delete')
    const recorded = recordedOf(line, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: 'Market' },
      decision: { records: [created, deleted] },
    })
    expect(seenOutcome(line, recorded, null, same, null)).toEqual({ kind: 'readded' })
    expect(seenOutcome(line, recorded, t, same, null)).toEqual({ kind: 'readded' })
    // An older export still holding it is no re-add.
    expect(seenOutcome(line, recorded, null, same, null, true)).toEqual({ kind: 'row_deleted' })
    // The delete taken back by an Undo: R9 as for any row deleted since.
    const undone = recordedOf(line, {
      transaction_id: t.id,
      decision: { records: [created, { ...deleted, undone_at: '2026-11-21T11:00:00.000Z' }] },
    })
    expect(seenOutcome(line, undone, null, same, null)).toEqual({ kind: 'row_deleted' })
    // Re-added, then deleted by him: his delete stands (R9).
    const again = recordedOf(line, {
      transaction_id: t.id,
      decision: { records: [created, deleted, record(null, 'create', { at: '2026-11-25T10:00:00.000Z' })] },
    })
    expect(seenOutcome(line, again, null, same, null)).toEqual({ kind: 'row_deleted' })
  })

  it('MLOVER-03.5 an export older than an R8 edit adds no second row: its old form is seen before (D6)', () => {
    // Wallet's Bus −2.50 on 4 Nov was edited to −2.70; the newer export also held Coffee on 12 Nov.
    const bus = ml('2026-11-04', -250, 'Bus')
    const t = row(-270, 'Bus')
    const replacer = recordedOf(ml('2026-11-04', -270, 'Bus'), { transaction_id: t.id })
    const old = recordedOf(bus, { state: 'replaced', replaced_by: replacer.id, transaction_id: t.id })
    const coffee = recordedOf(ml('2026-11-12', -300, 'Coffee'))
    const recorded = [old, replacer, coffee]
    const keyed = (staged: StagedLine[]) =>
      keyMoneyLover(
        staged.map((s) => ({ ref: s.ref, account_id: CASH, line: s.line, file_order: s.line.position })),
        recorded,
      )

    // The older export: Bus still −2.50, no Coffee yet.
    const older = exportOf([ml('2026-11-01', -100, 'Gum'), bus])
    const k = keyed(older.staged)
    const busRef = older.staged[1]!.ref
    expect(k.keyed.get(busRef)!.recorded).toBeNull() // it comes new (`keyMoneyLover`)
    expect(olderExports([older.file], older.staged, recorded)).toEqual(new Set([older.file.id]))
    const inWindow = missingWindow([older.file], older.staged, recorded)
    expect(missingLines(k, recorded, inWindow)).toEqual([]) // R16: nothing missing, so R8 pairs nothing
    const news = older.staged.filter((s) => k.keyed.get(s.ref)!.recorded === null).map((s) => fresh(s))
    expect(earlierForms(news, recorded)).toEqual(new Map([[busRef, old]]))

    // A newer export where Bus is back at −2.50 (edited back): R8 pairs it with its replacer.
    const back = exportOf([bus, ml('2026-11-12', -300, 'Coffee')], mlFile({ id: CARD_FILE }))
    const kb = keyed(back.staged)
    expect(olderExports([back.file], back.staged, recorded).size).toBe(0)
    const missing = missingLines(kb, recorded, missingWindow([back.file], back.staged, recorded))
    expect(missing).toEqual([replacer])
    const backNews = back.staged.filter((s) => kb.keyed.get(s.ref)!.recorded === null).map((s) => fresh(s))
    expect(editedPairs(backNews, missing)).toEqual(new Map([[back.staged[0]!.ref, replacer]]))
  })

  it('MLOVER-03.5 a new row of a replaced line\'s content beside its replacer is new, not seen', () => {
    // Bus −2.50 → −2.70 earlier; now MoneyLover holds −2.70 and a new Bus −2.50 too.
    const bus = ml('2026-11-04', -250, 'Bus')
    const t = row(-270, 'Bus')
    const replacer = recordedOf(ml('2026-11-04', -270, 'Bus'), { transaction_id: t.id })
    const old = recordedOf(bus, { state: 'replaced', replaced_by: replacer.id, transaction_id: t.id })
    const recorded = [old, replacer]
    const { file, staged } = exportOf([ml('2026-11-04', -270, 'Bus'), bus])
    const k = keyMoneyLover(
      staged.map((s) => ({ ref: s.ref, account_id: CASH, line: s.line, file_order: s.line.position })),
      recorded,
    )
    expect(olderExports([file], staged, recorded).size).toBe(0)
    expect(missingLines(k, recorded, missingWindow([file], staged, recorded))).toEqual([])
    expect(k.keyed.get(staged[1]!.ref)!.recorded).toBeNull() // new: R8 has nothing to pair it with
  })
})

describe('which export judges a line missing', () => {
  it('MLOVER-03.4 a line an Import of the same export took is not missing, and its date counts', () => {
    // The export held Gum (1 Nov), Coffee (6 Nov) and Lunch (10 Nov); an Import took Gum and Lunch,
    // Coffee waits. Tea (4 Nov) was deleted in MoneyLover.
    const gum = recordedOf(ml('2026-11-01', -100, 'Gum'))
    const lunch = recordedOf(ml('2026-11-10', -1250, 'Lunch'))
    const tea = recordedOf(ml('2026-11-04', -200, 'Tea'))
    const file = mlFile({ left_lines: [gum.id, lunch.id] })
    const staged = [mlStaged(file.id, { ...ml('2026-11-06', -300, 'Coffee'), position: 2 })]
    const missing = missingWindow([file], staged, [gum, lunch, tea])
    expect([gum, lunch, tea].map(missing)).toEqual([false, false, true])
    // Without its left lines the export would end before Lunch's day and read as older (R16).
    expect(missingWindow([mlFile()], staged, [gum, lunch, tea])(tea)).toBe(false)
  })

  it('MLOVER-03.4 the newest export holding an account judges its lines', () => {
    const tea = recordedOf(ml('2026-11-04', -200, 'Tea'))
    const gum = recordedOf(ml('2026-11-01', -100, 'Gum'))
    // The older export still holds Tea (an Import took it); the newer one does not.
    const older = mlFile({ id: OLD_FILE, added_at: new Date('2026-11-18T09:00:00.000Z'), left_lines: [tea.id] })
    const newer = mlFile({ id: ML_FILE, added_at: new Date('2026-11-20T09:00:00.000Z') })
    const staged = [
      mlStaged(newer.id, { ...ml('2026-11-01', -100, 'Gum'), position: 1 }),
      mlStaged(newer.id, { ...ml('2026-11-10', -300, 'Coffee'), position: 2 }),
    ]
    expect(missingWindow([older, newer], staged, [tea, gum])(tea)).toBe(true)
    // With the two swapped in time, the export holding Tea judges it.
    const swapped = { ...older, added_at: new Date('2026-11-22T09:00:00.000Z') }
    expect(missingWindow([swapped, newer], staged, [tea, gum])(tea)).toBe(false)
  })

  it('MLOVER-03.4 a bank file in review judges nothing, and another source\'s line is never missing', () => {
    const tea = recordedOf(ml('2026-11-04', -200, 'Tea'))
    const bankFile: StagedFile = { ...mlFile({ id: OLD_FILE }), format: 'revolut-csv' }
    const staged = [
      mlStaged(OLD_FILE, { ...ml('2026-11-01', -100, 'Gum'), position: 1 }),
      mlStaged(OLD_FILE, { ...ml('2026-11-10', -300, 'Coffee'), position: 2 }),
    ]
    expect(missingWindow([bankFile], staged, [tea])(tea)).toBe(false)
    expect(missingWindow([{ ...bankFile, format: MONEYLOVER_SOURCE }], staged, [tea])(tea)).toBe(true)
    const { file, staged: ml1 } = exportOf([ml('2026-11-01', -100, 'Gum'), ml('2026-11-10', -300, 'Coffee')])
    const bankLine = { ...tea, source: 'revolut-csv' }
    expect(missingWindow([file], ml1, [tea])(bankLine)).toBe(false)
    expect(missingWindow([file], ml1, [tea])({ ...tea, deleted_at_utc: new Date() })).toBe(false)
  })

  it('MLOVER-03.4 an R8 edit\'s old date does not make the newest export older', () => {
    // Lunch moved from 25 Nov back to 10 Nov; its old line is replaced. The export ends on 20 Nov.
    const now = recordedOf(ml('2026-11-10', -1250, 'Lunch'))
    const old = recordedOf(ml('2026-11-25', -1250, 'Lunch'), { state: 'replaced', replaced_by: now.id })
    const tea = recordedOf(ml('2026-11-04', -200, 'Tea'))
    const { file, staged } = exportOf([ml('2026-11-01', -100, 'Gum'), ml('2026-11-20', -300, 'Coffee')])
    expect(olderExports([file], staged, [now, old, tea]).size).toBe(0)
    expect(missingWindow([file], staged, [now, old, tea])(tea)).toBe(true)
  })
})

describe('Task 13 re-import passes, as a whole (test-writer)', () => {
  /** What the next Import does with `file`'s rows over `recorded`, whose rows are `rows` by id. */
  function pass(file: StagedFile, staged: StagedLine[], recorded: ImportLine[], rows: Map<UUID, Transaction>) {
    const keys = keyMoneyLover(
      staged.map((s) => ({ ref: s.ref, account_id: CASH, line: s.line, file_order: s.line.position })),
      recorded,
    )
    const older = olderExports([file], staged, recorded).has(file.id)
    const seen = staged.map((s) => {
      const line = keys.keyed.get(s.ref)!.recorded
      if (line === null) return { kind: 'new' as const }
      const t = line.transaction_id === null ? null : (rows.get(line.transaction_id) ?? null)
      return seenOutcome(s.line, line, t, same, null, older)
    })
    const missing = missingLines(keys, recorded, missingWindow([file], staged, recorded))
    const news = staged.filter((s) => keys.keyed.get(s.ref)!.recorded === null).map((s) => fresh(s))
    return { keys, older, seen, missing, pairs: editedPairs(news, missing) }
  }

  /** A line of `line` that made its row, the row as the line wrote it. */
  function made(line: ParsedLine, cents: number, note: string) {
    const t = row(cents, note)
    const rec = recordedOf(line, {
      transaction_id: t.id,
      written: { leg: CASH, description__user: note, categories: t.categories },
    })
    return { t, rec }
  }

  it('MLOVER-03.3 the same export imported twice changes nothing: every row seen unchanged, none missing, no pair', () => {
    const { file, staged } = exportOf([
      ml('2026-11-01', -300, 'Bus'),
      ml('2026-11-05', -500, 'Coffee'),
      ml('2026-11-10', -1250, 'Lunch'),
    ])
    const made3 = staged.map((s) => made(s.line, s.line.amount!.value * 1, s.line.text))
    const rows = new Map(made3.map((m) => [m.t.id, m.t]))
    const r = pass(file, staged, made3.map((m) => m.rec), rows)
    expect(r.seen).toEqual([{ kind: 'unchanged' }, { kind: 'unchanged' }, { kind: 'unchanged' }])
    expect(r.missing).toEqual([])
    expect(r.pairs.size).toBe(0)
  })

  it('MLOVER-03.4 an older export staged after a newer one rolls nothing back and judges nothing missing', () => {
    // The newer export (to 20 Nov) said "Lunch with Ann" and its row holds it; this one, to 10 Nov, says "Lunch".
    const was = ml('2026-11-10', -1250, 'Lunch with Ann')
    const { t, rec } = made(was, -1250, 'Lunch with Ann')
    const later = made(ml('2026-11-20', -600, 'Dinner'), -600, 'Dinner')
    const gone = made(ml('2026-11-05', -500, 'Coffee'), -500, 'Coffee') // not in the older export either
    const { file, staged } = exportOf([ml('2026-11-01', -300, 'Bus'), ml('2026-11-10', -1250, 'Lunch')])
    const bus = made(staged[0]!.line, -300, 'Bus')
    const rows = new Map([t, later.t, gone.t, bus.t].map((x) => [x.id, x]))
    const r = pass(file, staged, [bus.rec, rec, later.rec, gone.rec], rows)
    expect(r.older).toBe(true)
    expect(r.seen.map((x) => x.kind)).not.toContain('note')
    expect(r.missing).toEqual([]) // neither Coffee (inside its dates) nor Dinner (after them) is asked about
  })

  it('MLOVER-03.5 MLOVER-03.6 an amount edited in MoneyLover on a row a bank line holds is never offered (R8, B3)', () => {
    const old = ml('2026-11-04', -1240, 'Lunch')
    const t = row(-1240, 'Lunch')
    const line = recordedOf(old, { transaction_id: t.id })
    const bank = mlRecorded({ source: 'revolut-csv', state: 'joined', transaction_id: t.id, account: CASH })
    const { staged } = exportOf([ml('2026-11-04', -1420, 'Lunch')])
    // The pair is found (the new line takes the row), but the old line's row is the bank's: no update, no delete.
    expect(editedPairs([fresh(staged[0]!)], [line]).get(staged[0]!.ref)).toBe(line)
    expect(missingOutcome(line, t, [bank])).toEqual({ kind: 'stays' })
  })

  it('MLOVER-03.4 a row deleted in MoneyLover asks when its line added it, and stays when its line augmented', () => {
    const added = made(ml('2026-11-05', -500, 'Coffee'), -500, 'Coffee')
    const aug = row(-250, 'Tram', GROCERIES, { account_id__from: REVOLUT })
    const augmented = recordedOf(ml('2026-11-06', -250, 'Tram'), { state: 'joined', transaction_id: aug.id })
    const { file, staged } = exportOf([ml('2026-11-01', -300, 'Bus'), ml('2026-11-10', -1250, 'Lunch')])
    const bus = made(staged[0]!.line, -300, 'Bus')
    const lunch = made(staged[1]!.line, -1250, 'Lunch')
    const rows = new Map([bus.t, lunch.t, added.t, aug].map((x) => [x.id, x]))
    const r = pass(file, staged, [bus.rec, lunch.rec, added.rec, augmented], rows)
    expect(r.missing.map((l) => l.id)).toEqual([added.rec.id, augmented.id])
    expect(r.missing.map((l) => missingOutcome(l, rows.get(l.transaction_id!) ?? null, []).kind)).toEqual(['ask', 'stays'])
  })
})

// ---------- two devices with different histories (Task 6's review, D5; the manager's ruling) ----------

/**
 * A minimal model of MoneyLover Imports on one Add account (Cash) and of a sync between two devices,
 * with the real keys (`keyMoneyLover`, `importLineId`, `importTransactionId`) and the functions of
 * this task. Each Import writes its lines and rows at its own stamp; a sync keeps, per id, the row
 * and the line of the latest stamp (`mergeEngine`'s latest wins).
 *
 * The call it checks (sensible): after two devices imported different exports and synced, the next
 * Import of the newest export holds every row of it exactly once: each export row is paired with
 * one live line whose row is its own, the rows the export lacks are asked about (R14) or wait
 * (R12), no row is added twice, and the rows say what the export says once the updates the review
 * proposes (R2, R5, a re-add) are taken.
 *
 * Not modelled: amount or date edits (R8): a variant of this model with them, kept beside Task 13's
 * report as `t13-probe-r8.spec.ts.txt`, leaves a second row behind (escalated there as E1);
 * augment accounts; Pavel's own edits. Every export here keeps a row on its first day: with its
 * earliest rows deleted, a full export's first date moves past them, and R17 judges their lines
 * missing no more (reported as C5).
 */
describe('two devices with different histories', () => {
  interface MlRow {
    day: string
    cents: number
    note: string
    category: string
  }
  interface Device {
    lines: Map<string, ImportLine>
    rows: Map<string, Transaction>
  }
  const CATEGORY: Record<string, ShortId> = { Meals: GROCERIES, Home: HOUSEHOLD }
  const NAME = new Map(Object.entries(CATEGORY).map(([name, id]) => [id as string, name]))

  const clone = (d: Device): Device => ({ lines: new Map(d.lines), rows: new Map(d.rows) })
  const at = (stamp: number) => new Date(Date.UTC(2026, 10, 20, 0, 0, stamp))
  const fileOf = (stamp: number) => asUuid(`0194a000-0000-7000-8000-${String(stamp).padStart(12, '0')}`)
  const contentOf = (r: MlRow) => JSON.stringify([r.day, r.cents, r.note, r.category])

  function rowOf(id: UUID, r: MlRow, stamp: number): Transaction {
    return row(
      r.cents,
      r.note === '' ? null : r.note,
      CATEGORY[r.category],
      { id, created_at_utc: at(stamp), updated_at_utc: at(stamp) },
      r.day,
    )
  }

  interface Tally {
    swaps: number // a merged line id that two devices had given rows of different content
    asked: number
    readded: number
    updated: number
    waits: number
  }

  /**
   * One Import of `rows` (the export, in its file order) on `d` at `stamp`, every question answered
   * as the review proposes it, R14 with "delete". `final`: the next Import after the sync, whose R12
   * groups wait; it returns the refs that wait and the problems it found.
   */
  function importOn(d: Device, rows: readonly MlRow[], stamp: number, tally: Tally, final = false) {
    const problems: string[] = []
    const file = mlFile({ id: fileOf(stamp), added_at: at(stamp) })
    const staged = rows.map((r, i) =>
      mlStaged(file.id, ml(r.day, r.cents, r.note, r.category, { position: i + 1 })),
    )
    const recorded = [...d.lines.values()].filter((l) => l.deleted_at_utc === null)
    const keys = keyMoneyLover(
      staged.map((s) => ({ ref: s.ref, account_id: CASH, line: s.line, file_order: s.line.position })),
      recorded,
    )
    const older = olderExports([file], staged, recorded).has(file.id)
    if (older) problems.push('the newest export reads as older')
    const missing = missingLines(keys, recorded, missingWindow([file], staged, recorded))
    const news = staged.filter((s) => keys.keyed.get(s.ref)!.recorded === null).map((s) => fresh(s))
    if (editedCandidates(news, missing).size > 0) problems.push('an R8 pair the model has none of')
    const waits = final ? keys.uncertain : new Set<string>()
    const waitingKeys = new Set([...waits].map((ref) => keys.keyed.get(ref)!.line_key))
    const touch = (line: ImportLine, over: Partial<ImportLine>) =>
      d.lines.set(line.id, { ...line, ...over, updated_at_utc: at(stamp) })

    for (const s of staged) {
      if (waits.has(s.ref)) continue
      const k = keys.keyed.get(s.ref)!
      const r = rows[s.line.position - 1]!
      if (k.recorded === null) {
        const id = importTransactionId([k])
        d.rows.set(id, rowOf(id, r, stamp))
        d.lines.set(k.id, {
          ...recordedOf(s.line, { occurrence: k.occurrence }),
          transaction_id: id,
          written: { leg: CASH, description__user: s.line.text, categories: [part(CATEGORY[r.category]!, Math.abs(r.cents))] },
          decision: { records: [record(null, 'create', { at: at(stamp).toISOString() })] },
          created_at_utc: at(stamp),
          updated_at_utc: at(stamp),
        })
        continue
      }
      const line = k.recorded
      const t = line.transaction_id === null ? null : (d.rows.get(line.transaction_id) ?? null)
      const live = t !== null && t.deleted_at_utc === null ? t : null
      const seen = seenOutcome(s.line, line, live, same, null, older)
      if (seen.kind === 'unchanged') continue
      if (seen.kind === 'readded') {
        tally.readded += 1
        d.rows.set(line.transaction_id!, rowOf(line.transaction_id!, r, stamp))
        touch(line, {
          raw: { ...s.line.raw },
          written: { leg: CASH, description__user: s.line.text, categories: [part(CATEGORY[r.category]!, Math.abs(r.cents))] },
          decision: { records: [...(line.decision?.records ?? []), record(null, 'create', { at: at(stamp).toISOString() })] },
        })
        continue
      }
      if (seen.kind !== 'note' && seen.kind !== 'category' && seen.kind !== 'note_and_category') {
        problems.push(`${seen.kind} on ${s.ref}`)
        continue
      }
      const note = seen.kind === 'note' ? seen : seen.kind === 'note_and_category' ? seen.note : null
      const category = seen.kind === 'category' ? seen : seen.kind === 'note_and_category' ? seen.category : null
      for (const held of [note, category]) {
        if (held !== null && !held.holds) problems.push(`not held on ${s.ref}: ${JSON.stringify(seen)}`)
      }
      tally.updated += 1
      const written = (line.written ?? {}) as WrittenFields
      d.rows.set(live!.id, {
        ...live!,
        description__user: r.note === '' ? null : r.note,
        categories: [part(CATEGORY[r.category]!, Math.abs(r.cents))],
        updated_at_utc: at(stamp),
      })
      touch(line, {
        raw: { ...s.line.raw },
        written: { ...written, description__user: s.line.text, categories: [part(CATEGORY[r.category]!, Math.abs(r.cents))] },
      })
    }

    const present = [...keys.keyed.values()].flatMap((k) => (k.recorded === null ? [] : [k.recorded]))
    for (const line of missing) {
      if (waitingKeys.has(line.line_key)) continue
      const t = line.transaction_id === null ? null : (d.rows.get(line.transaction_id) ?? null)
      const outcome = missingOutcome(line, t !== null && t.deleted_at_utc === null ? t : null, [], present)
      if (outcome.kind === 'stays') continue
      if (outcome.kind !== 'ask') {
        problems.push(`${outcome.kind} on ${line.id}`)
        continue
      }
      tally.asked += 1
      d.rows.set(t!.id, { ...t!, deleted_at_utc: at(stamp), updated_at_utc: at(stamp) })
      touch(line, {
        decision: { records: [...(line.decision?.records ?? []), record('ml_missing', 'delete', { at: at(stamp).toISOString() })] },
      })
    }
    tally.waits += waits.size
    return { problems, waitingKeys }
  }

  /** The sync: per id, the line and the row of the latest stamp. */
  function merge(a: Device, b: Device, tally: Tally): Device {
    const latest = <T extends { updated_at_utc: Date }>(x: T | undefined, y: T | undefined): T =>
      x === undefined ? y! : y === undefined ? x : y.updated_at_utc > x.updated_at_utc ? y : x
    const out: Device = { lines: new Map(), rows: new Map() }
    for (const id of new Set([...a.lines.keys(), ...b.lines.keys()])) {
      const x = a.lines.get(id)
      const y = b.lines.get(id)
      if (x && y && JSON.stringify(x.raw) !== JSON.stringify(y.raw)) tally.swaps += 1
      out.lines.set(id, latest(x, y))
    }
    for (const id of new Set([...a.rows.keys(), ...b.rows.keys()])) {
      out.rows.set(id, latest(a.rows.get(id), b.rows.get(id)))
    }
    return out
  }

  /**
   * MoneyLover's account over time: each step adds, copies, deletes or edits rows, and adds one on a
   * later day. A row on the first day is never deleted, so a full export's dates cover every line
   * (R16, R17 judge by them).
   */
  function history(rnd: ReturnType<typeof seededRandom>, steps: number): MlRow[][] {
    const days = ['2026-11-01', '2026-11-02']
    const amounts = [-250, -270]
    let names = 0
    const unique = () => `Note ${++names}` // a note new rows and edits never share across keys (no R8)
    let rows: MlRow[] = Array.from({ length: rnd.int(1, 4) }, () => ({
      day: rnd.pick(days),
      cents: rnd.pick(amounts),
      note: unique(),
      category: rnd.pick(['Meals', 'Home']),
    }))
    const anchor: MlRow = { day: '2026-10-31', cents: -100, note: 'Opening', category: 'Home' }
    const out = [[anchor, ...rows]]
    for (let s = 1; s <= steps; s++) {
      rows = [...rows]
      for (let e = rnd.int(1, 3); e > 0; e--) {
        const pick = rnd.int(0, 4)
        if (pick === 0 || rows.length === 0) {
          rows.push({ day: rnd.pick(days), cents: rnd.pick(amounts), note: unique(), category: rnd.pick(['Meals', 'Home']) })
        } else if (pick === 1) {
          rows.push({ ...rnd.pick(rows) }) // an identical twin
        } else if (pick === 2) {
          rows.splice(rnd.int(0, rows.length - 1), 1)
        } else if (pick === 3) {
          const i = rnd.int(0, rows.length - 1)
          rows[i] = { ...rows[i]!, note: unique() }
        } else {
          const i = rnd.int(0, rows.length - 1)
          rows[i] = { ...rows[i]!, category: rows[i]!.category === 'Meals' ? 'Home' : 'Meals' }
        }
      }
      // A row on a later day each time, so the newest export is never older (R16).
      rows.push({ day: `2026-11-${String(10 + s).padStart(2, '0')}`, cents: -999, note: unique(), category: 'Meals' })
      out.push(rnd.shuffle([anchor, ...rows]))
    }
    return out
  }

  it('MLOVER-03.1 MLOVER-03.4 after a sync, the next Import holds every row of the export exactly once', () => {
    const cases = distinctCases()
    const tally: Tally = { swaps: 0, asked: 0, readded: 0, updated: 0, waits: 0 }
    const failures: string[] = []
    for (let seed = 1; seed <= 1500; seed++) {
      const rnd = seededRandom(seed)
      const exports = history(rnd, 5)
      let stamp = 0
      // A shared start: the exports up to `shared` on one device, synced to the other.
      const start: Device = { lines: new Map(), rows: new Map() }
      const shared = rnd.int(-1, 1)
      for (let i = 0; i <= shared; i++) importOn(start, exports[i]!, ++stamp, tally)
      const a = clone(start)
      const b = clone(start)
      // Then each device imports some later exports of its own, their Imports interleaved in time.
      const later = exports.slice(shared + 1, exports.length - 1).map((_, i) => i + shared + 1)
      const plan = rnd.shuffle([
        ...later.filter(() => rnd.next() < 0.5).map((i) => ['a', i] as const),
        ...later.filter(() => rnd.next() < 0.5).map((i) => ['b', i] as const),
      ])
      plan.sort((x, y) => (x[0] === y[0] ? x[1] - y[1] : 0)) // a device imports its exports in order
      for (const [who, i] of plan) importOn(who === 'a' ? a : b, exports[i]!, ++stamp, tally)
      const merged = merge(a, b, tally)
      const newest = exports[exports.length - 1]!
      cases.add(JSON.stringify([shared, plan, exports.map((e) => e.map(contentOf))]))

      const { problems, waitingKeys } = importOn(merged, newest, ++stamp, tally, true)
      // Every live line holds a live row of its own, and every live row is held by one line.
      const holders = new Map<string, number>()
      for (const line of merged.lines.values()) {
        if (line.deleted_at_utc !== null || line.state === 'replaced' || line.transaction_id === null) continue
        if (merged.rows.get(line.transaction_id)?.deleted_at_utc !== null) continue
        holders.set(line.transaction_id, (holders.get(line.transaction_id) ?? 0) + 1)
      }
      const liveRows = [...merged.rows.values()].filter((t) => t.deleted_at_utc === null)
      for (const t of liveRows) {
        if (holders.get(t.id) !== 1) problems.push(`row ${t.id} held by ${holders.get(t.id) ?? 0} lines`)
      }
      // The rows say what the export says, but where a group waits (R12).
      const key = (day: string, cents: number) => `ml|${day}|${(cents / 100).toFixed(2)}|EUR`
      const want = newest
        .filter((r) => !waitingKeys.has(key(r.day, r.cents)))
        .map((r) => JSON.stringify([r.day, r.cents, r.note === '' ? null : r.note, r.category]))
        .sort()
      const have = liveRows
        .filter((t) => !waitingKeys.has(key(t.transaction_at.local.slice(0, 10), -t.amount__from.value)))
        .map((t) =>
          JSON.stringify([
            t.transaction_at.local.slice(0, 10),
            -t.amount__from.value,
            t.description__user,
            NAME.get(t.categories[0]!.category_id!),
          ]),
        )
        .sort()
      if (JSON.stringify(have) !== JSON.stringify(want)) problems.push(`rows ${JSON.stringify(have)} ≠ ${JSON.stringify(want)}`)
      if (problems.length > 0) failures.push(`seed ${seed}: ${problems.join('; ')}`)
    }
    expect(failures.slice(0, 5)).toEqual([])
    expect(cases.count).toBeGreaterThan(1400)
    // The cases reach what they are about: lines two devices gave different rows, and each answer.
    expect(tally.swaps).toBeGreaterThan(1000)
    expect(tally.updated).toBeGreaterThan(4000)
    expect(tally.asked).toBeGreaterThan(2000)
    expect(tally.readded).toBeGreaterThan(200)
    expect(tally.waits).toBeGreaterThan(100)
  })
})
