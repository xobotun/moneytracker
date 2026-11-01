import type { CurrencyFormatSpec } from './types'
import { CURRENCY_FORMAT_SEED, DEFAULT_FORMAT_CURRENCY } from './migrations/005_currency_formats'

// The default currency format, shared by the repository (a currency's first row)
// and the formatter's cache (a currency without a row). It lives with the seed in
// the db layer so the repository never imports from a UI module.

/**
 * The seed's '*' row: the single fallback when the rows lack a live one (the
 * formatter's lookup, and the repository when it starts a currency's row).
 */
export const SEED_DEFAULT_FORMAT = CURRENCY_FORMAT_SEED.find(
  (r) => r.currency === DEFAULT_FORMAT_CURRENCY,
)!

/**
 * The default row made into `code`'s: its look, with `code` as the currency and
 * as the symbol. The one place this substitution is written: the formatter's
 * lookup and the repository (for a currency without a live row) both call it.
 */
export function formatFromDefault(
  code: string,
  defaultRow: CurrencyFormatSpec,
): CurrencyFormatSpec {
  const { position, space, decimals, units } = defaultRow
  return { currency: code, symbol: code, position, space, decimals, units }
}
