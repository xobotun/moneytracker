import { describe, expect, it } from 'vitest'
import { extractRuns, type PdfTextItemLike } from '../pdfText'
import {
  ACCOUNT_COLUMNS,
  BODY_BOTTOM,
  HEADER_Y,
  fakePdfjs,
  fakePdfjsOfItems,
  page,
  row,
} from './runFixtures'

/** A pdf.js text item at (x, y) in a font of `size`, as `getTextContent` gives it. */
function item(str: string, x: number, y: number, size = 9): PdfTextItemLike {
  return { str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.5 }
}

describe('extractRuns', () => {
  it('maps pdf.js items to runs, top to bottom', async () => {
    const pdfjs = fakePdfjsOfItems([
      [
        item('€12.34', 380, 688),
        { type: 'beginMarkedContent', id: 'mc0' },
        item('Date', 40, 700),
        item('', 40, 688),
        item('Jan 3, 2026', 40, 688),
        item('Description', 120, 700),
        item('To: Lidl Filiale, Berlin, DEU', 120, 678, 7),
        item('Lidl', 120, 688),
        { type: 'endMarkedContent' },
      ],
      [item('Page 2 of 2', 500, 30, 8), item('Balance', 520, 700)],
    ])

    const runs = await extractRuns(new ArrayBuffer(4), pdfjs)

    expect(runs).toEqual([
      { page: 1, x: 40, y: 700, size: 9, width: 18, text: 'Date' },
      { page: 1, x: 120, y: 700, size: 9, width: 49.5, text: 'Description' },
      { page: 1, x: 40, y: 688, size: 9, width: 49.5, text: 'Jan 3, 2026' },
      { page: 1, x: 120, y: 688, size: 9, width: 18, text: 'Lidl' },
      { page: 1, x: 380, y: 688, size: 9, width: 27, text: '€12.34' },
      { page: 1, x: 120, y: 678, size: 7, width: 101.5, text: 'To: Lidl Filiale, Berlin, DEU' },
      { page: 2, x: 520, y: 700, size: 9, width: 31.5, text: 'Balance' },
      { page: 2, x: 500, y: 30, size: 8, width: 44, text: 'Page 2 of 2' },
    ])
  })

  it('drops runs that hold only spaces', async () => {
    const pdfjs = fakePdfjsOfItems([
      [item('Lidl', 120, 688), item(' ', 140, 688), item('  ', 160, 688)],
    ])

    const runs = await extractRuns(new ArrayBuffer(4), pdfjs)

    expect(runs.map((r) => r.text)).toEqual(['Lidl'])
  })

  it('reads the size of a rotated or skewed font from its vertical axis', async () => {
    const pdfjs = fakePdfjsOfItems([
      [{ str: 'Lidl', transform: [0, 0, 6, 8, 120, 688], width: 18 }],
    ])

    const runs = await extractRuns(new ArrayBuffer(4), pdfjs)

    expect(runs[0]?.size).toBe(10)
  })

  it('ends the pdf.js worker after reading, and when the PDF fails to open', async () => {
    const read = fakePdfjs([page(1, [])])
    await extractRuns(new ArrayBuffer(4), read)
    const broken = fakePdfjsOfItems(new Error('Invalid PDF structure'))

    await expect(extractRuns(new ArrayBuffer(4), broken)).rejects.toThrow('Invalid PDF structure')
    expect([read.destroyed, broken.destroyed]).toEqual([1, 1])
  })

  it("hands pdf.js a copy, so the caller's bytes stay readable", async () => {
    const bytes = new Uint8Array([37, 80, 68, 70]).buffer
    const pdfjs = fakePdfjs([[]])

    await extractRuns(bytes, pdfjs)

    expect(pdfjs.received[0]).toEqual(new Uint8Array([37, 80, 68, 70]))
    expect(pdfjs.received[0]?.buffer).not.toBe(bytes)
  })
})

describe('runFixtures', () => {
  it('puts each value under the column of the same name, sub-lines small, in reading order', () => {
    const runs = page(1, [
      row('Jan 3, 2026', 'Lidl', { out: '€12.34', balance: '€456.78', sub: ['Card: ******1234'] }),
    ])
    const body = runs.filter((r) => r.y < HEADER_Y && r.y >= BODY_BOTTOM)

    expect(body.map((r) => [r.text, r.x, r.size])).toEqual([
      ['Jan 3, 2026', 40, 9],
      ['Lidl', 120, 9],
      ['€12.34', 380, 9],
      ['€456.78', 520, 9],
      ['Card: ******1234', 120, 7],
    ])
    expect(runs.filter((r) => r.y === HEADER_Y).map((r) => r.text)).toEqual(
      ACCOUNT_COLUMNS.map((c) => c.name),
    )
    expect(runs.some((r) => r.text === 'Page 1')).toBe(true)
  })

  it('takes another header and a value under any of its columns', () => {
    const columns = [
      { name: 'Date', x: 40 },
      { name: 'Description', x: 100 },
      { name: 'Gross interest', x: 300 },
      { name: 'Money in', x: 380 },
      { name: 'Money out', x: 450 },
      { name: 'Balance', x: 520 },
    ]
    const runs = page(
      2,
      [
        row('Jan 4, 2026', 'Net interest paid', {
          in: '€0.09',
          more: { 'Gross interest': '2.00%' },
        }),
      ],
      columns,
    )

    expect(runs.find((r) => r.text === '2.00%')?.x).toBe(300)
    expect(runs.find((r) => r.text === '€0.09')?.x).toBe(380)
    expect(runs.every((r) => r.page === 2)).toBe(true)
  })

  it('wraps a date or a title written with a line break onto the next line', () => {
    const runs = page(1, [row('Aug 10,\n2026', 'Net interest paid to\n"Holiday"', { in: '€0.09' })])
    const date = runs.filter(
      (r) => r.x === 40 && r.size === 9 && r.y < HEADER_Y && r.y >= BODY_BOTTOM,
    )

    expect(date.map((r) => r.text)).toEqual(['Aug 10,', '2026'])
    expect(runs.find((r) => r.text === '"Holiday"')?.y).toBe(date[1]?.y)
  })

  it('fakes a pdf.js from which extractRuns reads the same pages back', async () => {
    const first = page(1, [
      row('Jan 3, 2026', 'Lidl', { out: '€12.34', balance: '€456.78', sub: ['Card: ******1234'] }),
    ])
    const second = page(2, [row('Jan 4, 2026', 'Transfer from A Person', { in: '€50.00' })])
    const pdfjs = fakePdfjs([first, second])

    expect(await extractRuns(new ArrayBuffer(4), pdfjs)).toEqual([...first, ...second])
    expect(pdfjs.destroyed).toBe(1)
  })

  it('refuses to fake a PDF with a page in the wrong place', () => {
    expect(() => fakePdfjs([page(2, [])])).toThrow("A run of page 2 is in the PDF's page 1")
  })

  it('refuses a value under a column the header lacks', () => {
    expect(() =>
      page(1, [row('Jan 4, 2026', 'x', { more: { 'Gross interest': '2.00%' } })]),
    ).toThrow('Gross interest')
  })
})
