import type { Database, SqlExecutor } from '../../Database'
import type { BudgetPeriod } from '../../types'
import { asShortId, newShortId, type ShortId } from '../../shortId'
import { nameBasedId, type UUID } from '../../uuid'
import {
  historyFromColumn,
  historyToColumn,
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  jsonArrayFromColumn,
  jsonArrayToColumn,
  shortIdFromColumn,
} from '../../columnMappers'
import {
  decodePeriodHistory,
  encodePeriodHistory,
  sameApartFromRestarts,
} from '@/budgets/history'
import type { BudgetPeriodsRepository, FollowingVersion } from '@/budgets/repository'
import type { BudgetPeriodVersion, PeriodDefinition, PeriodStart, StartRuns } from '@/budgets/types'
import { assertDistinctDays, budgetRow, type Clock } from './budgets'

// The `budget_periods` table (migration 008): a named period's definitions as
// one cumulative `history` (data design §2), and its manual starts. A start
// for the whole period is an item of the period's `starts` (sorted by day,
// distinct): its day, or {date, runs} for one that runs one full period. A
// start for one budget is a {period_id, date} in the budget's `starts`
// (sorted by date, then period), with `runs` added only for one full period.
// Reading takes either form; a start without `runs` runs to the period's end.
// A start's id is name-based on the period, the budget (or 'all') and the day,
// so there is one per day, and its timestamps are those of the row holding it.

