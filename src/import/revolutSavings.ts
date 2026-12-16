import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { FormatReader } from './detect'
import { inferDateStyle, parseDate } from './parse/dates'
import { MONTH_NAMES, foldMonth } from './parse/months'
import { readAmount, type NumberStyle } from './parse/numbers'
import { canonicalHeader, columnKey, hasColumns, headerNames } from './revolutCsv'
import { isHeaderFurniture, isNameLike } from './revolutPdf'
import type { BalanceModel, LineKind, ParsedFile, ParsedLine, PdfExtras, TextRun } from './types'
import { RowUnreadable, inferStyleLeavingUnreadable, unreadNote } from './unreadRows'

// The Revolut savings statement: one pocket's deposits, withdrawals and daily net interest
// (design §7.3). Columns: Date | Description | Gross interest | Money in | Money out | Balance.
// The "Gross interest" column holds the rate, so it is kept in `raw` only. The balance is the
// pocket's own; the bridge to the CSV and the account PDF carries no balance (Pavel, 2026-11-29).
//
// Revolut exports the statement as a PDF and as a CSV of the same table (MTKR-341, STMT-05.14):
// both are this format, and their lines are the same lines (same source, same keys), so one adds
// nothing to the other. Only the PDF says whose it is and where a row sits on a page. Column
// names are compared whatever their case ("Gross Interest" in the CSV and in a newer PDF).

// papaparse is loaded on first use (dynamic import), like the account CSV's reader.
async function loadPapa() {
  return (await import('papaparse')).default
}

export const SAVINGS_BALANCE_MODELS: Record<string, BalanceModel> = { Deposit: 'per_pocket' }

const COLUMN_NAMES = [
  'Date',
  'Description',
  'Gross interest',
  'Money in',
  'Money out',
  'Balance',
] as const
type ColumnName = (typeof COLUMN_NAMES)[number]
type Cells = Record<ColumnName, string>

const SYMBOLS: Record<string, string> = { '€': 'EUR', $: 'USD', '£': 'GBP' }
/** Text smaller than this (legal notes) is not table content. */
const MIN_SIZE = 8
const SAME_LINE = 2
/**
 * How far from the line holding Date and Description a header cell's other lines may sit, in
 * that line's text sizes: a narrow column wraps its name, its first word above that line and the
 * rest below (a newer statement's "Gross" / "Interest", "Money" / "out", half a size away).
 */
const HEADER_BAND = 1.5
/** How far a value may stick out of its header's span and still belong to the column. */
const SPAN_SLACK = 6
/** Runs starting left of this x are on the left half of the page, where the holder's name is. */
const LEFT_HALF = 300

interface Header {
  columns: { name: ColumnName; from: number; to: number }[]
}

function sameLine(runs: TextRun[]): TextRun[][] {
  const lines: TextRun[][] = []
  for (const run of runs) {
    const last = lines[lines.length - 1]
    if (last && last[0]!.page === run.page && Math.abs(last[0]!.y - run.y) <= SAME_LINE) {
      last.push(run)
    } else {
      lines.push([run])
    }
  }
  return lines
}

/** Whether a line holds the Date and Description headers: the line a table header is read from. */
function startsHeader(line: readonly TextRun[]): boolean {
  const names = new Set(line.map((r) => columnKey(r.text)))
  return names.has(columnKey('Date')) && names.has(columnKey('Description'))
}

/** The columns `runs` name, as one header: runs whose spans overlap are one cell, its words top to bottom. */
function headerOf(runs: readonly TextRun[]): Header | null {
  const cells: { runs: TextRun[]; from: number; to: number }[] = []
  for (const run of [...runs].sort((a, b) => a.x - b.x)) {
    const cell = cells.find((c) => run.x < c.to && c.from < run.x + run.width)
    if (cell) {
      cell.runs.push(run)
      cell.from = Math.min(cell.from, run.x)
      cell.to = Math.max(cell.to, run.x + run.width)
    } else cells.push({ runs: [run], from: run.x, to: run.x + run.width })
  }
  const named = cells.map((c) => ({
    key: columnKey(
      [...c.runs]
        .sort((a, b) => b.y - a.y || a.x - b.x)
        .map((r) => r.text)
        .join(' '),
    ),
    from: c.from,
    to: c.to,
  }))
  const columns: Header['columns'] = []
  for (const name of COLUMN_NAMES) {
    const cell = named.find((c) => c.key === columnKey(name))
    if (!cell) return null
    columns.push({ name, from: cell.from, to: cell.to })
  }
  return { columns }
}

