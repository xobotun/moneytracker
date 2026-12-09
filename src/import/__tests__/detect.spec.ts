import { describe, expect, it } from 'vitest'
import { csv, row } from './csvFixtures'
import { READERS, readStatement, readerOf, type FormatReader } from '../detect'
import { compareRuns } from '../pdfText'
import type { TextRun } from '../types'
import {
  fakePdfjs,
  fakePdfjsOfItems,
  page,
  row as runRow,
  type Column,
  type FixtureRow,
} from './runFixtures'

const bytesOf = (s: string): ArrayBuffer => {
  const u = new TextEncoder().encode(s)
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer
}
const PDF_BYTES = bytesOf('%PDF-1.7\nmade-up bytes')

function run(n: number, text: string, x: number, y: number, size = 9): TextRun {
  return { page: n, x, y, size, width: text.length * size * 0.5, text }
}

/** A made-up page of Revolut's account statement: its bank name and a section heading above the header row. */
function accountPage(rows: readonly FixtureRow[]): TextRun[] {
  return [
    ...page(1, rows),
    run(1, 'Revolut Bank UAB', 365, 760, 8),
    run(1, 'Account transactions from January 1, 2026 to January 31, 2026', 40, 725, 12),
  ].sort(compareRuns)
}

const SAVINGS_COLUMNS: readonly Column[] = [
  { name: 'Date', x: 40 },
  { name: 'Description', x: 110 },
  { name: 'Gross interest', x: 300 },
  { name: 'Money in', x: 380 },
  { name: 'Money out', x: 450 },
  { name: 'Balance', x: 520 },
]

/** A made-up page of Revolut's savings statement of the pocket Holiday. */
function savingsPage(rows: readonly FixtureRow[]): TextRun[] {
  return [
    ...page(1, rows, SAVINGS_COLUMNS),
    run(1, 'Savings Statement', 360, 759, 22),
    run(1, '© 2026 Revolut Bank UAB', 48, 40, 9),
  ].sort(compareRuns)
}

