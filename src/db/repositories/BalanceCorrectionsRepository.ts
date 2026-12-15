import type { Database, SqlExecutor } from '../Database'
import { recalculateBalances } from '../balances'
import type { BalanceCorrection } from '../types'
import {
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  localMomentFromRow,
  localMomentToColumns,
  moneyFromRow,
  moneyToColumns,
  optionalTextToColumn,
  shortIdFromColumn,
  shortIdFromNullableColumn,
  uuidFromColumn,
} from '../columnMappers'
import { assertTagReferences, singleReference } from './transactionRules'
import type { ShortId } from '../shortId'
import { newId, type UUID } from '../uuid'

// Balance corrections (migration 009; docs/plans/2026-11-29-balance-corrections-design.md): at a
// moment, an account holds exactly an amount. Every write rebuilds the account's cached balance
// in the same database transaction, as a transaction write does.

type CorrectionRow = {
  id: string
  account_id: string
  balance_value: number
  balance_scale: number
  balance_currency: string
  corrected_at_local: string
  corrected_at_zone: string
  note: string | null
  category_id: string | null
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

/**
 * A new correction: the account holds `balance` (in its own currency) at `corrected_at`. Its
 * category is a label only (MTKR-291); none when left out.
 */
export type BalanceCorrectionInput = Pick<
  BalanceCorrection,
  'account_id' | 'balance' | 'corrected_at'
> &
  Partial<Pick<BalanceCorrection, 'note' | 'category_id'>>

/** What an edit may change; a correction keeps its account (delete it and add another). */
export type BalanceCorrectionPatch = Partial<
  Pick<BalanceCorrection, 'balance' | 'corrected_at' | 'note' | 'category_id'>
>

function rowToCorrection(row: CorrectionRow): BalanceCorrection {
  return {
    id: uuidFromColumn(row.id),
    account_id: shortIdFromColumn(row.account_id),
    balance: moneyFromRow('balance', row),
    corrected_at: localMomentFromRow('corrected_at', row)!,
    note: row.note,
    category_id: shortIdFromNullableColumn(row.category_id),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

/** Newest first in the statement's order: the day at the place, the instant, the id. */
const NEWEST_FIRST =
  'substr(corrected_at_local, 1, 10) DESC, julianday(corrected_at_local) DESC, id DESC'

/**
 * Refuses a correction on an unknown or deleted account, or in another currency than the
 * account's: its amount is what the account holds, so it is in the account's money.
 */
async function assertCorrection(
  tx: SqlExecutor,
  accountId: ShortId,
  currency: string,
): Promise<void> {
  const rows = await tx.exec<{ name: string; currency: string; deleted: number }>(
    `SELECT name, balance_currency AS currency, deleted_at_utc IS NOT NULL AS deleted FROM accounts WHERE id = ?`,
    [accountId],
  )
  const account = rows[0]
  if (!account) throw new Error(`Account ${accountId} not found`)
  if (account.deleted === 1) throw new Error(`Account "${account.name}" is deleted`)
  if (account.currency !== currency) {
    throw new Error(
      `A correction of "${account.name}" is in ${account.currency}, the account's currency, not ${currency}`,
    )
  }
}

/**
 * Refuses a category that is not one, or is deleted, unless the stored correction (`storedId`)
 * already holds it: a deleted category stays on its corrections, hidden, but none can take it
 * (ACCT-07.14, as a transaction's references).
 */
async function assertCategory(
  tx: SqlExecutor,
  categoryId: ShortId | null,
  storedId: ShortId | null,
): Promise<void> {
  await assertTagReferences(tx, singleReference(categoryId, 'category', 'Category', storedId))
}

/**
 * Inserts correction `id` in `tx`, after checking it, stamped `now`. The caller holds the
 * database transaction and rebuilds the account's balance in it (`recalculateBalances`).
 */
export async function insertCorrection(
  tx: SqlExecutor,
  id: UUID,
  input: BalanceCorrectionInput,
  now: string,
): Promise<void> {
  await assertCorrection(tx, input.account_id, input.balance.currency)
  const categoryId = input.category_id ?? null
  await assertCategory(tx, categoryId, null)
  const money = moneyToColumns('balance', input.balance)
  const moment = localMomentToColumns('corrected_at', input.corrected_at)
  await tx.run(
    `INSERT INTO balance_corrections (id, account_id, balance_value, balance_scale,
       balance_currency, corrected_at_local, corrected_at_zone, note, category_id,
       created_at_utc, updated_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      input.account_id,
      money.balance_value,
      money.balance_scale,
      money.balance_currency,
      moment.corrected_at_local,
      moment.corrected_at_zone,
      optionalTextToColumn(input.note),
      categoryId,
      now,
      now,
    ],
  )
}

export class BalanceCorrectionsRepository {
  constructor(private db: Database) {}

  async create(input: BalanceCorrectionInput): Promise<BalanceCorrection> {
    const id = newId()
    const now = instantToColumn(new Date())
    await this.db.transaction(async (tx) => {
      await insertCorrection(tx, id, input, now)
      await recalculateBalances(tx, [input.account_id])
    })
    return (await this.findById(id))!
  }

  /** Changes the given fields of the live or deleted correction `id`; an empty patch writes nothing. */
  async update(id: UUID, patch: BalanceCorrectionPatch): Promise<void> {
    const sets: string[] = []
    const params: unknown[] = []
    if (patch.balance !== undefined) {
      const money = moneyToColumns('balance', patch.balance)
      sets.push('balance_value = ?', 'balance_scale = ?', 'balance_currency = ?')
      params.push(money.balance_value, money.balance_scale, money.balance_currency)
    }
    if (patch.corrected_at !== undefined) {
      const moment = localMomentToColumns('corrected_at', patch.corrected_at)
      sets.push('corrected_at_local = ?', 'corrected_at_zone = ?')
      params.push(moment.corrected_at_local, moment.corrected_at_zone)
    }
    if (patch.note !== undefined) {
      sets.push('note = ?')
      params.push(optionalTextToColumn(patch.note))
    }
    if (patch.category_id !== undefined) {
      sets.push('category_id = ?')
      params.push(patch.category_id)
    }
    if (sets.length === 0) return
    sets.push('updated_at_utc = ?')
    params.push(instantToColumn(new Date()), id)

    await this.db.transaction(async (tx) => {
      const accountId = await this.accountOf(tx, id)
      if (patch.balance !== undefined) {
        await assertCorrection(tx, accountId, patch.balance.currency)
      }
      if (patch.category_id !== undefined) {
        await assertCategory(tx, patch.category_id, await this.categoryOf(tx, id))
      }
      await tx.run(`UPDATE balance_corrections SET ${sets.join(', ')} WHERE id = ?`, params)
      await recalculateBalances(tx, [accountId])
    })
  }

  /** Soft-deletes the correction: the balances after it go back to the plain sums. */
  async softDelete(id: UUID): Promise<void> {
    const now = instantToColumn(new Date())
    await this.db.transaction(async (tx) => {
      const accountId = await this.accountOf(tx, id)
      await tx.run(
        `UPDATE balance_corrections SET deleted_at_utc = ?, updated_at_utc = ?
         WHERE id = ? AND deleted_at_utc IS NULL`,
        [now, now, id],
      )
      await recalculateBalances(tx, [accountId])
    })
  }

  /** Brings a soft-deleted correction back (Undo); a live one is left as it is, unstamped. */
  async restore(id: UUID): Promise<void> {
    const now = instantToColumn(new Date())
    await this.db.transaction(async (tx) => {
      const accountId = await this.accountOf(tx, id)
      await tx.run(
        `UPDATE balance_corrections SET deleted_at_utc = NULL, updated_at_utc = ?
         WHERE id = ? AND deleted_at_utc IS NOT NULL`,
        [now, id],
      )
      await recalculateBalances(tx, [accountId])
    })
  }

  async findById(id: UUID): Promise<BalanceCorrection | null> {
    const rows = await this.db.exec<CorrectionRow>(
      'SELECT * FROM balance_corrections WHERE id = ? AND deleted_at_utc IS NULL',
      [id],
    )
    return rows.length === 0 ? null : rowToCorrection(rows[0]!)
  }

  /** The live corrections, of `accountIds` when given (none for an empty list), newest first. */
  async list(accountIds?: readonly ShortId[]): Promise<BalanceCorrection[]> {
    if (accountIds?.length === 0) return []
    const only = accountIds ? `AND account_id IN (${accountIds.map(() => '?').join(', ')})` : ''
    const rows = await this.db.exec<CorrectionRow>(
      `SELECT * FROM balance_corrections WHERE deleted_at_utc IS NULL ${only}
       ORDER BY ${NEWEST_FIRST}`,
      accountIds ? [...accountIds] : [],
    )
    return rows.map(rowToCorrection)
  }

  /** Every live correction with a note, for the Transactions list's text search. */
  async notes(): Promise<{ id: UUID; description: string }[]> {
    const rows = await this.db.exec<{ id: string; note: string }>(
      `SELECT id, note FROM balance_corrections WHERE deleted_at_utc IS NULL AND note IS NOT NULL`,
    )
    return rows.map((row) => ({ id: uuidFromColumn(row.id), description: row.note }))
  }

  /** How many live corrections `accountId` has. */
  async countByAccountId(accountId: ShortId): Promise<number> {
    const rows = await this.db.exec<{ n: number }>(
      `SELECT COUNT(*) AS n FROM balance_corrections
       WHERE deleted_at_utc IS NULL AND account_id = ?`,
      [accountId],
    )
    return rows[0]!.n
  }

  /** The category the stored correction `id` holds (null: none). */
  private async categoryOf(tx: SqlExecutor, id: UUID): Promise<ShortId | null> {
    const rows = await tx.exec<{ category_id: string | null }>(
      'SELECT category_id FROM balance_corrections WHERE id = ?',
      [id],
    )
    return shortIdFromNullableColumn(rows[0]?.category_id ?? null)
  }

  private async accountOf(tx: SqlExecutor, id: UUID): Promise<ShortId> {
    const rows = await tx.exec<{ account_id: string }>(
      'SELECT account_id FROM balance_corrections WHERE id = ?',
      [id],
    )
    if (rows.length === 0) throw new Error(`Balance correction ${id} not found`)
    return shortIdFromColumn(rows[0]!.account_id)
  }
}
