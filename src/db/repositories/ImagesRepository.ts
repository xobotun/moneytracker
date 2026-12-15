import type { Database } from '../Database'
import type { ImageMediaType, StoredImage } from '../types'
import {
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  jsonObjectFromNullableColumn,
  jsonObjectToCanonicalNullableColumn,
  uuidFromColumn,
} from '../columnMappers'
import { nameBasedId, type UUID } from '../uuid'
import { NAMED_IMAGES_SQL } from '../lookOwners'

type ImageRow = {
  id: string
  media_type: string
  content: string
  width: number | null
  height: number | null
  source: string | null
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

export interface ImagePutInput {
  mediaType: ImageMediaType
  /** Base64 for WebP and PNG, the cleaned markup for SVG. */
  content: string
  width: number | null
  height: number | null
  /** The Text tab's settings for a word (stored with sorted keys); null or left out for an upload. */
  source?: Record<string, unknown> | null
}

/**
 * The id of an image with `content`: a UUIDv5 of the SHA-256 of the stored
 * text (the base64 for WebP and PNG), so the same picture added on two devices is one
 * row. The media type is not part of the key: one text is never both.
 */
export async function imageId(content: string): Promise<UUID> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  return nameBasedId('images', hex)
}

function rowToImage(row: ImageRow): StoredImage {
  return {
    id: uuidFromColumn(row.id),
    media_type: row.media_type as ImageMediaType, // the CHECK constraint allows only these
    content: row.content,
    width: row.width,
    height: row.height,
    source: jsonObjectFromNullableColumn<unknown>(row.source),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

/**
 * The pictures icons show. A picture's content never changes: a new picture
 * is a new row, and putting one that is already there writes nothing. A
 * picture nothing uses may be deleted (`deleteUnused`); putting it again
 * brings its row back (TAGS-04.15).
 */
export class ImagesRepository {
  constructor(private db: Database) {}

  /**
   * Stores the image unless it is already there; either way returns its id.
   * A deleted one comes back as it was stored, stamped now, so the sync takes
   * it to every device (its id is its content, so a new row could not be made).
   */
  async put(input: ImagePutInput): Promise<UUID> {
    const id = await imageId(input.content)
    const now = instantToColumn(new Date())
    // ON CONFLICT, not INSERT OR IGNORE: that would also swallow a CHECK failure.
    await this.db.run(
      `INSERT INTO images (id, media_type, content, width, height, source, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET deleted_at_utc = NULL, updated_at_utc = excluded.updated_at_utc
       WHERE images.deleted_at_utc IS NOT NULL`,
      [
        id,
        input.mediaType,
        input.content,
        input.width,
        input.height,
        jsonObjectToCanonicalNullableColumn(input.source ?? null),
        now,
        now,
      ],
    )
    return id
  }

  /**
   * Soft-deletes the picture if it is live and no live tag, account, account
   * group, budget or budget group has it as its icon (TAGS-04.18), checked in
   * the same statement, so a use saved since the list was read keeps it. True
   * when it was deleted. A sync brings it back if another device used it
   * meanwhile (`repairImages`, TAGS-04.17).
   */
  async deleteUnused(id: UUID): Promise<boolean> {
    const now = instantToColumn(new Date())
    const { changes } = await this.db.run(
      `UPDATE images SET deleted_at_utc = ?, updated_at_utc = ?
       WHERE id = ? AND deleted_at_utc IS NULL AND id NOT IN (${NAMED_IMAGES_SQL})`,
      [now, now, id],
    )
    return changes > 0
  }

  /**
   * Brings a deleted picture back as it was stored, stamped now: the Undo of
   * a delete (TAGS-04.20). Nothing is checked: a picture brought back is at
   * worst one nothing uses. A live one is left as it is.
   */
  async restore(id: UUID): Promise<void> {
    const now = instantToColumn(new Date())
    await this.db.run(
      `UPDATE images SET deleted_at_utc = NULL, updated_at_utc = ?
       WHERE id = ? AND deleted_at_utc IS NOT NULL`,
      [now, id],
    )
  }

  async get(id: UUID): Promise<StoredImage | null> {
    const rows = await this.db.exec<ImageRow>(
      'SELECT * FROM images WHERE id = ? AND deleted_at_utc IS NULL',
      [id],
    )
    return rows.length === 0 ? null : rowToImage(rows[0]!)
  }
}
