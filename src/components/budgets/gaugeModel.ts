import type { Total } from '@/aggregation/types'
import type { BudgetPeriodView } from '@/budgets/engine'
import {
  fullnessSoFar,
  gaugeNumbers,
  LIMIT_WORD,
  verdict,
  wordsReading,
  type GaugeInput,
  type GaugeNumbers,
  type Verdict,
} from '@/budgets/gauge'
import { formatApprox, formatMoney } from '@/format/currency'

// What a budget's gauge draws (design §10.1, §10.2, §11), as fractions of the
// bar or dial, for BudgetBar and BudgetDial alike; how it reads aloud; and how
// its share is written ("61 %", "≥ 61 %") on the budget's page and the calendar.

/** The gauge's input from a period as the engine gives it. */
export function gaugeInputOf(v: BudgetPeriodView): GaugeInput {
  return {
    period: v.period,
    available: v.ledger.available,
    by_end: v.by_end.value,
    result: v.ledger.result,
    limit_kind: v.settings.limit_kind,
    pace: v.settings.pace,
  }
}

/** The colour a gauge takes from its verdict. */
export type GaugeTone = 'neutral' | 'warning' | 'over' | 'reached' | 'short'

export interface GaugeModel {
  /** envelope: it counts nothing (flow 'nothing'); unknown: by the end has no number. Neither draws a fill. */
  kind: 'limit' | 'envelope' | 'unknown'
  verdict: Verdict
  tone: GaugeTone
  numbers: GaugeNumbers
  fullness: number | null
  /** What is spent so far of what is allotted (`fullnessSoFar`); null as there. */
  fullnessSoFar: number | null
  /** Fractions of the bar, in this order along it; together at most 1. */
  spent: number
  booked: number // the lighter shade of spent
  overSpent: number // past the limit: red (at most only)
  overBooked: number
  /** Where the ticks go, as fractions; null = not drawn. */
  limitAt: number | null
  paceAt: number | null
}

function toneOf(v: Verdict): GaugeTone {
  if (v === 'warning' || v === 'over' || v === 'reached' || v === 'short') return v
  return 'neutral' // within, or none (an at least period running, no number)
}

/**
 * The gauge for one period, on `today`, turning amber from the first of
 * `thresholds` (the device's). The bar's scale is what is available or what
 * the period ends at, whichever is more (or what is spent, past a refund
 * booked for later), so a part past the limit shows how far past it is.
 * At most: what lies within the limit is spent then booked; past it, spent
 * then booked again, red. At least: beyond the target is good, so the fill
 * goes on past the limit tick in the same colour and nothing is red.
 */
export function gaugeModel(
  v: BudgetPeriodView,
  today: string,
  thresholds: readonly number[],
): GaugeModel {
  const input = gaugeInputOf(v)
  const numbers = gaugeNumbers(input, today)
  const found = verdict(input, today, thresholds)
  const base = {
    verdict: found,
    tone: toneOf(found),
    numbers,
    fullness: numbers.fullness,
    fullnessSoFar: fullnessSoFar(input, v.spent.value),
  }
  const kind =
    v.settings.flow === 'nothing' ? 'envelope' : input.by_end === null ? 'unknown' : 'limit'
  if (kind !== 'limit' || input.by_end === null) {
    return {
      kind,
      ...base,
      spent: 0,
      booked: 0,
      overSpent: 0,
      overBooked: 0,
      limitAt: null,
      paceAt: null,
    }
  }
  const a = Math.max(input.available, 0)
  const e = Math.max(input.by_end, 0)
  // Spent with no number while by the end has one cannot be split: all of it shows as spent.
  const s = Math.max(v.spent.value ?? e, 0)
  const scale = Math.max(a, e, s)
  const of = (x: number) => (scale > 0 ? x / scale : 0)
  const pace = numbers.pace === null || scale === 0 ? null : Math.min(numbers.pace / scale, 1)
  const ticks = { limitAt: a > 0 ? of(a) : null, paceAt: pace }
  if (input.limit_kind === 'at_least') {
    return {
      kind,
      ...base,
      spent: of(s),
      booked: of(Math.max(e - s, 0)),
      overSpent: 0,
      overBooked: 0,
      ...ticks,
    }
  }
  return {
    kind,
    ...base,
    spent: of(Math.min(s, a)),
    booked: of(Math.max(Math.min(e, a) - Math.min(s, a), 0)),
    overSpent: of(Math.max(s, a) - a),
    overBooked: of(Math.max(Math.max(e, a) - Math.max(s, a), 0)),
    ...ticks,
  }
}

const VERDICT_WORDS: Record<Verdict, string> = {
  within: 'within',
  warning: 'near the limit',
  over: 'over the limit',
  reached: 'reached',
  short: 'short',
  none: 'still running',
}

