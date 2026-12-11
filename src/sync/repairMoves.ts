import type { SqlExecutor } from '../db/Database'

// A purchase deleted on one device while another, offline, spreads or redoes its spread: the
// row-by-row merge keeps the tombstone and the live moves. A deleted purchase takes its spread
// with it (PILE-08.9), so `repairMoves` deletes those moves after the table merges.

/**
 * Soft-deletes, in the merged database (`tx`), every live budget move whose `spread_of` names a
 * deleted transaction. Stamped from the purchase's own `deleted_at_utc`, never `now`: every device
 * that makes this merge writes the same rows, and the stamp is the one `restore` looks for, so
 * Undo of that delete brings these moves back too.
 */
export async function repairMoves(tx: SqlExecutor): Promise<void> {
  await tx.run(
    `UPDATE budget_moves
     SET deleted_at_utc = (SELECT t.deleted_at_utc FROM transactions t WHERE t.id = budget_moves.spread_of),
         updated_at_utc = (SELECT t.deleted_at_utc FROM transactions t WHERE t.id = budget_moves.spread_of)
     WHERE deleted_at_utc IS NULL AND spread_of IN
       (SELECT id FROM transactions WHERE deleted_at_utc IS NOT NULL)`,
  )
}
