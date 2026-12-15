<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import InputNumber from 'primevue/inputnumber'
import Textarea from 'primevue/textarea'
import Select from 'primevue/select'
import DatePicker from 'primevue/datepicker'
import Checkbox from 'primevue/checkbox'
import ToggleSwitch from 'primevue/toggleswitch'
import Button from 'primevue/button'
import Message from 'primevue/message'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { STICKY_FOOTER, firstRefused, revealRefusal } from '@/components/refusedSave'
import LookFields from '@/components/LookFields.vue'
import CurrencyInput from '@/components/CurrencyInput.vue'
import ChipsInput from '@/components/ChipsInput.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import type { BudgetImpact, IncomeEdit, TagEdit } from '@/budgets/tagHistory'
import { CategoryInUseError, DuplicateTagNameError, TagLoopError } from '@/db/errors'
import { DEFAULT_LOCATION_RADIUS_METRES, noDetails } from '@/db/repositories/TagDetailsRepository'
import LocationMap from './LocationMap.vue'
import TagHistoryDialog from './TagHistoryDialog.vue'
import TagOptionLabel from './TagOptionLabel.vue'
import type { LatLon } from './mapView'
import { asShortId, type ShortId } from '@/db/shortId'
import type { Tag, TagKind } from '@/db/types'
import { KIND_ICONS, effectiveLook, inheritedLook, type TagLook } from '@/tags/look'
import { effectiveCurrency, inheritedCurrency, newParentName } from '@/tags/journeys'
import { inheritedIncome } from '@/tags/income'
import type { Icon } from '@/icons/types'
import type { TagSaveInput } from '@/db/repositories/TagsRepository'
import {
  applyOtherNames,
  carriedNames,
  foldCase,
  looksLikeTypoFix,
  mergedNames,
  withOtherName,
} from '@/tags/otherNames'
import { heldOption, pathLabel, subtreeIds, tagOptions, tagPath } from '@/tags/tree'
import { formatDay, pickerDateFormat } from '@/format/date'
import { todayLocal } from '@/money/dates'
import {
  KIND_NOUNS,
  KIND_PLURALS,
  createInputFromDraft,
  detailDraft,
  draftFromTag,
  newTagDraft,
  saveInputFromDraft,
  validateDraft,
  type TagDraft,
  type TagDraftErrors,
} from './tagForm'

/**
 * Edits `tag`, or creates a new tag of `kind` under `parentId` when it is
 * null. With `continues` (the journey under way; `tag` null), the new
 * journey continues it ("Continue journey"): it goes next to it, starting
 * today, and saving also ends that one — under a new parent first when it
 * has none (`TagsRepository.continueJourney`) — and turns On a journey on for
 * this device (design §6.8): the device follows the journey it continued.
 * `closeOnEscape` is off while a dialog stacked on top of this one is open:
 * every open dialog hears Escape, and only the top one should close.
 */
const props = withDefaults(
  defineProps<{
    kind: TagKind
    tag: Tag | null
    parentId?: ShortId | null
    continues?: Tag | null
    closeOnEscape?: boolean
  }>(),
  { parentId: null, continues: null, closeOnEscape: true },
)
const visible = defineModel<boolean>('visible', { required: true })
/** Asks for the merge dialog for this tag (the page stacks it over this one). */
const emit = defineEmits<{ merge: [tag: Tag] }>()

const store = useTagsStore()
const layout = useLayoutStore()
/** Stands for the parent "Continue journey" makes, until saving makes it. */
const NEW_PARENT = asShortId('(new parent)')
const noun = computed(() => KIND_NOUNS[props.kind])
const nouns = computed(() => KIND_PLURALS[props.kind])

const draft = ref<TagDraft>(newTagDraft(props.kind, null))
// The names the tags merged into this one carry, as the dialog opened (see otherNames.ts).
const carried = ref<string[]>([])
// The other names as the dialog opened: saving applies only the change from
// them, so names added meanwhile (another tab, a sync) are not lost.
const shownNames = ref<string[]>([])
// A journey's dates as derived from its transactions: what a reset goes back to.
const derivedDates = ref<{ start: string | null; end: string | null }>({ start: null, end: null })
const loading = ref(false)
// The details could not be read: saving the empty draft would wipe them.
const loadFailed = ref(false)
const submitted = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const confirmingDelete = ref(false)
// Whether to keep the old name on a rename, once the user chose; null = the default.
const keepChoice = ref<boolean | null>(null)
// The icon dialog opens on top of this one: Escape then closes only it.
const iconDialogOpen = ref(false)
// Live transactions, accounts and corrections using the tag; read when Delete is pressed.
const uses = ref(0)
// Of a category, the live expenses and incomes using it, which need it (TAGS-07.4); read with `uses`.
const needs = ref(0)
const locating = ref(false)
const positionError = ref<string | null>(null)
// A location's map opens where its nearest placed ancestor is, once that is known.
const mapFallback = ref<LatLon | null>(null)
const mapReady = ref(false)

// Counts openings, so details read for an earlier one are dropped.
let opening = 0

/**
 * What the form opened with (JSON): it has changes when the draft or the keep-the-old-name choice
 * now differs. A stored tag's is taken once its details are in the draft.
 */
