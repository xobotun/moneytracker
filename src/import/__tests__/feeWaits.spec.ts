import { describe, expect, it } from 'vitest'
import type { ShortId } from '@/db/shortId'
import type { CategoryPart, Transaction } from '@/db/types'
import { allAsIsRefs, buildReview, tickedRefs, type ReviewSnapshot } from '../review'
import type { ParsedLine, ReviewLine, WrittenFields } from '../types'
import {
  CASH,
  CSV_FILE,
  csv,
  eur,
  expense,
  FEES,
  INTEREST,
  linked,
  RAINY,
  recorded,
  refOf,
  REVOLUT,
  staged,
  snapshot,
  TAXES,
} from './reviewFixtures'

// What the review does with a completion or a changed fee of money in on a row of the user's
// (MTKR-325): which question it waits on, an interest line's tax the tax question, and a transfer
// whose far side is smaller than the fee waiting highlighted (MATCH-07.13). Every value is made up.

const build = (over: Partial<ReviewSnapshot>) => buildReview(snapshot(over))
const lineOf = (review: { lines: ReviewLine[] }, line: ParsedLine): ReviewLine => {
  const found = review.lines.find((l) => l.ref === refOf(CSV_FILE, line))
  if (!found) throw new Error(`no review line for ${line.text}`)
  return found
}
const part = (id: ShortId | null, from: number, to = from): CategoryPart => ({
  category_id: id,
  amount__from: eur(from),
  amount__to: eur(to),
})
const answers = (fee: ShortId | null, tax: ShortId | null) => ({ cash: { EUR: CASH }, fee, tax })
/** An interest line on Revolut EUR: 2.00 € gross, `tax` withheld. */
const interest = (tax: number, over: Partial<ParsedLine> = {}) =>
  csv(0, '2026-11-07 03:10:00', 200, 'Net interest paid for Nov 7, 2026', {
    kind: 'interest',
    type: 'Interest',
    fee: eur(tax),
    ...over,
  })
/** The user's income of 2.00 € in Interest into Revolut EUR, the row `id`. */
const incomeRow = (id: Transaction['id']) =>
  expense(-200, '2026-11-07 03:10:00', {
    id,
    account_id__from: null,
    account_id__to: REVOLUT,
    categories: [part(INTEREST, 200)],
  })
const taxSplit = { amount__to: eur(150), categories: [part(INTEREST, 200), part(TAXES, -50)] }

describe('an interest line completed, or seen again with a tax, waits on the tax question (MTKR-325)', () => {
  it('MATCH-06.15 an interest line seen again with a tax where it had none: the tax goes to the tax category, and while that question is open the line waits on it', () => {
    const written: WrittenFields = { amount__from: eur(200), amount__to: eur(200) }
    const [row] = recorded([
      { line: interest(0), account: REVOLUT, over: { written: { ...written } } },
    ])
    const t = incomeRow(row!.transaction_id!)
    const seen = (fee: ShortId | null, tax: ShortId | null) =>
      lineOf(
        build({
          lines: [staged(CSV_FILE, interest(50))],
          recorded: [row!],
          linked: linked(t),
          answers: answers(fee, tax),
        }),
        interest(50),
      )
    for (const fee of [FEES, null]) {
      expect(seen(fee, TAXES)).toMatchObject({ missing: [], locked: false })
      expect(seen(fee, TAXES).proposal).toMatchObject({ action: 'record', patch: taxSplit })
    }
    expect(seen(FEES, null)).toMatchObject({ missing: ['tax_category'], locked: true })
  })

  it('MATCH-06.15 a pending interest line completed with a tax: the tax goes to the tax category, and while that question is open the line waits on it', () => {
    // A completion stays within 10 % of the pending amount (MATCH-12.2): 0.10 € tax on 2.00 €.
    const smallTax = { amount__to: eur(190), categories: [part(INTEREST, 200), part(TAXES, -10)] }
    const pending = interest(0, { state: 'pending' })
    const written: WrittenFields = { amount__from: eur(200), amount__to: eur(200) }
    const [row] = recorded([{ line: pending, account: REVOLUT, over: { written: { ...written } } }])
    const t = { ...incomeRow(row!.transaction_id!), transaction_at_source: 'bank' as const }
    const done = (fee: ShortId | null, tax: ShortId | null) =>
      lineOf(
        build({
          lines: [staged(CSV_FILE, interest(10))],
          recorded: [row!],
          linked: linked(t),
          answers: answers(fee, tax),
        }),
        interest(10),
      )
    for (const fee of [FEES, null]) {
      expect(done(fee, TAXES)).toMatchObject({ group: 'completes', missing: [] })
      expect(done(fee, TAXES).proposal).toMatchObject({ action: 'complete', patch: smallTax })
    }
    expect(done(FEES, null)).toMatchObject({
      group: 'waits',
      missing: ['tax_category'],
      locked: true,
    })
  })
})

