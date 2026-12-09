import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { FormatReader, ReadFile } from './detect'
import type { BalanceModel, BankState, LineKind, ParsedFile, ParsedLine } from './types'

// papaparse is loaded on first use (dynamic import), like src/sync/csvCodec.ts.
async function loadPapa() {
  return (await import('papaparse')).default
}

export const REVOLUT_CSV_HEADER =
  'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance'
const COLUMNS = REVOLUT_CSV_HEADER.split(',')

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

/** A row of the file that cannot be read: it is left out of the lines and named in the file's note. */
class RowUnreadable extends Error {}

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

/** How many unread rows the file's note lists by name; the rest are counted. */
const NOTE_LISTS = 5

/**
 * The file's note for the rows it could not read ("1 row not read: row 3 (unknown state "X")"):
 * the review's file list shows it, so those rows are not lost without a word. The rows are not
 * lines of the review and cannot be imported. It may quote the statement, like a read error, and
 * is kept with the file in the staging database.
 */
function unreadNote(unread: { row: number; reason: string }[]): string | null {
  if (unread.length === 0) return null
  const named = unread.slice(0, NOTE_LISTS).map((u) => `row ${u.row} (${u.reason})`)
  if (unread.length > NOTE_LISTS) named.push(`and ${unread.length - NOTE_LISTS} more`)
  return `${unread.length} ${unread.length === 1 ? 'row' : 'rows'} not read: ${named.join('; ')}`
}

function headerOf(text: string): string {
  const first = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? ''
  return first.trim()
}

export const revolutCsv: FormatReader = {
  format: 'revolut-csv',
  balance_models: REVOLUT_BALANCE_MODELS,
  // Revolut charges the fee on top of Amount: the balance moves by Amount − Fee (design §11.1).
  fee_on_top: true,
  recognises(_file, text) {
    return text !== null && headerOf(text) === REVOLUT_CSV_HEADER
  },
  async read(file: ReadFile, text): Promise<ParsedFile> {
    if (text === null || headerOf(text) !== REVOLUT_CSV_HEADER) {
      throw new Error('Revolut CSV: the header is not the expected one')
    }
    const Papa = await loadPapa()
    const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), {
      header: true,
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
