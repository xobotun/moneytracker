<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Card from 'primevue/card'
import PageTitle from '@/components/PageTitle.vue'
import Tabs from 'primevue/tabs'
import TabList from 'primevue/tablist'
import Tab from 'primevue/tab'
import TabPanel from 'primevue/tabpanel'
import IconField from 'primevue/iconfield'
import InputIcon from 'primevue/inputicon'
import InputText from 'primevue/inputtext'
import ToggleSwitch from 'primevue/toggleswitch'
import Select from 'primevue/select'
import SelectButton from 'primevue/selectbutton'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import PageErrorMessage from '@/components/PageErrorMessage.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import TagTreeRow from '@/components/tags/TagTreeRow.vue'
import TagEditDialog from '@/components/tags/TagEditDialog.vue'
import TagMergeDialog from '@/components/tags/TagMergeDialog.vue'
import LocationsMap from '@/components/tags/LocationsMap.vue'
import TagOptionLabel from '@/components/tags/TagOptionLabel.vue'
import TagChip from '@/components/tags/TagChip.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { KIND_NOUNS, KIND_PLURALS } from '@/components/tags/tagForm'
import UndoToast from '@/components/transactions/UndoToast.vue'
import { MergeUndoStaleError } from '@/db/errors'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import { usePointerDrag } from './usePointerDrag'
import type { ShortId } from '@/db/shortId'
import type { Tag, TagKind } from '@/db/types'
import { KIND_ICONS, effectiveLook } from '@/tags/look'
import { setIconClass } from '@/icons/sets'
import { mergedNamesByTag } from '@/tags/otherNames'
import { mapLocations } from '@/tags/locationsMap'
import { byJourneyDate, currentJourney, effectiveCurrency } from '@/tags/journeys'
import { useToday } from '@/composables/useToday'
import {
  buildTree,
  filterTree,
  flattenTree,
  heldOption,
  linkFilter,
  pathLabel,
  placeMatch,
  orderByMatch,
  tagOptions,
  tagPath,
  type LinkChoice,
  type RowFact,
  type RowLink,
} from '@/tags/tree'
import { useLayoutStore, type TagRowStyle } from '@/stores/layout'
import { formatDay } from '@/format/date'
import { formatMetres } from '@/format/distance'
import { DEFAULT_LOCATION_RADIUS_METRES } from '@/db/repositories/TagDetailsRepository'
import { usePinnedHeader } from './usePinnedHeader'

const KINDS: readonly TagKind[] = ['category', 'merchant', 'location', 'journey', 'tag']
const TAB_LABELS: Record<TagKind, string> = {
  category: 'Categories',
  merchant: 'Merchants',
  location: 'Locations',
  journey: 'Journeys',
  tag: 'Tags',
}
// What each kind is for (decisions §1), for an empty tab.
const KIND_HINTS: Record<TagKind, string> = {
  category:
    'What kind of spending or income a transaction is: Food › Groceries, Salary. Every transaction has one.',
  merchant: 'Who was paid, or who paid: Rewe, Amazon.',
  location: 'Where you paid, down to a single store: Germany › Berlin › Rewe Alexanderplatz.',
  journey: 'Trips and stays, like Summer 2026 › Lisbon, to see what each one cost.',
  tag: 'Anything else to slice by, like #birthday or #mia. A transaction can have many.',
}

const store = useTagsStore()
const route = useRoute()
const router = useRouter()
const loadError = ref<string | null>(null)
const actionError = ref<string | null>(null)
/** Why On a journey could not be kept on this device; said in the Journeys tab's bar. */
const switchError = ref<string | null>(null)
// The tabs and the filter row, pinned: their height, as the scroll margin of
// everything below them (`--pinned-height`, main.css), keeps a focused row in view.
const pinned = useTemplateRef<HTMLElement>('pinned')
usePinnedHeader(() => pinned.value)

onMounted(async () => {
  try {
    await store.load()
  } catch (e) {
    loadError.value = `Could not load the tags. ${(e as Error).message}`
  }
})

// The open tab lives in the URL (?kind=merchant), so a link or a reload keeps it.
const kind = computed<TagKind>(() => {
  const asked = route.query.kind
  return KINDS.find((k) => k === asked) ?? 'category'
})
function openTab(next: string | number) {
  void router.replace({ query: { ...route.query, kind: String(next) } })
}
const noun = computed(() => KIND_NOUNS[kind.value])
const nouns = computed(() => KIND_PLURALS[kind.value])

// --- The tree ---

