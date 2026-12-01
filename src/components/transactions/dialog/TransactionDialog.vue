<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, toRef, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Message from 'primevue/message'
import SelectButton from 'primevue/selectbutton'
import { revealRefusal } from '@/components/refusedSave'
import { provideUnparsedTexts } from '@/components/unparsedTexts'
import { useIsPhone } from '@/composables/useIsPhone'
import { useToday } from '@/composables/useToday'
import { useVisualViewport } from '@/composables/useVisualViewport'
import { wallOf } from '@/db/LocalMoment'
import type { ShortId } from '@/db/shortId'
import type { Tag } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { formatDayHeader } from '@/format/date'
import type { KeptEdit } from '@/import/types'
import type { KeepAlso } from '@/stores/importReview'
import { useLayoutStore } from '@/stores/layout'
import { switchKind } from '@/transactions/draft'
import { timeInputText } from '@/transactions/entryInput'
import type { TransactionKind } from '@/transactions/rowModel'
import { useTransactionDialog, type DialogTarget } from '@/views/useTransactionDialog'
import DialogFieldsPc from './DialogFieldsPc.vue'
import DialogFieldsPhone from './DialogFieldsPhone.vue'
import FooterQuestion from '@/components/FooterQuestion.vue'
import JourneyOffer from './JourneyOffer.vue'
import { INPUT_IDS, blockedInputId, firstInOrder, type SaveBlock } from './inputIds'
import type { DialogFields, FieldsPosition } from './useDialogFields'

/**
 * Adds or edits one transaction (docs/plans/2026-11-01-transaction-dialog-design.md; UX round 1).
 * Open while `target` is set; the page closes it on `close`, which follows every way out: ✕,
 * Cancel, Escape and a click outside (asking "Discard your changes?" first when anything was typed),
 * and a landed Save or Delete (`deleted` first, Task 18). `kind`: the kind switch, for the page's
 * URL; the draft has switched already, keeping what was typed.
 *
 * Save is never disabled (Rulings on UX round 1, UX13 vs §8). Save, Enter in a one-line field
 * (unless a picker handled it) and Ctrl/⌘ + Enter take one path: typed text is committed, then a
 * field whose text does not parse refuses (in tab order), then what the draft still misses; a
 * refusal writes nothing, focuses that field and says why there and right above Save, live,
 * from the first press on. Escape closes an open picker, else the dialog; while the footer asks,
 * it keeps editing.
 *
 * While On a journey is off and a journey is under way, a new expense or income offers to join
 * it, in one line right above the reason line and Save (§6.8, UX12: it never moves the fields).
 * It stays until Join (the switch goes on, and the journey and its currency fill in, derived), Not
 * now, or the dialog closes; the device notes it offered as it shows (`useTransactionDialog`).
 *
 * Exposes `hasChanges` (false once closing: saved, deleted or discarded; true while a field
 * holds text not committed or not parsing) and `askDiscard()`, for the page's route guard.
 *
 * Edit mode (§5, §9, UX18–19): titled "Edit transfer", the stored date and time under it, the kind
 * switch beside it; every value as saved (nothing derives in an edit draft). Delete, at the
 * footer's left, asks "Delete this transaction?" in the footer's place, Keep focused, so an Enter
 * pressed out of habit keeps it; Escape keeps it too. Delete there deletes, edits typed or not, and
 * closes with no "Discard your changes?"; the page offers Undo.
 *
 * On the phone (below `md`, 2a, UX1–6) it fills the screen the user sees: its height and top
 * follow the visual viewport, so the footer, Save full width (an edit's Delete icon beside it),
 * sits on the keyboard; ✕ is at the top left and the kind switch stands in for a new
 * transaction's title; the fields are the phone's (`DialogFieldsPhone`), with the same input ids.
 *
 * A line of the import's review (`{ mode: 'import' }`, page plan Task P6) is kept for import
 * (`kept`) or saved at once (`savedNow`), each with the line's ref, the edit and what to do
 * besides: the arguments of the import store's `keep` and `saveNow`, which the Import page calls.
 * When the store refuses one, the page leaves the dialog open and hands the reason back as
 * `refusal` (cleared by the next try and on closing), for the dialog to say with `FormRefusal`
 * beside its buttons. Until P6 builds that draft, an import target opens nothing.
 */
