// The texts of the dialog's rate line (UX8, §6.2): a transaction's own rate once both amounts are
// typed ("423.28 AMD per €") and its gap to the day's rate ("+1.6% over the rate of 24 Oct").
import { currencyFormatOf } from '@/format/currencyFormats'

const rateFormats = new Map<string, Intl.NumberFormat>()

function numberFormat(locale: string | undefined, options: Intl.NumberFormatOptions) {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`
  let format = rateFormats.get(key)
  if (!format) {
    format = new Intl.NumberFormat(locale, options)
    rateFormats.set(key, format)
  }
  return format
}

/**
 * A rate: 2 decimals from 1 up (423.28, 1.00), else 4 significant digits (0.002326), so a small
 * rate keeps its precision. The digits are the locale's (the browser's by default), as amounts'.
 */
export function formatRate(n: number, locale?: string): string {
  const options: Intl.NumberFormatOptions =
    n === 0 || Math.abs(n) >= 1
      ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
      : { minimumSignificantDigits: 4, maximumSignificantDigits: 4 }
  return numberFormat(locale, options).format(n)
}

/**
 * The own rate in `over` per one of `under`: "423.28 AMD per €". `over` is written as its code,
 * `under` as its symbol (a currency without one: its code).
 */
export function ownRateText(own: number, over: string, under: string, locale?: string): string {
  return `${formatRate(own, locale)} ${over} per ${currencyFormatOf(under).symbol}`
}

/**
 * How far the typed amount is from the day's rate, `gapPercent` written to one decimal: "+1.6% over the
 * rate of 24 Oct", "−0.4% under …"; "at the rate of 24 Oct" under 0.05 %. `rateName`: the
 * day's rate as a source names it ("rate of 24 Oct").
 */
export function gapText(gapPercent: number, rateName: string, locale?: string): string {
  if (Math.abs(gapPercent) < 0.05) return `at the ${rateName}`
  const digits = numberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const size = digits.format(Math.abs(gapPercent))
  return gapPercent > 0 ? `+${size}% over the ${rateName}` : `−${size}% under the ${rateName}`
}
