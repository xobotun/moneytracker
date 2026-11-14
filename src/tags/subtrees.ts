import { toRaw } from 'vue'
import { mergeChainEnd } from '@/db/mergeChain'
import type { ShortId } from '@/db/shortId'
import type { Tag, TagKind } from '@/db/types'

// Each tag's subtree, worked out once per tags array. Two walks that must
// not be mixed up: the Tags page's live tree (the Transactions filter) and
// the budget rules' walk over every tag, deleted ones included.

export interface TagSubtrees {
  /** The tag and its live descendants of its kind, as the Tags page's tree has them (the old `subtreeIds`). */
  live(id: ShortId): ReadonlySet<ShortId>
  /** For rules (budgets design §7.2): the tag, the end of its merge chain and every tag of that one's kind under it, deleted ones included. */
  forRules(id: ShortId): ReadonlySet<ShortId>
  kindOf(id: ShortId): TagKind | null
}

function childrenOf(tags: readonly Tag[]): Map<ShortId, Tag[]> {
  const children = new Map<ShortId, Tag[]>()
  for (const t of tags) {
    if (t.parent_id !== null) children.set(t.parent_id, [...(children.get(t.parent_id) ?? []), t])
  }
  return children
}

/** `root` with every tag of `kind` under it, `seed` too; a parent loop is walked once. */
function walk(
  seed: readonly ShortId[],
  root: ShortId,
  kind: TagKind | undefined,
  children: ReadonlyMap<ShortId, readonly Tag[]>,
): Set<ShortId> {
  const found = new Set<ShortId>(seed)
  const visit = (parent: ShortId) => {
    for (const child of children.get(parent) ?? []) {
      if (child.kind !== kind || found.has(child.id)) continue
      found.add(child.id)
      visit(child.id)
    }
  }
  visit(root)
  return found
}

const cache = new WeakMap<readonly Tag[], TagSubtrees>()

/** One per tags array (keyed by `toRaw(tags)` in a WeakMap); each tag's sets built on first ask and kept. */
export function subtreesOf(tags: readonly Tag[]): TagSubtrees {
  const raw = toRaw(tags)
  let subtrees = cache.get(raw)
  if (subtrees === undefined) {
    subtrees = build(raw)
    cache.set(raw, subtrees)
  }
  return subtrees
}

function build(tags: readonly Tag[]): TagSubtrees {
  const byId = new Map(tags.map((t) => [t.id, t]))
  // Built on first ask: most arrays only ever serve one of the two walks.
  let allChildren: Map<ShortId, Tag[]> | undefined
  let liveChildren: Map<ShortId, Tag[]> | undefined
  const liveSets = new Map<ShortId, ReadonlySet<ShortId>>()
  const ruleSets = new Map<ShortId, ReadonlySet<ShortId>>()
  return {
    live(id) {
      let ids = liveSets.get(id)
      if (ids === undefined) {
        // A live child counts under a live parent of its kind only; a deleted
        // parent leaves its sub-tags out of this walk (they sit at the top level).
        liveChildren ??= childrenOf(tags.filter((t) => t.deleted_at_utc === null))
        ids = walk([id], id, byId.get(id)?.kind, liveChildren)
        liveSets.set(id, ids)
      }
      return ids
    },
    forRules(id) {
      let ids = ruleSets.get(id)
      if (ids === undefined) {
        allChildren ??= childrenOf(tags)
        const end = mergeChainEnd(id, (x) => byId.get(x as ShortId)?.merged_into_id ?? null)
        const root = (end ?? id) as ShortId
        ids = walk([id, root], root, byId.get(root)?.kind, allChildren)
        ruleSets.set(id, ids)
      }
      return ids
    },
    kindOf: (id) => byId.get(id)?.kind ?? null,
  }
}
