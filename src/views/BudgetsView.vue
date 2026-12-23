<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Card from 'primevue/card'
import Message from 'primevue/message'
import PageErrorMessage from '@/components/PageErrorMessage.vue'
import SelectButton from 'primevue/selectbutton'
import DateInput from '@/components/DateInput.vue'
import InfoHint from '@/components/InfoHint.vue'
import PageTitle from '@/components/PageTitle.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import { GROUPING_ICON } from '@/components/accounts/groupingForm'
import { groupTints } from '@/components/accounts/groupTint'
import BudgetEditDialog from '@/components/budgets/BudgetEditDialog.vue'
import BudgetRow from '@/components/budgets/BudgetRow.vue'
import BudgetsCalendar from '@/components/budgets/BudgetsCalendar.vue'
import BudgetsDials from '@/components/budgets/BudgetsDials.vue'
import ChangeScopeDialog from '@/components/budgets/ChangeScopeDialog.vue'
import GroupEditDialog from '@/components/budgets/GroupEditDialog.vue'
import AvailableText from '@/components/budgets/AvailableText.vue'
import TotalText from '@/components/budgets/TotalText.vue'
import { budgetLook } from '@/components/budgets/budgetLook'
import { monthName, monthTitle } from '@/components/budgets/calendarModel'
import {
  byFullness,
  groupRuleChips,
  lookRule,
  outsideOnDate,
  pageSections,
  scopeReference,
  stepDate,
  stepEdit,
  withUnlisted,
  type DateState,
  type PageRow,
  type PageSection,
} from '@/components/budgets/budgetsPage'
import type { ShortId } from '@/db/shortId'
import { newShortId } from '@/db/shortId'
import { formatShortDate } from '@/format/date'
import { sameIcon } from '@/icons/types'
import { isCalendarDate } from '@/money/dates'
import {
  applyArrangementEdits,
  renameGroup,
  type ArrangementEdit,
} from '@/budgets/arrangementEdits'
import type { BudgetGroupInput } from '@/budgets/repository'
import type { BudgetImpact } from '@/budgets/tagHistory'
import type {
  Arrangement,
  Budget,
  BudgetGroup,
  GroupBelow,
  GroupInside,
  PeriodRange,
} from '@/budgets/types'
import { sameValue, type ChangeScope } from '@/budgets/versions'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import type { BudgetsPageView } from '@/stores/layout-types'
import { useTagsStore } from '@/stores/tags'
import { usePointerDrag } from './usePointerDrag'

// The Budgets page (design §10.1): every active budget in its group, in
// priority order (§5), each showing its period that holds the date shown;
// as a list, a month calendar of their periods or dials (the view switch).

const store = useBudgetsStore()
const layout = useLayoutStore()
const tags = useTagsStore()
const route = useRoute()
const router = useRouter()

// --- Entering: the store read again (a sync or a tag edit elsewhere shows at
// once), twelve past periods, the date from the address ---

/** This entry's read failed: what shows may be stale, so nothing is offered to change it. */
const readFailed = ref(false)

onMounted(() => {
  store.historyLength = 12
  // A failure is in store.error, shown on the page.
  store.load().then(
    () => (readFailed.value = false),
    () => (readFailed.value = true),
  )
})

/** The date to show, from `?date=` (a real day), else today. */
const dateInAddress = computed(() => {
  const asked = route.query.date
  return typeof asked === 'string' && isCalendarDate(asked) ? asked : null
})
watch(
  dateInAddress,
  (day) => {
    // Leaving for another page changes the address too: only this page's own counts.
    if (route.name === 'budgets') store.shownDate = day ?? store.today
  },
  { immediate: true },
)

/** Shows `day`, and keeps it in the address (none for today), so Back returns to it. */
function show(day: string) {
  store.shownDate = day
  const rest = Object.fromEntries(Object.entries(route.query).filter(([key]) => key !== 'date'))
  void router.replace({ query: day === store.today ? rest : { ...rest, date: day } })
}

const showingToday = computed(() => store.shownDate === store.today)
/** The `?date=` a row passes on to the budget's page: null while today shows. */
const dateQuery = computed(() => (showingToday.value ? null : store.shownDate))
const day = (d: string) => formatShortDate(d, store.today)

function step(unit: 'week' | 'month', by: 1 | -1) {
  show(stepDate(store.shownDate, unit, by))
}

/** The calendar's month buttons: the date shown a month earlier and later, its day kept (P11). */
const monthBefore = computed(() => stepDate(store.shownDate, 'month', -1))
const monthAfter = computed(() => stepDate(store.shownDate, 'month', 1))

function typed(day: string | null) {
  if (day !== null && day !== store.shownDate) show(day)
}

// --- What the page lists ---

const isEmpty = computed(() => store.loaded && store.budgets.length === 0)
/**
 * The page's actions and date controls: only over lists read in full. Before
 * the first read lands (or when it failed) the lists are empty, and a reorder
 * over them would write an arrangement replacing every stored one.
 */
const offering = computed(() => store.loaded && !readFailed.value && !isEmpty.value)
const gaugeLook = computed(() => layout.budgetListGauge)
const totals = computed(() => store.result?.group_totals ?? new Map<ShortId, null>())

/** Whether the budget has a period overlapping the calendar month that holds `date` (not just the grid's edge days). */
function hasPeriodInMonth(id: ShortId, date: string): boolean {
  const month = date.slice(0, 7)
  return store
    .monthPeriods(id)
    .some(
      ({ period }) =>
        period.start <= `${month}-31` && (period.end === null || period.end >= `${month}-01`),
    )
}

/**
 * Where each budget stands on a date other than today (§10.1): counting then
 * (its settings in effect), not started yet (its first version is later), else
 * ended. Undefined while today shows: the page is then as it always was. The Calendar
 * counts a budget with a period in the month as running, so it gets a lane (GAUGE-14.15).
 */