/**
 * The table header `lines[i]` holds (STMT-05.15): the line alone when it names every column, else
 * read with the lines just above it, below it, or both, where a narrow column wraps its name, each
 * column then spanning its cell's runs. Null when `lines[i]` has no Date and Description, or no
 * such reading names every column. `band` lists the indices of the lines the header takes.
 */
function headerAt(lines: readonly TextRun[][], i: number): { header: Header; band: number[] } | null {
  const anchor = lines[i]!
  if (!startsHeader(anchor)) return null
  const reach = HEADER_BAND * Math.max(...anchor.map((r) => r.size))
  const near = (j: number) =>
    lines[j] !== undefined &&
    lines[j]![0]!.page === anchor[0]!.page &&
    Math.abs(lines[j]![0]!.y - anchor[0]!.y) <= reach
  const above: number[] = []
  const below: number[] = []
  for (let j = i - 1; near(j); j--) above.unshift(j)
  for (let j = i + 1; near(j); j++) below.push(j)
  for (const band of [[i], [...above, i], [i, ...below], [...above, i, ...below]]) {
    const header = headerOf(band.flatMap((j) => lines[j]!))
    if (header) return { header, band }
  }
  return null
}

function columnOf(run: TextRun, header: Header): ColumnName {
  const [date, description, gross] = header.columns as [
    Header['columns'][number],
    Header['columns'][number],
    Header['columns'][number],
  ]
  if (run.x < description.from - SAME_LINE) return date.name
  if (run.x < gross.from - SPAN_SLACK) return description.name
  // Values are left-aligned under the rate and right-aligned under the amounts: the column
  // whose header span the value overlaps most.
  let best: { name: ColumnName; overlap: number } | null = null
  for (const column of header.columns.slice(2)) {
    const overlap =
      Math.min(run.x + run.width, column.to + SPAN_SLACK) -
      Math.max(run.x, column.from - SPAN_SLACK)
    if (overlap > 0 && (best === null || overlap > best.overlap))
      best = { name: column.name, overlap }
  }
  if (best) return best.name
  const centre = run.x + run.width / 2
  return header.columns
    .slice(2)
    .reduce((a, b) =>
      Math.abs((a.from + a.to) / 2 - centre) <= Math.abs((b.from + b.to) / 2 - centre) ? a : b,
    ).name
}

function startsDate(text: string): boolean {
  const words = text.trim().split(/[\s.,/-]+/)
  const first = words[0] ?? ''
  if (MONTH_NAMES.has(foldMonth(first))) return true
  // A number opens a row only as a date: `28.11.2026`, `28 Nov 2026`; a note's "12 Notes" does not.
  return (
    /^\d{1,4}$/.test(first) &&
    (/^\d{1,4}[./-]\d{1,2}[./-]\d{1,4}/.test(text.trim()) ||
      MONTH_NAMES.has(foldMonth(words[1] ?? '')))
  )
}

function emptyCells(): Cells {
  return {
    Date: '',
    Description: '',
    'Gross interest': '',
    'Money in': '',
    'Money out': '',
    Balance: '',
  }
}

type Area = NonNullable<PdfExtras['area']>

/** A row of the table: its cells' texts and where it sits, for the dialog's crop. */
interface TableRow {
  cells: Cells
  /**
   * The row on the PDF page it starts on (a part carried over to the next page is left out);
   * null for a CSV's row, which sits on no page.
   */
  area: Area | null
  /** The row as a message names it: the table's nth for a PDF, the spreadsheet's for a CSV. */
  number: number
  /** Its place among the file's rows, read or not: the line's `position`. */
  position: number
}

/** Where `runs` sit on their page, as the account PDF's reader records a row (`PdfExtras.area`). */
function areaOf(runs: readonly TextRun[]): Area {
  return {
    page: runs[0]!.page,
    top: Math.max(...runs.map((r) => r.y + r.size)),
    bottom: Math.min(...runs.map((r) => r.y)),
  }
}

