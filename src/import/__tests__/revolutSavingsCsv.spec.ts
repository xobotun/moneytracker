import { describe, expect, it } from 'vitest'
import { compareRuns } from '../pdfText'
import { readStatement } from '../detect'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import { assignOccurrences, lineKeyOf } from '../keys'
import { revolutCsv } from '../revolutCsv'
import { revolutSavings } from '../revolutSavings'
import type { ParsedLine, TextRun } from '../types'
import { page, row, type Column } from './runFixtures'
import { eur } from './fixtures'

// A Revolut savings statement exported as CSV (MTKR-341): the same table as the savings
// statement's PDF, one pocket's deposits, withdrawals and daily net interest. Every value is
// made up.

const HEADER = 'Date,Description,Gross Interest,Money in,Money out,Balance'
const POCKET = 'Holiday'
const file = { name: 'savings.csv', bytes: new ArrayBuffer(0) }

/** The statement's rows as the CSV writes them: a date with a comma, amounts with € and a group comma. */
const ROWS: string[][] = [
  ['Jul 3, 2026', `Deposit to '${POCKET}'`, '', '€1,500.00', '', '€1,500.00'],
  [
    'Jul 4, 2026',
    `Net Interest Paid to '${POCKET}' for Jul 4, 2026`,
    '2.25%',
    '€0.09',
    '',
    '€1,500.09',
  ],
  ['Jul 9, 2026', `Withdrawal from '${POCKET}'`, '', '', '€200.00', '€1,300.09'],
]

const quote = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

function csvText(
  rows: readonly string[][] = ROWS,
  {
    header = HEADER,
    eol = '\n',
    bom = false,
  }: { header?: string; eol?: string; bom?: boolean } = {},
): string {
  return (bom ? '﻿' : '') + [header, ...rows.map((r) => r.map(quote).join(','))].join(eol) + eol
}

const read = (text: string) => revolutSavings.read(file, text, null)

/** The same rows on a savings statement PDF page. */
const SAVINGS_COLUMNS: readonly Column[] = [
  { name: 'Date', x: 40 },
  { name: 'Description', x: 110 },
  { name: 'Gross interest', x: 300 },
  { name: 'Money in', x: 380 },
  { name: 'Money out', x: 450 },
  { name: 'Balance', x: 520 },
]
function pdfOf(rows: readonly string[][]): TextRun[] {
  const runs = page(
    1,
    rows.map(([date, text, rate, moneyIn, out, balance]) =>
      row(date!, text!, {
        ...(moneyIn ? { in: moneyIn } : {}),
        ...(out ? { out } : {}),
        balance: balance!,
        ...(rate ? { more: { 'Gross interest': rate } } : {}),
      }),
    ),
    SAVINGS_COLUMNS,
  )
  return [
    ...runs,
    { page: 1, x: 360, y: 759, size: 22, width: 188, text: 'Savings Statement' },
    { page: 1, x: 48, y: 40, size: 9, width: 240, text: '© 2026 Revolut Bank UAB' },
  ].sort(compareRuns)
}

/** What makes two lines one: everything but where the row sat on a PDF page. */
const comparable = (l: ParsedLine) => ({ ...l, pdf: null, key: lineKeyOf(l, 'Europe/Berlin') })