const onDate = computed<((b: Budget) => DateState) | undefined>(() => {
  if (showingToday.value) return undefined
  const date = store.shownDate
  return (b) => {
    if (store.settingsAt(b.id, date) !== null) return 'running'
    // The calendar draws a lane for a budget with a period in the month shown, counting that day or not.
    if (calendar.value && b.archived_at_utc === null && hasPeriodInMonth(b.id, date))
      return 'running'
    const start = store.versionsOf(b.id)[0]?.from
    return start !== undefined && start > date ? 'upcoming' : 'ended'
  }
})

/** The page's sections: from the reorder draft while reordering. */
const sections = computed<PageSection[]>(() =>
  pageSections(
    reordering.value ? draft.value : store.arrangement,
    store.budgets,
    reordering.value ? [...store.groups, ...pendingGroups.value] : store.groups,
    store.view,
    totals.value,
    onDate.value,
  ),
)
const rows = computed(() => sections.value.flatMap((s) => s.rows))
/** The sections drawn: the budgets in no group only when there are some, or while reordering. */
const drawn = computed(() =>
  sections.value.filter((s) => s.group !== null || s.rows.length > 0 || reordering.value),
)
const sectionKey = (s: PageSection) => s.group?.id ?? 'ungrouped'

// --- The view: the List, the Calendar or Dials (kept on this device) ---

const VIEWS: { value: BudgetsPageView; label: string; icon: string }[] = [
  { value: 'list', label: 'List', icon: 'pi pi-list' },
  { value: 'calendar', label: 'Calendar', icon: 'pi pi-calendar' },
  { value: 'dials', label: 'Dials', icon: 'pi pi-gauge' },
]
const viewError = ref<string | null>(null)
/** The Calendar or Dials stand in for the List's lists; reordering (a List tool) always shows the List. */
const dials = computed(() => layout.budgetsPageView === 'dials' && !reordering.value)
const calendar = computed(() => layout.budgetsPageView === 'calendar' && !reordering.value)
// The engine works out the month's periods only while the calendar shows: a budget's
// page, List and Dials compute as they did without it.
watch(
  () => layout.budgetsPageView === 'calendar',
  (on) => (store.showsMonth = on),
  { immediate: true },
)
onBeforeUnmount(() => (store.showsMonth = false))
async function setView(choice: BudgetsPageView | null) {
  if (choice === null) return // one is always chosen
  viewError.value = null
  try {
    await layout.setBudgetsPageView(choice)
  } catch (e) {
    viewError.value = `Could not keep the view on this device. ${(e as Error).message}`
  }
}

// "Sort by fullness": every budget fullest first, groups set aside. A look for
// the moment, kept nowhere: leaving the page ends it. Reorder mode and it
// exclude each other.
const sortByFullness = ref(false)
const sorted = computed(() => byFullness(rows.value, store.today, layout.budgetThresholds))

/**
 * The shown periods a group's total (§5) adds up: its budgets' that count something. An
 * envelope holds money but counts nothing, so it takes no part.
 */
function counting(s: PageSection) {
  return s.rows.flatMap((r) =>
    r.view?.shown && r.view.shown.settings.flow !== 'nothing' ? [r.view.shown] : [],
  )
}
/** A group's total is in its budgets' currency; a group counting once sets it against what they have available. */
function totalCurrency(s: PageSection): string {
  return counting(s)[0]?.settings.currency ?? ''
}
/** Their available amounts added up, approximate when any of them lacks a rate. */
function availableTogether(
  s: PageSection,
): { value: number; currency: string; missing: string[] } | null {
  if (s.arranged?.inside !== 'once') return null
  const shown = counting(s)
  const first = shown[0]
  if (first === undefined) return null
  return {
    value: shown.reduce((sum, v) => sum + v.ledger.available, 0),
    currency: first.settings.currency,
    missing: [...new Set(shown.flatMap((v) => v.available_missing_rates))].sort(),
  }
}

// A group block is tinted with the group's hue; the theme picks the shade.
function tintStyle(group: BudgetGroup) {
  const { light, dark } = groupTints(group.colour)
  return { '--tint-light': light, '--tint-dark': dark }
}

// A failed save puts the old state back (the store reverts), so there is nothing more to show.
const foldGroup = (id: ShortId) => void layout.toggleBudgetGroup(id).catch(() => {})

/** A group folded by the user; reorder mode shows every group open, whatever was folded. */
const isCollapsed = (section: PageSection) =>
  !reordering.value && section.group !== null && layout.collapsedBudgetGroups.includes(section.group.id)

// --- Archived and hidden budgets: apart, collapsed, faint ---

const archived = computed(() =>
  store.budgets.filter((b) => b.archived_at_utc !== null && b.hidden_at_utc === null),
)
const hidden = computed(() =>
  store.budgets.filter((b) => b.archived_at_utc !== null && b.hidden_at_utc !== null),
)
// Hidden budgets are counted too, so the label never reads 0 while one waits behind
// "Show hidden".
const archivedLabel = computed(() =>
  hidden.value.length > 0
    ? `Archived budgets (${archived.value.length} · ${hidden.value.length} hidden)`
    : `Archived budgets (${archived.value.length})`,
)
const showArchived = ref(false)
/** Open on request, or forced open while no archived budget is in view (only hidden ones wait below). */
const archivedOpen = computed(() => showArchived.value || archived.value.length === 0)
const showHidden = ref(false)

// On another date the budgets not counting then are listed apart, in two collapsed lines.
const outside = computed(() =>
  onDate.value === undefined
    ? { ended: [], upcoming: [] }
    : outsideOnDate(store.budgets, onDate.value),
)
const endedLabel = computed(() => {
  const n = outside.value.ended.length
  return `${n} ${n === 1 ? 'budget' : 'budgets'} ended before ${day(store.shownDate)}`
})
const upcomingLabel = computed(() => {
  const n = outside.value.upcoming.length
  return `${n} ${n === 1 ? 'budget starts' : 'budgets start'} after ${day(store.shownDate)}`
})
const showEnded = ref(false)
const showUpcoming = ref(false)
/** The lines drawn, only those with a budget in them. */
const outsideLines = computed(() =>
  [
    {
      id: 'ended-budgets',
      label: endedLabel.value,
      budgets: outside.value.ended,
      open: showEnded.value,
      toggle: () => (showEnded.value = !showEnded.value),
    },
    {
      id: 'upcoming-budgets',
      label: upcomingLabel.value,
      budgets: outside.value.upcoming,
      open: showUpcoming.value,
      toggle: () => (showUpcoming.value = !showUpcoming.value),
    },
  ].filter((line) => line.budgets.length > 0),
)
const archivedError = ref<string | null>(null)
const rowOf = (budget: Budget): PageRow => ({ budget, view: store.view(budget.id) })