describe('a top-up completed with a fee waits on the fee question while it is open (MTKR-325)', () => {
  it('MATCH-06.15 a pending top-up completed with a fee waits locked on the fee question, then splits it off once answered', () => {
    const at = '2026-11-07 15:00:20'
    const top = (fee: number, over: Partial<ParsedLine> = {}) =>
      csv(0, at, 5000, 'Top-up by *1234', {
        kind: 'card_top_up',
        type: 'Topup',
        fee: eur(fee),
        ...over,
      })
    const [row] = recorded([
      { line: top(0, { state: 'pending' }), account: REVOLUT, over: { written: {} } },
    ])
    const t = {
      ...expense(-5000, at, {
        id: row!.transaction_id!,
        account_id__from: null,
        account_id__to: REVOLUT,
        categories: [part(INTEREST, 5000)],
      }),
      transaction_at_source: 'bank' as const,
    }
    const done = (fee: ShortId | null) =>
      build({
        lines: [staged(CSV_FILE, top(40))],
        recorded: [row!],
        linked: linked(t),
        answers: answers(fee, TAXES),
      })
    const open = done(null)
    expect(lineOf(open, top(40))).toMatchObject({
      group: 'waits',
      missing: ['fee_category'],
      locked: true,
    })
    expect(tickedRefs(open)).toEqual([])
    expect(allAsIsRefs(open)).toEqual([])
    expect(lineOf(done(FEES), top(40))).toMatchObject({
      group: 'completes',
      missing: [],
      proposal: {
        action: 'complete',
        patch: {
          amount__to: eur(4960),
          categories: [part(INTEREST, 4960), part(FEES, 40, 0)],
        },
      },
    })
  })
})

