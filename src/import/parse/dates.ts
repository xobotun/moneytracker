// One date reader for every PDF parser (design §7.4). The order of a file's numeric dates is
// inferred once per file, never per line. Formats follow the Wikipedia article "List of date
// formats by country" (read 29 Nov 2026), within the design's list.
//
// Read: orders DMY, MDY, YMD, and YDM (the Kazakh short form `yyyy.dd.mm`) only when a parser
// declares it as the fallback or the style; separators `.`, `/`, `-`, space, a trailing dot
// (`28.11.2026.`, `2026. 11. 28.`, `28. November 2026`), the markers 年 月 日 and 년 월 일, a
// dropped year marker `г.` / `ж.`, a comma (`Nov 3, 2026`); month names (months.ts) and Roman
// numerals; 4-digit years, and 2-digit ones as 2000–2069 for 00–69 and 1900–1999 for 70–99.
//
// Not covered: weekday names, English ordinals (`28th`), Spanish `d de mmmm de yyyy`, era years
// (Japan, Taiwan ROC), Buddhist-era years (Thailand), right-to-left Persian dates.

import { MONTH_NAMES, ROMAN_MONTHS, foldMonth } from './months'

export type DateOrder = 'DMY' | 'MDY' | 'YMD' | 'YDM'
export interface DateStyle {
  order: DateOrder
  twoDigitYear: boolean
}

interface Token {
  /** The digits, or the month's number for a name or numeral. */
  value: number
  digits: number
  named: boolean
}

const YEAR_MARKERS = new Set(['г', 'гг', 'ж'])

function tokenize(text: string): Token[] | null {
  const cleaned = text
    .normalize('NFC')
    .replace(/[年月日년월일,./-]/g, ' ')
    .trim()
  if (cleaned === '') return null
  const words = cleaned.split(/\s+/).filter((word) => !YEAR_MARKERS.has(foldMonth(word)))
  if (words.length !== 3) return null
  const tokens: Token[] = []
  for (const word of words) {
    if (/^\d{1,4}$/.test(word)) {
      tokens.push({ value: Number(word), digits: word.length, named: false })
      continue
    }
    const key = foldMonth(word)
    const month = MONTH_NAMES.get(key) ?? ROMAN_MONTHS.get(key)
    if (month === undefined) return null
    tokens.push({ value: month, digits: 0, named: true })
  }
  return tokens
}

function fullYear(token: Token): number | null {
  if (token.digits === 4) return token.value
  if (token.digits === 2) return token.value < 70 ? 2000 + token.value : 1900 + token.value
  return null
}

function validDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function format(year: number, month: number, day: number): string | null {
  if (!validDay(year, month, day)) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** `YYYY-MM-DD`, or null when the text is not a date in this style. */
export function parseDate(text: string, style: DateStyle): string | null {
  const tokens = tokenize(text)
  if (!tokens) return null
  const named = tokens.filter((token) => token.named)
  let yearToken: Token
  let month: number
  let day: number
  if (named.length === 1) {
    // A month name or numeral fixes the month; the order of the rest follows the year's width.
    const numeric = tokens.filter((token) => !token.named)
    const yearFirst = numeric[0]!.digits === 4
    yearToken = yearFirst ? numeric[0]! : numeric[1]!
    day = (yearFirst ? numeric[1]! : numeric[0]!).value
    month = named[0]!.value
  } else if (named.length === 0) {
    const [a, b, c] = tokens as [Token, Token, Token]
    const letters = style.order.split('') as ('D' | 'M' | 'Y')[]
    const byLetter: Record<'D' | 'M' | 'Y', Token> = { D: a, M: b, Y: c }
    ;[byLetter[letters[0]!], byLetter[letters[1]!], byLetter[letters[2]!]] = [a, b, c]
    yearToken = byLetter.Y
    month = byLetter.M.value
    day = byLetter.D.value
    if (byLetter.D.digits > 2 || byLetter.M.digits > 2) return null
  } else {
    return null
  }
  if (yearToken.digits !== (style.twoDigitYear ? 2 : 4)) return null
  const year = fullYear(yearToken)
  return year === null ? null : format(year, month, day)
}

/**
 * One style for the whole file. Any numeric first or second field above 12 decides DMY or MDY; a
 * four-digit first field is YMD (YDM only when `fallback` is YDM, never inferred); all fields
 * within 12 take `fallback`. Mixed orders or widths, or a sample no style reads, are an error.
 */
export function inferDateStyle(
  samples: readonly string[],
  fallback: DateOrder,
): DateStyle | { error: string } {
  if (samples.length === 0) return { error: 'There are no dates to read.' }
  const widths = new Set<number>()
  let dayFirst = false
  let monthFirst = false
  let yearFirst = false
  let yearLast = false
  for (const sample of samples) {
    const tokens = tokenize(sample)
    if (!tokens) return { error: `Cannot read the date "${sample}".` }
    const numeric = tokens.filter((token) => !token.named)
    if (numeric.length === 0) return { error: `Cannot read the date "${sample}".` }
    const year = numeric[0]!.digits === 4 ? numeric[0]! : numeric[numeric.length - 1]!
    widths.add(year.digits)
    if (tokens.some((token) => token.named)) continue
    if (tokens[0]!.digits === 4) {
      yearFirst = true
    } else {
      yearLast = true
      if (tokens[0]!.value > 12) dayFirst = true
      if (tokens[1]!.value > 12) monthFirst = true
    }
  }
  if (widths.size > 1 || [...widths].some((w) => w !== 2 && w !== 4)) {
    return { error: 'The file mixes two-digit and four-digit years.' }
  }
  if (yearFirst && yearLast) return { error: 'The file mixes year-first and year-last dates.' }
  if (dayFirst && monthFirst) return { error: 'The file mixes day-first and month-first dates.' }
  let order: DateOrder
  if (yearFirst) order = fallback === 'YDM' ? 'YDM' : 'YMD'
  else if (dayFirst) order = 'DMY'
  else if (monthFirst) order = 'MDY'
  else order = fallback
  const style: DateStyle = { order, twoDigitYear: widths.has(2) }
  for (const sample of samples) {
    if (parseDate(sample, style) === null) return { error: `Cannot read the date "${sample}".` }
  }
  return style
}