/** "no KZT, GEL → EUR rate", or null when every rate is there. */
export function missingRateNote(missing: readonly string[], currency: string): string | null {
  return missing.length === 0 ? null : `no ${missing.join(', ')} → ${currency} rate`
}

/**
 * A share as the pages write it (§11 Fullness): '70 %'; with the bound's sign
 * ('≥ 61 %', '≤ 61 %') when `total` is not exact and its relation is not ≈,
 * never a plain smaller percentage (design §2); null without a fraction.
 */
export function fullnessText(fraction: number | null, total: Total): string | null {
  if (fraction === null) return null
  return `${isBound(total) ? `${total.relation} ` : ''}${Math.round(fraction * 100)} %`
}

/** The total is a bound (≥ / ≤) that leaves out currencies with no rate, not a number to round. */
export function isBound(total: Total): boolean {
  return total.exact === null && total.relation !== '≈'
}

/** A total as the label reads it: exact in full, else ≈ / ≥ / ≤ and the converted value. */
function totalText(t: Total, currency: string): string | null {
  if (t.exact !== null) return formatMoney(t.exact)
  if (t.value === null) return null
  return `${t.relation} ${formatApprox({ value: t.value, currency })}`
}

/**
 * How the gauge reads aloud (its `aria-label`): the fullness and the verdict
 * ("69 % of the limit, within"), then the amounts, only while `amountsShown`
 * (Hide amounts). By the end as a bound says so and names the currencies
 * without a rate ("at least 61 % of the limit, within; no KZT → EUR rate"),
 * never a plain smaller percentage (design §2).
 */
export function gaugeLabel(v: BudgetPeriodView, m: GaugeModel, amountsShown: boolean): string {
  const currency = v.settings.currency
  const missing = [...new Set([...v.by_end.missing_rates, ...v.available_missing_rates])].sort()
  const note = missingRateNote(missing, currency)
  const tail = note === null ? '' : `; ${note}`
  // `available` is the ledger's field name; the page words it "allotted" (limit, pile and moves) and the envelope "holding".
  const available = formatApprox({ value: v.ledger.available, currency })
  if (m.kind === 'envelope') {
    return amountsShown ? `An envelope holding ${available}${tail}` : `An envelope${tail}`
  }
  if (m.kind === 'unknown') {
    return `No number by the end${amountsShown ? `, ${available} allotted` : ''}${tail}`
  }
  const target = `the ${LIMIT_WORD[wordsReading(v.settings)].toLowerCase()}`
  const relation = v.by_end.relation
  const bound =
    relation === '≥' ? 'at least ' : relation === '≤' ? 'at most ' : note === null ? '' : 'about '
  const share =
    m.fullness === null
      ? `Nothing allotted against ${target}`
      : `${bound}${Math.round(m.fullness * 100)} % of ${target}`
  const amounts = amountsShown ? `: ${totalText(v.by_end, currency)} of ${available} allotted` : ''
  return `${share}, ${VERDICT_WORDS[m.verdict]}${amounts}${tail}`
}

/** Tailwind colour classes (as `text-*`, drawn with currentColor) per gauge part and tone, light and dark. */
export const GAUGE_COLOURS = {
  track: 'text-gray-200 dark:text-gray-700',
  limit: 'text-gray-900 dark:text-gray-100',
  pace: 'text-gray-500 dark:text-gray-400',
  overSpent: 'text-red-600 dark:text-red-500',
  overBooked: 'text-red-300 dark:text-red-800',
  spent: {
    neutral: 'text-sky-600 dark:text-sky-400',
    warning: 'text-amber-500 dark:text-amber-400',
    over: 'text-amber-500 dark:text-amber-400',
    reached: 'text-green-600 dark:text-green-500',
    short: 'text-red-600 dark:text-red-500',
  },
  booked: {
    neutral: 'text-sky-300 dark:text-sky-700',
    warning: 'text-amber-300 dark:text-amber-700',
    over: 'text-amber-300 dark:text-amber-700',
    reached: 'text-green-300 dark:text-green-800',
    short: 'text-red-300 dark:text-red-800',
  },
} as const

/** The drawn parts in order along the gauge, each with its `data-part` name, fraction and colour. */
export function gaugeParts(m: GaugeModel): { part: string; fraction: number; colour: string }[] {
  return [
    { part: 'spent', fraction: m.spent, colour: GAUGE_COLOURS.spent[m.tone] },
    { part: 'booked', fraction: m.booked, colour: GAUGE_COLOURS.booked[m.tone] },
    { part: 'over-spent', fraction: m.overSpent, colour: GAUGE_COLOURS.overSpent },
    { part: 'over-booked', fraction: m.overBooked, colour: GAUGE_COLOURS.overBooked },
  ].filter((p) => p.fraction > 0)
}
