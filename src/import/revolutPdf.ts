// The Revolut account statement PDF, read on its own (design §7.2): the text
// runs pdf.js places (src/import/pdfText.ts) become lines like the CSV's, with
// what only the PDF has in `pdf` (the original amount, Revolut's rate, the
// counterparty, the card, the reference, the IBAN, the fee, the row's area).
// Dates and numbers go through the shared module (src/import/parse/, §7.4).
//
// The layout, as the samples' analysis gives it (en-US): every page starts with
// furniture (title, "Generated on", the bank's name) and ends with more (help
// lines, the legal paragraph, the page number); page 1 also has the IBAN block
// and a balance summary. Each section starts with a heading ("Account
// transactions from … to …") and a header row of columns (Date or Start date,
// Description, Money out, Money in, and Balance where the section has one); the
// header row repeats at the top of every page. A row starts at a date in the
// first column; normal-size lines under it continue its title; small sub-lines
// carry `To:` or `From:` (the counterparty), `Card:`, `Reference:`, `Fee:` and
// Revolut's rate, and beside the fee and rate lines, in small type under an
// amount column, the amount before the fee and the original amount. Money out
// and Money in start at their header's x; Balance is right-aligned under its header.

import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { FormatReader, ReadFile } from './detect'
import { compareRuns } from './pdfText'
import { inferDateStyle, parseDate, type DateStyle } from './parse/dates'
import { parseAmount, type NumberStyle } from './parse/numbers'
import { POCKET_PRODUCTS, REVOLUT_BALANCE_MODELS, pocketOf } from './revolutCsv'
import type { BankState, LineKind, ParsedFile, ParsedLine, PdfExtras, TextRun } from './types'
import { RowUnreadable, inferStyleLeavingUnreadable, unreadNote } from './unreadRows'

/**
 * The currency symbols en-US formatting writes (`Intl.NumberFormat('en-US',
 * { style: 'currency' })`), by the code they stand for. Revolut's en-US
 * statement writes an original amount with one of them (`$12.34`) or with its
 * code (`8,000.00 AMD`); a symbol not listed names no currency.
 */
export const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  '€': 'EUR',
  $: 'USD',
  '£': 'GBP',
  '¥': 'JPY',
  '₹': 'INR',
  '₩': 'KRW',
  '₪': 'ILS',
  '₫': 'VND',
  '₱': 'PHP',
  A$: 'AUD',
  CA$: 'CAD',
  'CN¥': 'CNY',
  EC$: 'XCD',
  HK$: 'HKD',
  MX$: 'MXN',
  NT$: 'TWD',
  NZ$: 'NZD',
  R$: 'BRL',
}
/** What the number module counts as a currency besides symbols and three capitals. */
const SYMBOLS = Object.keys(CURRENCY_SYMBOLS)

interface Section {
  product: string
  state: BankState
}

/**
 * The sections by their heading's name. Pending and reverted lines are the
 * Current product's: every one in the samples is a card payment [checked].
 * "Personal and Group Pockets" is the CSV's `Savings` product [checked].
 */
const SECTIONS: Readonly<Record<string, Section>> = {
  Pending: { product: 'Current', state: 'pending' },
  'Account transactions': { product: 'Current', state: 'completed' },
  Reverted: { product: 'Current', state: 'reverted' },
  'Personal and Group Pockets transactions': { product: 'Savings', state: 'completed' },
  'Deposit transactions': { product: 'Deposit', state: 'completed' },
}
const HEADING = /^(Pending|Reverted|.+ transactions) from (.+) to (.+)$/

/** A run smaller than this share of the body size is a sub-line's. */
const SMALL = 0.9
/**
 * A line further below a row's last line than this many body sizes does not
 * belong to it. In the samples a wrapped title sits 1.5 body sizes below its
 * first line, the next row starts at least 2 below, and the footer is far lower.
 */
const ROW_GAP = 1.75

const OUT = 'Money out'
const IN = 'Money in'
const BALANCE = 'Balance'
const DESCRIPTION = 'Description'

