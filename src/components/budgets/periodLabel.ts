import type { PeriodRange } from '@/budgets/types'
import { formatShortDate } from '@/format/date'

/**
 * A period as the pages name it: "1 Nov – 30 Nov", the year only where it is
 * not `today`'s ("20 Dec 2025 – 5 Jan"); a range within one other year writes it once, at the
 * end ("1 Jan – 31 Jan 2027"); one day once ("30 Nov"); an
 * open-ended one by its start ("from 1 Mar"). Follows the date format setting.
 */
export function periodLabel(range: PeriodRange, today: string, locale?: string): string {
  const day = (d: string) => formatShortDate(d, today, locale)
  if (range.end === null) return `from ${day(range.start)}`
  if (range.end === range.start) return day(range.start)
  // Within one year that is not today's: the start without its year (as if today were in it).
  const start =
    range.start.slice(0, 4) === range.end.slice(0, 4)
      ? formatShortDate(range.start, range.start, locale)
      : day(range.start)
  return `${start} – ${day(range.end)}`
}
