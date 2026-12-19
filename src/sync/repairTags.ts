import type { SqlExecutor } from '../db/Database'
import type { MergeSide, SyncConflict, SyncRow, Uses } from './types'
import { asShortId, type ShortId } from '../db/shortId'
import { instantFromColumn, instantToColumn } from '../db/columnMappers'
import {
  deletedCategoriesInUse,
  deletedTagsInUse,
  redirectTagReferencesByMap,
} from '../db/tagReferences'
import { mergeChainEnd } from '../db/mergeChain'
import { readRows, rowsEqual, upsertRow } from './rows'

// The row-by-row merge takes each tag row whole from one side, so it can
// combine changes into states no device produced (decisions §2.2, §2.5):
// references to a tag merged on the other device, a live expense or income on
// a deleted category, a transfer or a balance correction on a category, or a
// transaction on a merchant, place or journey, deleted on a device that never
// saw that row, a live tag under a deleted or merged parent, parent loops,
// merge cycles. `repairTags` mends them after the table merges, inside the
// merge's transaction.

/** One side's `tags` rows before a merge, by id. */
export type TagSnapshot = ReadonlyMap<string, SyncRow>

/** What `repairTags` reads of one side before the merge. */
export type TagSide = Pick<MergeSide, 'tags' | 'tagUses'>

/** What the repair tracks of a tag while it changes them. */
interface TagNode {
  id: string
  parentId: string | null
  mergedIntoId: string | null
  live: boolean
  updatedAt: string
  /** `moved_at_utc`; once the repair has moved the tag, its move is the latest. */
  movedAt: string
}

type Nodes = ReadonlyMap<string, TagNode>

/**
 * Repairs the merged `tags` (in `tx`), given what each side had before the
 * merge, in four steps:
 *
 *  1. **Merge cycles and redirect.** A cycle of merges (X into Y on one
 *     device, Y into X on another) is broken by undoing the later merge: the
 *     tag in it with the latest `updated_at_utc` is restored — as the side
 *     where it was live had it (with the names the surviving merge gave it),
 *     stamped one millisecond after that latest change, or at the row's own
 *     time when that is later (an edit it carries stays the newest). A device
 *     that restores the restored row again keeps its stamp, so every device
 *     that meets the cycle writes the same row. Then every reference to a
 *     merged tag moves to the end of its merge chain.
 *  2. **Deletes undone.** A category that an expense or an income uses
 *     cannot be deleted (TAGS-07.4): a deleted, unmerged category that a live
 *     expense's or income's parts use (recorded on the other device, or moved
 *     there by the redirect) is restored — as the side where it was live had
 *     it (an edit made there is kept), with its parent redirected, stamped one
 *     millisecond after its delete or at the row's own time when that is
 *     later. With no live side, the tombstone itself is restored. A merchant,
 *     place or journey may be deleted while rows use it (they keep it,
 *     hidden), and so may a category that only transfers or corrections use
 *     (MTKR-291), so a deleted, unmerged one is restored the same way only
 *     when a live row uses it (a transaction as its merchant, place or
 *     journey, a transfer in a part, a correction as its category, after the
 *     redirect) that the side holding its tombstone did not have, live with
 *     it, before the merge (`unseenUseSide`, ruling B2; SYNC-07.10); with
 *     both sides holding the tombstone it stays deleted. Again every device
 *     writes the same row.
 *  3. **Lift.** A live tag whose parent is deleted or merged moves to the
 *     parent's nearest live ancestor, or to the top level.
 *  4. **Parent loops.** In each loop, the tag moved last (the latest
 *     `moved_at_utc`: only the user's moves set it, so a rename after a move
 *     does not count) goes back to its parent on the other side of the merge
 *     (the side its row did not come from) — or to the top level when that
 *     side lacked the row, when that parent would keep the loop, or the second
 *     time the tag has to move.
 *
 * Ties go to the greatest id. Redirect and lift keep timestamps: every device
 * computes the same result from the same rows. Undoing a merge, a delete or a
 * move bumps `updated_at_utc` (a move: to now, so it wins later merges) and
 * is returned as a conflict — `delete-undone` for a delete undone,
 * `loop-undone` otherwise — whose winner is the side the tag went back to.
 * No step sets `moved_at_utc`: a repair is not the user's move.
 *
 * Loops among deleted tags only are left: nothing shows them, a restored tag
 * whose parent is not live returns at the top level, and a bump would not
 * win a merge for them (a deleted row's merge time is its delete time).
 */
