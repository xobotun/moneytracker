import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { FormatReader, ReadFile } from './detect'
import type {
  BalanceModel,
  BankState,
  LineKind,
  ParsedFile,
  ParsedLine,
} from './types'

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

const POCKET_PRODUCTS = ['Deposit', 'Savings']

/** The pocket a Deposit or Savings line names in its text; null when it names none. */
export function pocketOf(text: string): string | null {
  const move = /^(?:To|From) [A-Za-z]{3} (.+)$/.exec(text)
  if (move) return move[1]!.trim()
  const interest = /^Net interest paid to (?:'([^']+)'|"([^"]+)") for /i.exec(text)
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

/** An exact decimal ('-12.34') as an amount; its scale is the digits written after the point. */
function decimal(text: string, currency: string, what: string): MoneyAmount {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim())
  if (!m) throw new Error(`Revolut CSV: ${what} "${text}" is not a number`)
  const fraction = m[3] ?? ''
  const value = Number(`${m[2]}${fraction}`)
  return moneyAmount(m[1] ? -value : value, fraction.length, currency)
}

const STATES: Record<string, BankState> = {
  COMPLETED: 'completed',
  PENDING: 'pending',
  REVERTED: 'reverted',
}

function rowToLine(row: Record<string, string>, position: number): ParsedLine {
  const f = (name: string) => (row[name] ?? '').trim()
  const state = STATES[f('State')]
  if (!state) throw new Error(`Revolut CSV: unknown state "${f('State')}"`)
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

function headerOf(text: string): string {
  const first = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] ?? ''
  return first.trim()
}

export const revolutCsv: FormatReader = {
  format: 'revolut-csv',
  balance_models: REVOLUT_BALANCE_MODELS,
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
    })
    if (parsed.errors.length > 0) {
      throw new Error(`Revolut CSV: ${parsed.errors[0]!.message}`)
    }
    const lines = parsed.data.map((row, i) => rowToLine(row, i))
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
      note: null,
      period: days.length > 0 ? { from: days[0]!, to: days[days.length - 1]! } : null,
      hints: {
        iban: null,
        card: null,
        currency: lines[0]?.currency ?? null,
        file_name: file.name,
        pockets,
        first_balance: lines.find((l) => l.balance !== null)?.balance ?? null,
      },
      balance_models: REVOLUT_BALANCE_MODELS,
    }
  },
}