interface Column {
  name: string
  x: number
  right: number
}
interface Columns {
  date: Column
  description: Column
  /** The columns right of Description: Money out, Money in, Balance. */
  amounts: Column[]
  bodySize: number
}

interface SubLine {
  label: string
  text: string
  /** Small runs under an amount column on this sub-line's line, by column. */
  amounts: Record<string, string>
}

interface RowDraft {
  page: number
  section: Section
  dateHeader: string
  descriptionHeader: string
  date: string
  title: string[]
  /** The row's normal-size runs under an amount column, by column. */
  values: Record<string, string>
  subs: SubLine[]
  runs: TextRun[]
  lastY: number
}

const join = (runs: readonly TextRun[]) =>
  runs
    .map((r) => r.text.trim())
    .filter((t) => t !== '')
    .join(' ')

/** The runs in lines: by page, top to bottom, a line's runs left to right. */
function linesOf(runs: readonly TextRun[]): TextRun[][] {
  const lines: TextRun[][] = []
  for (const run of [...runs].sort(compareRuns)) {
    const line = lines[lines.length - 1]
    const first = line?.[0]
    if (
      first &&
      first.page === run.page &&
      Math.abs(first.y - run.y) <= 0.3 * Math.min(first.size, run.size)
    ) {
      line.push(run)
    } else {
      lines.push([run])
    }
  }
  return lines.map((line) => line.sort((a, b) => a.x - b.x))
}

interface Heading {
  name: string
  /** Null for a heading this reader does not know: a row under it makes the file unreadable. */
  section: Section | null
  from: string
  to: string
}

/**
 * The heading a line is, or null. Once a header row gave the body size, a
 * heading is written larger than it (the samples' headings are 1.5 body sizes).
 */
function headingOf(line: readonly TextRun[], bodySize: number | null): Heading | null {
  if (bodySize !== null && line.some((r) => r.size <= bodySize * 1.1)) return null
  const m = HEADING.exec(join(line))
  if (!m) return null
  return { name: m[1]!, section: SECTIONS[m[1]!] ?? null, from: m[2]!.trim(), to: m[3]!.trim() }
}

/** The columns a header row names, or null when the line is not one. */
function headerOf(line: readonly TextRun[]): Columns | null {
  const column = (r: TextRun): Column => ({ name: r.text.trim(), x: r.x, right: r.x + r.width })
  const description = line.find((r) => r.text.trim() === DESCRIPTION)
  const names = new Set(line.map((r) => r.text.trim()))
  if (!description || !names.has(OUT) || !names.has(IN)) return null
  const date = line[0]!
  if (date === description) return null
  return {
    date: column(date),
    description: column(description),
    amounts: line.filter((r) => r.x > description.x).map(column),
    bodySize: description.size,
  }
}

/**
 * The column a run is under: left of Description, the date column; from
 * Description to the first amount column, Description; else the amount column
 * its span overlaps most (Balance is right-aligned), or the nearest.
 */
function columnOf(run: TextRun, columns: Columns): string {
  const slack = columns.bodySize / 2
  if (run.x < columns.description.x - slack) return columns.date.name
  const first = columns.amounts[0]
  if (!first || run.x < first.x - slack) return columns.description.name
  const right = run.x + run.width
  let best = first
  let bestOverlap = -Infinity
  for (const column of columns.amounts) {
    const overlap = Math.min(right, column.right) - Math.max(run.x, column.x)
    const score =
      overlap > 0 ? overlap : -Math.abs((run.x + right) / 2 - (column.x + column.right) / 2)
    if (score > bestOverlap) {
      best = column
      bestOverlap = score
    }
  }
  return best.name
}

/** A date run has a digit and at most four words: a starting row, read (or refused) later. */
const looksLikeDate = (text: string) =>
  /\d/.test(text) && text.trim().length <= 24 && text.trim().split(/\s+/).length <= 4

