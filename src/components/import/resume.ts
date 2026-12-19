import { periodLabel } from '@/components/budgets/periodLabel'
import type { ReviewLine, StagedLine } from '@/import/types'
import { dayOfLine } from '@/stores/importReview'

/** The refs of the MoneyLover lines that wait quietly (folded): they count as waiting nowhere (MLOVER-07.1). */
export { foldedRefsOf } from '@/stores/importReview'

/**
 * The refs of the staged lines recorded as ignored (Ignore selected): a line seen before whose
 * recorded import line has no transaction (the review words it "Ignored earlier"). They do not
 * wait for anything, so no count of waiting lines takes them. A line only ticked to ignore has no
 * recorded line yet and still counts.
 */
export function ignoredRefsOf(lines: readonly ReviewLine[]): Set<string> {
  const out = new Set<string>()
  for (const l of lines) {
    if (l.group !== 'seen' || l.recorded === null || l.recorded.transaction_id !== null) continue
    for (const r of [l.ref, ...l.refs, ...l.merged]) out.add(r)
  }
  return out
}

/**
 * What the unfinished import's banner (`ImportResume`) says: how many statement lines are still
 * staged on this device, and their first to their last day ("1 Nov – 11 Nov", the year only where
 * it is not `today`'s); null when no line has a day. Lines in `ignored` (`ignoredRefsOf`) are not
 * counted, nor do they give the period.
 */
export function resumeOf(
  staged: readonly StagedLine[],
  today: string,
  ignored: ReadonlySet<string> = new Set(),
): { waiting: number; period: string | null } {
  let first: string | null = null
  let last: string | null = null
  let waiting = 0
  for (const { ref, line } of staged) {
    if (ignored.has(ref)) continue
    waiting++
    const day = dayOfLine(line)
    if (day === null) continue
    if (first === null || day < first) first = day
    if (last === null || day > last) last = day
  }
  return {
    waiting,
    period:
      first === null || last === null
        ? null
        : periodLabel(
            { start: first, end: last, cut_short: false, full_days: null, estimated: false },
            today,
          ),
  }
}