const query = ref('')
/** Reorder mode (TAGS-16): grips and arrows on every row, archived tags shown, no filter. */
const reordering = ref(false)

// The dropdown beside the filter on the tabs whose tags link to another one:
// locations by their merchant, merchants by their default category (or one
// of its sub-categories). Page state, like the filter text.
const LINK_FILTERS: Partial<
  Record<TagKind, { kind: TagKind; noun: string; any: string; none: string; subtree: boolean }>
> = {
  location: {
    kind: 'merchant',
    noun: 'merchant',
    any: 'Any merchant',
    none: 'No merchant',
    subtree: false,
  },
  merchant: {
    kind: 'category',
    noun: 'category',
    any: 'Any category',
    none: 'No default category',
    subtree: true,
  },
}
const linkChoice = ref<LinkChoice>('any')
const linkSpec = computed(() => LINK_FILTERS[kind.value])
// A chosen tag archived or deleted since stays shown, labelled so.
const linkChoices = computed(() => {
  const spec = linkSpec.value
  if (!spec) return []
  const chosen = linkChoice.value
  const held = chosen === 'any' || chosen === 'none' ? null : heldOption(chosen, store.byId)
  return [
    { id: 'any', label: spec.any },
    { id: 'none', label: spec.none },
    ...tagOptions(store.tags, spec.kind),
    ...(held ? [held] : []),
  ]
})
const linkKeeps = computed(() => {
  const spec = linkSpec.value
  return spec
    ? linkFilter(linkChoice.value, store.detailLinks, store.tags, spec.subtree)
    : () => true
})

watch(kind, () => {
  reordering.value = false
  query.value = ''
  linkChoice.value = 'any'
  actionError.value = null
  switchError.value = null
})

const merged = computed(() => mergedNamesByTag(store.tags))
const otherNames = (tag: Tag) => [...tag.synonyms, ...(merged.value.get(tag.id) ?? [])]

// What a merchant or location links to, shown on its row as plain text.
const LINK_ROLES: Partial<Record<TagKind, string>> = {
  merchant: 'default category',
  location: 'merchant',
}
function linkOf(tag: Tag): RowLink | null {
  const role = LINK_ROLES[tag.kind]
  const id = store.detailLinks.get(tag.id)
  const linked = id === undefined ? undefined : store.byId.get(id)
  if (!role || !linked) return null
  return {
    role,
    label: pathLabel(tagPath(linked, store.byId)),
    look: effectiveLook(linked, store.byId),
    deleted: linked.deleted_at_utc !== null,
  }
}
// --- Row style: slim one-line rows, or every detail; or, for locations, a map ---
// (per device, see the layout store)

const layout = useLayoutStore()
const detailed = computed(() => layout.tagRows === 'detailed')
const onMap = computed(() => kind.value === 'location' && layout.locationsView === 'map')
type Display = TagRowStyle | 'map'
const ROW_STYLES: { value: Display; label: string; icon: string }[] = [
  { value: 'slim', label: 'Slim', icon: 'pi pi-bars' },
  { value: 'detailed', label: 'Detailed', icon: 'pi pi-align-left' },
]
const displays = computed(() =>
  kind.value === 'location'
    ? [...ROW_STYLES, { value: 'map' as const, label: 'Map', icon: 'pi pi-map' }]
    : ROW_STYLES,
)
const display = computed<Display>(() => (onMap.value ? 'map' : layout.tagRows))
async function setDisplay(choice: Display | null) {
  if (choice === null) return // one is always chosen
  actionError.value = null
  try {
    if (choice === 'map') await layout.setLocationsView('map')
    else {
      await Promise.all([
        layout.setTagRows(choice),
        kind.value === 'location' ? layout.setLocationsView('list') : undefined,
      ])
    }
  } catch (e) {
    actionError.value = `Could not keep the view on this device. ${(e as Error).message}`
  }
}

// A journey's dates, derived from its transactions until typed: read with
// the tags, every journey in one query.
const journeyDates = computed(() => store.journeyDatesById)

/**
 * What a detailed row lists under the names: a location's place, a journey's
 * dates and currency, and when a location or merchant is not matched
 * automatically.
 */