export async function repairTags(
  tx: SqlExecutor,
  before: { local: TagSide; remote: TagSide },
): Promise<SyncConflict[]> {
  const merged = new Map((await readRows(tx, 'tags')).map((row) => [row.id as string, row]))
  const nodes = new Map<string, TagNode>()
  for (const [id, row] of merged) {
    nodes.set(id, {
      id,
      parentId: row.parent_id as string | null,
      mergedIntoId: row.merged_into_id as string | null,
      live: row.deleted_at_utc === null,
      updatedAt: row.updated_at_utc as string,
      movedAt: row.moved_at_utc as string,
    })
  }
  const ids = [...nodes.keys()].sort()
  const now = instantToColumn(new Date())

  const conflicts: SyncConflict[] = []
  /** The side the tag's merged row did not come from. */
  const otherSide = (id: string): 'local' | 'remote' => {
    const local = before.local.tags.get(id)
    return local !== undefined && rowsEqual(merged.get(id)!, local) ? 'remote' : 'local'
  }
  /** The side that had the tag live before the merge, if any. */
  const liveSide = (id: string) =>
    (['local', 'remote'] as const).find((side) => before[side].tags.get(id)?.deleted_at_utc === null)
  const report = (
    id: string,
    resolution: 'loop-undone' | 'delete-undone',
    winner: 'local' | 'remote',
  ) => {
    if (conflicts.some((c) => c.primaryKey === id)) return
    conflicts.push({
      table: 'tags',
      primaryKey: id,
      local: before.local.tags.get(id) ?? {},
      remote: before.remote.tags.get(id) ?? {},
      winner,
      resolution,
    })
  }

  // 1. Merge cycles, then the redirect.
  for (const cycle of findCycles(ids, (id) => nodes.get(id)?.mergedIntoId ?? null)) {
    const node = nodes.get(latest(cycle, (id) => nodes.get(id)!.updatedAt))!
    const side = liveSide(node.id)
    const row = side ? before[side].tags.get(node.id)! : merged.get(node.id)!
    const restored: SyncRow = {
      ...row,
      merged_into_id: null,
      deleted_at_utc: null,
      updated_at_utc: laterOf(oneMillisecondAfter(node.updatedAt), row.updated_at_utc as string),
    }
    await upsertRow(tx, 'tags', 'id', restored)
    node.parentId = restored.parent_id as string | null
    node.mergedIntoId = null
    node.live = true
    node.updatedAt = restored.updated_at_utc as string
    node.movedAt = restored.moved_at_utc as string
    report(node.id, 'loop-undone', side ?? otherSide(node.id))
  }
  const redirects = chainEnds(nodes)
  if (redirects.size > 0) {
    await redirectTagReferencesByMap(tx, redirects, { bump: false })
    // The redirect moved the children of merged tags.
    const parents = await tx.exec<{ id: string; parent_id: string | null }>(
      'SELECT id, parent_id FROM tags',
    )
    for (const row of parents) nodes.get(row.id)!.parentId = row.parent_id
  }

  // 2. Deletes undone, each tag restored like a merge cycle's. Before the
  // lift: a restored tag whose parent is gone is lifted, and its live
  // children stay under it.
  const restore = async (id: string, side: 'local' | 'remote' | undefined) => {
    const node = nodes.get(id)!
    const tombstone = merged.get(id)!
    const row = side ? before[side].tags.get(id)! : tombstone
    // Both rows were read before the redirect: the parent may be merged.
    const parentId = row.parent_id as string | null
    const restored: SyncRow = {
      ...row,
      parent_id: parentId === null ? null : (redirects.get(asShortId(parentId)) ?? parentId),
      merged_into_id: null,
      deleted_at_utc: null,
      updated_at_utc: restoreStamp(
        tombstone.deleted_at_utc as string,
        row.updated_at_utc as string,
      ),
    }
    await upsertRow(tx, 'tags', 'id', restored)
    node.parentId = restored.parent_id as string | null
    node.mergedIntoId = null
    node.live = true
    node.updatedAt = restored.updated_at_utc as string
    node.movedAt = restored.moved_at_utc as string
    report(id, 'delete-undone', side ?? otherSide(id))
  }
  // A category an expense or an income uses, whatever the sides had.
  for (const id of await deletedCategoriesInUse(tx)) await restore(id, liveSide(id))
  // A merchant, place or journey, or a category only transfers or corrections
  // use, only for a use the side holding its tombstone did not have (ruling
  // B2, SYNC-07.10): one deleted with its uses in view stays deleted, and its
  // rows keep it, hidden. Read after the loop above: a category it restored
  // is no longer listed.
  const sides = {
    local: { rows: before.local.tags, uses: before.local.tagUses },
    remote: { rows: before.remote.tags, uses: before.remote.tagUses },
  }
  for (const [id, users] of await deletedTagsInUse(tx)) {
    const side = unseenUseSide(id, users, sides)
    if (side) await restore(id, side)
  }

  // 3. Lift. Each walk passes deleted tags only and stops at the first live
  // one, so lifting one tag never changes another's result.
  const lifted: Record<string, string | null> = {}
  for (const id of ids) {
    const node = nodes.get(id)!
    if (!node.live || node.parentId === null || nodes.get(node.parentId)?.live) continue
    node.parentId = nearestLive(nodes, node.parentId, id)
    lifted[id] = node.parentId
  }
  if (Object.keys(lifted).length > 0) {
    await tx.run(
      `UPDATE tags SET parent_id = lift.value, sort_order = NULL
       FROM json_each(?) AS lift
       WHERE tags.id = lift.key`,
      [JSON.stringify(lifted)],
    )
  }

  // 4. Parent loops. After the lift a live tag's parent is live, so a loop
  // reached from a live tag holds live tags only.
  const parentOf = (id: string) => {
    const node = nodes.get(id)
    return node?.live ? node.parentId : null
  }
  const moved = new Set<string>()
  for (let cycles = findCycles(ids, parentOf); cycles.length > 0; ) {
    for (const cycle of cycles) {
      const node = nodes.get(latest(cycle, (id) => nodes.get(id)!.movedAt))!
      let parent: string | null = null
      if (!moved.has(node.id)) {
        moved.add(node.id)
        const side = otherSide(node.id)
        const wanted = (before[side].tags.get(node.id)?.parent_id ?? null) as string | null
        if (wanted !== null) {
          const end = redirects.get(asShortId(wanted)) ?? wanted
          parent = nearestLive(nodes, end, node.id)
        }
        if (parent === node.parentId) parent = null
      }
      node.parentId = parent
      node.updatedAt = later(node.updatedAt, now)
      // Not stored: moved_at_utc records the user's moves only. Within this
      // repair the undo is the latest move, so a loop it closes undoes it again.
      node.movedAt = later(node.movedAt, now)
      await tx.run('UPDATE tags SET parent_id = ?, sort_order = NULL, updated_at_utc = ? WHERE id = ?', [
        parent,
        node.updatedAt,
        node.id,
      ])
      report(node.id, 'loop-undone', otherSide(node.id))
    }
    cycles = findCycles(ids, parentOf)
  }

  return conflicts
}