type PeriodRow = {
  id: string
  name: string
  history: string
  starts: string
  archived_at_utc: string | null
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

/** A row holding starts: a period's (days) or a budget's ({period_id, date}). */
type StartsRow = {
  owner: 'period' | 'budget'
  id: string
  starts: string
  created_at_utc: string
  updated_at_utc: string
}

/** One of a whole period's starts as stored: its day, or {date, runs} for one full period. */
type PeriodStartJson = string | { date: string; runs?: string }

/** One of a budget's own starts as stored, keys in this order; `runs` only for one full period. */
type BudgetStartJson = { period_id: string; date: string; runs?: string }

/** A start as read from a row. */
type StoredStart = { date: string; runs: StartRuns }
type StoredBudgetStart = StoredStart & { period_id: string }

function rowToPeriod(row: PeriodRow): BudgetPeriod {
  return {
    id: shortIdFromColumn(row.id),
    name: row.name,
    archived_at_utc: instantFromNullableColumn(row.archived_at_utc),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function startId(periodId: string, budgetId: string | null, date: string): UUID {
  return nameBasedId('budget_period_starts', periodId, budgetId ?? 'all', date)
}

function startOf(
  periodId: string,
  budgetId: string | null,
  start: StoredStart,
  row: { created_at_utc: string; updated_at_utc: string },
): PeriodStart {
  return {
    id: startId(periodId, budgetId, start.date),
    period_id: asShortId(periodId),
    budget_id: budgetId === null ? null : asShortId(budgetId),
    date: start.date,
    runs: start.runs,
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: null,
  }
}

/** Anything but one full period runs to the period's end, a start stored without `runs` too. */
function runsOf(value: unknown): StartRuns {
  return value === 'one_period' ? 'one_period' : 'to_period_end'
}

function periodStarts(text: string): StoredStart[] {
  return jsonArrayFromColumn<PeriodStartJson>(text).map((s) =>
    typeof s === 'string'
      ? { date: s, runs: 'to_period_end' }
      : { date: s.date, runs: runsOf(s.runs) },
  )
}

function budgetStarts(text: string): StoredBudgetStart[] {
  return jsonArrayFromColumn<BudgetStartJson>(text).map(({ period_id, date, runs }) => ({
    period_id,
    date,
    runs: runsOf(runs),
  }))
}

function periodStartsToColumn(starts: readonly StoredStart[]): string {
  return jsonArrayToColumn(
    [...starts]
      .sort((a, b) => compareText(a.date, b.date))
      .map(({ date, runs }): PeriodStartJson => (runs === 'one_period' ? { date, runs } : date)),
  )
}

function budgetStartsToColumn(starts: readonly StoredBudgetStart[]): string {
  return jsonArrayToColumn(
    [...starts]
      .sort((a, b) => compareText(a.date, b.date) || compareText(a.period_id, b.period_id))
      .map(
        ({ period_id, date, runs }): BudgetStartJson =>
          runs === 'one_period' ? { period_id, date, runs } : { period_id, date },
      ),
  )
}

/** The live period row; throws when there is none. */
async function periodRow(ex: SqlExecutor, id: ShortId): Promise<PeriodRow> {
  const rows = await ex.exec<PeriodRow>(
    'SELECT * FROM budget_periods WHERE id = ? AND deleted_at_utc IS NULL',
    [id],
  )
  if (rows.length === 0) throw new Error(`Period ${id} not found`)
  return rows[0]!
}

function definitionsOf(row: PeriodRow): FollowingVersion<PeriodDefinition>[] {
  return decodePeriodHistory(historyFromColumn(row.history, row.name), row.name)
}

/**
 * `replaceVersions` on a database transaction the caller holds, stamping
 * `stamp`; returns whether it wrote. Throws for an unknown period.
 */
export async function replacePeriodVersionsIn(
  tx: SqlExecutor,
  id: ShortId,
  versions: readonly FollowingVersion<PeriodDefinition>[],
  stamp: string,
): Promise<boolean> {
  assertDistinctDays(versions)
  const row = await periodRow(tx, id)
  const history = historyToColumn(encodePeriodHistory(versions))
  const written = decodePeriodHistory(historyFromColumn(history, row.name), row.name)
  // A restart marker alone (PERIOD-13.5) never makes a write.
  if (sameApartFromRestarts(written, definitionsOf(row))) return false
  await tx.run('UPDATE budget_periods SET history = ?, updated_at_utc = ? WHERE id = ?', [
    history,
    stamp,
    id,
  ])
  return true
}

export class SqliteBudgetPeriodsRepository implements BudgetPeriodsRepository {
  constructor(
    private db: Database,
    private now: Clock,
  ) {}

  private stamp(): string {
    return instantToColumn(this.now())
  }

  async create(name: string, from: string, definition: PeriodDefinition): Promise<BudgetPeriod> {
    const stamp = this.stamp()
    const row: PeriodRow = {
      id: newShortId(),
      name,
      history: historyToColumn(encodePeriodHistory([{ from, value: definition }])),
      starts: '[]',
      archived_at_utc: null,
      created_at_utc: stamp,
      updated_at_utc: stamp,
      deleted_at_utc: null,
    }
    await this.db.run(
      `INSERT INTO budget_periods (id, name, history, starts, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.id, row.name, row.history, row.starts, stamp, stamp],
    )
    return rowToPeriod(row)
  }

  async findById(id: ShortId): Promise<BudgetPeriod | null> {
    const rows = await this.db.exec<PeriodRow>(
      'SELECT * FROM budget_periods WHERE id = ? AND deleted_at_utc IS NULL',
      [id],
    )
    return rows.length === 0 ? null : rowToPeriod(rows[0]!)
  }

  async list(): Promise<BudgetPeriod[]> {
    const rows = await this.db.exec<PeriodRow>(
      'SELECT * FROM budget_periods WHERE deleted_at_utc IS NULL ORDER BY name, id',
    )
    return rows.map(rowToPeriod)
  }

  async rename(id: ShortId, name: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const row = await periodRow(tx, id)
      if (row.name === name) return
      await tx.run('UPDATE budget_periods SET name = ?, updated_at_utc = ? WHERE id = ?', [
        name,
        this.stamp(),
        id,
      ])
    })
  }

  async setArchived(id: ShortId, archived: boolean): Promise<void> {
    await this.db.transaction(async (tx) => {
      const row = await periodRow(tx, id)
      const stamp = this.stamp()
      const archivedAt = archived ? (row.archived_at_utc ?? stamp) : null
      if (archivedAt === row.archived_at_utc) return
      await tx.run(
        'UPDATE budget_periods SET archived_at_utc = ?, updated_at_utc = ? WHERE id = ?',
        [archivedAt, stamp, id],
      )
    })
  }

  async listVersions(): Promise<BudgetPeriodVersion[]> {
    const rows = await this.db.exec<PeriodRow>(
      'SELECT * FROM budget_periods WHERE deleted_at_utc IS NULL ORDER BY id',
    )
    return rows.flatMap((row) =>
      definitionsOf(row).map(
        (v): BudgetPeriodVersion => ({
          id: nameBasedId('budget_period_versions', row.id, v.from),
          period_id: shortIdFromColumn(row.id),
          from: v.from,
          definition: v.value,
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
    periodId: ShortId,
    versions: readonly FollowingVersion<PeriodDefinition>[],
  ): Promise<void> {
    await this.db.transaction((tx) => replacePeriodVersionsIn(tx, periodId, versions, this.stamp()))
  }

  async listStarts(): Promise<PeriodStart[]> {
    // One statement, so the two tables are read as of one moment.
    const rows = await this.db.exec<StartsRow>(
      `SELECT 'period' AS owner, id, starts, created_at_utc, updated_at_utc
       FROM budget_periods WHERE deleted_at_utc IS NULL
       UNION ALL
       SELECT 'budget' AS owner, id, starts, created_at_utc, updated_at_utc
       FROM budgets WHERE deleted_at_utc IS NULL`,
    )
    return rows
      .flatMap((row) =>
        row.owner === 'period'
          ? periodStarts(row.starts).map((s) => startOf(row.id, null, s, row))
          : budgetStarts(row.starts).map((s) => startOf(s.period_id, row.id, s, row)),
      )
      .sort((a, b) => compareText(a.date, b.date) || compareText(a.id, b.id))
  }

  async addStart(
    periodId: ShortId,
    budgetId: ShortId | null,
    date: string,
    runs: StartRuns = 'to_period_end',
  ): Promise<PeriodStart> {
    const start: StoredStart = { date, runs }
    return this.db.transaction(async (tx) => {
      const period = await periodRow(tx, periodId)
      if (budgetId === null) {
        const starts = periodStarts(period.starts)
        // A start already on the day takes the new `runs`; the same one again writes nothing.
        if (starts.find((s) => s.date === date)?.runs !== runs) {
          const stamp = this.stamp()
          await tx.run('UPDATE budget_periods SET starts = ?, updated_at_utc = ? WHERE id = ?', [
            periodStartsToColumn([...starts.filter((s) => s.date !== date), start]),
            stamp,
            periodId,
          ])
          period.updated_at_utc = stamp
        }
        return startOf(periodId, null, start, period)
      }
      const budget = await budgetRow(tx, budgetId)
      const starts = budgetStarts(budget.starts)
      const same = (s: StoredBudgetStart) => s.period_id === periodId && s.date === date
      if (starts.find(same)?.runs !== runs) {
        const stamp = this.stamp()
        await tx.run('UPDATE budgets SET starts = ?, updated_at_utc = ? WHERE id = ?', [
          budgetStartsToColumn([
            ...starts.filter((s) => !same(s)),
            { period_id: periodId, ...start },
          ]),
          stamp,
          budgetId,
        ])
        budget.updated_at_utc = stamp
      }
      return startOf(periodId, budgetId, start, budget)
    })
  }

  async removeStart(id: UUID): Promise<void> {
    await this.db.transaction(async (tx) => {
      const periods = await tx.exec<{ id: string; starts: string }>(
        'SELECT id, starts FROM budget_periods WHERE deleted_at_utc IS NULL',
      )
      for (const row of periods) {
        const starts = periodStarts(row.starts)
        const kept = starts.filter((s) => startId(row.id, null, s.date) !== id)
        if (kept.length === starts.length) continue
        await tx.run('UPDATE budget_periods SET starts = ?, updated_at_utc = ? WHERE id = ?', [
          periodStartsToColumn(kept),
          this.stamp(),
          row.id,
        ])
        return
      }
      const budgets = await tx.exec<{ id: string; starts: string }>(
        'SELECT id, starts FROM budgets WHERE deleted_at_utc IS NULL',
      )
      for (const row of budgets) {
        const starts = budgetStarts(row.starts)
        const kept = starts.filter((s) => startId(s.period_id, row.id, s.date) !== id)
        if (kept.length === starts.length) continue
        await tx.run('UPDATE budgets SET starts = ?, updated_at_utc = ? WHERE id = ?', [
          budgetStartsToColumn(kept),
          this.stamp(),
          row.id,
        ])
        return
      }
    })
  }
}