function factsOf(tag: Tag): RowFact[] {
  if (tag.kind === 'location') {
    const d = store.detailsById.get(tag.id)
    if (!d) return []
    const facts: RowFact[] = []
    if (d.address) facts.push({ text: d.address, derived: false })
    else if (d.position) {
      facts.push({ text: `${d.position.latitude}, ${d.position.longitude}`, derived: false })
    }
    if (d.position) {
      const radius = d.radius_metres ?? DEFAULT_LOCATION_RADIUS_METRES
      facts.push({ text: `within ${formatMetres(radius)}`, derived: false })
    }
    if (d.auto_match === false) facts.push({ text: 'not matched automatically', derived: false })
    return facts
  }
  if (tag.kind === 'merchant') {
    const d = store.detailsById.get(tag.id)
    return d?.auto_match === false ? [{ text: 'not matched automatically', derived: false }] : []
  }
  if (tag.kind === 'journey') {
    const facts: RowFact[] = []
    const dates = journeyDates.value.get(tag.id)
    const source = 'From its transactions and the journeys under it'
    if (dates?.start) {
      facts.push({
        text: `from ${formatDay(dates.start)}`,
        derived: !dates.startTyped,
        title: dates.startTyped ? undefined : source,
      })
    }
    if (dates?.end) {
      facts.push({
        text: `to ${formatDay(dates.end)}`,
        derived: !dates.endTyped,
        title: dates.endTyped ? undefined : source,
      })
    }
    const { currency, from } = effectiveCurrency(tag, store.byId, store.detailsById)
    if (currency !== null) {
      const inherited = from !== null && from.id !== tag.id
      facts.push({
        text: `in ${currency}`,
        derived: inherited,
        title: inherited ? `Inherited from ${from.name}` : undefined,
      })
    }
    return facts
  }
  return []
}

// --- Archived tags: left out unless "Show archived" is on for the tab ---

const showingArchived = ref(new Set<TagKind>())
const showArchived = computed({
  get: () => showingArchived.value.has(kind.value),
  set: (on: boolean) => {
    const next = new Set(showingArchived.value)
    if (on) next.add(kind.value)
    else next.delete(kind.value)
    showingArchived.value = next
  },
})
const archivedCount = computed(
  () =>
    store.tags.filter(
      (t) => t.kind === kind.value && t.deleted_at_utc === null && t.archived_at_utc !== null,
    ).length,
)

// The live tree, archived tags included; the page shows the tags the filter
// lets through with their ancestors, so an archived tag with active children
// stays as their (faint) parent.
// Journeys go by date, the newest first; the other kinds by name.
const tree = computed(() =>
  buildTree(
    store.tags,
    kind.value,
    kind.value === 'journey' ? byJourneyDate(journeyDates.value) : undefined,
  ),
)
const typed = computed(() => query.value.trim() !== '')
const filtering = computed(() => typed.value || linkChoice.value !== 'any')
/** The filter row shows once there are tags of the open kind to filter. */
const filterRowShown = computed(() => !loadError.value && store.loaded && tree.value.length > 0)
/** A place's live merchant's names: its name, synonyms and merged names (a deleted merchant has none that match). */
function merchantNamesOf(t: Tag): string[] {
  if (t.kind !== 'location') return []
  const id = store.detailLinks.get(t.id)
  const merchant = id === undefined ? undefined : store.byId.get(id)
  if (!merchant || merchant.kind !== 'merchant' || merchant.deleted_at_utc !== null) return []
  return [merchant.name, ...otherNames(merchant)]
}
/** How a tag matches the typed text: a place also by its merchant's names and its address. */
const matchOf = (t: Tag) =>
  placeMatch(
    t,
    query.value,
    merged.value.get(t.id) ?? [],
    merchantNamesOf(t),
    t.kind === 'location' ? (store.detailsById.get(t.id)?.address ?? null) : null,
  )
const shows = (t: Tag) =>
  (showArchived.value || reordering.value || t.archived_at_utc === null) &&
  matchOf(t) !== null &&
  linkKeeps.value(t)
const nothingMatches = computed(() => {
  const chosen = linkChoice.value === 'any' ? null : `the ${linkSpec.value?.noun} chosen`
  if (!typed.value) return `No ${nouns.value} with ${chosen}.`
  return `Nothing matches “${query.value}”${chosen ? ` with ${chosen}` : ''}.`
})
const shownTree = computed(() => {
  const kept = filterTree(tree.value, shows)
  // Places found by their own names come before those found through the merchant, then by address.
  return kind.value === 'location' && typed.value
    ? orderByMatch(kept, (t) => {
        const how = matchOf(t)
        // An ancestor kept only for its matches ranks by them.
        return how === 'own' ? 0 : how === 'merchant' ? 1 : how === 'address' ? 2 : Infinity
      })
    : kept
})
// While filtering every branch is open, so each match shows.
const rows = computed(() =>
  flattenTree(
    shownTree.value,
    (id) => filtering.value || !layout.collapsedTagBranches.includes(id),
  ),
)

