import { inferNumberStyle, type NumberStyle } from './parse/numbers'

/** A row of the file that cannot be read: it is left out of the lines and named in the file's note. */
export class RowUnreadable extends Error {}

/** How many unread rows the file's note lists by name; the rest are counted. */
const NOTE_LISTS = 5

/**
 * The file's note for the rows it could not read ("1 row not read: row 3 (unknown state "X")"):
 * the review's file list shows it, so those rows are not lost without a word. The rows are not
 * lines of the review and cannot be imported. It may quote the statement, like a read error, and
 * is kept with the file in the staging database.
 */
export function unreadNote(unread: { row: number; reason: string }[]): string | null {
  if (unread.length === 0) return null
  const named = unread.slice(0, NOTE_LISTS).map((u) => `row ${u.row} (${u.reason})`)
  if (unread.length > NOTE_LISTS) named.push(`and ${unread.length - NOTE_LISTS} more`)
  return `${unread.length} ${unread.length === 1 ? 'row' : 'rows'} not read: ${named.join('; ')}`
}

/**
 * One number style for a file: its required amounts decide, and the samples of optional fields
 * that cannot be read as numbers at all are not asked (their rows are left out and named when
 * they are read). A required amount that cannot be read still fails the inference.
 */
export function inferStyleLeavingUnreadable(
  required: readonly string[],
  optional: readonly string[],
  currencies: readonly string[] = [],
): NumberStyle | { error: string; code?: 'unreadable' } {
  const readable = optional.filter((sample) => {
    const alone = inferNumberStyle([sample], currencies)
    return !('error' in alone && alone.code === 'unreadable')
  })
  return inferNumberStyle([...required, ...readable], currencies)
}