describe('STMT-05.14 a savings statement exported as CSV', () => {
  it('STMT-05.14 is recognised by its header and read as a savings statement', async () => {
    const result = await readStatement({
      name: 'statement.csv',
      bytes: new TextEncoder().encode(csvText()).buffer as ArrayBuffer,
    })
    expect(result.error).toBeNull()
    expect(result.format).toBe('revolut-savings-pdf')
    expect(
      result.lines.map((l) => [l.date, l.amount, l.balance, l.kind, l.type, l.pocket]),
    ).toEqual([
      ['2026-07-03', eur(150000), eur(150000), 'transfer', 'Deposit', POCKET],
      ['2026-07-04', eur(9), eur(150009), 'interest', 'Interest', POCKET],
      ['2026-07-09', eur(-20000), eur(130009), 'transfer', 'Withdrawal', POCKET],
    ])
    expect(result.lines.every((l) => l.source === 'revolut-savings-pdf')).toBe(true)
    expect(result.hints.pockets).toEqual([POCKET])
    expect(result.period).toEqual({ from: '2026-07-03', to: '2026-07-09' })
    expect(result.balance_models).toEqual({ Deposit: 'per_pocket' })
  })

  it('STMT-05.14 gives the same lines as the PDF of the same statement, so one adds nothing to the other', async () => {
    const fromCsv = await read(csvText())
    const fromPdf = await revolutSavings.read(
      { name: 'savings.pdf', bytes: new ArrayBuffer(0) },
      null,
      pdfOf(ROWS),
    )
    expect(fromCsv.lines.map(comparable)).toEqual(fromPdf.lines.map(comparable))
    // The rate is kept under the column's name as the PDF reader keeps it.
    expect(fromCsv.lines[1]!.raw['Gross interest']).toBe('2.25%')
  })

  it('STMT-05.14 staged together with its PDF, each line is keyed once and the other file holds copies', async () => {
    const files = [
      { id: asUuid('0194a000-0000-7000-8000-000000000001'), lines: (await read(csvText())).lines },
      {
        id: asUuid('0194a000-0000-7000-8000-000000000002'),
        lines: (
          await revolutSavings.read(
            { name: 'savings.pdf', bytes: new ArrayBuffer(0) },
            null,
            pdfOf(ROWS),
          )
        ).lines,
      },
    ]
    const { keyed, copies } = assignOccurrences(
      files.flatMap((f) =>
        f.lines.map((line) => ({
          ref: `${f.id}:${line.position}`,
          file_id: f.id,
          account_id: asShortId('holidayAcct1'),
          line,
          zone: 'Europe/Berlin',
        })),
      ),
    )
    expect(keyed).toHaveLength(ROWS.length)
    expect(copies).toHaveLength(ROWS.length)
  })

  it('STMT-05.14 names no holder and keeps no place on a page', async () => {
    const parsed = await read(csvText())
    expect(parsed.hints.holders).toBeUndefined()
    expect(parsed.lines.every((l) => l.pdf === null)).toBe(true)
  })

  it('STMT-05.14 reads a BOM, CRLF line ends, the columns in another order and an extra column', async () => {
    const order = [5, 0, 3, 1, 4, 2]
    const header = [...order.map((i) => HEADER.split(',')[i]!), 'Reference'].join(',')
    const rows = ROWS.map((r) => [...order.map((i) => r[i]!), 'X-1'])
    const parsed = await read(csvText(rows, { header, eol: '\r\n', bom: true }))
    expect(parsed.lines.map(comparable)).toEqual((await read(csvText())).lines.map(comparable))
  })

  it('STMT-05.14 names a row with no Balance or the wrong number of fields in the note, by its spreadsheet row', async () => {
    const text = csvText([ROWS[0]!, [...ROWS[1]!.slice(0, 5), ''], ROWS[2]!]) + 'Jul 10\n'
    const parsed = await read(text)
    expect(parsed.lines.map((l) => l.date)).toEqual(['2026-07-03', '2026-07-09'])
    expect(parsed.note).toMatch(/^2 rows not read: row 3 \(it has no Balance\); row 5 \(/)
  })

  it('STMT-05.14 STMT-02.14 is not taken for an account CSV, nor the other way round, nor a CSV missing a savings column', () => {
    expect(revolutSavings.recognises(file, csvText(), null)).toBe(true)
    expect(revolutCsv.recognises(file, csvText(), null)).toBe(false)
    const account =
      'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n'
    expect(revolutSavings.recognises(file, account, null)).toBe(false)
    const noRate = csvText(ROWS, { header: 'Date,Description,Money in,Money out,Balance' })
    expect(revolutSavings.recognises(file, noRate, null)).toBe(false)
  })
})