// The map: every placed location the filter lets through, and a count of the
// ones it leaves off for want of a position. Worked out only while shown.
const located = computed(() =>
  onMap.value ? mapLocations(store.tags, store.detailsById, shows) : { shown: [], unplaced: 0 },
)

// --- Reorder (TAGS-16): drag by the grip (a mouse drags the row), or the arrows ---

/** Journeys go by date and a map has no rows: only the other tabs' trees are ordered by hand. */
const reorderable = computed(
  () => kind.value !== 'journey' && !onMap.value && !filtering.value && tree.value.length > 0,
)
const reorderError = ref<string | null>(null)
const announcement = ref('')
const moving = ref(false)

/** Where each tag stands among its siblings: its level (a parent's id, or 'top'), its index there and the level's size. */
const places = computed(() => {
  const found = new Map<ShortId, { level: string; index: number; count: number }>()
  const visit = (nodes: readonly { tag: Tag; children: typeof tree.value }[], level: string) => {
    nodes.forEach((n, index) => {
      found.set(n.tag.id, { level, index, count: nodes.length })
      visit(n.children, n.tag.id)
    })
  }
  visit(tree.value, 'top')
  return found
})
const canStep = (id: ShortId, step: -1 | 1) => {
  const at = places.value.get(id)
  return at !== undefined && at.index + step >= 0 && at.index + step < at.count
}

async function moveTo(tag: Tag, index: number) {
  if (moving.value) return
  moving.value = true
  reorderError.value = null
  try {
    await store.reorder(tag.id, index)
    const at = places.value.get(tag.id)
    if (at) announcement.value = `${tag.name} moved to position ${at.index + 1} of ${at.count}.`
  } catch (e) {
    reorderError.value = `Could not move it. ${(e as Error).message}`
  } finally {
    moving.value = false
  }
}

async function step(tag: Tag, by: -1 | 1) {
  const at = places.value.get(tag.id)
  if (!at) return
  await moveTo(tag, at.index + by)
  // The row is re-inserted, which drops keyboard focus: put it back on the same arrow.
  await nextTick()
  const dir = by === -1 ? 'up' : 'down'
  const other = by === -1 ? 'down' : 'up'
  for (const d of [dir, other]) {
    const button = document.querySelector<HTMLButtonElement>(`[data-move="${tag.id}:${d}"]`)
    if (button && !button.disabled) {
      button.focus()
      return
    }
  }
}

const dragged = ref<Tag | null>(null)
const dropKey = ref<string | null>(null)
// Drop targets are the other rows of the dragged tag's own level: `tag:<id>`.
function accepts(key: string): boolean {
  const from = dragged.value && places.value.get(dragged.value.id)
  const to = places.value.get(key.split(':')[1] as ShortId)
  return !!from && !!to && from.level === to.level
}
function endDrag() {
  dragged.value = null
  dropKey.value = null
}
async function dropOn(key: string) {
  const tag = dragged.value
  endDrag()
  const to = places.value.get(key.split(':')[1] as ShortId)
  if (tag && to) await moveTo(tag, to.index)
}
const nativeDrag = window.matchMedia?.('(any-pointer: fine)').matches ?? true
function onDragStart(event: DragEvent, tag: Tag) {
  dragged.value = tag
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', tag.name) // Firefox starts a drag only with data
  }
}
function onDragOver(event: DragEvent, key: string) {
  if (!accepts(key)) return
  event.preventDefault()
  dropKey.value = key
}
function onDrop(event: DragEvent, key: string) {
  if (!accepts(key)) return
  event.preventDefault()
  void dropOn(key)
}
const pointerDrag = usePointerDrag({
  accepts,
  onOver: (key) => {
    dropKey.value = key
  },
  onEnd: (key) => {
    if (key) void dropOn(key)
    else endDrag()
  },
})
// A mouse drags natively; a finger rests on the grip for a moment first.
function onGripDown(event: PointerEvent, tag: Tag) {
  const element = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-drag-item]')
  if (element) pointerDrag.start(event, element, () => (dragged.value = tag))
}

// A branch's fold is remembered on this device; a failed save puts the old state back (the store reverts).
const toggle = (id: ShortId) => void layout.toggleTagBranch(id).catch(() => {})

// --- The journey under way today, at the top of the Journeys tab ---

// The device's date, moved on at midnight (TZ-04.7).
const { today } = useToday()