let opened: TagDraft = draft.value
let openedKeep: boolean | null = null
const snapshot = () => JSON.stringify([draft.value, keepChoice.value])
const openedSnapshot = () => JSON.stringify([opened, openedKeep])
/** Takes the draft as it is now as what the form opened with (a copy: the draft is edited in place). */
function markOpened() {
  opened = JSON.parse(JSON.stringify(draft.value)) as TagDraft
  openedKeep = keepChoice.value
}
const discardGuard = useDiscardGuard({
  hasChanges: () => snapshot() !== openedSnapshot(),
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

// Start from a fresh draft each time the dialog opens.
watch(
  visible,
  (open) => {
    if (open) void reset()
  },
  { immediate: true },
)

async function reset() {
  const current = ++opening
  submitted.value = false
  error.value = null
  loadFailed.value = false
  loading.value = false
  confirmingDelete.value = false
  keepChoice.value = null
  positionError.value = null
  derivedDates.value = { start: null, end: null }
  mapReady.value = false
  mapFallback.value = null
  discardGuard.keepEditing()
  const tag = props.tag
  if (!tag) {
    draft.value = props.continues
      ? {
          ...newTagDraft(props.kind, props.continues.parent_id ?? NEW_PARENT),
          start_date: todayLocal(),
        }
      : newTagDraft(props.kind, props.parentId)
    carried.value = []
    shownNames.value = []
    markOpened()
    void prepareMap(current, props.parentId)
    return
  }
  carried.value = carriedNames(tag.id, store.tags)
  // The tag's own fields at once; its details follow when read (the user
  // may type meanwhile, so they fill only the detail fields).
  draft.value = draftFromTag(tag, noDetails(), mergedNames(tag, store.tags))
  shownNames.value = [...draft.value.otherNames]
  markOpened()
  loading.value = true
  try {
    const details = await store.details(tag)
    if (current !== opening) return
    Object.assign(draft.value, detailDraft(details))
    // Only the details join what the form opened with: a name typed meanwhile is a change.
    opened = {
      ...opened,
      ...(JSON.parse(JSON.stringify(detailDraft(details))) as Partial<TagDraft>),
    }
    void prepareMap(current, tag.parent_id)
    if (tag.kind === 'journey') {
      const dates = await store.journeyDates(tag.id)
      if (current !== opening) return
      derivedDates.value = { start: dates.derivedStart, end: dates.derivedEnd }
    }
  } catch (e) {
    if (current !== opening) return
    loadFailed.value = true
    error.value = `Could not load the ${noun.value}'s details. ${(e as Error).message}`
  } finally {
    if (current === opening) loading.value = false
  }
}

/** Finds the position the map opens on when the location has none: the nearest placed ancestor's. */
async function prepareMap(current: number, parentId: ShortId | null) {
  if (props.kind !== 'location') return
  let fallback: LatLon | null = null
  try {
    const seen = new Set<ShortId>()
    for (let id = parentId; id !== null && !seen.has(id); ) {
      seen.add(id)
      const ancestor = store.byId.get(id)
      if (!ancestor) break
      const position = (await store.details(ancestor)).position
      if (position) {
        fallback = position
        break
      }
      id = ancestor.parent_id
    }
  } catch {
    // No ancestor to open on: the map opens on the whole world.
  }
  if (current !== opening) return
  mapFallback.value = fallback
  mapReady.value = true
}

function pickOnMap(latitude: number, longitude: number) {
  draft.value.latitude = latitude
  draft.value.longitude = longitude
  positionError.value = null
}

const errors = computed(() => validateDraft(draft.value))
// Errors appear only after the first save attempt, not while typing.
const shownErrors = computed<TagDraftErrors>(() => (submitted.value ? errors.value : {}))
const refusal = computed(() =>
  firstRefused(shownErrors.value, [
    ['name', 'tag-name'],
    ['position', 'tag-latitude'],
    ['radius', 'tag-radius'],
    ['dates', 'tag-start-date'],
    ['currency', 'tag-currency'],
  ]),
)

// --- Parent and links: live tags by path ---

// The parent it has now stays listed when it is archived (an archived tag's
// children keep it), labelled so.
const parentOptions = computed(() => {
  const held = heldOption(draft.value.parent_id, store.byId)
  return [
    { id: null, label: 'None (top level)' },
    ...tagOptions(
      store.tags,
      props.kind,
      props.tag ? subtreeIds(props.tag.id, store.tags) : undefined,
    ),
    ...(held ? [held] : []),
  ]
})

/**
 * Active tags of `kind` with their look, plus the one linked now when it is
 * deleted or archived (saving keeps that link). 'None' has no look.
 */
function linkOptions(kind: TagKind, linked: ShortId | null) {
  const held = heldOption(linked, store.byId)
  const options: ({ id: ShortId | null; label: string } & Partial<TagLook>)[] = [
    { id: null, label: 'None' },
    ...tagOptions(store.tags, kind),
    ...(held ? [held] : []),
  ]
  return options
}
const merchantOptions = computed(() => linkOptions('merchant', draft.value.merchant_id))
const categoryOptions = computed(() => linkOptions('category', draft.value.default_category_id))

// --- Colour and icon: inherited ones are derived values ---

// --- Continue journey: the new journey goes next to the one under way ---

/**
 * The parent made for a top-level journey under way, as saving will make it:
 * named after its months, with the look and currency it shows.
 */
const newParent = computed<Tag | null>(() => {
  const current = props.continues
  if (!current || current.parent_id !== null) return null
  const topLevel = store.tags.filter(
    (t) => t.kind === 'journey' && t.parent_id === null && t.deleted_at_utc === null,
  )
  const start = store.journeyDatesById.get(current.id)?.start ?? null
  const look = effectiveLook(current, store.byId)
  return {
    ...current,
    id: NEW_PARENT,
    name: newParentName(start, todayLocal(), topLevel),
    synonyms: [],
    colour: look.colour,
    icon: look.icon,
    archived_at_utc: null,
  }
})
// The tags and details the inherited look and currency come from, the new parent included.
const lookById = computed(() =>
  newParent.value ? new Map(store.byId).set(NEW_PARENT, newParent.value) : store.byId,
)
const lookDetails = computed(() => {
  const current = props.continues
  if (!newParent.value || !current) return store.detailsById
  const { currency } = effectiveCurrency(current, store.byId, store.detailsById)
  return new Map(store.detailsById).set(NEW_PARENT, { ...noDetails(), currency })
})
/** What saving will do besides adding the journey. */
const continueNote = computed(() => {
  const current = props.continues
  if (!current) return null
  const ends = `“${current.name}” ends today.`
  if (newParent.value) return `${ends} Both go under a new journey “${newParent.value.name}”.`
  const parent = current.parent_id === null ? undefined : store.byId.get(current.parent_id)
  const under = parent ? pathLabel(tagPath(parent, store.byId)) : ''
  return `${ends} The new journey goes next to it, under “${under}”.`
})

const inherited = computed(() =>
  inheritedLook(props.kind, draft.value.parent_id, props.tag?.id ?? null, lookById.value),
)
const shownColour = computed({
  get: () => draft.value.colour ?? inherited.value.colour,
  set: (colour: string) => (draft.value.colour = colour),
})
const shownIcon = computed({
  get: () => draft.value.icon ?? inherited.value.icon,
  set: (icon: Icon) => (draft.value.icon = icon),
})
const lookSource = (from: Tag | null) => (from ? `from ${from.name}` : 'the default')
// The Reset buttons' texts: "Use the colour from Food" / "Use the default colour".
const lookReset = (part: string, from: Tag | null) =>
  from ? `Use the ${part} from ${from.name}` : `Use the default ${part}`
const colourSource = computed(() => lookSource(inherited.value.colourFrom))
const iconSource = computed(() => lookSource(inherited.value.iconFrom))

// What a category under the chosen parent inherits for the income flag.
const incomeInherited = computed(() => inheritedIncome(draft.value.parent_id, lookById.value))
const incomeSource = computed(() =>
  incomeInherited.value.from ? `from ${incomeInherited.value.from.name}` : 'the default',
)
const shownIncome = computed({
  get: () => draft.value.is_income ?? incomeInherited.value.value,
  set: (income: boolean) => (draft.value.is_income = income),
})

// --- Other names ---

const otherNamesField = ref<InstanceType<typeof ChipsInput> | null>(null)

// The listed names that came from merges: removing one retires it.
const mergedShown = computed(() => {
  const keys = new Set(carried.value.map(foldCase))
  return draft.value.otherNames.filter((name) => keys.has(foldCase(name)))
})

// --- Rename: keep the old name as another one ---

// Renamed beyond a change of case: offer to keep the old name, so searches
// and imported lines that use it still find the tag.
const renamed = computed(() => {
  const name = draft.value.name.trim()
  return props.tag !== null && name !== '' && foldCase(name) !== foldCase(props.tag.name)
})
// On unless the new name looks like a typo fix; it follows the name as it is
// typed until the user ticks or clears the box (`keepChoice` null).
const keepByDefault = computed(
  () => props.tag !== null && !looksLikeTypoFix(props.tag.name, draft.value.name),
)
const keepOldName = computed({
  get: () => keepChoice.value ?? keepByDefault.value,
  set: (keep: boolean) => (keepChoice.value = keep),
})

// --- Location position ---

function usePosition() {
  positionError.value = null
  if (!('geolocation' in navigator)) {
    positionError.value = 'This device cannot tell its position.'
    return
  }
  locating.value = true
  navigator.geolocation.getCurrentPosition(
    (position) => {
      // Six decimals are about 10 cm: more than a phone can tell.
      draft.value.latitude = Number(position.coords.latitude.toFixed(6))
      draft.value.longitude = Number(position.coords.longitude.toFixed(6))
      locating.value = false
    },
    (failure) => {
      positionError.value = `Could not get the position. ${failure.message}`
      locating.value = false
    },
    { enableHighAccuracy: true, timeout: 20_000 },
  )
}

// --- Journey dates: derived until typed ---

function toDate(iso: string | null): Date | null {
  if (iso === null) return null
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y!, m! - 1, d!)
}

function toIso(date: Date | null): string | null {
  if (!date) return null
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const startDate = computed({
  get: () => toDate(draft.value.start_date ?? derivedDates.value.start),
  set: (date: Date | null) => (draft.value.start_date = toIso(date)),
})
const endDate = computed({
  get: () => toDate(draft.value.end_date ?? derivedDates.value.end),
  set: (date: Date | null) => (draft.value.end_date = toIso(date)),
})
const DATES_SOURCE = 'From its transactions and the journeys under it'

// --- A journey's currency: inherited until typed ---

const inheritedCur = computed(() =>
  inheritedCurrency(draft.value.parent_id, lookById.value, lookDetails.value),
)
const shownCurrency = computed({
  get: () => draft.value.currency ?? inheritedCur.value.currency ?? '',
  set: (code: string) => (draft.value.currency = code),
})
const currencySource = computed(() => `from ${inheritedCur.value.from?.name ?? ''}`)

// --- Budgets' past: a move, a delete or a category's income flag may change it (design §7.2) ---

const budgets = useBudgetsStore()
const historyVisible = ref(false)
/** The edit the history dialog asks about, and what each answer does; `keep` null: none to keep. */
const asking = shallowRef<{
  edit: TagEdit
  income: IncomeEdit | null
  impacts: BudgetImpact[]
  twoSaves: boolean
  rewrite: () => Promise<void>
  keep: (() => Promise<void>) | null
  failed: (e: unknown) => string
} | null>(null)

/**
 * Does the edit as asked (`rewrite`) when `impacts` (the budgets' past it
 * changes) is empty, and says whether it did; otherwise opens the history
 * dialog about `edit` (with `income`, a flag change saved along with a move),
 * whose answer runs `rewrite` or `keep` ("Keep history"). With `keep` null
 * there is no Keep history: an income-flag change keeps none (GAUGE-02.7).
 * `twoSaves`: the move could keep its history in a save of its own.
 */
async function unlessPastChanges(
  question: {
    edit: TagEdit
    income?: IncomeEdit | null
    impacts: BudgetImpact[]
    twoSaves?: boolean
  },
  rewrite: () => Promise<void>,
  keep: (() => Promise<void>) | null,
  failed: (e: unknown) => string,
): Promise<boolean> {
  if (question.impacts.length === 0) {
    await rewrite()
    return true
  }
  asking.value = { income: null, twoSaves: false, ...question, rewrite, keep, failed }
  historyVisible.value = true
  return false
}

async function answer(choice: 'keep' | 'rewrite') {
  const a = asking.value
  if (!a) return
  const run = choice === 'keep' ? a.keep : a.rewrite
  if (run === null) return
  saving.value = true
  error.value = null
  try {
    await run()
    visible.value = false
  } catch (e) {
    error.value = a.failed(e)
    confirmingDelete.value = false
  } finally {
    saving.value = false
  }
}

// --- Save, delete, merge ---

function saveError(e: unknown): string {
  if (e instanceof DuplicateTagNameError) {
    return `Another ${noun.value} at this level is already called “${e.tagName}”. To make them one ${noun.value}, open one of them and use “Merge into…”.`
  }
  if (e instanceof TagLoopError) {
    return `A ${noun.value} cannot go under its own sub-${noun.value}: ${e.path.join(' > ')}.`
  }
  return `Could not save the ${noun.value}. ${(e as Error).message}`
}

/**
 * After "Continue journey" has saved: this device goes on the journey. The journey is saved by
 * now, so a failure here is a device preference lost, not a failed save; the switch beside the
 * journey on the Journeys tab shows it is off.
 */
async function turnOnJourney() {
  try {
    await layout.setOnJourney(true)
  } catch (e) {
    console.warn('Could not turn On this journey on for this device.', e)
  }
}

/**
 * Throws what the copy of a kept move would be refused with: a live tag of the
 * same kind under `parentId` that has one of the names the tag has once `input` is
 * saved (its name and synonyms, ignoring case), as the repository would check.
 */
function assertCopyNamesFree(tag: Tag, input: TagSaveInput, parentId: ShortId | null): void {
  const now = store.byId.get(tag.id) ?? tag
  const name = input.name.trim()
  const { synonyms } = applyOtherNames(
    { name, synonyms: now.synonyms, retired_names: now.retired_names },
    carriedNames(tag.id, store.tags),
    input.otherNames,
  )
  const wanted = new Map([name, ...synonyms].map((n) => [foldCase(n), n]))
  for (const sibling of store.tags) {
    if (sibling.kind !== tag.kind || sibling.parent_id !== parentId) continue
    if (sibling.id === tag.id || sibling.deleted_at_utc !== null) continue
    for (const taken of [sibling.name, ...sibling.synonyms]) {
      const clash = wanted.get(foldCase(taken))
      if (clash !== undefined) throw new DuplicateTagNameError(clash)
    }
  }
}

async function save() {
  if (loading.value || loadFailed.value) return
  // A name typed without Enter (Save blurs the field, which keeps it too).
  otherNamesField.value?.commit()
  submitted.value = true
  if (Object.keys(errors.value).length > 0) {
    if (refusal.value) await revealRefusal(refusal.value.inputId)
    return
  }
  saving.value = true
  error.value = null
  try {
    if (props.tag) {
      const tag = props.tag
      const input = saveInputFromDraft(draft.value, shownNames.value)
      if (renamed.value && keepOldName.value) {
        input.otherNames.kept = withOtherName(input.otherNames.kept, tag.name)
      }
      const now = store.byId.get(tag.id) ?? tag
      const parentNow = now.parent_id
      // A category's own flag as stored (null: inherited), not the one it shows.
      const income: IncomeEdit | null =
        tag.kind === 'category' && input.is_income !== now.is_income
          ? { kind: 'income', id: tag.id, is_income: input.is_income }
          : null
      const rewrite = () => store.save(tag.id, input)
      let done = true
      if (input.parent_id !== parentNow) {
        const move: TagEdit = { kind: 'move', id: tag.id, parent_id: input.parent_id }
        // The other changes go to the tag where it is; the copy takes them along.
        const keep = async () => {
          // The copy takes the saved names to the new parent and is refused on a clash:
          // look before the first write, so a refusal saves nothing, the flag included.
          // The store may be older than the repository (a sync landed since the dialog
          // opened): read it again so the look is at what the repository will check.
          await store.load()
          assertCopyNamesFree(tag, input, move.parent_id)
          await store.save(tag.id, { ...input, parent_id: parentNow })
          await budgets.keepHistory(move)
        }
        if (income === null) {
          const impacts = await budgets.impactOfTagEdit(move)
          done = await unlessPastChanges({ edit: move, impacts }, rewrite, keep, saveError)
        } else {
          // One question for both (GAUGE-02.7), listing what the two do together.
          // Keep history saves the flag on the tag where it is: it is offered
          // when the move itself changes the past and the flag there changes
          // none, since a change of a closed period needs "rewrite history"
          // typed. When the flag would, the dialog says to save the two apart.
          const [impacts, moveAlone, flagHere] = await budgets.impactsOfTagEdits([
            [move, income],
            [move],
            [income],
          ])
          const moves = moveAlone!.length > 0
          const flags = flagHere!.length > 0
          done = await unlessPastChanges(
            { edit: move, income, impacts: impacts!, twoSaves: moves && flags },
            rewrite,
            moves && !flags ? keep : null,
            saveError,
          )
        }
      } else if (income !== null) {
        const impacts = await budgets.impactOfTagEdit(income)
        done = await unlessPastChanges({ edit: income, impacts }, rewrite, null, saveError)
      } else await rewrite()
      if (!done) return
    } else if (props.continues) {
      await store.continueJourney(props.continues.id, createInputFromDraft(props.kind, draft.value))
      await turnOnJourney()
    } else await store.create(createInputFromDraft(props.kind, draft.value))
    visible.value = false
  } catch (e) {
    error.value = saveError(e)
  } finally {
    saving.value = false
  }
}

const childCount = computed(
  () => store.tags.filter((t) => t.parent_id === props.tag?.id && t.deleted_at_utc === null).length,
)
// A category a live expense or income uses cannot be deleted: an expense or an income needs one
// (TAGS-07.4). One only transfers or corrections use is deleted like any tag; they keep it, hidden.
const mustMerge = computed(() => props.kind === 'category' && needs.value > 0)
const MUST_MERGE =
  'An expense or an income needs a category, so a category one uses can only be merged into another one.'

async function askDelete() {
  if (!props.tag) return
  const tag = props.tag
  error.value = null
  try {
    const [all, needed] = await Promise.all([
      store.usageCount(tag.id),
      props.kind === 'category' ? store.expenseIncomeUseCount(tag.id) : 0,
    ])
    uses.value = all
    needs.value = needed
    confirmingDelete.value = true
  } catch (e) {
    error.value = `Could not count the ${noun.value}'s uses. ${(e as Error).message}`
  }
}

function deleteError(e: unknown): string {
  return e instanceof CategoryInUseError
    ? MUST_MERGE
    : `Could not delete the ${noun.value}. ${(e as Error).message}`
}

async function remove() {
  if (!props.tag) return
  const id = props.tag.id
  saving.value = true
  error.value = null
  try {
    const edit = { kind: 'delete', id } as const
    const done = await unlessPastChanges(
      { edit, impacts: await budgets.impactOfTagEdit(edit) },
      () => store.remove(id),
      () => budgets.keepHistory(edit),
      deleteError,
    )
    if (done) visible.value = false
  } catch (e) {
    error.value = deleteError(e)
    confirmingDelete.value = false
  } finally {
    saving.value = false
  }
}

function merge() {
  if (props.tag) emit('merge', props.tag)
}

// --- Archive: out of the pickers, still on what uses it ---

/** When the tag was archived, as the store holds it now; null for an active or new one. */
const archivedOn = computed(() => {
  const at = props.tag ? (store.byId.get(props.tag.id) ?? props.tag).archived_at_utc : null
  return at ? formatDay(todayLocal(at)) : null
})

async function setArchived(archived: boolean) {
  if (!props.tag) return
  saving.value = true
  error.value = null
  try {
    if (archived) await store.archive(props.tag.id)
    else await store.unarchive(props.tag.id)
    visible.value = false
  } catch (e) {
    error.value = `Could not ${archived ? 'archive' : 'unarchive'} the ${noun.value}. ${(e as Error).message}`
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="`${tag ? 'Edit' : 'New'} ${noun}`"
    :draggable="false"
    :close-on-escape="closeOnEscape && !iconDialogOpen && !historyVisible"
    class="w-[34rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
  >
    <form class="flex flex-col gap-5" novalidate @submit.prevent="save">
      <Message v-if="continueNote" severity="info" :closable="false" data-continue-note>
        {{ continueNote }}
      </Message>
      <Message v-if="archivedOn" severity="secondary" :closable="false" data-archived-note>
        Archived on {{ archivedOn }}: no longer offered in pickers.
      </Message>
      <div class="flex items-start gap-3">
        <IconBadge
          :icon="shownIcon"
          :colour="shownColour"
          :fallback="KIND_ICONS[kind]"
          large
          class="mt-6"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <label for="tag-name" class="text-sm font-medium">Name</label>
          <InputText
            id="tag-name"
            v-model="draft.name"
            autofocus
            maxlength="60"
            autocomplete="off"
            :invalid="!!shownErrors.name"
            :aria-invalid="shownErrors.name ? 'true' : undefined"
            :aria-describedby="shownErrors.name ? 'tag-name-error' : undefined"
          />
          <small v-if="shownErrors.name" id="tag-name-error" class="text-red-600">
            {{ shownErrors.name }}
          </small>
        </div>
      </div>

      <div v-if="renamed && tag" class="-mt-2 flex items-start gap-2">
        <Checkbox v-model="keepOldName" input-id="tag-keep-old-name" binary class="mt-0.5" />
        <div class="flex flex-col">
          <label for="tag-keep-old-name" class="text-sm">
            Keep “{{ tag.name }}” as another name
          </label>
          <small
            v-if="keepChoice === null && !keepByDefault"
            class="text-gray-500 dark:text-gray-400"
          >
            Off: the new name looks like a typo fix.
          </small>
        </div>
      </div>

      <!-- Continuing, the new journey goes next to the current one (the note says where). -->
      <div v-if="!continues" class="flex flex-col gap-1">
        <label id="tag-parent-label" for="tag-parent" class="text-sm font-medium">Under</label>
        <Select
          v-model="draft.parent_id"
          input-id="tag-parent"
          aria-labelledby="tag-parent-label"
          :options="parentOptions"
          option-label="label"
          option-value="id"
          placeholder="None (top level)"
          filter
          fluid
        />
      </div>

      <div class="flex flex-col gap-1">
        <label for="tag-other-names" class="text-sm font-medium">Other names</label>
        <ChipsInput
          ref="otherNamesField"
          v-model="draft.otherNames"
          input-id="tag-other-names"
          fluid
          :pt="{ input: { 'aria-describedby': 'tag-other-names-hint' } }"
        />
        <small id="tag-other-names-hint" class="text-gray-500 dark:text-gray-400">
          Optional. Each finds the {{ noun }} too; type one and press Enter.
          <template v-if="mergedShown.length > 0">
            {{ mergedShown.join(', ') }} came from {{ nouns }} merged into this one; removing one
            stops it finding this {{ noun }}.
          </template>
        </small>
      </div>

      <div class="flex flex-col gap-1">
        <label for="tag-description" class="text-sm font-medium">Description</label>
        <Textarea id="tag-description" v-model="draft.description" rows="2" auto-resize fluid />
      </div>

      <LookFields
        v-model:icon="shownIcon"
        v-model:colour="shownColour"
        v-model:open="iconDialogOpen"
        :owner-noun="noun"
        :fallback="KIND_ICONS[kind]"
        show-sources
        :icon-source="draft.icon === null ? `Inherited: ${iconSource}` : null"
        :colour-source="draft.colour === null ? `Inherited: ${colourSource}` : null"
        :icon-reset="draft.icon !== null ? lookReset('icon', inherited.iconFrom) : null"
        :colour-reset="draft.colour !== null ? lookReset('colour', inherited.colourFrom) : null"
        @reset-icon="draft.icon = null"
        @reset-colour="draft.colour = null"
      />

      <div v-if="kind === 'category'" class="flex flex-col gap-1">
        <div class="flex items-center gap-2">
          <ToggleSwitch
            v-model="shownIncome"
            input-id="tag-is-income"
            :class="draft.is_income === null ? DERIVED_CLASS : undefined"
            :title="draft.is_income === null ? `Inherited: ${incomeSource}` : undefined"
          />
          <label for="tag-is-income" class="text-sm font-medium">Income category</label>
        </div>
        <div class="flex min-h-[2.125rem] items-center gap-2 text-sm">
          <span v-if="draft.is_income === null" :class="DERIVED_CLASS">
            Inherited: {{ incomeSource }}
          </span>
          <Button
            v-else
            type="button"
            label="Reset"
            icon="pi pi-undo"
            severity="secondary"
            text
            size="small"
            aria-label="Inherit the income flag"
            @click="draft.is_income = null"
          />
        </div>
        <small class="text-gray-500 dark:text-gray-400">
          Income here counts as earnings; income in other categories is treated as a refund.
        </small>
      </div>

      <template v-if="kind === 'location'">
        <div class="flex flex-col gap-1">
          <label for="tag-address" class="text-sm font-medium">Address</label>
          <InputText id="tag-address" v-model="draft.address" autocomplete="off" />
        </div>
        <fieldset class="flex flex-col gap-1">
          <legend class="mb-1 text-sm font-medium">Position</legend>
          <div class="grid grid-cols-2 gap-2">
            <InputNumber
              v-model="draft.latitude"
              input-id="tag-latitude"
              placeholder="Latitude"
              :max-fraction-digits="7"
              :use-grouping="false"
              :invalid="!!shownErrors.position"
              aria-label="Latitude"
              fluid
            />
            <InputNumber
              v-model="draft.longitude"
              input-id="tag-longitude"
              placeholder="Longitude"
              :max-fraction-digits="7"
              :use-grouping="false"
              :invalid="!!shownErrors.position"
              aria-label="Longitude"
              fluid
            />
          </div>
          <small v-if="shownErrors.position" class="text-red-600">{{ shownErrors.position }}</small>
          <small v-if="positionError" class="text-red-600">{{ positionError }}</small>
          <div>
            <Button
              type="button"
              label="Use my position"
              icon="pi pi-map-marker"
              severity="secondary"
              text
              size="small"
              :loading="locating"
              @click="usePosition"
            />
          </div>
          <LocationMap
            v-if="mapReady"
            :latitude="draft.latitude"
            :longitude="draft.longitude"
            :radius="draft.radius_metres ?? DEFAULT_LOCATION_RADIUS_METRES"
            :fallback="mapFallback"
            @pick="pickOnMap"
          />
        </fieldset>
        <div class="flex flex-col gap-1">
          <label for="tag-radius" class="text-sm font-medium">Radius</label>
          <InputNumber
            v-model="draft.radius_metres"
            input-id="tag-radius"
            suffix=" m"
            placeholder="10 m"
            :use-grouping="false"
            :invalid="!!shownErrors.radius"
            aria-describedby="tag-radius-hint"
            fluid
          />
          <small v-if="shownErrors.radius" class="text-red-600">{{ shownErrors.radius }}</small>
          <small v-else id="tag-radius-hint" class="text-gray-500 dark:text-gray-400">
            How far around the position still counts as this place; 10 m when empty.
          </small>
        </div>
        <div class="flex items-start gap-2">
          <Checkbox v-model="draft.auto_match" input-id="tag-auto-match" binary class="mt-0.5" />
          <div class="flex flex-col">
            <label for="tag-auto-match" class="text-sm font-medium">
              Match transactions here automatically
            </label>
            <small class="text-gray-500 dark:text-gray-400">
              Turn off for a place that moves or closes, like a weekly market: it is still offered
              nearby, but never filled in by itself.
            </small>
          </div>
        </div>
        <div class="flex flex-col gap-1">
          <label id="tag-merchant-label" for="tag-merchant" class="text-sm font-medium">Merchant</label>
          <Select
            v-model="draft.merchant_id"
            input-id="tag-merchant"
            aria-labelledby="tag-merchant-label"
            :options="merchantOptions"
            option-label="label"
            option-value="id"
            placeholder="None"
            filter
            fluid
          >
            <template #value="{ value, placeholder }">
              <TagOptionLabel
                :option="merchantOptions.find((o) => o.id === value)"
                :placeholder="placeholder"
              />
            </template>
            <template #option="{ option }">
              <TagOptionLabel :option="option" />
            </template>
          </Select>
        </div>
      </template>

      <template v-if="kind === 'merchant'">
        <div class="flex flex-col gap-1">
          <label id="tag-default-category-label" for="tag-default-category" class="text-sm font-medium">Default category</label>
          <Select
            v-model="draft.default_category_id"
            input-id="tag-default-category"
            aria-labelledby="tag-default-category-label"
            :options="categoryOptions"
            option-label="label"
            option-value="id"
            placeholder="None"
            filter
            fluid
          >
            <template #value="{ value, placeholder }">
              <TagOptionLabel
                :option="categoryOptions.find((o) => o.id === value)"
                :placeholder="placeholder"
              />
            </template>
            <template #option="{ option }">
              <TagOptionLabel :option="option" />
            </template>
          </Select>
        </div>
        <div class="flex items-start gap-2">
          <Checkbox v-model="draft.auto_match" input-id="tag-auto-match" binary class="mt-0.5" />
          <div class="flex flex-col">
            <label for="tag-auto-match" class="text-sm font-medium">
              Match imported lines automatically
            </label>
            <small class="text-gray-500 dark:text-gray-400">
              Bank statements and receipts that name this merchant will get it by itself, once
              import exists. Turn off for a name that is too generic to trust.
            </small>
          </div>
        </div>
        <div class="flex items-start gap-2">
          <Checkbox v-model="draft.is_online" input-id="tag-online" binary class="mt-0.5" />
          <div class="flex flex-col">
            <label for="tag-online" class="text-sm font-medium">
              Online shop (no physical place)
            </label>
            <small class="text-gray-500 dark:text-gray-400">
              Imported lines from this merchant ignore the city named on the statement and never get
              a place from it.
            </small>
          </div>
        </div>
      </template>

      <fieldset v-if="kind === 'journey'" class="flex flex-col gap-1">
        <legend class="mb-1 text-sm font-medium">Dates</legend>
        <div class="grid grid-cols-2 gap-2">
          <div class="flex flex-col gap-1">
            <div
              :class="draft.start_date === null ? DERIVED_CLASS : undefined"
              :title="draft.start_date === null && startDate ? DATES_SOURCE : undefined"
            >
              <DatePicker
                v-model="startDate"
                input-id="tag-start-date"
                :date-format="pickerDateFormat()"
                placeholder="Start"
                aria-label="Start date"
                :invalid="!!shownErrors.dates"
                fluid
              />
            </div>
            <div class="min-h-8">
              <Button
                v-if="draft.start_date !== null"
                type="button"
                label="Reset"
                icon="pi pi-undo"
                severity="secondary"
                text
                size="small"
                aria-label="Use the start date from its transactions"
                @click="draft.start_date = null"
              />
            </div>
          </div>
          <div class="flex flex-col gap-1">
            <div
              :class="draft.end_date === null ? DERIVED_CLASS : undefined"
              :title="draft.end_date === null && endDate ? DATES_SOURCE : undefined"
            >
              <DatePicker
                v-model="endDate"
                input-id="tag-end-date"
                :date-format="pickerDateFormat()"
                placeholder="End"
                aria-label="End date"
                :invalid="!!shownErrors.dates"
                fluid
              />
            </div>
            <div class="min-h-8">
              <Button
                v-if="draft.end_date !== null"
                type="button"
                label="Reset"
                icon="pi pi-undo"
                severity="secondary"
                text
                size="small"
                aria-label="Use the end date from its transactions"
                @click="draft.end_date = null"
              />
            </div>
          </div>
        </div>
        <small v-if="shownErrors.dates" class="text-red-600">{{ shownErrors.dates }}</small>
        <small v-else class="text-gray-500 dark:text-gray-400">
          Taken from its transactions until you type a date.
        </small>
      </fieldset>

      <div v-if="kind === 'journey'" class="flex flex-col gap-1">
        <label for="tag-currency" class="text-sm font-medium">Currency</label>
        <div
          :class="draft.currency === null ? DERIVED_CLASS : undefined"
          :title="
            draft.currency === null && inheritedCur.from
              ? `Inherited: ${currencySource}`
              : undefined
          "
        >
          <CurrencyInput
            v-model="shownCurrency"
            input-id="tag-currency"
            :invalid="!!shownErrors.currency"
            :describedby="shownErrors.currency ? 'tag-currency-error' : 'tag-currency-hint'"
            fluid
          />
        </div>
        <div v-if="inheritedCur.from" class="flex min-h-[2.125rem] items-center gap-2 text-sm">
          <span v-if="draft.currency === null" :class="DERIVED_CLASS">
            Inherited: {{ currencySource }}
          </span>
          <Button
            v-else
            type="button"
            label="Reset"
            icon="pi pi-undo"
            severity="secondary"
            text
            size="small"
            :aria-label="`Use the currency ${currencySource}`"
            @click="draft.currency = null"
          />
        </div>
        <small v-if="shownErrors.currency" id="tag-currency-error" class="text-red-600">
          {{ shownErrors.currency }}
        </small>
        <small v-else id="tag-currency-hint" class="text-gray-500 dark:text-gray-400">
          Optional. What its spending is offered in; the journeys under it use it too unless they
          set their own.
        </small>
      </div>

      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>

      <div data-form-footer :class="STICKY_FOOTER">
        <FooterQuestion
          v-if="askingDiscard"
          question="Discard your changes?"
          keep-label="Keep editing"
          confirm-label="Discard"
          @keep="discardGuard.keepEditing"
          @confirm="discardGuard.discard"
        />
        <div
          v-else-if="confirmingDelete && tag"
          class="flex flex-col gap-3 rounded-md border border-red-300 p-3 dark:border-red-800"
          role="alert"
        >
          <template v-if="mustMerge">
            <p>
              {{ MUST_MERGE }} “{{ tag.name }}” is used by {{ needs }}
              {{ needs === 1 ? 'expense or income' : 'expenses or incomes' }}.
            </p>
            <div class="flex justify-end gap-2">
              <Button
                type="button"
                label="Keep it"
                severity="secondary"
                text
                @click="confirmingDelete = false"
              />
              <Button type="button" label="Merge into…" @click="merge" />
            </div>
          </template>
          <template v-else>
            <p>
              Delete “{{ tag.name }}”?
              <template v-if="uses > 0">
                Used by {{ uses }} transaction{{ uses === 1 ? '' : 's' }} or account{{
                  uses === 1 ? '' : 's'
                }}: they keep it, hidden, and get it back if you restore it.
              </template>
              <template v-if="childCount > 0">Its sub-{{ nouns }} move up one level.</template>
            </p>
            <div class="flex justify-end gap-2">
              <Button
                type="button"
                label="Keep it"
                severity="secondary"
                text
                @click="confirmingDelete = false"
              />
              <Button
                type="button"
                :label="`Delete ${noun}`"
                severity="danger"
                :loading="saving"
                @click="remove"
              />
            </div>
          </template>
        </div>
        <div v-else class="flex flex-wrap items-center gap-2">
          <FormRefusal :text="refusal?.reason ?? null" />
          <Button
            v-if="tag"
            type="button"
            label="Delete"
            icon="pi pi-trash"
            severity="danger"
            text
            :aria-label="`Delete ${tag.name}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving || loading"
            @click="askDelete"
          />
          <Button
            v-if="tag"
            type="button"
            label="Merge into…"
            icon="pi pi-arrow-right-arrow-left"
            severity="secondary"
            text
            :aria-label="`Merge ${tag.name} into another ${noun}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving || loading"
            @click="merge"
          />
          <Button
            v-if="tag && archivedOn"
            type="button"
            label="Unarchive"
            icon="pi pi-replay"
            severity="secondary"
            text
            :aria-label="`Unarchive ${tag.name}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving || loading"
            @click="setArchived(false)"
          />
          <Button
            v-else-if="tag"
            type="button"
            label="Archive"
            icon="pi pi-inbox"
            severity="secondary"
            text
            :aria-label="`Archive ${tag.name}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving || loading"
            @click="setArchived(true)"
          />
          <!-- Kept together on the right, on a line of their own on a narrow screen. -->
          <div class="ml-auto flex gap-2">
            <Button
              type="button"
              label="Cancel"
              severity="secondary"
              text
              @click="discardGuard.requestClose"
            />
            <Button
              type="submit"
              :label="tag ? 'Save' : `Add ${noun}`"
              :loading="saving"
              :disabled="loading || loadFailed"
            />
          </div>
        </div>
      </div>
    </form>
    <TagHistoryDialog
      v-if="asking"
      v-model:visible="historyVisible"
      :edit="asking.edit"
      :income="asking.income"
      :can-keep="asking.keep !== null"
      :two-saves="asking.twoSaves"
      :impacts="asking.impacts"
      @keep="answer('keep')"
      @rewrite="answer('rewrite')"
    />
  </Dialog>
</template>