/**
 * The cycles of the graph where each id points to at most one `next` (null:
 * nowhere), each listed once, walked from `ids` in order.
 */
function findCycles(ids: readonly string[], next: (id: string) => string | null): string[][] {
  const walked = new Map<string, 'on-path' | 'done'>()
  const cycles: string[][] = []
  for (const start of ids) {
    const path: string[] = []
    let id: string | null = start
    while (id !== null && !walked.has(id)) {
      walked.set(id, 'on-path')
      path.push(id)
      id = next(id)
    }
    if (id !== null && walked.get(id) === 'on-path') cycles.push(path.slice(path.indexOf(id)))
    for (const done of path) walked.set(done, 'done')
  }
  return cycles
}

/** The id of `ids` with the latest instant `at`; on a tie, the greatest id. */
function latest(ids: readonly string[], at: (id: string) => string): string {
  return ids.reduce((best, id) => {
    const a = at(best)
    const b = at(id)
    return b > a || (b === a && id > best) ? id : best
  })
}

/** Every merged tag, to the end of its merge chain (the cycles are broken by now). */
function chainEnds(nodes: Nodes): Map<ShortId, ShortId> {
  const ends = new Map<ShortId, ShortId>()
  const mergedInto = (id: string) => nodes.get(id)?.mergedIntoId ?? null
  for (const node of nodes.values()) {
    if (node.mergedIntoId === null) continue
    const end = mergeChainEnd(node.id, mergedInto)
    if (end !== null) ends.set(asShortId(node.id), asShortId(end))
  }
  return ends
}

