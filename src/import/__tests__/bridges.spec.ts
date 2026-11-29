import { describe, it, expect } from 'vitest'
import { bridgeInReview, bridgesOf, bridgesOfRecorded } from '../bridges'
import { assignOccurrences, lookUp, type KeyInput } from '../keys'
import { DEFAULT_TOLERANCES } from '../tolerances'
import type { ImportLine } from '@/db/types'
import type { ParsedLine } from '../types'
import { eur, line } from './fixtures'
import {
  BERLIN,
  CSV_FILE,
  CSV_FILE_2,
  HOLIDAY,
  PDF_FILE,
  byRef,
  csvInterest,
  input,
  pdfLine,
  recordedAs,
  savingsLine,
} from './keyFixtures'

/** The CSV line of the PDF's `Jan 4, 2026` line: −14.78 and a fee of 0.15, balance 442.07. */
function csvLine(over: Partial<ParsedLine> = {}): ParsedLine {
  return line({
    started: '2026-01-03 12:15:33',
    completed: '2026-01-04 06:02:10',
    amount: eur(-1478),
    fee: eur(15),
    balance: eur(44207),
    text: 'Yerevan City',
    ...over,
  })
}

/** Keys the inputs and records them all, as an earlier Import would. */
function recordAll(inputs: readonly KeyInput[]): ImportLine[] {
  const { keyed } = assignOccurrences(inputs)
  return keyed.map((k) => recordedAs(k, inputs.find((i) => i.ref === k.ref)!.line))
}

function look(inputs: readonly KeyInput[], rows: readonly ImportLine[]) {
  const { keyed } = assignOccurrences(inputs)
  return { keyed, found: lookUp(keyed, byRef(inputs), rows, DEFAULT_TOLERANCES) }
}

