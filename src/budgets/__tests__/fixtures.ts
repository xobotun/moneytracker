import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { asUuid } from '@/db/uuid'
import { RateHistory } from '@/money/rateHistory'
import { OPTIONS, part, tx } from '@/aggregation/__tests__/fixtures'
import type { RuleNode, Total } from '@/aggregation/types'
import type { BudgetPeriodView, EngineSnapshot } from '../engine'
import type {
  ArrangedGroup,
  Arrangement,
  ArrangementVersion,
  Budget,
  BudgetMove,
  BudgetOverride,
  BudgetPeriod,
  BudgetPeriodVersion,
  BudgetSettings,
  BudgetVersion,
  CarryOver,
  CarryRule,
  PeriodDefinition,
  PeriodRange,
  PeriodStart,
  StartRuns,
} from '../types'

// Builders for budget tests over plain arrays (the engine's snapshot). Ids are
// plain strings here, cast to their branded types. Every builder gives a live
// row with fixed timestamps.

const AT = new Date('2026-10-01T00:00:00.000Z')
const SYNC = { created_at_utc: AT, updated_at_utc: AT, deleted_at_utc: null }

/** `units` euros at scale 2. */
export const EUR = (units: number): MoneyAmount => moneyAmount(Math.round(units * 100), 2, 'EUR')

export const DROP: CarryOver = {
  leftover: { to: 'drop' },
  overspend: { to: 'drop' },
  expiry: { kind: 'never' },
}
export const OWN: CarryRule = { to: 'own', cap: null, past_cap: { to: 'drop' } }

/** Spending, any transaction, at most 700 EUR a calendar month ('month'), nothing carried. */
export function settings(over: Partial<BudgetSettings> = {}): BudgetSettings {
  return {
    flow: 'spending',
    rule: { type: 'everything' },
    into_accounts: [],
    limit_kind: 'at_most',
    limit: EUR(700),
    currency: 'EUR',
    period_id: asShortId('month'),
    options: OPTIONS,
    prorate_cut_short: true,
    pace: 'straight',
    carry_over: DROP,
    ...over,
  }
}

export function tagRule(id: string, negated = false): RuleNode {
  return { type: 'tag', id: asShortId(id), negated }
}

export function budgetRule(id: string, negated = false): RuleNode {
  return { type: 'budget', id: asShortId(id), negated }
}

export function budget(id: string, over: Partial<Budget> = {}): Budget {
  return {
    id: asShortId(id),
    name: id,
    colour: null,
    icon: null,
    archived_at_utc: null,
    hidden_at_utc: null,
    ...SYNC,
    ...over,
  }
}

/** A budget version; `follows`: saved as its period's start (a period-relative choice). */
export function version(
  budgetId: string,
  from: string,
  s: BudgetSettings | null,
  follows = false,
): BudgetVersion {
  return {
    id: asUuid(`bv-${budgetId}-${from}`),
    budget_id: asShortId(budgetId),
    from,
    settings: s,
    follows,
    ...SYNC,
  }
}

export function namedPeriod(id: string): BudgetPeriod {
  return { id: asShortId(id), name: id, archived_at_utc: null, ...SYNC }
}

/** A definition version; `follows` as on `version`. */
export function periodVersion(
  periodId: string,
  from: string,
  definition: PeriodDefinition,
  follows = false,
): BudgetPeriodVersion {
  return {
    id: asUuid(`pv-${periodId}-${from}`),
    period_id: asShortId(periodId),
    from,
    definition,
    follows,
    ...SYNC,
  }
}

/** A manual start of the named period on `date`, for one budget or (null) all of them. */
export function periodStart(
  periodId: string,
  budgetId: string | null,
  date: string,
  runs: StartRuns = 'to_period_end',
): PeriodStart {
  return {
    id: asUuid(`ps-${periodId}-${budgetId ?? 'all'}-${date}`),
    period_id: asShortId(periodId),
    budget_id: budgetId === null ? null : asShortId(budgetId),
    date,
    runs,
    ...SYNC,
  }
}

export const CALENDAR_MONTH: PeriodDefinition = {
  kind: 'months',
  every: 1,
  day: 1,
  anchor: '2020-01',
  weekend_shift: 'none',
  weekend: [6, 7],
  salary: null,
}

/** Calendar weeks from Monday, not cut at the month's end. */
export const CALENDAR_WEEK: Extract<PeriodDefinition, { kind: 'calendar_weeks' }> = {
  kind: 'calendar_weeks',
  every: 1,
  week_start: 1,
  cut_at_month_end: false,
  anchor: '2020-01-06',
}

/** A payday month on the 25th (a weekend moves it to the Friday before), started by a salary `rule` finds. */
export function payday(rule: RuleNode): PeriodDefinition {
  return {
    kind: 'months',
    every: 1,
    day: 25,
    anchor: '2020-01',
    weekend_shift: 'previous',
    weekend: [6, 7],
    salary: { rule, days_before: 7, days_after: 7 },
  }
}

export function group(
  id: string,
  inside: ArrangedGroup['inside'],
  below: ArrangedGroup['below'],
  budgetIds: string[],
): ArrangedGroup {
  return { group_id: asShortId(id), inside, below, budget_ids: budgetIds.map(asShortId) }
}

