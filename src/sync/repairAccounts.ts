import type { SqlExecutor } from '../db/Database'
import type { MergeSide, SyncConflict } from './types'
import { restoreStamp, unseenUseSide } from './repairTags'
import { upsertRow } from './rows'

// The row-by-row merge can bring a device's delete of an account together
// with transactions or corrections another device recorded on it offline:
// live rows on a deleted account, whose money no page total shows.
// `repairAccounts` brings such an account back after the table merges, inside
// the merge's transaction.

/** What `repairAccounts` reads of one side before the merge. */
export type AccountSide = Pick<MergeSide, 'accounts' | 'accountUses'>

/**
 * The deleted accounts that live transactions (from or to) or live balance
 * corrections use, each with its users as `transactions:<id>` or
 * `balance_corrections:<id>`. A device refuses to delete an account in use
 * (ACCT-11.2, ACCT-11.3), so only a sync brings such a use together with the
 * delete. Sync reads this on each side before a merge and on the merged rows
 * after it.
 */
export async function deletedAccountsInUse(db: SqlExecutor): Promise<Map<string, Set<string>>> {
  const rows = await db.exec<{ id: string; used_by: string }>(
    `SELECT a.id AS id, 'transactions:' || t.id AS used_by
     FROM accounts a JOIN transactions t ON t.account_id__from = a.id
     WHERE a.deleted_at_utc IS NOT NULL AND t.deleted_at_utc IS NULL
     UNION ALL
     SELECT a.id, 'transactions:' || t.id
     FROM accounts a JOIN transactions t ON t.account_id__to = a.id
     WHERE a.deleted_at_utc IS NOT NULL AND t.deleted_at_utc IS NULL
     UNION ALL
     SELECT a.id, 'balance_corrections:' || c.id
     FROM accounts a JOIN balance_corrections c ON c.account_id = a.id
     WHERE a.deleted_at_utc IS NOT NULL AND c.deleted_at_utc IS NULL
     ORDER BY id, used_by`,
  )
  const uses = new Map<string, Set<string>>()
  for (const row of rows) {
    const users = uses.get(row.id) ?? new Set<string>()
    users.add(row.used_by)
    uses.set(row.id, users)
  }
  return uses
}

/**
 * Restores, in the merged database (`tx`), each deleted account that a live
 * transaction or a live balance correction uses which the side holding the
 * account's tombstone did not have before the merge (ACCT-11.6, ruling B2):
 * another device recorded on it, offline, unseen by the deleting one. Run
 * after `repairTags` and before the balances are rebuilt, so the restored
 * account's balance counts those rows.
 *
 * The account comes back as the side where it was live had it (an edit made
 * there is kept; its group, even if deleted meanwhile), stamped one
 * millisecond after its delete or at the row's own time when that is later,
 * as `repairTags` restores a tag: every device that makes this merge writes
 * the same row, and on every other device it wins by plain change detection.
 * An account both sides held deleted stays deleted, as does one whose every
 * use the deleting side had in view. Each restore is returned as a
 * `delete-undone` conflict whose winner is the side it came back from.
 */
export async function repairAccounts(
  tx: SqlExecutor,
  before: { local: AccountSide; remote: AccountSide },
): Promise<SyncConflict[]> {
  const sides = {
    local: { rows: before.local.accounts, uses: before.local.accountUses },
    remote: { rows: before.remote.accounts, uses: before.remote.accountUses },
  }
  const conflicts: SyncConflict[] = []
  for (const [id, users] of await deletedAccountsInUse(tx)) {
    const side = unseenUseSide(id, users, sides)
    if (!side) continue
    const tombstone = sides[side === 'local' ? 'remote' : 'local'].rows.get(id)!
    const row = sides[side].rows.get(id)!
    await upsertRow(tx, 'accounts', 'id', {
      ...row,
      deleted_at_utc: null,
      updated_at_utc: restoreStamp(
        tombstone.deleted_at_utc as string,
        row.updated_at_utc as string,
      ),
    })
    conflicts.push({
      table: 'accounts',
      primaryKey: id,
      local: before.local.accounts.get(id) ?? {},
      remote: before.remote.accounts.get(id) ?? {},
      winner: side,
      resolution: 'delete-undone',
    })
  }
  return conflicts
}
