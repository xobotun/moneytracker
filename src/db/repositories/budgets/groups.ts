import type { Database, SqlExecutor } from '../../Database'
import { reviveIconPicture } from '../../lookOwners'
import type { BudgetGroup } from '../../types'
import { newShortId, type ShortId } from '../../shortId'
import { nameBasedId } from '../../uuid'
import {
  historyFromColumn,
  historyToColumn,
  iconFromColumn,
  iconToColumn,
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  shortIdFromColumn,
} from '../../columnMappers'
import {
  assembleArrangements,
  decodeGroupHistory,
  disassembleArrangements,
  encodeGroupHistory,
  type Anchored,
  type GroupState,
  type Place,
  sameApartFromRestarts,
} from '@/budgets/history'
import type {
  ArrangementVersionInput,
  BudgetGroupInput,
  BudgetGroupsRepository,
  StoredPlaces,
} from '@/budgets/repository'
import type { ArrangementVersion } from '@/budgets/types'
import {
  budgetTimelines,
  changedBudgetHistory,
  liveBudgetRows,
  type BudgetRow,
  type Clock,
} from './budgets'

// The `budget_groups` table (migration 008), and the page order: a budget's
// group and place are fields of the budget's history, a group's place among
// the groups, its two switches and its end are its own history (data design
// §3). Reading assembles the page orders from both; writing splits them back
// and writes only the budgets and groups whose history changes, in one
// database transaction.

