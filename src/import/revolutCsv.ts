import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { FormatReader, ReadFile } from './detect'
import { isWallClock } from './keys'
import type { BalanceModel, BankState, LineKind, ParsedFile, ParsedLine } from './types'
import { RowUnreadable, unreadNote } from './unreadRows'

// papaparse is loaded on first use (dynamic import), like src/sync/csvCodec.ts.
async function loadPapa() {
  return (await import('papaparse')).default
}

/** The export's header as Revolut writes it: the columns the reader needs, in their usual order. */
export const REVOLUT_CSV_HEADER =
  'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance'
const COLUMNS = REVOLUT_CSV_HEADER.split(',')
/**
 * The names that make a header Revolut's (STMT-04.11): together they are found in no other
 * bank's export the app knows. A header holding them is read by column name, in any order, with
 * columns it does not know ignored; one of `COLUMNS` missing from it makes the file Not readable.
 */
const SIGNATURE = ['Product', 'Started Date', 'Completed Date', 'State']

/**
 * How each Revolut product's balance works (design §11.2). The rule that pockets
 * sharing the Deposit product are compared as one sum lives here only.
 */
export const REVOLUT_BALANCE_MODELS: Record<string, BalanceModel> = {
  Current: 'per_line',
  Deposit: 'shared_by_pockets',
  Savings: 'shared_by_pockets',
}

/**
 * The products whose lines name a pocket in their text (design §11.3): the one
 * list, for the CSV and the account PDF.
 */
export const POCKET_PRODUCTS: readonly string[] = ['Deposit', 'Savings']

/** The pocket a Deposit or Savings line names in its text; null when it names none. */
export function pocketOf(text: string): string | null {
  const move = /^(?:To|From) [A-Za-z]{3} (.+)$/.exec(text)
  if (move) return move[1]!.trim()
  const interest = /^Net interest paid to (?:'(.+)'|"(.+)") for /i.exec(text)
  if (interest) return interest[1] ?? interest[2] ?? null
  return null
}

/** The kind of a line from its Type column and text (design §11.1). */
export function kindOf(type: string, text: string): LineKind {
  switch (type) {
    case 'Card Payment':
      return 'card_payment'
    case 'Card Refund':
    // A refund through Revolut's own payment service is a card refund (Pavel, MTKR-342).
    case 'Rev Payment Refund':
      return 'card_refund'
    case 'Rev Payment':
      return 'rev_payment'
    case 'Transfer':
      return 'transfer'
    case 'Topup':
    case 'Deposit':
      return text.startsWith('Top-up by *') ? 'card_top_up' : 'top_up'
    case 'Interest':
      return 'interest'
    case 'ATM':
      return 'atm'
    case 'Charge':
      return 'charge'
    default:
      return 'other'
  }
}

/** An exact decimal ('-12.34') as an amount; its scale is the digits written after the point. */
function decimal(text: string, currency: string, what: string): MoneyAmount {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim())
  if (!m) throw new RowUnreadable(`${what} "${text}" is not a number`)
  const fraction = m[3] ?? ''
  const value = Number(`${m[2]}${fraction}`)
  // `value === 0` keeps '-0.00' from becoming -0.
  return moneyAmount(m[1] && value !== 0 ? -value : value, fraction.length, currency)
}

const STATES: Record<string, BankState> = {
  COMPLETED: 'completed',
  PENDING: 'pending',
  REVERTED: 'reverted',
}

function rowToLine(row: Record<string, string>, position: number): ParsedLine {
  const f = (name: string) => (row[name] ?? '').trim()
  const state = STATES[f('State')]
  if (!state) throw new RowUnreadable(`unknown state "${f('State')}"`)
  // The line's key needs its moments as wall-clock times (`instantOfWall`, keys.ts): a Started
  // Date, and a completed line's Completed Date, in another form leaves the row out (STMT-04.13).
  for (const name of ['Started Date', 'Completed Date']) {
    const at = f(name)
    const needed = name === 'Started Date' || state === 'completed'
    if ((at !== '' || needed) && !isWallClock(at)) {
      throw new RowUnreadable(`${name} "${at}" is not a date and time`)
    }
  }
  const type = f('Type')
  const product = f('Product')
  const currency = f('Currency')
  const text = row['Description'] ?? ''
  const raw: Record<string, string> = {}
  for (const name of COLUMNS) raw[name] = row[name] ?? ''
  return {
    source: 'revolut-csv',
    position,
    product,
    currency,
    pocket: POCKET_PRODUCTS.includes(product) ? pocketOf(text) : null,
    started: f('Started Date') || null,
    completed: f('Completed Date') || null,
    date: null,
    amount: decimal(f('Amount'), currency, 'Amount'),
    fee: f('Fee') === '' ? moneyAmount(0, 2, currency) : decimal(f('Fee'), currency, 'Fee'),
    balance: f('Balance') === '' ? null : decimal(f('Balance'), currency, 'Balance'),
    kind: kindOf(type, text),
    type,
    state,
    text,
    pdf: null,
    raw,
  }
}