async function unhide(budget: Budget) {
  archivedError.value = null
  try {
    await store.unhide(budget.id)
  } catch (e) {
    archivedError.value = (e as Error).message
  }
}

// --- Adding a budget ---

const budgetDialogVisible = ref(false)

/** The budget just added: its row has a ring for a moment (`data-just-added`). */
const justAdded = ref<ShortId | null>(null)
let justAddedTimer: ReturnType<typeof setTimeout> | undefined
const JUST_ADDED_MS = 2000
onBeforeUnmount(() => clearTimeout(justAddedTimer))

/** What a row of `id` gets while it is the one just added. */
const addedMark = (id: ShortId) =>
  id === justAdded.value
    ? { 'data-just-added': '', class: 'ring-2 ring-(--p-primary-color)' }
    : undefined

/** The budget just added, whose row is scrolled to once the dialog is gone (`onDialogHidden`). */
let pendingScrollId: ShortId | null = null

/**
 * The new row is ringed at once; it comes into view (instantly, not smoothly)
 * once the dialog is gone, from `onDialogHidden`. Not before: PrimeVue's Dialog
 * focuses the button that opened it as it leaves, and focusing scrolls that
 * button into view, which would undo this scroll. Focus stays put.
 */
function onBudgetAdded(id: ShortId) {
  justAdded.value = id
  clearTimeout(justAddedTimer)
  justAddedTimer = setTimeout(() => (justAdded.value = null), JUST_ADDED_MS)
  pendingScrollId = id
}

/** The dialog's leave transition and focus restore are over (it also fires on Cancel: nothing pending then). */
async function onDialogHidden() {
  const id = pendingScrollId
  if (id === null) return
  pendingScrollId = null
  await nextTick()
  document
    .querySelector(
      `[data-budget-list] [data-budget-id="${id}"], [data-dials] [data-budget-id="${id}"]`,
    )
    ?.scrollIntoView({ behavior: 'instant', block: 'center' })
}

// --- Reorder mode: a draft of the page order and the groups' switches, kept
// as edits on the arrangement shown, and saved on Done from the period the
// scope pop-up names (§7). A group's name, icon and colour save at once, as
// on Accounts; a new group is created only on Done, so Cancel leaves nothing. ---

const reordering = ref(false)
/** The arrangement the draft started from, listing every row shown (`withUnlisted`), so indexes count in it. */
const base = shallowRef<Arrangement>({ groups: [], ungrouped: [] })
const edits = shallowRef<ArrangementEdit[]>([])
/** Groups added in the draft, under a stand-in id until Done creates them. */
const newGroups = shallowRef<{ id: ShortId; look: BudgetGroupInput }[]>([])
const draft = computed(() => applyArrangementEdits(base.value, edits.value))
const pendingGroups = computed<BudgetGroup[]>(() =>
  newGroups.value.map(({ id, look }) => ({
    id,
    ...look,
    created_at_utc: new Date(0),
    updated_at_utc: new Date(0),
    deleted_at_utc: null,
  })),
)
const reorderError = ref<string | null>(null)
const saving = ref(false)
// Read out by screen readers after each move (the list itself changes silently).
const announcement = ref('')
const page = useTemplateRef<HTMLElement>('page')

function startReordering() {
  base.value = withUnlisted(store.arrangement, store.budgets)
  edits.value = []
  newGroups.value = []
  reorderError.value = null
  announcement.value = ''
  reordering.value = true
}

function stopReordering() {
  reordering.value = false
  edits.value = []
  newGroups.value = []
  reorderError.value = null
}

function addEdit(edit: ArrangementEdit, announce: () => string) {
  edits.value = [...edits.value, edit]
  announcement.value = announce()
}

const groupName = (id: ShortId) =>
  [...store.groups, ...pendingGroups.value].find((g) => g.id === id)?.name ?? ''

function describeBudgetPlace(id: ShortId): string {
  const section = sections.value.find((s) => s.rows.some((r) => r.budget.id === id))
  if (!section) return ''
  const position = section.rows.findIndex((r) => r.budget.id === id) + 1
  const where = section.group ? ` in ${section.group.name}` : ' below the groups'
  return `${where}, position ${position} of ${section.rows.length}`
}

function describeGroupPlace(id: ShortId): string {
  const groups = draft.value.groups
  return `position ${groups.findIndex((g) => g.group_id === id) + 1} of ${groups.length}`
}

function canStep(id: ShortId, by: 1 | -1): boolean {
  return stepEdit(draft.value, sections.value, id, by) !== null
}

async function stepBudget(budget: Budget, by: 1 | -1) {
  const edit = stepEdit(draft.value, sections.value, budget.id, by)
  if (edit === null) return
  addEdit(edit, () => `${budget.name} moved${describeBudgetPlace(budget.id)}.`)
  await refocus('data-move', budget.id, by)
}

const groupIndex = (id: ShortId) => draft.value.groups.findIndex((g) => g.group_id === id)

async function stepGroup(group: BudgetGroup, by: 1 | -1) {
  addEdit(
    { kind: 'move_group', group_id: group.id, index: groupIndex(group.id) + by },
    () => `${group.name} moved to ${describeGroupPlace(group.id)}.`,
  )
  await refocus('data-move-group', group.id, by)
}

// The moved row is drawn again, which drops keyboard focus. Put it back on the
// same arrow, or on the other one once the row reaches an end.
async function refocus(attribute: string, id: ShortId, by: 1 | -1) {
  await nextTick()
  const first = by === -1 ? 'up' : 'down'
  for (const dir of [first, first === 'up' ? 'down' : 'up']) {
    const button = page.value?.querySelector<HTMLButtonElement>(`[${attribute}="${id}:${dir}"]`)
    if (button && !button.disabled) {
      button.focus()
      return
    }
  }
}

