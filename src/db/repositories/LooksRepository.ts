import type { SqlExecutor } from '../Database'
import { iconFromColumn } from '../columnMappers'
import type { UUID } from '../uuid'
import { LOOK_OWNERS_SQL as OWNERS, NAMED_IMAGES_SQL } from '../lookOwners'

/** A colour some owner has as its own, '#rrggbb' in lower case, with the names of its users. */
export interface ColourInUse {
  colour: string
  /** One name per owner that has it, by name. */
  users: string[]
}

/** A stored, live picture some owner has as its icon, with the names of its users. */
export interface PictureInUse {
  image: UUID
  /** One name per owner that has it, by name. */
  users: string[]
}

/** A stored, live picture no owner has as its icon: one that may be deleted. */
export interface PictureNotInUse {
  image: UUID
  /** A word made in the Text tab: its text; null for an upload. */
  word: string | null
}

const HEX_COLOUR = /^#[0-9a-f]{6}$/

/** Most users first, then `tie`. */
function byUse<T extends { users: string[] }>(tie: (a: T, b: T) => number) {
  return (a: T, b: T) => b.users.length - a.users.length || tie(a, b)
}

/**
 * The looks in use across the app (TAGS-04.12), for the colour pickers and
 * the icon dialog's Image tab to offer them again. Read when a picker opens,
 * so a look saved or synced since is there.
 */
export class LooksRepository {
  constructor(private db: SqlExecutor) {}

  /**
   * The colours in use, most used first, then by colour code. Compared
   * without case; only '#rrggbb' ones, the ones a colour input can take.
   */
  async coloursInUse(): Promise<ColourInUse[]> {
    const rows = await this.db.exec<{ colour: string; name: string }>(
      `SELECT lower(colour) AS colour, name FROM (${OWNERS})
       WHERE colour IS NOT NULL ORDER BY name, id`,
    )
    const users = new Map<string, string[]>()
    for (const { colour, name } of rows) {
      if (!HEX_COLOUR.test(colour)) continue
      users.set(colour, [...(users.get(colour) ?? []), name])
    }
    return [...users]
      .map(([colour, names]) => ({ colour, users: names }))
      .sort(byUse((a, b) => (a.colour < b.colour ? -1 : a.colour > b.colour ? 1 : 0)))
  }

  /**
   * The pictures in use, most used first, then oldest first. A picture
   * whose row is missing (not synced yet) or deleted is left out: it would
   * draw as the default icon.
   */
  async picturesInUse(): Promise<PictureInUse[]> {
    const rows = await this.db.exec<{ icon: string; name: string }>(
      `SELECT icon, name FROM (${OWNERS})
       WHERE icon IS NOT NULL AND json_extract(icon, '$.kind') = 'image' ORDER BY name, id`,
    )
    const users = new Map<UUID, string[]>()
    for (const { icon, name } of rows) {
      const parsed = iconFromColumn(icon) // the app's own reading: an odd shape is no picture
      if (parsed.kind !== 'image') continue
      users.set(parsed.image, [...(users.get(parsed.image) ?? []), name])
    }
    if (users.size === 0) return []
    const stored = await this.db.exec<{ id: UUID; created_at_utc: string }>(
      `SELECT id, created_at_utc FROM images
       WHERE deleted_at_utc IS NULL AND id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify([...users.keys()])],
    )
    const created = new Map(stored.map((row) => [row.id, row.created_at_utc]))
    return [...users]
      .filter(([image]) => created.has(image))
      .map(([image, names]) => ({ image, users: names }))
      .sort(
        byUse((a, b) => {
          const at = (p: PictureInUse) => created.get(p.image)!
          return at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : a.image < b.image ? -1 : 1
        }),
      )
  }

  /**
   * The stored, live pictures that no live owner names as its icon, oldest
   * first (TAGS-04.16): the ones the Image tab offers to delete. A picture an
   * icon of an unknown shape names counts as named, so it is in neither list.
   */
  async picturesNotInUse(): Promise<PictureNotInUse[]> {
    const rows = await this.db.exec<{ id: UUID; word: unknown }>(
      `SELECT id, json_extract(source, '$.text') AS word FROM images
       WHERE deleted_at_utc IS NULL AND id NOT IN (${NAMED_IMAGES_SQL})
       ORDER BY created_at_utc, id`,
    )
    return rows.map((row) => ({
      image: row.id,
      word: typeof row.word === 'string' && row.word !== '' ? row.word : null,
    }))
  }
}
