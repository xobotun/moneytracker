import { periodLabel } from '@/components/budgets/periodLabel'
import type { ParsedLine, StagedLine } from '@/import/types'

/** A line's day at the bank, as the store reads it: its Started day, else its date, else its Completed day. */
function dayOf(line: ParsedLine): string | null {
  return (line.started ?? line.date ?? line.completed)?.slice(0, 10) ?? null
}

/**
 * What the unfinished import's banner (`ImportResume`) says: how many statement lines are still
 * staged on this device, and their first to their last day ("1 Nov – 11 Nov", the year only where
 * it is not `today`'s); null when no line has a day.
 */
export function resumeOf(
  staged: readonly StagedLine[],
  today: string,
): { waiting: number; period: string | null } {
  let first: string | null = null
  let last: string | null = null
  for (const { line } of staged) {
    const day = dayOf(line)
    if (day === null) continue
    if (first === null || day < first) first = day
    if (last === null || day > last) last = day
  }
  return {
    waiting: staged.length,
    period:
      first === null || last === null
        ? null
        : periodLabel(
            { start: first, end: last, cut_short: false, full_days: null, estimated: false },
            today,
          ),
  }
}
