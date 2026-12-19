// The two number rules every MoneyLover step shares (seam review wave 2, m1 and m2): what one
// minor unit is (M5, M8, S3), and which word of a note is a number (M6a, S7). One copy each, so
// the matching, the groups and the split's writer never disagree. Pure; it reads only the
// currency formats, never notes.ts or reader.ts.

import { finestDecimals } from '../../format/currency'

/**
 * The scale of one minor unit of amounts compared (M5, M8, S3): the finest of the currency's
 * decimals (`finestDecimals`, from the synced currency formats: EUR 2, JPY 0, KWD 3, BTC 8, one
 * sat) and the amounts' own scales. A cent in euros, even for "-18" (scale 0); a yen in yen;
 * never coarser than what either side wrote ("12.4" and "12.41" make it a cent).
 */
export function unitScale(currency: string, scales: readonly number[]): number {
  return Math.max(finestDecimals(currency), ...scales)
}

/**
 * A word that is a number, with what may stand before it (a sign, a currency sign, a bracket) and
 * after it: the number itself "30", "30.5", "30.00" or "30,00". A number with more than two
 * decimals or with a thousands separator ("1,980.00", "18.000") is none, nor is a time, a date, a
 * fraction or a number glued to letters ("12:30", "2026-11-30", "30/40", "Shop30").
 */
const NUMBER_WORD = /^[([{]*[+\-−]?\p{Sc}?(\d+)(?:[.,](\d{1,2}))?\p{Sc}?[)\]}.,;:!?]*$/u

/** `word` without the currency's `code` (lower case) against its digits ("30.00EUR", "eur30"). */
function withoutCode(word: string, code: string): string {
  const lower = word.toLowerCase()
  if (
    lower.length > code.length &&
    lower.endsWith(code) &&
    /\d/.test(word[word.length - code.length - 1]!)
  ) {
    return word.slice(0, -code.length)
  }
  if (lower.length > code.length && lower.startsWith(code) && /\d/.test(word[code.length]!)) {
    return word.slice(code.length)
  }
  return word
}

/**
 * The number one word of a note names, as digits and a scale ("30,50" → 3050n, 2), or null when
 * the word is no number. Its sign is not read: a note names a total, not a direction. The code of
 * `currency` (any letter case) may stand against the digits ("30EUR", "eur30"); another currency's
 * code makes the word no number ("30USD" in a euro note).
 */
export function noteNumber(
  word: string,
  currency: string,
): { digits: bigint; scale: number } | null {
  const m = NUMBER_WORD.exec(withoutCode(word, currency.toLowerCase()))
  if (m === null) return null
  const fraction = m[2] ?? ''
  return { digits: BigInt(m[1]! + fraction), scale: fraction.length }
}