/** A column name as compared: its letters' case and its spaces do not count. */
export const columnKey = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The names in a CSV's first line (a BOM before it and quotes around a name taken off), or null
 * for no text. Enough for a header row; the rows are read by Papa.
 */
export function headerNames(text: string | null): string[] | null {
  if (text === null) return null
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0] ?? ''
  const names: string[] = []
  let name = ''
  let quoted = false
  for (let i = 0; i < first.length; i++) {
    const c = first[i]!
    if (quoted && c === '"' && first[i + 1] === '"') {
      name += '"'
      i++
    } else if (c === '"') quoted = !quoted
    else if (c === ',' && !quoted) {
      names.push(name.trim())
      name = ''
    } else name += c
  }
  names.push(name.trim())
  return names
}

/** Whether `names` holds every one of `wanted`, whatever their case and spaces. */
export function hasColumns(names: readonly string[], wanted: readonly string[]): boolean {
  const keys = new Set(names.map(columnKey))
  return wanted.every((w) => keys.has(columnKey(w)))
}

/**
 * Papa's `transformHeader` for `wanted`: a name that is one of them, whatever its case and
 * spaces, becomes it, so a row is read by the names the reader knows.
 */
export function canonicalHeader(wanted: readonly string[]): (name: string) => string {
  const byKey = new Map(wanted.map((w) => [columnKey(w), w]))
  return (name) => byKey.get(columnKey(name)) ?? name
}

export const revolutCsv: FormatReader = {
  format: 'revolut-csv',
  balance_models: REVOLUT_BALANCE_MODELS,
  // Revolut charges the fee on top of Amount: the balance moves by Amount − Fee (design §11.1).
  fee_on_top: true,
  recognises(_file, text) {
    const names = headerNames(text)
    return names !== null && hasColumns(names, SIGNATURE)
  },
  async read(file: ReadFile, text): Promise<ParsedFile> {
    const names = headerNames(text)
    if (text === null || names === null || !hasColumns(names, SIGNATURE)) {
      throw new Error('Revolut CSV: the header is not the expected one')
    }
    const missing = COLUMNS.find((c) => !hasColumns(names, [c]))
    if (missing !== undefined) throw new Error(`Revolut CSV: the header has no column "${missing}"`)
    const Papa = await loadPapa()
    const parsed = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ''), {
      header: true,
      // Columns by name, whatever their order and case; one the reader does not know is ignored.
      transformHeader: canonicalHeader(COLUMNS),
      skipEmptyLines: true,
      // Pinned to ',' like src/sync/csvCodec.ts: without it Papa auto-detects the
      // delimiter and can report a spurious "Unable to auto-detect delimiting
      // character" error on a header-only file.
      delimiter: ',',
    })
    // The row as a spreadsheet or editor numbers it: the header is row 1. Revolut's exports
    // have no blank lines or multi-line cells, so the offset holds.
    const unread: { row: number; reason: string }[] = []
    const fieldMismatch = new Map<number, string>()
    for (const e of parsed.errors) {
      // A row with the wrong number of fields cannot be read, the rest of the file can; any
      // other error (a broken quote, the delimiter) puts the whole text in doubt.
      if (e.type === 'FieldMismatch' && e.row !== undefined) fieldMismatch.set(e.row, e.message)
      else
        throw new Error(
          `Revolut CSV: ${e.row === undefined ? '' : `row ${e.row + 2}: `}${e.message}`,
        )
    }
    const lines: ParsedLine[] = []
    parsed.data.forEach((row, i) => {
      const mismatch = fieldMismatch.get(i)
      if (mismatch !== undefined) return void unread.push({ row: i + 2, reason: mismatch })
      try {
        lines.push(rowToLine(row, i))
      } catch (e) {
        if (!(e instanceof RowUnreadable)) throw e
        unread.push({ row: i + 2, reason: e.message })
      }
    })
    const pockets: string[] = []
    for (const l of lines) if (l.pocket && !pockets.includes(l.pocket)) pockets.push(l.pocket)
    const days = lines
      .flatMap((l) => [l.started, l.completed])
      .filter((d): d is string => d !== null)
      .map((d) => d.slice(0, 10))
      .sort()
    return {
      format: 'revolut-csv',
      lines,
      note: unreadNote(unread),
      period: days.length > 0 ? { from: days[0]!, to: days[days.length - 1]! } : null,
      hints: {
        iban: null,
        card: null,
        // A Revolut CSV is one currency, so the first line's is the file's.
        currency: lines[0]?.currency ?? null,
        file_name: file.name,
        pockets,
        // The balance after the first Current line that has one (a pending line has
        // none): the account ranking derives the account's opening from it. Deposit
        // and Savings come first in the file, so the product is picked on purpose.
        first_balance:
          lines.find((l) => REVOLUT_BALANCE_MODELS[l.product] === 'per_line' && l.balance !== null)
            ?.balance ?? null,
      },
      balance_models: REVOLUT_BALANCE_MODELS,
    }
  },
}
