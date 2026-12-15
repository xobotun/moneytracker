import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { CountedFlow, CountingOptions, RuleNode } from '@/aggregation/types'

export type { Budget, BudgetPeriod, BudgetGroup, BudgetMove, BudgetOverride } from '@/db/types'

// Budget domain types (docs/plans/2026-11-10-budgets-design.md), following
// src/db/types.ts's conventions: ShortId / UUID ids, Date instants, MoneyAmount,
// 'YYYY-MM-DD' civil dates, the three sync columns. The rows of the budget
// tables (migration 008: Budget, BudgetPeriod, BudgetGroup, BudgetMove,
// BudgetOverride) are defined in src/db/types.ts with the other row types and
// re-exported above, so the budgets code imports them from here. The types
// below are the expanded shape the engine and the store read; the tables keep
// the versions as cumulative histories inside the budget, period and group
// rows (docs/plans/2026-11-14-budgets-data-design.md §2). The interfaces of
// ./repository.ts are implemented over the tables in
// src/db/repositories/budgets/, which the app gets from ./init.ts.
//
// What changes what counts or what is available is kept per period (design §7)
// in versions: each one applies from its `from` day until the next version's.
// They are stored as entries of their thing's history; their ids are
// name-based (thing + day) and their timestamps the row's.

/** What a capped pile does with what goes past its cap. */
export type CarryTarget = { to: 'drop' } | { to: 'budget'; budget_id: ShortId }

/** A pile's cap: an amount in the budget's currency, or N times its limit. */
export type CarryCap =
  | { kind: 'amount'; amount: MoneyAmount }
  | { kind: 'times_limit'; times: number }

/** Where a period's leftover, or its overspend, goes when the period ends (§8). */
export type CarryRule =
  | { to: 'drop' }
  | { to: 'own'; cap: CarryCap | null; past_cap: CarryTarget } // null cap = no cap
  | { to: 'budget'; budget_id: ShortId } // into that budget's pile

/** When the own pile's money expires (§8). */
export type PileExpiry =
  | { kind: 'never' }
  | { kind: 'after_periods'; periods: number } // the oldest part first
  | { kind: 'year_end' }

export interface CarryOver {
  leftover: CarryRule
  overspend: CarryRule
  expiry: PileExpiry
}

/** A budget's settings kept per period (§7). */
export interface BudgetSettings {
  flow: CountedFlow
  rule: RuleNode
  into_accounts: ShortId[] // transfers_in: the accounts money goes into (at least one); [] for other flows
  limit_kind: 'at_most' | 'at_least' // default: at_most for spending, at_least for income and transfers_in
  limit: MoneyAmount | null // in `currency`; null = no limit (an envelope)
  currency: string
  period_id: ShortId | null // a named period; null = no period: all time from the budget's start (§6.3)
  options: CountingOptions
  prorate_cut_short: boolean // a cut-short period's limit is prorated by days (§6.5); default true
  pace: 'straight' | 'off' // §11
  carry_over: CarryOver
}

/**
 * The budget's settings from `from` on. The first version's `from` is the
 * budget's start (§7). `settings` null = not counting from `from` on: archived
 * (§10.5), with the other settings kept in the version before it.
 */
