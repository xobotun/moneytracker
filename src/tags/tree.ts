import type { ShortId } from '@/db/shortId'
import type { Tag, TagKind } from '@/db/types'
import { effectiveLook, type TagLook } from './look'
import { foldCase, foldLoose } from './otherNames'
import { subtreesOf } from './subtrees'

// The tags of one kind as the Tags page shows them: a tree, its filter, and
// the path labels the pickers use. Sync can leave a parent loop or a parent
// that is no longer live until its repair runs; every walk here survives both.

export interface TagNode {
  tag: Tag
  children: TagNode[]
}

/** Tags by name (ignoring case and accents), then id: siblings, or any list of tags. */
export function byName(a: Tag, b: Tag): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1)
}

/**
 * Siblings as the user ordered them (`sort_order`, TAGS-16): placed tags by
 * position, then the tags never placed (a new one, or one moved under another
 * parent) by name. Equal positions (two devices reordered one level) fall back
 * to the name, then the id, so every device lists them the same way.
 */
export function bySiblingOrder(a: Tag, b: Tag): number {
  const x = a.sort_order ?? null
  const y = b.sort_order ?? null
  if (x !== y) {
    if (x === null) return 1
    if (y === null) return -1
    return x - y
  }
  return byName(a, b)
}

/** The live tags of `kind`, grouped by their live parent of that kind (null: the top level). */
function liveChildren(tags: readonly Tag[], kind: TagKind) {
  const live = tags.filter((t) => t.kind === kind && t.deleted_at_utc === null)
  const ids = new Set(live.map((t) => t.id))
  const children = new Map<ShortId | null, Tag[]>()
  for (const tag of live) {
    const parent = tag.parent_id !== null && ids.has(tag.parent_id) ? tag.parent_id : null
    children.set(parent, [...(children.get(parent) ?? []), tag])
  }
  return { live, children }
}

/**
 * The live tags of `kind` as a tree, siblings in the user's order, never-placed
 * ones last by name (`bySiblingOrder`; or by `compare`). A tag whose parent is not a live tag of the kind sits at the
 * top level. Tags in a parent loop are reached from nowhere: the first of
 * them by name is lifted to the top level, so each tag shows exactly once.
 */
export function buildTree(
  tags: readonly Tag[],
  kind: TagKind,
  compare: (a: Tag, b: Tag) => number = bySiblingOrder,
): TagNode[] {
  const { live, children } = liveChildren(tags, kind)
  const placed = new Set<ShortId>()
  const node = (tag: Tag): TagNode => {
    placed.add(tag.id)
    return { tag, children: grow(tag.id) }
  }
  const grow = (parent: ShortId): TagNode[] =>
    (children.get(parent) ?? [])
      .filter((t) => !placed.has(t.id))
      .sort(compare)
      .map(node)
  const roots = [...(children.get(null) ?? [])].sort(compare).map(node)
  for (const tag of [...live].sort(byName)) {
    if (!placed.has(tag.id)) roots.push(node(tag))
  }
  return roots.sort((a, b) => compare(a.tag, b.tag))
}

/** The nodes that match, with their ancestors; descendants that do not match are left out. */
export function filterTree(nodes: readonly TagNode[], matches: (tag: Tag) => boolean): TagNode[] {
  return nodes.flatMap((node) => {
    const children = filterTree(node.children, matches)
    return matches(node.tag) || children.length > 0 ? [{ tag: node.tag, children }] : []
  })
}

/** One row of the tree as the page lists it. */
export interface TreeRow {
  tag: Tag
  depth: number
  hasChildren: boolean
  /** Its children are listed (false for a leaf). */
  open: boolean
}

/** The tag a merchant or location links to, as its row shows it. */
export interface RowLink {
  /** What the linked tag is to this one: 'default category', 'merchant'. */
  role: string
  /** Its path, e.g. 'Food › Groceries'. */
  label: string
  look: TagLook
  deleted: boolean
}

/** One detail a detailed row lists (an address, a radius, a date). */
export interface RowFact {
  text: string
  /** Worked out by the app, not typed: shown fainter (CLAUDE.md UI rules). */
  derived: boolean
  /** Says where a derived value comes from. */
  title?: string
}

/** The rows of the tree in order, depth first; the children of a closed tag are left out. */
export function flattenTree(
  nodes: readonly TagNode[],
  isOpen: (id: ShortId) => boolean,
): TreeRow[] {
  const rows: TreeRow[] = []
  const visit = (level: readonly TagNode[], depth: number) => {
    for (const { tag, children } of level) {
      const open = children.length > 0 && isOpen(tag.id)
      rows.push({ tag, depth, hasChildren: children.length > 0, open })
      if (open) visit(children, depth + 1)
    }
  }
  visit(nodes, 0)
  return rows
}

