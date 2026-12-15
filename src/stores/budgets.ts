import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  getAppliedRatesRepository,
  getRateService,
  getTagDetailsRepository,
  getTagsRepository,
  getTransactionsRepository,
} from '@/db/init'
import { mergeChainEnd } from '@/db/mergeChain'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { EMPTY_COUNTS, sameCounts } from '@/db/repositories/budgets/counts'
import type { KeepHistoryInput } from '@/db/repositories/TagsRepository'
import { newShortId, type ShortId } from '@/db/shortId'
import type { BudgetCountValues, BudgetCounts, Tag, Transaction } from '@/db/types'
import { nameBasedId, type UUID } from '@/db/uuid'
import { countingDate } from '@/aggregation/amounts'
import { hasLaterPeriod } from '@/components/budgets/spreadForm'
import { ruleCycle, ruleTagIds } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import {
  arrangementsAsApplied,
  countingSettings,
  createBudgetEngine,
  definitionsAsApplied,
  effectiveVersions,
  versionsAsListed as engineVersionsAsListed,
  versionsInEffect,
  namedPeriodAt as engineNamedPeriodAt,
  nextPeriodDayOf,
  periodLimitOf,
  periodsOf as enginePeriodsOf,
  type BudgetPeriodView,
  type BudgetView,
  type EngineResult,
  type EngineSnapshot,
  type LimitSuggestion,
  type RateNeed,
  type RulePreview,
} from '@/budgets/engine'
import { countsAnyPart, UNCOUNTABLE } from '@/budgets/countable'
import { getBudgetRepositories } from '@/budgets/init'
import type {
  ArrangementVersionInput,
  BudgetCreateInput,
  BudgetGroupInput,
  BudgetMoveInput,
  BudgetUpdateInput,
  FollowingVersion,
  StoredPlaces,
  VersionChanges,
  VersionInput,
} from '@/budgets/repository'
import { placeInGroup } from '@/budgets/groupsPolicy'
import {
  assembleArrangements,
  disassembleArrangements,
  type Anchored,
  type GroupState,
  type Place,
} from '@/budgets/history'
import { monthGrid } from '@/budgets/monthGrid'
import { moveDayIn } from '@/budgets/piles'
import { spreadMoves } from '@/budgets/spread'
import {
  editedTagId,
  historyNote,
  pastDifferences,
  simulateTagEdit,
  widenRule,
  withNote,
  type BudgetImpact,
  type IncomeEdit,
  type TagEdit,
} from '@/budgets/tagHistory'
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
  PeriodRange,
  PeriodStart,
  StartRuns,
} from '@/budgets/types'
import {
  applyChange,
  applyFieldChange,
  archiveVersions,
  lastSettingsAt,
  laterFieldChanges,
  sameValue,
  stopTodayFrom,
  unarchiveVersions,
  versionAt,
  type ArchiveChoice,
  type ChangeScope,
  type LaterChange,
  type UnarchiveChoice,
} from '@/budgets/versions'
import { useToday } from '@/composables/useToday'
import { usualDecimals } from '@/format/currency'
import { formatShortDate } from '@/format/date'
import { addDays } from '@/money/dates'
import { RateHistory } from '@/money/rateHistory'
import { isIncomeCategory } from '@/tags/income'
import { happenedOn, rowText } from '@/transactions/rowModel'
import { useAccountsStore } from './accounts'
import { useTagsStore } from './tags'
import { useTransactionsStore } from './transactions'

/** One of the periods a start not yet made would give a budget, with its limit (`previewStart`). */
export interface StartPreview {
  period: PeriodRange
  limit: MoneyAmount | null
  prorated: boolean
}

/** A budget as an archive or an unarchive writes it: its versions as stored, with their markers, and its stamps. */
export interface ArchiveState {
  versions: FollowingVersion<BudgetSettings | null>[]
  archived_at_utc: Date | null
  hidden_at_utc: Date | null
}

/** What an archive or an unarchive changed, for its Undo (`undoArchive`). */
export interface ArchiveUndo {
  budgetId: ShortId
  before: ArchiveState
  /** As the action left it: Undo refuses once the budget has changed since. */
  after: ArchiveState
}

/** Closed periods listed per budget on the pages at first (design §10.2); "Show 12 more" raises it. */
const HISTORY_LENGTH = 12

/**
 * The `budget_counts` rows a check writes in one database transaction (final
 * review I4): the lock is held for one batch, so a save waits for at most
 * that many rows (the whole write of 7,160 rows held it 187 ms on a desktop).
 */
const COUNTS_BATCH = 500

/** The rows the engine computes from, as last read. */
interface Lists {
  budgets: Budget[]
  budgetVersions: BudgetVersion[]
  periods: BudgetPeriod[]
  periodVersions: BudgetPeriodVersion[]
  periodStarts: PeriodStart[]
  groups: BudgetGroup[]
  arrangements: ArrangementVersion[]
  /**
   * Read with `arrangements`: the places and group states they are put
   * together from, as stored. A start moved earlier moves one place, and the
   * place numbers decide the order inside a group (`withEdit`).
   */
  places: StoredPlaces
  overrides: BudgetOverride[]
  moves: BudgetMove[]
  transactions: Transaction[]
  /**
   * Read with `transactions`: the counts check tells a deleted transaction from one not read
   * yet. Only those with a `budget_counts` row (the only ones a check may write).
   */
  deletedTransactionIds: ReadonlySet<UUID>
  rates: RateHistory
}
type ListName = keyof Lists

const LIST_NAMES: readonly ListName[] = [
  'budgets',
  'budgetVersions',
  'periods',
  'periodVersions',
  'periodStarts',
  'groups',
  'arrangements',
  'places',
  'overrides',
  'moves',
  'transactions',
  'deletedTransactionIds',
  'rates',
]