describe('a completion or a changed fee of money in on a transfer whose far side is smaller than the fee (MTKR-325)', () => {
  /** Rainy day → Revolut EUR, its paying side typed short: 0.30 € for 100.00 € (`to`). */
  const transferRow = (id: Transaction['id'], to: number, parts: CategoryPart[]) =>
    expense(-to, '2026-03-05 10:00:00', {
      id,
      account_id__from: RAINY,
      account_id__to: REVOLUT,
      amount__from: eur(30),
      categories: parts,
    })
  const topUp = (fee: number, over: Partial<ParsedLine> = {}) =>
    csv(0, '2026-03-05 10:00:00', 10000, 'Top-up by *1234', {
      kind: 'card_top_up',
      type: 'Topup',
      fee: eur(fee),
      ...over,
    })

  it('MATCH-07.14 a pending top-up completed with a fee larger than the far side splits nothing: it waits highlighted, locked, with no default; its side still ends at what arrived', () => {
    const [row] = recorded([
      { line: topUp(0, { state: 'pending' }), account: REVOLUT, over: { written: {} } },
    ])
    const t = {
      ...transferRow(row!.transaction_id!, 10000, [part(null, 30, 10000)]),
      transaction_at_source: 'bank' as const,
    }
    const line = lineOf(
      build({ lines: [staged(CSV_FILE, topUp(50))], recorded: [row!], linked: linked(t) }),
      topUp(50),
    )
    expect(line).toMatchObject({
      group: 'waits',
      locked: true,
      highlight: true,
      default_text: null,
    })
    expect(line.why).toMatch(/less than the bank's fee/)
    expect(line.preselected).toBeNull()
    expect(line.proposal).toMatchObject({
      action: 'complete',
      patch: { amount__to: eur(9950), categories: [part(null, 30, 9950)] },
    })
  })

  it('MATCH-07.14 a top-up seen again whose new fee is larger than the far side splits nothing: it waits highlighted and locked', () => {
    // Added earlier with a 0.20 € fee, which the 0.30 € paying side could pay.
    const written: WrittenFields = {
      amount__to: eur(9980),
      fee_part: part(FEES, 20, 0) as WrittenFields['fee_part'],
    }
    const [row] = recorded([
      { line: topUp(20), account: REVOLUT, over: { written: { ...written } } },
    ])
    const t = transferRow(row!.transaction_id!, 9980, [part(null, 10, 9980), part(FEES, 20, 0)])
    const review = build({
      lines: [staged(CSV_FILE, topUp(50))],
      recorded: [row!],
      linked: linked(t),
    })
    const line = lineOf(review, topUp(50))
    expect(line).toMatchObject({
      group: 'waits',
      locked: true,
      highlight: true,
      default_text: null,
    })
    // "Update it" preselected or not, a locked line is neither ticked nor taken as is.
    expect(tickedRefs(review)).toEqual([])
    expect(allAsIsRefs(review)).toEqual([])
    expect(line.why).toMatch(/less than the bank's fee/)
    expect(line.proposal).toMatchObject({
      action: 'record',
      patch: { amount__to: eur(9950), categories: [part(null, 30, 9950)] },
    })
  })
})

describe('a completed line found near its pending row’s started second (MATCH-12.14) waits the same ways (MTKR-325)', () => {
  it('MATCH-06.15 MATCH-12.14 an interest line completed 30 s after its pending row: the tax goes to the tax category, and the line names that question while it is open', () => {
    const pending = interest(0, { state: 'pending' })
    const done = interest(10, { started: '2026-11-07 03:10:30' })
    const written: WrittenFields = { amount__from: eur(200), amount__to: eur(200) }
    const [row] = recorded([{ line: pending, account: REVOLUT, over: { written: { ...written } } }])
    const t = { ...incomeRow(row!.transaction_id!), transaction_at_source: 'bank' as const }
    const near = (tax: ShortId | null) =>
      lineOf(
        build({
          lines: [staged(CSV_FILE, done)],
          recorded: [row!],
          linked: linked(t),
          answers: answers(FEES, tax),
        }),
        done,
      )
    expect(near(null)).toMatchObject({
      group: 'waits',
      reason: 'ambiguous',
      missing: ['tax_category'],
      locked: true,
    })
    expect(near(TAXES)).toMatchObject({ reason: 'ambiguous', missing: [], locked: false })
    expect(near(TAXES).proposal).toMatchObject({
      action: 'complete',
      patch: { amount__to: eur(190), categories: [part(INTEREST, 200), part(TAXES, -10)] },
    })
  })

  it('MATCH-07.14 MATCH-12.14 a top-up completed 30 s after its pending row, its fee larger than the far side: it waits highlighted and locked, with no default', () => {
    const top = (fee: number, over: Partial<ParsedLine> = {}) =>
      csv(0, '2026-03-05 10:00:00', 10000, 'Top-up by *1234', {
        kind: 'card_top_up',
        type: 'Topup',
        fee: eur(fee),
        ...over,
      })
    const done = top(50, { started: '2026-03-05 10:00:30' })
    const [row] = recorded([
      { line: top(0, { state: 'pending' }), account: REVOLUT, over: { written: {} } },
    ])
    const t = {
      ...expense(-10000, '2026-03-05 10:00:00', {
        id: row!.transaction_id!,
        account_id__from: RAINY,
        account_id__to: REVOLUT,
        amount__from: eur(30),
        categories: [part(null, 30, 10000)],
      }),
      transaction_at_source: 'bank' as const,
    }
    const review = build({ lines: [staged(CSV_FILE, done)], recorded: [row!], linked: linked(t) })
    const line = lineOf(review, done)
    expect(line).toMatchObject({
      group: 'waits',
      reason: 'ambiguous',
      locked: true,
      highlight: true,
      default_text: null,
    })
    expect(line.why).toMatch(/less than the bank's fee/)
    expect(tickedRefs(review)).toEqual([])
    expect(allAsIsRefs(review)).toEqual([])
  })
})