/** Whether `text` contains `query` ignoring case, accents and punctuation; `q` is the folded query (`foldLoose`). */
function looselyHas(text: string, q: string): boolean {
  const folded = foldLoose(text)
  return folded.includes(q) || (q !== '' && foldCase(text).includes(q))
}

/** Whether the tag's name, a synonym or one of its `merged` names contains `query`, ignoring case, accents and punctuation. */
export function tagMatches(tag: Tag, query: string, merged: readonly string[]): boolean {
  if (query.trim() === '') return true
  const q = foldLoose(query.trim())
  return [tag.name, ...tag.synonyms, ...merged].some((name) => looselyHas(name, q))
}

/**
 * How a place matches `query`: 'own' by its name, a synonym or a merged name,
 * 'merchant' by one of its merchant's names (`merchantNames`: the live
 * merchant's name, synonyms and merged names; empty for none or a deleted one),
 * 'address' by its address, null when none. A blank query matches as 'own'.
 */
export function placeMatch(
  tag: Tag,
  query: string,
  merged: readonly string[],
  merchantNames: readonly string[],
  address: string | null = null,
): 'own' | 'merchant' | 'address' | null {
  if (tagMatches(tag, query, merged)) return 'own'
  const q = foldLoose(query.trim())
  if (merchantNames.some((name) => looselyHas(name, q))) return 'merchant'
  return address !== null && looselyHas(address, q) ? 'address' : null
}

/**
 * The siblings in order of `rank` (lower first, ties keep their order, so by
 * name); a node ranks as the best of itself and its descendants (Infinity for a tag kept only as an ancestor). Applied while
 * a Places filter is typed: own matches, then those found through the merchant.
 */
