import type { LocalMoment } from '@/db/LocalMoment'
import type { TimeSource } from '@/db/types'
import { formatTimeOfDay } from '@/format/date'

// A transaction with a date only (`transaction_at_source` `date`: "No exact time" in the dialog,
// or a statement line with no time of day) has a made-up time: noon of its day, or a bank's 00:00
// UTC booking. Nothing shows it as a time.

interface Timed {
  transaction_at: LocalMoment
  transaction_at_source?: TimeSource | null
}

/** Whether the transaction has a date only: its time is made up. */
export const isDateOnly = (t: Pick<Timed, 'transaction_at_source'>): boolean =>
  t.transaction_at_source === 'date'

/** The time a row shows ("14:30", by the clock preference); '' for a date only. */
export function shownTime(t: Timed): string {
  return isDateOnly(t) ? '' : formatTimeOfDay(t.transaction_at.local)
}

/** A `<time>` element's `datetime`: the local moment, or for a date only its day ('YYYY-MM-DD'). */
export function timeAttribute(t: Timed): string {
  return isDateOnly(t) ? t.transaction_at.local.slice(0, 10) : t.transaction_at.local
}