const current = computed(() =>
  kind.value === 'journey' ? currentJourney(tree.value, journeyDates.value, today.value) : null,
)
const currentChip = computed(() =>
  current.value
    ? {
        label: pathLabel(tagPath(current.value, store.byId)),
        ...effectiveLook(current.value, store.byId),
      }
    : null,
)
const currentSince = computed(() =>
  current.value ? journeyDates.value.get(current.value.id) : undefined,
)

/**
 * The bar shows the journey under way; with none, it shows while On a journey is on, so the
 * switch can still be turned off by hand (design §6.8: it stays on until then). On an empty tab
 * it shows too, above the "Add your first journey" prompt, so the switch can be turned on before
 * the first journey exists (TAGS-12.12).
 */
const journeyBarShown = computed(
  () =>
    kind.value === 'journey' &&
    store.loaded &&
    !loadError.value &&
    (current.value !== null || layout.onJourney || tree.value.length === 0),
)

/** "On this journey on this device": per device, shown at once, put back if it is not kept. */
async function setOnJourney(on: boolean) {
  switchError.value = null
  try {
    await layout.setOnJourney(on)
  } catch (e) {
    switchError.value = `Could not keep the journey switch on this device. ${(e as Error).message}`
  }
}

/** "End journey": it ends today, and the bar moves on to the next one under way, if any. */
async function endJourney(journey: Tag) {
  actionError.value = null
  try {
    await store.endJourney(journey.id)
  } catch (e) {
    actionError.value = `Could not end “${journey.name}”. ${(e as Error).message}`
  }
}

const hasDuplicates = computed(() =>
  store.tags.some((t) => t.kind === kind.value && store.duplicateIds.has(t.id)),
)

// --- Deleted tags (merged ones are never listed: they cannot come back; nor are
// deleted ones nothing uses, which stay in the data only for sync, TAGS-07.8) ---

const showDeleted = ref(false)
const deletedTags = computed(() =>
  store.tags
    .filter(
      (t) =>
        t.kind === kind.value &&
        t.deleted_at_utc !== null &&
        t.merged_into_id === null &&
        store.usedDeletedIds.has(t.id),
    )
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
)
/** "was under Food" while that parent is still there. */
function formerParent(tag: Tag): string | null {
  const parent = tag.parent_id === null ? undefined : store.byId.get(tag.parent_id)
  return parent && parent.deleted_at_utc === null ? parent.name : null
}

async function restore(tag: Tag) {
  actionError.value = null
  try {
    await store.restore(tag.id)
  } catch (e) {
    actionError.value = `Could not restore “${tag.name}”. ${(e as Error).message}`
  }
}

// --- Dialogs ---

const editVisible = ref(false)
const editing = ref<{ tag: Tag | null; parentId: ShortId | null }>({ tag: null, parentId: null })
// The journey "Continue journey" continues; null for every other new tag.
const continuing = ref<Tag | null>(null)
const mergeVisible = ref(false)
const mergeSource = ref<Tag | null>(null)

function openAdd(parentId: ShortId | null) {
  editing.value = { tag: null, parentId }
  continuing.value = null
  editVisible.value = true
}

function openEdit(tag: Tag) {
  editing.value = { tag, parentId: tag.parent_id }
  continuing.value = null
  editVisible.value = true
}

/** The new-journey dialog, next to the journey under way, which saving ends. */
function openContinue(current: Tag) {
  editing.value = { tag: null, parentId: current.parent_id }
  continuing.value = current
  editVisible.value = true
}

function openEditById(id: ShortId) {
  const tag = store.byId.get(id)
  if (tag) openEdit(tag)
}

// A link to one tag (`?open=<id>`, from a budget's "earnings, not counted") opens its dialog once
// the tags are loaded, then leaves the URL: a reload or a tab switch would open it again.
watch(
  [() => store.loaded, () => route.query.open],
  ([loaded, open]) => {
    if (!loaded || typeof open !== 'string') return
    openEditById(open as ShortId)
    const rest = Object.fromEntries(Object.entries(route.query).filter(([key]) => key !== 'open'))
    void router.replace({ query: rest })
  },
  { immediate: true },
)

// Locations too close together on the map to zoom apart: picked from a list,
// in the order the map gave them (by name).
const pickVisible = ref(false)
const pickIds = ref<ShortId[]>([])
const picked = computed(() =>
  pickIds.value.flatMap((id) => {
    const tag = store.byId.get(id)
    return tag && tag.deleted_at_utc === null ? [tag] : []
  }),
)

