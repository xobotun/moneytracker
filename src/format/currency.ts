import type { MoneyAmount } from '@/db/MoneyAmount'
import type { CurrencyFormatSpec, CurrencyUnit } from '@/db/types'
import { currencyFormatOf } from './currencyFormats'

// Display helpers for currencies and amounts. Codes are free-form (ISO 4217 or
// custom like USDT) and Intl knows only ISO ones, so nothing here throws on an
// unknown code: lookups return null. An amount is written by its currency's
// row in the currency_formats table (src/format/currencyFormats.ts), which has
// one for every code: a custom one gets the default row, made its own.

/**
 * The currency's symbol from its row of the currency formats ('$', '€', '₽';
 * an edited row's own) or null when it has none of its own (the row's symbol
 * is the code, e.g. CHF, a custom USDT). Reads the cache a template tracks,
 * so an edited row shows at once.
 */
export function currencySymbol(code: string): string | null {
  const symbol = currencyFormatOf(code).symbol
  return symbol && symbol !== code ? symbol : null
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

/** The most decimals a currency can be written with: its format's, or its smallest unit's (EUR 2, JPY 0, BTC 8). */
export function finestDecimals(currency: string): number {
  const row = currencyFormatOf(currency)
  return Math.max(row.decimals, ...row.units.map((u) => -u.exponent))
}

/**
 * The exact decimal text of an unscaled `value` at `scale` (123450, 2 → '1234.50';
 * −5, 3 → '-0.005'), by integer and string arithmetic: no division, so no digit
 * is lost to floating point. `value` is an integer: a safe-integer number or a BigInt.
 */
export function decimalString(value: number | bigint, scale: number): string {
  const unscaled = BigInt(value)
  const digits = (unscaled < 0n ? -unscaled : unscaled).toString().padStart(scale + 1, '0')
  const whole = digits.slice(0, digits.length - scale)
  const fraction = digits.slice(digits.length - scale)
  return `${unscaled < 0n ? '-' : ''}${whole}${scale > 0 ? `.${fraction}` : ''}`
}

/**
 * A currency's units, largest first: the base unit (exponent 0, the row's
 * symbol), then the row's own.
 */
function unitsOf(row: CurrencyFormatSpec): CurrencyUnit[] {
  return [{ exponent: 0, symbol: row.symbol }, ...row.units]
}

/**
 * Whether an unscaled `magnitude` at `scale` reaches 1 of the unit
 * 10^`exponent`: magnitude ≥ 10^(exponent + scale).
 */
function reaches(magnitude: bigint, scale: number, exponent: number): boolean {
  const power = exponent + scale
  // Below 10^0 the unit's 1 needs less than one stored step: any non-zero amount reaches it.
  return power <= 0 ? magnitude >= 1n : magnitude >= 10n ** BigInt(power)
}

/**
 * The unit an amount is written in: the base unit (null) for zero and anything
 * of at least 1; else the largest unit whose 1 it reaches; below the smallest
 * unit's 1, the smallest. Exact: compares the unscaled value with powers of
 * ten (BigInt).
 */
export function unitFor(
  value: number,
  scale: number,
  units: readonly CurrencyUnit[],
): CurrencyUnit | null {
  const magnitude = BigInt(Math.abs(value))
  if (magnitude === 0n || reaches(magnitude, scale, 0)) return null
  return units.find((u) => reaches(magnitude, scale, u.exponent)) ?? units[units.length - 1] ?? null
}

/** Intl takes 0 to 20 fraction digits on every engine (a larger count throws a RangeError). */
const MAX_FRACTION_DIGITS = 20
const clampDigits = (n: number) =>
  Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 0), MAX_FRACTION_DIGITS) : 0

const numberFormats = new Map<string, Intl.NumberFormat>()

