import { describe, expect, it } from 'vitest'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { buildReview, type ReviewSnapshot } from '../review'
import { addOptionsFor, addPatch } from '../reviewPatch'
import type { ReviewLine } from '../types'
import {
  csv,
  CSV_FILE,
  eur,
  expense,
  HOUSEHOLD,
  instant,
  pdf,
  PDF_FILE,
  pdfFile,
  refOf,
  saving,
  SAVINGS_FILE,
  savingsFile,
  snapshot,
  staged,
  wall,
} from './reviewFixtures'

// A statement line with no time of day becomes a transaction with a date only (`transaction_at_source`
// `date`, at noon), and a row of Pavel's with a date only is matched and added to by its day.
// Every value is made up.

const build = (over: Partial<ReviewSnapshot>) => buildReview(snapshot(over))
function lineOf(review: { lines: ReviewLine[] }, ref: string): ReviewLine {
  const found = review.lines.find((l) => l.ref === ref || l.refs.includes(ref))
  if (!found) throw new Error(`No review line for ${ref}`)
  return found
}
function inputOf(line: ReviewLine): TransactionCreateInput {
  const p = line.proposal
  if (p === null || !('input' in p)) throw new Error(`No input for ${line.ref}`)
  return p.input
}

describe('the import stamps a line with no time of day `date`', () => {
  it('TZ-13.3 an account PDF line: noon of its date', () => {
    const line = pdf(0, '2026-11-07', -1240, 'Kiosk')
    const review = build({ files: [pdfFile()], lines: [staged(PDF_FILE, line)] })
    const input = inputOf(lineOf(review, refOf(PDF_FILE, line)))
    expect(input.transaction_at.local).toBe('2026-11-07T12:00:00.000+01:00')
    expect(input.transaction_at_source).toBe('date')
  })

  it('TZ-13.3 a savings statement line: noon of its date', () => {
    const line = saving(0, '2026-11-07', 1000, 'Interest earned', 51000)
    const review = build({ files: [savingsFile()], lines: [staged(SAVINGS_FILE, line)] })
    const input = inputOf(lineOf(review, refOf(SAVINGS_FILE, line)))
    expect(input.transaction_at.local).toBe('2026-11-07T12:00:00.000+01:00')
    expect(input.transaction_at_source).toBe('date')
  })

  it('TZ-11.8 TZ-13.3 a CSV line booked at 00:00 UTC (a direct debit): its booking moment, a date only', () => {
    // 01:00 in Berlin in November is 00:00 UTC; the fixture completes it a day later. It keeps the
    // booking moment, before the day's other lines, where the bank's balances put it.
    const debit = csv(0, '2026-11-07 01:00:00', -4500, 'Insurance', {
      kind: 'transfer',
      type: 'Transfer',
    })
    const review = build({ lines: [staged(CSV_FILE, debit)] })
    const input = inputOf(lineOf(review, refOf(CSV_FILE, debit)))
    expect(input.transaction_at.local).toBe('2026-11-07T01:00:00.000+01:00')
    expect(input.transaction_at_source).toBe('date')
  })

  it('a CSV line with a time of day keeps the bank’s time', () => {
    const card = csv(0, '2026-11-07 18:30:20', -1240, 'Kiosk')
    const input = inputOf(lineOf(build({ lines: [staged(CSV_FILE, card)] }), refOf(CSV_FILE, card)))
    expect(input.transaction_at).toEqual(wall('2026-11-07 18:30:20'))
    expect(input.transaction_at_source).toBe('bank')
  })
})

describe('a kept edit of a line and "No exact time"', () => {
  const parts = [{ category_id: HOUSEHOLD, amount__from: eur(1199), amount__to: eur(1199) }]

  it('a timed line edited to a date only stays a date only', () => {
    const card = csv(0, '2026-11-07 18:41:07', -1199, 'nahkauf')
    const ref = refOf(CSV_FILE, card)
    const plan = inputOf(lineOf(build({ lines: [staged(CSV_FILE, card)] }), ref))
    const edit = {
      input: {
        ...plan,
        categories: parts,
        transaction_at: wall('2026-11-07 12:00:00'),
        transaction_at_source: 'date' as const,
      },
      newTags: [],
    }
    const kept = inputOf(lineOf(build({ lines: [staged(CSV_FILE, card, { edit })] }), ref))
    expect(kept.transaction_at).toEqual(wall('2026-11-07 12:00:00'))
    expect(kept.transaction_at_source).toBe('date')
  })

  it('TZ-12.9 a dated line given its noon as a time of day is typed', () => {
    const line = pdf(0, '2026-11-07', -1199, 'nahkauf')
    const ref = refOf(PDF_FILE, line)
    const files = [pdfFile()]
    const plan = inputOf(lineOf(build({ files, lines: [staged(PDF_FILE, line)] }), ref))
    const edit = {
      input: { ...plan, categories: parts, transaction_at_source: 'typed' as const },
      newTags: [],
    }
    const kept = inputOf(lineOf(build({ files, lines: [staged(PDF_FILE, line, { edit })] }), ref))
    expect(kept.transaction_at).toEqual(wall('2026-11-07 12:00:00'))
    expect(kept.transaction_at_source).toBe('typed')
  })
})

describe('a row of Pavel’s with a date only', () => {
  const dateOnly = (cents: number, day: string) =>
    expense(cents, `${day} 12:00:00`, { transaction_at_source: 'date' })

  it('TZ-13.6 a timed line adds to it on its date, and the words name its day, not a made-up noon', () => {
    const card = csv(0, '2026-11-07 18:30:20', -3120, 'REWE.de')
    const row = dateOnly(-3120, '2026-11-07')
    const line = lineOf(
      build({ lines: [staged(CSV_FILE, card)], transactions: [row] }),
      refOf(CSV_FILE, card),
    )
    expect(line.group).toBe('adds')
    expect(line.proposal).toMatchObject({ action: 'add', transaction_id: row.id })
    expect(line.default_text).toBe("Default: adds the bank's data to your row of 7 Nov")
  })

  it('TZ-13.6 takes the bank’s time on its own day, and keeps its day otherwise', () => {
    const card = csv(0, '2026-11-07 18:30:20', -3120, 'REWE.de')
    const options = addOptionsFor(card, instant('2026-11-07 18:30:20'), {
      merchant: null,
      feeCategory: null,
      bankAmount: false,
      bankTime: false,
      note: null,
    })
    const sameDay = addPatch(card, dateOnly(-3120, '2026-11-07'), options)
    expect(sameDay.transaction_at).toEqual(wall('2026-11-07 18:30:20'))
    expect(sameDay.transaction_at_source).toBe('bank')
    const dayBefore = addPatch(card, dateOnly(-3120, '2026-11-06'), options)
    expect(dayBefore.transaction_at).toBeUndefined()
    expect(dayBefore.transaction_at_source).toBeUndefined()
  })
})