const props = defineProps<{
  target: DialogTarget | null
  listAccountId: ShortId | null
  /** Why the page refused the last Keep for import or Save now of an imported line; null when it did not. */
  refusal?: string | null
}>()
const emit = defineEmits<{
  close: []
  deleted: [id: UUID]
  kind: [kind: TransactionKind]
  kept: [ref: string, edit: KeptEdit, also: KeepAlso]
  savedNow: [ref: string, edit: KeptEdit, also: KeepAlso]
}>()

const dialog = useTransactionDialog(toRef(props, 'target'), toRef(props, 'listAccountId'))
const { draft, resolved, stored, loadError, saving, saveError } = dialog

const visible = computed(
  () => props.target !== null && (draft.value !== null || loadError.value !== null),
)

/** Phone and PC differ in their DOM (the fields, the header's order, the footer), not only in CSS. */
const phone = useIsPhone()
// The phone's height and top: CSS variables, as the phone classes' `!important` would beat an
// inline height. Without a visual viewport the height falls back to 100dvh.
const viewport = useVisualViewport()
const viewportVars = computed(() => ({
  '--vv-height': viewport.height.value === null ? undefined : `${viewport.height.value}px`,
  '--vv-top': `${viewport.offsetTop.value}px`,
}))
/** Full screen below `md` (as `IconDialog`), as tall as the part of the page the user sees. */
const PHONE_CLASSES = [
  'max-md:absolute! max-md:top-[var(--vv-top,0px)]! max-md:left-0! max-md:m-0!',
  'max-md:h-[var(--vv-height,100dvh)]! max-md:max-h-[var(--vv-height,100dvh)]!',
  'max-md:w-screen! max-md:max-w-none! max-md:rounded-none! max-md:border-0!',
]
/**
 * From `md` up the dialog hangs from a fixed top instead of being centred: a centred dialog moves
 * every field whenever its height changes (the journey offer going, a split part added, the Place
 * field opening), so here it grows and shrinks at the bottom only (UX12: fields never move under
 * the user). As tall as PrimeVue's centred one may be (90%), its fields scrolling inside beyond
 * that. The mask's alignment is an inline style, hence the `!`.
 */
const PC_TOP = {
  mask: 'md:items-start!',
  root: 'md:mt-[5vh]! md:max-h-[90vh]!',
}
/** Tighter edges on the phone (2a), so the till case fits above the number pad at 520 px. */
const PHONE_PADDING = {
  header: 'max-md:px-4! max-md:pt-3! max-md:pb-2!',
  content: 'max-md:px-4! max-md:pb-2!',
  footer: 'max-md:px-4! max-md:pb-3!',
}

const KINDS: { label: string; value: TransactionKind }[] = [
  { label: 'Expense', value: 'expense' },
  { label: 'Income', value: 'income' },
  { label: 'Transfer', value: 'transfer' },
]
const TITLE_ID = 'transaction-dialog-title'
/** ✕: at the top right on the PC, the top left on the phone (UX1). */
const CLOSE_BUTTON = {
  type: 'button',
  icon: 'pi pi-times',
  label: 'Close',
  text: true,
  severity: 'secondary',
  'aria-label': 'Close the dialog',
  pt: { label: { class: 'hidden md:inline' } },
} as const
const title = computed(() => {
  const d = draft.value
  if (d === null) return 'Transaction'
  return `${d.mode === 'new' ? 'New' : 'Edit'} ${d.kind}`
})
const { today } = useToday()
/**
 * Under an edit's title, when the row happened as saved (its wall clock; a zone other than the
 * device's is named by the When field): "Fri, 30 Oct, 09:12". It does not follow the date typed.
 */