// Drag and drop, as on Accounts. Drop targets carry a `data-drop-key`:
//   budget:<id>   a budget takes that budget's place
//   header:<id>   a budget goes to the top of the group; a group takes its place
//   block:<id>    anywhere on a group's block: a group takes its place
//   empty:<id>    an empty group, or `empty:ungrouped`: the budget becomes its first
type Dragged = { kind: 'budget'; budget: Budget } | { kind: 'group'; group: BudgetGroup }
const dragged = ref<Dragged | null>(null)
const dropKey = ref<string | null>(null)

function accepts(key: string): boolean {
  const kind = dragged.value?.kind
  if (!kind) return false
  const type = key.split(':')[0]
  if (type === 'header') return true
  if (type === 'block') return kind === 'group'
  return kind === 'budget'
}

/** The list `section` shows from the draft. */
function draftListOf(section: PageSection): readonly ShortId[] {
  return section.arranged === null
    ? draft.value.ungrouped
    : (draft.value.groups.find((g) => g.group_id === section.arranged!.group_id)?.budget_ids ?? [])
}

function moveBudgetTo(budget: Budget, groupId: ShortId | null, index: number) {
  addEdit(
    { kind: 'move_budget', budget_id: budget.id, group_id: groupId, index },
    () => `${budget.name} moved${describeBudgetPlace(budget.id)}.`,
  )
}

function dropOn(key: string) {
  const item = dragged.value
  endDrag()
  if (!item) return
  const [type, id] = key.split(':') as [string, ShortId]
  if (item.kind === 'group') {
    const index = groupIndex(id)
    if (index === -1 || id === item.group.id) return
    addEdit(
      { kind: 'move_group', group_id: item.group.id, index },
      () => `${item.group.name} moved to ${describeGroupPlace(item.group.id)}.`,
    )
  } else if (type === 'budget') {
    if (id === item.budget.id) return
    const section = sections.value.find((s) => s.rows.some((r) => r.budget.id === id))
    if (!section) return
    // Its place counted with the dragged budget still in the list: before it
    // from below, after it from above.
    moveBudgetTo(item.budget, section.arranged?.group_id ?? null, draftListOf(section).indexOf(id))
  } else if (type === 'header') {
    moveBudgetTo(item.budget, id, 0)
  } else if (type === 'empty') {
    moveBudgetTo(item.budget, id === 'ungrouped' ? null : id, 0)
  }
}

function endDrag() {
  dragged.value = null
  dropKey.value = null
}

// Mouse: native drag and drop of the whole row, only where a mouse-like
// pointer exists; on a phone it would fight the finger drag.
const nativeDrag = window.matchMedia?.('(any-pointer: fine)').matches ?? true

function onDragStart(event: DragEvent, item: Dragged) {
  // Outside reorder mode a row is a link, which a browser drags too: it moves nothing here.
  if (!reordering.value) return
  dragged.value = item
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    // Firefox starts a drag only when some data is set.
    event.dataTransfer.setData(
      'text/plain',
      item.kind === 'budget' ? item.budget.name : item.group.name,
    )
  }
}

// Drag events bubble from a row to its group block: the innermost target that
// accepts the drag handles it, outer ones see that and skip.
function onDragOver(event: DragEvent, key: string) {
  if (event.defaultPrevented || !accepts(key)) return
  event.preventDefault()
  dropKey.value = key
}

function onDrop(event: DragEvent, key: string) {
  if (event.defaultPrevented || !accepts(key)) return
  event.preventDefault()
  dropOn(key)
}

// Touch and pen: dragged by the grip, which does not scroll the page.
const pointerDrag = usePointerDrag({
  accepts,
  onOver: (key) => {
    dropKey.value = key
  },
  onEnd: (key) => {
    if (key) dropOn(key)
    else endDrag()
  },
})

function onGripDown(event: PointerEvent, item: Dragged) {
  const element = (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-drag-item]')
  if (element) pointerDrag.start(event, element, () => (dragged.value = item))
}

const dropHighlight = (key: string) =>
  dropKey.value === key ? 'border-(--p-primary-color)' : 'border-gray-200 dark:border-gray-700'

/** Each reorder row's icon and colour. */
const badges = computed(
  () =>
    new Map(
      rows.value.map((row) => [
        row.budget.id,
        budgetLook(row.budget, lookRule(row, store.versionsOf(row.budget.id)), tags.byId),
      ]),
    ),
)

// --- Groups in the reorder mode ---

const groupDialogVisible = ref(false)
const editingGroup = ref<BudgetGroup | null>(null)
const editingArranged = computed(() =>
  editingGroup.value === null
    ? null
    : (draft.value.groups.find((g) => g.group_id === editingGroup.value!.id) ?? null),
)
/** The groups below the one edited (none below a new one, which goes last). */
const groupsBelow = computed(() => {
  const at = editingGroup.value === null ? -1 : groupIndex(editingGroup.value.id)
  if (at === -1) return []
  return draft.value.groups
    .slice(at + 1)
    .map((g) => ({ id: g.group_id, name: groupName(g.group_id) }))
})

function openGroup(group: BudgetGroup | null) {
  editingGroup.value = group
  groupDialogVisible.value = true
}

async function saveGroup(look: BudgetGroupInput, inside: GroupInside, below: GroupBelow) {
  const group = editingGroup.value
  reorderError.value = null
  if (group === null) {
    const id = newShortId()
    newGroups.value = [...newGroups.value, { id, look }]
    addEdit(
      { kind: 'add_group', group_id: id, index: draft.value.groups.length, inside, below },
      () => `${look.name} added, ${describeGroupPlace(id)}.`,
    )
    return
  }
  const arranged = editingArranged.value
  if (arranged && (arranged.inside !== inside || !sameValue(arranged.below, below))) {
    addEdit(
      { kind: 'set_switches', group_id: group.id, inside, below },
      () => `${look.name}: its switches change on Done.`,
    )
  }
  if (newGroups.value.some((n) => n.id === group.id)) {
    newGroups.value = newGroups.value.map((n) => (n.id === group.id ? { id: n.id, look } : n))
    return
  }
  const patch: Partial<BudgetGroupInput> = {}
  if (look.name !== group.name) patch.name = look.name
  if (!sameIcon(look.icon, group.icon)) patch.icon = look.icon
  if (look.colour !== group.colour) patch.colour = look.colour
  if (Object.keys(patch).length === 0) return
  try {
    await store.updateGroup(group.id, patch)
  } catch (e) {
    reorderError.value = `Could not save the group. ${(e as Error).message}`
  }
}

