import type { ShortId } from '@/db/shortId'
import { addDays } from '@/money/dates'
import { daysBetween, periodsBetween, type PeriodContext } from './periods'
import type { VersionInput } from './repository'
import type { BudgetSettings, PeriodRange } from './types'

// A budget's periods (design §6.5, §7): the named period it uses, cut at the
// edges of the stretches it uses it. A budget starts on its first version's
// `from` and joins its period as it runs, so its first range is cut short;
// archiving (settings null) ends its range on the day before; switching to
// another period cuts the range on both sides of the switch. A cut range is
// cut short with the uncut range's full_days, and keeps its `estimated` (the
// public range does not say which boundary is the estimate). "No period" is
// one range over the whole stretch, not cut short: it is all time from the
// budget's start; an open-ended range cut at an edge is not cut short either,
// having no full length to prorate against (as in ./periods.ts, rule 5).

/** A stretch of a budget's versions on one named period. */
export interface BudgetSpan {
  from: string
  to: string | null // exclusive; null = open
  period_id: ShortId | null // null = no period
}

/**
 * The budget's stretches on one period: versions in a row on the same period
 * join; a version with no settings (archived) ends the span on its `from`, and
 * a later one with settings starts a new span.
 */
export function budgetSpans(
  versions: readonly VersionInput<BudgetSettings | null>[],
): BudgetSpan[] {
  const spans: BudgetSpan[] = []
  let open: BudgetSpan | null = null
  for (const version of [...versions].sort((x, y) =>
    x.from < y.from ? -1 : x.from > y.from ? 1 : 0,
  )) {
    const settings = version.value
    if (open !== null && settings !== null && settings.period_id === open.period_id) continue
    if (open !== null) open.to = version.from
    open =
      settings === null ? null : { from: version.from, to: null, period_id: settings.period_id }
    if (open !== null) spans.push(open)
  }
  return spans
}

/** The budget's ranges overlapping [from, to], in order, each cut to its span. */
export function budgetPeriodsBetween(
  spans: readonly BudgetSpan[],
  ctxFor: (periodId: ShortId) => PeriodContext,
  from: string,
  to: string,
): PeriodRange[] {
  const ranges: PeriodRange[] = []
  if (to < from) return ranges
  for (const span of spans) {
    const last = span.to === null ? null : addDays(span.to, -1)
    if (span.from > to || (last !== null && last < from)) continue
    if (span.period_id === null) {
      ranges.push({
        start: span.from,
        end: last,
        cut_short: false,
        full_days: last === null ? null : daysBetween(span.from, last),
        estimated: false,
      })
      continue
    }
    const a = span.from > from ? span.from : from
    const b = last !== null && last < to ? last : to
    for (const range of periodsBetween(ctxFor(span.period_id), a, b)) {
      ranges.push(cutTo(range, span.from, last))
    }
  }
  return ranges
}

function cutTo(range: PeriodRange, first: string, last: string | null): PeriodRange {
  const start = range.start < first ? first : range.start
  const end = last !== null && (range.end === null || range.end > last) ? last : range.end
  if (start === range.start && end === range.end) return range
  return range.full_days === null
    ? {
        ...range,
        start,
        end,
        cut_short: false,
        full_days: end === null ? null : daysBetween(start, end),
      }
    : { ...range, start, end, cut_short: true }
}
