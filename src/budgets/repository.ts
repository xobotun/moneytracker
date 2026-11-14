import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type {
  Arrangement,
  ArrangementVersion,
  Budget,
  BudgetGroup,
  BudgetMove,
  BudgetOverride,
  BudgetPeriod,
  BudgetPeriodVersion,
  BudgetSettings,
  BudgetVersion,
  PeriodDefinition,
  PeriodStart,
} from './types'

// The budget data's API (phase 1 step 1): interfaces shaped like the app's
// repositories (src/db/repositories/), implemented in memory by
// ./memoryRepositories.ts until step 2 brings the tables and a SQLite
// implementation behind the same interfaces. Lists return live rows only
// (deleted_at_utc IS NULL), archived ones included, in a stable order.
//
// Versions are written as a whole list per thing: the pure functions in
// ./versions.ts work out the new list for an edit, and `replace…Versions`
// upserts each by its name-based id and soft-deletes the ones left out, in one
// database transaction. Only rows whose value, `follows` or deleted state
// changes are written: an unchanged one keeps its updated_at_utc, so a no-op
// never beats another device's real edit in a sync merge.

/** A version as written: its id and timestamps come from the repository. */
export interface VersionInput<T> {
  from: string // 'YYYY-MM-DD'
  value: T
}

/**
 * A version as written. `follows`: its day was saved as the start of its period (from this or the
 * next period on, this period only, drop this period, stop at the next, unarchive from a period's
 * start), so it follows that period's actual start while the start moves (final review L2). Left
 * out = false: the day stays (stop today, unarchive today, a start date, L3's copy).
 */
export interface FollowingVersion<T> extends VersionInput<T> {
  follows?: boolean
}

export type BudgetCreateInput = Pick<Budget, 'name' | 'colour' | 'icon'>
export type BudgetUpdateInput = Partial<BudgetCreateInput>

export interface BudgetsRepository {
  /** A new budget with its first version, from `from` (its start). */
  create(input: BudgetCreateInput, from: string, settings: BudgetSettings): Promise<Budget>
  findById(id: ShortId): Promise<Budget | null>
  /** Every live budget, archived and hidden ones too, by created_at_utc then id. */
  list(): Promise<Budget[]>
  update(id: ShortId, patch: BudgetUpdateInput): Promise<void>
  /** Sets or clears archived_at_utc (clearing also clears hidden_at_utc). */
  setArchived(id: ShortId, archived: boolean): Promise<void>
  /** Sets or clears hidden_at_utc; only an archived budget can be hidden. */
  setHidden(id: ShortId, hidden: boolean): Promise<void>
  /** Every live version of every budget, by budget_id then `from`. */
  listVersions(): Promise<BudgetVersion[]>
  /** Makes `versions` the budget's whole version list; `from` days must be distinct. */
  replaceVersions(
    budgetId: ShortId,
    versions: readonly FollowingVersion<BudgetSettings | null>[],
  ): Promise<void>
}

export interface BudgetPeriodsRepository {
  /** A new named period with its first definition, from `from`. */
  create(name: string, from: string, definition: PeriodDefinition): Promise<BudgetPeriod>
  findById(id: ShortId): Promise<BudgetPeriod | null>
  /** Every live period, archived ones too, by name then id. */
  list(): Promise<BudgetPeriod[]>
  rename(id: ShortId, name: string): Promise<void>
  setArchived(id: ShortId, archived: boolean): Promise<void>
  /** Every live definition version, by period_id then `from`. */
  listVersions(): Promise<BudgetPeriodVersion[]>
  replaceVersions(
    periodId: ShortId,
    versions: readonly FollowingVersion<PeriodDefinition>[],
  ): Promise<void>
  /** Every live manual start, by date then id. */
  listStarts(): Promise<PeriodStart[]>
  addStart(periodId: ShortId, budgetId: ShortId | null, date: string): Promise<PeriodStart>
  removeStart(id: UUID): Promise<void>
}

export type BudgetGroupInput = Pick<BudgetGroup, 'name' | 'icon' | 'colour'>

/** A page order as written: `period_id` as on ArrangementVersion (left out: null). */
export interface ArrangementVersionInput extends VersionInput<Arrangement> {
  period_id?: ShortId | null
}

export interface BudgetGroupsRepository {
  create(input: BudgetGroupInput): Promise<BudgetGroup>
  /** Every live group, ended ones too (they stay named in old arrangements), by created_at_utc then id. */
  list(): Promise<BudgetGroup[]>
  update(id: ShortId, patch: Partial<BudgetGroupInput>): Promise<void>
  /** Every live arrangement version, by `from`. */
  listArrangements(): Promise<ArrangementVersion[]>
  replaceArrangements(versions: readonly ArrangementVersionInput[]): Promise<void>
}

export type BudgetMoveInput = Pick<
  BudgetMove,
  | 'made_on'
  | 'from_budget_id'
  | 'from_date'
  | 'to_budget_id'
  | 'to_date'
  | 'amount'
  | 'note'
  | 'spread_of'
>

export interface BudgetMovesRepository {
  /** Several moves in one database transaction (a spread writes one per period). */
  create(inputs: readonly BudgetMoveInput[]): Promise<BudgetMove[]>
  /** Every live move, by made_on then id. */
  list(): Promise<BudgetMove[]>
  update(id: UUID, patch: Partial<BudgetMoveInput>): Promise<void>
  /** Soft-deletes the moves; `restore` brings them back (Undo). */
  remove(ids: readonly UUID[]): Promise<void>
  restore(ids: readonly UUID[]): Promise<void>
}

export interface BudgetOverridesRepository {
  /** Every live override, by budget_id then transaction_id. */
  list(): Promise<BudgetOverride[]>
  /** Forces the transaction in or out of the budget (one row per pair, revived if it was removed). */
  set(budgetId: ShortId, transactionId: UUID, force: 'in' | 'out'): Promise<void>
  /** Back to the rule: soft-deletes the pair's row, if any. */
  clear(budgetId: ShortId, transactionId: UUID): Promise<void>
}

/** The budget data's repositories together, as ./init.ts hands them out. */
export interface BudgetRepositories {
  budgets: BudgetsRepository
  periods: BudgetPeriodsRepository
  groups: BudgetGroupsRepository
  moves: BudgetMovesRepository
  overrides: BudgetOverridesRepository
}
