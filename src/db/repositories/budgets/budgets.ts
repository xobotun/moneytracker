import type { Database, SqlExecutor } from '../../Database'
import { reviveIconPicture } from '../../lookOwners'
import type { Budget } from '../../types'
import { newShortId, type ShortId } from '../../shortId'
import { nameBasedId } from '../../uuid'
import {
  historyFromColumn,
  historyToColumn,
  iconFromNullableColumn,
  iconToNullableColumn,
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  shortIdFromColumn,
} from '../../columnMappers'
import {
  NOT_PLACED,
  decodeBudgetHistory,
  encodeBudgetHistory,
  type Anchored,
  type BudgetTimelines,
  type Place,
  sameApartFromRestarts,
} from '@/budgets/history'
import type {
  BudgetCreateInput,
  BudgetsRepository,
  BudgetUpdateInput,
  FollowingVersion,
} from '@/budgets/repository'
import type { BudgetSettings, BudgetVersion } from '@/budgets/types'

// The `budgets` table (migration 008). A budget's settings versions and its
// place on the page are one cumulative `history` (data design §2, the codec in
// src/budgets/history.ts); its own manual starts are the `starts` array, which
// ./periods.ts reads and writes. A write that changes nothing writes nothing:
// a history is compared as it reads back (decoded), never as text, so another
// key order or a history rewritten outside the codec is no change.

