// The faint format guide of a money field in the transaction dialog: what the currency's row
// (currency_formats) would add around the typed digits, drawn behind the typed text.
import type { CurrencyFormatSpec } from '@/db/types'
import { decimalSeparator, rowDecimals } from '@/format/currency'
import { parseAmountInput } from './entryInput'

/** The guide's two pieces, written before and after the typed text. */
export interface AmountGuide {
  before: string
  after: string
}

/** The digits an empty field shows in place of an amount. */
const WHOLE_DIGITS = '000'

/**
 * The guide around `typed` for the currency `row`: its symbol on the row's side, a no-break space
 * between when the row asks for one, as `formatMoney` writes it. Empty, the field reads "000", the
 * locale's decimal separator and one "0" per row decimal (`000.00€`, `$000.00`, `¥000`). Typed,
 * the guide adds the decimals still missing (`50` → `.00€`, `123.4` → `0€`), with the separator
 * typed if there is one, else the locale's; past the row's decimals only the symbol. A row
 * without decimals adds no separator and no zeros, though fractions may still be typed. Text that
 * does not parse ("12a") gets no suffix; the prefix stays, so the digits never move. A `signed`
 * field (a balance correction's) reads a leading sign as `parseAmountInput` does.
 */
export function formatGuide(
  row: CurrencyFormatSpec,
  typed: string,
  locale?: string,
  opts: { signed?: boolean } = {},
): AmountGuide {
  const gap = row.space ? ' ' : ''
  const before = row.position === 'before' ? `${row.symbol}${gap}` : ''
  const symbolAfter = row.position === 'after' ? `${gap}${row.symbol}` : ''
  const decimals = rowDecimals(row)
  const zeros = (n: number) => '0'.repeat(Math.max(0, n))
  const parsed = parseAmountInput(typed, row.currency, opts)

  if ('error' in parsed) return { before, after: '' }
  const allDecimals = decimals > 0 ? `${decimalSeparator(locale)}${zeros(decimals)}` : ''
  if ('empty' in parsed) return { before, after: `${WHOLE_DIGITS}${allDecimals}${symbolAfter}` }
  // The decimals typed, read as the field reads them: spaces dropped.
  const typedFraction = /[.,](\d*)/.exec(typed.replace(/[\s ]/g, ''))
  const missing = typedFraction ? zeros(decimals - typedFraction[1]!.length) : allDecimals
  return { before, after: `${missing}${symbolAfter}` }
}