const savedAt = computed(() => {
  const row = stored.value
  if (row === null || draft.value?.mode !== 'edit') return null
  const { day, time } = wallOf(row.transaction_at)
  return `${formatDayHeader(day, today.value)}, ${timeInputText(time)}`
})

function pickKind(kind: TransactionKind): void {
  if (draft.value === null || kind === draft.value.kind) return
  // A field may move to another row (the account amount), or go: its typed text is committed
  // first, as for a layout swap.
  fields.value?.commit()
  dialog.change((d) => switchKind(d, kind))
  // The reason was about the other kind.
  saveError.value = null
  emit('kind', kind)
}

// --- what the fields report -----------------------------------------------------------------

/** This opening's position, for the Place field; it asks for one through `locate`. */
const position = computed<FieldsPosition>(() => ({
  status: dialog.position.status.value,
  accuracy: dialog.position.fix.value?.accuracy ?? null,
  nearby: dialog.position.nearby.value,
  lookupFailed: dialog.position.lookupFailed.value,
}))

const fields = ref<DialogFields | null>(null)
// A phone turned wide (or a window narrowed) swaps the layouts, and the inputs going away get no
// blur: the outgoing layout commits its typed text first, while its refs are still there.
watch(phone, () => fields.value?.commit(), { flush: 'sync' })
/**
 * Fields whose text does not parse, by input id: the text and the reason. The fields keep them
 * here, not in themselves, so a field that comes back (a layout swap, the account amount moving
 * to another account's row on a kind switch) shows its text again and Save still refuses it.
 */
const unparsed = provideUnparsedTexts()
/** Fields holding typed text not committed yet. */
const pendingInputs = reactive(new Set<string>())

function onInputPending(inputId: string, pending: boolean): void {
  if (pending) pendingInputs.add(inputId)
  else pendingInputs.delete(inputId)
}

// --- refusing Save ----------------------------------------------------------------------------

/** What keeps Save from writing now: a field's text first, then what the draft misses. */
const block = computed<SaveBlock | null>(() => {
  const inputId = firstInOrder(unparsed.byId.keys())
  if (inputId !== undefined) {
    return { inputId, reason: unparsed.byId.get(inputId)!.error, own: true }
  }
  const d = draft.value
  const r = resolved.value
  if (d === null || r === null || r.blocked === null) return null
  return {
    inputId: blockedInputId(d.kind, r.blocked, r.split),
    reason: r.blocked.reason,
    own: false,
  }
})
/** Shown from the first press of Save on, and live: it names what is still missing. */
const submitted = ref(false)
const shownBlock = computed(() => (submitted.value ? block.value : null))

// --- closing ----------------------------------------------------------------------------------

/** Saved, deleted or discarded: nothing left to lose, so nothing asks again. */
const closing = ref(false)
const hasChanges = computed(
  () =>
    !closing.value && (dialog.hasChanges.value || unparsed.byId.size > 0 || pendingInputs.size > 0),
)

/** The question standing in for the footer. */
const question = ref<'discard' | 'delete' | null>(null)
/** Where the focus was when the question came, for Keep editing (or Keep) to go back to. */
let focusBefore: HTMLElement | null = null
/** Edit mode's Delete Button, for the focus to come back to after Keep. */
const DELETE_ID = 'transaction-delete'

function close(): void {
  closing.value = true
  question.value = null
  emit('close')
}

/** ✕, Cancel, Escape, a click outside, the page's Back: asks first when anything was typed. */
function requestClose(): void {
  if (closing.value || question.value !== null) return
  if (!hasChanges.value) {
    close()
    return
  }
  focusBefore = document.activeElement instanceof HTMLElement ? document.activeElement : null
  question.value = 'discard'
}

/**
 * Back to where the focus was; when that went with the footer, to the Delete Button asked from,
 * and when it was nowhere (a click outside), to the amount.
 */
function keepEditing(): void {
  const asked = question.value
  question.value = null
  const before = focusBefore
  focusBefore = null
  void nextTick(() => {
    const back =
      before !== null && before !== document.body && before.isConnected
        ? before
        : document.getElementById(asked === 'delete' ? DELETE_ID : INPUT_IDS.amount)
    back?.focus()
  })
}

