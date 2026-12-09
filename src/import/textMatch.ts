const MONTHS = new Set([
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'sept',
  'oct',
  'nov',
  'dec',
])

/**
 * The bank text's match form: accents folded (NFKD, combining marks dropped), lowercase,
 * non-letters as spaces, English month names and words holding a digit dropped, spaces collapsed.
 * Two lines that differ only in their dates, numbers or language of the date read alike.
 */
export function textMatch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => !/\d/.test(word))
    .join(' ')
    .replace(/[^\p{L}]+/gu, ' ')
    .split(' ')
    .filter((word) => word && !MONTHS.has(word))
    .join(' ')
}

/** A card line's merchant: the `*city` suffix and trailing digits removed, case kept. */
export function merchantText(text: string): string {
  return text
    .replace(/\*.*$/, '')
    .replace(/[\s\d]+$/, '')
    .trim()
}