export type BudgetRow = {
  id: string
  name: string
  colour: string | null
  icon: string | null
  history: string
  starts: string
  archived_at_utc: string | null
  hidden_at_utc: string | null
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

export type Clock = () => Date

function rowToBudget(row: BudgetRow): Budget {
  return {
    id: shortIdFromColumn(row.id),
    name: row.name,
    colour: row.colour,
    icon: iconFromNullableColumn(row.icon),
    archived_at_utc: instantFromNullableColumn(row.archived_at_utc),
    hidden_at_utc: instantFromNullableColumn(row.hidden_at_utc),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

/** Refuses two versions on one day, before anything is written. */
export function assertDistinctDays(versions: readonly { from: string }[]): void {
  const seen = new Set<string>()
  for (const { from } of versions) {
    if (seen.has(from)) throw new RangeError(`Two versions start on ${from}`)
    seen.add(from)
  }
}

/** Every live budget row, by id. */
export function liveBudgetRows(ex: SqlExecutor): Promise<BudgetRow[]> {
  return ex.exec<BudgetRow>('SELECT * FROM budgets WHERE deleted_at_utc IS NULL ORDER BY id')
}

/** The live budget row; throws when there is none. */
export async function budgetRow(ex: SqlExecutor, id: ShortId): Promise<BudgetRow> {
  const rows = await ex.exec<BudgetRow>(
    'SELECT * FROM budgets WHERE id = ? AND deleted_at_utc IS NULL',
    [id],
  )
  if (rows.length === 0) throw new Error(`Budget ${id} not found`)
  return rows[0]!
}

/** The row's history as settings and places timelines; errors name the budget. */
export function budgetTimelines(row: BudgetRow): BudgetTimelines {
  return decodeBudgetHistory(historyFromColumn(row.history, row.name), row.name)
}

/**
 * The `history` text for `next`, or null when it reads back as `stored` (the
 * row's own timelines): the same settings, `follows` markers, places and their
 * named periods. A restart marker alone (PERIOD-13.5) never makes a write.
 */
export function changedBudgetHistory(
  row: BudgetRow,
  stored: BudgetTimelines,
  next: BudgetTimelines,
): string | null {
  const text = historyToColumn(encodeBudgetHistory(next))
  const written = decodeBudgetHistory(historyFromColumn(text, row.name), row.name)
  return sameApartFromRestarts(written, stored) ? null : text
}

/**
 * The places to keep with new settings `versions`. When the first settings day
 * moves earlier (a start moved earlier) and a place starts on the old start (a
 * place folded into the first entry: a new budget placed from the period
 * holding today, call 45), that place moves back with it, but not before
 * `placeFloor` (call 51): a group keeps out nothing for it in the periods
 * before unasked. Without a floor no place moves.
 */
function placesKept(
  stored: BudgetTimelines,
  versions: readonly FollowingVersion<BudgetSettings | null>[],
  placeFloor: string | undefined,
): Anchored<Place>[] {
  const [first, ...rest] = stored.places
  const oldStart = stored.settings[0]?.from
  if (
    placeFloor === undefined ||
    first === undefined ||
    oldStart === undefined ||
    first.from !== oldStart
  ) {
    return stored.places
  }
  const start = versions.reduce<string | null>(
    (min, v) => (min === null || v.from < min ? v.from : min),
    null,
  )
  if (start === null) return stored.places
  const from = start > placeFloor ? start : placeFloor
  return from < oldStart ? [{ ...first, from }, ...rest] : stored.places
}

/** The `history` text that makes `versions` the budget's settings, its places kept (`placesKept`); null when unchanged. */
function settingsHistory(
  row: BudgetRow,
  versions: readonly FollowingVersion<BudgetSettings | null>[],
  placeFloor?: string,
): string | null {
  const stored = budgetTimelines(row)
  return changedBudgetHistory(row, stored, {
    settings: [...versions],
    places: placesKept(stored, versions, placeFloor),
  })
}

/**
 * `replaceVersions` on a database transaction the caller holds, stamping
 * `stamp`; returns whether it wrote. Throws for an unknown budget.
 */
export async function replaceBudgetVersionsIn(
  tx: SqlExecutor,
  id: ShortId,
  versions: readonly FollowingVersion<BudgetSettings | null>[],
  stamp: string,
  placeFloor?: string,
): Promise<boolean> {
  assertDistinctDays(versions)
  const row = await budgetRow(tx, id)
  const history = settingsHistory(row, versions, placeFloor)
  if (history === null) return false
  await tx.run('UPDATE budgets SET history = ?, updated_at_utc = ? WHERE id = ?', [
    history,
    stamp,
    id,
  ])
  return true
}

export class SqliteBudgetsRepository implements BudgetsRepository {
  constructor(
    private db: Database,
    private now: Clock,
  ) {}

  private stamp(): string {
    return instantToColumn(this.now())
  }

  async create(input: BudgetCreateInput, from: string, settings: BudgetSettings): Promise<Budget> {
    const stamp = this.stamp()
    const row: BudgetRow = {
      id: newShortId(),
      name: input.name,
      colour: input.colour,
      icon: iconToNullableColumn(input.icon),
      history: historyToColumn(
        encodeBudgetHistory({
          settings: [{ from, value: settings }],
          places: [{ from, value: NOT_PLACED, period_id: null }],
        }),
      ),
      starts: '[]',
      archived_at_utc: null,
      hidden_at_utc: null,
      created_at_utc: stamp,
      updated_at_utc: stamp,
      deleted_at_utc: null,
    }
    await this.db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO budgets (id, name, colour, icon, history, starts, created_at_utc, updated_at_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.id, row.name, row.colour, row.icon, row.history, row.starts, stamp, stamp],
      )
      // Its picture may have been deleted as unused meanwhile (TAGS-04.21).
      await reviveIconPicture(tx, input.icon, stamp)
    })
    return rowToBudget(row)
  }

  async findById(id: ShortId): Promise<Budget | null> {
    const rows = await this.db.exec<BudgetRow>(
      'SELECT * FROM budgets WHERE id = ? AND deleted_at_utc IS NULL',
      [id],
    )
    return rows.length === 0 ? null : rowToBudget(rows[0]!)
  }

  async list(): Promise<Budget[]> {
    const rows = await this.db.exec<BudgetRow>(
      'SELECT * FROM budgets WHERE deleted_at_utc IS NULL ORDER BY created_at_utc, id',
    )
    return rows.map(rowToBudget)
  }

  async update(id: ShortId, patch: BudgetUpdateInput): Promise<void> {
    await this.db.transaction(async (tx) => {
      const row = await budgetRow(tx, id)
      const name = patch.name !== undefined ? patch.name : row.name
      const colour = patch.colour !== undefined ? patch.colour : row.colour
      const icon = patch.icon !== undefined ? iconToNullableColumn(patch.icon) : row.icon
      if (name === row.name && colour === row.colour && icon === row.icon) return
      const stamp = this.stamp()
      await tx.run(
        'UPDATE budgets SET name = ?, colour = ?, icon = ?, updated_at_utc = ? WHERE id = ?',
        [name, colour, icon, stamp, id],
      )
      // Its picture may have been deleted as unused meanwhile (TAGS-04.21).
      await reviveIconPicture(tx, patch.icon, stamp)
    })
  }

  async setArchived(
    id: ShortId,
    archived: boolean,
    versions?: readonly FollowingVersion<BudgetSettings | null>[],
  ): Promise<void> {
    if (versions !== undefined) assertDistinctDays(versions)
    await this.db.transaction(async (tx) => {
      const row = await budgetRow(tx, id)
      const history = versions === undefined ? null : settingsHistory(row, versions)
      const stamp = this.stamp()
      const archivedAt = archived ? (row.archived_at_utc ?? stamp) : null
      const hiddenAt = archived ? row.hidden_at_utc : null
      if (
        history === null &&
        archivedAt === row.archived_at_utc &&
        hiddenAt === row.hidden_at_utc
      ) {
        return
      }
      await tx.run(
        `UPDATE budgets SET history = ?, archived_at_utc = ?, hidden_at_utc = ?, updated_at_utc = ?
         WHERE id = ?`,
        [history ?? row.history, archivedAt, hiddenAt, stamp, id],
      )
    })
  }

  async restoreArchived(
    id: ShortId,
    archivedAt: Date | null,
    hiddenAt: Date | null,
    versions: readonly FollowingVersion<BudgetSettings | null>[],
  ): Promise<void> {
    assertDistinctDays(versions)
    await this.db.transaction(async (tx) => {
      const row = await budgetRow(tx, id)
      const history = settingsHistory(row, versions)
      const archived = archivedAt === null ? null : instantToColumn(archivedAt)
      const hidden = archived === null || hiddenAt === null ? null : instantToColumn(hiddenAt)
      if (history === null && archived === row.archived_at_utc && hidden === row.hidden_at_utc) {
        return
      }
      await tx.run(
        `UPDATE budgets SET history = ?, archived_at_utc = ?, hidden_at_utc = ?, updated_at_utc = ?
         WHERE id = ?`,
        [history ?? row.history, archived, hidden, this.stamp(), id],
      )
    })
  }

  async setHidden(id: ShortId, hidden: boolean): Promise<void> {
    await this.db.transaction(async (tx) => {
      const row = await budgetRow(tx, id)
      if (hidden && row.archived_at_utc === null) {
        throw new Error(`Budget ${id} is not archived, so it cannot be hidden`)
      }
      const stamp = this.stamp()
      const hiddenAt = hidden ? (row.hidden_at_utc ?? stamp) : null
      if (hiddenAt === row.hidden_at_utc) return
      await tx.run('UPDATE budgets SET hidden_at_utc = ?, updated_at_utc = ? WHERE id = ?', [
        hiddenAt,
        stamp,
        id,
      ])
    })
  }

  async listVersions(): Promise<BudgetVersion[]> {
    const rows = await liveBudgetRows(this.db)
    return rows.flatMap((row) =>
      budgetTimelines(row).settings.map(
        (v): BudgetVersion => ({
          id: nameBasedId('budget_versions', row.id, v.from),
          budget_id: shortIdFromColumn(row.id),
          from: v.from,
          settings: v.value,
          follows: v.follows === true,
          from_restart: v.from_restart ?? null,
          created_at_utc: instantFromColumn(row.created_at_utc),
          updated_at_utc: instantFromColumn(row.updated_at_utc),
          deleted_at_utc: null,
        }),
      ),
    )
  }

  async replaceVersions(
    budgetId: ShortId,
    versions: readonly FollowingVersion<BudgetSettings | null>[],
    placeFloor?: string,
  ): Promise<void> {
    await this.db.transaction((tx) =>
      replaceBudgetVersionsIn(tx, budgetId, versions, this.stamp(), placeFloor),
    )
  }
}