/** Edit mode's Delete: asks first, in the footer's place. */
function askDelete(): void {
  if (closing.value || question.value !== null) return
  saveError.value = null
  focusBefore = document.activeElement instanceof HTMLElement ? document.activeElement : null
  question.value = 'delete'
}

/** The question's Delete: deletes the row as saved and closes; the page offers Undo. */
async function confirmDelete(): Promise<void> {
  let id: UUID
  try {
    id = await dialog.remove()
  } catch {
    // The reason is in saveError, shown above the footer, which comes back with the focus.
    keepEditing()
    return
  }
  // A second press while it ran got the same answer: one delete, one close.
  if (closing.value) return
  closing.value = true
  emit('deleted', id)
  close()
}

// --- the journey offer ------------------------------------------------------------------------

const layout = useLayoutStore()
/**
 * The journey Not now was pressed for in this opening: another one getting under way meanwhile
 * (a sync) is offered, as it is marked offered as it comes.
 */
const offerDismissed = ref<ShortId | null>(null)
/** Why the last Join did not hold. */
const joinError = ref<string | null>(null)
/** The journey offered in the footer; not while the footer asks a question. */
const shownOffer = computed(() => {
  const journey = dialog.journeyOffer.value
  return journey === null || journey.id === offerDismissed.value || question.value !== null
    ? null
    : journey
})

/**
 * The line goes with the Button pressed: on the PC the focus goes back to the amount; on the
 * phone it is left alone, as an input focused there raises the keyboard uninvited.
 */
function afterOffer(): void {
  if (!phone.value) void nextTick(() => document.getElementById(INPUT_IDS.amount)?.focus())
}

/** Join: this device goes on the journey under way, so the journey and its currency fill in. */
async function join(journey: Tag): Promise<void> {
  joinError.value = null
  try {
    await layout.setOnJourney(true)
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e)
    joinError.value = `Could not join ${journey.name} on this device. ${reason}`
    return
  }
  afterOffer()
}

function dismissOffer(journey: Tag): void {
  offerDismissed.value = journey.id
  afterOffer()
}

// --- saving -----------------------------------------------------------------------------------

async function submit(): Promise<void> {
  if (closing.value || question.value !== null || draft.value === null || saving.value) return
  fields.value?.commit()
  submitted.value = true
  const refusal = block.value
  if (refusal !== null) {
    saveError.value = null
    if (refusal.inputId !== null) {
      await fields.value?.reveal?.(refusal.inputId)
      // Focused with its text selected, so what is typed next replaces it (a part's "78" → "80", not "7880").
      await revealRefusal(refusal.inputId)
    }
    return
  }
  try {
    await dialog.save()
  } catch {
    return // the reason is in saveError, shown above Save
  }
  closing.value = true
  emit('close')
}

// --- keys -------------------------------------------------------------------------------------

const NOT_ONE_LINE = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'radio',
  'range',
  'reset',
  'submit',
])
const isOneLineField = (target: EventTarget | null): boolean =>
  target instanceof HTMLInputElement && !NOT_ONE_LINE.has(target.type)
/**
 * A picker whose list is open, a popup's content (a date field's calendar, drawn outside the
 * dialog), or an amount holding text made of its derived value (`AmountInput`, which takes it
 * back): Escape is its own.
 */
const ownsEscape = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  (target.getAttribute('aria-expanded') === 'true' ||
    target.hasAttribute('data-escape-reverts') ||
    target.closest('.p-popover') !== null)

// Before the pickers see it: they prevent Escape whether their list is open or not, and the
// account picker stops it.
function onEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.isComposing || ownsEscape(event.target)) return
  event.preventDefault()
  if (question.value !== null) keepEditing()
  else requestClose()
}

/**
 * A plain field (`data-plain-enter`: the note) has no commit of its own, so the dialog keeps its
 * side of the two-step Enter: the text it held when it got the focus or was last confirmed.
 * Every other field decides from its own state (`AmountInput`, `useCommittedText`, the
 * currency, the pickers).
 */