/**
 * The table's rows as their cells' texts: wrapped cells and rows split by a page break are joined.
 * A statement with no table header is refused, naming the columns looked for.
 */
function tableRows(runs: readonly TextRun[]): TableRow[] {
  const lines = sameLine(runs.filter((r) => r.size >= MIN_SIZE))
  // The headers first, so a header line above the one holding Date (a wrapped name's first word)
  // is never read as a row's, nor its line below glued to a row carried over from the page before.
  const headers = new Map<number, Header>()
  const headerLines = new Set<number>()
  lines.forEach((_, i) => {
    if (headerLines.has(i)) return
    const found = headerAt(lines, i)
    if (!found) return
    headers.set(i, found.header)
    for (const j of found.band) headerLines.add(j)
  })
  if (headers.size === 0) {
    throw new Error(
      `Revolut savings statement: no table header with the columns ${COLUMN_NAMES.join(', ')} was found`,
    )
  }
  const rows: TableRow[] = []
  let current: TableRow | null = null
  let currentRuns: TextRun[] = []
  let header: Header | null = null
  let ended = false
  let page = 0
  for (const [i, line] of lines.entries()) {
    if (line[0]!.page !== page) {
      page = line[0]!.page
      header = null
      ended = false
    }
    if (headerLines.has(i)) {
      header = headers.get(i) ?? header
      continue
    }
    if (!header || ended) continue
    const cells = emptyCells()
    for (const run of [...line].sort((a, b) => a.x - b.x)) {
      const name = columnOf(run, header)
      cells[name] = cells[name] === '' ? run.text.trim() : `${cells[name]} ${run.text.trim()}`
    }
    const date = cells['Date']
    const continues = date === '' || /^\d{4}$/.test(date)
    if (!continues && !startsDate(date)) {
      // The legal notes and page number below the table.
      ended = true
      continue
    }
    if (continues) {
      if (!current) continue
      for (const name of COLUMN_NAMES) {
        if (cells[name] !== '') {
          const was = current.cells[name]
          current.cells[name] = was === '' ? cells[name] : `${was} ${cells[name]}`
        }
      }
      if (line[0]!.page === current.area!.page) {
        currentRuns.push(...line)
        current.area = areaOf(currentRuns)
      }
    } else {
      currentRuns = [...line]
      current = { cells, area: areaOf(currentRuns), number: rows.length + 1, position: rows.length }
      rows.push(current)
    }
  }
  return rows
}

/** Whether a CSV's header names every column of the savings statement, whatever their case. */
function csvRecognised(text: string | null): text is string {
  const names = headerNames(text)
  return names !== null && hasColumns(names, COLUMN_NAMES)
}

/**
 * A savings statement CSV's rows by column name, in any order and case, other columns ignored
 * (STMT-05.14). A row with the wrong number of fields is named in `unread` by its spreadsheet row
 * (the header is row 1); any other parse error, such as a broken quote, refuses the file.
 */
async function csvRows(text: string): Promise<{ rows: TableRow[]; unread: { row: number; reason: string }[] }> {
  const Papa = await loadPapa()
  const parsed = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ''), {
    header: true,
    transformHeader: canonicalHeader(COLUMN_NAMES),
    skipEmptyLines: true,
    delimiter: ',',
  })
  const mismatch = new Map<number, string>()
  for (const e of parsed.errors) {
    if (e.type === 'FieldMismatch' && e.row !== undefined) mismatch.set(e.row, e.message)
    else
      throw new Error(
        `Revolut savings statement: ${e.row === undefined ? '' : `row ${e.row + 2}: `}${e.message}`,
      )
  }
  const rows: TableRow[] = []
  const unread: { row: number; reason: string }[] = []
  parsed.data.forEach((record, i) => {
    const reason = mismatch.get(i)
    if (reason !== undefined) return void unread.push({ row: i + 2, reason })
    const cells = emptyCells()
    for (const name of COLUMN_NAMES) cells[name] = (record[name] ?? '').trim()
    rows.push({ cells, area: null, number: i + 2, position: i })
  })
  return { rows, unread }
}