/** The locale's number formatter for these options, built on first use and then reused (the app's one cache). */
export function cachedNumberFormat(
  locale: string | undefined,
  options: Intl.NumberFormatOptions,
): Intl.NumberFormat {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`
  let format = numberFormats.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale, options)
    numberFormats.set(key, format)
  }
  return format
}

/** The locale's plain number formatter for these fraction digits, built on first use and then reused. */
function digitFormat(
  locale: string | undefined,
  [wantedMin, wantedMax]: readonly [number, number],
) {
  // A synced row skips the repository's validation: a bad one must still render, so clamp to what Intl takes.
  const min = clampDigits(wantedMin)
  const max = Math.max(min, clampDigits(wantedMax))
  return cachedNumberFormat(locale, {
    style: 'decimal',
    minimumFractionDigits: min,
    maximumFractionDigits: max,
  })
}

/** The locale's decimal separator, as `formatMoney` writes it ('.' in en, ',' in de-DE). */
export function decimalSeparator(locale?: string): string {
  const parts = digitFormat(locale, [1, 1]).formatToParts(0.5)
  return parts.find((p) => p.type === 'decimal')?.value ?? '.'
}

/** A row's decimals as Intl takes them (0 to 20): a synced row skips the repository's checks. */
export const rowDecimals = (row: CurrencyFormatSpec): number => clampDigits(row.decimals)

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
 * CHF 10.50) in the unit that fits its size (unitFor: 1 mBTC, 100 sat). In the
 * base unit: at least the row's decimals, and more when the stored amount has
 * them (1.50000001 BTC). In a sub-unit: every non-zero stored digit, trailing
 * zeros dropped (12.3 mBTC). Never rounded. `locale` (the browser's by default)
 * gives the digits.
 */
export function formatMoney(amount: MoneyAmount, locale?: string): string {
  const row = currencyFormatOf(amount.currency)
  const unit = unitFor(amount.value, amount.scale, row.units)
  if (!unit) {
    const decimals = [row.decimals, Math.max(row.decimals, amount.scale)] as const
    return format(decimalString(amount.value, amount.scale), row, decimals, locale)
  }
  // The same digits counted in the unit: the point moves by its exponent, exactly. Past the
  // stored digits it appends zeros (0.5 BTC → 500 mBTC).
  const scale = amount.scale + unit.exponent
  const digits =
    scale >= 0
      ? decimalString(amount.value, scale)
      : decimalString(BigInt(amount.value) * 10n ** BigInt(-scale), 0)
  return format(digits, { ...row, symbol: unit.symbol }, [0, Math.max(0, scale)], locale)
}

/**
 * A converted, approximate amount, written by its currency's row in the unit
 * that fits its size. The base unit shows exactly the row's decimals (23.40€,
 * ¥5, 1.50 BTC); a sub-unit at least three significant digits, but never
 * finer than the smallest unit (1.2 mBTC, 50,000 sat). An amount that rounds
 * up to 1 of the next larger unit is written in that unit (≈ 0.99999 BTC reads
 * 1.00 BTC, not 1,000 mBTC). A value that rounds to zero has no minus
 * (RATES-02.12).
 */
export function formatApprox(amount: { value: number; currency: string }, locale?: string): string {
  const plan = approxPlan(amount)
  const { row, unit, shifted, max } = plan
  // A value that rounds to zero has no sign (−0.002 reads 0.00€, not −0.00€).
  if (unit.exponent === 0) {
    return format(plan.zero ? 0 : amount.value, row, [row.decimals, row.decimals], locale)
  }
  const signed = amount.value < 0 && !plan.zero ? -shifted : shifted
  return format(signed, { ...row, symbol: unit.symbol }, [0, max], locale)
}

/**
 * Whether `formatApprox` writes this amount with all digits zero (and so without a minus): the
 * test the formatter and the colour of a negative amount (`MoneyText`) share (RATES-02.13).
 */
export function roundsToZero(amount: { value: number; currency: string }): boolean {
  return approxPlan(amount).zero
}

/** The unit `formatApprox` writes an amount in, with its shifted magnitude, decimals and whether they all round to zero. */
function approxPlan(amount: { value: number; currency: string }) {
  const row = currencyFormatOf(amount.currency)
  const units = unitsOf(row)
  const smallest = units[units.length - 1]!.exponent
  const magnitude = Math.abs(amount.value)
  // By size, as unitFor picks it for an exact amount (a float compare is fine for an
  // approximation).
  let i =
    magnitude === 0 || magnitude >= 1
      ? 0
      : units.findIndex((u) => magnitude * 10 ** -u.exponent >= 1)
  if (i < 0) i = units.length - 1
  for (;;) {
    const unit = units[i]!
    if (unit.exponent === 0) {
      return {
        row,
        unit,
        shifted: magnitude,
        max: row.decimals,
        zero: Number(magnitude.toFixed(row.decimals)) === 0,
      }
    }
    const shifted = magnitude * 10 ** -unit.exponent
    const wholeDigits = Math.trunc(shifted).toString().length
    const max = Math.min(Math.max(0, 3 - wholeDigits), unit.exponent - smallest)
    // Rounded as Intl will round it (toFixed rounds the same exact value, half away from zero):
    // 1 of the next larger unit is written in that unit.
    const rounded = Number(shifted.toFixed(max))
    if (rounded >= 10 ** (units[i - 1]!.exponent - unit.exponent)) {
      i -= 1
      continue
    }
    return { row, unit, shifted, max, zero: rounded === 0 }
  }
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