function openPick(ids: ShortId[]) {
  pickIds.value = ids
  const [first, ...more] = picked.value
  if (!first) return
  if (more.length === 0)
    openEdit(first) // the others are gone: nothing to pick from
  else pickVisible.value = true
}

function editPicked(tag: Tag) {
  pickVisible.value = false
  openEdit(tag)
}

// The merge dialog opens over the edit dialog; a merge closes both.
function openMerge(tag: Tag) {
  mergeSource.value = tag
  mergeVisible.value = true
}

function onMerged() {
  editVisible.value = false
}

// --- Undo right after a merge (TAGS-15): offered while the page stays open and nothing touched the tags ---

const MERGE_UNDO_SECONDS = 10
const mergeUndoError = ref<string | null>(null)
const budgetsStore = useBudgetsStore()

async function undoMerge() {
  try {
    await store.undoMerge()
    mergeUndoError.value = null
    await budgetsStore
      .loadAfterWrite()
      .catch((e) => console.warn('Could not read the budgets again.', e))
  } catch (e) {
    mergeUndoError.value =
      e instanceof MergeUndoStaleError
        ? 'The merge can no longer be undone: something changed since.'
        : `The merge could not be undone: ${e instanceof Error ? e.message : String(e)}`
  }
}

// A merge Undo does not outlive the page.
onBeforeUnmount(() => store.dropMergeUndo())
</script>