/**
 * The holder's name on page 1 (MTKR-324): the first line on the left half of the page once the
 * furniture (the title, when it was made, the period, the bank) is passed, above the balance
 * summary and the table. A line there that is no name gives none rather than a guess.
 */
function holderOf(runs: readonly TextRun[]): string | null {
  for (const line of sameLine(runs.filter((r) => r.page === 1))) {
    if (startsHeader(line) || /^balance summary$/i.test(line[0]!.text.trim())) return null
    const left = line.filter((r) => r.x < LEFT_HALF && r.text.trim() !== '')
    if (left.length === 0 || isHeaderFurniture(left.map((r) => r.text).join(' '))) continue
    return left.length === 1 && isNameLike(left[0]!.text) ? left[0]!.text.trim() : null
  }
  return null
}

interface Described {
  kind: LineKind
  type: string
  pocket: string | null
}

function describe(text: string): Described {
  const quoted = (rest: string) => /^(?:"(.+)"|'(.+)')/.exec(rest.trim())
  const deposit = /^deposit to /i.exec(text)
  if (deposit) {
    const m = quoted(text.slice(deposit[0].length))
    return { kind: 'transfer', type: 'Deposit', pocket: m ? (m[1] ?? m[2] ?? null) : null }
  }
  const withdrawal = /^withdrawal from /i.exec(text)
  if (withdrawal) {
    const m = quoted(text.slice(withdrawal[0].length))
    return { kind: 'transfer', type: 'Withdrawal', pocket: m ? (m[1] ?? m[2] ?? null) : null }
  }
  const interest = /^net interest paid to /i.exec(text)
  if (interest) {
    const m = quoted(text.slice(interest[0].length))
    return { kind: 'interest', type: 'Interest', pocket: m ? (m[1] ?? m[2] ?? null) : null }
  }
  return { kind: 'other', type: '', pocket: null }
}

function pdfRecognised(runs: readonly TextRun[] | null): runs is readonly TextRun[] {
  return (
    runs !== null &&
    runs.some((r) => /^savings statement$/i.test(r.text.trim())) &&
    runs.some((r) => /revolut/i.test(r.text))
  )
}

function fail(row: number, what: string): never {
  throw new Error(`Revolut savings statement: row ${row}: ${what}`)
}

