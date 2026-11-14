import { newId, nameBasedId, type UUID } from '@/db/uuid'
import { newShortId, type ShortId } from '@/db/shortId'
import type { BudgetCounts } from '@/db/types'
import { EMPTY_COUNTS, sameCounts } from '@/db/repositories/budgets/counts'
import type {
  BudgetCreateInput,
  BudgetGroupInput,
  BudgetMoveInput,
  BudgetRepositories,
  FollowingVersion,
  VersionInput,
} from './repository'
import type {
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
import { sameValue } from './versions'

// In-memory implementation of the interfaces in ./repository.ts: a stopgap the
// app and some tests still use until they move to the SQLite ones
// (src/db/repositories/budgets/). It no longer meets the whole contract
// (src/budgets/__tests__/repositoryContract.ts): versions and page orders are
// rows of their own here, with their own stamps, and starts get fresh ids. It
// follows the conventions of src/db/repositories/: every write stamps
// updated_at_utc (a version list replaced writes only the rows that change, a
// changed `follows` alone included), deletes are soft, lists give live rows in
// the documented order, and reads give copies so a caller cannot change what
// is stored. `writeVersionsIn` ignores the caller's transaction.

interface Row {
  created_at_utc: Date
  updated_at_utc: Date
  deleted_at_utc: Date | null
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** Orders by the keys in turn; the last key is normally the id. */
function sortedBy<T>(rows: T[], ...keys: ((row: T) => string | number)[]): T[] {
  return rows.sort((a, b) => {
    for (const key of keys) {
      const x = key(a)
      const y = key(b)
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : compareText(`${x}`, `${y}`)
      if (c !== 0) return c
    }
    return 0
  })
}

function live<T extends Row>(rows: Iterable<T>): T[] {
  return [...rows].filter((row) => row.deleted_at_utc === null)
}

function copies<T>(rows: T[]): T[] {
  return structuredClone(rows)
}

function copy<T>(row: T): T {
  return structuredClone(row)
}

function mustFind<T>(rows: Map<string, T>, id: string, what: string): T {
  const row = rows.get(id)
  if (!row) throw new Error(`${what} ${id} not found`)
  return row
}

function assertDistinctDays(versions: readonly { from: string }[]): void {
  const seen = new Set<string>()
  for (const { from } of versions) {
    if (seen.has(from)) throw new Error(`Two versions start on ${from}`)
    seen.add(from)
  }
}

/**
 * Makes `inputs` the whole list of the live versions in `rows` that belong to
 * `owns`: each upserted by its name-based id (a soft-deleted one comes back),
 * the others soft-deleted. Only a row whose value or deleted state changes is
 * written and stamped: `updated_at_utc` is part of a row's sync hash, and an
 * unchanged row stamped anew would win a merge against another device's real
 * edit of it (CLAUDE.md: a refresh is not an edit).
 */
function replaceVersionRows<T extends Row & { id: UUID; from: string }, V>(
  rows: Map<string, T>,
  owns: (row: T) => boolean,
  inputs: readonly VersionInput<V>[],
  idFor: (from: string) => UUID,
  create: (id: UUID, from: string, value: V, now: Date) => T,
  valueOf: (row: T) => V,
  assign: (row: T, value: V) => void,
  now: Date,
): void {
  assertDistinctDays(inputs)
  const kept = new Set<string>()
  for (const input of inputs) {
    const id = idFor(input.from)
    kept.add(id)
    const existing = rows.get(id)
    if (existing) {
      if (existing.deleted_at_utc === null && sameValue(valueOf(existing), input.value)) continue
      assign(existing, input.value)
      existing.deleted_at_utc = null
      existing.updated_at_utc = now
    } else {
      rows.set(id, create(id, input.from, input.value, now))
    }
  }
  for (const row of rows.values()) {
    if (owns(row) && row.deleted_at_utc === null && !kept.has(row.id)) {
      row.deleted_at_utc = now
      row.updated_at_utc = now
    }
  }
}

/** Each version's value with its `follows` (left out: false), compared and stored together. */
function withFollows<T>(
  versions: readonly FollowingVersion<T>[],
): VersionInput<{ value: T; follows: boolean }>[] {
  return versions.map((v) => ({
    from: v.from,
    value: { value: v.value, follows: v.follows ?? false },
  }))
}

/** The repositories over plain maps. `now` is the clock; tests step it. */
export function createMemoryBudgetRepositories(
  now: () => Date = () => new Date(),
): BudgetRepositories {
  const budgets = new Map<string, Budget>()
  const budgetVersions = new Map<string, BudgetVersion>()
  const periods = new Map<string, BudgetPeriod>()
  const periodVersions = new Map<string, BudgetPeriodVersion>()
  const periodStarts = new Map<string, PeriodStart>()
  const groups = new Map<string, BudgetGroup>()
  const arrangements = new Map<string, ArrangementVersion>()
  const moves = new Map<string, BudgetMove>()
  const overrides = new Map<string, BudgetOverride>()
  const counts = new Map<string, BudgetCounts>()

  const repos: BudgetRepositories = {
    budgets: {
      async create(input: BudgetCreateInput, from: string, settings: BudgetSettings) {
        const at = now()
        const budget: Budget = {
          id: newShortId(),
          name: input.name,
          colour: input.colour,
          icon: copy(input.icon),
          archived_at_utc: null,
          hidden_at_utc: null,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        }
        budgets.set(budget.id, budget)
        const id = nameBasedId('budget_versions', budget.id, from)
        budgetVersions.set(id, {
          id,
          budget_id: budget.id,
          from,
          settings: copy(settings),
          follows: false,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        })
        return copy(budget)
      },
      async findById(id) {
        const row = budgets.get(id)
        return row && row.deleted_at_utc === null ? copy(row) : null
      },
      async list() {
        return copies(
          sortedBy(
            live(budgets.values()),
            (b) => b.created_at_utc.getTime(),
            (b) => b.id,
          ),
        )
      },
      async update(id, patch) {
        const row = mustFind(budgets, id, 'Budget')
        if (patch.name !== undefined) row.name = patch.name
        if (patch.colour !== undefined) row.colour = patch.colour
        if (patch.icon !== undefined) row.icon = copy(patch.icon)
        row.updated_at_utc = now()
      },
      async setArchived(id, archived, versions) {
        const row = mustFind(budgets, id, 'Budget')
        if (versions !== undefined) await repos.budgets.replaceVersions(id, versions)
        const at = now()
        if (archived) {
          row.archived_at_utc ??= at
        } else {
          row.archived_at_utc = null
          row.hidden_at_utc = null
        }
        row.updated_at_utc = at
      },
      async setHidden(id, hidden) {
        const row = mustFind(budgets, id, 'Budget')
        if (hidden && row.archived_at_utc === null) {
          throw new Error(`Budget ${id} is not archived, so it cannot be hidden`)
        }
        const at = now()
        row.hidden_at_utc = hidden ? (row.hidden_at_utc ?? at) : null
        row.updated_at_utc = at
      },
      async listVersions() {
        return copies(
          sortedBy(
            live(budgetVersions.values()),
            (v) => v.budget_id,
            (v) => v.from,
          ),
        )
      },
      async replaceVersions(budgetId: ShortId, versions) {
        mustFind(budgets, budgetId, 'Budget')
        replaceVersionRows(
          budgetVersions,
          (row) => row.budget_id === budgetId,
          withFollows(versions),
          (from) => nameBasedId('budget_versions', budgetId, from),
          (id, from, { value, follows }, at) => ({
            id,
            budget_id: budgetId,
            from,
            settings: copy(value),
            follows,
            created_at_utc: at,
            updated_at_utc: at,
            deleted_at_utc: null,
          }),
          (row) => ({ value: row.settings, follows: row.follows }),
          (row, { value, follows }) => {
            row.settings = copy(value)
            row.follows = follows
          },
          now(),
        )
      },
    },

    periods: {
      async create(name: string, from: string, definition: PeriodDefinition) {
        const at = now()
        const period: BudgetPeriod = {
          id: newShortId(),
          name,
          archived_at_utc: null,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        }
        periods.set(period.id, period)
        const id = nameBasedId('budget_period_versions', period.id, from)
        periodVersions.set(id, {
          id,
          period_id: period.id,
          from,
          definition: copy(definition),
          follows: false,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        })
        return copy(period)
      },
      async findById(id) {
        const row = periods.get(id)
        return row && row.deleted_at_utc === null ? copy(row) : null
      },
      async list() {
        return copies(
          sortedBy(
            live(periods.values()),
            (p) => p.name,
            (p) => p.id,
          ),
        )
      },
      async rename(id, name) {
        const row = mustFind(periods, id, 'Period')
        row.name = name
        row.updated_at_utc = now()
      },
      async setArchived(id, archived) {
        const row = mustFind(periods, id, 'Period')
        const at = now()
        row.archived_at_utc = archived ? (row.archived_at_utc ?? at) : null
        row.updated_at_utc = at
      },
      async listVersions() {
        return copies(
          sortedBy(
            live(periodVersions.values()),
            (v) => v.period_id,
            (v) => v.from,
          ),
        )
      },
      async replaceVersions(periodId: ShortId, versions) {
        mustFind(periods, periodId, 'Period')
        replaceVersionRows(
          periodVersions,
          (row) => row.period_id === periodId,
          withFollows(versions),
          (from) => nameBasedId('budget_period_versions', periodId, from),
          (id, from, { value, follows }, at) => ({
            id,
            period_id: periodId,
            from,
            definition: copy(value),
            follows,
            created_at_utc: at,
            updated_at_utc: at,
            deleted_at_utc: null,
          }),
          (row) => ({ value: row.definition, follows: row.follows }),
          (row, { value, follows }) => {
            row.definition = copy(value)
            row.follows = follows
          },
          now(),
        )
      },
      async listStarts() {
        return copies(
          sortedBy(
            live(periodStarts.values()),
            (s) => s.date,
            (s) => s.id,
          ),
        )
      },
      async addStart(periodId, budgetId, date) {
        const at = now()
        const start: PeriodStart = {
          id: newId(),
          period_id: periodId,
          budget_id: budgetId,
          date,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        }
        periodStarts.set(start.id, start)
        return copy(start)
      },
      async removeStart(id) {
        const row = periodStarts.get(id)
        if (!row || row.deleted_at_utc !== null) return
        const at = now()
        row.deleted_at_utc = at
        row.updated_at_utc = at
      },
    },

    groups: {
      async create(input: BudgetGroupInput) {
        const at = now()
        const group: BudgetGroup = {
          id: newShortId(),
          name: input.name,
          icon: copy(input.icon),
          colour: input.colour,
          created_at_utc: at,
          updated_at_utc: at,
          deleted_at_utc: null,
        }
        groups.set(group.id, group)
        return copy(group)
      },
      async list() {
        return copies(
          sortedBy(
            live(groups.values()),
            (g) => g.created_at_utc.getTime(),
            (g) => g.id,
          ),
        )
      },
      async update(id, patch) {
        const row = mustFind(groups, id, 'Group')
        if (patch.name !== undefined) row.name = patch.name
        if (patch.icon !== undefined) row.icon = copy(patch.icon)
        if (patch.colour !== undefined) row.colour = patch.colour
        row.updated_at_utc = now()
      },
      async listArrangements() {
        return copies(
          sortedBy(
            live(arrangements.values()),
            (a) => a.from,
            (a) => a.id,
          ),
        )
      },
      async replaceArrangements(versions) {
        type Value = Pick<ArrangementVersion, 'arrangement' | 'period_id'>
        replaceVersionRows<ArrangementVersion, Value>(
          arrangements,
          () => true,
          versions.map((v) => ({
            from: v.from,
            value: { arrangement: v.value, period_id: v.period_id ?? null },
          })),
          (from) => nameBasedId('budget_arrangements', from),
          (id, from, value, at) => ({
            id,
            from,
            arrangement: copy(value.arrangement),
            period_id: value.period_id,
            created_at_utc: at,
            updated_at_utc: at,
            deleted_at_utc: null,
          }),
          (row) => ({ arrangement: row.arrangement, period_id: row.period_id }),
          (row, value) => {
            row.arrangement = copy(value.arrangement)
            row.period_id = value.period_id
          },
          now(),
        )
      },
    },

    moves: {
      async create(inputs: readonly BudgetMoveInput[]) {
        const at = now()
        const created = inputs.map(
          (input): BudgetMove => ({
            id: newId(),
            ...copy(input),
            created_at_utc: at,
            updated_at_utc: at,
            deleted_at_utc: null,
          }),
        )
        for (const move of created) moves.set(move.id, move)
        return copies(created)
      },
      async list() {
        return copies(
          sortedBy(
            live(moves.values()),
            (m) => m.made_on,
            (m) => m.id,
          ),
        )
      },
      async update(id, patch) {
        const row = mustFind(moves, id, 'Move')
        Object.assign(row, copy(patch))
        row.updated_at_utc = now()
      },
      async remove(ids) {
        const at = now()
        for (const id of ids) {
          const row = moves.get(id)
          if (!row || row.deleted_at_utc !== null) continue
          row.deleted_at_utc = at
          row.updated_at_utc = at
        }
      },
      async restore(ids) {
        const at = now()
        for (const id of ids) {
          const row = moves.get(id)
          if (!row || row.deleted_at_utc === null) continue
          row.deleted_at_utc = null
          row.updated_at_utc = at
        }
      },
    },

    overrides: {
      async list() {
        return copies(
          sortedBy(
            live(overrides.values()),
            (o) => o.budget_id,
            (o) => o.transaction_id,
          ),
        )
      },
      async set(budgetId, transactionId, force) {
        const at = now()
        const id = nameBasedId('budget_overrides', budgetId, transactionId)
        const row = overrides.get(id)
        if (row) {
          row.force = force
          row.deleted_at_utc = null
          row.updated_at_utc = at
        } else {
          overrides.set(id, {
            id,
            budget_id: budgetId,
            transaction_id: transactionId,
            force,
            created_at_utc: at,
            updated_at_utc: at,
            deleted_at_utc: null,
          })
        }
      },
      async clear(budgetId, transactionId) {
        const row = overrides.get(nameBasedId('budget_overrides', budgetId, transactionId))
        if (!row || row.deleted_at_utc !== null) return
        const at = now()
        row.deleted_at_utc = at
        row.updated_at_utc = at
      },
    },

    counts: {
      async list() {
        return copies(sortedBy([...counts.values()], (c) => c.id))
      },
      async write(rows) {
        let written = 0
        for (const { id, values } of rows) {
          const stored = counts.get(id)
          if (sameCounts(values, stored ?? EMPTY_COUNTS)) continue
          const at = now()
          counts.set(id, {
            id,
            ...copy(values),
            created_at_utc: stored?.created_at_utc ?? at,
            updated_at_utc: at,
            deleted_at_utc: null,
          })
          written++
        }
        return written
      },
    },

    async writeVersionsIn(_tx, changes) {
      for (const [id, versions] of changes.budgets ?? []) {
        await repos.budgets.replaceVersions(id, versions)
      }
      for (const [id, versions] of changes.periods ?? []) {
        await repos.periods.replaceVersions(id, versions)
      }
    },
  }
  return repos
}