/** `TransactionsRepository.list`'s order: the later moment first, a tie by the later id. */
function newerFirst(a: Transaction, b: Transaction): number {
  const by = Date.parse(b.transaction_at.local) - Date.parse(a.transaction_at.local)
  if (by !== 0) return by
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/** The lists a transaction write changes, always read together. */
const TRANSACTION_LISTS: readonly ListName[] = ['transactions', 'deletedTransactionIds']

const READERS: { [K in ListName]: () => Promise<Lists[K]> } = {
  budgets: () => getBudgetRepositories().budgets.list(),
  budgetVersions: () => getBudgetRepositories().budgets.listVersions(),
  periods: () => getBudgetRepositories().periods.list(),
  periodVersions: () => getBudgetRepositories().periods.listVersions(),
  periodStarts: () => getBudgetRepositories().periods.listStarts(),
  groups: () => getBudgetRepositories().groups.list(),
  arrangements: () => getBudgetRepositories().groups.listArrangements(),
  places: () => getBudgetRepositories().groups.listPlaces(),
  overrides: () => getBudgetRepositories().overrides.list(),
  moves: () => getBudgetRepositories().moves.list(),
  // Every live transaction (plan call 26), which the three-years measurement
  // kept (YouTrack MTKR-186).
  transactions: () => getTransactionsRepository().list(),
  deletedTransactionIds: async () =>
    new Set(await getBudgetRepositories().counts.deletedTransactionIds()),
  rates: async () => RateHistory.fromApplied(await getAppliedRatesRepository().listAll()),
}

const EMPTY_LISTS: Lists = {
  budgets: [],
  budgetVersions: [],
  periods: [],
  periodVersions: [],
  periodStarts: [],
  groups: [],
  arrangements: [],
  places: { places: new Map(), groups: new Map() },
  overrides: [],
  moves: [],
  transactions: [],
  deletedTransactionIds: new Set(),
  rates: RateHistory.fromApplied([]),
}

const EMPTY_ARRANGEMENT: Arrangement = { groups: [], ungrouped: [] }

/** A computation's counts, with the transactions it placed them from. */
interface ComputedCounts {
  counts: ReadonlyMap<UUID, BudgetCountValues>
  live: readonly Transaction[] // as read
  deleted: ReadonlySet<UUID> // read with them
  read: number // the ticket of that read of the transactions
}

/**
 * The `budget_counts` rows a check writes, from `computed`, only for the
 * transactions it read (live or deleted): a row is never written for one it
 * has not read. `saved` maps each transaction a save stored its own row for
 * (the counter) to the reads of the transactions started before it: such a
 * row is left alone until the transactions are read after the save, then
 * written whatever `stored` says (its save counted it by the tags known then,
 * `stored` does not know it). Any other row read is written when its
 * computed values differ from `stored` (a missing id: EMPTY_COUNTS on either
 * side; a deleted transaction counts nowhere). `settled` lists the saves this
 * check accounts for, to forget once the rows are written.
 */
function countsToWrite(
  stored: ReadonlyMap<UUID, BudgetCountValues>,
  computed: ComputedCounts,
  saved: ReadonlyMap<UUID, number>,
): { rows: { id: UUID; values: BudgetCountValues }[]; settled: UUID[] } {
  const live = new Set(computed.live.map((t) => t.id))
  const rows: { id: UUID; values: BudgetCountValues }[] = []
  const settled: UUID[] = []
  for (const id of new Set([...stored.keys(), ...computed.counts.keys(), ...saved.keys()])) {
    const since = saved.get(id)
    if (since !== undefined) {
      if (computed.read <= since) continue // read before the save
      settled.push(id)
    }
    // Not read: a transaction saved after this read, or a save that never landed.
    if (!live.has(id) && !computed.deleted.has(id)) continue
    const values = computed.counts.get(id) ?? EMPTY_COUNTS
    if (since !== undefined || !sameCounts(values, stored.get(id) ?? EMPTY_COUNTS)) {
      rows.push({ id, values })
    }
  }
  return { rows, settled }
}

function reasonOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** The days of the month grid holding `day`: the range the Budgets page's calendar shows. */
function monthRange(day: string): { from: string; to: string } {
  const { from, to } = monthGrid(day)
  return { from, to }
}

const NO_NEXT_PERIOD = 'This period has no end, so there is no next period.'

/**
 * The versions after a change by `scope` (design §7) counted from `period`,
 * whose next period is named by `next` (`nextDay`; null for an open-ended
 * period). The caller makes sure a version is in effect on `period.start`
 * (applyChange's RangeError otherwise); a scope that needs a next period is
 * refused for an open-ended one.
 */
function changed<T>(
  versions: readonly VersionInput<T>[],
  change: (old: T) => T,
  scope: ChangeScope,
  period: PeriodRange,
  next: string | null,
  equal: (a: T, b: T) => boolean,
): VersionInput<T>[] {
  if ((scope === 'from_next' || scope === 'this_only') && next === null) {
    throw new Error(NO_NEXT_PERIOD)
  }
  return applyChange(versions, change, scope, period.start, next, equal)
}

/** A change of a budget's settings, worked out before it is applied (the store's `settingsEdit`). */
interface SettingsEdit {
  versions: FollowingVersion<BudgetSettings | null>[] // as the engine applies them, with markers
  shown: PeriodRange // the period the change counts from: today in one with no end
  nextStart: string | null // the day the next period is saved as
  fromToday: boolean // `shown` starts today, a literal day ("from today on")
  restart: string | null // the manual start `shown` began with, which the save marks (PERIOD-13.5)
}

/**
 * The days a change by `scope` saves as a period's start: its own start, the
 * next period's, or both. `start` null: the change counts from a literal day
 * ("from today on", `fromChangeDay`), which names no period's start.
 */
function scopeDays(
  scope: ChangeScope,
  start: string | null,
  next: string | null,
): (string | null)[] {
  if (scope === 'from_this') return [start]
  if (scope === 'from_next') return [next]
  if (scope === 'this_only') return [start, next]
  return []
}

/**
 * `next`, the versions an edit writes, each with its `follows` (final review
 * L2, Task 0b). The day a literal choice writes (`literalDays`: stop today's
 * tomorrow, unarchive today's and "from today on"'s today) is unmarked,
 * whatever version it replaces there. Any other day takes the marker of the
 * version `stored` holds for it (the versions the edit started from, as the
 * engine applies them: a moved one keeps its marker), or else whether the
 * choice saved it as a period's start (`namedDays`), as `arrange` does with
 * a page order's period. So a version written back keeps its marker, and a
 * later choice naming the day a stop or unarchive today cut its period at
 * leaves it on that day.
 *
 * The restart marker (PERIOD-13.5, option C): `restart`, the date of the
 * manual start the choice was counted from (null: none), goes on a version
 * the save creates or changes on a day the choice names; every other version
 * keeps the one `stored` holds for its day, or none. So a version the save
 * leaves as it was (a "this period only" whose end day already holds that
 * value) is never marked, and a marker alone never makes a write.
 */
function marked<T>(
  next: readonly VersionInput<T>[],
  namedDays: readonly (string | null)[],
  stored: readonly FollowingVersion<T>[],
  literalDays: readonly string[] = [],
  restart: string | null = null,
): FollowingVersion<T>[] {
  const before = new Map(stored.map((v) => [v.from, v]))
  const named = new Set(namedDays)
  const literal = new Set(literalDays)
  return next.map((v) => {
    const was = before.get(v.from)
    const out: FollowingVersion<T> = {
      from: v.from,
      value: v.value,
      follows:
        !literal.has(v.from) && (was !== undefined ? was.follows === true : named.has(v.from)),
    }
    const changed = was === undefined || !sameValue(was.value, v.value)
    const mark =
      restart !== null && changed && named.has(v.from) && !literal.has(v.from)
        ? restart
        : was?.from_restart
    if (mark !== undefined) out.from_restart = mark
    return out
  })
}

/**
 * The day of the manual start of `periodId` on `day` that a choice counted
 * from a period starting on `day` was made from (PERIOD-13.5, option C): the
 * whole period's, or, with `budgetId`, that budget's own; null when there is
 * none. On `s`.
 */
function restartOn(
  s: EngineSnapshot,
  periodId: ShortId | null,
  budgetId: ShortId | null,
  day: string,
): string | null {
  if (periodId === null) return null
  return s.periodStarts.some(
    (p) =>
      p.deleted_at_utc === null &&
      p.period_id === periodId &&
      p.date === day &&
      (p.budget_id === null || (budgetId !== null && p.budget_id === budgetId)),
  )
    ? day
    : null
}

/** `versions` with `value` from `day` on when they start later (or there are none). */
function reachingBack<T>(
  versions: readonly VersionInput<T>[],
  day: string,
  value: T,
): VersionInput<T>[] {
  const first = versions[0]
  return first !== undefined && first.from <= day
    ? [...versions]
    : [{ from: day, value }, ...versions]
}

/**
 * `rows` with the budget's versions replaced by `versions`, as they read back
 * once written (`widenRules` works out the next lists on them). They keep the
 * stamps of the budget's rows (one row holds them all).
 */
function withBudgetVersions(
  rows: readonly BudgetVersion[],
  budgetId: ShortId,
  versions: readonly FollowingVersion<BudgetSettings | null>[],
): BudgetVersion[] {
  const held = rows.find((v) => v.budget_id === budgetId)
  const at = new Date()
  return [
    ...rows.filter((v) => v.budget_id !== budgetId),
    ...versions.map(
      (v): BudgetVersion => ({
        id: nameBasedId('budget_versions', budgetId, v.from),
        budget_id: budgetId,
        from: v.from,
        settings: v.value,
        follows: v.follows === true,
        from_restart: v.from_restart ?? null,
        created_at_utc: held?.created_at_utc ?? at,
        updated_at_utc: held?.updated_at_utc ?? at,
        deleted_at_utc: null,
      }),
    ),
  ]
}

/** `rows` with the named period's definitions replaced by `versions`, as `withBudgetVersions`. */
function withPeriodVersions(
  rows: readonly BudgetPeriodVersion[],
  periodId: ShortId,
  versions: readonly FollowingVersion<PeriodDefinition>[],
): BudgetPeriodVersion[] {
  const held = rows.find((v) => v.period_id === periodId)
  const at = new Date()
  return [
    ...rows.filter((v) => v.period_id !== periodId),
    ...versions.map(
      (v): BudgetPeriodVersion => ({
        id: nameBasedId('budget_period_versions', periodId, v.from),
        period_id: periodId,
        from: v.from,
        definition: v.value,
        follows: v.follows === true,
        from_restart: v.from_restart ?? null,
        created_at_utc: held?.created_at_utc ?? at,
        updated_at_utc: held?.updated_at_utc ?? at,
        deleted_at_utc: null,
      }),
    ),
  ]
}

/** A budget's first day in `rows`: its first version's; undefined for a budget with none. */
function startIn(rows: readonly BudgetVersion[], budgetId: ShortId): string | undefined {
  return rows.reduce<string | undefined>(
    (a, v) => (v.budget_id === budgetId && (a === undefined || v.from < a) ? v.from : a),
    undefined,
  )
}

/**
 * `list`, a budget's places, as the repository stores them: from its first
 * day `start` on, a place from before that day folded into the first entry
 * (history.ts rule 2), which takes no named period then.
 */
function foldedPlaces(
  list: readonly Anchored<Place>[],
  start: string | undefined,
): Anchored<Place>[] {
  if (start === undefined) return [...list]
  const earlier = list.filter((v) => v.from <= start)
  const held = earlier[earlier.length - 1]
  const later = list.filter((v) => v.from > start)
  if (held === undefined) return later
  return [{ ...held, from: start, period_id: held.from === start ? held.period_id : null }, ...later]
}

/**
 * The page orders the engine reads after the repository writes `versions`
 * over the budgets and versions of `s` (`replaceArrangements`, then
 * `listArrangements`): split into each budget's places and each group's
 * states (`groupIds`, every group the versions name), each budget's places
 * from its first day on (`foldedPlaces`), and put together again: a written
 * order numbers each place by its position, as the repository does, so no
 * two budgets of a group tie.
 */
function arrangementsAsRead(
  s: EngineSnapshot,
  versions: readonly ArrangementVersionInput[],
  groupIds: readonly ShortId[],
): ArrangementVersion[] {
  const named = new Set(groupIds)
  for (const v of versions) for (const g of v.value.groups) named.add(g.group_id)
  const { places, groups } = disassembleArrangements(
    versions,
    s.budgets.map((b) => b.id),
    [...named],
  )
  for (const [id, list] of places) places.set(id, foldedPlaces(list, startIn(s.budgetVersions, id)))
  return arrangementsAssembled(s, places, groups)
}

/** The page orders put together from `places` and `groups`, as `listArrangements` does. */
function arrangementsAssembled(
  s: EngineSnapshot,
  places: ReadonlyMap<ShortId, readonly Anchored<Place>[]>,
  groups: ReadonlyMap<ShortId, readonly Anchored<GroupState>[]>,
): ArrangementVersion[] {
  const held = s.arrangements[0]
  const at = new Date()
  return assembleArrangements(places, groups).map(
    (v): ArrangementVersion => ({
      id: nameBasedId('budget_arrangements', v.from),
      from: v.from,
      arrangement: v.value,
      period_id: v.period_id,
      from_restart: v.from_restart ?? null,
      created_at_utc: held?.created_at_utc ?? at,
      updated_at_utc: held?.updated_at_utc ?? at,
      deleted_at_utc: null,
    }),
  )
}


/** The id `pastChangeOf` gives a budget not made yet. */
const NEW_BUDGET = '(new budget)' as ShortId
/** The id `keepHistoryImpact` gives the copy a kept move would make. */
const KEPT_COPY = '(kept copy)' as ShortId

/**
 * A save of the budgets that can change closed periods (BUDGET-05.9), as
 * `pastChangeOf` works it out before the save writes it; each as the store's
 * write of the same name takes it:
 * - `start`: a budget's start moved earlier (`setStart`);
 * - `new`: a budget made from `start` with `settings` (`createBudget`), and,
 *   with a group, placed in it by `scope` counted from `from`, a range of
 *   the named period `period_id` (`arrange` with `placeInGroup`, as the
 *   budget form's `makeAndPlace` does);
 * - `new_period`: a named period made from `from` (`createPeriod`): the
 *   Calendar month the budget form makes on save;
 * - `settings`: fields of a budget's settings by `scope` (`saveSettings`);
 * - `arrange`: the page order and the groups' switches (`arrange`);
 * - `period`: a named period's definition (`changePeriod`);
 * - `archive`, `unarchive`: as `archive` and `unarchive`;
 * - `restart`: "Start a new period on a date" (`startPeriod`).
 */
export type BudgetEdit =
  | { kind: 'start'; id: ShortId; from: string; scope: 'from_this' | 'all_history' }
  | {
      kind: 'new'
      settings: BudgetSettings
      start: string
      group_id: ShortId | null
      scope: ChangeScope
      from: PeriodRange
      period_id: ShortId | null
    }
  | { kind: 'new_period'; id: ShortId; definition: PeriodDefinition; from: string }
  | {
      kind: 'settings'
      id: ShortId
      patch: Partial<BudgetSettings>
      scope: ChangeScope
      period: PeriodRange
    }
  | {
      kind: 'arrange'
      change: (a: Arrangement) => Arrangement
      scope: ChangeScope
      period: PeriodRange
      period_id: ShortId | null
    }
  | {
      kind: 'period'
      id: ShortId
      change: (d: PeriodDefinition) => PeriodDefinition
      scope: ChangeScope
      shown: PeriodRange
    }
  | { kind: 'archive'; id: ShortId; choice: ArchiveChoice; shown: PeriodRange | null }
  | { kind: 'unarchive'; id: ShortId; choice: UnarchiveChoice; shown: PeriodRange | null }
  | {
      kind: 'restart'
      period_id: ShortId
      budget_id: ShortId | null
      date: string
      runs: StartRuns
    }

/** A change of one setting that takes effect after a given day (`upcomingChanges`). */
export interface UpcomingChange {
  from: string // 'YYYY-MM-DD'
  field: keyof BudgetSettings
  value: BudgetSettings[keyof BudgetSettings]
  was: BudgetSettings[keyof BudgetSettings]
}

/**
 * Budgets, worked out for one date: the write-through cache of the budget
 * data (design §13) and what the Budgets pages show.
 *
 * Write-through, like all financial data: every action writes through the
 * budget repositories (src/budgets/init.ts, SQLite) in one write, then
 * re-reads the lists it touched and recomputes; a failed write rethrows and
 * leaves the state as it was. A re-read that fails after the write landed is
 * logged and kept in `error`, not thrown: a caller told otherwise would write
 * again.
 *
 * The engine (src/budgets/engine.ts) recomputes every budget when an input
 * changes: this store's writes, a transaction write (the transactions store's
 * `revision`, which re-reads the transactions), the tags and accounts stores'
 * lists, rates arriving, `shownDate`, the date, and the calendar opening or
 * closing (`showsMonth`: while it shows, the engine also works out every
 * period of the month grid holding `shownDate`). The engine is memoized on
 * the identity of each input, so only the lists a change touched are read
 * again. After each computation, the rates it lacks are asked of the
 * RateService in the background, outside any database transaction: a gauge
 * never waits for the network, and shows a bound naming the currency until
 * the rate arrives (each day and pair asked once per `load()`).
 *
 * It also keeps `budget_counts` (data design §5) equal to what the engine
 * places, though nothing in the app shows it. Once loaded, every transaction
 * write stores its own row in its database transaction (the counter set on
 * the transactions repository), and every computation whose counts changed
 * checks the rest in the background: of the transactions it read (live or
 * deleted), the rows that differ from the stored ones are written, so a
 * change of a rule, the page order, an override or the tags rewrites what it
 * changes, and `load()` (after a sync, from `loadIfAny`) rewrites what the
 * merge left stale. A row a save stored is checked only once the
 * transactions are read after that save (`countsToWrite`), and a row is
 * never written for a transaction the store has not read.
 */
export const useBudgetsStore = defineStore('budgets', () => {
  const loaded = ref(false)
  /** The last failure to read or work out the budgets; cleared by the next successful `load()`. */
  const error = ref<string | null>(null)
  const { today } = useToday()
  /** The date every budget shows its period of (§10.1): today on every page entry; never saved. */
  const shownDate = ref(today.value)
  /** The Budgets page's calendar is open: every budget's periods over the month grid holding `shownDate` are worked out too (`monthPeriods`). */
  const showsMonth = ref(false)
  const result = shallowRef<EngineResult | null>(null)
  /** Closed periods each view's `history` lists, newest first: 12 on entering a page, raised by "Show 12 more". */
  const historyLength = ref(HISTORY_LENGTH)

  const lists = shallowRef<Lists>(EMPTY_LISTS)
  /** Per list, bumped by every read: an overtaken read drops its rows. */
  const runs = Object.fromEntries(LIST_NAMES.map((n) => [n, 0])) as Record<ListName, number>
  /** Per list, the ticket (`runs`) of the read `lists` holds. */
  const held = Object.fromEntries(LIST_NAMES.map((n) => [n, 0])) as Record<ListName, number>

  const tags = useTagsStore()
  const accounts = useAccountsStore()
  const transactionsStore = useTransactionsStore()
  const engine = createBudgetEngine()
  /** Rates asked for since the last load (`day|from|to`), so a computation asks each once. */
  const askedRates = new Set<string>()

  /** `budget_counts` as last read (`load`) or written (a check), by transaction id; no row: no entry. */
  let storedCounts: Map<UUID, BudgetCountValues> = new Map()
  /**
   * The transactions whose save stored its own row (the counter), each with
   * the reads of the transactions started before that save (`runs`): the
   * row may differ from `storedCounts`, and a check leaves it alone until
   * the transactions are read after the save (`countsToWrite`). A save that
   * made a tag counts by the tags as they were before it, and the tags are
   * read again before the transactions are.
   */
  const savedCounts = new Map<UUID, number>()
  /** The computed counts the last check was asked for: a computation that kept them checks nothing. */
  let checkedCounts: ReadonlyMap<UUID, BudgetCountValues> | null = null
  /** The newest counts to check, not yet taken by the check running. */
  let countsToCheck: ComputedCounts | null = null
  /** The check running, if any. */
  let countsCheck: Promise<void> | null = null

  // --- Reading and computing ---

  /**
   * Reads `names` again into new arrays (and a new RateHistory), never
   * changing a list in place: the engine is memoized on each input's
   * identity, so a list changed in place would give a stale result. The
   * lists not read keep their identity, so the engine's stages over them hit.
   * Returns the lists whose read a later one overtook (their rows dropped).
   */
  async function reread(asked: readonly ListName[]): Promise<ListName[]> {
    // The stored places are read whenever the page orders are: they are one read.
    const names: readonly ListName[] =
      asked.includes('arrangements') && !asked.includes('places')
        ? [...asked, 'places']
        : asked
    const tickets = names.map((n) => ++runs[n])
    const readsTransactions = names.includes('transactions')
    if (readsTransactions) transactionReads++
    let values: unknown[]
    try {
      values = await Promise.all(names.map((n) => READERS[n]()))
    } finally {
      if (readsTransactions) transactionReads--
    }
    const next: Record<ListName, unknown> = { ...lists.value }
    const overtaken: ListName[] = []
    names.forEach((n, i) => {
      if (tickets[i] !== runs[n]) {
        overtaken.push(n)
        return
      }
      next[n] = values[i]
      held[n] = tickets[i]!
    })
    if (overtaken.length < names.length) lists.value = next as unknown as Lists
    return overtaken
  }

  /** Reads of all the transactions in flight: a read of the saved ones alone waits for none, it reads all again instead. */
  let transactionReads = 0
  /** The reads of saved transactions, one after another: each applies to the list the one before left. */
  let savedReads: Promise<unknown> = Promise.resolve()

  /**
   * Reads the transactions `ids` again from the database and puts them in the
   * lists, in new arrays (the engine's memoization is on identity; the list
   * keeps its order, `newerFirst`): what a full read of the two lists would
   * hold, at the cost of the rows asked for (MTKR-188). Falls back to the full
   * read while one is in flight, whose rows this would otherwise overtake.
   */
  function rereadSaved(ids: readonly UUID[]): Promise<void> {
    const turn = savedReads.then(async () => {
      if (transactionReads > 0) return void (await reread(TRANSACTION_LISTS))
      const tickets = [++runs.transactions, ++runs.deletedTransactionIds] as const
      const repos = getBudgetRepositories()
      const found = await Promise.all(ids.map((id) => getTransactionsRepository().findById(id)))
      const gone = ids.filter((_, i) => found[i] === null)
      const withRows = new Set(await repos.counts.withRows(gone))
      // A full read that started meanwhile read these rows after the write too.
      if (tickets[0] !== runs.transactions || tickets[1] !== runs.deletedTransactionIds) return
      const asked = new Set(ids)
      const transactions = lists.value.transactions.filter((t) => !asked.has(t.id))
      for (const t of found) {
        if (t === null) continue
        let low = 0
        let high = transactions.length
        while (low < high) {
          const mid = (low + high) >> 1
          if (newerFirst(transactions[mid]!, t) <= 0) low = mid + 1
          else high = mid
        }
        transactions.splice(low, 0, t)
      }
      const deleted = new Set(lists.value.deletedTransactionIds)
      for (const id of ids) deleted.delete(id)
      for (const id of gone) if (withRows.has(id)) deleted.add(id)
      lists.value = { ...lists.value, transactions, deletedTransactionIds: deleted }
      held.transactions = tickets[0]
      held.deletedTransactionIds = tickets[1]
    })
    savedReads = turn.catch(() => undefined)
    return turn
  }

  /** Re-reads `names`, then recomputes (once loaded). */
  async function refresh(names: readonly ListName[]): Promise<void> {
    await reread(names)
    if (loaded.value) recompute()
  }

  /** A failure no caller hears of: logged and kept in `error`. */
  function failedInBackground(what: string, e: unknown): void {
    console.warn(`${what}.`, e)
    error.value = `${what} (${reasonOf(e)}).`
  }

  /** The engine's input as the lists and stores hold it now. */
  function snapshotNow(): EngineSnapshot {
    const l = lists.value
    return {
      today: today.value,
      shownDate: shownDate.value,
      historyLength: historyLength.value,
      transactions: l.transactions,
      // Raw arrays: the engine is memoized on their identity, and reads
      // every element (a reactive proxy would track each read).
      tags: toRaw(tags.tags), // deleted ones included; income categories come from them
      accounts: toRaw(accounts.accounts),
      budgets: l.budgets,
      budgetVersions: l.budgetVersions,
      periods: l.periods,
      periodVersions: l.periodVersions,
      periodStarts: l.periodStarts,
      arrangements: l.arrangements,
      overrides: l.overrides,
      moves: l.moves,
      rates: l.rates,
      // A journey with no start makes no period: the engine reads only start and end.
      journeyDates: toRaw(tags.journeyDatesById),
      rangeShown: showsMonth.value ? monthRange(shownDate.value) : null,
    }
  }

  function recompute(): void {
    const l = lists.value
    let computed: EngineResult
    try {
      computed = engine.compute(snapshotNow())
    } catch (e) {
      failedInBackground('Could not work out the budgets', e)
      return
    }
    result.value = computed
    askForRates(computed.rates_needed)
    if (computed.counts !== checkedCounts) {
      checkCounts({
        counts: computed.counts,
        live: l.transactions,
        deleted: l.deletedTransactionIds,
        read: held.transactions,
      })
    }
  }

  /**
   * Writes the rows of `budget_counts` that `countsToWrite` gives for
   * `computed` in the background, one check at a time: one asked meanwhile
   * runs after it, with the newest counts. Never throws: a failed write is
   * kept in `error`, and the next check tries it again.
   */
  function checkCounts(computed: ComputedCounts): void {
    checkedCounts = computed.counts
    countsToCheck = computed
    countsCheck ??= runCountsChecks()
  }

  async function runCountsChecks(): Promise<void> {
    try {
      // After the caller's turn, so `countsCheck` is set first, and the
      // computations made in that turn are checked once, with the newest.
      await Promise.resolve()
      while (countsToCheck !== null) {
        const counts = countsToCheck
        countsToCheck = null
        await writeCounts(counts)
      }
    } finally {
      countsCheck = null
    }
  }

  /**
   * Writes a check's rows `COUNTS_BATCH` at a time, each batch its own
   * database transaction, keeping the stored copy batch by batch: a later
   * batch that fails keeps what the earlier ones wrote. A save landing
   * between batches is put right by the next check (`savedCounts`); a stale
   * stored copy only asks for rows the repository finds already right.
   */
  async function writeCounts(computed: ComputedCounts): Promise<void> {
    try {
      const { rows, settled } = countsToWrite(storedCounts, computed, savedCounts)
      const since = settled.map((id) => [id, savedCounts.get(id)] as const)
      for (let at = 0; at < rows.length; at += COUNTS_BATCH) {
        const batch = rows.slice(at, at + COUNTS_BATCH)
        await getBudgetRepositories().counts.write(batch)
        for (const { id, values } of batch) storedCounts.set(id, values)
      }
      // A save of the same transaction made meanwhile stays for a later check.
      for (const [id, ticket] of since) if (savedCounts.get(id) === ticket) savedCounts.delete(id)
    } catch (e) {
      failedInBackground('Could not write which budgets counted the transactions', e)
    }
  }

  /** The counts check in flight, if any; resolves when it is done, and never rejects. */
  function whenCountsWritten(): Promise<void> {
    return countsCheck ?? Promise.resolve()
  }

  /**
   * Asks the RateService for the rates the budgets lack, in the background:
   * one `ensureMany` per pair with the days it lacks (`ensureMany` asks every
   * day for every pair it is given). When rows were written, the rates are
   * read again, which recomputes. A rate still missing afterwards (the
   * service records a gap) is not asked again until the next load.
   */
  function askForRates(needed: readonly RateNeed[]): void {
    const byPair = new Map<string, { pair: [string, string]; days: string[] }>()
    for (const { day, from, to } of needed) {
      const key = `${day}|${from}|${to}`
      if (askedRates.has(key)) continue
      askedRates.add(key)
      const pairKey = `${from}|${to}`
      let entry = byPair.get(pairKey)
      if (entry === undefined) {
        entry = { pair: [from, to], days: [] }
        byPair.set(pairKey, entry)
      }
      entry.days.push(day)
    }
    if (byPair.size > 0) void fetchRates([...byPair.values()])
  }

  async function fetchRates(asks: readonly { pair: [string, string]; days: string[] }[]) {
    try {
      const service = getRateService()
      const results = await Promise.allSettled(
        asks.map((a) => service.ensureMany(a.days, [a.pair])),
      )
      let written = 0
      for (const r of results) {
        if (r.status === 'fulfilled') written += r.value
        else console.warn('Could not fetch the exchange rates the budgets need.', r.reason)
      }
      if (written > 0) await refresh(['rates'])
    } catch (e) {
      failedInBackground('Could not read the exchange rates the budgets need', e)
    }
  }

  /** The load running, if any: a load asked meanwhile joins it. */
  let loading: Promise<void> | null = null
  /** The load that runs once `loading` is done, for every caller after a write meanwhile (`freshLoad`). */
  let followUp: Promise<void> | null = null

  /**
   * Reads every list and the tags (a sync or a tag merge may have changed
   * them: the rules, income categories and journey dates come from them),
   * the accounts too when their store has not read them yet, and the stored
   * `budget_counts`, then computes and checks the counts: so the rows a sync
   * merge left stale, or transactions written while the budgets were not
   * read, are written. From then on each transaction write stores its own
   * counts (`setBudgetCounter`). Asks again for the rates still missing.
   * Rejects, and says so in `error`, when a read fails.
   *
   * One load at a time (final review I2, step 2 plan call 52): a load asked
   * while one runs joins it (a page entered), and the store is marked loaded
   * only once every list holds a read that no later one overtook (a write's
   * re-read during the first load): such a list is read again first, so the
   * pages never show a loaded store over lists still empty. A caller after a
   * write the load in flight may not have read uses `freshLoad`.
   */
  function load(): Promise<void> {
    loading ??= readAll().finally(() => {
      loading = null
    })
    return loading
  }

  async function readAll(): Promise<void> {
    // A transaction saved while this load reads is not heard of (`revision`
    // is ignored until loaded): read the transactions again after it.
    const revision = transactionsStore.revision
    let stored: BudgetCounts[]
    try {
      let overtaken: ListName[]
      ;[, , overtaken, stored] = await Promise.all([
        tags.load(),
        accounts.loaded ? undefined : accounts.load(),
        reread(LIST_NAMES),
        // After the check in flight, whose writes the map would miss otherwise.
        whenCountsWritten().then(() => getBudgetRepositories().counts.list()),
      ])
      while (overtaken.length > 0) overtaken = await reread(overtaken)
    } catch (e) {
      error.value = `Could not read the budgets (${reasonOf(e)}).`
      throw e
    }
    storedCounts = new Map(stored.map((row) => [row.id, row]))
    checkedCounts = null
    getTransactionsRepository().setBudgetCounter((t) => {
      const values = engine.countsFor(snapshotNow(), t)
      savedCounts.set(t.id, runs.transactions)
      return values
    })
    error.value = null
    askedRates.clear()
    loaded.value = true
    recompute()
    if (transactionsStore.revision !== revision) await readTransactionsAgain(null)
  }

  /**
   * A load that starts after this call, for a caller after a write the load
   * in flight may not have read (a tag merge, keep history, a sync merge, or
   * a write of its own; call 52): with one in flight it waits for it, then
   * runs one more, which every such caller meanwhile shares.
   */
  function freshLoad(): Promise<void> {
    if (loading === null) return load()
    followUp ??= loading
      .catch(() => undefined)
      .then(() => {
        followUp = null
        return load()
      })
    return followUp
  }

  /**
   * After a write the store does not hear of (a tag merge): `freshLoad` when
   * the store has read the budgets or is reading them; else nothing, since
   * its first load reads what was written.
   */
  function loadAfterWrite(): Promise<void> {
    return loaded.value || loading !== null ? freshLoad() : Promise.resolve()
  }

  /**
   * `freshLoad()` when the store is loaded or loading or any budget exists;
   * else nothing (no budget counts anything). After a sync and after demo
   * data, so the transactions' counts are kept while no Budgets page is open.
   */
  async function loadIfAny(): Promise<void> {
    if (
      !loaded.value &&
      loading === null &&
      (await getBudgetRepositories().budgets.list()).length === 0
    ) {
      return
    }
    await freshLoad()
  }

  /**
   * The startup's load (`main.ts`, once the first page has shown its
   * content): nothing once loaded, the load in flight when there is one (a
   * Budgets page opened on), else `load()` when any budget exists. From then
   * on each transaction write stores which budgets counted it, though no
   * Budgets page is open.
   */
  async function ensureLoaded(): Promise<void> {
    if (loading !== null) return loading
    if (loaded.value) return
    if ((await getBudgetRepositories().budgets.list()).length === 0) return
    await load()
  }

  /** After a transaction write: the transactions `saved` names (all when `null`), the moves (a delete or Undo takes a spread's with it, PILE-08.9) and the tags (a journey's dates, when not typed, come from its transactions). */
  async function readTransactionsAgain(saved: readonly UUID[] | null): Promise<void> {
    const readTransactions =
      saved === null
        ? refresh([...TRANSACTION_LISTS, 'moves'])
        : Promise.all([rereadSaved(saved), reread(['moves'])]).then(() => {
            if (loaded.value) recompute()
          })
    await Promise.all([readTransactions, tags.load()]).catch((e) =>
      failedInBackground('Could not read the transactions again for the budgets', e),
    )
  }

  watch(
    () => transactionsStore.revision,
    () => {
      const saved = transactionsStore.takeChanged()
      if (loaded.value) void readTransactionsAgain(saved)
    },
  )
  watch(
    [
      () => tags.tags,
      () => tags.journeyDatesById,
      () => accounts.accounts,
      shownDate,
      showsMonth,
      historyLength,
    ],
    () => {
      if (loaded.value) recompute()
    },
  )
  // A page showing today keeps showing today after midnight.
  watch(today, (now, before) => {
    if (shownDate.value === before) shownDate.value = now
    else if (loaded.value) recompute()
  })

  // --- Reading the state ---

  const budgets = computed(() => lists.value.budgets)
  const budgetVersions = computed(() => lists.value.budgetVersions)
  const periods = computed(() => lists.value.periods)
  const periodVersions = computed(() => lists.value.periodVersions)
  const periodStarts = computed(() => lists.value.periodStarts)
  const groups = computed(() => lists.value.groups)
  const arrangements = computed(() => lists.value.arrangements)
  const moves = computed(() => lists.value.moves)
  const overrides = computed(() => lists.value.overrides)
  /** The live transactions as last read (the engine's input): Spread and "Count a transaction in…" pick from them. */
  const transactions = computed(() => lists.value.transactions)

  /**
   * The page order and the groups' switches in effect on `shownDate` (§5), as
   * the engine applies them (one saved for an expected payday from the
   * salary's day, final review L2).
   */
  const arrangement = computed<Arrangement>(
    () =>
      versionAt(result.value?.arrangements ?? arrangementInputs(), shownDate.value)?.value ??
      EMPTY_ARRANGEMENT,
  )

  /** Every budget worked out for `shownDate`, archived and hidden ones included. */
  function view(id: ShortId): BudgetView | undefined {
    return result.value?.budgets.get(id)
  }

  /** The budget's periods overlapping the month grid holding `shownDate`, oldest first; none while `showsMonth` is off. */
  function monthPeriods(id: ShortId): BudgetPeriodView[] {
    return result.value?.in_range.get(id) ?? []
  }

  /**
   * What `settings` would count over `range`, before groups and overrides:
   * the budget form's live count (§10.4). `owner` is the budget being edited
   * (null for a new one). `groupId` is the group the form puts it in (see
   * `previewOf`: left out, the owner's group). Through this store's engine,
   * which keeps what it worked out: a call per keystroke reads no list again.
   */
  function preview(
    settings: BudgetSettings,
    range: PeriodRange,
    owner: ShortId | null,
    groupId?: ShortId | null,
  ): RulePreview {
    return engine.preview(snapshotNow(), settings, range, owner, groupId)
  }

  /**
   * The limit suggested for `settings` (design §7, `suggestionOf`): the
   * median of what the rule as drafted counted in the named period's last six
   * complete, full-length periods. Through this store's engine, so a call per
   * keystroke reads no list again. `owner` is the budget being edited (null
   * for a new one); `definition` stands for a named period the save makes.
   */
  function suggestion(
    settings: BudgetSettings,
    owner: ShortId | null,
    definition?: PeriodDefinition,
  ): LimitSuggestion | null {
    return engine.suggest(snapshotNow(), settings, owner, definition)
  }

  /** Just the value of `suggestion`. */
  function suggest(
    settings: BudgetSettings,
    owner: ShortId | null,
    definition?: PeriodDefinition,
  ): number | null {
    return suggestion(settings, owner, definition)?.value ?? null
  }

  /** The budget's settings in effect on `day` (today by default), as the engine applies them; null when it does not count then. */
  function settingsAt(id: ShortId, day: string = today.value): BudgetSettings | null {
    return versionAt(settingsInEffect(id), day)?.value ?? null
  }

  /** The budget's settings versions, oldest first (its start is the first one's `from`). */
  function versionsOf(id: ShortId): BudgetVersion[] {
    return lists.value.budgetVersions.filter((v) => v.budget_id === id)
  }

  /** The budget's periods overlapping [from, to], as the engine works them out (cut at its own edges). */
  function periodsOf(budgetId: ShortId, from: string, to: string): PeriodRange[] {
    return enginePeriodsOf(snapshotNow(), budgetId, from, to)
  }

  /**
   * Which of the budgets `ids`, each holding a spread of the purchase `before`, no longer fit it
   * as `after` (PILE-08.11), and why. `redo`: the budget still counts it as something it can
   * spread (a positive amount, a later period to borrow from), but another amount, currency or
   * period, so "Redo the spread" on its row mends the spread. `remove`: the row could not be
   * spread after the edit (the budget no longer counts it, counts it as a refund or for nothing,
   * or has no later period), so there is no "Redo the spread" and only its moves are left. A
   * budget that did not count `before` is skipped (the edit did not make the spread stale).
   * Empty while the budgets are not read.
   */
  function staleSpreads(
    ids: readonly ShortId[],
    before: Transaction,
    after: Transaction,
  ): { id: ShortId; why: 'redo' | 'remove' }[] {
    if (!loaded.value || ids.length === 0) return []
    const s = snapshotNow()
    const was = engine.countedFor(s, before)
    const is = engine.countedFor(s, after)
    const key = (sums: ReadonlyMap<string, number>) =>
      [...sums].sort(([a], [b]) => (a < b ? -1 : 1)).map(([c, v]) => `${c}:${v}`).join(',')
    const out: { id: ShortId; why: 'redo' | 'remove' }[] = []
    for (const id of ids) {
      const countedBefore = was.get(id)
      if (countedBefore === undefined) continue
      const countedAfter = is.get(id)
      if (countedAfter === undefined || ![...countedAfter.values()].some((v) => v > 0)) {
        out.push({ id, why: 'remove' })
        continue
      }
      if (key(countedAfter) !== key(countedBefore)) {
        out.push({ id, why: 'redo' })
        continue
      }
      const dayOf = (t: Transaction): string | null => {
        const settings = versionAt(settingsInEffect(id), countingDate(t, 'accounted'))?.value
        return settings ? countingDate(t, settings.options.date) : null
      }
      const dayBefore = dayOf(before)
      const dayAfter = dayOf(after)
      if (dayBefore === null || dayAfter === null) {
        if (dayBefore !== dayAfter) out.push({ id, why: 'remove' })
        continue
      }
      if (dayBefore === dayAfter) continue
      // One period over both days (a single lookup): the same period, as the moves were made for.
      const [from, to] = dayBefore < dayAfter ? [dayBefore, dayAfter] : [dayAfter, dayBefore]
      if (enginePeriodsOf(s, id, from, to).length === 1) continue
      const later = hasLaterPeriod((f, t) => enginePeriodsOf(s, id, f, t), dayAfter)
      out.push({ id, why: later ? 'redo' : 'remove' })
    }
    return out
  }

  /**
   * The named period's own range holding `day`: never cut at a budget's
   * start or moved by one budget's manual start. What a change to the
   * period's definition counts from (`changePeriod`).
   */
  function namedPeriodAt(periodId: ShortId, day: string): PeriodRange | null {
    return engineNamedPeriodAt(snapshotNow(), periodId, day)
  }

  /**
   * The period holding `day` (today by default) were the budget never
   * archived: the `shown` its unarchive choices count from (§10.5). Null
   * when it has none then.
   */
  function periodIfUnarchived(id: ShortId, day: string = today.value): PeriodRange | null {
    const now = snapshotNow()
    const restored: EngineSnapshot = {
      ...now,
      budgetVersions: now.budgetVersions.filter((v) => v.budget_id !== id || v.settings !== null),
    }
    return enginePeriodsOf(restored, id, day, day)[0] ?? null
  }

  /**
   * The budget's versions as the engine applies them (each change on its
   * period's start, plan call 47; those applying nowhere left out), with
   * their `follows`. Every version edit works on these and writes them back
   * (`marked`), so it acts on the periods shown, and the stored days become
   * the days they apply from; except that a marked version stays on its
   * saved day while the start it follows is awaited (the engine snaps it
   * when it computes), so an edit while a salary is late never moves it.
   * On `s`, the lists as held now unless a plan gives others (`widenRules`).
   */
  function settingsInputs(
    id: ShortId,
    s: EngineSnapshot = snapshotNow(),
  ): FollowingVersion<BudgetSettings | null>[] {
    return effectiveVersions(s, id)
  }

  /**
   * The budget's versions exactly as the engine computes with them
   * (`versionsInEffect`): what is in effect on a day, for every reader that
   * is not an edit (`settingsAt`, `budgetsUsing`, counting in, spreading).
   * While a salary is late they can differ from `settingsInputs`, which only
   * edits write back.
   */
  function settingsInEffect(id: ShortId): VersionInput<BudgetSettings | null>[] {
    return versionsInEffect(snapshotNow(), id)
  }

  /**
   * The budget's versions on the days they apply, as the engine and
   * `upcomingChanges` place them, each with its own settings (the engine's
   * `versionsAsListed`): what its page lists as its changes.
   */
  function versionsAsListed(id: ShortId): VersionInput<BudgetSettings | null>[] {
    return engineVersionsAsListed(snapshotNow(), id)
  }

  /**
   * Where a change counts from in `shown`: its start, but in a period with no
   * end that holds today, today (final review L4). Such a period is a budget
   * with no period: all it has is that one period, so "from this period on"
   * counts from the day the change is made, for what the budget counts, for
   * the groups below it and for the rules naming it. Its limit is the
   * latest's whatever the day (the engine's `oneLimitWithoutPeriod`). Today
   * is a literal day, not a period's start: a version saved on it is
   * unmarked (`scopeDays`).
   */
  function fromChangeDay(shown: PeriodRange, scope: ChangeScope): PeriodRange {
    const day = today.value
    return scope !== 'all_history' && shown.end === null && shown.start < day
      ? { ...shown, start: day }
      : shown
  }

  /**
   * The day "the next period" after `period` is saved as (final review L2):
   * the day after its end; while that start awaits a salary, the next
   * period's expected payday, which the engine follows to the salary's day,
   * early or late (`nextPeriodDayOf`). `periodId` is the named period
   * `period` is a range of (null: none), `budgetId` the budget whose own
   * manual starts count (null: the named period's own). Null for a period
   * with no end. On `s`, as `settingsInputs`.
   */
  function nextDay(
    period: PeriodRange,
    periodId: ShortId | null,
    budgetId: ShortId | null,
    s: EngineSnapshot = snapshotNow(),
  ): string | null {
    if (period.end === null) return null
    if (periodId === null) return addDays(period.end, 1)
    return nextPeriodDayOf(s, periodId, budgetId, period.end)
  }

  /**
   * Why a choice counted from the next period is refused when that period,
   * saved as the salary's expected day while it is awaited (`nextDay`),
   * starts on or before the budget's own start, `start` (final re-review
   * Minor 3): a budget made after the expected payday has no version there
   * to change. Null when it is not.
   */
  function nextBeforeStart(
    next: string | null,
    start: string | undefined,
    instead: string,
  ): string | null {
    if (next === null || start === undefined || next > start) return null
    const d = (day: string) => formatShortDate(day, today.value)
    return `The next period starts with the salary expected on ${d(next)}, on or before this budget's start on ${d(start)}. ${instead}`
  }

  /** The named period the budget counts on in `period` (its settings on its first day); on `s`. */
  function periodIdIn(
    id: ShortId,
    period: PeriodRange,
    s: EngineSnapshot = snapshotNow(),
  ): ShortId | null {
    return lastSettingsAt(settingsInputs(id, s), period.start)?.period_id ?? null
  }

  /** Whether `period` holds today: archiving and unarchiving count from it (§7: never for the past). */
  function holdsToday(period: PeriodRange): boolean {
    const day = today.value
    return period.start <= day && (period.end === null || day <= period.end)
  }

  /** A day before `day`: the earliest budget start in `rows` when it is earlier, else the day before. */
  function dayBefore(day: string, rows: readonly BudgetVersion[]): string {
    return rows.reduce((a, v) => (v.from < a ? v.from : a), addDays(day, -1))
  }

  function arrangementInputs(): VersionInput<Arrangement>[] {
    return lists.value.arrangements.map((a) => ({ from: a.from, value: a.arrangement }))
  }

  function nameOf(id: ShortId): string {
    return lists.value.budgets.find((b) => b.id === id)?.name ?? id
  }

  // --- Writing ---

  /**
   * Runs `write`, one write to the database, then re-reads `touched` and
   * recomputes. When it fails, the state stays as it was.
   */
  async function writeThrough<T>(
    touched: readonly ListName[],
    write: () => Promise<T>,
  ): Promise<T> {
    const value = await write()
    await refresh(touched).catch((e) =>
      failedInBackground('Saved, but could not read the budgets again', e),
    )
    return value
  }

  /** Refuses rules that reach `budgetId` again through other budgets' rules in `rows` (§4.1). */
  function assertNoCycle(
    budgetId: ShortId,
    versions: readonly VersionInput<BudgetSettings | null>[],
    rows: readonly BudgetVersion[],
  ) {
    const rulesOf = (id: ShortId): RuleNode[] =>
      rows.flatMap((v) => (v.budget_id !== id || v.settings === null ? [] : [v.settings.rule]))
    for (const { value } of versions) {
      if (value === null) continue
      const cycle = ruleCycle(budgetId, value.rule, rulesOf)
      if (cycle !== null) {
        throw new Error(
          `A budget's rule cannot count the budget itself: ${cycle.map(nameOf).join(' → ')}.`,
        )
      }
    }
  }

  /**
   * A new budget from `from` (its start). No rule can reach it yet, so it
   * needs no cycle check: nothing names a budget before it exists.
   */
  function createBudget(
    input: BudgetCreateInput,
    settings: BudgetSettings,
    from: string,
  ): Promise<Budget> {
    return writeThrough(['budgets', 'budgetVersions'], () =>
      getBudgetRepositories().budgets.create(input, from, settings),
    )
  }

  /** Name, colour, icon: not kept per period, so they change everywhere. */
  function updateBudget(id: ShortId, patch: BudgetUpdateInput): Promise<void> {
    return writeThrough(['budgets'], () => getBudgetRepositories().budgets.update(id, patch))
  }

  /**
   * The period the budget's place on its start stays from when the start
   * moves earlier (step 2 plan call 51, as refined): the place never goes
   * back before the start of the budget's period holding today (its named
   * period's own range, by the settings in effect today, else its first; today
   * itself with no named period), the floor a new budget is placed from
   * (step 1 P1); and it never moves later, so a start in a period now
   * closed keeps its place from that start (the period named is then the
   * budget's own from its start). Null for an unknown budget. The floor only
   * says where the place goes: with budgets below whose periods are shorter,
   * it can still reach into one of their closed periods, and whether the
   * save asks is the comparison's (`pastChangeOf`, BUDGET-05.9: the form asks
   * "rewrite history" whenever a closed period of any budget would change;
   * step 2 plan call 57, answered by Pavel's dep-group-start pick A).
   */
  function startPlacePeriod(id: ShortId, s: EngineSnapshot = snapshotNow()): PeriodRange | null {
    const versions = settingsInputs(id, s)
    const first = versions[0]
    if (first === undefined) return null
    const day = today.value
    const periodId = (lastSettingsAt(versions, day) ?? first.value)?.period_id ?? null
    const floor = (periodId === null ? null : engineNamedPeriodAt(s, periodId, day)) ?? {
      start: day,
      end: null,
      cut_short: false,
      full_days: null,
      estimated: false,
    }
    if (floor.start <= first.from) return floor
    return (
      enginePeriodsOf(s, id, first.from, first.from)[0] ?? {
        start: first.from,
        end: null,
        cut_short: false,
        full_days: null,
        estimated: false,
      }
    )
  }

  /**
   * What the budget form asks before the budget's start moves earlier to
   * `from` (call 51): the period its place stays from (`startPlacePeriod`),
   * when that place is in a group and `from` is before that period's start.
   * Placing it in its group for the days before too could keep money out of
   * other budgets' closed periods, so that is asked ("all history", as for a
   * new budget, BudgetEditDialog's `saveNew`). Null when there is nothing to ask.
   * It decides only that the place is asked about; whether an answer needs
   * "rewrite history" typed is `pastChangeOf`'s (BUDGET-05.9).
   */
  function placeKeptOnStartMove(id: ShortId, from: string): PeriodRange | null {
    const start = settingsInputs(id)[0]?.from
    const period = startPlacePeriod(id)
    if (start === undefined || period === null || from >= period.start) return null
    const order = versionAt(arrangementInputs(), start)?.value
    const grouped = order?.groups.some((g) => g.budget_ids.includes(id)) ?? false
    return grouped ? period : null
  }

  /**
   * Moves the budget's start earlier to `from` (§7, plan call 37): the
   * periods before the old start get its first settings, and nothing else
   * changes. A place on the page held from the old start moves back with it,
   * but never before the start of the budget's period holding today, and not
   * at all from a start in a period now closed (`startPlacePeriod`; call 36,
   * narrowed by call 51); with `scope` 'all_history' (asked: "rewrite
   * history") it moves back to `from`, so its group keeps money out of the
   * days before too. The repository moves it, so the page orders are read
   * again too. A later start would delete history, so it is refused.
   */
  async function setStart(
    id: ShortId,
    from: string,
    scope: 'from_this' | 'all_history' = 'from_this',
  ): Promise<void> {
    const move = startMove(snapshotNow(), id, from, scope)
    if (move === null) return
    await writeThrough(['budgetVersions', 'arrangements'], () =>
      getBudgetRepositories().budgets.replaceVersions(id, move.versions, move.floor),
    )
  }

  /**
   * What `setStart` writes, worked out on `s`: the versions with the start
   * moved to `from`, and the day its place moves back to at the earliest
   * (`floor`); null when the start stays. Throws its refusals.
   */
  function startMove(
    s: EngineSnapshot,
    id: ShortId,
    from: string,
    scope: 'from_this' | 'all_history',
  ): { versions: FollowingVersion<BudgetSettings | null>[]; floor: string } | null {
    const versions = settingsInputs(id, s)
    const first = versions[0]
    if (first === undefined) throw new Error(`Budget ${id} not found.`)
    if (from > first.from) {
      throw new Error(
        "A budget's start can only move earlier: a later start would delete its history.",
      )
    }
    if (from === first.from) return null
    const floor = scope === 'all_history' ? from : (startPlacePeriod(id, s)?.start ?? first.from)
    // A start date is the day itself (follows false); the later versions keep their markers.
    return { versions: [{ from, value: first.value }, ...versions.slice(1)], floor }
  }

  /**
   * What a change of the budget's settings by `scope`, counted from `period`,
   * starts from (`changeSettings`, `saveSettings`, `laterChanges`): the
   * versions it edits (`settingsInputs`), the period it counts from
   * (`fromChangeDay`), the next one's start (`nextDay`), and whether it
   * counts from today, a literal day. Or why it is refused: an unknown
   * budget, a period before the budget's start (moving the start earlier is
   * the budget form's own action, plan call 37), and for a scope that needs
   * the next period, none, or one that starts before the budget
   * (`nextBeforeStart`). On `s`, as `settingsInputs`.
   */
  function settingsEdit(
    id: ShortId,
    scope: ChangeScope,
    period: PeriodRange,
    s: EngineSnapshot = snapshotNow(),
  ): SettingsEdit | { refused: string } {
    const shown = fromChangeDay(period, scope)
    const versions = settingsInputs(id, s)
    const first = versions[0]
    if (first === undefined) return { refused: `Budget ${id} not found.` }
    if (scope !== 'all_history' && shown.start < first.from) {
      return { refused: "That period is before the budget's start." }
    }
    const nextStart = nextDay(shown, periodIdIn(id, shown, s), id, s)
    if (scope === 'from_next' || scope === 'this_only') {
      if (nextStart === null) return { refused: NO_NEXT_PERIOD }
      const tooEarly = nextBeforeStart(
        nextStart,
        first.from,
        'Save it from this period on instead.',
      )
      if (tooEarly !== null) return { refused: tooEarly }
    }
    // "From today on" (`fromChangeDay` moved the start): today is a literal day.
    const fromToday = shown.start !== period.start
    const restart = fromToday ? null : restartOn(s, periodIdIn(id, shown, s), id, shown.start)
    return { versions, shown, nextStart, fromToday, restart }
  }

  /**
   * `edited`, the versions `edit` started from as changed by `scope`, as they
   * are written: the days the scope names follow their periods' starts,
   * "from today on"'s today stays (`marked`, coordinator ruling on Task 0b).
   * Refuses a rule that reaches the budget again through the budgets' `rows`.
   */
  function settingsWritten(
    id: ShortId,
    scope: ChangeScope,
    edit: SettingsEdit,
    edited: readonly VersionInput<BudgetSettings | null>[],
    rows: readonly BudgetVersion[] = lists.value.budgetVersions,
  ): FollowingVersion<BudgetSettings | null>[] {
    const { versions, shown, nextStart, fromToday, restart } = edit
    const next = marked(
      edited,
      scopeDays(scope, fromToday ? null : shown.start, nextStart),
      versions,
      fromToday ? [shown.start] : [],
      restart,
    )
    assertNoCycle(id, next, rows)
    return next
  }

  /** Makes `versions` the budget's whole version list. */
  function writeVersions(
    id: ShortId,
    versions: readonly FollowingVersion<BudgetSettings | null>[],
  ): Promise<void> {
    return writeThrough(['budgetVersions'], () =>
      getBudgetRepositories().budgets.replaceVersions(id, versions),
    )
  }

  /**
   * Changes the budget's whole settings by `scope` (§7) with `change`, in
   * every version the scope reaches: what "keep history" widens rules with
   * (§7.2). Counted from `period`: the budget's own period on screen
   * (`view(id).shown.period`, or one from `periodsOf`), whose next period
   * starts the day after its end; a period with no end counts from today
   * (`fromChangeDay`). An archived stretch stays archived. Refusals as in
   * `settingsEdit` and `settingsWritten`. The budget form saves with
   * `saveSettings`.
   */
  async function changeSettings(
    id: ShortId,
    change: (s: BudgetSettings) => BudgetSettings,
    scope: ChangeScope,
    period: PeriodRange,
  ): Promise<void> {
    await writeVersions(id, settingsChange(snapshotNow(), id, change, scope, period))
  }

  /** The versions `changeSettings` writes, worked out on `s`; throws its refusals. */
  function settingsChange(
    s: EngineSnapshot,
    id: ShortId,
    change: (settings: BudgetSettings) => BudgetSettings,
    scope: ChangeScope,
    period: PeriodRange,
  ): FollowingVersion<BudgetSettings | null>[] {
    const edit = settingsEdit(id, scope, period, s)
    if ('refused' in edit) throw new Error(edit.refused)
    const edited = applyChange(
      edit.versions,
      (v) => (v === null ? null : change(v)),
      scope,
      edit.shown.start,
      edit.nextStart,
      sameValue,
    )
    return settingsWritten(id, scope, edit, edited, s.budgetVersions)
  }

  /**
   * Saves the fields of `patch` by `scope` (§7), counted from `period` as in
   * `changeSettings`, and writes only them (data design §2): a later change
   * of the same field still wins from its day (`applyFieldChange`), while a
   * later change of another field takes the new value with it. An archived
   * stretch stays archived. Refusals as in `changeSettings`.
   */
  async function saveSettings(
    id: ShortId,
    patch: Partial<BudgetSettings>,
    scope: ChangeScope,
    period: PeriodRange,
  ): Promise<void> {
    await writeVersions(id, settingsSaved(snapshotNow(), id, patch, scope, period))
  }

  /** The versions `saveSettings` writes, worked out on `s`; throws its refusals. */
  function settingsSaved(
    s: EngineSnapshot,
    id: ShortId,
    patch: Partial<BudgetSettings>,
    scope: ChangeScope,
    period: PeriodRange,
  ): FollowingVersion<BudgetSettings | null>[] {
    const edit = settingsEdit(id, scope, period, s)
    if ('refused' in edit) throw new Error(edit.refused)
    const edited = applyFieldChange(edit.versions, patch, scope, edit.shown.start, edit.nextStart)
    return settingsWritten(id, scope, edit, edited, s.budgetVersions)
  }

  /**
   * The later changes that still set a field of `patch` after
   * `saveSettings(id, patch, scope, period)` (`laterFieldChanges`): what the
   * scope pop-up names for each choice. None where that save is refused.
   */
  function laterChanges(
    id: ShortId,
    patch: Partial<BudgetSettings>,
    scope: ChangeScope,
    period: PeriodRange,
  ): LaterChange<BudgetSettings>[] {
    const edit = settingsEdit(id, scope, period)
    if ('refused' in edit) return []
    return laterFieldChanges(edit.versions, patch, scope, edit.shown.start, edit.nextStart)
  }

  /**
   * Every change of a setting that takes effect after `after`, as the engine
   * applies the versions (`settingsInEffect`): one entry per field changed,
   * by date, each against the version before it (an archived stretch is
   * skipped). Needs no patch, unlike `laterChanges`.
   */
  function upcomingChanges(id: ShortId, after: string): UpcomingChange[] {
    const out: UpcomingChange[] = []
    let before: BudgetSettings | null = null
    for (const v of [...settingsInEffect(id)].sort((a, b) => (a.from < b.from ? -1 : 1))) {
      if (v.value === null) continue // archiving is not a settings change; the stretch is skipped
      if (before !== null && v.from > after) {
        for (const field of Object.keys(v.value) as (keyof BudgetSettings)[]) {
          if (sameValue(v.value[field], before[field])) continue
          out.push({ from: v.from, field, value: v.value[field], was: before[field] })
        }
      }
      before = v.value
    }
    return out
  }

  /**
   * Archives the budget (§10.5): drop the period `shown` (it stops at its
   * start; refused in the budget's first period), stop today, or stop when
   * the next period starts. `shown` must hold today (§7: never for the past;
   * `stop_today` ignores it). A budget no period of which holds today (a
   * finished date range, a journey outside its dates) has no `shown` (null):
   * it is stopped today, stored on tomorrow, so it counts nothing from
   * tomorrow on and what it counted stays. Its history stays. Dropping the
   * period and stopping at the next follow their periods' starts; stopping today stays on tomorrow
   * (`marked`).
   */
  async function archive(
    id: ShortId,
    choice: ArchiveChoice,
    shown: PeriodRange | null,
  ): Promise<ArchiveUndo> {
    const archived = archivedVersions(snapshotNow(), id, choice, shown)
    // The versions and the mark in one write: a failure leaves both as they were.
    const before = archiveStateOf(id)
    await writeThrough(['budgets', 'budgetVersions'], () =>
      getBudgetRepositories().budgets.setArchived(id, true, archived),
    )
    return { budgetId: id, before, after: archiveStateOf(id) }
  }

  /** The versions `archive` writes, worked out on `s`; throws its refusals. */
  function archivedVersions(
    s: EngineSnapshot,
    id: ShortId,
    choice: ArchiveChoice,
    shown: PeriodRange | null,
  ): FollowingVersion<BudgetSettings | null>[] {
    if (choice !== 'stop_today' && (shown === null || !holdsToday(shown))) {
      throw new Error(
        'Archiving never changes the past: only the period that holds today can be dropped or counted to its end.',
      )
    }
    const versions = settingsInputs(id, s)
    const next = shown === null ? null : nextDay(shown, periodIdIn(id, shown, s), id, s)
    if (choice === 'stop_next' && next === null) {
      throw new Error('This period has no end, so there is no next period to stop at.')
    }
    const nextTooEarly =
      choice === 'stop_next'
        ? nextBeforeStart(next, versions[0]?.from, 'Stop it today instead.')
        : null
    if (nextTooEarly !== null) throw new Error(nextTooEarly)
    // Only stopping today, which reads no period, comes without one.
    const periodStart = shown?.start ?? today.value
    try {
      return marked(
        archiveVersions(versions, choice, periodStart, today.value, next),
        choice === 'drop_current' ? [periodStart] : choice === 'stop_next' ? [next] : [],
        versions,
        choice === 'stop_today' ? [stopTodayFrom(today.value)] : [],
        shown === null ? null : restartOn(s, periodIdIn(id, shown, s), id, shown.start),
      )
    } catch (e) {
      if (!(e instanceof RangeError)) throw e
      throw new Error(
        choice === 'drop_current'
          ? "This is the budget's first period: dropping it would leave nothing to unarchive. Stop counting today or at the next period instead."
          : 'The budget starts after that day: there is nothing to stop.',
      )
    }
  }

  /**
   * Puts the budget back (§10.5) with its last settings: from the start of
   * the period `shown` (`periodIfUnarchived(id)`, which must hold today), from
   * today, or from the next period. A budget that would have no period
   * holding today has no `shown` (null) and comes back from today, as it was
   * archived (`archive`). A period's start follows it; today stays (`marked`).
   */
  async function unarchive(
    id: ShortId,
    choice: UnarchiveChoice,
    shown: PeriodRange | null,
  ): Promise<ArchiveUndo> {
    const restored = unarchivedVersions(snapshotNow(), id, choice, shown)
    const before = archiveStateOf(id)
    await writeThrough(['budgets', 'budgetVersions'], () =>
      getBudgetRepositories().budgets.setArchived(id, false, restored),
    )
    return { budgetId: id, before, after: archiveStateOf(id) }
  }

  /** The versions `unarchive` writes, worked out on `s`; throws its refusals. */
  function unarchivedVersions(
    s: EngineSnapshot,
    id: ShortId,
    choice: UnarchiveChoice,
    shown: PeriodRange | null,
  ): FollowingVersion<BudgetSettings | null>[] {
    if (choice !== 'today' && (shown === null || !holdsToday(shown))) {
      throw new Error(
        'Unarchiving never changes the past: it counts from the period that holds today.',
      )
    }
    const next = shown === null ? null : nextDay(shown, periodIdIn(id, shown, s), id, s)
    if (choice === 'next_start' && next === null) {
      throw new Error('This period has no end, so there is no next period to start at.')
    }
    const versions = settingsInputs(id, s)
    // Only unarchiving from today, which reads no period, comes without one.
    const periodStart = shown?.start ?? today.value
    try {
      return marked(
        unarchiveVersions(versions, choice, periodStart, today.value, next, sameValue),
        choice === 'current_start' ? [periodStart] : choice === 'next_start' ? [next] : [],
        versions,
        choice === 'today' ? [today.value] : [],
        shown === null ? null : restartOn(s, periodIdIn(id, shown, s), id, shown.start),
      )
    } catch (e) {
      if (!(e instanceof RangeError)) throw e
      throw new Error('The budget never had settings to bring back.')
    }
  }

  /** The budget as an archive or an unarchive writes it, as the store holds it now. */
  function archiveStateOf(id: ShortId): ArchiveState {
    const budget = lists.value.budgets.find((b) => b.id === id)
    return {
      versions: versionsOf(id).map((v) =>
        v.from_restart === null || v.from_restart === undefined
          ? { from: v.from, value: v.settings, follows: v.follows }
          : { from: v.from, value: v.settings, follows: v.follows, from_restart: v.from_restart },
      ),
      archived_at_utc: budget?.archived_at_utc ?? null,
      hidden_at_utc: budget?.hidden_at_utc ?? null,
    }
  }

  /**
   * Undo of an archive or an unarchive (§9): puts back exactly what it changed, the versions,
   * the archive day and whether the budget was hidden. Refused once the budget has changed
   * since, which Undo would lose.
   */
  async function undoArchive(undo: ArchiveUndo): Promise<void> {
    // A page keeps it in its state: the write clones the versions, and a reactive proxy cannot be.
    const { budgetId, before, after } = toRaw(undo)
    if (!sameValue(archiveStateOf(budgetId), after)) {
      throw new Error('The budget has changed since: Undo would lose that change.')
    }
    const { versions, archived_at_utc, hidden_at_utc } = before
    await writeThrough(['budgets', 'budgetVersions'], () =>
      getBudgetRepositories().budgets.restoreArchived(
        budgetId,
        archived_at_utc,
        hidden_at_utc,
        versions,
      ),
    )
  }

  /** Takes an archived budget out of "Archived budgets"; nothing else changes. */
  function hide(id: ShortId): Promise<void> {
    return writeThrough(['budgets'], () => getBudgetRepositories().budgets.setHidden(id, true))
  }

  function unhide(id: ShortId): Promise<void> {
    return writeThrough(['budgets'], () => getBudgetRepositories().budgets.setHidden(id, false))
  }

  // --- Named periods ---

  function createPeriod(
    name: string,
    definition: PeriodDefinition,
    from: string,
  ): Promise<BudgetPeriod> {
    return writeThrough(['periods', 'periodVersions'], () =>
      getBudgetRepositories().periods.create(name, from, definition),
    )
  }

  function renamePeriod(id: ShortId, name: string): Promise<void> {
    return writeThrough(['periods'], () => getBudgetRepositories().periods.rename(id, name))
  }

  /** The budgets whose settings use the named period today or later. */
  function budgetsUsing(periodId: ShortId): ShortId[] {
    const day = today.value
    return lists.value.budgets
      .map((b) => b.id)
      .filter((id) => {
        const versions = settingsInEffect(id)
        const now = versionAt(versions, day)
        return [now, ...versions.filter((v) => v.from > day)].some(
          (v) => v?.value != null && v.value.period_id === periodId,
        )
      })
  }

  /** Archives or brings back a named period; one is archived only once no budget uses it (§10.5). */
  async function archivePeriod(id: ShortId, archived: boolean): Promise<void> {
    if (archived) {
      const users = budgetsUsing(id)
      if (users.length > 0) throw new Error(`It is used by ${users.map(nameOf).join(', ')}.`)
    }
    await writeThrough(['periods'], () => getBudgetRepositories().periods.setArchived(id, archived))
  }

  /**
   * Changes the named period's definition by `scope` (§7), counted from
   * `shown`: the named period's own range on screen (`namedPeriodAt`, never
   * a budget's cut one). Every budget on it follows.
   * The first definition also governs the days before it (plan call 3): a
   * change that would rewrite the first version (one counted from its day or
   * from a range before it) first gets a copy of it from an earlier day, the
   * earliest budget start (or the day before `shown`), so the days before
   * `shown` keep the definition they had, as they do after any other change.
   * The days the scope names follow their periods' starts; the copy stays on
   * its day (`marked`).
   */
  async function changePeriod(
    id: ShortId,
    change: (d: PeriodDefinition) => PeriodDefinition,
    scope: ChangeScope,
    shown: PeriodRange,
  ): Promise<void> {
    const next = periodChange(snapshotNow(), id, change, scope, shown)
    await writeThrough(['periodVersions'], () =>
      getBudgetRepositories().periods.replaceVersions(id, next),
    )
  }

  /** The definitions `changePeriod` writes, worked out on `s`. */
  function periodChange(
    s: EngineSnapshot,
    id: ShortId,
    change: (d: PeriodDefinition) => PeriodDefinition,
    scope: ChangeScope,
    shown: PeriodRange,
  ): FollowingVersion<PeriodDefinition>[] {
    // As they apply: one saved as a period's start on an expected payday is on the salary's day
    // once it came (L2).
    const versions = definitionsAsApplied(s, id)
    const first = versions[0]
    if (first === undefined) throw new Error(`Period ${id} not found.`)
    const kept =
      scope === 'all_history' || first.from < shown.start
        ? versions
        : [{ from: dayBefore(shown.start, s.budgetVersions), value: first.value }, ...versions]
    const nextStart = nextDay(shown, id, null, s)
    return marked(
      changed(kept, change, scope, shown, nextStart, sameValue),
      scopeDays(scope, shown.start, nextStart),
      versions,
      [],
      restartOn(s, id, null, shown.start),
    )
  }

  /**
   * The earliest day "Start a new period on a date" takes without "rewrite
   * history" (§6.4, final review P2): the start of the period holding today,
   * the named period's own for a start of the whole period (budgetId null),
   * the budget's own for one budget; today when none holds it. A start
   * before it would re-cut periods that have closed, and their verdicts.
   */
  function periodStartFloor(periodId: ShortId, budgetId: ShortId | null): string {
    const day = today.value
    const holding =
      budgetId === null ? namedPeriodAt(periodId, day) : (periodsOf(budgetId, day, day)[0] ?? null)
    return holding?.start ?? day
  }

  /**
   * Whether the named period's definition in effect on `day`, as it applies (`definitionsAsApplied`),
   * is a date range or a journey: such a period has its own dates and is never restarted.
   */
  function isOneOff(periodId: ShortId, day: string): boolean {
    const definitions = definitionsAsApplied(snapshotNow(), periodId)
    const kind = (versionAt(definitions, day) ?? definitions[0])?.value.kind
    return kind === 'range' || kind === 'journey'
  }

  /**
   * "Start a new period on a date" (§6.4): for the whole named period
   * (budgetId null) or one budget, running until the period it cuts would
   * have ended or one full period (`runs`). A day no period holds (the named
   * period's own ranges, or the budget's own for one budget: a journey
   * outside its dates, a day before the budget's start) is refused: there is
   * nothing to start anew. A one-off period on that day (a date range or a
   * journey, `isOneOff`) is refused too: it has its own dates, changed in
   * the period, and a start would split its one period (final review, 18
   * Nov). A day before `periodStartFloor` is refused unless `rewriteHistory`
   * (the user typed "rewrite history").
   * Returns the start, which `removeStart` takes back (Undo); a start on a
   * day that has one replaces its `runs`, so Undo then removes it.
   */
  function startPeriod(
    periodId: ShortId,
    budgetId: ShortId | null,
    date: string,
    rewriteHistory = false,
    runs: StartRuns = 'to_period_end',
  ): Promise<PeriodStart> {
    const holding =
      budgetId === null
        ? namedPeriodAt(periodId, date)
        : (periodsOf(budgetId, date, date)[0] ?? null)
    if (holding === null) {
      const of =
        budgetId === null
          ? (lists.value.periods.find((p) => p.id === periodId)?.name ?? 'the period')
          : 'this budget'
      return Promise.reject(
        new Error(`No period of ${of} holds ${formatShortDate(date, today.value)}.`),
      )
    }
    if (isOneOff(periodId, date)) {
      return Promise.reject(
        new Error('A one-off period has its own dates: change them in the period instead.'),
      )
    }
    const floor = periodStartFloor(periodId, budgetId)
    if (date < floor && !rewriteHistory) {
      return Promise.reject(
        new Error(
          `The period holding today starts on ${formatShortDate(floor, today.value)}: a new period before it would change periods that have closed. Type rewrite history to start it anyway.`,
        ),
      )
    }
    return writeThrough(['periodStarts'], () =>
      getBudgetRepositories().periods.addStart(periodId, budgetId, date, runs),
    )
  }

  /**
   * The budget's periods around a start not yet made (§6.4), as they would
   * be: the piece the start cuts off, the new period, and the piece after it
   * when `one_period` leaves one; a period next to the new one is listed
   * only when the start changes it. Each has the limit of the settings in
   * effect on its first day, prorated when it is cut short and the budget
   * prorates (the engine's `periodLimitOf`), rounded to the limit's decimals
   * or the currency's usual ones. Nothing is written.
   */
  function previewStart(
    budgetId: ShortId,
    periodId: ShortId,
    scope: 'all' | 'budget',
    date: string,
    runs: StartRuns,
  ): StartPreview[] {
    const now = snapshotNow()
    const owner = scope === 'all' ? null : budgetId
    const id = nameBasedId('budget_period_starts', periodId, owner ?? 'all', date)
    const start: PeriodStart = {
      id,
      period_id: periodId,
      budget_id: owner,
      date,
      runs,
      created_at_utc: new Date(0),
      updated_at_utc: new Date(0),
      deleted_at_utc: null,
    }
    // As `addStart` would leave them: a start already on the day replaced.
    const s: EngineSnapshot = {
      ...now,
      periodStarts: [...now.periodStarts.filter((p) => p.id !== id), start],
    }
    const at = (snapshot: EngineSnapshot, day: string) =>
      enginePeriodsOf(snapshot, budgetId, day, day)[0] ?? null
    const changed = (day: string) => {
      const will = at(s, day)
      const was = at(now, day)
      return will !== null && (was === null || !sameValue(will, was)) ? will : null
    }
    const started = at(s, date)
    if (started === null) return []
    const pieces = [changed(addDays(date, -1)), started]
    if (runs === 'one_period' && started.end !== null) pieces.push(changed(addDays(started.end, 1)))
    const versions = versionsInEffect(s, budgetId)
    return pieces.flatMap((period) => {
      const settings = period === null ? null : (versionAt(versions, period.start)?.value ?? null)
      return period === null || settings === null ? [] : [startPreview(period, settings)]
    })
  }

  /** A period's limit as the engine counts it (`periodLimitOf`), rounded when prorated. */
  function startPreview(period: PeriodRange, settings: BudgetSettings): StartPreview {
    const { limit } = settings
    const counted = periodLimitOf(settings, period)
    if (limit === null || counted === null || !counted.prorated) {
      return { period, limit, prorated: false }
    }
    const scale = Math.max(limit.scale, usualDecimals(limit.currency))
    const value = Math.round(counted.value * 10 ** scale)
    return { period, limit: moneyAmount(value, scale, limit.currency), prorated: true }
  }

  function removeStart(id: UUID): Promise<void> {
    return writeThrough(['periodStarts'], () => getBudgetRepositories().periods.removeStart(id))
  }

  // --- Groups and the page order ---

  /** A new group; `arrange` puts it on the page. */
  function createGroup(input: BudgetGroupInput): Promise<BudgetGroup> {
    return writeThrough(['groups'], () => getBudgetRepositories().groups.create(input))
  }

  function updateGroup(id: ShortId, patch: Partial<BudgetGroupInput>): Promise<void> {
    return writeThrough(['groups'], () => getBudgetRepositories().groups.update(id, patch))
  }

  /**
   * Changes the page order and the groups' switches by `scope` (§5, §7),
   * counted from `period` (from today in one with no end, `fromChangeDay`),
   * a range of the named period `periodId` (the reorder's reference period;
   * null for none): the days the change saves as that period's starts follow
   * them when a salary moves them (final review L2); "from today on"'s today
   * names no period (Task 0b).
   * Before the first arrangement every budget is
   * ungrouped (the groups policy with none in effect), so a change reaching
   * further back starts from an empty arrangement: from `shown`'s start, or
   * for all history from the first budget's start.
   */
  async function arrange(
    change: (a: Arrangement) => Arrangement,
    scope: ChangeScope,
    period: PeriodRange,
    periodId: ShortId | null = null,
  ): Promise<void> {
    const anchored = arrangementChange(snapshotNow(), change, scope, period, periodId)
    await writeThrough(['arrangements'], () =>
      getBudgetRepositories().groups.replaceArrangements(anchored),
    )
  }

  /** The page orders `arrange` writes, worked out on `s`; throws its refusals. */
  function arrangementChange(
    s: EngineSnapshot,
    change: (a: Arrangement) => Arrangement,
    scope: ChangeScope,
    period: PeriodRange,
    periodId: ShortId | null,
  ): ArrangementVersionInput[] {
    const shown = fromChangeDay(period, scope)
    const earliest =
      scope === 'all_history'
        ? s.budgetVersions.reduce((a, v) => (v.from < a ? v.from : a), shown.start)
        : shown.start
    const nextStart = nextDay(shown, periodId, null, s)
    // As they apply: one saved for an expected payday is on the salary's day once it came, so an
    // edit from a later day leaves the days before it as they were (PERIOD-13.5).
    const applied = arrangementsAsApplied(s)
    const stored = applied.map((a) => ({ from: a.from, value: a.value }))
    const next = changed(
      reachingBack(stored, earliest, EMPTY_ARRANGEMENT),
      change,
      scope,
      shown,
      nextStart,
      sameValue,
    )
    // As `marked` does for a budget's versions (Task 0b): "from today on" (`fromChangeDay` moved
    // the start) names today, a literal day, whatever was saved on it. Any other day keeps the
    // period it was saved with, else follows `periodId`'s starts when this change names it (L2).
    const literal = shown.start !== period.start ? shown.start : null
    const saved = new Map(applied.map((a) => [a.from, a]))
    const named = new Set([shown.start, nextStart])
    // The restart marker (PERIOD-13.5), as `marked` sets it: on a page order this save creates or
    // changes on a day it names, counted from the reference period's whole restart; any other
    // page order keeps its own.
    const restart =
      literal === null && scope !== 'all_history' ? restartOn(s, periodId, null, shown.start) : null
    return next.map((v) => {
      const was = saved.get(v.from)
      const changedHere = was === undefined || !sameValue(was.value, v.value)
      const mark =
        restart !== null && changedHere && named.has(v.from) ? restart : (was?.from_restart ?? null)
      return {
        ...v,
        period_id:
          v.from === literal
            ? null
            : was !== undefined
              ? (was.period_id ?? null)
              : named.has(v.from)
                ? periodId
                : null,
        from_restart: mark,
      }
    })
  }

  // --- Moves and forcing ---

  function createMoves(inputs: readonly BudgetMoveInput[]): Promise<BudgetMove[]> {
    return writeThrough(['moves'], () => getBudgetRepositories().moves.create(inputs))
  }

  function updateMove(id: UUID, patch: Partial<BudgetMoveInput>): Promise<void> {
    return writeThrough(['moves'], () => getBudgetRepositories().moves.update(id, patch))
  }

  /** Removes the moves (soft delete); `restoreMoves` is the Undo (§9). */
  function removeMoves(ids: readonly UUID[]): Promise<void> {
    return writeThrough(['moves'], () => getBudgetRepositories().moves.remove(ids))
  }

  function restoreMoves(ids: readonly UUID[]): Promise<void> {
    return writeThrough(['moves'], () => getBudgetRepositories().moves.restore(ids))
  }

  /** The settings the budget counts `t` with, as the engine picks them (`countingSettings`). */
  function countingSettingsOf(id: ShortId, t: Transaction): BudgetSettings | null {
    return (
      countingSettings(settingsInEffect(id), countingDate(t, 'accounted'), happenedOn(t))
        ?.settings ?? null
    )
  }

  /**
   * Counts the transaction in the budget whatever its rule ('in'), leaves it out ('out'), or back
   * to the rule (null) (§4.7). Counting in is refused for a transaction the budget can never count
   * (a transfer in a spending budget, anything in an envelope): the engine would drop it, so the
   * override would count nothing.
   */
  async function force(
    budgetId: ShortId,
    transactionId: UUID,
    forced: 'in' | 'out' | null,
  ): Promise<void> {
    if (forced === 'in') {
      const t = lists.value.transactions.find((x) => x.id === transactionId)
      if (t === undefined) throw new Error('This transaction is not there any more.')
      const s = countingSettingsOf(budgetId, t)
      if (s === null) {
        throw new Error(`${nameOf(budgetId)} does not count on the day of this transaction.`)
      }
      const byId = tags.byId
      if (!countsAnyPart(t, s, (id) => isIncomeCategory(id, byId))) {
        throw new Error(`${nameOf(budgetId)} cannot count this transaction: ${UNCOUNTABLE[s.flow]}`)
      }
    }
    const repo = () => getBudgetRepositories().overrides
    return writeThrough(['overrides'], () =>
      forced === null
        ? repo().clear(budgetId, transactionId)
        : repo().set(budgetId, transactionId, forced),
    )
  }

  /**
   * "Spread over periods…" (§9): `amounts[0]` is the purchase period's own
   * share, each later one borrowed from the next period by a move into the
   * purchase's period, noted "Spread: <the purchase>" (`spreadMoves`). `redo` replaces the
   * purchase's live spread (the moves of an earlier save are soft-deleted) in one database
   * transaction.
   */
  async function spread(
    budgetId: ShortId,
    transaction: Transaction,
    amounts: readonly number[],
    redo = false,
  ): Promise<BudgetMove[]> {
    const settings = versionAt(
      settingsInEffect(budgetId),
      countingDate(transaction, 'accounted'),
    )?.value
    if (!settings) throw new Error('The budget does not count on the day of this purchase.')
    const day = countingDate(transaction, settings.options.date)
    const days: string[] = []
    let period = periodsOf(budgetId, day, day)[0]
    for (let i = 0; i < amounts.length; i++) {
      if (period === undefined) {
        throw new Error(`The budget has no period for share ${i + 1} of the spread.`)
      }
      // A later period is named by its middle day, which stays in it whatever an early or late
      // salary does to its estimated edges; an open-ended one by the day the spread is made.
      days.push(i === 0 ? day : moveDayIn(period, today.value))
      const next = period.end === null ? null : addDays(period.end, 1)
      period = next === null ? undefined : periodsOf(budgetId, next, next)[0]
    }
    const inputs = spreadMoves({
      budget_id: budgetId,
      transaction_id: transaction.id,
      period_days: days,
      amounts,
      currency: settings.currency,
      scale: usualDecimals(settings.currency),
      made_on: today.value,
      description: purchaseName(transaction),
    })
    // A redo replaces the purchase's live spread in the same database transaction (PILE-08.9).
    return redo
      ? writeThrough(['moves'], () =>
          getBudgetRepositories().moves.replaceSpread(transaction.id, budgetId, inputs),
        )
      : createMoves(inputs)
  }

  /** The live moves of the purchase's spread in the budget: its row then offers "Redo the spread…". */
  function spreadMovesOf(budgetId: ShortId, transactionId: UUID): BudgetMove[] {
    return lists.value.moves.filter(
      (m) => m.spread_of === transactionId && m.to_budget_id === budgetId,
    )
  }

  /** How a spread's note names the purchase: the title its row shows, else its day. */
  function purchaseName(t: Transaction): string {
    const ctx = { tagsById: tags.byId, accountsById: accounts.byId, viewAccountId: null }
    return rowText(t, ctx).title || happenedOn(t)
  }

  // --- Tag edits and budget history (§7.2) ---

  /**
   * The closed periods whose totals `edit` would change, per budget, newest
   * first: every budget worked out twice by a fresh engine (the store's own
   * stays memoized on what the pages show), as the tags and transactions are
   * and as the edit would leave them, with all history, seen from today
   * whatever date the pages show. Reads only the lists as held now: see
   * `impactOfTagEdit`. A list of edits is one save, worked out with all of
   * them applied in order (a category moved and its income flag changed: the
   * flag it inherits is the new parent's).
   */
  function tagEditImpact(edit: TagEdit | readonly TagEdit[]): BudgetImpact[] {
    return tagEditImpacts(['kind' in edit ? [edit] : edit])[0]!
  }

  /**
   * `tagEditImpact` for several outcomes of one save at once (each a list of
   * edits applied in order), each against the tags and transactions as they
   * are now, which are worked out once.
   */
  function tagEditImpacts(outcomes: readonly (readonly TagEdit[])[]): BudgetImpact[][] {
    if (lists.value.budgets.length === 0) return outcomes.map(() => [])
    const now = {
      ...snapshotNow(),
      shownDate: today.value,
      historyLength: Infinity,
      rangeShown: null, // no calendar's periods: only the history is compared
    }
    const stamp = new Date()
    const engine = createBudgetEngine()
    const before = engine.compute(now)
    return outcomes.map((edits) => {
      let edited: { tags: readonly Tag[]; transactions: readonly Transaction[] } = now
      for (const e of edits) edited = simulateTagEdit(edited.tags, edited.transactions, e, stamp)
      return pastDifferences(before, engine.compute({ ...now, ...edited }))
    })
  }

  // --- Budget edits that reach the past (BUDGET-05.9) ---

  /** The last "before" pass of a past-changes question, with the snapshot it worked out. */
  let lastBefore: { snapshot: EngineSnapshot; result: EngineResult } | null = null

  /**
   * `engine.compute(now)` for a past-changes question, kept while the lists it read are the
   * same arrays (the radios of one pop-up each ask with the lists unchanged): any write or
   * reload makes new arrays and so a new pass. The answer is the engine's, never a stale one.
   */
  function beforePass(now: EngineSnapshot): EngineResult {
    const held = lastBefore
    if (
      held !== null &&
      (Object.keys(now) as (keyof EngineSnapshot)[]).every((k) => held.snapshot[k] === now[k])
    ) {
      return held.result
    }
    const result = createBudgetEngine().compute(now)
    lastBefore = { snapshot: now, result }
    return result
  }

  /**
   * The closed periods `edit` would change, per budget, newest first, as
   * `tagEditImpact` finds them for a tag edit: every budget worked out twice
   * by a fresh engine, as the lists are and as the edit would leave them
   * (`withEdit`, the write's own working-out), with all history, seen from
   * today. A list of edits is one save, applied in order (a new budget, then
   * its place in its group). The edited budget's own periods are left out
   * for a start moved earlier: the days it gains, and what they carry into
   * its later periods, are what the start asks for (call); a new budget has
   * no closed period before. The pages ask "rewrite history" when this is
   * not empty (BUDGET-05.9), before the write. Throws the write's refusals.
   */
  function pastChangeOf(edit: BudgetEdit | readonly BudgetEdit[]): BudgetImpact[] {
    const edits: readonly BudgetEdit[] = Array.isArray(edit) ? edit : [edit as BudgetEdit]
    const now: EngineSnapshot = {
      ...snapshotNow(),
      shownDate: today.value,
      historyLength: Infinity,
      rangeShown: null, // no calendar's periods: only the history is compared
    }
    const after = edits.reduce(withEdit, now)
    if (after === now) return []
    const own = new Set(edits.flatMap((e) => (e.kind === 'start' ? [e.id] : [])))
    return pastDifferences(beforePass(now), createBudgetEngine().compute(after)).filter(
      (impact) => !own.has(impact.budget_id),
    )
  }

  /** `s` as `edit` would leave it once written, as its write works it out. */
  function withEdit(s: EngineSnapshot, edit: BudgetEdit): EngineSnapshot {
    const at = new Date()
    const groupIds = lists.value.groups.map((g) => g.id)
    switch (edit.kind) {
      case 'start': {
        const move = startMove(s, edit.id, edit.from, edit.scope)
        if (move === null) return s
        const next = {
          ...s,
          budgetVersions: withBudgetVersions(s.budgetVersions, edit.id, move.versions),
        }
        // As the repository moves it (`placesKept`): the budget's first place, on its start as
        // the snapshot holds it, goes back to the new start but not before the floor. While the
        // snapshot still has the page orders as read, the stored places are its own: they keep
        // each budget's place number, which orders a group's budgets (a group counting once
        // gives a row to the first) and the page orders do not show. Once an earlier edit of the
        // same save changed the page orders, the places are put together from those instead
        // (`disassembleArrangements`, a place numbered by its position, as `arrangementsAsRead`
        // does), never from stored data the edits did not see.
        const stored =
          s.arrangements === lists.value.arrangements
            ? lists.value.places
            : disassembleArrangements(
                s.arrangements.map(
                  (a): ArrangementVersionInput => ({
                    from: a.from,
                    value: a.arrangement,
                    period_id: a.period_id,
                    from_restart: a.from_restart,
                  }),
                ),
                s.budgets.map((b) => b.id),
                groupIds,
              )
        const oldStart = startIn(s.budgetVersions, edit.id)
        const list = foldedPlaces(stored.places.get(edit.id) ?? [], oldStart)
        const first = list[0]
        const placeFrom = edit.from > move.floor ? edit.from : move.floor
        if (first === undefined || first.from !== oldStart || placeFrom >= first.from) return next
        const places = new Map(stored.places)
        places.set(edit.id, [{ ...first, from: placeFrom }, ...list.slice(1)])
        return { ...next, arrangements: arrangementsAssembled(next, places, stored.groups) }
      }
      case 'new': {
        const budget: Budget = {
          id: NEW_BUDGET,
          name: '',
          colour: null,
          icon: null,
          archived_at_utc: null,
          hidden_at_utc: null,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        }
        const made: EngineSnapshot = {
          ...s,
          budgets: [...s.budgets, budget],
          budgetVersions: withBudgetVersions(s.budgetVersions, NEW_BUDGET, [
            { from: edit.start, value: edit.settings },
          ]),
        }
        const groupId = edit.group_id
        if (groupId === null) return made
        return withEdit(made, {
          kind: 'arrange',
          change: (a) => placeInGroup(a, NEW_BUDGET, groupId),
          scope: edit.scope,
          period: edit.from,
          period_id: edit.period_id,
        })
      }
      case 'new_period': {
        const period: BudgetPeriod = {
          id: edit.id,
          name: '',
          archived_at_utc: null,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        }
        return {
          ...s,
          periods: [...s.periods, period],
          periodVersions: withPeriodVersions(s.periodVersions, edit.id, [
            { from: edit.from, value: edit.definition },
          ]),
        }
      }
      case 'settings': {
        const versions = settingsSaved(s, edit.id, edit.patch, edit.scope, edit.period)
        return { ...s, budgetVersions: withBudgetVersions(s.budgetVersions, edit.id, versions) }
      }
      case 'arrange': {
        const versions = arrangementChange(s, edit.change, edit.scope, edit.period, edit.period_id)
        return { ...s, arrangements: arrangementsAsRead(s, versions, groupIds) }
      }
      case 'period': {
        const versions = periodChange(s, edit.id, edit.change, edit.scope, edit.shown)
        return { ...s, periodVersions: withPeriodVersions(s.periodVersions, edit.id, versions) }
      }
      case 'archive': {
        const versions = archivedVersions(s, edit.id, edit.choice, edit.shown)
        return { ...s, budgetVersions: withBudgetVersions(s.budgetVersions, edit.id, versions) }
      }
      case 'unarchive': {
        const versions = unarchivedVersions(s, edit.id, edit.choice, edit.shown)
        return { ...s, budgetVersions: withBudgetVersions(s.budgetVersions, edit.id, versions) }
      }
      case 'restart': {
        // As `addStart` writes it: a start already on the day replaced (`previewStart`).
        const owner = edit.budget_id
        const id = nameBasedId('budget_period_starts', edit.period_id, owner ?? 'all', edit.date)
        const start: PeriodStart = {
          id,
          period_id: edit.period_id,
          budget_id: owner,
          date: edit.date,
          runs: edit.runs,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        }
        return { ...s, periodStarts: [...s.periodStarts.filter((p) => p.id !== id), start] }
      }
    }
  }

  /**
   * Reads the budgets first when they are not loaded yet, for the Tags page,
   * which may come before any budget page; false when there is no budget at
   * all (nothing else is read then, no transactions).
   */
  async function budgetsForTagEdit(): Promise<boolean> {
    if (loaded.value) return true
    if ((await getBudgetRepositories().budgets.list()).length === 0) return false
    await load()
    return true
  }

  /** `tagEditImpact` for the Tags page: with no budget at all, nothing changes. */
  async function impactOfTagEdit(edit: TagEdit | readonly TagEdit[]): Promise<BudgetImpact[]> {
    return (await budgetsForTagEdit()) ? tagEditImpact(edit) : []
  }

  /** `tagEditImpacts` for the Tags page: with no budget at all, nothing changes. */
  async function impactsOfTagEdits(
    outcomes: readonly (readonly TagEdit[])[],
  ): Promise<BudgetImpact[][]> {
    return (await budgetsForTagEdit()) ? tagEditImpacts(outcomes) : outcomes.map(() => [])
  }

  /**
   * The closed periods "Keep history" for `edit` would change (BUDGET-05.9),
   * as `tagEditImpact` finds them for the edit as asked: the rules that name
   * the old tag widened from their current period on to name the copy (a
   * move, whose copy has counted nothing yet) or the merge target too
   * (`widenRules`), so the target's rows from the start of that period count
   * there, and a group that keeps money out keeps them out of a shorter
   * budget's closed period below. `income`, a flag change kept along with a
   * move, is set on the tag where it is. A delete widens nothing. Reads the
   * lists as held now, so the budgets are loaded first (`impactOfTagEdit`).
   * Throws `widenRules`' refusals, as keeping history would.
   */
  function keepHistoryImpact(
    edit: Exclude<TagEdit, IncomeEdit>,
    income: IncomeEdit | null = null,
  ): BudgetImpact[] {
    if (lists.value.budgets.length === 0) return []
    const now: EngineSnapshot = {
      ...snapshotNow(),
      shownDate: today.value,
      historyLength: Infinity,
      rangeShown: null,
    }
    const oldId = editedTagId(edit)
    const old = now.tags.find((t) => t.id === oldId)
    let after: EngineSnapshot = now
    let replacement: ShortId | null = null
    if (edit.kind === 'move' && old !== undefined) {
      replacement = KEPT_COPY
      after = { ...after, tags: [...after.tags, { ...old, id: KEPT_COPY, parent_id: edit.parent_id }] }
    } else if (edit.kind === 'merge') replacement = edit.target_id
    if (income !== null) {
      after = { ...after, ...simulateTagEdit(after.tags, after.transactions, income, new Date()) }
    }
    if (replacement !== null) {
      const changes = widenRules(oldId, replacement)
      let budgetVersions = after.budgetVersions
      for (const [id, versions] of changes.budgets ?? []) {
        budgetVersions = withBudgetVersions(budgetVersions, id, versions)
      }
      let periodVersions = after.periodVersions
      for (const [id, versions] of changes.periods ?? []) {
        periodVersions = withPeriodVersions(periodVersions, id, versions)
      }
      after = { ...after, budgetVersions, periodVersions }
    }
    if (after === now) return []
    const engine = createBudgetEngine()
    return pastDifferences(engine.compute(now), engine.compute(after))
  }

  /**
   * "Keep history" (§7.2): instead of `edit`, the old tag is archived with a
   * note appended to its description (`historyNote`), so past periods keep
   * what they counted. A move first makes a copy under the new parent (the
   * name, other names, look, income flag and details; the sub-tags stay
   * under the archived tag); a merge leaves the target as it is. Then every
   * budget whose rule names the old tag (or a tag merged into it, plan call 7)
   * from its current period on gets a new version from that period, naming
   * the copy or the merge target too (`widenRules`, "from this period on"),
   * and so does every named period's salary search that names it (from its
   * period holding today). A budget with no period today or later (archived)
   * is left as it is.
   *
   * It reads first (the old tag, a move's details, the merge target, the
   * tags), works out every change (the copy's id, the note, the widened
   * version lists), then writes them in one database transaction
   * (`archiveWithHistory`): a refusal (the copy's name taken under the new
   * parent) or a failed write changes nothing. Whatever happens, the tags and
   * budgets are read again afterwards (a re-read that fails after the write
   * landed is kept in `error`, not thrown).
   *
   * An income-flag change keeps no history (GAUGE-02.7): a copy under the
   * same parent would take the tag's name. It is refused before anything is
   * read or written.
   */
  async function keepHistory(edit: Exclude<TagEdit, IncomeEdit>): Promise<void> {
    if ((edit as TagEdit).kind === 'income') {
      throw new Error('An income-flag change keeps no history: it is confirmed or cancelled.')
    }
    if (!loaded.value) await load()
    try {
      const repo = getTagsRepository()
      const old = await repo.findById(editedTagId(edit))
      if (old === null) throw new Error(`Tag ${editedTagId(edit)} not found.`)
      let copy: KeepHistoryInput['copy'] = null
      let replacement: ShortId | null = null
      if (edit.kind === 'move') {
        const details = await getTagDetailsRepository().values(old.id, old.kind)
        copy = {
          id: newShortId(),
          input: {
            kind: old.kind,
            name: old.name,
            parent_id: edit.parent_id,
            synonyms: old.synonyms,
            colour: old.colour,
            icon: old.icon,
            is_income: old.is_income,
            details,
          },
        }
        replacement = copy.id
      } else if (edit.kind === 'merge') {
        if ((await repo.findById(edit.target_id)) === null) {
          throw new Error(`Tag ${edit.target_id} not found.`)
        }
        replacement = edit.target_id
      }
      await tags.load() // the names the note gives and the merges rules follow, as they are now
      const note = historyNote(edit, tags.byId, today.value)
      const changes = replacement === null ? {} : widenRules(old.id, replacement)
      await repo.archiveWithHistory(
        { id: old.id, description: withNote(old.description, note), copy },
        (tx) => getBudgetRepositories().writeVersionsIn(tx, changes),
      )
    } finally {
      // Its own write: a load in flight may have read before it (call 52).
      await freshLoad().catch((e) => failedInBackground('Could not read the budgets again', e))
    }
  }

  /**
   * The version lists that make rules naming `oldId` (or a tag merged into
   * it, plan call 7) name `newId` too, from the current period on (§7.2):
   * each named period's salary search, from the period holding today (so
   * salaries tagged with the copy still start payday months), then each
   * budget's rule, from its period holding today, or its first one when it
   * starts later. Archived periods and budgets with no period then are left
   * as they are. Writes nothing: each list is worked out as `changePeriod`
   * or `changeSettings` would work it out had the lists before it been
   * written already (the budgets on the widened period definitions). Throws
   * their refusals.
   */
  function widenRules(oldId: ShortId, newId: ShortId): VersionChanges {
    const all = toRaw(tags.tags)
    const mergedInto = (id: string) => all.find((t) => t.id === id)?.merged_into_id ?? null
    const standsFor = (id: ShortId) => id === oldId || mergeChainEnd(id, mergedInto) === oldId
    const names = (rule: RuleNode | undefined) =>
      rule !== undefined && ruleTagIds(rule).some(standsFor)
    const widen = (rule: RuleNode) =>
      ruleTagIds(rule)
        .filter(standsFor)
        .reduce((widened, id) => widenRule(widened, id, newId), rule)
    /** The versions in effect from `start` on (the first one also before it, plan call 3). */
    const fromOn = <T>(versions: readonly VersionInput<T>[], start: string) => [
      ...(versions.length === 0 ? [] : [versionAt(versions, start) ?? versions[0]!]),
      ...versions.filter((v) => v.from > start),
    ]
    const day = today.value
    /** The engine's input with the lists worked out so far in it. */
    let s = snapshotNow()

    const periods = new Map<ShortId, FollowingVersion<PeriodDefinition>[]>()
    for (const period of lists.value.periods) {
      if (period.archived_at_utc !== null) continue
      const shown = engineNamedPeriodAt(s, period.id, day)
      if (shown === null) continue
      const versions = s.periodVersions
        .filter((v) => v.period_id === period.id)
        .map((v) => ({ from: v.from, value: v.definition }))
      const salaryRule = (d: PeriodDefinition) => (d.kind === 'months' ? d.salary?.rule : undefined)
      if (!fromOn(versions, shown.start).some((v) => names(salaryRule(v.value)))) continue
      const next = periodChange(
        s,
        period.id,
        (d) =>
          d.kind === 'months' && d.salary !== null
            ? { ...d, salary: { ...d.salary, rule: widen(d.salary.rule) } }
            : d,
        'from_this',
        shown,
      )
      periods.set(period.id, next)
      s = { ...s, periodVersions: withPeriodVersions(s.periodVersions, period.id, next) }
    }

    const budgets = new Map<ShortId, FollowingVersion<BudgetSettings | null>[]>()
    for (const { id } of lists.value.budgets) {
      const versions = settingsInputs(id, s)
      const first = versions[0]
      if (first === undefined) continue
      const from = first.from > day ? first.from : day
      const period = enginePeriodsOf(s, id, from, from)[0]
      if (period === undefined) continue
      if (!fromOn(versions, period.start).some((v) => names(v.value?.rule))) continue
      const next = settingsChange(
        s,
        id,
        (settings) => ({ ...settings, rule: widen(settings.rule) }),
        'from_this',
        period,
      )
      budgets.set(id, next)
      s = { ...s, budgetVersions: withBudgetVersions(s.budgetVersions, id, next) }
    }
    return { budgets, periods }
  }

  return {
    loaded,
    error,
    today,
    shownDate,
    showsMonth,
    historyLength,
    result,
    budgets,
    budgetVersions,
    periods,
    periodVersions,
    periodStarts,
    groups,
    arrangements,
    moves,
    overrides,
    transactions,
    arrangement,
    load,
    loadIfAny,
    loadAfterWrite,
    ensureLoaded,
    whenCountsWritten,
    view,
    monthPeriods,
    preview,
    suggestion,
    suggest,
    settingsAt,
    versionsOf,
    periodsOf,
    staleSpreads,
    namedPeriodAt,
    periodIfUnarchived,
    versionsAsListed,
    undoArchive,
    budgetsUsing,
    createBudget,
    updateBudget,
    setStart,
    placeKeptOnStartMove,
    changeSettings,
    saveSettings,
    laterChanges,
    upcomingChanges,
    archive,
    unarchive,
    hide,
    unhide,
    createPeriod,
    renamePeriod,
    archivePeriod,
    changePeriod,
    periodStartFloor,
    startPeriod,
    previewStart,
    isOneOff,
    removeStart,
    createGroup,
    updateGroup,
    arrange,
    createMoves,
    spreadMovesOf,
    updateMove,
    removeMoves,
    restoreMoves,
    force,
    spread,
    pastChangeOf,
    keepHistoryImpact,
    tagEditImpact,
    tagEditImpacts,
    impactOfTagEdit,
    impactsOfTagEdits,
    keepHistory,
  }
})
