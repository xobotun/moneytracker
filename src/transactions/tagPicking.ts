import type { ShortId } from '@/db/shortId'
import type { Tag, TagKind } from '@/db/types'
import { KIND_ICONS, effectiveLook, newTagLook } from '@/tags/look'
import { foldCase } from '@/tags/otherNames'
import {
  buildTree,
  heldOption,
  pathLabel,
  tagPath,
  tagMatches,
  tagOptions,
  type TagNode,
  type TagSuggestion,
} from '@/tags/tree'
import type { NewTag } from './draft'

/** What each kind is called in the dialog's copy ("New place, saved with this transaction"). */
export const KIND_NOUNS: Record<TagKind, string> = {
  category: 'category',
  merchant: 'merchant',
  location: 'place',
  journey: 'journey',
  tag: 'tag',
}

/**
 * One line of a tag picker's list: a tag (live and active, an archived
 * namesake, or one created in this dialog and not yet saved), or Create for
 * the name typed.
 */
export type PickerOption =
  | { type: 'tag'; option: TagSuggestion; archived: boolean; pending: boolean; depth?: number }
  | { type: 'create'; name: string }

/** What a pending tag shows: its kind's icon in the first preset colour, until Save gives it a random one. */
function pendingSuggestion(tag: NewTag): TagSuggestion {
  const { colour, icon } = newTagLook(tag.kind, () => 0)
  return {
    id: tag.id,
    label: tag.name,
    name: tag.name,
    colour,
    icon,
    fallback: KIND_ICONS[tag.kind],
  }
}

/**
 * What a picker of `kind` offers for the text typed (§6.4, §7), in this order:
 * - live, active tags whose name, other name (synonym, merged: `merged`) or
 *   path contains it;
 * - tags created in this dialog (`pending`) whose name contains it;
 * - a live archived tag whose name or other name equals it, ignoring case,
 *   marked "(archived)";
 * - Create, only when no live tag of the kind (under any parent, archived
 *   too) and no pending one is called that.
 * `exclude` leaves out tags already chosen. A blank query offers every live,
 * active tag of the kind in tree order (`depth` says how far to indent), then
 * the pending ones, and no Create: for choosing by looking.
 */
export function pickerOptions(
  tags: readonly Tag[],
  kind: TagKind,
  query: string,
  merged: ReadonlyMap<ShortId, readonly string[]>,
  pending: readonly NewTag[],
  exclude: ReadonlySet<ShortId> = new Set(),
): PickerOption[] {
  const name = query.trim()
  if (name === '') return browseOptions(tags, kind, pending, exclude)
  const key = foldCase(name)
  const pathQuery = name.includes('›')
  const byId = new Map(tags.map((t) => [t.id, t]))
  const live = tags.filter((t) => t.kind === kind && t.deleted_at_utc === null)
  const isCalled = (t: Tag) =>
    [t.name, ...t.synonyms, ...(merged.get(t.id) ?? [])].some((n) => foldCase(n) === key)
  const pendingOfKind = pending.filter((p) => p.kind === kind)

  const options: PickerOption[] = []
  for (const option of tagOptions(tags, kind, exclude)) {
    const tag = byId.get(option.id)!
    // A path query ("food ›") keeps its separator, which the loose match would drop.
    const byName = pathQuery
      ? [tag.name, ...tag.synonyms, ...(merged.get(tag.id) ?? [])].some((n) =>
          foldCase(n).includes(key),
        )
      : tagMatches(tag, name, merged.get(tag.id) ?? [])
    if (!byName && !foldCase(option.label).includes(key)) {
      continue
    }
    options.push({
      type: 'tag',
      option: { ...option, name: tag.name },
      archived: false,
      pending: false,
    })
  }
  for (const p of pendingOfKind) {
    if (exclude.has(p.id) || !foldCase(p.name).includes(key)) continue
    options.push({ type: 'tag', option: pendingSuggestion(p), archived: false, pending: true })
  }
  for (const t of live) {
    if (t.archived_at_utc === null || exclude.has(t.id) || !isCalled(t)) continue
    const option = {
      id: t.id,
      label: `${pathLabel(tagPath(t, byId))} (archived)`,
      name: t.name,
      ...effectiveLook(t, byId),
    }
    options.push({ type: 'tag', option, archived: true, pending: false })
  }
  if (!live.some(isCalled) && !pendingOfKind.some((p) => foldCase(p.name) === key)) {
    options.push({ type: 'create', name })
  }
  return options
}

/**
 * The option for a tag a picker holds: a pending one by its name, a live
 * active one by its path, a deleted or archived one marked (`heldOption`).
 * Undefined for an unknown id.
 */
export function heldPickerOption(
  id: ShortId,
  tags: readonly Tag[],
  pending: readonly NewTag[],
): TagSuggestion | undefined {
  const byId = new Map(tags.map((t) => [t.id, t]))
  const own = pending.find((p) => p.id === id)
  if (own) return pendingSuggestion(own)
  const tag = byId.get(id)
  if (!tag) return undefined
  const unoffered = heldOption(id, byId)
  if (unoffered) return { ...unoffered, name: tag.name }
  return {
    id,
    label: pathLabel(tagPath(tag, byId)),
    name: tag.name,
    ...effectiveLook(tag, byId),
  }
}

/**
 * Every live, active tag of `kind` in tree order (depth first, siblings by
 * name), `tagOptions`' set. A tag whose parent is archived, deleted or
 * left out (`exclude`) is lifted to the parent's level, so its `depth` counts only listed ancestors.
 */
function browseOptions(
  tags: readonly Tag[],
  kind: TagKind,
  pending: readonly NewTag[],
  exclude: ReadonlySet<ShortId>,
): PickerOption[] {
  const active = tags.filter((t) => t.archived_at_utc === null)
  const offered = new Map(tagOptions(tags, kind).map((o) => [o.id, o]))
  const options: PickerOption[] = []
  // A left-out tag stays in the tree, so its children go up exactly one level,
  // to its parent's; only the listed ancestors count toward the depth.
  const visit = (nodes: readonly TagNode[], depth: number) => {
    for (const { tag, children } of nodes) {
      const option = offered.get(tag.id)
      const listed = option !== undefined && !exclude.has(tag.id)
      if (listed) {
        options.push({
          type: 'tag',
          option: { ...option, name: tag.name },
          archived: false,
          pending: false,
          depth,
        })
      }
      visit(children, listed ? depth + 1 : depth)
    }
  }
  visit(buildTree(active, kind), 0)
  for (const p of pending) {
    if (p.kind === kind && !exclude.has(p.id)) {
      options.push({ type: 'tag', option: pendingSuggestion(p), archived: false, pending: true })
    }
  }
  return options
}