const SUB_LABEL = /^(To|From|Card|Reference|Fee):\s*(.*)$/s
const RATE = /^Revolut Rate\s+(.*)$/s

function addSubLine(row: RowDraft, text: string): void {
  const labelled = SUB_LABEL.exec(text)
  const rate = RATE.exec(text)
  if (labelled) {
    row.subs.push({ label: labelled[1]!, text: labelled[2]!.trim(), amounts: {} })
  } else if (rate) {
    row.subs.push({ label: 'Revolut Rate', text: rate[1]!.trim(), amounts: {} })
  } else {
    // A long sub-line wrapped onto the next line [checked].
    const last = row.subs[row.subs.length - 1]
    if (last) last.text = last.text === '' ? text : `${last.text} ${text}`
    else row.subs.push({ label: 'Details', text, amounts: {} })
  }
}

/** Adds a line's runs to its row: the title, the sub-lines, the amounts. */
function addLine(
  row: RowDraft,
  line: readonly TextRun[],
  columns: Columns,
  dateRun: TextRun | null,
): void {
  const title: TextRun[] = []
  const sub: TextRun[] = []
  const amounts: [string, TextRun][] = []
  const smallAmounts: [string, TextRun][] = []
  for (const run of line) {
    const column = columnOf(run, columns)
    const small = run.size < columns.bodySize * SMALL
    // The date column holds the row's date only; anything else there is not the row's.
    if (column === columns.date.name && run !== dateRun) continue
    row.runs.push(run)
    if (run === dateRun) continue
    if (column === columns.description.name) (small ? sub : title).push(run)
    else (small ? smallAmounts : amounts).push([column, run])
  }
  if (title.length > 0) row.title.push(join(title))
  if (sub.length > 0) addSubLine(row, join(sub))
  for (const [column, run] of amounts) {
    if (row.values[column] !== undefined) {
      throw new Error(
        `Revolut PDF: page ${row.page}: the row "${row.title.join(' ')}" of ${row.date} has two amounts under ${column}.`,
      )
    }
    row.values[column] = run.text.trim()
  }
  for (const [column, run] of smallAmounts) {
    let last = row.subs[row.subs.length - 1]
    if (!last) {
      last = { label: 'Details', text: '', amounts: {} }
      row.subs.push(last)
    }
    const before = last.amounts[column]
    last.amounts[column] = before === undefined ? run.text.trim() : `${before} ${run.text.trim()}`
  }
  row.lastY = line[0]!.y
}

/** The rows of every section, in the file's order, and the sections' periods as written. */
function rowsOf(runs: readonly TextRun[]): { rows: RowDraft[]; periods: [string, string][] } {
  const rows: RowDraft[] = []
  const periods: [string, string][] = []
  let page = 0
  let heading: Heading | null = null
  let columns: Columns | null = null
  let bodySize: number | null = null
  let row: RowDraft | null = null
  const close = () => {
    if (row) rows.push(row)
    row = null
  }

  for (const line of linesOf(runs)) {
    const first = line[0]!
    if (first.page !== page) {
      // A row ends with its page. The page's header row repeats the columns,
      // which stay the section's until then (no row starts in the furniture above it).
      close()
      page = first.page
    }
    const next = headingOf(line, bodySize)
    if (next) {
      close()
      heading = next
      columns = null
      if (next.section) periods.push([next.from, next.to])
      continue
    }
    const header = headerOf(line)
    if (header) {
      close()
      columns = header
      bodySize = header.bodySize
      continue
    }
    if (!heading || !columns) continue

    const cols: Columns = columns
    // Dates start where their header does; the help lines in the footer sit further right.
    const dateRun = line.find(
      (r) =>
        Math.abs(r.x - cols.date.x) <= cols.bodySize &&
        r.size >= cols.bodySize * SMALL &&
        looksLikeDate(r.text),
    )
    if (dateRun) {
      close()
      const section = heading.section
      if (!section) {
        throw new Error(
          `Revolut PDF: page ${page}: the section "${heading.name}" is not one this reader knows.`,
        )
      }
      const started: RowDraft = {
        page,
        section,
        dateHeader: cols.date.name,
        descriptionHeader: cols.description.name,
        date: dateRun.text.trim(),
        title: [],
        values: {},
        subs: [],
        runs: [],
        lastY: first.y,
      }
      addLine(started, line, cols, dateRun)
      row = started
      continue
    }
    const current: RowDraft | null = row
    if (current && current.lastY - first.y <= cols.bodySize * ROW_GAP) {
      addLine(current, line, cols, null)
      continue
    }
    // Furniture under the table, or a line no row owns: nothing after it joins a row.
    close()
  }
  close()
  return { rows, periods }
}

