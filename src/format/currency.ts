import type { MoneyAmount } from '@/db/MoneyAmount'
import type { CurrencyFormatSpec } from '@/db/types'
import { currencyFormatOf } from './currencyFormats'

// Display helpers for currencies and amounts. Codes are free-form (ISO 4217 or
// custom like USDT) and Intl knows only ISO ones, so nothing here throws on an
// unknown code: lookups return null. An amount is written by its currency's
// row in the currency_formats table (src/format/currencyFormats.ts), which has
// one for every code: a custom one gets the default row, made its own.

const symbols = new Map<string, string | null>()

/**
 * The currency's narrow symbol — '$', '€', '₽' — or null when it has none of
 * its own (Intl falls back to the code, e.g. CHF) or the code is not ISO 4217.
 */
export function currencySymbol(code: string): string | null {
  let symbol = symbols.get(code)
  if (symbol === undefined) {
    symbol = null
    try {
      const part = new Intl.NumberFormat('en', {
        style: 'currency',
        currency: code,
        currencyDisplay: 'narrowSymbol',
      })
        .formatToParts(0)
        .find((p) => p.type === 'currency')
      if (part && part.value !== code) symbol = part.value
    } catch {
      // Not a well-formed currency code (USDT, ''): no symbol.
    }
    symbols.set(code, symbol)
  }
  return symbol
}

const names =
  typeof Intl.DisplayNames === 'function'
    ? new Intl.DisplayNames(['en'], { type: 'currency', fallback: 'none' })
    : null

/** The English name — 'Euro' — or null for a code Intl does not know. */
export function currencyName(code: string): string | null {
  try {
    return names?.of(code) ?? null
  } catch {
    return null // not a well-formed code
  }
}

/** How many decimals a currency usually shows (2; JPY 0); 2 for a code Intl does not know. */
export function usualDecimals(currency: string): number {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
        .minimumFractionDigits ?? 2
    )
  } catch {
    return 2
  }
}

/**
 * The exact decimal text of an unscaled `value` at `scale` (123450, 2 → '1234.50';
 * −5, 3 → '-0.005'), by integer and string arithmetic: no division, so no digit
 * is lost to floating point.
 */
function decimalString(value: number, scale: number): string {
  const digits = Math.abs(value)
    .toString()
    .padStart(scale + 1, '0')
  const whole = digits.slice(0, digits.length - scale)
  const fraction = digits.slice(digits.length - scale)
  return `${value < 0 ? '-' : ''}${whole}${scale > 0 ? `.${fraction}` : ''}`
}

const digitFormats = new Map<string, Intl.NumberFormat>()

/** The locale's plain number formatter for these fraction digits, built on first use and then reused. */
function digitFormat(locale: string | undefined, [min, max]: readonly [number, number]) {
  const key = `${locale ?? ''}|${min}|${max}`
  let format = digitFormats.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      style: 'decimal',
      minimumFractionDigits: min,
      maximumFractionDigits: max,
    })
    digitFormats.set(key, format)
  }
  return format
}

/**
 * `x` written as its currency's `row` says: the minus first (U+2212), then the
 * symbol and the digits on the sides the row gives, a no-break space between
 * them if it asks for one. The digits, their grouping and decimal separator
 * are the locale's, with `decimals` as the fewest and most fraction digits.
 */
function format(
  x: number | string,
  row: CurrencyFormatSpec,
  decimals: readonly [number, number],
  locale?: string,
): string {
  let minus = ''
  let digits = ''
  // A numeric string is formatted exactly (ES2023); the ES2020 lib declares numbers only.
  for (const part of digitFormat(locale, decimals).formatToParts(x as number)) {
    if (part.type === 'minusSign') minus = '\u2212'
    else digits += part.value
  }
  const gap = row.space ? '\u00a0' : ''
  return row.position === 'before'
    ? `${minus}${row.symbol}${gap}${digits}`
    : `${minus}${digits}${gap}${row.symbol}`
}

/**
 * An exact amount for display, written by its currency's row (10.50€, $10.50,
 * CHF 10.50): at least the row's decimals, and more when the stored amount has
 * them (0.00000001 BTC), never dropping one. `locale` (the browser's by
 * default) gives the digits.
 */
export function formatMoney(amount: MoneyAmount, locale?: string): string {
  const row = currencyFormatOf(amount.currency)
  const decimals = [row.decimals, Math.max(row.decimals, amount.scale)] as const
  return format(decimalString(amount.value, amount.scale), row, decimals, locale)
}

/** A converted, approximate amount, written by its currency's row and rounded to the row's decimals. */
export function formatApprox(amount: { value: number; currency: string }, locale?: string): string {
  const row = currencyFormatOf(amount.currency)
  return format(amount.value, row, [row.decimals, row.decimals], locale)
}

/** A typed code as stored: trimmed and upper-cased ('  usd ' → 'USD'). */
export function normaliseCurrencyCode(code: string): string {
  return code.trim().toUpperCase()
}

/** Why `code` cannot be a currency code, or null when it can (before normalising). */
export function currencyCodeError(code: string): string | null {
  const trimmed = code.trim()
  if (trimmed === '') return 'Enter a currency code, e.g. EUR or BTC.'
  if (/\s/.test(trimmed)) return 'A currency code has no spaces.'
  return null
}

// Intl.supportedValuesOf is ES2022, above the ES2020 lib the app is checked
// against (Vite's build target), and missing in older browsers.
const intl = Intl as typeof Intl & { supportedValuesOf?: (key: 'currency') => string[] }
const ISO_CURRENCIES: readonly string[] = intl.supportedValuesOf?.('currency') ?? []

/**
 * Currency codes for `query`: codes starting with it (`preferred` ones first,
 * then ISO 4217), then codes whose name contains it ('ruble' → RUB).
 */
export function currencySuggestions(query: string, preferred: readonly string[] = []): string[] {
  const q = query.trim()
  const all = [...new Set([...preferred, ...ISO_CURRENCIES])]
  const byCode = all.filter((c) => c.startsWith(q.toUpperCase()))
  if (q === '') return byCode
  const byName = all.filter(
    (c) => !byCode.includes(c) && currencyName(c)?.toLowerCase().includes(q.toLowerCase()),
  )
  return [...byCode, ...byName]
}
