import { computed, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { MergeUndo } from '@/db/tagMergeUndo'
import { MergeUndoStaleError } from '@/db/errors'
import { getTagDetailsRepository, getTagsRepository } from '@/db/init'
import type { ShortId } from '@/db/shortId'
import type { Tag, TagDetailConflict, TagDetailValues } from '@/db/types'
import type { TagCreateInput, TagSaveInput } from '@/db/repositories/TagsRepository'
import type { JourneyDates } from '@/db/repositories/TagDetailsRepository'
import { newTagLook } from '@/tags/look'
import { foldCase } from '@/tags/otherNames'
import { subtreesOf } from '@/tags/subtrees'
import { buildTree, levelOf, movedTo } from '@/tags/tree'

/**
 * Tags of every kind, read from SQLite (the source of truth) and re-read after
 * each write. Pages look a tag up by id in `byId` (deleted and merged ones
 * included, so they can hide those), so a rename shows up everywhere after the
 * next `load()`.
 *
 * Write-through: every change is persisted first and the tags are then
 * re-read, so the state never shows something the database does not hold. A
 * failed write rethrows and leaves the state as it was.
 */
export const useTagsStore = defineStore('tags', () => {
  const tags = ref<Tag[]>([])
  const loaded = ref(false)
  /** The live tags that share a kind, a parent and a name with another one (see `duplicates()`). */
  const duplicateIds = ref<ReadonlySet<ShortId>>(new Set())
  /** The deleted tags something live still uses: the only ones the Tags page lists as deleted (TAGS-07.8). */
  const usedDeletedIds = ref<ReadonlySet<ShortId>>(new Set())
  /** The details of every tag that has any, by tag id (for lists; dialogs read their own). */
  const detailsById = ref<ReadonlyMap<ShortId, TagDetailValues>>(new Map())
  /** Every live journey's dates, typed or derived, by id (read in one query). */
  const journeyDatesById = ref<ReadonlyMap<ShortId, JourneyDates>>(new Map())
  /** Each merchant's default category and each location's merchant, by tag id. */
  const detailLinks = computed(() => {
    const links = new Map<ShortId, ShortId>()
    for (const [id, values] of detailsById.value) {
      const link = values.default_category_id ?? values.merchant_id
      if (link !== null) links.set(id, link)
    }
    return links
  })

  const byId = computed(() => new Map<ShortId, Tag>(tags.value.map((t) => [t.id, t])))
  /** Each tag's subtree (live for the Tags page and filters, `forRules` for budgets), built once per load. */
  const subtrees = computed(() => subtreesOf(tags.value))

  async function load(): Promise<void> {
    const repo = getTagsRepository()
    const details = getTagDetailsRepository()
    const [all, groups, byTag, dates, usedDeleted] = await Promise.all([
      repo.listAll(),
      repo.duplicates(),
      details.detailsByTag(),
      details.allJourneyDates(),
      repo.usedDeletedIds(),
    ])
    tags.value = all
    duplicateIds.value = new Set(groups.flat())
    usedDeletedIds.value = usedDeleted
    detailsById.value = byTag
    journeyDatesById.value = dates
    loaded.value = true
  }

  /** The tag's name; callers hide deleted tags (`deleted_at_utc !== null`). */
  function nameOf(id: ShortId): string {
    return byId.value.get(id)?.name ?? ''
  }

  /**
   * The ids of the plain tags called `names` (by a name or a synonym). The
   * `known` tags (those the account already has) come first, wherever they
   * sit: a name keeps every known tag with that main name (two at different
   * levels show as one chip), else the first known tag with it as a synonym.
   * Any other name is looked up at any level, and a name found nowhere
   * becomes a new top-level tag. Names are trimmed, empty ones ignored; the
   * result keeps first-occurrence order without duplicate ids.
   */
  async function resolvePlainTags(
    names: readonly string[],
    known: readonly ShortId[] = [],
  ): Promise<ShortId[]> {
    const repo = getTagsRepository()
    const own = (await Promise.all(known.map((id) => repo.findById(id)))).filter(
      (tag): tag is Tag => tag !== null && tag.kind === 'tag',
    )
    const ids: ShortId[] = []
    for (const raw of names) {
      const name = raw.trim()
      if (name === '') continue
      const key = foldCase(name)
      const named = own.filter((tag) => foldCase(tag.name) === key)
      const bySynonym = own.find((tag) => tag.synonyms.some((s) => foldCase(s) === key))
      const found =
        named.length > 0
          ? named
          : [
              bySynonym ??
                (await repo.findByName('tag', name)) ??
                (await repo.create({ kind: 'tag', name, parent_id: null, ...newTagLook('tag') })),
            ]
      for (const tag of found) if (!ids.includes(tag.id)) ids.push(tag.id)
    }
    await load()
    return ids
  }

  async function create(input: TagCreateInput): Promise<Tag> {
    dropMergeUndo()
    const tag = await getTagsRepository().create(input)
    await load()
    return tag
  }

  /** Ends the journey under way and starts the next one beside it (`TagsRepository.continueJourney`). */
  async function continueJourney(
    currentId: ShortId,
    input: Omit<TagCreateInput, 'kind' | 'parent_id'>,
  ): Promise<Tag> {
    dropMergeUndo()
    const tag = await getTagsRepository().continueJourney(currentId, input)
    await load()
    return tag
  }

  /** Ends the journey today, typed (`TagsRepository.endJourney`). */
  async function endJourney(id: ShortId): Promise<void> {
    dropMergeUndo()
    await getTagsRepository().endJourney(id)
    await load()
  }

  async function save(id: ShortId, input: TagSaveInput): Promise<void> {
    dropMergeUndo()
    await getTagsRepository().save(id, input)
    await load()
  }

  async function merge(
    sourceId: ShortId,
    targetId: ShortId,
    resolved?: Partial<TagDetailValues>,
  ): Promise<void> {
    const undo = await getTagsRepository().merge(sourceId, targetId, resolved)
    mergeUndo.value = {
      undo,
      text: `Merged “${byIdNow(sourceId)}” into “${byIdNow(targetId)}”`,
      key: ++mergeKeys,
    }
    await load()
  }

  /** The merge that can still be undone (TAGS-15): in memory only, so a reload or another tab has none. */
  const mergeUndo = shallowRef<{ undo: MergeUndo; text: string; key: number } | null>(null)
  let mergeKeys = 0
  const byIdNow = (id: ShortId) => byId.value.get(id)?.name ?? 'tag'

  /**
   * Undoes the last merge (`TagsRepository.undoMerge`). A stale record
   * (`MergeUndoStaleError`) is dropped and rethrown; other failures keep it
   * for another try.
   */
  async function undoMerge(): Promise<void> {
    const pending = mergeUndo.value
    if (pending === null) return
    try {
      await getTagsRepository().undoMerge(pending.undo)
    } catch (e) {
      if (e instanceof MergeUndoStaleError) mergeUndo.value = null
      throw e
    }
    mergeUndo.value = null
    await load()
  }

  /** Forgets the merge Undo: it expired, or a sync has made it unsafe (the remote may hold the merge). */
  function dropMergeUndo(): void {
    mergeUndo.value = null
  }

  async function remove(id: ShortId): Promise<void> {
    dropMergeUndo()
    await getTagsRepository().softDelete(id)
    await load()
  }

  async function restore(id: ShortId): Promise<void> {
    dropMergeUndo()
    await getTagsRepository().restore(id)
    await load()
  }

  /** Stops offering the tag in pickers; it stays on what uses it (see `TagsRepository.archive`). */
  async function archive(id: ShortId): Promise<void> {
    dropMergeUndo()
    await getTagsRepository().archive(id)
    await load()
  }

  async function unarchive(id: ShortId): Promise<void> {
    dropMergeUndo()
    await getTagsRepository().unarchive(id)
    await load()
  }

  /**
   * Puts the tag at `index` among its siblings (the live tags of its kind under
   * its parent, archived ones included, as the page lists them) and stores the
   * whole level's order (`TagsRepository.reorder`). Does nothing when it
   * already stands there. It writes tag rows, so it ends the merge Undo like any save.
   */
  async function reorder(id: ShortId, index: number): Promise<void> {
    const tag = byId.value.get(id)
    if (!tag) return
    const level = levelOf(buildTree(tags.value, tag.kind), id)
    if (!level) return
    const ids = level.map((t) => t.id)
    const next = movedTo(ids, id, index)
    if (next.every((x, i) => x === ids[i])) return
    dropMergeUndo()
    await getTagsRepository().reorder(next)
    await load()
  }

  function usageCount(id: ShortId): Promise<number> {
    return getTagsRepository().usageCount(id)
  }

  /** How many live expenses and incomes use the category: while any does, it can only be merged (TAGS-07.4). */
  function expenseIncomeUseCount(id: ShortId): Promise<number> {
    return getTagsRepository().expenseIncomeUseCount(id)
  }

  function detailConflicts(sourceId: ShortId, targetId: ShortId): Promise<TagDetailConflict[]> {
    return getTagsRepository().detailConflicts(sourceId, targetId)
  }

  function details(tag: Tag): Promise<TagDetailValues> {
    return getTagDetailsRepository().values(tag.id, tag.kind)
  }

  function journeyDates(id: ShortId) {
    return getTagDetailsRepository().journeyDates(id)
  }

  return {
    tags,
    loaded,
    duplicateIds,
    usedDeletedIds,
    detailsById,
    journeyDatesById,
    detailLinks,
    byId,
    subtrees,
    load,
    nameOf,
    resolvePlainTags,
    create,
    continueJourney,
    endJourney,
    save,
    merge,
    mergeUndo,
    undoMerge,
    dropMergeUndo,
    remove,
    restore,
    archive,
    unarchive,
    reorder,
    usageCount,
    expenseIncomeUseCount,
    detailConflicts,
    details,
    journeyDates,
  }
})