/**
 * `start` if it is live, else its nearest live ancestor; null when there is
 * none, or when the walk comes back to `self` or goes round a loop.
 */
function nearestLive(nodes: Nodes, start: string, self: string): string | null {
  const seen = new Set<string>()
  for (let id: string | null = start; id !== null && id !== self && !seen.has(id); ) {
    seen.add(id)
    const node = nodes.get(id)
    if (!node) return null
    if (node.live) return id
    id = node.parentId
  }
  return null
}

/** `now`, or a millisecond after `previous` when the clock is behind it: a bump always moves forward. */
function later(previous: string, now: string): string {
  return now > previous ? now : oneMillisecondAfter(previous)
}

/** The later of two instants (ISO 8601 UTC text sorts chronologically). */
function laterOf(a: string, b: string): string {
  return a > b ? a : b
}

function oneMillisecondAfter(instant: string): string {
  return instantToColumn(new Date(instantFromColumn(instant).getTime() + 1))
}

/** One side's rows of a table before a merge, and the live uses it had of the ones it held deleted. */
export interface RowsAndUses {
  rows: ReadonlyMap<string, SyncRow>
  uses: Uses
}

/**
 * Whether the merge brought the tombstone of row `id` together with a use
 * that the side holding the tombstone never saw (ruling B2: "something
 * deleted on one device but used offline on another"), and so from which
 * side to restore it: the side that had the row live, when the other side
 * held its tombstone and one of `users` (the live rows using it in the merged
 * database) is not among that side's uses. Undefined when both sides held
 * the tombstone, or when every use was in view of the delete: a delete made
 * with its uses in view stands. Every device that makes this merge reads the
 * same two sides, so it gets the same answer.
 */
export function unseenUseSide(
  id: string,
  users: ReadonlySet<string>,
  sides: { local: RowsAndUses; remote: RowsAndUses },
): 'local' | 'remote' | undefined {
  const live = (['local', 'remote'] as const).filter(
    (side) => sides[side].rows.get(id)?.deleted_at_utc === null,
  )
  if (live.length !== 1) return undefined
  const liveSide = live[0]!
  const holder = liveSide === 'local' ? 'remote' : 'local'
  const tombstone = sides[holder].rows.get(id)
  if (tombstone === undefined || tombstone.deleted_at_utc === null) return undefined
  const seen = sides[holder].uses.get(id)
  for (const user of users) if (!seen?.has(user)) return liveSide
  return undefined
}

/**
 * The stamp of a row whose delete a repair undoes: one millisecond after the
 * delete, or the row's own time when that is later (an edit it carries stays
 * the newest). It comes from the rows, so every device writes the same row.
 */
export function restoreStamp(deletedAt: string, rowUpdatedAt: string): string {
  return laterOf(oneMillisecondAfter(deletedAt), rowUpdatedAt)
}
