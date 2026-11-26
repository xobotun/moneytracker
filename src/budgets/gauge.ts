import type { CountedFlow } from '@/aggregation/types'
import { daysBetween } from './periods'
import type { PeriodRange } from './types'

// A gauge's numbers (design §11) and its verdict (§4.2, §10.1) for one
// period. Today counts as a day gone and as a day left (plan call 36).

export interface GaugeInput {
  period: PeriodRange
  available: number // the ledger's: the limit (prorated) + the pile + moves in − moves out
  by_end: number | null // spent so far + booked for later; null = no number (missing rates)
  /**
   * The ledger's result, snapped to 0 within float dust: at_most available −
   * counted, at_least counted − available. Its sign is the verdict, never a
   * comparison of `by_end` with `available`, which dust can flip.
   */
  result: number
  limit_kind: 'at_most' | 'at_least'
  pace: 'straight' | 'off'
}

export interface GaugeNumbers {
  days_gone: number // from the start to today (or the end), both included; 0 before the start
  days_left: number | null // from today (or the start) to the end, both included; 0 after it; null = open-ended
  pace: number | null // straight: available × days gone / the period's days; null when off or open-ended
  /**
   * (available − by the end) / days left, never below 0: past what is
   * available nothing is left (the gauge shows how far over); for periods
   * longer than a day with days left.
   */
  left_per_day: number | null
  fullness: number | null // by the end / available; null when nothing is available or by the end has no number
}

/**
 * What is spent (received) so far over what is allotted; null when nothing is
 * allotted or spent so far has no number. A running period's "N % so far" in
 * the Budgets calendar, beside `fullness`, which counts by the end.
 */
export function fullnessSoFar(g: GaugeInput, spentSoFar: number | null): number | null {
  return spentSoFar !== null && g.available > 0 ? spentSoFar / g.available : null
}

/** within / warning / over for "at most"; none / reached / short for "at least"; none without a number. */
export type Verdict = 'within' | 'warning' | 'over' | 'none' | 'reached' | 'short'

export function gaugeNumbers(g: GaugeInput, today: string): GaugeNumbers {
  const { start, end } = g.period
  const gone = today < start ? 0 : daysBetween(start, end !== null && end < today ? end : today)
  const fullness = g.by_end !== null && g.available > 0 ? g.by_end / g.available : null
  if (end === null) {
    return { days_gone: gone, days_left: null, pace: null, left_per_day: null, fullness }
  }
  const days = daysBetween(start, end)
  const left = today > end ? 0 : daysBetween(today < start ? start : today, end)
  return {
    days_gone: gone,
    days_left: left,
    pace: g.pace === 'straight' ? (g.available * gone) / days : null,
    left_per_day:
      days > 1 && left > 0 && g.by_end !== null
        ? Math.max(0, (g.available - g.by_end) / left)
        : null,
    fullness,
  }
}

/**
 * The period's verdict. "At most": over when the result is below 0, warning
 * from the first threshold of fullness (80 % by default), else within. "At
 * least" shows none while the period runs (income often comes in one
 * payment), then reached or short. No number by the end: none.
 */
export function verdict(
  g: GaugeInput,
  today: string,
  thresholds: readonly number[] = [0.8, 1],
): Verdict {
  if (g.by_end === null) return 'none'
  if (g.limit_kind === 'at_least') {
    const closed = g.period.end !== null && g.period.end < today
    if (!closed) return 'none'
    return g.result < 0 ? 'short' : 'reached'
  }
  if (g.result < 0) return 'over'
  const fullness = gaugeNumbers(g, today).fullness
  const warning = thresholds[0]
  return fullness !== null && warning !== undefined && fullness >= warning ? 'warning' : 'within'
}

/**
 * How a budget's numbers are worded, from its flow and its limit kind (nothing
 * is stored): `spend_cap` (spending at most: Allotted, Available / Overspent),
 * `spend_min` (spending at least: a Target, Still to spend), `target` (income or
 * transfers into accounts at least: Still to reach) and `cap` (income or
 * transfers into accounts at most: Room left / Over the cap). An envelope
 * (flow nothing) reads like spending. Only the words follow this; the engine's
 * `result` and the dial's colours follow the limit kind alone.
 */
export type WordsReading = 'spend_cap' | 'spend_min' | 'target' | 'cap'

export function wordsReading(s: {
  flow: CountedFlow
  limit_kind: 'at_most' | 'at_least'
}): WordsReading {
  const receiving = s.flow === 'income' || s.flow === 'transfers_in'
  if (s.limit_kind === 'at_least') return receiving ? 'target' : 'spend_min'
  return receiving ? 'cap' : 'spend_cap'
}

/** The limit's name per reading (the page's breakdown under Allotted, the dial's spoken text lower-cased). */
export const LIMIT_WORD: Record<WordsReading, string> = {
  spend_cap: 'Limit',
  spend_min: 'Target',
  target: 'Target',
  cap: 'Cap',
}

export type PeriodVerdictKind =
  | 'available'
  | 'overspent'
  | 'room_left'
  | 'over_cap'
  | 'to_reach'
  | 'to_spend'
  | 'reached'
  | 'none'

/**
 * What a period says in words, with its amount. The spending cap and the income
 * cap read the ledger's `result` (never by_end against available): available /
 * overspent, room_left / over_cap. The target and the spending minimum read what
 * has been received or spent so far (`spent`, the view's) against Allotted
 * (`g.available`): to_reach / to_spend with N = max(0, Allotted − spent),
 * reached once spent ≥ Allotted; income expected later does not count. none without a number (spent null counts
 * as none for a target or minimum). `amount` = |result| or N, null with none.
 * Why it is not `verdict()`: this gives the page an amount; `verdict()` gives
 * the gauge a tone and a warning.
 */
export function periodVerdict(
  g: GaugeInput,
  spent: number | null,
  reading: WordsReading,
): { kind: PeriodVerdictKind; amount: number | null } {
  if (g.by_end === null) return { kind: 'none', amount: null }
  if (reading === 'spend_cap' || reading === 'cap') {
    const over = g.result < 0
    const kind =
      reading === 'cap' ? (over ? 'over_cap' : 'room_left') : over ? 'overspent' : 'available'
    return { kind, amount: Math.abs(g.result) }
  }
  if (spent === null) return { kind: 'none', amount: null }
  return spent >= g.available
    ? { kind: 'reached', amount: null }
    : { kind: reading === 'target' ? 'to_reach' : 'to_spend', amount: g.available - spent }
}
