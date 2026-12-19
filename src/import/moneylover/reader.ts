// The MoneyLover CSV reader (docs/plans/2026-12-19-moneylover-import-design.md §2, §4, ruling
// R-transfer-names): columns by name in any order and case, one ParsedLine per readable row, and
// the file's transfer categories learned from its own "Send to" / "Received from" rows.

import { moneyAmount, type MoneyAmount } from '../../db/MoneyAmount'
import type { FormatReader, ReadFile } from '../detect'
import { canonicalHeader, hasColumns, headerNames } from '../revolutCsv'
import type { MoneyLoverExtras, ParsedFile, ParsedLine } from '../types'
import { RowUnreadable, unreadNote } from '../unreadRows'
import { MONEYLOVER_SOURCE } from './types'

// papaparse is loaded on first use (Vite shares the chunk with revolutCsv.ts).
async function loadPapa() {
  return (await import('papaparse')).default
}

/** The nine columns of a MoneyLover export. */
export const MONEYLOVER_COLUMNS = [
  'ID',
  'Note',
  'Amount',
  'Category',
  'Account',
  'Currency',
  'Date',
  'Event',
  'Exclude Report',
] as const

const SEND = 'send to '
const RECEIVE = 'received from '

/** The side a note names, by its start, trimmed and in any letter case (also `mlNote`'s rule). */
export function sideOfNote(note: string): 'send' | 'receive' | null {
  const n = note.trim().toLowerCase()
  if (n.startsWith(SEND)) return 'send'
  if (n.startsWith(RECEIVE)) return 'receive'
  return null
}

/** 'DD/MM/YYYY' as 'YYYY-MM-DD'; a day the calendar does not have is unreadable. */
function dateOf(text: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim())
  if (m) {
    const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])]
    const at = new Date(Date.UTC(y, mo - 1, d))
    if (at.getUTCFullYear() === y && at.getUTCMonth() === mo - 1 && at.getUTCDate() === d) {
      return `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    }
  }
  throw new RowUnreadable(`Date "${text}" is not a day as DD/MM/YYYY`)
}

/** An exact decimal with at most two decimals ('-12.40'), at its written scale. */
function amountOf(text: string, currency: string): MoneyAmount {
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim())
  if (!m) throw new RowUnreadable(`Amount "${text}" is not a number`)
  const fraction = m[3] ?? ''
  const value = Number(`${m[2]}${fraction}`)
  // Beyond 2^53 a JS number cannot hold the amount exactly: that row is unread, not the file.
  if (!Number.isSafeInteger(value)) throw new RowUnreadable(`Amount "${text}" is too large`)
  return moneyAmount(m[1] && value !== 0 ? -value : value, fraction.length, currency)
}

interface Row {
  position: number
  line: ParsedLine
  side: 'send' | 'receive' | null
}

/** The one category every row of a side shares; null when the side has none or several. */
function learned(rows: readonly Row[], side: 'send' | 'receive'): string | null {
  const categories = new Set(rows.filter((r) => r.side === side).map((r) => r.line.ml!.category))
  return categories.size === 1 ? [...categories][0]! : null
}

export const moneyloverCsv: FormatReader = {
  format: MONEYLOVER_SOURCE,
  balance_models: {},
  fee_on_top: false,
  recognises(_file, text) {
    const names = headerNames(text)
    return names !== null && hasColumns(names, MONEYLOVER_COLUMNS)
  },
  async read(file: ReadFile, text): Promise<ParsedFile> {
    const names = headerNames(text)
    if (text === null || names === null || !hasColumns(names, MONEYLOVER_COLUMNS)) {
      throw new Error('MoneyLover CSV: the header is not the expected one')
    }
    const Papa = await loadPapa()
    const parsed = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ''), {
      header: true,
      transformHeader: canonicalHeader(MONEYLOVER_COLUMNS),
      // Blank lines are kept, so a row's index is its line in the file; they are skipped below.
      skipEmptyLines: false,
      delimiter: ',',
    })
    const unread: { row: number; reason: string }[] = []
    const fieldMismatch = new Map<number, string>()
    for (const e of parsed.errors) {
      if (e.type === 'FieldMismatch' && e.row !== undefined) fieldMismatch.set(e.row, e.message)
      else
        throw new Error(
          `MoneyLover CSV: ${e.row === undefined ? '' : `row ${e.row + 2}: `}${e.message}`,
        )
    }
    // Pass 1: each readable row, its side by its note.
    const rows: Row[] = []
    parsed.data.forEach((r, i) => {
      if (Object.values(r).every((v) => (v ?? '') === '')) return // a blank line
      const mismatch = fieldMismatch.get(i)
      if (mismatch !== undefined) return void unread.push({ row: i + 2, reason: mismatch })
      try {
        const f = (name: string) => (r[name] ?? '').trim()
        const currency = f('Currency')
        const date = dateOf(f('Date'))
        const amount = amountOf(f('Amount'), currency)
        const note = r['Note'] ?? ''
        const raw: Record<string, string> = {}
        for (const name of MONEYLOVER_COLUMNS) raw[name] = r[name] ?? ''
        const side = sideOfNote(note)
        const ml: MoneyLoverExtras = {
          category: r['Category'] ?? '',
          transfer: side,
          transfer_category: false,
          adjustment: note.trim().toLowerCase() === 'adjust balance',
        }
        rows.push({
          position: i,
          side,
          line: {
            source: MONEYLOVER_SOURCE,
            position: i,
            product: r['Account'] ?? '',
            currency,
            pocket: null,
            started: null,
            completed: null,
            date,
            amount,
            fee: moneyAmount(0, amount.scale, currency),
            balance: null,
            kind: 'other',
            type: ml.category,
            state: 'completed',
            text: note,
            pdf: null,
            raw,
            ml,
          },
        })
      } catch (e) {
        if (!(e instanceof RowUnreadable)) throw e
        unread.push({ row: i + 2, reason: e.message })
      }
    })
    // Pass 2: the transfer categories this file's own transfer rows share, and the rows in them.
    // A balance adjustment in such a category stays an adjustment, never a transfer side (seam
    // review m3, narrowing R-transfer-names point 2): every step then reads one flag.
    const categories = new Set(
      [learned(rows, 'send'), learned(rows, 'receive')].filter((c): c is string => c !== null),
    )
    for (const { line } of rows) {
      const ml = line.ml!
      if (categories.has(ml.category)) {
        ml.transfer_category = true
        if (ml.transfer === null && !ml.adjustment && line.amount.value !== 0) {
          ml.transfer = line.amount.value < 0 ? 'send' : 'receive'
        }
      }
      if (ml.transfer !== null) line.kind = 'transfer'
    }
    const lines = rows.map((r) => r.line)
    const days = lines.map((l) => l.date!).sort()
    const accounts: Record<string, 'none'> = {}
    for (const l of lines) accounts[l.product] = 'none'
    return {
      format: MONEYLOVER_SOURCE,
      lines,
      note: unreadNote(unread),
      period: days.length > 0 ? { from: days[0]!, to: days[days.length - 1]! } : null,
      hints: {
        iban: null,
        card: null,
        currency: null,
        file_name: file.name,
        pockets: [],
        first_balance: null,
      },
      balance_models: accounts,
    }
  },
}