function isIban(text: string): boolean {
  return /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(text.replace(/\s+/g, ''))
}

/**
 * A run that can be a holder's name: letters, with spaces, dots, hyphens and apostrophes between
 * them; no digit, no `@`, no comma. The furniture words of a statement's header never are.
 */
export function isNameLike(text: string): boolean {
  const t = text.trim()
  return (
    /^\p{L}[\p{L}\s.'’-]*$/u.test(t) &&
    !/\b(statement|generated|revolut|bank|uab|iban|bic|period|account|balance|summary)\b/i.test(t)
  )
}

/** The furniture lines at the top of a Revolut page: its title, when it was made, the bank. */
export function isHeaderFurniture(text: string): boolean {
  return /statement|generated on|period:|revolut|\buab\b/i.test(text)
}

/**
 * The holders' names on page 1 (MTKR-324): the "Account name" value when the header labels one
 * (a joint account's lists every holder, joined by "&"), else the name line that opens the
 * address block, each of its runs left of the IBAN's label one holder: the first line above that
 * label with runs left of it, once the page's furniture is passed. A line there that is no name
 * (digits, furniture words) gives none rather than a guess, and so does a header with no IBAN
 * label: a wrong holder would keep a file's part from its own rules.
 */
function holdersOf(
  lines: readonly TextRun[][],
  accountName: string | null,
  ibanLabel: TextRun | null,
): string[] {
  if (accountName !== null) {
    const names = accountName.split(/\s*&\s*/).map((n) => n.trim())
    return names.every(isNameLike) ? names : []
  }
  if (ibanLabel === null) return []
  for (const line of lines) {
    if (line[0]!.y <= ibanLabel.y + 0.3 * ibanLabel.size) break
    const left = line.filter((r) => r.x < ibanLabel.x && r.text.trim() !== '')
    if (left.length === 0 || isHeaderFurniture(join(left))) continue
    return left.every((r) => isNameLike(r.text)) ? left.map((r) => r.text.trim()) : []
  }
  return []
}

/** What a statement's header says: its IBAN, its account's name, its holders and its currency (from the title). */
export function readRevolutPdfHeader(runs: readonly TextRun[]): {
  iban: string | null
  account_name: string | null
  holders: string[]
  currency: string | null
} {
  let iban: string | null = null
  let account_name: string | null = null
  let currency: string | null = null
  let ibanLabel: TextRun | null = null
  const header: TextRun[][] = []
  let summary = false
  for (const line of linesOf(runs.filter((r) => r.page === 1))) {
    if (HEADING.test(join(line))) break
    // The holders' block is above the balance summary.
    summary ||= /^balance summary$/i.test(line[0]!.text.trim())
    if (!summary) header.push(line)
    // A label and its value may be one run or two.
    line.forEach((run, i) => {
      const text = run.text.trim()
      const value = (label: string) =>
        text === label
          ? (line[i + 1]?.text.trim() ?? '')
          : text.startsWith(`${label} `)
            ? text.slice(label.length + 1).trim()
            : null
      const title = /\b([A-Z]{3}) Statement\b/.exec(text)
      if (title && currency === null) currency = title[1]!
      const ibanText = value('IBAN')
      if (ibanText && iban === null && isIban(ibanText)) iban = ibanText.replace(/\s+/g, '')
      const name = value('Account name')
      if (name && account_name === null) account_name = name
      if (ibanLabel === null && !summary && (text === 'IBAN' || text.startsWith('IBAN ')))
        ibanLabel = run
    })
  }
  return { iban, account_name, holders: holdersOf(header, account_name, ibanLabel), currency }
}

/** A `To:` or `From:` sub-line: `<name>, <city>[, <region or country>]`, or `<name>, <IBAN>`. */
function counterparty(text: string): Pick<PdfExtras, 'to' | 'city' | 'iban'> {
  const parts = text.split(/,\s+/).map((p) => p.trim())
  const last = parts[parts.length - 1]!
  if (parts.length >= 2 && isIban(last)) {
    return { to: parts.slice(0, -1).join(', '), city: null, iban: last.replace(/\s+/g, '') }
  }
  return { to: parts[0] || null, city: parts[1] || null, iban: null }
}

function kindOf(
  text: string,
  out: boolean,
  product: string,
  currency: string,
  card: boolean,
  charge: boolean,
  acceptor: boolean,
): LineKind {
  if (/^net interest/i.test(text)) return 'interest'
  // Before the card: an ATM line carries a `Card:` sub-line too [checked].
  if (/^cash withdrawal at /i.test(text)) return 'atm'
  if (text.startsWith(`To ${currency} `) || text.startsWith(`From ${currency} `)) return 'transfer'
  if (text.startsWith('Top-up by *')) return 'card_top_up'
  if (text.startsWith('Payment from')) return 'top_up'
  // Before the card too: a charge is the fee alone, the CSV's 0.00 Amount with the whole
  // charge in Fee (design §11.1).
  if (charge) return 'charge'
  if (card) return out ? 'card_payment' : 'card_refund'
  // A Revolut Pay payment or its refund, the CSV's `Rev Payment` and `Rev Payment Refund`
  // (MTKR-342): its To: or From: line names an acceptor and its place, and it has no card. In the
  // samples every such row is one and no transfer names a place [checked].
  if (acceptor) return out ? 'rev_payment' : 'card_refund'
  // A pocket product's lines are interest or moves, all `Transfer` in the CSV [checked].
  if (POCKET_PRODUCTS.includes(product)) return 'transfer'
  return out ? 'transfer' : 'top_up'
}

/** Whether two amounts are the same size, whatever their signs and scales. */
function sameSize(a: MoneyAmount, b: MoneyAmount): boolean {
  const scale = Math.max(a.scale, b.scale)
  return Math.abs(a.value) * 10 ** (scale - a.scale) === Math.abs(b.value) * 10 ** (scale - b.scale)
}

/** Reads every row into a line, once the file's date and number styles are known. */
function toLines(
  rows: readonly RowDraft[],
  currency: string,
  dates: DateStyle,
  numbers: NumberStyle,
): { lines: ParsedLine[]; unread: { row: number; reason: string }[] } {
  const unread: { row: number; reason: string }[] = []
  const lines: ParsedLine[] = []
  rows.forEach((row, position) => {
    try {
      lines.push(lineOf(row, position))
    } catch (e) {
      if (!(e instanceof RowUnreadable)) throw e
      unread.push({ row: position + 1, reason: e.message })
    }
  })
  return { lines, unread }

  function lineOf(row: RowDraft, position: number): ParsedLine {
    const where = `Revolut PDF: page ${row.page}: the row "${row.title.join(' ')}" of ${row.date}`
    /** `optional` names the field of an optional one: its row is left out, not the file refused. */
    const read = (text: string, optional?: string) => {
      const parsed = parseAmount(text, numbers, SYMBOLS)
      if (!parsed) {
        if (optional !== undefined) {
          throw new RowUnreadable(
            `page ${row.page}: the row "${row.title.join(' ')}" of ${row.date}: cannot read the ${optional} "${text}"`,
          )
        }
        throw new Error(`${where}: cannot read the number "${text}".`)
      }
      const code = parsed.currency === null ? null : codeOf(parsed.currency)
      return { ...parsed, code }
    }
    /** An amount of the account's currency, as written (its sign too). */
    const accountMoney = (text: string, optional?: string): MoneyAmount => {
      const parsed = read(text, optional)
      if (parsed.code !== null && parsed.code !== currency) {
        throw new Error(`${where}: the amount "${text}" is not in ${currency}.`)
      }
      return moneyAmount(
        parsed.negative && parsed.value !== 0 ? -parsed.value : parsed.value,
        parsed.scale,
        currency,
      )
    }

    const outText = row.values[OUT]
    const inText = row.values[IN]
    if (outText === undefined && inText === undefined) throw new Error(`${where} has no amount.`)
    if (outText !== undefined && inText !== undefined)
      throw new Error(`${where} has an amount both out and in.`)
    const out = outText !== undefined
    // The sign comes from the column; the normal-size run is the account side, fee included.
    const magnitude = accountMoney((outText ?? inText)!)
    const amount = moneyAmount(
      out && magnitude.value !== 0 ? -Math.abs(magnitude.value) : Math.abs(magnitude.value),
      magnitude.scale,
      currency,
    )
    const balanceText = row.values[BALANCE]

    const sub = (label: string) => row.subs.find((s) => s.label === label)
    const party = sub('To') ?? sub('From')
    const feeLine = sub('Fee')
    const rateLine = sub('Revolut Rate')
    const original = rateLine ? Object.values(rateLine.amounts)[0] : undefined
    let purchase: MoneyAmount | null = null
    if (original !== undefined) {
      const parsed = read(original, 'original amount')
      // A symbol not in CURRENCY_SYMBOLS names no currency: the line keeps it in `raw` only.
      if (parsed.code !== null) purchase = moneyAmount(parsed.value, parsed.scale, parsed.code)
    }
    const text = row.title.join(' ')
    const pdf: PdfExtras = {
      purchase,
      rate: rateLine?.text || null,
      ...(party ? counterparty(party.text) : { to: null, city: null, iban: null }),
      card: sub('Card')?.text || null,
      reference: sub('Reference')?.text || null,
      fee: feeLine ? accountMoney(feeLine.text, 'fee') : null,
      area: {
        page: row.page,
        top: Math.max(...row.runs.map((r) => r.y + r.size)),
        bottom: Math.min(...row.runs.map((r) => r.y)),
      },
    }

    const raw: Record<string, string> = {}
    const put = (key: string, value: string) => {
      raw[key] = raw[key] === undefined ? value : `${raw[key]}\n${value}`
    }
    put(row.dateHeader, row.date)
    put(row.descriptionHeader, text)
    for (const [column, value] of Object.entries(row.values)) put(column, value)
    for (const s of row.subs) {
      put(s.label, s.text)
      for (const [column, value] of Object.entries(s.amounts)) put(`${column} (${s.label})`, value)
    }

    const { product, state } = row.section
    return {
      source: 'revolut-pdf',
      position,
      product,
      currency,
      pocket: POCKET_PRODUCTS.includes(product) ? pocketOf(text) : null,
      started: null,
      completed: null,
      date: parseDate(row.date, dates),
      amount,
      // The amount already holds the fee, so the line's fee is zero: amount − fee is
      // the account side for every source, as for the CSV. The fee is in `pdf.fee`.
      fee: moneyAmount(0, amount.scale, currency),
      balance: balanceText === undefined ? null : accountMoney(balanceText, 'balance'),
      kind: kindOf(
        text,
        out,
        product,
        currency,
        sub('Card') !== undefined,
        out && amount.value !== 0 && pdf.fee !== null && sameSize(pdf.fee, amount),
        pdf.city !== null,
      ),
      type: '',
      state,
      text,
      pdf,
      raw,
    }
  }
}

/** The currency a symbol or code names; null for a symbol not listed. */
function codeOf(currency: string): string | null {
  return /^[A-Z]{3}$/.test(currency) ? currency : (CURRENCY_SYMBOLS[currency] ?? null)
}

const DEFAULT_DATES: DateStyle = { order: 'MDY', twoDigitYear: false }

export const revolutPdf: FormatReader = {
  format: 'revolut-pdf',
  balance_models: REVOLUT_BALANCE_MODELS,
  // A line's amount already holds the fee and its `fee` is 0, so the rule changes nothing here; it
  // is Revolut's all the same.
  fee_on_top: true,
  recognises(_file, _text, runs) {
    if (runs === null) return false
    let bank = false
    let heading = false
    for (const run of runs) {
      const text = run.text.trim()
      if (text.includes('Savings Statement')) return false
      if (text.includes('Revolut Bank UAB')) bank = true
      const m = HEADING.exec(text)
      if (m && SECTIONS[m[1]!]) heading = true
    }
    return bank && heading
  },
  async read(file: ReadFile, _text, runs): Promise<ParsedFile> {
    if (runs === null) throw new Error('Revolut PDF: the file has no text to read.')
    const { rows, periods } = rowsOf(runs)

    // One date style and one number style for the whole file (design §7.4).
    const dates =
      rows.length > 0
        ? inferDateStyle(
            rows.map((r) => r.date),
            'MDY',
          )
        : DEFAULT_DATES
    if ('error' in dates) throw new Error(`Revolut PDF: ${dates.error}`)
    // The amounts decide the style; a balance, a fee or an original amount that is no number at
    // all leaves its row out (STMT-05.8) and does not decide.
    const required = rows.flatMap((r) =>
      Object.entries(r.values)
        .filter(([column]) => column !== BALANCE)
        .map(([, text]) => text),
    )
    const optional = rows.flatMap((r) => [
      ...(r.values[BALANCE] === undefined ? [] : [r.values[BALANCE]]),
      ...r.subs.flatMap((s) => [
        ...Object.values(s.amounts),
        ...(s.label === 'Fee' ? [s.text] : []),
      ]),
    ])
    const numbers: NumberStyle | { error: string } =
      required.length + optional.length > 0
        ? inferStyleLeavingUnreadable(required, optional, SYMBOLS)
        : { decimal: '.', group: ',' }
    if ('error' in numbers) throw new Error(`Revolut PDF: ${numbers.error}`)

    const header = readRevolutPdfHeader(runs)
    let currency = header.currency
    if (currency === null) {
      const first = rows.flatMap((r) => Object.values(r.values))[0]
      const symbol = first === undefined ? null : parseAmount(first, numbers, SYMBOLS)?.currency
      currency = symbol ? codeOf(symbol) : null
    }
    if (currency === null) throw new Error("Revolut PDF: cannot tell the statement's currency.")

    const { lines, unread } = toLines(rows, currency, dates, numbers)

    // The period the sections' headings state.
    const days = periods.flat().map((text) => {
      const day = parseDate(text, dates)
      if (day === null) throw new Error(`Revolut PDF: Cannot read the date "${text}".`)
      return day
    })
    days.sort()

    const pockets: string[] = []
    for (const l of lines) if (l.pocket && !pockets.includes(l.pocket)) pockets.push(l.pocket)
    return {
      format: 'revolut-pdf',
      lines,
      note: unreadNote(unread),
      period: days.length > 0 ? { from: days[0]!, to: days[days.length - 1]! } : null,
      hints: {
        iban: header.iban,
        card: null,
        currency,
        file_name: file.name,
        pockets,
        ...(header.holders.length > 0 ? { holders: header.holders } : {}),
        // The balance after the first Current line that has one, as for the CSV:
        // a pending line, first in the file, has none.
        first_balance:
          lines.find((l) => REVOLUT_BALANCE_MODELS[l.product] === 'per_line' && l.balance !== null)
            ?.balance ?? null,
      },
      balance_models: REVOLUT_BALANCE_MODELS,
    }
  },
}