describe('bridges', () => {
  it('a PDF line finds its CSV line recorded earlier through the bridge', () => {
    // The CSV debits Amount − Fee; the PDF's amount is already the debited total.
    expect(bridgesOf(csvLine(), BERLIN)).toEqual(['stmt|Current|2026-01-04|-14.93|442.07'])
    expect(bridgesOf(pdfLine(), BERLIN)).toEqual(['stmt|Current|2026-01-04|-14.93|442.07'])

    const rows = recordAll([input(csvLine())])
    const pdf = input(pdfLine())
    const { found } = look([pdf], rows)
    expect(found.get(pdf.ref)).toEqual({ kind: 'bridged', row: rows[0] })
  })

  it('a CSV line finds its PDF line recorded earlier', () => {
    const rows = recordAll([input(pdfLine())])
    const csv = input(csvLine())
    const { found } = look([csv], rows)
    expect(found.get(csv.ref)).toEqual({ kind: 'bridged', row: rows[0] })
    // Another account's PDF row is not this line.
    const elsewhere = recordAll([input(pdfLine(), { account_id: HOLIDAY })])
    expect(look([csv], elsewhere).found.get(csv.ref)).toEqual({ kind: 'new' })
  })

  it('a savings line finds its CSV Deposit line', () => {
    expect(bridgesOf(csvInterest(), BERLIN)).toEqual([
      'stmt|Deposit|2026-01-04|0.09|1000.09',
      'pocket|2026-01-04|0.09',
    ])
    expect(bridgesOf(savingsLine(), BERLIN)).toEqual(['pocket|2026-01-04|0.09'])

    const rows = recordAll([input(csvInterest(), { account_id: HOLIDAY })])
    const saving = input(savingsLine(), { account_id: HOLIDAY })
    expect(look([saving], rows).found.get(saving.ref)).toEqual({ kind: 'bridged', row: rows[0] })
    // And the other way round.
    const savingRows = recordAll([saving])
    const csv = input(csvInterest(), { account_id: HOLIDAY })
    expect(look([csv], savingRows).found.get(csv.ref)).toEqual({
      kind: 'bridged',
      row: savingRows[0],
    })
  })

  it('a bridge day is the day as written, not the UTC day', () => {
    // Completed 00:30 in Berlin is 23:30 UTC the day before; the PDF dates it Jan 5.
    const csv = csvLine({ completed: '2026-01-05 00:30:00' })
    expect(bridgesOf(csv, BERLIN)).toEqual(['stmt|Current|2026-01-05|-14.93|442.07'])
    expect(bridgesOf(csv, 'Asia/Yerevan')).toEqual(bridgesOf(csv, BERLIN))
    const pocket = csvInterest({ started: '2026-01-05 00:10:00', completed: '2026-01-05 00:10:00' })
    expect(bridgesOf(pocket, BERLIN)[1]).toBe('pocket|2026-01-05|0.09')
  })

  it("a recorded row's bridges are its line's", () => {
    const pending = csvLine({ state: 'pending', completed: null, balance: null, fee: eur(0) })
    const pdfPending = pdfLine({
      state: 'pending',
      date: '2026-01-03',
      balance: null,
      fee: eur(0),
      text: 'Yerevan  City',
    })
    expect(bridgesOf(pending, BERLIN)).toEqual(['stmt-pending|2026-01-03|-14.78|yerevan city'])
    expect(bridgesOf(pdfPending, BERLIN)).toEqual(['stmt-pending|2026-01-03|-14.93|yerevan city'])
    for (const l of [csvLine(), pdfLine(), csvInterest(), savingsLine(), pending, pdfPending]) {
      const [row] = recordAll([input(l)])
      expect(bridgesOfRecorded(row!)).toEqual(bridgesOf(l, BERLIN))
    }
    // Reverted lines match nothing; a row without its parsed fields has no bridges.
    expect(
      bridgesOf(csvLine({ state: 'reverted', completed: null, balance: null }), BERLIN),
    ).toEqual([])
    const [row] = recordAll([input(csvLine())])
    expect(bridgesOfRecorded({ ...row!, raw: { Amount: '-14.78' } })).toEqual([])
  })

  it('bridges a CSV and a PDF line within one review', () => {
    const csv = input(csvLine({ position: 5 }))
    const pdf = input(pdfLine({ position: 2 }))
    const interest = input(csvInterest({ position: 6 }), { account_id: HOLIDAY })
    const pdfInterest = input(
      pdfLine({
        position: 9,
        product: 'Deposit',
        pocket: 'Holiday',
        amount: eur(9),
        fee: eur(0),
        balance: eur(100009),
        text: "Net Interest Paid to 'Holiday' for Jan 4, 2026",
      }),
      { account_id: HOLIDAY },
    )
    const saving = input(savingsLine({ position: 1 }), { account_id: HOLIDAY })
    const { keyed } = assignOccurrences([pdf, csv, saving, pdfInterest, interest])
    // The lesser source's line is the same as the CSV's: a PDF line, and a savings line.
    expect(bridgeInReview(keyed)).toEqual(
      new Map([
        [pdf.ref, csv.ref],
        [saving.ref, interest.ref],
        [pdfInterest.ref, interest.ref],
      ]),
    )
    // Without the CSV, a savings line is the same as the PDF's line.
    const { keyed: noCsv } = assignOccurrences([saving, pdfInterest])
    expect(bridgeInReview(noCsv)).toEqual(new Map([[saving.ref, pdfInterest.ref]]))
    // Lines of different accounts never bridge.
    const { keyed: apart } = assignOccurrences([csv, input(pdfLine(), { account_id: HOLIDAY })])
    expect(bridgeInReview(apart)).toEqual(new Map())
  })

  it('twins bridge in order', () => {
    // Out 5.00, in 5.00, out 5.00 on one day: two lines with the same day, amount and balance.
    const out1 = csvLine({
      position: 0,
      started: '2026-01-04 08:00:00',
      completed: '2026-01-04 08:00:05',
      amount: eur(-500),
      fee: eur(0),
      balance: eur(9500),
      text: 'Kiosk',
    })
    const back = csvLine({
      position: 1,
      started: '2026-01-04 09:00:00',
      completed: '2026-01-04 09:00:05',
      amount: eur(500),
      fee: eur(0),
      balance: eur(10000),
      text: 'Kiosk',
    })
    const out2 = csvLine({
      position: 2,
      started: '2026-01-04 10:00:00',
      completed: '2026-01-04 10:00:05',
      amount: eur(-500),
      fee: eur(0),
      balance: eur(9500),
      text: 'Kiosk',
    })
    const pdfOut = (position: number) =>
      input(
        pdfLine({ position, amount: eur(-500), fee: eur(0), balance: eur(9500), text: 'Kiosk' }),
      )
    const pdf1 = pdfOut(0)
    const pdf2 = pdfOut(2)

    // Both CSV twins recorded earlier: the PDF's twins join them in order.
    const rows = recordAll([out1, back, out2].map((l) => input(l)))
    const { keyed, found } = look([pdf1, pdf2], rows)
    expect(keyed.map((k) => k.occurrence)).toEqual([1, 2])
    expect(found.get(pdf1.ref)).toEqual({ kind: 'bridged', row: rows[0] })
    expect(found.get(pdf2.ref)).toEqual({ kind: 'bridged', row: rows[2] })
    // Whatever order the rows come in.
    const shuffled = [rows[2]!, rows[1]!, rows[0]!]
    expect(look([pdf1, pdf2], shuffled).found.get(pdf1.ref)).toEqual({
      kind: 'bridged',
      row: rows[0],
    })

    // Only the first twin recorded: the second is new.
    const firstOnly = recordAll([input(out1)])
    const partly = look([pdf1, pdf2], firstOnly).found
    expect(partly.get(pdf1.ref)).toEqual({ kind: 'bridged', row: firstOnly[0] })
    expect(partly.get(pdf2.ref)).toEqual({ kind: 'new' })

    // Within one review too.
    const inputs = [input(out1), input(back), input(out2), pdf1, pdf2]
    const { keyed: together } = assignOccurrences(inputs)
    expect(bridgeInReview(together)).toEqual(
      new Map([
        [pdf1.ref, `${CSV_FILE}:0`],
        [pdf2.ref, `${CSV_FILE}:2`],
      ]),
    )
  })

  it('a twin seen by its key keeps its place in the bridge', () => {
    // The PDF of the day was recorded, then a CSV export holding only the first twin.
    const out1 = csvLine({
      position: 0,
      started: '2026-01-04 08:00:00',
      completed: '2026-01-04 08:00:05',
      amount: eur(-500),
      fee: eur(0),
      balance: eur(9500),
    })
    const out2 = csvLine({
      position: 2,
      started: '2026-01-04 10:00:00',
      completed: '2026-01-04 10:00:05',
      amount: eur(-500),
      fee: eur(0),
      balance: eur(9500),
    })
    const pdfRows = recordAll([
      input(pdfLine({ position: 0, amount: eur(-500), fee: eur(0), balance: eur(9500) })),
      input(pdfLine({ position: 2, amount: eur(-500), fee: eur(0), balance: eur(9500) })),
    ])
    const csvRows = recordAll([input(out1)])
    // A second export holds both twins: the first is seen by its key, the second joins the
    // second PDF row, not the first one.
    const second = [input(out1, { file_id: CSV_FILE_2 }), input(out2, { file_id: CSV_FILE_2 })]
    const { found } = look(second, [...pdfRows, ...csvRows])
    expect(found.get(second[0]!.ref)).toEqual({ kind: 'seen', row: csvRows[0] })
    expect(found.get(second[1]!.ref)).toEqual({ kind: 'bridged', row: pdfRows[1] })
  })

  it('a savings line counts each other source on its own', () => {
    // One deposit recorded from both the CSV and the PDF: two rows, one bank line.
    const csvRows = recordAll([input(csvInterest(), { account_id: HOLIDAY })])
    const pdfRows = recordAll([
      input(
        pdfLine({
          product: 'Deposit',
          pocket: 'Holiday',
          amount: eur(9),
          fee: eur(0),
          balance: eur(100009),
        }),
        { account_id: HOLIDAY, file_id: PDF_FILE },
      ),
    ])
    // The savings statement holds that deposit and a second one, the same day and amount.
    const s1 = input(savingsLine({ position: 0 }), { account_id: HOLIDAY })
    const s2 = input(savingsLine({ position: 1, balance: eur(25018) }), { account_id: HOLIDAY })
    const { found } = look([s1, s2], [...csvRows, ...pdfRows])
    expect(found.get(s1.ref)).toEqual({ kind: 'bridged', row: csvRows[0] })
    expect(found.get(s2.ref)).toEqual({ kind: 'new' })
  })

  it('a PDF amount written with other decimals still bridges', () => {
    const at = (value: number, scale: number) => ({ value, scale, currency: 'EUR' })
    const rows = recordAll([input(csvLine())])
    // −14.930 and 442.070: the same amounts as the CSV's, with a third decimal.
    const pdf = input(pdfLine({ amount: at(-14930, 3), balance: at(442070, 3) }))
    expect(bridgesOf(pdf.line, BERLIN)).toEqual(['stmt|Current|2026-01-04|-14.93|442.07'])
    expect(look([pdf], rows).found.get(pdf.ref)).toEqual({ kind: 'bridged', row: rows[0] })
  })

  it('a savings line paired with a PDF line is the same as that line’s CSV line', () => {
    // Started just before midnight, completed just after: the CSV's pocket bridge is on the
    // Started day, the PDF's and the savings statement's on the next day.
    const csv = input(
      csvInterest({
        position: 3,
        type: 'Transfer',
        kind: 'transfer',
        text: 'To EUR Holiday',
        started: '2026-01-04 23:59:58',
        completed: '2026-01-05 00:00:02',
        amount: eur(5000),
        fee: eur(0),
        balance: eur(105000),
      }),
      { account_id: HOLIDAY },
    )
    const pdf = input(
      pdfLine({
        position: 4,
        product: 'Deposit',
        pocket: 'Holiday',
        date: '2026-01-05',
        amount: eur(5000),
        fee: eur(0),
        balance: eur(105000),
        text: 'To EUR Holiday',
      }),
      { account_id: HOLIDAY },
    )
    const saving = input(
      savingsLine({
        position: 5,
        date: '2026-01-05',
        amount: eur(5000),
        balance: eur(30000),
        kind: 'transfer',
        text: 'Deposit to "Holiday"',
      }),
      { account_id: HOLIDAY },
    )
    expect(bridgesOf(csv.line, BERLIN)[1]).toBe('pocket|2026-01-04|50.00')
    expect(bridgesOf(saving.line, BERLIN)).toEqual(['pocket|2026-01-05|50.00'])
    const { keyed } = assignOccurrences([csv, pdf, saving])
    expect(bridgeInReview(keyed)).toEqual(
      new Map([
        [pdf.ref, csv.ref],
        [saving.ref, csv.ref],
      ]),
    )
  })
})