/** A page order from `from`; `periodId` names the period whose start `from` was saved as (null: the day itself). */
export function arrangementVersion(
  from: string,
  arrangement: Arrangement,
  periodId: string | null = null,
): ArrangementVersion {
  return {
    id: asUuid(`arr-${from}`),
    from,
    arrangement,
    period_id: periodId === null ? null : asShortId(periodId),
    ...SYNC,
  }
}

export function override(
  budgetId: string,
  transactionId: string,
  force: 'in' | 'out',
): BudgetOverride {
  return {
    id: asUuid(`ov-${budgetId}-${transactionId}`),
    budget_id: asShortId(budgetId),
    transaction_id: asUuid(transactionId),
    force,
    ...SYNC,
  }
}

/** A move of `units` EUR made on `made_on`; a side left null is Outside. */
export function move(
  id: string,
  units: number,
  from: [string, string] | null,
  to: [string, string] | null,
  madeOn = '2026-11-01',
): BudgetMove {
  return {
    id: asUuid(id),
    made_on: madeOn,
    from_budget_id: from === null ? null : asShortId(from[0]),
    from_date: from === null ? null : from[1],
    to_budget_id: to === null ? null : asShortId(to[0]),
    to_date: to === null ? null : to[1],
    amount: EUR(units),
    note: null,
    spread_of: null,
    ...SYNC,
  }
}

/** Noon at the place on `day`: 'YYYY-MM-DD'. */
export function noon(day: string) {
  return localMoment(`${day}T12:00:00.000+01:00`, 'Europe/Berlin')
}

/** An expense of `units` EUR from 'card' on `day`, in `category`. */
export function spend(
  day: string,
  units: number,
  category: string,
  over: Partial<Transaction> = {},
): Transaction {
  const cents = Math.round(units * 100)
  return tx({
    amount__from: EUR(units),
    amount__to: EUR(units),
    transaction_at: noon(day),
    categories: [part(category, cents)],
    ...over,
  })
}

/** An income of `units` EUR into 'card' on `day`, in `category`. */
export function earn(day: string, units: number, category: string): Transaction {
  return spend(day, units, category, { account_id__from: null, account_id__to: asShortId('card') })
}

/** Today 14 Nov 2026 shown; the periods 'month' and 'week'; nothing else. */
export function snapshot(over: Partial<EngineSnapshot> = {}): EngineSnapshot {
  return {
    today: '2026-11-14',
    shownDate: '2026-11-14',
    historyLength: 12,
    transactions: [],
    tags: [],
    accounts: [],
    budgets: [],
    budgetVersions: [],
    periods: [namedPeriod('month'), namedPeriod('week')],
    periodVersions: [
      periodVersion('month', '2020-01-01', CALENDAR_MONTH),
      periodVersion('week', '2020-01-01', CALENDAR_WEEK),
    ],
    periodStarts: [],
    arrangements: [],
    overrides: [],
    moves: [],
    rates: RateHistory.fromApplied([]),
    journeyDates: new Map(),
    ...over,
  }
}

/** An exact total of `units` EUR, as `totalOf` gives one. */
export function eurTotal(units: number): Total {
  return { value: units, exact: EUR(units), relation: '≈', missing_rates: [] }
}

/**
 * A shown period as the engine gives it, for gauge and page tests: `spent`
 * and `booked` EUR (by the end their sum) against `available` EUR, in
 * November 2026 by default, with `settings()`. `totals` replaces a total (a
 * bound, or no number); the ledger's result follows by the end and the limit
 * kind; the period is closed when it ends before `today` (14 Nov 2026).
 */
export function periodView(
  o: {
    period?: Partial<PeriodRange>
    settings?: Partial<BudgetSettings>
    available?: number
    spent?: number
    booked?: number
    totals?: Partial<Pick<BudgetPeriodView, 'spent' | 'booked' | 'by_end'>>
    available_missing_rates?: string[]
    today?: string
  } = {},
): BudgetPeriodView {
  const period: PeriodRange = {
    start: '2026-11-01',
    end: '2026-11-30',
    cut_short: false,
    full_days: 30,
    estimated: false,
    ...o.period,
  }
  const s = settings(o.settings)
  const available = o.available ?? 700
  const spent = o.totals?.spent ?? eurTotal(o.spent ?? 0)
  const booked = o.totals?.booked ?? eurTotal(o.booked ?? 0)
  const byEnd = o.totals?.by_end ?? eurTotal((o.spent ?? 0) + (o.booked ?? 0))
  const counted = byEnd.value ?? 0
  return {
    period,
    settings: s,
    ledger: {
      period,
      pile_at_start: 0,
      moves_in: 0,
      moves_out: 0,
      carried_in: 0,
      credit: 0,
      available,
      result: s.limit_kind === 'at_most' ? available - counted : counted - available,
      kept: 0,
      sent: [],
      dropped: 0,
      closed: period.end !== null && period.end < (o.today ?? '2026-11-14'),
    },
    spent,
    booked,
    by_end: byEnd,
    available_missing_rates: o.available_missing_rates ?? [],
  }
}