export interface BudgetVersion {
  id: UUID // nameBasedId('budget_versions', budget_id, from)
  budget_id: ShortId
  from: string // 'YYYY-MM-DD'
  settings: BudgetSettings | null
  /**
   * `from` was saved as the start of its period (a period-relative choice:
   * FollowingVersion in ./repository.ts): dated on an expected payday, the
   * version follows the period's actual start, the salary's day (final
   * review L2). False: `from` is the day itself (stop today, unarchive today).
   */
  follows: boolean
  /**
   * The date of the manual start (the whole period's or the budget's own)
   * that the choice saving this version was counted from: a choice made from
   * a restart's period (PERIOD-13.5, option C). Such a version, dated on an
   * expected payday, is not moved back to an early salary dated before that
   * start while the start lives. Left out or null: none.
   */
  from_restart?: string | null
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/** ISO weekday: Monday = 1 … Sunday = 7. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

/** Finding the salary that starts a payday month (§6.2): the first match near the expected day. */
export interface SalarySearch {
  rule: RuleNode
  days_before: number // 7 by default
  days_after: number // 7 by default
}

/**
 * How a named period cuts time (§6.2, §6.3). `anchor` days are 'YYYY-MM-DD'
 * days that start a period; a month anchor is 'YYYY-MM'. "No period" is not a
 * definition: a budget's `period_id` is null then.
 */
export type PeriodDefinition =
  | { kind: 'days'; every: number; anchor: string }
  | {
      kind: 'calendar_weeks'
      every: number
      week_start: Weekday // Monday by default
      cut_at_month_end: boolean
      anchor: string // a day in a week that starts a period; matters when every > 1
    }
  | { kind: 'month_weeks' } // 1–7, 8–14, 15–21, 22–28, and a short 29–end
  | { kind: 'week_chain'; every: number; anchor: string } // 7 × every days from the anchor
  | {
      kind: 'months'
      every: number
      day: number // 1–31; past a month's end means its last day
      anchor: string // 'YYYY-MM': a month that starts a period; matters when every > 1
      weekend_shift: 'previous' | 'next' | 'none' // a start on a weekend day moves to a working day
      weekend: Weekday[] // [6, 7] by default
      salary: SalarySearch | null // null = the fixed day
    }
  | { kind: 'years'; every: number; month: number; day: number; anchor: number } // anchor: a year that starts a period
  | { kind: 'range'; start: string; end: string } // one period, both days included
  | { kind: 'journey'; journey_id: ShortId } // one period: the journey's typed or derived dates

export interface BudgetPeriodVersion {
  id: UUID // nameBasedId('budget_period_versions', period_id, from)
  period_id: ShortId
  from: string // 'YYYY-MM-DD'
  definition: PeriodDefinition
  follows: boolean // as on BudgetVersion: `from` was saved as the start of its period
  from_restart?: string | null // as on BudgetVersion: the named period's whole restart the choice was counted from
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/**
 * How long a period started by hand runs (§6.4): until the period it cuts
 * would have ended, or one full period from its start; then the period's own
 * rule again. A start stored without it (made before the choice existed)
 * runs to the period's end.
 */
export type StartRuns = 'to_period_end' | 'one_period'

/** "Start a new period now / on a date" (§6.4): for the whole named period, or for one budget only. */
export interface PeriodStart {
  id: UUID // nameBasedId('budget_period_starts', period_id, budget_id ?? 'all', date): one start per period, budget (or all) and day
  period_id: ShortId
  budget_id: ShortId | null // null = every budget on the period
  date: string // 'YYYY-MM-DD': the new period's first day
  runs: StartRuns
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

export type GroupInside = 'shared' | 'once'

export type GroupBelow =
  | { kind: 'shared' }
  | { kind: 'keep_out_all' } // keep out of every group below
  | { kind: 'keep_out'; group_ids: ShortId[] } // keep out of the chosen groups below

export interface ArrangedGroup {
  group_id: ShortId
  inside: GroupInside
  below: GroupBelow
  budget_ids: ShortId[] // in page order
}

/**
 * The page order and the groups' switches: the groups counting policy's own
 * settings (§5), stored apart from the budgets so another policy can replace
 * them. A budget in none of the lists counts as the last of `ungrouped`.
 */
export interface Arrangement {
  groups: ArrangedGroup[] // top to bottom
  ungrouped: ShortId[] // below the groups: one last group, inside shared, below shared
}

export interface ArrangementVersion {
  id: UUID // nameBasedId('budget_arrangements', from)
  from: string // 'YYYY-MM-DD'
  arrangement: Arrangement
  /**
   * The named period whose start `from` was saved as (a reorder counted from
   * that period): dated on its expected payday, the order follows the
   * period's actual start, the salary's day (final review L2). Null: `from`
   * is the day itself.
   */
  period_id: ShortId | null
  /**
   * As on BudgetVersion: the date of the named period's whole restart the
   * reorder was counted from (PERIOD-13.5). Left out or null: none.
   */
  from_restart?: string | null
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

/** One of a budget's periods, computed, never stored (§7.1). */
export interface PeriodRange {
  start: string // 'YYYY-MM-DD', the first day
  end: string | null // the last day, included; null = open-ended (no period)
  cut_short: boolean // shorter than its definition's own period (§6.5)
  full_days: number | null // the days of the full period it was cut from, for prorating; null when open-ended
  estimated: boolean // a boundary hangs on a salary not arrived yet (§7.1): shown as derived
}

/** Why a budget counts an amount, or why it does not (§4.7, §5). */
export type PlacementReason =
  | { kind: 'rule' } // counted: its rule matches
  | { kind: 'forced_in' } // counted: counted in on the budget's page
  | { kind: 'forced_out' } // not counted: left out on the budget's page
  | { kind: 'kept_out'; group_id: ShortId; by_budget_id: ShortId } // not counted: a group above counted it and keeps it out
  | { kind: 'once'; by_budget_id: ShortId } // not counted: its group counts once, an earlier budget took it
  | { kind: 'no_category' } // not counted, listed only: a transfer part with no category, under a rule that names a category (MTKR-291 call 1)
