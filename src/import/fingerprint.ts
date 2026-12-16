import type { ParsedFile, ParsedLine } from './types'

/**
 * What makes two read statements the same statement (STMT-01.15): the format, the account's
 * IBAN, card and currency, its holders, the period and the multiset of lines, each by the fields
 * its key and amounts are made of. Nothing that only the file's bytes carry goes in: its name, the
 * place of a row (`position`, `pdf.area`), the PDF's metadata and the CSV's layout. Two files with
 * the same fingerprint hold the same data, and a second one adds nothing to the review.
 *
 * Not equal: a statement whose period or lines differ at all (a longer export), another format (a
 * CSV and the PDF of the same statement stay the pair they are, STMT-03.x), a file with no lines
 * (it says nothing).
 */
export function dataFingerprint(file: ParsedFile): string | null {
  if (file.lines.length === 0) return null
  const lineOf = (l: ParsedLine) =>
    JSON.stringify([
      l.product,
      l.currency,
      l.pocket,
      l.started,
      l.completed,
      l.date,
      l.amount,
      l.fee,
      l.balance,
      l.state,
      l.kind,
      l.type,
      l.text,
      l.pdf?.purchase ?? null,
      l.pdf?.fee ?? null,
    ])
  const h = file.hints
  return JSON.stringify([
    file.format,
    h.iban,
    h.card,
    h.currency,
    h.first_balance,
    [...(h.holders ?? [])].sort(),
    file.period,
    file.lines.map(lineOf).sort(),
  ])
}
