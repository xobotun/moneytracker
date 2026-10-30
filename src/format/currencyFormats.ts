import { shallowRef } from 'vue'
import type { CurrencyFormatSpec } from '@/db/types'
import { SEED_DEFAULT_FORMAT, formatFromDefault } from '@/db/currencyFormatDefaults'
import { CURRENCY_FORMAT_SEED, DEFAULT_FORMAT_CURRENCY } from '@/db/migrations/005_currency_formats'

// How each currency is written, as the formatter reads it: one row per currency
// from the synced currency_formats table, cached here by currency. It starts as
// the seed migration 005 writes, so anything formatted before the currency
// formats store loads (and every test) sees what a fresh database holds; the
// store's load replaces it with the database's rows.

/** The rows by currency, each cut down to the format itself (a database row also carries its id and timestamps). */
function byCurrency(rows: Iterable<CurrencyFormatSpec>): ReadonlyMap<string, CurrencyFormatSpec> {
  const map = new Map<string, CurrencyFormatSpec>()
  for (const { currency, symbol, position, space, decimals, units } of rows) {
    map.set(currency, { currency, symbol, position, space, decimals, units })
  }
  return map
}

/** A ref, so whatever a template or computed formats from it re-renders when it changes. */
const formats = shallowRef(byCurrency(CURRENCY_FORMAT_SEED))

/** Replaces the cached rows (the currency formats store calls it on load and after each change). */
export function setCurrencyFormats(rows: Iterable<CurrencyFormatSpec>): void {
  formats.value = byCurrency(rows)
}

/** How `code` is written: its own row, or without one the default row made into its own. */
export function currencyFormatOf(code: string): CurrencyFormatSpec {
  const rows = formats.value
  return (
    rows.get(code) ??
    formatFromDefault(code, rows.get(DEFAULT_FORMAT_CURRENCY) ?? SEED_DEFAULT_FORMAT)
  )
}