function endGroup() {
  const group = editingGroup.value
  if (group === null) return
  addEdit(
    { kind: 'end_group', group_id: group.id },
    () => `${group.name} ended; its budgets moved below the groups.`,
  )
}

// --- Done: asks from which period, creates the new groups, arranges ---

const scopeVisible = ref(false)
const scopeRange = shallowRef<PeriodRange | null>(null)
/** The named period `scopeRange` is a range of: the reorder's versions follow its starts. */
const scopePeriodId = ref<ShortId | null>(null)

function done() {
  // Edits that undo each other change nothing: no version to write.
  if (sameValue(draft.value, base.value)) {
    stopReordering()
    return
  }
  const reference = scopeReference(rows.value, store.shownDate, store.namedPeriodAt)
  scopeRange.value = reference.period
  scopePeriodId.value = reference.period_id
  scopeVisible.value = true
}

/** The page order as the draft changes it, from `a` (`arrange` saves it). */
function arrangedDraft(a: Arrangement): Arrangement {
  const all = edits.value
  // A move into the budgets in no group counts its place among the ones listed nowhere too.
  const listing = all.some((e) => e.kind === 'move_budget' && e.group_id === null)
  return applyArrangementEdits(listing ? withUnlisted(a, store.budgets) : a, all)
}

/**
 * What saving the draft by `scope` would change in closed periods (BUDGET-05.9): the scope
 * pop-up lists them and asks for "rewrite history". New groups keep their draft ids here.
 */
function arrangeImpact(scope: ChangeScope): BudgetImpact[] {
  const period = scopeRange.value
  if (period === null) return []
  return store.pastChangeOf({
    kind: 'arrange',
    change: arrangedDraft,
    scope,
    period,
    period_id: scopePeriodId.value,
  })
}