export function orderByMatch(nodes: readonly TagNode[], rank: (tag: Tag) => number): TagNode[] {
  const ordered = nodes.map((n) => ({ tag: n.tag, children: orderByMatch(n.children, rank) }))
  const best = (n: TagNode): number => Math.min(rank(n.tag), ...n.children.map(best))
  return ordered
    .map((n, i) => ({ n, i, r: best(n) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(({ n }) => n)
}

/** A link dropdown's choice: every tag, those linked to none, or those linked to one tag. */
export type LinkChoice = 'any' | 'none' | ShortId

/**
 * What a link dropdown keeps (a location's merchant, a merchant's default
 * category): every tag for 'any', those that link to nothing for 'none',
 * else those that link to the chosen tag — or, with `subtree`, to one of its
 * live descendants too (`tags`: all of them). `links` maps a tag to the tag
 * it links to (the tags store's `detailLinks`).
 */
export function linkFilter(
  choice: LinkChoice,
  links: ReadonlyMap<ShortId, ShortId>,
  tags: readonly Tag[],
  subtree: boolean,
): (tag: Tag) => boolean {
  if (choice === 'any') return () => true
  if (choice === 'none') return (tag) => !links.has(tag.id)
  const wanted = subtree ? subtreeIds(choice, tags) : new Set([choice])
  return (tag) => {
    const link = links.get(tag.id)
    return link !== undefined && wanted.has(link)
  }
}

/** The names from the topmost ancestor down to the tag. */
export function tagPath(tag: Tag, byId: ReadonlyMap<ShortId, Tag>): string[] {
  const path: string[] = []
  const seen = new Set<ShortId>()
  for (let current: Tag | undefined = tag; current && !seen.has(current.id); ) {
    seen.add(current.id)
    path.unshift(current.name)
    current = current.parent_id === null ? undefined : byId.get(current.parent_id)
  }
  return path
}

export function pathLabel(path: readonly string[]): string {
  return path.join(' › ')
}

/** The tag and its live descendants: where it cannot be moved or merged into. */
export function subtreeIds(id: ShortId, tags: readonly Tag[]): Set<ShortId> {
  return new Set(subtreesOf(tags).live(id))
}

/** A tag as a picker lists it: its path, and the icon and colour it shows. */
export interface TagOption extends TagLook {
  id: ShortId
  label: string
}

/**
 * The live, active tags of `kind` other than `exclude` for a picker, labelled
 * by their path, in the order of the Tags page's tree (TAGS-16.3). Archived tags are not offered; a picker that
 * already holds one adds it itself (see `heldOption`).
 */
export function tagOptions(
  tags: readonly Tag[],
  kind: TagKind,
  exclude: ReadonlySet<ShortId> = new Set(),
): TagOption[] {
  const byId = new Map(tags.map((t) => [t.id, t]))
  const place = new Map(
    flattenTree(buildTree(tags, kind), () => true).map((row, i) => [row.tag.id, i]),
  )
  return tags
    .filter(
      (t) =>
        t.kind === kind &&
        t.deleted_at_utc === null &&
        t.archived_at_utc === null &&
        !exclude.has(t.id),
    )
    .sort((a, b) => place.get(a.id)! - place.get(b.id)!)
    .map((t) => {
      return { id: t.id, label: pathLabel(tagPath(t, byId)), ...effectiveLook(t, byId) }
    })
}

/** A tag as a filter lists it within its kind's tree. */
export interface TagTreeOption extends TagOption {
  /** Its own name, as the indented list shows it ("Groceries"); `label` is its path ("Food › Groceries"). */
  name: string
  /** The path above it ("Food"); '' at the top level. */
  parents: string
  /** How deep it sits: 0 at the top level. */
  depth: number
}

/**
 * Every live tag of `kind` for a filter, in its tree: depth first, siblings
 * in the user's order (`bySiblingOrder`). Archived tags are offered too (their history still counts), in
 * their place in the tree, their name and path marked "(archived)".
 */
export function tagTreeOptions(tags: readonly Tag[], kind: TagKind): TagTreeOption[] {
  const byId = new Map(tags.map((t) => [t.id, t]))
  return flattenTree(buildTree(tags, kind), () => true).map(({ tag, depth }) => {
    const mark = tag.archived_at_utc === null ? '' : ' (archived)'
    const path = tagPath(tag, byId)
    return {
      id: tag.id,
      label: pathLabel(path) + mark,
      name: tag.name + mark,
      parents: pathLabel(path.slice(0, -1)),
      depth,
      ...effectiveLook(tag, byId),
    }
  })
}

/** A tag offered while a name is typed: its option, and the main name picking it gives. */
export interface TagSuggestion extends TagOption {
  name: string
}

/**
 * The live, active tags of `kind` whose name or another name (a synonym, a
 * merged tag's name: `merged`) contains `query`, ignoring case, as
 * `tagOptions` lists them. A tag whose main name is among `taken` (the names
 * already chosen) is left out; so is every tag for a blank query.
 */
export function tagSuggestions(
  tags: readonly Tag[],
  kind: TagKind,
  query: string,
  taken: readonly string[],
  merged: ReadonlyMap<ShortId, readonly string[]> = new Map(),
): TagSuggestion[] {
  if (query.trim() === '') return []
  const takenKeys = new Set(taken.map(foldCase))
  const byId = new Map(tags.map((t) => [t.id, t]))
  const wanted = new Set(
    tags
      .filter((t) => !takenKeys.has(foldCase(t.name)))
      .filter((t) => tagMatches(t, query, merged.get(t.id) ?? []))
      .map((t) => t.id),
  )
  return tagOptions(tags, kind)
    .filter((option) => wanted.has(option.id))
    .map((option) => ({ ...option, name: byId.get(option.id)!.name }))
}

/** Why a tag is not offered in pickers: deleted, archived, or null when it is offered. */
export function unofferedState(tag: Tag): 'deleted' | 'archived' | null {
  if (tag.deleted_at_utc !== null) return 'deleted'
  return tag.archived_at_utc !== null ? 'archived' : null
}

/**
 * The option for a tag a picker already holds but does not offer, so it
 * stays shown (and saving keeps it): "Rewe (deleted)", "Rewe (archived)".
 * Null for no tag, an unknown id, or a tag `tagOptions` offers anyway.
 */
export function heldOption(id: ShortId | null, byId: ReadonlyMap<ShortId, Tag>): TagOption | null {
  const tag = id === null ? undefined : byId.get(id)
  const state = tag ? unofferedState(tag) : null
  if (!tag || state === null) return null
  return { id: tag.id, label: `${tag.name} (${state})`, ...effectiveLook(tag, byId) }
}

/**
 * The siblings `id` is listed with in `tree` (its whole level, archived ones
 * included), in order; null for an id not in the tree.
 */
export function levelOf(tree: readonly TagNode[], id: ShortId): readonly Tag[] | null {
  if (tree.some((n) => n.tag.id === id)) return tree.map((n) => n.tag)
  for (const node of tree) {
    const found = levelOf(node.children, id)
    if (found) return found
  }
  return null
}

/** `ids` with `id` taken out and put at `index` of the others (clamped); the same list when it is not there. */
export function movedTo(ids: readonly ShortId[], id: ShortId, index: number): ShortId[] {
  if (!ids.includes(id)) return [...ids]
  const rest = ids.filter((x) => x !== id)
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, id)
  return rest
}
