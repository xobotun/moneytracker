import { compareRuns, type PdfjsLike, type PdfTextItemLike } from '../pdfText'
import type { TextRun } from '../types'

// Text runs of statement pages, as `extractRuns` gives them, for the PDF
// parsers' tests, and a fake pdf.js that holds such pages. The layout follows
// the analysis report's (a header row of columns, rows of normal-size lines,
// small sub-lines under a row, page furniture above and below the table);
// every value is made up.

/** A fake pdf.js: what each `getDocument` was handed, and how many loading tasks were destroyed. */
export interface FakePdfjs extends PdfjsLike {
  received: Uint8Array[]
  destroyed: number
}

/**
 * A fake pdf.js whose PDF holds `pages` (page n at `pages[n - 1]`) of text items,
 * in the order `getTextContent` gives them, or fails to open with `pages` when
 * that is an Error.
 */
export function fakePdfjsOfItems(pages: PdfTextItemLike[][] | Error): FakePdfjs {
  const fake: FakePdfjs = {
    received: [],
    destroyed: 0,
    getDocument({ data }) {
      fake.received.push(data)
      return {
        promise:
          pages instanceof Error
            ? Promise.reject(pages)
            : Promise.resolve({
                numPages: pages.length,
                getPage: async (n: number) => ({
                  getTextContent: async () => ({ items: pages[n - 1] ?? [] }),
                }),
              }),
        destroy: async () => {
          fake.destroyed++
        },
      }
    },
  }
  return fake
}

/**
 * A fake pdf.js whose PDF holds `pages` of runs (page n's at `pages[n - 1]`,
 * as `page(n, …)` makes them), turned back into pdf.js text items with
 * `transform` [size, 0, 0, size, x, y], so `extractRuns` gives the same runs.
 */
export function fakePdfjs(pages: TextRun[][]): FakePdfjs {
  return fakePdfjsOfItems(
    pages.map((runs, i) =>
      runs.map((run) => {
        if (run.page !== i + 1) {
          throw new Error(`A run of page ${run.page} is in the PDF's page ${i + 1}`)
        }
        return {
          str: run.text,
          transform: [run.size, 0, 0, run.size, run.x, run.y],
          width: run.width,
        }
      }),
    ),
  )
}

/** A column of a statement's table: its header text and the x where it and its values start. */
export interface Column {
  name: string
  x: number
}

/** The account statement's header. */
export const ACCOUNT_COLUMNS: readonly Column[] = [
  { name: 'Date', x: 40 },
  { name: 'Description', x: 120 },
  { name: 'Money out', x: 380 },
  { name: 'Money in', x: 450 },
  { name: 'Balance', x: 520 },
]

/** A statement row: its date and title (a `\n` wraps either onto the next line), its values by column name, its sub-lines. */
export interface FixtureRow {
  date: string
  title: string
  values: Record<string, string>
  sub: string[]
}

export interface RowValues {
  out?: string
  in?: string
  balance?: string
  /** Small sub-lines under the title (`To: …`, `Card: …`, `Reference: …`). */
  sub?: string[]
  /** A value under any other column, by its name (the savings statement's `Gross interest`). */
  more?: Record<string, string>
}

export function row(date: string, title: string, values: RowValues = {}): FixtureRow {
  const { out, in: moneyIn, balance, sub = [], more = {} } = values
  return {
    date,
    title,
    values: {
      ...(out === undefined ? {} : { 'Money out': out }),
      ...(moneyIn === undefined ? {} : { 'Money in': moneyIn }),
      ...(balance === undefined ? {} : { Balance: balance }),
      ...more,
    },
    sub,
  }
}

export const BODY_SIZE = 9
export const SUB_SIZE = 7
/** The header row's y; the rows go down from it. */
export const HEADER_Y = 700
/** The lowest y a row may reach; the footer's furniture is below it. */
export const BODY_BOTTOM = 80
const LINE = 12
const SUB_LINE = 10
const ROW_GAP = 6

/**
 * Page `n`: its furniture (title, "Generated on", bank name, legal lines, page
 * number), the header row of `columns`, and `rows` from the top down, each
 * value under the column of the same name. Runs come in reading order.
 */
export function page(
  n: number,
  rows: readonly FixtureRow[],
  columns: readonly Column[] = ACCOUNT_COLUMNS,
): TextRun[] {
  const runs: TextRun[] = []
  const put = (text: string, x: number, y: number, size: number) => {
    if (text !== '') runs.push({ page: n, x, y, size, width: text.length * size * 0.5, text })
  }
  const xOf = (name: string) => {
    const column = columns.find((c) => c.name === name)
    if (!column) throw new Error(`The header has no column "${name}"`)
    return column.x
  }

  put('EUR Statement', 40, 790, 16)
  put('Example Bank UAB', 400, 790, 8)
  put('Generated on Feb 1, 2026', 40, 772, 8)
  for (const column of columns) put(column.name, column.x, HEADER_Y, BODY_SIZE)

  let y = HEADER_Y
  for (const r of rows) {
    y -= LINE + ROW_GAP
    const top = y
    const dates = r.date.split('\n')
    const titles = r.title.split('\n')
    const lines = Math.max(dates.length, titles.length)
    for (let i = 0; i < lines; i++) {
      if (i > 0) y -= LINE
      put(dates[i] ?? '', xOf('Date'), y, BODY_SIZE)
      put(titles[i] ?? '', xOf('Description'), y, BODY_SIZE)
    }
    for (const [name, value] of Object.entries(r.values)) put(value, xOf(name), top, BODY_SIZE)
    for (const text of r.sub) {
      y -= SUB_LINE
      put(text, xOf('Description'), y, SUB_SIZE)
    }
    if (y < BODY_BOTTOM) throw new Error(`Page ${n} is full: split its rows over two pages`)
  }

  put('Example Bank UAB is a made-up bank, licensed by nobody.', 40, 60, SUB_SIZE)
  put('© 2026 Example Bank UAB', 40, 48, SUB_SIZE)
  put(`Page ${n}`, 500, 30, 8)
  return runs.sort(compareRuns)
}
