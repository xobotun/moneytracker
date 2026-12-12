import type { SqlExecutor } from '@/db/Database'
import type { ShortId } from '@/db/shortId'
import type { BudgetCounts, BudgetCountValues } from '@/db/types'
import type { UUID } from '@/db/uuid'
import type { Anchored, GroupState, Place } from './history'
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
  StartRuns,
} from './types'

// The budget data's API: interfaces shaped like the app's repositories
// (src/db/repositories/), implemented over the budget tables (migration 008)
// in src/db/repositories/budgets/, which the app gets from ./init.ts. Lists
// return live rows only (deleted_at_utc IS NULL), archived ones included, in a
// stable order.
//
// Versions are written as a whole list per thing: the pure functions in
// ./versions.ts work out the new list for an edit, and `replace…Versions`
// makes it the thing's list. A budget's settings versions, a period's
// definitions, the page orders and the manual starts are kept inside the
// budget, period and group rows (cumulative histories, data design §2, and
// `starts` arrays); the versions handed out take their ids from name-based
// keys and their timestamps from the row that holds them. A write that changes
// nothing writes nothing: an unchanged row keeps its updated_at_utc, so a
// no-op never beats another device's real edit in a sync merge.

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
  /**
   * The date of the manual start the choice that saved this version was
   * counted from: a choice made from a restart's period (PERIOD-13.5,
   * option C). Left out: none. Never set by a write-back.
   */
  from_restart?: string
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
  /**
   * Sets or clears archived_at_utc (clearing also clears hidden_at_utc), and with `versions`
   * makes them the budget's version list, as `replaceVersions` would: one row update.
   */
  setArchived(
    id: ShortId,
    archived: boolean,
    versions?: readonly FollowingVersion<BudgetSettings | null>[],
  ): Promise<void>
  /**
   * Puts back what `setArchived` changed (an archive's or an unarchive's Undo): archived_at_utc
   * and hidden_at_utc exactly as given (hidden only while archived), and `versions` as the
   * budget's version list, as `replaceVersions` would: one row update.
   */
  restoreArchived(
    id: ShortId,
    archivedAt: Date | null,
    hiddenAt: Date | null,
    versions: readonly FollowingVersion<BudgetSettings | null>[],
  ): Promise<void>
  /** Sets or clears hidden_at_utc; only an archived budget can be hidden. */
  setHidden(id: ShortId, hidden: boolean): Promise<void>
  /** Every live version of every budget, by budget_id then `from`. */
  listVersions(): Promise<BudgetVersion[]>
  /**
   * Makes `versions` the budget's whole version list; `from` days must be distinct. When they
   * move the start earlier, `placeFloor` is the earliest day the budget's place on its old start
   * moves back to (a start moved earlier, call 51); without it no place moves.
   */
  replaceVersions(
    budgetId: ShortId,
    versions: readonly FollowingVersion<BudgetSettings | null>[],
    placeFloor?: string,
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
  /**
   * One start per period, budget (null: the whole period) and day: adding it again gives the one
   * there, with `runs` (left out: 'to_period_end') replacing the one it had; the id stays. Throws
   * for an unknown period or budget.
   */
  addStart(
    periodId: ShortId,
    budgetId: ShortId | null,
    date: string,
    runs?: StartRuns,
  ): Promise<PeriodStart>
  /** Takes the start out; an unknown id does nothing. */
  removeStart(id: UUID): Promise<void>
}

export type BudgetGroupInput = Pick<BudgetGroup, 'name' | 'icon' | 'colour'>

/** A page order as written: `period_id` as on ArrangementVersion (left out: null). */
export interface ArrangementVersionInput extends VersionInput<Arrangement> {
  period_id?: ShortId | null
  /** As on ArrangementVersion (left out: none). */
  from_restart?: string | null
}

/** Each live budget's places and each live group's states, as stored (`listPlaces`). */
export interface StoredPlaces {
  places: ReadonlyMap<ShortId, readonly Anchored<Place>[]>
  groups: ReadonlyMap<ShortId, readonly Anchored<GroupState>[]>
}

export interface BudgetGroupsRepository {
  create(input: BudgetGroupInput): Promise<BudgetGroup>
  /** Every live group, ended ones too (they stay named in old arrangements), by created_at_utc then id. */
  list(): Promise<BudgetGroup[]>
  update(id: ShortId, patch: Partial<BudgetGroupInput>): Promise<void>
  /** Every live arrangement version, by `from`. */
  listArrangements(): Promise<ArrangementVersion[]>
  /**
   * Every live budget's places and group's states as stored, which
   * `listArrangements` puts together: a budget keeps its place number, which
   * the page orders read back do not show (a budget listed before its start
   * is not listed there), so a write that moves one place starts from these.
   */
  listPlaces(): Promise<StoredPlaces>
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
  /**
   * Redoes a purchase's spread in one budget (PILE-08.9): soft-deletes the live moves whose
   * `spread_of` is `transactionId` and that give into `budgetId`, and writes `inputs`, in one
   * database transaction. Another budget's spread of the same purchase is left alone.
   */
  replaceSpread(
    transactionId: UUID,
    budgetId: ShortId,
    inputs: readonly BudgetMoveInput[],
  ): Promise<BudgetMove[]>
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

/** `budget_counts`: which budgets each transaction counted in (data design §5); never shown. */
export interface BudgetCountsRepository {
  /** Every row, by id. */
  list(): Promise<BudgetCounts[]>
  /**
   * The ids of the rows whose transaction is deleted: what a counts check needs to tell a
   * deleted transaction (its row emptied) from one not read yet. A deleted transaction with no
   * row needs nothing (a missing row with empty values stays missing).
   */
  deletedTransactionIds(): Promise<UUID[]>
  /** Which of `ids` have a row (`deletedTransactionIds` for just those once they are known not to be live). */
  withRows(ids: readonly UUID[]): Promise<UUID[]>
  /**
   * Each row whose values differ from the stored ones (no row = empty), in one database
   * transaction; returns how many it wrote. Never deletes a row. The caller sizes the batch:
   * the lock is held for all of it.
   */
  write(rows: readonly { id: UUID; values: BudgetCountValues }[]): Promise<number>
}

/** New version lists for several budgets and periods, written by `writeVersionsIn`. */
export interface VersionChanges {
  budgets?: ReadonlyMap<ShortId, readonly FollowingVersion<BudgetSettings | null>[]>
  periods?: ReadonlyMap<ShortId, readonly FollowingVersion<PeriodDefinition>[]>
}

/** The budget data's repositories together, as ./init.ts hands them out. */
export interface BudgetRepositories {
  budgets: BudgetsRepository
  periods: BudgetPeriodsRepository
  groups: BudgetGroupsRepository
  moves: BudgetMovesRepository
  overrides: BudgetOverridesRepository
  counts: BudgetCountsRepository
  /** replaceVersions' writes for several budgets and periods, on a database transaction the caller holds. */
  writeVersionsIn(tx: SqlExecutor, changes: VersionChanges): Promise<void>
}
