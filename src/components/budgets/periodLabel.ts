import type { PeriodRange } from '@/budgets/types'
import { formatShortDate } from '@/format/date'

/**
 * A period as the pages name it: "1 Nov – 30 Nov", the year only where it is
 * not `today`'s ("20 Dec 2025 – 5 Jan"); one day once ("30 Nov"); an
 * open-ended one by its start ("from 1 Mar"). Follows the date format setting.
 */
export function periodLabel(range: PeriodRange, today: string, locale?: string): string {
  const day = (d: string) => formatShortDate(d, today, locale)
  if (range.end === null) return `from ${day(range.start)}`
  if (range.end === range.start) return day(range.start)
  return `${day(range.start)} – ${day(range.end)}`
}