type GroupRow = {
  id: string
  name: string
  icon: string
  colour: string
  history: string
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

function rowToGroup(row: GroupRow): BudgetGroup {
  return {
    id: shortIdFromColumn(row.id),
    name: row.name,
    icon: iconFromColumn(row.icon),
    colour: row.colour,
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

function liveGroupRows(ex: SqlExecutor): Promise<GroupRow[]> {
  return ex.exec<GroupRow>('SELECT * FROM budget_groups WHERE deleted_at_utc IS NULL ORDER BY id')
}

function groupTimeline(row: GroupRow): Anchored<GroupState>[] {
  return decodeGroupHistory(historyFromColumn(row.history, row.name), row.name)
}

export class SqliteBudgetGroupsRepository implements BudgetGroupsRepository {
  constructor(
    private db: Database,
    private now: Clock,
  ) {}

  private stamp(): string {
    return instantToColumn(this.now())
  }

  async create(input: BudgetGroupInput): Promise<BudgetGroup> {
    const stamp = this.stamp()
    const row: GroupRow = {
      id: newShortId(),
      name: input.name,
      icon: iconToColumn(input.icon),
      colour: input.colour,
      history: '[]',
      created_at_utc: stamp,
      updated_at_utc: stamp,
      deleted_at_utc: null,
    }
    await this.db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO budget_groups (id, name, icon, colour, history, created_at_utc, updated_at_utc)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.id, row.name, row.icon, row.colour, row.history, stamp, stamp],
      )
      // Its picture may have been deleted as unused meanwhile (TAGS-04.21).
      await reviveIconPicture(tx, input.icon, stamp)
    })
    return rowToGroup(row)
  }

  async list(): Promise<BudgetGroup[]> {
    const rows = await this.db.exec<GroupRow>(
      'SELECT * FROM budget_groups WHERE deleted_at_utc IS NULL ORDER BY created_at_utc, id',
    )
    return rows.map(rowToGroup)
  }

  async update(id: ShortId, patch: Partial<BudgetGroupInput>): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx.exec<GroupRow>(
        'SELECT * FROM budget_groups WHERE id = ? AND deleted_at_utc IS NULL',
        [id],
      )
      const row = rows[0]
      if (row === undefined) throw new Error(`Group ${id} not found`)
      const name = patch.name !== undefined ? patch.name : row.name
      const icon = patch.icon !== undefined ? iconToColumn(patch.icon) : row.icon
      const colour = patch.colour !== undefined ? patch.colour : row.colour
      if (name === row.name && icon === row.icon && colour === row.colour) return
      const stamp = this.stamp()
      await tx.run(
        'UPDATE budget_groups SET name = ?, icon = ?, colour = ?, updated_at_utc = ? WHERE id = ?',
        [name, icon, colour, stamp, id],
      )
      // Its picture may have been deleted as unused meanwhile (TAGS-04.21).
      await reviveIconPicture(tx, patch.icon, stamp)
    })
  }

  /**
   * The page orders over every live budget and group. An order's id is
   * name-based on its day; its timestamps are the latest updated_at_utc among
   * the rows holding a history entry that day.
   */
  async listArrangements(): Promise<ArrangementVersion[]> {
    const [budgets, groups] = await this.liveRows()
    const places = new Map<ShortId, Anchored<Place>[]>()
    const states = new Map<ShortId, Anchored<GroupState>[]>()
    const stampOn = new Map<string, string>()
    const holds = (row: BudgetRow | GroupRow) => {
      for (const { from } of historyFromColumn(row.history, row.name)) {
        const latest = stampOn.get(from)
        if (latest === undefined || latest < row.updated_at_utc)
          stampOn.set(from, row.updated_at_utc)
      }
    }
    for (const row of budgets) {
      places.set(shortIdFromColumn(row.id), budgetTimelines(row).places)
      holds(row)
    }
    for (const row of groups) {
      states.set(shortIdFromColumn(row.id), groupTimeline(row))
      holds(row)
    }
    return assembleArrangements(places, states).map((v): ArrangementVersion => {
      const stamp = stampOn.get(v.from)!
      return {
        id: nameBasedId('budget_arrangements', v.from),
        from: v.from,
        arrangement: v.value,
        period_id: v.period_id,
        from_restart: v.from_restart ?? null,
        created_at_utc: instantFromColumn(stamp),
        updated_at_utc: instantFromColumn(stamp),
        deleted_at_utc: null,
      }
    })
  }

  async listPlaces(): Promise<StoredPlaces> {
    const [budgets, groups] = await this.liveRows()
    return {
      places: new Map(budgets.map((row) => [shortIdFromColumn(row.id), budgetTimelines(row).places])),
      groups: new Map(groups.map((row) => [shortIdFromColumn(row.id), groupTimeline(row)])),
    }
  }

  /** Every live budget's and group's row, read in one database transaction. */
  private liveRows(): Promise<readonly [BudgetRow[], GroupRow[]]> {
    return this.db.transaction(
      async (tx) => [await liveBudgetRows(tx), await liveGroupRows(tx)] as const,
    )
  }

  /** Splits the page orders into every live budget's places and group's history. */
  async replaceArrangements(versions: readonly ArrangementVersionInput[]): Promise<void> {
    const stamp = this.stamp()
    await this.db.transaction(async (tx) => {
      const budgets = await liveBudgetRows(tx)
      const groups = await liveGroupRows(tx)
      const split = disassembleArrangements(
        versions,
        budgets.map((row) => shortIdFromColumn(row.id)),
        groups.map((row) => shortIdFromColumn(row.id)),
      )
      for (const row of budgets) {
        const stored = budgetTimelines(row)
        const history = changedBudgetHistory(row, stored, {
          settings: stored.settings,
          places: split.places.get(shortIdFromColumn(row.id)) ?? [],
        })
        if (history === null) continue
        await tx.run('UPDATE budgets SET history = ?, updated_at_utc = ? WHERE id = ?', [
          history,
          stamp,
          row.id,
        ])
      }
      for (const row of groups) {
        const history = historyToColumn(
          encodeGroupHistory(split.groups.get(shortIdFromColumn(row.id)) ?? []),
        )
        const written = decodeGroupHistory(historyFromColumn(history, row.name), row.name)
        // A restart marker alone (PERIOD-13.5) never makes a write.
        if (sameApartFromRestarts(written, groupTimeline(row))) continue
        await tx.run('UPDATE budget_groups SET history = ?, updated_at_utc = ? WHERE id = ?', [
          history,
          stamp,
          row.id,
        ])
      }
    })
  }
}
