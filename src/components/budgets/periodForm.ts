import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { sameValue } from '@/budgets/versions'
import type { PeriodDefinition, SalarySearch, Weekday } from '@/budgets/types'
import { asShortId } from '@/db/shortId'
import { addDays, isCalendarDate } from '@/money/dates'
import { EMPTY_BLOCK, emptyBlocks } from './ruleTree'

// What the period dialog (design §6, §10.3) needs apart from the screen: the
// kinds and their starting values, the derived weekend shift, the checks that
// refuse Save, and the change a save makes to a version.

export type PeriodKind = PeriodDefinition['kind']

/** The kinds in the order the Select lists them. */
export const PERIOD_KIND_LABELS: Record<PeriodKind, string> = {
  months: 'Every N months',
  calendar_weeks: 'Calendar weeks',
  month_weeks: 'Weeks restarting on the 1st',
  week_chain: 'Chains of 7 × N days',
  days: 'Every N days',
  years: 'Every N years',
  range: 'A date range',
  journey: "A journey's dates",
}

/** Looking for the salary: any transaction at first, which the form refuses until a condition is picked. */
export const DEFAULT_SALARY: SalarySearch = { rule: ANY_TRANSACTION, days_before: 7, days_after: 7 }

export const WEEKDAY_NAMES: Record<Weekday, string> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  7: 'Sun',
}

/** The weekend shift derived from the day: none on the 1st, else the previous working day. */
export function weekendShiftFor(day: number): 'none' | 'previous' {
  return day === 1 ? 'none' : 'previous'
}

/** A new definition of `kind`, started on `today` ('YYYY-MM-DD'). */
export function defaultDefinition(kind: PeriodKind, today: string): PeriodDefinition {
  switch (kind) {
    case 'months':
      return {
        kind,
        every: 1,
        day: 1,
        anchor: today.slice(0, 7),
        weekend_shift: 'none',
        weekend: [6, 7],
        salary: null,
      }
    case 'calendar_weeks':
      return { kind, every: 1, week_start: 1, cut_at_month_end: false, anchor: today }
    case 'month_weeks':
      return { kind }
    case 'week_chain':
      return { kind, every: 1, anchor: today }
    case 'days':
      return { kind, every: 10, anchor: today }
    case 'years':
      return { kind, every: 1, month: 1, day: 1, anchor: Number(today.slice(0, 4)) }
    case 'range':
      return { kind, start: today, end: addDays(today, 29) }
    case 'journey':
      return { kind, journey_id: asShortId('') }
  }
}

function hasCondition(rule: RuleNode): boolean {
  switch (rule.type) {
    case 'everything':
      return false
    case 'all':
    case 'any':
      return rule.children.some(hasCondition)
    default:
      return true
  }
}

const wholeNumber = (n: unknown, min: number, max = Infinity): boolean =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max

/** What refuses Save: the name's reason and the definition's first one. */
export function validatePeriod(
  name: string,
  d: PeriodDefinition,
): { name?: string; definition?: string } {
  const result: { name?: string; definition?: string } = {}
  if (name.trim() === '') result.name = 'Give the period a name.'
  const every = (): string | undefined =>
    wholeNumber('every' in d ? d.every : 1, 1) ? undefined : 'Every must be 1 or more.'
  const day = (n: number): string | undefined =>
    wholeNumber(n, 1, 31) ? undefined : 'The day must be from 1 to 31.'
  switch (d.kind) {
    case 'months':
      result.definition =
        every() ??
        day(d.day) ??
        (/^\d{4}-(0[1-9]|1[0-2])$/.test(d.anchor)
          ? undefined
          : 'Counted from: type a month as 2026-11.') ??
        (d.salary !== null && emptyBlocks(d.salary.rule).length > 0 ? EMPTY_BLOCK : undefined) ??
        (d.salary !== null &&
        (!hasCondition(d.salary.rule) ||
          !wholeNumber(d.salary.days_before, 0) ||
          !wholeNumber(d.salary.days_after, 0))
          ? !hasCondition(d.salary.rule)
            ? 'Pick what the salary looks like: a category, a merchant or an account.'
            : 'Days before and after must be 0 or more.'
          : undefined)
      break
    case 'calendar_weeks':
    case 'week_chain':
    case 'days':
      result.definition =
        every() ?? (isCalendarDate(d.anchor) ? undefined : 'Pick the day to count from.')
      break
    case 'years':
      result.definition =
        every() ??
        (wholeNumber(d.month, 1, 12) ? undefined : 'The month must be from 1 to 12.') ??
        day(d.day) ??
        (wholeNumber(d.anchor, 1) ? undefined : 'Counted from: type a year.')
      break
    case 'range':
      result.definition =
        !isCalendarDate(d.start) || !isCalendarDate(d.end)
          ? 'Pick both days.'
          : d.end < d.start
            ? 'The range must not end before it starts.'
            : undefined
      break
    case 'journey':
      result.definition = d.journey_id === '' ? 'Pick a journey.' : undefined
      break
    case 'month_weeks':
      break
  }
  if (result.definition === undefined) delete result.definition
  return result
}

/**
 * The change a save makes to each version in the scope: for the same kind
 * only the fields the user changed (a later version's other fields stay),
 * for another kind the new definition whole.
 */
export function definitionChange(
  before: PeriodDefinition,
  after: PeriodDefinition,
): (d: PeriodDefinition) => PeriodDefinition {
  if (before.kind !== after.kind) return () => after
  const changed = (Object.keys(after) as (keyof PeriodDefinition)[]).filter(
    (k) => !sameValue(before[k as never], after[k as never]),
  )
  return (d) => {
    if (d.kind !== after.kind) return after
    const next: Record<string, unknown> = { ...d }
    for (const k of changed) next[k] = after[k as never]
    return next as PeriodDefinition
  }
}
