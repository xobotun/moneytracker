import type { SqlExecutor } from '../db/Database'
import { NAMED_IMAGES_SQL } from '../db/lookOwners'
import { restoreStamp } from './repairTags'

// A device deletes a picture only while nothing uses it (TAGS-04.18), but
// another device may, offline, give that picture to a tag, an account, an
// account group, a budget or a budget group: it writes only the owner, so the
// row-by-row merge keeps the picture's tombstone, and the icon would draw as
// the default one. `repairImages` brings such a picture back after the table
// merges, inside the merge's transaction (MTKR-296).

/**
 * Restores, in the merged database (`tx`), every deleted picture that a live
 * owner names as its icon (TAGS-04.17). Pavel, 2026-12-15: a device that still
 * uses the picture does not apply its delete, and the deleting device, seeing
 * it used, restores it. The rows the merge produced decide, whatever each side
 * had: a picture is deleted only while unused, so any use is one the deleting
 * device did not have, and a use a later sync brings is met the same way.
 *
 * Run after `repairTags` and `repairAccounts`, so an owner they restored
 * counts. The picture comes back as its tombstone holds it (its content is its
 * id), stamped one millisecond after its delete, or at the row's own time when
 * that is later, as those repairs restore a row: every device that makes this
 * merge writes the same row, and on every other device it wins by change
 * detection (or equals the live copy there, its timestamps aside, which the
 * comparison and the hash skip for `images`). Nothing is reported: Pavel
 * asked for no prompts about pictures' deletes, and nobody's change is lost.
 */
export async function repairImages(tx: SqlExecutor): Promise<void> {
  const rows = await tx.exec<{ id: string; deleted_at_utc: string; updated_at_utc: string }>(
    `SELECT id, deleted_at_utc, updated_at_utc FROM images
     WHERE deleted_at_utc IS NOT NULL AND id IN (${NAMED_IMAGES_SQL})
     ORDER BY id`,
  )
  for (const row of rows) {
    await tx.run('UPDATE images SET deleted_at_utc = NULL, updated_at_utc = ? WHERE id = ?', [
      restoreStamp(row.deleted_at_utc, row.updated_at_utc),
      row.id,
    ])
  }
}