const confirmedText = new WeakMap<HTMLInputElement, string>()
const isPlain = (target: EventTarget | null): target is HTMLInputElement =>
  target instanceof HTMLInputElement && target.hasAttribute('data-plain-enter')
function onFocusIn(event: FocusEvent): void {
  if (isPlain(event.target)) confirmedText.set(event.target, event.target.value)
}

/**
 * Enter confirms the focused field before it saves (Pavel, 2026-11-02): a field with something to
 * confirm (typed text, an open list, a search not picked) takes the first Enter and prevents it,
 * after the fields saw it; a plain field whose text changed is confirmed here. The next Enter,
 * with nothing to confirm, saves. Ctrl/⌘ + Enter commits everything and saves from anywhere.
 */
function onEnter(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.isComposing) return
  const target = event.target
  const changed =
    isPlain(target) && confirmedText.has(target) && target.value !== confirmedText.get(target)
  if (isPlain(target)) confirmedText.set(target, target.value)
  if (event.ctrlKey || event.metaKey) {
    event.preventDefault()
    void submit()
    return
  }
  if (!isOneLineField(target) || event.defaultPrevented) return
  event.preventDefault()
  if (!changed) void submit()
}

function listen(on: boolean): void {
  if (on) {
    document.addEventListener('keydown', onEscape, true)
    document.addEventListener('keydown', onEnter)
    document.addEventListener('focusin', onFocusIn, true)
  } else {
    document.removeEventListener('keydown', onEscape, true)
    document.removeEventListener('keydown', onEnter)
    document.removeEventListener('focusin', onFocusIn, true)
  }
}
watch(visible, listen, { immediate: true })
onBeforeUnmount(() => listen(false))

// --- each opening -----------------------------------------------------------------------------

/** An opening whose fields are not there yet: they come with the focus on the amount. */
let focusOnShow = false

watch(draft, (next, previous) => {
  if (next === null || previous !== null) return
  submitted.value = false
  closing.value = false
  question.value = null
  offerDismissed.value = null
  joinError.value = null
  unparsed.clear()
  pendingInputs.clear()
  focusOnShow = true
})

// The amount has the focus on open (the fields come once the draft is there); not after a layout
// swap, where a focused field on the phone would raise the keyboard uninvited.
watch(
  fields,
  (shown) => {
    if (shown === null || !focusOnShow) return
    focusOnShow = false
    document.getElementById(INPUT_IDS.amount)?.focus()
  },
  { flush: 'post' },
)

