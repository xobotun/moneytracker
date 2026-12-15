import type { SqlExecutor } from './Database'
import type { Icon } from '../icons/types'

// The rows that can have a look of their own (a colour, an icon), and the
// pictures they name: one definition for the pickers' looks in use
// (`LooksRepository`, TAGS-04.12), the guard of a picture's delete
// (`ImagesRepository.deleteUnused`, TAGS-04.18), and bringing back a deleted
// picture still in use: by the sync repair (`repairImages`, TAGS-04.17),
// after a tag comes back on this device (`reviveImagesInUse`, TAGS-04.19) and
// when an owner is saved with it as its icon (`reviveIconPicture`, TAGS-04.21).

/**
 * SQL: every live row with a look of its own, as (name, colour, icon, id):
 * tags, accounts, account groups, budgets and budget groups, archived ones
 * included (they are still live). A NULL colour or icon (a tag's inherited
 * one, a budget's derived one) is no use of anything.
 */
export const LOOK_OWNERS_SQL = `
  SELECT name, colour, icon, id FROM tags WHERE deleted_at_utc IS NULL
  UNION ALL SELECT name, colour, icon, id FROM accounts WHERE deleted_at_utc IS NULL
  UNION ALL SELECT name, colour, icon, id FROM account_groupings WHERE deleted_at_utc IS NULL
  UNION ALL SELECT name, colour, icon, id FROM budgets WHERE deleted_at_utc IS NULL
  UNION ALL SELECT name, colour, icon, id FROM budget_groups WHERE deleted_at_utc IS NULL`

/**
 * SQL: the id of every picture a live owner names as its icon, never NULL (so
 * `NOT IN` over it is safe). Read from the JSON as stored, so an image icon of
 * a shape this app does not know (a newer app's, which `iconFromColumn` reads
 * as unknown) still keeps its picture from being deleted.
 */
export const NAMED_IMAGES_SQL = `
  SELECT json_extract(icon, '$.image') FROM (${LOOK_OWNERS_SQL})
  WHERE icon IS NOT NULL AND json_extract(icon, '$.kind') = 'image'
    AND json_extract(icon, '$.image') IS NOT NULL`

/**
 * Brings back every deleted picture a live owner names, stamped `now`. Run in
 * the transaction of a write on this device that makes an owner live again (a
 * deleted tag restored, a tag merge undone): its picture may have been deleted
 * as unused meanwhile, since a deleted owner is no use (TAGS-04.19). The sync
 * does the same after a merge, stamped from the rows (`repairImages`).
 */
export async function reviveImagesInUse(tx: SqlExecutor, now: string): Promise<void> {
  await tx.run(
    `UPDATE images SET deleted_at_utc = NULL, updated_at_utc = ?
     WHERE deleted_at_utc IS NOT NULL AND id IN (${NAMED_IMAGES_SQL})`,
    [now],
  )
}

/**
 * Brings back the picture `icon` names if it is deleted, stamped `now`. Run in
 * the transaction of every write that saves the icon of a tag, an account, an
 * account group, a budget or a budget group: the picture may have been deleted
 * as unused while a dialog (in another tab, say) held it as an unsaved pick,
 * and on one device no sync would bring it back (TAGS-04.21).
 */
export async function reviveIconPicture(
  tx: SqlExecutor,
  icon: Icon | null | undefined,
  now: string,
): Promise<void> {
  if (icon?.kind !== 'image') return
  await tx.run(
    `UPDATE images SET deleted_at_utc = NULL, updated_at_utc = ?
     WHERE id = ? AND deleted_at_utc IS NOT NULL`,
    [now, icon.image],
  )
}
