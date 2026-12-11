import type { Database } from '../../Database'
import type { BudgetMove } from '../../types'
import type { ShortId } from '../../shortId'
import { newId, type UUID } from '../../uuid'
import {
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  moneyFromRow,
  moneyToColumns,
  optionalTextToColumn,
  shortIdFromNullableColumn,
  uuidFromColumn,
  uuidFromNullableColumn,
} from '../../columnMappers'
import type { BudgetMoveInput, BudgetMovesRepository } from '@/budgets/repository'
import type { Clock } from './budgets'

// The `budget_moves` table (migration 008): money moved between budgets,
// periods of one budget, or Outside. A side with a budget names its period by
// a day inside it (`period_date__from` / `__to`); Outside has neither.

/** The columns a move's input sets, in table order. */
type MoveColumns = {
  made_on: string
  budget_id__from: string | null
  period_date__from: string | null
  budget_id__to: string | null
  period_date__to: string | null
  amount_value: number
  amount_scale: number
  amount_currency: string
  note: string | null
  spread_of: string | null
}

type MoveRow = MoveColumns & {
  id: string
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

const MOVE_COLUMNS = [
  'made_on',
  'budget_id__from',
  'period_date__from',
  'budget_id__to',
  'period_date__to',
  'amount_value',
  'amount_scale',
  'amount_currency',
  'note',
  'spread_of',
] as const satisfies readonly (keyof MoveColumns)[]

function moveToColumns(input: BudgetMoveInput): MoveColumns {
  const amount = moneyToColumns('amount', input.amount)
  return {
    made_on: input.made_on,
    budget_id__from: input.from_budget_id,
    period_date__from: input.from_date,
    budget_id__to: input.to_budget_id,
    period_date__to: input.to_date,
    amount_value: amount.amount_value as number,
    amount_scale: amount.amount_scale as number,
    amount_currency: amount.amount_currency as string,
    note: optionalTextToColumn(input.note),
    spread_of: input.spread_of,
  }
}

function rowToInput(row: MoveColumns): BudgetMoveInput {
  return {
    made_on: row.made_on,
    from_budget_id: shortIdFromNullableColumn(row.budget_id__from),
    from_date: row.period_date__from,
    to_budget_id: shortIdFromNullableColumn(row.budget_id__to),
    to_date: row.period_date__to,
    amount: moneyFromRow('amount', row),
    note: row.note,
    spread_of: uuidFromNullableColumn(row.spread_of),
  }
}

function rowToMove(row: MoveRow): BudgetMove {
  return {
    id: uuidFromColumn(row.id),
    ...rowToInput(row),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

export class SqliteBudgetMovesRepository implements BudgetMovesRepository {
  constructor(
    private db: Database,
    private now: Clock,
  ) {}

  private stamp(): string {
    return instantToColumn(this.now())
  }

  async create(inputs: readonly BudgetMoveInput[]): Promise<BudgetMove[]> {
    return this.write(null, inputs)
  }

  async replaceSpread(
    transactionId: UUID,
    budgetId: ShortId,
    inputs: readonly BudgetMoveInput[],
  ): Promise<BudgetMove[]> {
    return this.write({ transactionId, budgetId }, inputs)
  }

  /** Soft-deletes the live moves `replacing` names (a purchase's spread in a budget), then inserts `inputs`: one database transaction. */
  private async write(
    replacing: { transactionId: UUID; budgetId: ShortId } | null,
    inputs: readonly BudgetMoveInput[],
  ): Promise<BudgetMove[]> {
    const stamp = this.stamp()
    const rows = inputs.map(
      (input): MoveRow => ({
        id: newId(),
        ...moveToColumns(input),
        created_at_utc: stamp,
        updated_at_utc: stamp,
        deleted_at_utc: null,
      }),
    )
    await this.db.transaction(async (tx) => {
      if (replacing !== null) {
        await tx.run(
          `UPDATE budget_moves SET deleted_at_utc = ?, updated_at_utc = ?
           WHERE spread_of = ? AND budget_id__to = ? AND deleted_at_utc IS NULL`,
          [stamp, stamp, replacing.transactionId, replacing.budgetId],
        )
      }
      for (const row of rows) {
        await tx.run(
          `INSERT INTO budget_moves (id, ${MOVE_COLUMNS.join(', ')}, created_at_utc, updated_at_utc)
           VALUES (?, ${MOVE_COLUMNS.map(() => '?').join(', ')}, ?, ?)`,
          [row.id, ...MOVE_COLUMNS.map((c) => row[c]), stamp, stamp],
        )
      }
    })
    return rows.map(rowToMove)
  }

  async list(): Promise<BudgetMove[]> {
    const rows = await this.db.exec<MoveRow>(
      'SELECT * FROM budget_moves WHERE deleted_at_utc IS NULL ORDER BY made_on, id',
    )
    return rows.map(rowToMove)
  }

  /** Changes the keys `patch` gives; a key given as undefined is left as it is. */
  async update(id: UUID, patch: Partial<BudgetMoveInput>): Promise<void> {
    await this.db.transaction(async (tx) => {
      const rows = await tx.exec<MoveRow>('SELECT * FROM budget_moves WHERE id = ?', [id])
      const row = rows[0]
      if (row === undefined) throw new Error(`Move ${id} not found`)
      const given = Object.fromEntries(
        Object.entries(patch).filter(([, value]) => value !== undefined),
      ) as Partial<BudgetMoveInput>
      const next = moveToColumns({ ...rowToInput(row), ...given })
      if (MOVE_COLUMNS.every((c) => next[c] === row[c])) return
      await tx.run(
        `UPDATE budget_moves SET ${MOVE_COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at_utc = ?
         WHERE id = ?`,
        [...MOVE_COLUMNS.map((c) => next[c]), this.stamp(), id],
      )
    })
  }

  async remove(ids: readonly UUID[]): Promise<void> {
    await this.setDeleted(ids, true)
  }

  async restore(ids: readonly UUID[]): Promise<void> {
    await this.setDeleted(ids, false)
  }

  /** Soft-deletes or brings back the moves that are not so already; unknown ids are skipped. */
  private async setDeleted(ids: readonly UUID[], deleted: boolean): Promise<void> {
    const stamp = this.stamp()
    await this.db.transaction(async (tx) => {
      for (const id of ids) {
        const rows = await tx.exec<{ deleted_at_utc: string | null }>(
          'SELECT deleted_at_utc FROM budget_moves WHERE id = ?',
          [id],
        )
        const row = rows[0]
        if (row === undefined || (row.deleted_at_utc !== null) === deleted) continue
        await tx.run(
          'UPDATE budget_moves SET deleted_at_utc = ?, updated_at_utc = ? WHERE id = ?',
          [deleted ? stamp : null, stamp, id],
        )
      }
    })
  }
}