describe('readStatement', () => {
  it('recognises a Revolut CSV by its header', async () => {
    const r = await readStatement({ name: 'a.csv', bytes: bytesOf(csv(row())) })
    expect(r.format).toBe('revolut-csv')
    expect(r.lines).toHaveLength(1)
    expect(r.note).toBeNull()
  })

  it('lists anything else as not recognised', async () => {
    const notPdfjs = async () => fakePdfjsOfItems(new Error('Invalid PDF structure.'))
    for (const bytes of [bytesOf('a,b\n1,2\n'), PDF_BYTES]) {
      const r = await readStatement({ name: 'x', bytes }, notPdfjs)
      expect(r.format).toBe('unknown')
      expect(r.note).toBe('Not recognised')
      expect(r.lines).toEqual([])
      expect(r.hints.file_name).toBe('x')
    }
  })

  it('hashes the bytes', async () => {
    const r = await readStatement({ name: 'a.txt', bytes: bytesOf('abc') })
    expect(r.content_hash).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('gives a PDF to the readers as its text runs, with no text', async () => {
    const seen: { text: string | null; runs: readonly TextRun[] | null }[] = []
    const spy: FormatReader = {
      format: 'revolut-pdf',
      balance_models: {},
      fee_on_top: true,
      recognises: (_f, text, runs) => {
        seen.push({ text, runs })
        return false
      },
      read: () => Promise.reject(new Error('unused')),
    }
    READERS.unshift(spy)
    const runs = [run(1, 'A made-up letter', 40, 700)]
    try {
      await readStatement({ name: 'a.pdf', bytes: PDF_BYTES }, async () => fakePdfjs([runs]))
    } finally {
      READERS.splice(READERS.indexOf(spy), 1)
    }
    expect(seen).toEqual([{ text: null, runs }])
  })

  it('recognises a Revolut PDF and a savings statement', async () => {
    const account = accountPage([
      runRow('Jan 3, 2026', 'Lidl', {
        out: '€12.34',
        balance: '€456.78',
        sub: ['Card: ******1234'],
      }),
    ])
    const savings = savingsPage([
      runRow('Jan 4, 2026', 'Deposit to "Holiday"', { in: '€500.00', balance: '€500.00' }),
    ])
    const a = await readStatement({ name: 'a.pdf', bytes: PDF_BYTES }, async () =>
      fakePdfjs([account]),
    )
    const s = await readStatement({ name: 's.pdf', bytes: PDF_BYTES }, async () =>
      fakePdfjs([savings]),
    )
    expect(a).toMatchObject({ format: 'revolut-pdf', note: null, error: null })
    expect(a.lines).toHaveLength(1)
    expect(a.lines[0]).toMatchObject({ date: '2026-01-03', text: 'Lidl' })
    expect(s).toMatchObject({ format: 'revolut-savings-pdf', note: null, error: null })
    expect(s.lines).toHaveLength(1)
    expect(s.lines[0]).toMatchObject({ date: '2026-01-04', pocket: 'Holiday' })
    // Each is recognised by its own reader only.
    const recognising = (runs: TextRun[]) =>
      READERS.filter((r) => r.recognises({ name: 'x.pdf', bytes: PDF_BYTES }, null, runs)).map(
        (r) => r.format,
      )
    expect(recognising(account)).toEqual(['revolut-pdf'])
    expect(recognising(savings)).toEqual(['revolut-savings-pdf'])
  })

  it('lists a PDF whose dates cannot be read as Not readable, with the reason', async () => {
    const account = accountPage([
      runRow('3 Smarch 2026', 'Lidl', { out: '€12.34', balance: '€456.78' }),
    ])
    const r = await readStatement({ name: 'a.pdf', bytes: PDF_BYTES }, async () =>
      fakePdfjs([account]),
    )
    expect(r.format).toBe('unknown')
    expect(r.note).toBe('Not readable')
    expect(r.error).toMatch(/Cannot read the date "3 Smarch 2026"/)
    expect(r.lines).toEqual([])
  })

  it('lists a PDF as not readable when pdf.js does not load', async () => {
    const r = await readStatement({ name: 'a.pdf', bytes: PDF_BYTES }, async () => {
      throw new Error('chunk failed')
    })
    expect(r).toMatchObject({ format: 'unknown', note: 'Not readable' })
    expect(r.error).toMatch(/chunk failed/)
  })

  it('lists a file it cannot read with its reason and keeps the others', async () => {
    const good = bytesOf(csv(row()))
    const bad = bytesOf(csv(row(), '"Card Payment,Current'))
    const [a, b] = await Promise.all([
      readStatement({ name: 'good.csv', bytes: good }),
      readStatement({ name: 'bad.csv', bytes: bad }),
    ])
    expect(a.lines).toHaveLength(1)
    expect(a.error).toBeNull()
    expect(b.format).toBe('unknown')
    expect(b.lines).toEqual([])
    expect(b.note).toBe('Not readable')
    expect(b.error).toMatch(/Revolut CSV/)
    expect(b.hints.file_name).toBe('bad.csv')
    expect(b.content_hash).toHaveLength(64)
  })

  it('stages the rows of a CSV it understands and names the row it cannot read', async () => {
    const r = await readStatement({
      name: 'part.csv',
      bytes: bytesOf(csv(row(), row({ State: 'WEIRD' }))),
    })
    expect(r.format).toBe('revolut-csv')
    expect(r.lines).toHaveLength(1)
    expect(r.error).toBeNull()
    expect(r.note).toBe('1 row not read: row 3 (unknown state "WEIRD")')
  })

  it('finds a staged file’s reader by its format', () => {
    expect(readerOf('revolut-csv')?.balance_models).toMatchObject({ Current: 'per_line' })
    expect(readerOf('revolut-savings-pdf')?.balance_models).toEqual({ Deposit: 'per_pocket' })
    expect(readerOf('unknown')).toBeNull()
  })
})