async function arrange(scope: ChangeScope) {
  const period = scopeRange.value
  if (period === null) return
  saving.value = true
  reorderError.value = null
  try {
    // A group added and ended again in the draft is never created: its edits
    // add and end it in each version alike.
    for (const added of newGroups.value) {
      if (!draft.value.groups.some((g) => g.group_id === added.id)) continue
      const created = await store.createGroup(added.look)
      // On the draft from now on, so a retry after a refusal does not create it again.
      edits.value = renameGroup(edits.value, added.id, created.id)
      newGroups.value = newGroups.value.filter((n) => n.id !== added.id)
    }
    await store.arrange(arrangedDraft, scope, period, scopePeriodId.value)
    stopReordering()
  } catch (e) {
    reorderError.value = (e as Error).message
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Card>
    <template #title>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <PageTitle>Budgets</PageTitle>
        <div v-if="offering" class="ml-auto flex flex-wrap gap-2">
          <SelectButton
            v-if="!reordering"
            :model-value="layout.budgetsPageView"
            :options="VIEWS"
            option-value="value"
            option-label="label"
            :allow-empty="false"
            aria-label="Show budgets as a list, a calendar or dials (kept on this device)"
            @update:model-value="setView"
          >
            <template #option="{ option }">
              <span :class="option.icon" aria-hidden="true" />
              <span class="sr-only md:not-sr-only">{{ option.label }}</span>
            </template>
          </SelectButton>
          <Button
            v-if="!reordering && !dials && !calendar"
            label="Sort by fullness"
            :icon="sortByFullness ? 'pi pi-check' : 'pi pi-sort-amount-down'"
            :severity="sortByFullness ? undefined : 'secondary'"
            :outlined="!sortByFullness"
            size="small"
            aria-label="Sort budgets by fullness"
            :aria-pressed="sortByFullness"
            :pt="{ label: { class: 'hidden md:inline' } }"
            @click="sortByFullness = !sortByFullness"
          />
          <Button
            v-if="!sortByFullness && !reordering && !dials && !calendar"
            label="Reorder"
            icon="pi pi-sort-alt"
            severity="secondary"
            outlined
            size="small"
            aria-label="Reorder budgets"
            :pt="{ label: { class: 'hidden md:inline' } }"
            @click="startReordering"
          />
          <template v-if="reordering">
            <Button
              label="Cancel"
              severity="secondary"
              text
              size="small"
              :disabled="saving"
              @click="stopReordering"
            />
            <Button label="Done" icon="pi pi-check" size="small" :loading="saving" @click="done" />
            <Button
              label="Add group"
              icon="pi pi-folder-plus"
              severity="secondary"
              outlined
              size="small"
              @click="openGroup(null)"
            />
          </template>
          <Button
            v-else
            label="Add budget"
            icon="pi pi-plus"
            size="small"
            @click="budgetDialogVisible = true"
          />
        </div>
      </div>
      <!-- In the Calendar the month bar stands in for the date row: a month back or on, Today. -->
      <div
        v-if="offering && calendar"
        class="mt-2 flex flex-wrap items-center gap-1"
        role="group"
        aria-label="Month shown"
      >
        <Button
          :label="monthName(monthBefore)"
          icon="pi pi-angle-left"
          severity="secondary"
          text
          size="small"
          :aria-label="`Show ${monthTitle(monthBefore)}`"
          :pt="{ label: { class: 'hidden md:inline' } }"
          @click="show(monthBefore)"
        />
        <h2
          data-month
          class="min-w-0 px-1 text-center text-base font-semibold md:min-w-40 md:text-lg"
        >
          {{ monthTitle(store.shownDate) }}
        </h2>
        <Button
          :label="monthName(monthAfter)"
          icon="pi pi-angle-right"
          icon-pos="right"
          severity="secondary"
          text
          size="small"
          :aria-label="`Show ${monthTitle(monthAfter)}`"
          :pt="{ label: { class: 'hidden md:inline' } }"
          @click="show(monthAfter)"
        />
        <Button
          label="Today"
          severity="secondary"
          outlined
          size="small"
          class="ml-1"
          :disabled="showingToday"
          @click="show(store.today)"
        />
      </div>
      <div
        v-else-if="offering && !reordering"
        class="mt-2 flex flex-wrap items-center gap-1"
        role="group"
        aria-label="Date shown"
      >
        <Button
          label="−1 month"
          icon="pi pi-angle-double-left"
          severity="secondary"
          text
          size="small"
          aria-label="One month earlier"
          :pt="{ label: { class: 'hidden md:inline' } }"
          @click="step('month', -1)"
        />
        <Button
          label="−1 week"
          icon="pi pi-angle-left"
          severity="secondary"
          text
          size="small"
          aria-label="One week earlier"
          :pt="{ label: { class: 'hidden md:inline' } }"
          @click="step('week', -1)"
        />
        <DateInput
          input-id="budgets-date"
          required
          short-label
          aria-label="Date shown"
          pick-label="Pick the date to show"
          :model-value="store.shownDate"
          @update:model-value="typed"
        />
        <Button
          label="+1 week"
          icon="pi pi-angle-right"
          icon-pos="right"
          severity="secondary"
          text
          size="small"
          aria-label="One week later"
          :pt="{ label: { class: 'hidden md:inline' } }"
          @click="step('week', 1)"
        />
        <Button
          label="+1 month"
          icon="pi pi-angle-double-right"
          icon-pos="right"
          severity="secondary"
          text
          size="small"
          aria-label="One month later"
          :pt="{ label: { class: 'hidden md:inline' } }"
          @click="step('month', 1)"
        />
      </div>
    </template>

    <template #content>
      <PageErrorMessage v-if="store.error" class="mb-3" :text="store.error" />
      <Message v-if="viewError" severity="error" :closable="false" class="mb-3">
        {{ viewError }}
      </Message>

      <template v-if="!store.loaded">
        <p v-if="!store.error" class="text-gray-500 dark:text-gray-400">Loading budgets…</p>
      </template>

      <div v-else-if="isEmpty" class="flex flex-col items-center gap-3 py-10 text-center">
        <span class="pi pi-chart-pie text-4xl text-gray-400" aria-hidden="true" />
        <p class="max-w-sm text-gray-600 dark:text-gray-300">
          A budget sets a limit for what a category, a tag or an account spends in a period.
        </p>
        <Button
          v-if="!readFailed"
          label="Add your first budget"
          icon="pi pi-plus"
          @click="budgetDialogVisible = true"
        />
      </div>

      <div v-else ref="page">
        <Message
          v-if="!showingToday"
          severity="info"
          :closable="false"
          class="mb-3"
          data-date-banner
        >
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Showing {{ day(store.shownDate) }}</span>
            <span>Order, groups and amounts as on {{ day(store.shownDate) }}.</span>
            <!-- The reorder draft is the order on this date: it stays while reordering. -->
            <Button
              v-if="!reordering"
              label="Back to today"
              icon="pi pi-replay"
              severity="secondary"
              text
              size="small"
              @click="show(store.today)"
            />
          </div>
        </Message>

        <p v-if="reordering" class="mb-3 text-sm text-gray-600 dark:text-gray-300">
          Drag groups and budgets, or use their arrows. A budget's arrows also move it into the next
          group. Done asks from which period the new order applies.
        </p>
        <Message v-if="reorderError" severity="error" :closable="false" class="mb-3">
          {{ reorderError }}
        </Message>

        <BudgetsDials
          v-if="dials"
          :sections="drawn"
          :today="store.today"
          :date-query="dateQuery"
          :just-added="justAdded"
        />

        <BudgetsCalendar
          v-else-if="calendar"
          :sections="drawn"
          :today="store.today"
          :shown-date="store.shownDate"
        />

        <ul
          v-else-if="sortByFullness && !reordering"
          data-budget-list
          class="flex flex-col gap-2"
          aria-label="Budgets, fullest first"
        >
          <li v-for="row in sorted" :key="row.budget.id">
            <BudgetRow
              :row="row"
              :look="gaugeLook"
              :today="store.today"
              :date-query="dateQuery"
              v-bind="addedMark(row.budget.id)"
            />
          </li>
        </ul>

        <TransitionGroup
          v-else
          tag="div"
          move-class="transition-transform duration-200"
          class="flex flex-col gap-3"
          data-budget-list
        >
          <section
            v-for="section in drawn"
            :key="sectionKey(section)"
            :aria-label="section.group ? section.group.name : 'Budgets in no group'"
            :class="[
              section.group
                ? 'flex flex-col gap-2 rounded-xl bg-(--tint-light) p-2 dark:bg-(--tint-dark)'
                : 'flex flex-col gap-2',
              section.group && dropKey === `block:${section.group.id}`
                ? 'ring-2 ring-(--p-primary-color)'
                : '',
            ]"
            :style="section.group ? tintStyle(section.group) : undefined"
            :data-drop-key="section.group ? `block:${section.group.id}` : undefined"
            :data-drag-item="section.group ? '' : undefined"
            @dragover="section.group && onDragOver($event, `block:${section.group.id}`)"
            @drop="section.group && onDrop($event, `block:${section.group.id}`)"
          >
            <div v-if="section.group" class="flex flex-col gap-1">
              <div
                class="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border-2 px-1"
                :class="[
                  reordering
                    ? ['border-dashed', dropHighlight(`header:${section.group.id}`)]
                    : 'border-transparent',
                  dragged?.kind === 'group' && dragged.group.id === section.group.id
                    ? 'opacity-50'
                    : '',
                ]"
                :data-drop-key="`header:${section.group.id}`"
                :draggable="reordering && nativeDrag"
                @dragstart="onDragStart($event, { kind: 'group', group: section.group })"
                @dragover="onDragOver($event, `header:${section.group.id}`)"
                @drop="onDrop($event, `header:${section.group.id}`)"
                @dragend="endDrag"
              >
                <!-- The grip drags with a finger too; touching it never scrolls. -->
                <span
                  v-if="reordering"
                  class="-my-1 inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center text-gray-400 select-none"
                  aria-hidden="true"
                  @pointerdown="onGripDown($event, { kind: 'group', group: section.group })"
                  @contextmenu.prevent
                >
                  <span class="pi pi-bars" />
                </span>
                <Button
                  v-if="!reordering"
                  type="button"
                  :icon="isCollapsed(section) ? 'pi pi-chevron-right' : 'pi pi-chevron-down'"
                  severity="secondary"
                  text
                  rounded
                  :aria-label="`${isCollapsed(section) ? 'Expand' : 'Collapse'} ${section.group.name}`"
                  :aria-expanded="!isCollapsed(section)"
                  :aria-controls="`group-budgets-${section.group.id}`"
                  :data-collapse-group="section.group.id"
                  @click="foldGroup(section.group.id)"
                />
                <IconBadge
                  :icon="section.group.icon"
                  :colour="section.group.colour"
                  :fallback="GROUPING_ICON"
                  small
                />
                <!-- Below md the name takes the row with the buttons and the chips wrap onto
                     their own line under it (never beside or under the buttons); from md the
                     chips sit after the name. -->
                <h2
                  class="min-w-0 flex-1 truncate font-semibold"
                  :class="{ 'md:flex-initial': section.arranged }"
                >
                  {{ section.group.name }}
                </h2>
                <span
                  v-if="section.arranged"
                  data-group-rules
                  class="order-last flex min-w-0 basis-full flex-wrap gap-1 md:order-none md:basis-auto md:flex-1"
                >
                  <span
                    v-for="chip in groupRuleChips(section.arranged, groupName)"
                    :key="chip.text"
                    data-group-rule
                    class="inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-full border border-gray-300 bg-white/60 py-0.5 pr-1 pl-2 text-xs text-gray-600 dark:border-gray-600 dark:bg-black/20 dark:text-gray-300"
                  >
                    <span class="min-w-0 break-words">{{ chip.text }}</span>
                    <InfoHint :text="chip.title" :label="`About ${chip.text}`" />
                  </span>
                </span>
                <template v-if="reordering">
                  <Button
                    label="Edit"
                    icon="pi pi-pencil"
                    severity="secondary"
                    text
                    :aria-label="`Edit group ${section.group.name}`"
                    :pt="{ label: { class: 'hidden md:inline' } }"
                    @click="openGroup(section.group)"
                  />
                  <Button
                    icon="pi pi-arrow-up"
                    severity="secondary"
                    text
                    rounded
                    :aria-label="`Move group ${section.group.name} up`"
                    :disabled="groupIndex(section.group.id) <= 0"
                    :data-move-group="`${section.group.id}:up`"
                    @click="stepGroup(section.group, -1)"
                  />
                  <Button
                    icon="pi pi-arrow-down"
                    severity="secondary"
                    text
                    rounded
                    :aria-label="`Move group ${section.group.name} down`"
                    :disabled="groupIndex(section.group.id) >= draft.groups.length - 1"
                    :data-move-group="`${section.group.id}:down`"
                    @click="stepGroup(section.group, 1)"
                  />
                </template>
              </div>
              <p
                v-if="!reordering && section.total"
                data-group-total
                class="px-2 text-sm text-gray-600 dark:text-gray-300"
              >
                Together
                <InfoHint text="Each transaction counted once." label="About Together" />
                <TotalText :total="section.total" :currency="totalCurrency(section)" />
                <template v-if="availableTogether(section)">
                  of
                  <AvailableText
                    :value="availableTogether(section)!.value"
                    :currency="availableTogether(section)!.currency"
                    :missing="availableTogether(section)!.missing"
                  />
                </template>
              </p>
            </div>

            <TransitionGroup
              v-if="!isCollapsed(section)"
              :id="section.group ? `group-budgets-${section.group.id}` : undefined"
              tag="ul"
              move-class="transition-transform duration-200"
              class="flex flex-col gap-2"
              :aria-label="section.group ? `Budgets in ${section.group.name}` : 'Budgets'"
            >
              <li
                v-for="row in section.rows"
                :key="row.budget.id"
                :data-drop-key="`budget:${row.budget.id}`"
                :draggable="reordering && nativeDrag"
                @dragstart="onDragStart($event, { kind: 'budget', budget: row.budget })"
                @dragover="onDragOver($event, `budget:${row.budget.id}`)"
                @drop="onDrop($event, `budget:${row.budget.id}`)"
                @dragend="endDrag"
              >
                <div
                  v-if="reordering"
                  data-drag-item
                  data-budget-row
                  class="flex items-center gap-3 rounded-lg border bg-(--p-card-background) p-2 pl-3"
                  :class="[
                    dropHighlight(`budget:${row.budget.id}`),
                    dragged?.kind === 'budget' && dragged.budget.id === row.budget.id
                      ? 'opacity-50'
                      : '',
                  ]"
                >
                  <span
                    class="-my-1 -ml-1 inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center text-gray-400 select-none"
                    aria-hidden="true"
                    @pointerdown="onGripDown($event, { kind: 'budget', budget: row.budget })"
                    @contextmenu.prevent
                  >
                    <span class="pi pi-bars" />
                  </span>
                  <IconBadge
                    :icon="badges.get(row.budget.id)!.icon"
                    :colour="badges.get(row.budget.id)!.colour"
                    :fallback="badges.get(row.budget.id)!.fallback"
                  />
                  <span data-budget-name class="min-w-0 flex-1 truncate font-medium">
                    {{ row.budget.name }}
                  </span>
                  <Button
                    icon="pi pi-arrow-up"
                    severity="secondary"
                    text
                    rounded
                    :aria-label="`Move ${row.budget.name} up`"
                    :disabled="!canStep(row.budget.id, -1)"
                    :data-move="`${row.budget.id}:up`"
                    @click="stepBudget(row.budget, -1)"
                  />
                  <Button
                    icon="pi pi-arrow-down"
                    severity="secondary"
                    text
                    rounded
                    :aria-label="`Move ${row.budget.name} down`"
                    :disabled="!canStep(row.budget.id, 1)"
                    :data-move="`${row.budget.id}:down`"
                    @click="stepBudget(row.budget, 1)"
                  />
                </div>
                <BudgetRow
                  v-else
                  :row="row"
                  :look="gaugeLook"
                  :today="store.today"
                  :date-query="dateQuery"
                  v-bind="addedMark(row.budget.id)"
                />
              </li>
            </TransitionGroup>

            <!-- An empty group (or, while reordering, the empty no-group area): a drop target. -->
            <p
              v-if="section.rows.length === 0 && !isCollapsed(section)"
              class="rounded-lg border-2 border-dashed px-3 py-3 text-center text-sm text-gray-500 dark:text-gray-400"
              :class="dropHighlight(`empty:${sectionKey(section)}`)"
              :data-drop-key="`empty:${sectionKey(section)}`"
              @dragover="onDragOver($event, `empty:${sectionKey(section)}`)"
              @drop="onDrop($event, `empty:${sectionKey(section)}`)"
            >
              {{
                section.group
                  ? 'No budgets in this group.'
                  : 'Budgets in no group show here, below the groups.'
              }}
            </p>
          </section>
        </TransitionGroup>
        <p class="sr-only" aria-live="polite">{{ announcement }}</p>

        <!-- Archived budgets: apart, collapsed, faint; each opens its page. Hidden
             ones only behind "Show hidden". Reorder mode leaves them out (they
             keep their group and place). -->
        <section
          v-if="!reordering && showingToday && (archived.length > 0 || hidden.length > 0)"
          class="mt-3 flex flex-col gap-2"
          aria-label="Archived budgets"
        >
          <div>
            <!-- With no archived budget in view there is nothing to open: plain text, and
                 "Show hidden" below does the work. -->
            <Button
              v-if="archived.length > 0"
              :label="archivedLabel"
              :icon="archivedOpen ? 'pi pi-chevron-down' : 'pi pi-chevron-right'"
              severity="secondary"
              text
              :aria-expanded="archivedOpen"
              aria-controls="archived-budgets"
              @click="showArchived = !showArchived"
            />
            <p v-else class="px-3 py-2 text-sm font-medium text-gray-600 dark:text-gray-300">
              {{ archivedLabel }}
            </p>
          </div>
          <div v-if="archivedOpen" id="archived-budgets" class="flex flex-col gap-2">
            <ul v-if="archived.length > 0" class="flex flex-col gap-2">
              <li v-for="budget in archived" :key="budget.id">
                <BudgetRow
                  :row="rowOf(budget)"
                  :look="gaugeLook"
                  :today="store.today"
                  :date-query="dateQuery"
                  faint
                />
              </li>
            </ul>
            <Message v-if="archivedError" severity="error" :closable="false">
              {{ archivedError }}
            </Message>
            <div v-if="hidden.length > 0">
              <Button
                :label="`Show hidden (${hidden.length})`"
                :icon="showHidden ? 'pi pi-chevron-down' : 'pi pi-chevron-right'"
                severity="secondary"
                text
                size="small"
                :aria-expanded="showHidden"
                aria-controls="hidden-budgets"
                @click="showHidden = !showHidden"
              />
            </div>
            <ul
              v-if="showHidden && hidden.length > 0"
              id="hidden-budgets"
              class="flex flex-col gap-2"
            >
              <li v-for="budget in hidden" :key="budget.id" class="flex items-center gap-2">
                <BudgetRow
                  class="min-w-0 flex-1"
                  :row="rowOf(budget)"
                  :look="gaugeLook"
                  :today="store.today"
                  :date-query="dateQuery"
                  faint
                />
                <Button
                  label="Unhide"
                  icon="pi pi-eye"
                  severity="secondary"
                  text
                  :aria-label="`Unhide ${budget.name}`"
                  :pt="{ label: { class: 'hidden md:inline' } }"
                  @click="unhide(budget)"
                />
              </li>
            </ul>
          </div>
        </section>

        <!-- Another date: the budgets not counting then, in two collapsed lines, faint. -->
        <section
          v-if="!reordering && (outside.ended.length > 0 || outside.upcoming.length > 0)"
          class="mt-3 flex flex-col gap-2"
          aria-label="Budgets not counting on this date"
        >
          <div v-for="line in outsideLines" :key="line.id" class="flex flex-col gap-2">
            <div>
              <Button
                :label="line.label"
                :icon="line.open ? 'pi pi-chevron-down' : 'pi pi-chevron-right'"
                severity="secondary"
                text
                :aria-expanded="line.open"
                :aria-controls="line.id"
                @click="line.toggle()"
              />
            </div>
            <ul v-if="line.open" :id="line.id" class="flex flex-col gap-2">
              <li v-for="budget in line.budgets" :key="budget.id">
                <BudgetRow
                  :row="rowOf(budget)"
                  :look="gaugeLook"
                  :today="store.today"
                  :date-query="dateQuery"
                  faint
                />
              </li>
            </ul>
          </div>
        </section>
      </div>

      <BudgetEditDialog
        v-model:visible="budgetDialogVisible"
        :budget="null"
        @saved="onBudgetAdded"
        @after-hide="onDialogHidden"
      />
      <GroupEditDialog
        v-model:visible="groupDialogVisible"
        :group="editingGroup"
        :inside="editingArranged?.inside ?? 'shared'"
        :below="editingArranged?.below ?? { kind: 'shared' }"
        :groups-below="groupsBelow"
        @save="saveGroup"
        @end="endGroup"
      />
      <ChangeScopeDialog
        v-if="scopeRange"
        v-model:visible="scopeVisible"
        :period="scopeRange"
        what="the page order"
        subject="the old order"
        :impact-of="arrangeImpact"
        @confirm="arrange"
      />
    </template>
  </Card>
</template>