defineExpose({ hasChanges, askDiscard: requestClose })
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    dismissable-mask
    :closable="false"
    :close-on-escape="false"
    :draggable="false"
    :class="['w-[40rem] max-w-[calc(100vw-2rem)]', PC_TOP.root, PHONE_CLASSES]"
    :style="viewportVars"
    :pt="{
      mask: { class: PC_TOP.mask },
      root: { 'aria-labelledby': TITLE_ID },
      header: { class: PHONE_PADDING.header },
      content: { class: PHONE_PADDING.content },
      footer: { class: PHONE_PADDING.footer },
    }"
    @update:visible="(open: boolean) => open || requestClose()"
  >
    <template #header>
      <!-- The phone: ✕ at the top left, then the kind switch across the rest (UX1–2). -->
      <div :class="['flex w-full min-w-0 items-center gap-3', phone && 'flex-wrap']">
        <Button v-if="phone" v-bind="CLOSE_BUTTON" @click="requestClose" />
        <!-- Edit mode: when the row happened, under the title (UX18). -->
        <div :class="savedAt ? 'flex min-w-0 flex-col' : 'contents'">
          <h2 :id="TITLE_ID" :class="draft?.mode === 'new' ? 'sr-only' : 'text-lg font-medium'">
            {{ title }}
          </h2>
          <p v-if="savedAt" class="text-sm text-gray-500 dark:text-gray-400">{{ savedAt }}</p>
        </div>
        <SelectButton
          v-if="draft"
          :class="{ 'flex-1': phone }"
          :model-value="draft.kind"
          :options="KINDS"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          aria-label="Kind"
          :pt="phone ? { pcToggleButton: { root: { class: 'flex-1' } } } : undefined"
          @update:model-value="pickKind"
        />
        <Button v-if="!phone" v-bind="CLOSE_BUTTON" class="ml-auto" @click="requestClose" />
      </div>
    </template>

    <Message v-if="loadError" severity="error" :closable="false">{{ loadError }}</Message>
    <form v-else-if="draft && resolved" novalidate @submit.prevent="submit">
      <DialogFieldsPhone
        v-if="phone"
        ref="fields"
        :draft="draft"
        :resolved="resolved"
        :stored="stored"
        :block="shownBlock"
        :position="position"
        @change="dialog.change"
        @input-pending="onInputPending"
        @locate="dialog.position.request()"
      />
      <DialogFieldsPc
        v-else
        ref="fields"
        :draft="draft"
        :resolved="resolved"
        :stored="stored"
        :block="shownBlock"
        :position="position"
        @change="dialog.change"
        @input-pending="onInputPending"
        @locate="dialog.position.request()"
      />
    </form>

    <template #footer>
      <div class="flex w-full flex-col">
        <!-- The journey offer, one line above the reason line and Save (UX12). -->
        <JourneyOffer
          v-if="shownOffer"
          class="mb-2"
          :name="shownOffer.name"
          :error="joinError"
          @join="join(shownOffer)"
          @dismiss="dismissOffer(shownOffer)"
        />
        <div aria-live="polite">
          <p
            v-if="shownBlock"
            id="transaction-save-reason"
            class="mb-2 text-center text-sm text-red-600 md:text-right dark:text-red-400"
          >
            {{ shownBlock.reason }}
          </p>
        </div>
        <Message v-if="saveError" class="mb-2" severity="error" :closable="false">{{
          saveError
        }}</Message>
        <div v-if="loadError" class="flex justify-end">
          <Button type="button" label="Close" severity="secondary" @click="close" />
        </div>
        <FooterQuestion
          v-else-if="question === 'discard'"
          question="Discard your changes?"
          keep-label="Keep editing"
          confirm-label="Discard"
          @keep="keepEditing"
          @confirm="close"
        />
        <FooterQuestion
          v-else-if="question === 'delete'"
          question="Delete this transaction?"
          keep-label="Keep"
          confirm-label="Delete"
          confirm-severity="danger"
          @keep="keepEditing"
          @confirm="confirmDelete"
        />
        <div v-else class="flex items-center gap-2">
          <!-- Edit mode's Delete, at the left: icon only on the phone, beside Save. -->
          <Button
            v-if="draft?.mode === 'edit'"
            :id="DELETE_ID"
            type="button"
            icon="pi pi-trash"
            label="Delete"
            severity="danger"
            text
            class="min-w-12 shrink-0 self-stretch"
            aria-label="Delete this transaction"
            :pt="{ label: { class: 'hidden md:inline' } }"
            @click="askDelete"
          />
          <!-- Never disabled, not even while saving (a press then is ignored): a spinner says it. -->
          <!-- The phone: Save full width, where the thumb is (UX1); ✕ is the way out. -->
          <Button
            v-if="phone"
            type="button"
            label="Save"
            size="large"
            class="w-full"
            :icon="saving ? 'pi pi-spinner pi-spin' : undefined"
            :aria-busy="saving"
            @click="submit"
          />
          <template v-else>
            <span class="hidden text-sm text-gray-500 md:inline dark:text-gray-400"
              >Enter confirms, again saves · Esc closes</span
            >
            <div class="ml-auto flex gap-2">
              <Button
                type="button"
                label="Cancel"
                severity="secondary"
                text
                @click="requestClose"
              />
              <Button
                type="button"
                label="Save"
                :icon="saving ? 'pi pi-spinner pi-spin' : undefined"
                :aria-busy="saving"
                @click="submit"
              />
            </div>
          </template>
        </div>
      </div>
    </template>
  </Dialog>
</template>