<template>
  <Card>
    <template #title>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>Tags</PageTitle>
        <!-- ml-auto on a wrapper: PrimeVue's Button sets its own margins. With the title in
             the top bar the row has one child, and justify-between would put it on the left. -->
        <span v-if="tree.length > 0" class="ml-auto flex gap-2">
          <Button
            v-if="reorderable || reordering"
            :label="reordering ? 'Done' : 'Reorder'"
            :icon="reordering ? 'pi pi-check' : 'pi pi-sort-alt'"
            severity="secondary"
            outlined
            size="small"
            :aria-label="reordering ? 'Done' : `Reorder ${nouns}`"
            :aria-pressed="reordering"
            @click="reordering = !reordering"
          />
          <Button
            v-if="!reordering"
            :label="`Add ${noun}`"
            icon="pi pi-plus"
            size="small"
            @click="openAdd(null)"
          />
        </span>
      </div>
    </template>

    <template #content>
      <Tabs :value="kind" scrollable @update:value="openTab">
        <!-- The tabs and the filter row stay pinned to the top of the scroller while
             the list (or the map) scrolls under them. -->
        <div
          ref="pinned"
          data-pinned
          class="sticky top-0 z-10 flex flex-col gap-4 bg-(--p-card-background) pb-3"
        >
          <TabList>
            <Tab v-for="k in KINDS" :key="k" :value="k">{{ TAB_LABELS[k] }}</Tab>
          </TabList>

          <!-- The dropdown takes a line of its own on a narrow screen. -->
          <div v-if="filterRowShown && !reordering" class="flex flex-wrap gap-2">
            <IconField class="min-w-0 flex-1">
              <InputIcon class="pi pi-search" />
              <InputText
                v-model="query"
                type="search"
                :placeholder="`Find a ${noun}`"
                :aria-label="`Find a ${noun} by any of its names`"
                fluid
              />
            </IconField>
            <Select
              v-if="linkSpec"
              v-model="linkChoice"
              input-id="tags-link-filter"
              :options="linkChoices"
              option-label="label"
              option-value="id"
              :aria-label="`Show only the ${nouns} of one ${linkSpec.noun}`"
              filter
              class="order-last w-full md:order-none md:w-56"
            >
              <template #value="{ value }">
                <TagOptionLabel :option="linkChoices.find((o) => o.id === value)" />
              </template>
              <template #option="{ option }">
                <TagOptionLabel :option="option" />
              </template>
            </Select>
            <SelectButton
              :model-value="display"
              :options="displays"
              option-value="value"
              option-label="label"
              :allow-empty="false"
              :aria-label="
                kind === 'location'
                  ? 'Show: slim rows, detailed rows or a map (kept on this device)'
                  : 'Rows: slim or detailed (kept on this device)'
              "
              @update:model-value="setDisplay"
            >
              <template #option="{ option }">
                <span :class="option.icon" aria-hidden="true" />
                <span class="sr-only md:not-sr-only">{{ option.label }}</span>
              </template>
            </SelectButton>
          </div>
        </div>
        <!-- One panel, the open tab's: PrimeVue gives it the ids that tab points at, and
        the content follows `kind` instead of being built (and the map mounted) per tab. -->
        <TabPanel :value="kind" class="mt-1 flex flex-col gap-3">
          <!-- The journey under way, and this device's switch for it on a line of its own. -->
          <div
            v-if="journeyBarShown"
            class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-gray-200 px-3 py-2 dark:border-gray-700"
            :data-current-journey="current ? '' : undefined"
          >
            <template v-if="current && currentChip">
              <span class="text-sm">Current journey:</span>
              <TagChip v-bind="currentChip" class="flex max-w-full" />
              <span
                v-if="currentSince?.start"
                class="text-sm text-gray-600 dark:text-gray-300"
                :class="currentSince.startTyped ? undefined : DERIVED_CLASS"
                :title="
                  currentSince.startTyped
                    ? undefined
                    : 'From its transactions and the journeys under it'
                "
              >
                since {{ formatDay(currentSince.start) }}
              </span>
              <Button
                type="button"
                label="Continue journey"
                icon="pi pi-forward"
                severity="secondary"
                size="small"
                class="ml-auto"
                :aria-label="`Continue ${current.name} with a new journey`"
                @click="openContinue(current)"
              />
              <Button
                type="button"
                label="End journey"
                icon="pi pi-flag"
                severity="secondary"
                size="small"
                :pt="{ label: { class: 'hidden md:inline' } }"
                :aria-label="`End ${current.name} today`"
                @click="endJourney(current)"
              />
            </template>
            <span v-else class="text-sm">No journey under way.</span>
            <div class="flex basis-full items-center gap-2">
              <ToggleSwitch
                :model-value="layout.onJourney"
                input-id="tags-on-journey"
                @update:model-value="setOnJourney"
              />
              <label for="tags-on-journey" class="text-sm">On this journey on this device</label>
            </div>
            <small
              v-if="switchError"
              role="alert"
              class="basis-full text-sm text-red-600 dark:text-red-400"
            >
              {{ switchError }}
            </small>
          </div>

          <PageErrorMessage v-if="loadError" :text="loadError" />

          <p v-else-if="!store.loaded" class="text-gray-500 dark:text-gray-400">Loading tags…</p>

          <div
            v-else-if="tree.length === 0"
            class="flex flex-col items-center gap-3 py-10 text-center"
          >
            <span
              :class="[setIconClass(KIND_ICONS[kind]), 'text-4xl text-gray-400']"
              aria-hidden="true"
            />
            <p class="max-w-sm text-gray-600 dark:text-gray-300">{{ KIND_HINTS[kind] }}</p>
            <Button :label="`Add your first ${noun}`" icon="pi pi-plus" @click="openAdd(null)" />
          </div>

          <template v-else>
            <p v-if="reordering" class="text-sm text-gray-600 dark:text-gray-300">
              Drag a {{ noun }}, or use its arrows, to move it among the others at its level. The
              order shows here and in every list of {{ nouns }}, and syncs to your other devices.
            </p>
            <Message v-if="reorderError" severity="error" :closable="false">
              {{ reorderError }}
            </Message>
            <p class="sr-only" aria-live="polite">{{ announcement }}</p>

            <label
              v-if="archivedCount > 0 && !reordering"
              class="flex items-center gap-2 self-start text-sm"
            >
              <ToggleSwitch v-model="showArchived" input-id="tags-show-archived" />
              Show archived {{ nouns }} ({{ archivedCount }})
            </label>

            <Message v-if="hasDuplicates" severity="warn" :closable="false">
              Some {{ nouns }} share a name with another one at the same level, usually because they
              were created on two devices. Merge them by hand: Edit → Merge into…
            </Message>

            <template v-if="onMap">
              <LocationsMap :locations="located.shown" @edit="openEditById" @pick="openPick" />
              <p v-if="located.unplaced > 0" class="text-sm text-gray-500 dark:text-gray-400">
                {{
                  located.unplaced === 1
                    ? '1 location has no position, so it is not on the map.'
                    : `${located.unplaced} locations have no position, so they are not on the map.`
                }}
              </p>
              <p
                v-else-if="located.shown.length === 0 && filtering"
                class="text-gray-500 dark:text-gray-400"
              >
                {{ nothingMatches }}
              </p>
            </template>
            <ul v-else-if="rows.length > 0" class="flex flex-col" :aria-label="TAB_LABELS[kind]">
              <li
                v-for="row in rows"
                :key="row.tag.id"
                :data-drop-key="reordering ? `tag:${row.tag.id}` : undefined"
                :draggable="reordering && nativeDrag"
                @dragstart="reordering && onDragStart($event, row.tag)"
                @dragover="reordering && onDragOver($event, `tag:${row.tag.id}`)"
                @drop="reordering && onDrop($event, `tag:${row.tag.id}`)"
                @dragend="endDrag"
              >
                <TagTreeRow
                  :row="row"
                  :look="effectiveLook(row.tag, store.byId)"
                  :other-names="otherNames(row.tag)"
                  :link="linkOf(row.tag)"
                  :facts="detailed ? factsOf(row.tag) : []"
                  :detailed="detailed"
                  :duplicate="store.duplicateIds.has(row.tag.id)"
                  :noun="noun"
                  :reordering="reordering"
                  :can-up="canStep(row.tag.id, -1)"
                  :can-down="canStep(row.tag.id, 1)"
                  :dragging="dragged?.id === row.tag.id"
                  :drop-target="dropKey === `tag:${row.tag.id}`"
                  @grip="onGripDown($event, row.tag)"
                  @step="step(row.tag, $event)"
                  @toggle="toggle(row.tag.id)"
                  @add="openAdd(row.tag.id)"
                  @edit="openEdit(row.tag)"
                />
              </li>
            </ul>
            <p v-else-if="filtering" class="text-gray-500 dark:text-gray-400">
              {{ nothingMatches }}
            </p>
            <p v-else class="text-gray-500 dark:text-gray-400">Every {{ noun }} is archived.</p>
          </template>

          <Message v-if="actionError" severity="error" :closable="false">{{ actionError }}</Message>

          <template v-if="store.loaded && deletedTags.length > 0">
            <label class="flex items-center gap-2 self-start text-sm">
              <ToggleSwitch v-model="showDeleted" input-id="tags-show-deleted" />
              Show deleted {{ nouns }} ({{ deletedTags.length }})
            </label>
            <ul v-if="showDeleted" class="flex flex-col" :aria-label="`Deleted ${nouns}`">
              <li
                v-for="tag in deletedTags"
                :key="tag.id"
                class="row-hover flex items-center gap-2 rounded-md py-1"
              >
                <span class="w-8 shrink-0" aria-hidden="true" />
                <IconBadge v-bind="effectiveLook(tag, store.byId)" small class="opacity-60" />
                <div class="flex min-w-0 flex-1 items-baseline gap-2">
                  <span class="truncate text-gray-600 line-through dark:text-gray-300">
                    {{ tag.name }}
                  </span>
                  <span v-if="formerParent(tag)" class="truncate text-sm text-gray-500">
                    was under {{ formerParent(tag) }}
                  </span>
                </div>
                <Button
                  type="button"
                  label="Restore"
                  icon="pi pi-replay"
                  severity="secondary"
                  text
                  size="small"
                  :aria-label="`Restore ${tag.name}`"
                  :pt="{ label: { class: 'hidden md:inline' } }"
                  @click="restore(tag)"
                />
              </li>
            </ul>
          </template>
        </TabPanel>
      </Tabs>
    </template>
  </Card>

  <Dialog
    v-model:visible="pickVisible"
    modal
    :header="`${picked.length} locations here`"
    :draggable="false"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
  >
    <ul class="flex flex-col" aria-label="Locations here">
      <li v-for="tag in picked" :key="tag.id">
        <Button
          type="button"
          severity="secondary"
          text
          class="w-full justify-start!"
          :aria-label="`Edit ${tag.name}`"
          @click="editPicked(tag)"
        >
          <IconBadge v-bind="effectiveLook(tag, store.byId)" small />
          <span class="min-w-0 truncate">{{ tag.name }}</span>
        </Button>
      </li>
    </ul>
  </Dialog>
  <TagEditDialog
    v-model:visible="editVisible"
    :kind="kind"
    :tag="editing.tag"
    :parent-id="editing.parentId"
    :continues="continuing"
    :close-on-escape="!mergeVisible"
    @merge="openMerge"
  />
  <TagMergeDialog
    v-if="mergeSource"
    v-model:visible="mergeVisible"
    :source="mergeSource"
    @merged="onMerged"
  />
  <div
    v-if="store.mergeUndo || mergeUndoError"
    class="pointer-events-none fixed bottom-4 left-4 z-40 flex max-w-[calc(100%-2rem)]"
    data-undo-corner
  >
    <UndoToast
      :key="store.mergeUndo?.key ?? 0"
      :text="mergeUndoError ?? store.mergeUndo?.text ?? ''"
      :seconds="MERGE_UNDO_SECONDS"
      @undo="undoMerge"
      @expire="store.dropMergeUndo(); mergeUndoError = null"
    />
  </div>
</template>