export const revolutSavings: FormatReader = {
  format: 'revolut-savings-pdf',
  balance_models: SAVINGS_BALANCE_MODELS,
  // A pocket's lines carry no fee (`fee` 0): the rule changes nothing; it is Revolut's all the same.
  fee_on_top: true,
  recognises(_file, text, runs) {
    return pdfRecognised(runs) || csvRecognised(text)
  },
  async read(file, text, runs): Promise<ParsedFile> {
    const unread: { row: number; reason: string }[] = []
    let rows: TableRow[]
    if (pdfRecognised(runs)) {
      rows = tableRows(runs)
    } else if (csvRecognised(text)) {
      const read = await csvRows(text)
      rows = read.rows
      unread.push(...read.unread)
    } else {
      throw new Error('Revolut savings statement: the file is not a Revolut savings statement')
    }
    if (rows.length === 0) throw new Error('Revolut savings statement: the table has no rows')

    const dateStyle = inferDateStyle(
      rows.map((r) => r.cells['Date']),
      'MDY',
    )
    if ('error' in dateStyle) throw new Error(`Revolut savings statement: ${dateStyle.error}`)
    const dates = dateStyle
    // The amounts decide the style; a Balance that is no number at all leaves its row out and
    // does not decide (STMT-05.8).
    const numberStyle: NumberStyle | { error: string } = inferStyleLeavingUnreadable(
      rows.flatMap((r) => [r.cells['Money in'], r.cells['Money out']].filter((t) => t !== '')),
      rows.map((r) => r.cells['Balance']).filter((t) => t !== ''),
    )
    if ('error' in numberStyle) throw new Error(`Revolut savings statement: ${numberStyle.error}`)

    let currency: string | null = null
    const money = (
      text: string,
      number: number,
      what: string,
      opts: { negate?: boolean; leavesRowOut?: boolean } = {},
    ): MoneyAmount => {
      const negate = opts.negate ?? false
      const read = readAmount(text, numberStyle)
      if ('error' in read) {
        if (opts.leavesRowOut) throw new RowUnreadable(`${what}: ${read.error}`)
        return fail(number, `${what}: ${read.error}`)
      }
      // Money out is written unsigned (its column says the direction); the others cannot be negative.
      if (read.amount.negative && !negate) return fail(number, `${what} "${text}" is negative`)
      const code =
        read.amount.currency === null
          ? null
          : (SYMBOLS[read.amount.currency] ?? read.amount.currency)
      if (code === null || !/^[A-Z]{3}$/.test(code))
        return fail(number, `${what} "${text}" names no currency`)
      if (currency !== null && currency !== code)
        return fail(number, `${what} is in ${code}, not ${currency}`)
      currency = code
      const { value, scale } = read.amount
      return moneyAmount(negate && value !== 0 ? -value : value, scale, code)
    }

    const lines: ParsedLine[] = []
    for (const row of rows) {
      try {
        lines.push(lineOf(row))
      } catch (e) {
        if (!(e instanceof RowUnreadable)) throw e
        unread.push({ row: row.number, reason: e.message })
      }
    }
    unread.sort((a, b) => a.row - b.row)
    if (lines.length === 0) {
      throw new Error(
        `Revolut savings statement: no row could be read: ${unreadNote(unread) ?? 'the table has no rows'}`,
      )
    }

    function lineOf({ cells, area, number, position }: TableRow): ParsedLine {
      const date = parseDate(cells['Date'], dates)
      if (date === null) return fail(number, `the date "${cells['Date']}" is not readable`)
      const hasIn = cells['Money in'] !== ''
      const hasOut = cells['Money out'] !== ''
      if (hasIn === hasOut) return fail(number, 'it has not exactly one of Money in and Money out')
      const amount = hasIn
        ? money(cells['Money in'], number, 'Money in')
        : money(cells['Money out'], number, 'Money out', { negate: true })
      if (cells['Balance'] === '') throw new RowUnreadable('it has no Balance')
      const balance = money(cells['Balance'], number, 'Balance', { leavesRowOut: true })
      const text = cells['Description']
      const { kind, type, pocket } = describe(text)
      const raw: Record<string, string> = {}
      for (const name of COLUMN_NAMES) raw[name] = cells[name]
      return {
        source: 'revolut-savings-pdf',
        position,
        product: 'Deposit',
        currency: amount.currency,
        pocket,
        started: null,
        completed: null,
        date,
        amount,
        fee: moneyAmount(0, amount.scale, amount.currency),
        balance,
        kind,
        type,
        state: 'completed',
        text,
        // Only where the row sits, for the dialog's crop (MTKR-321): a savings line has no
        // purchase side, card or fee, and never gives the line it bridges to any (`mergedLine`).
        // A CSV's row sits on no page: no crop.
        pdf:
          area === null
            ? null
            : {
                purchase: null,
                rate: null,
                to: null,
                city: null,
                card: null,
                reference: null,
                iban: null,
                fee: null,
                area,
              },
        raw,
      }
    }

    const pockets: string[] = []
    for (const l of lines) if (l.pocket && !pockets.includes(l.pocket)) pockets.push(l.pocket)
    if (pockets.length !== 1 || lines.some((l) => l.pocket === null)) {
      throw new Error(
        pockets.length === 0
          ? 'Revolut savings statement: no line names a pocket'
          : lines.some((l) => l.pocket === null)
            ? 'Revolut savings statement: a line names no pocket'
            : `Revolut savings statement: the file names ${pockets.length} pockets, a statement is one pocket's`,
      )
    }
    const days = lines.map((l) => l.date!).sort()
    // Only the PDF says whose statement it is (STMT-05.12); the CSV names no one.
    const holder = runs === null ? null : holderOf(runs)
    return {
      format: 'revolut-savings-pdf',
      lines,
      note: unreadNote(unread),
      period: { from: days[0]!, to: days[days.length - 1]! },
      hints: {
        iban: null,
        card: null,
        currency: lines[0]!.currency,
        file_name: file.name,
        pockets,
        first_balance: null,
        ...(holder === null ? {} : { holders: [holder] }),
      },
      balance_models: SAVINGS_BALANCE_MODELS,
    }
  },
}
