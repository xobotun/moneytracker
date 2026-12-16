<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, toRef, watch } from 'vue'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import Dialog from 'primevue/dialog'
import AccountEditDialog from '@/components/accounts/AccountEditDialog.vue'
import PdfCrop from '@/components/import/PdfCrop.vue'
import Message from 'primevue/message'
import SelectButton from 'primevue/selectbutton'
import FormRefusal from '@/components/FormRefusal.vue'
import CorrectionFields from '@/components/transactions/CorrectionFields.vue'
import { revealRefusal } from '@/components/refusedSave'
import { provideUnparsedTexts } from '@/components/unparsedTexts'
import { provideTypedHere } from './typedHere'
import { useIsPhone } from '@/composables/useIsPhone'
import { useToday } from '@/composables/useToday'
import { useVisualViewport } from '@/composables/useVisualViewport'
import { wallOf } from '@/db/LocalMoment'
import type { ImportDialogLine } from '@/views/useTransactionDialog'
import type { ShortId } from '@/db/shortId'
import type { Account, Tag } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { formatDayHeader } from '@/format/date'
import type { KeptEdit } from '@/import/types'
import type { KeepAlso } from '@/stores/importReview'
import { useLayoutStore } from '@/stores/layout'
import {
  createTag as draftCreateTag,
  setAccount,
  setRefund,
  setTag,
  switchKind,
  type TransactionDraft,
} from '@/transactions/draft'
import type { Side } from '@/money/split'
import { DELETED_ELSEWHERE } from '@/transactions/changedElsewhere'
import type { DialogKind, UrlDialogTarget } from '@/transactions/dialogUrl'
import { timeInputText } from '@/transactions/entryInput'
import type { TransactionKind } from '@/transactions/rowModel'
import { useTransactionDialog, type DialogTarget } from '@/views/useTransactionDialog'
import AccountPicker from './AccountPicker.vue'
import DialogFieldsPc from './DialogFieldsPc.vue'
import DialogFieldsPhone from './DialogFieldsPhone.vue'
import FooterQuestion from '@/components/FooterQuestion.vue'
import { countAsUnsavedWork } from '@/components/useDiscardGuard'
import JourneyOffer from './JourneyOffer.vue'
import RefundSwitch from './RefundSwitch.vue'
import { INPUT_IDS, blockedInputId, firstInOrder, type SaveBlock } from './inputIds'
import { CORRECTION_IDS, PICK_ACCOUNT, useCorrectionEntry } from './useCorrectionEntry'
import { provideOpenedFields, type DialogFields, type FieldsPosition } from './useDialogFields'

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
 * A new transaction's switch has a fourth kind, Correction (MTKR-313, ACCT-07.17; `?new=correction`):
 * the body is a balance correction's fields (`CorrectionFields`, the account picked first, as a
 * transaction's is pre-filled, or the statement's own, archived too) and Save writes a correction
 * through the corrections store, never a transaction (`useCorrectionEntry`). The transaction
 * draft waits underneath: switching back gives it the account, the moment and the note typed
 * there, and switching to Correction takes them from it. An edit and an imported line have three
 * kinds.
 *
 * Edit mode (§5, §9, UX18–19): titled "Edit transfer", the stored date and time under it, the kind
 * switch beside it; every value as saved (nothing derives in an edit draft). Delete, at the
 * footer's left, asks "Delete this transaction?" in the footer's place, Keep focused, so an Enter
 * pressed out of habit keeps it; Escape keeps it too. Delete there deletes, edits typed or not, and
 * closes with no "Discard your changes?"; the page offers Undo. A sync that changed the open row
 * on another device says so above Save, and Save writes what the dialog shows over it (TXN-12.8,
 * TXN-12.9); one that deleted it says so, Save refuses and Delete goes (TXN-12.10).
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
 * beside its buttons.
 *
 * An imported line opens as an edit draft of the transaction it would make (every field typed;
 * a guess that still stands is drawn derived, its source named under the field), titled "Edit
 * imported line" with its account and moment under the title and no Delete. In place of Save it
 * has "Keep for import" and "Save now"; Enter and Ctrl/⌘ + Enter keep (the safer one: nothing is
 * written). Under the fields: "Always use this for ..." (unticked, naming what it saves), then the bank's line (a file each when several are staged),
 * read-only; the other lines of the text follow what is kept by themselves, as guesses
 * (MATCH-14.12). "Discard your changes?" compares with the draft it
 * opened with. A Save now the page refused has kept the edit all the same (the import store keeps
 * it before it checks the line can be imported), so then closing loses nothing and asks nothing.
 */
const props = defineProps<{
  /** A draft's target, or a new correction (`{ mode: 'new', kind: 'correction' }`). */
  target: DialogTarget | UrlDialogTarget | null
  listAccountId: ShortId | null
  /** The one merchant and the one category the list is filtered to, offered in a new transaction (TXN-03.16, TXN-03.17). */
  listMerchantId?: ShortId | null
  listCategoryId?: ShortId | null
  /** Why the page refused the last Keep for import or Save now of an imported line; null when it did not. */
  refusal?: string | null
}>()
const emit = defineEmits<{
  close: []
  deleted: [id: UUID]
  kind: [kind: DialogKind]
  kept: [ref: string, edit: KeptEdit, also: KeepAlso]
  savedNow: [ref: string, edit: KeptEdit | null, also: KeepAlso]
}>()

/** A new balance correction is shown (MTKR-313): the draft waits underneath for a switch back. */
const correcting = computed(
  () => props.target?.mode === 'new' && props.target.kind === 'correction',
)
/**
 * The draft's target: a correction's is a new draft of the transaction kind last chosen (an
 * expense when the dialog opened on Correction), so switching to Correction and back keeps it.
 */
let lastKind: TransactionKind = 'expense'
const draftTarget = computed<DialogTarget | null>(() => {
  const t = props.target
  if (t === null) {
    lastKind = 'expense'
    return null
  }
  if (t.mode !== 'new') return t
  if (t.kind !== 'correction') {
    lastKind = t.kind
    return { mode: 'new', kind: t.kind }
  }
  return { mode: 'new', kind: lastKind }
})
const dialog = useTransactionDialog(
  draftTarget,
  toRef(props, 'listAccountId'),
  computed(() => ({
    merchant: props.listMerchantId ?? null,
    category: props.listCategoryId ?? null,
  })),
  correcting,
)
const { draft, resolved, stored, elsewhere, loadError, saving, saveError, spreadNote } = dialog
const correction = useCorrectionEntry(dialog, correcting, toRef(props, 'listAccountId'))
const {
  form: correctionForm,
  account: correctionAccount,
  unparsed: correctionUnparsed,
  submitted: correctionSubmitted,
  saving: correctionSaving,
} = correction

/** What the dialog says of a sync that changed or deleted the open row (TXN-12.8, TXN-12.10). */
const elsewhereText = computed(() => {
  if (elsewhere.value === 'changed') {
    return 'This transaction was changed on another device after you opened it. Saving your changes replaces that version with what you see here.'
  }
  if (elsewhere.value === 'deleted') {
    return `${DELETED_ELSEWHERE} It can no longer be saved; close to leave it deleted.`
  }
  return null
})

/** The line of the import's review the dialog edits; null for a transaction. */
const importLine = computed<ImportDialogLine | null>(() =>
  props.target?.mode === 'import' ? props.target.line : null,
)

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
 * the user). 2vh down and at most 96vh tall (MTKR-204: at 1280 × 800 the form needs about 730 px,
 * more than the 90vh it had), its fields scrolling inside beyond that. The mask's alignment is an inline style, hence the `!`.
 */
const PC_TOP = {
  mask: 'md:items-start!',
  root: 'md:mt-[2vh]! md:max-h-[96vh]!',
}
/** Tighter edges on the phone (2a), so the till case fits above the number pad at 520 px. */
const PHONE_PADDING = {
  header: 'max-md:px-4! max-md:pt-3! max-md:pb-2!',
  content: 'max-md:px-4! max-md:pb-2!',
  footer: 'max-md:px-4! max-md:pb-3!',
}

const KINDS: { label: string; value: DialogKind }[] = [
  { label: 'Expense', value: 'expense' },
  { label: 'Income', value: 'income' },
  { label: 'Transfer', value: 'transfer' },
  { label: 'Correction', value: 'correction' },
]
/**
 * The phone's switch: each kind its label's width and a share of the rest (never cut: a toggle
 * hides what overflows it), in a smaller type with less padding, so the four kinds of a new
 * transaction share the ✕'s row at 390 px; narrower, the switch takes a row of its own, whole
 * (MTKR-313).
 */
const PHONE_KINDS_PT = {
  pcToggleButton: {
    root: { class: 'flex-auto' },
    content: { class: 'px-1!' },
    label: { class: 'text-sm' },
  },
}
/** A new transaction offers all four; an edit and an imported line a transaction's three. */
const kindOptions = computed(() =>
  draft.value?.mode === 'new' && importLine.value === null
    ? KINDS
    : KINDS.filter((k) => k.value !== 'correction'),
)
/** The kind the switch shows: Correction while a correction is shown, else the draft's. */
const shownKind = computed<DialogKind | null>(() =>
  correcting.value ? 'correction' : (draft.value?.kind ?? null),
)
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
  if (importLine.value !== null) return 'Edit imported line'
  if (correcting.value) return 'New balance correction'
  return `${d.mode === 'new' ? 'New' : 'Edit'} ${d.kind}`
})
const { today } = useToday()
/**
 * Under an edit's title, when the row happened as saved (its wall clock; a zone other than the
 * device's is named by the When field): "Fri, 30 Oct, 09:12"; a date only, "Fri, 30 Oct". It does
 * not follow the date typed.
 */
const savedAt = computed(() => {
  const row = stored.value
  if (row === null || draft.value?.mode !== 'edit') return null
  const { day, time } = wallOf(row.transaction_at)
  const date = formatDayHeader(day, today.value)
  return row.transaction_at_source === 'date' ? date : `${date}, ${timeInputText(time)}`
})

/**
 * Under an imported line's title: its account, and when the bank's line says it happened (not the
 * time typed); a line with a date only, its day alone.
 */
const importedAt = computed(() => {
  const line = importLine.value
  if (line === null) return null
  const { day, time } = wallOf(line.input.transaction_at)
  const date = formatDayHeader(day, today.value)
  const when =
    line.input.transaction_at_source === 'date' ? date : `${date}, ${timeInputText(time)}`
  return `${line.accountLabel} · ${when}`
})

function pickKind(kind: DialogKind): void {
  if (draft.value === null || kind === shownKind.value) return
  // A field may move to another row (the account amount), or go: its typed text is committed
  // first, as for a layout swap.
  if (correcting.value) correctionFields.value?.commit()
  else fields.value?.commit()
  // Correction leaves the draft as it is, for a switch back (`useCorrectionEntry`).
  if (kind !== 'correction') dialog.change((d, ctx) => switchKind(d, kind, ctx))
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
/** The correction's fields, while Correction is chosen. */
const correctionFields = ref<{ commit(): void } | null>(null)
// A phone turned wide (or a window narrowed) swaps the layouts, and the inputs going away get no
// blur: the outgoing layout commits its typed text first, while its refs are still there.
watch(phone, () => fields.value?.commit(), { flush: 'sync' })
/**
 * Fields whose text does not parse, by input id: the text and the reason. The fields keep them
 * here, not in themselves, so a field that comes back (a layout swap, the account amount moving
 * to another account's row on a kind switch) shows its text again and Save still refuses it.
 */
const unparsed = provideUnparsedTexts()
/** Part amounts typed in this opening, which the split editor shows as typed, across layout swaps. */
const typedHere = provideTypedHere()
/** What "+ Merchant" and a transfer's "More fields" opened in this opening, across layout swaps. */
const openedFields = provideOpenedFields()
/**
 * An income's refund switch shows once a merchant is in the form ("+ Merchant" pressed, or one
 * held), or when the row holds the switch already (stored, or typed before a kind switch):
 * MTKR-314, TXN-03.24.
 */
const refundShown = computed(
  () =>
    draft.value?.kind === 'income' &&
    !correcting.value &&
    (openedFields.merchant ||
      openedFields.refund ||
      resolved.value?.merchant.value != null ||
      draft.value.refund !== null),
)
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
/** The footer's reason line: the correction's while it is shown, else the transaction's. */
const footerReason = computed(() =>
  correcting.value
    ? correctionSubmitted.value
      ? (correction.block.value?.reason ?? null)
      : null
    : (shownBlock.value?.reason ?? null),
)

// --- closing ----------------------------------------------------------------------------------

/** Saved, deleted or discarded: nothing left to lose, so nothing asks again. */
const closing = ref(false)
const hasChanges = computed(
  () =>
    !closing.value &&
    (dialog.hasChanges.value ||
      unparsed.byId.size > 0 ||
      pendingInputs.size > 0 ||
      correction.changed.value),
)
// What the new version's Reload, here or in another tab, must not throw away (APP-05.7, APP-05.8).
countAsUnsavedWork(() => hasChanges.value)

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
  // A Keep for import or Save now is with the page: what was sent is not lost by closing, and
  // what the page says next (closing it, or a refusal) decides.
  if (sending.value !== null) return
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
        : document.getElementById(
            asked === 'delete'
              ? DELETE_ID
              : correcting.value
                ? CORRECTION_IDS.amount
                : INPUT_IDS.amount,
          )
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
// The device marks a journey offered once its line is shown, not while a question stands in for it.
watch(
  () => shownOffer.value?.id ?? null,
  (id) => {
    if (id !== null) dialog.noteOfferShown(id)
  },
  { immediate: true },
)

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

/**
 * Save while Correction is chosen: what is typed is committed, then the first refusal (the
 * account, the amount, a date or time that does not parse) is focused and said; else the
 * correction is written and the dialog closes.
 */
async function submitCorrection(): Promise<void> {
  if (closing.value || question.value !== null || correctionSaving.value) return
  correctionFields.value?.commit()
  correctionSubmitted.value = true
  const refused = correction.block.value
  if (refused !== null) {
    saveError.value = null
    await revealRefusal(refused.inputId)
    return
  }
  saveError.value = null
  try {
    await correction.save()
  } catch (e) {
    saveError.value = `Could not save the correction. ${e instanceof Error ? e.message : String(e)}`
    return
  }
  closing.value = true
  emit('close')
}

async function submit(): Promise<void> {
  // Enter, Ctrl/⌘ + Enter and the form's submit keep an imported line: nothing is written.
  if (importLine.value !== null) return sendImport('kept')
  if (correcting.value) return submitCorrection()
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

// --- an imported line ---------------------------------------------------------------------------

/**
 * How many other lines of the text would follow the edit the draft makes now (MATCH-14.18): 0
 * while it gives them nothing to follow, or is blocked.
 */
const followCount = ref(0)
/** What an "Always" rule would give for the edit the draft makes now: names, null for none (STAGE-04.9). */
const ruleGives = ref<{ merchant: string | null; category: string | null }>({
  merchant: null,
  category: null,
})
/** The "Always" box's label, naming what it saves (STAGE-04.15); null while the rule has nothing to give. */
const ruleLabel = computed(() => {
  const line = importLine.value
  const { merchant, category } = ruleGives.value
  if (line === null || (merchant === null && category === null)) return null
  const gives = [
    merchant === null ? null : `the merchant ${merchant}`,
    category === null ? null : `the category ${category}`,
  ]
    .filter((x) => x !== null)
    .join(' and ')
  return `Always give lines reading “${line.textLabel}” ${gives} (a rule for every account, ahead of the guesses)`
})
let followToken = 0
watch(
  [draft, importLine],
  async () => {
    const line = importLine.value
    const at = ++followToken
    if (line === null || draft.value === null) {
      followCount.value = 0
      ruleGives.value = { merchant: null, category: null }
      return
    }
    let n = 0
    try {
      const kept = await dialog.keep()
      n = line.followers?.(kept) ?? 0
      if (at === followToken)
        ruleGives.value = line.ruleNames?.(kept) ?? { merchant: null, category: null }
    } catch {
      n = 0 // blocked for now: nothing to follow; the rule's label keeps what it said
    }
    if (at === followToken) followCount.value = n
  },
  { immediate: true },
)
const followWords = computed(
  () =>
    `${followCount.value} other ${followCount.value === 1 ? 'line' : 'lines'} of this text will follow`,
)

/** "Always use this for ...": a text rule, unticked. */
const always = ref(false)
/** "Never learn from this": an exception the guesses never learn from (STAGE-04.18), unticked. */
const exception = ref(false)
/** The mark the line already holds (a kept edit's), which the box opens on. */
const exceptionStored = computed(() => importLine.value?.exception === true)
// A rule and an exception contradict: ticking one unticks the other.
watch(always, (on) => {
  if (on) exception.value = false
})
watch(exception, (on) => {
  if (on) always.value = false
})
/** A Keep for import or Save now is with the page; it answers by closing the dialog or by `refusal`. */
const sending = ref<'kept' | 'savedNow' | null>(null)

/** The bank's line, read-only; under Hide amounts only a note, as it holds the amount and balance. */
const rawText = computed(() =>
  layout.hideAmounts ? 'Hidden while Hide amounts is on.' : (importLine.value?.raw ?? ''),
)

/** The bank's line's sources in one list, or on a transfer under "Money out · <part>" and "Money in · <part>" (STAGE-04.17). */
const sourceGroups = computed(() => {
  const sources = importLine.value?.sources ?? []
  const groups: { heading: string; sources: typeof sources }[] = []
  for (const source of sources) {
    const heading =
      source.side == null
        ? ''
        : `${source.side === 'out' ? 'Money out' : 'Money in'} · ${source.part ?? ''}`
    const same = groups.find((g) => g.heading === heading)
    if (same === undefined) groups.push({ heading, sources: [source] })
    else same.sources.push(source)
  }
  return groups
})

/** The merchant the line's text names, made with the transaction while ticked: a new tag in the draft. */
const createdMerchant = computed(() => {
  const name = importLine.value?.newMerchant ?? null
  const d = draft.value
  if (name === null || d === null) return null
  return d.newTags.find((t) => t.kind === 'merchant' && t.name === name) ?? null
})
const merchantOffer = computed(() => {
  const name = importLine.value?.newMerchant ?? null
  const r = resolved.value
  if (name === null || r === null) return null
  const ticked = createdMerchant.value !== null && r.merchant.value === createdMerchant.value.id
  // Offered while the merchant is empty; a merchant picked instead of it takes the offer away.
  return ticked || r.merchant.value === null ? { name, ticked } : null
})

async function toggleCreateMerchant(on: boolean): Promise<void> {
  const name = importLine.value?.newMerchant ?? null
  if (name === null) return
  if (!on) {
    dialog.change((d) => setTag(d, 'merchant', null))
    return
  }
  // One merchant per name: the one the import staged for it, else one another kept edit makes
  // (two lines ticking "Create merchant" for the same text make one), else a new one.
  const wanted = name.trim().toLowerCase()
  const same = (t: { kind: string; name: string }) =>
    t.kind === 'merchant' && t.name.trim().toLowerCase() === wanted
  const { useImportStore } = await import('@/stores/importReview')
  const store = useImportStore()
  const staged = store.newTags.find(same)
  const keptElsewhere = store.staged
    .flatMap((l) => l.choice?.edit?.newTags ?? [])
    .find((t) => same(t.input))
  const found = staged
    ? { id: staged.id, kind: staged.kind, name: staged.name }
    : keptElsewhere
      ? { id: keptElsewhere.id, kind: 'merchant' as const, name: keptElsewhere.input.name }
      : null
  if (found !== null) {
    dialog.adoptTag(found, staged !== undefined)
    dialog.change((d) => setTag(d, 'merchant', found.id))
    return
  }
  dialog.change((d) => {
    const made = d.newTags.find(same)
    if (made) return setTag(d, 'merchant', made.id)
    const created = draftCreateTag(d, 'merchant', name)
    return setTag(created.draft, 'merchant', created.id)
  })
}

/**
 * Keep for import or Save now: the same refusals as a Save (a field's text, then what the draft
 * misses), then the edit goes up with what to do besides. The page closes the dialog once the
 * store took it, or hands the reason back as `refusal`.
 */
async function sendImport(action: 'kept' | 'savedNow'): Promise<void> {
  const line = importLine.value
  if (line === null || closing.value || question.value !== null || draft.value === null) return
  if (sending.value !== null) return
  fields.value?.commit()
  submitted.value = true
  const refused = block.value
  if (refused !== null) {
    saveError.value = null
    if (refused.inputId !== null) {
      await fields.value?.reveal?.(refused.inputId)
      await revealRefusal(refused.inputId)
    }
    return
  }
  // Nothing changed and no rule asked for: nothing to keep (and Enter on an untouched line must not
  // turn its review line into something else).
  const exceptionAsked = exception.value || exception.value !== exceptionStored.value
  if (action === 'kept' && !hasChanges.value && !always.value && !exceptionAsked) {
    close()
    return
  }
  // An untouched Save now goes in as the line's own proposal: no edit is kept (the review would
  // show the line as its own transaction, whatever it was proposed as). A rule asked for needs one.
  let edit: KeptEdit | null = null
  if (action === 'kept' || hasChanges.value || always.value || exceptionAsked) {
    try {
      edit = await dialog.keep()
      // The mark is written only when ticked, or to clear one the line held.
      if (exceptionAsked) edit = { ...edit, exception: exception.value }
    } catch (e) {
      saveError.value = e instanceof Error ? e.message : String(e)
      return
    }
  }
  saveError.value = null
  const sentDraft = draft.value
  sending.value = action
  sent = { edit, draft: sentDraft }
  const also: KeepAlso = { always: always.value && ruleLabel.value !== null }
  if (action === 'kept') emit('kept', line.ref, edit!, also)
  else emit('savedNow', line.ref, edit, also)
}

/** What was last sent to the page: the edit, and the draft it was made from. */
let sent: { edit: KeptEdit | null; draft: TransactionDraft } | null = null

/** Key order and database round trips aside, the same edit. */
function sameEdit(a: unknown, b: unknown): boolean {
  const plain = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(plain)
      : v !== null && typeof v === 'object'
        ? Object.fromEntries(
            Object.entries(v as Record<string, unknown>)
              .filter(([, x]) => x !== undefined)
              .sort(([x], [y]) => (x < y ? -1 : 1))
              .map(([k, x]) => [k, plain(x)]),
          )
        : v
  return JSON.stringify(plain(a)) === JSON.stringify(plain(b))
}

// The page answered with a reason: nothing was imported, the dialog stays. The page clears the
// reason at the start of every try, and that clearing is no answer. Whether the edit was kept all
// the same is the staging's to say (a Save now keeps it before it checks the line can go in): when
// the staged edit is the one sent, closing loses nothing of what was sent, so the baseline is the
// draft as sent (anything typed since still counts).
watch(
  () => props.refusal,
  async (reason) => {
    if (!reason) return
    const was = sending.value
    sending.value = null
    const line = importLine.value
    const mine = sent
    if (was !== 'savedNow' || line === null || mine === null || mine.edit === null) return
    const { useImportStore } = await import('@/stores/importReview')
    const staged = useImportStore().staged.find((l) => l.ref === line.ref)?.choice?.edit
    // What the store notes beside the edit (`follows`) is not the dialog's.
    if (staged !== undefined && sameEdit({ ...staged, follows: undefined }, mine.edit))
      dialog.markKept(mine.draft)
  },
)

// --- an account made from the list (TXN-03.14) -------------------------------------------------

/** The side (or the correction) whose empty list asked for a new account while the account dialog is open; null when it is shut. */
const addingAccountFor = ref<Side | 'correction' | null>(null)
const addingAccount = computed({
  get: () => addingAccountFor.value !== null,
  set: (open: boolean) => {
    if (!open) addingAccountFor.value = null
  },
})
function startAddingAccount(side: Side | 'correction'): void {
  addingAccountFor.value = side
}
/** The account just saved goes in as the pick; the rest of the draft is as it was. */
function onAccountAdded(account: Account): void {
  const side = addingAccountFor.value
  if (side === 'correction') correction.pickAccount(account.id)
  else if (side !== null) dialog.change((d) => setAccount(d, side, account.id))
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
// account picker stops it. One already prevented is skipped: for a closed select the app-wide
// listener (`installSelectEscape`, APP-08.5) prevents it and sends a fresh Escape, which this
// heard first; heard twice, the second would answer the question the first asked. That listener
// is installed at the app's start (`startAppWide`), before this one, added when the dialog opens,
// so it always runs first on the same capture-phase document.
function onEscape(event: KeyboardEvent): void {
  if (addingAccount.value) return // the account dialog's own
  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
  if (ownsEscape(event.target)) return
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
  if (addingAccount.value) return // the account dialog's own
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
  always.value = false
  exception.value = exceptionStored.value
  sending.value = null
  unparsed.clear()
  typedHere.clear()
  pendingInputs.clear()
  openedFields.merchant = false
  openedFields.more = false
  openedFields.refund = false
  focusOnShow = true
})
// A new transfer asks for the position only once "More fields" are open, by the Button or by
// themselves (MTKR-314, TXN-08.13); asked once, so a kind switch never asks again.
watch(
  () =>
    openedFields.more &&
    !correcting.value &&
    draft.value?.mode === 'new' &&
    draft.value.kind === 'transfer',
  (askNow) => {
    if (askNow && dialog.position.status.value === 'idle') dialog.position.request()
  },
  { immediate: true },
)
// Once shown it stays for the opening: unticking Refund on a row whose switch matches its
// category's answer stores null again, and the checkbox must not vanish under the click.
watch(refundShown, (shown) => {
  if (shown) openedFields.refund = true
})

// The amount has the focus on open (the fields come once the draft is there); not after a layout
// swap, where a focused field on the phone would raise the keyboard uninvited. A dialog opened on
// Correction focuses its amount, "I have".
watch(
  [fields, correctionFields],
  ([shown, correctionShown]) => {
    if ((shown === null && correctionShown === null) || !focusOnShow) return
    focusOnShow = false
    document.getElementById(shown !== null ? INPUT_IDS.amount : CORRECTION_IDS.amount)?.focus()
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
        <div :class="savedAt || importedAt ? 'flex min-w-0 flex-col' : 'contents'">
          <h2 :id="TITLE_ID" :class="draft?.mode === 'new' ? 'sr-only' : 'text-lg font-medium'">
            {{ title }}
          </h2>
          <p v-if="savedAt" class="text-sm text-gray-500 dark:text-gray-400">{{ savedAt }}</p>
          <p v-if="importedAt" data-imported-at class="text-sm text-gray-500 dark:text-gray-400">
            {{ importedAt }}
          </p>
          <p
            v-if="importLine?.hints.when"
            data-hint="when"
            class="text-sm text-gray-500 dark:text-gray-400"
          >
            {{ importLine.hints.when.text }}
          </p>
        </div>
        <SelectButton
          v-if="draft"
          :class="{ 'flex-1': phone }"
          :model-value="shownKind"
          :options="kindOptions"
          option-label="label"
          option-value="value"
          :allow-empty="false"
          aria-label="Kind"
          :pt="phone ? PHONE_KINDS_PT : undefined"
          @update:model-value="pickKind"
        />
        <Button v-if="!phone" v-bind="CLOSE_BUTTON" class="ml-auto" @click="requestClose" />
      </div>
    </template>

    <Message v-if="loadError" severity="error" :closable="false">{{ loadError }}</Message>
    <form v-else-if="draft && resolved" novalidate @submit.prevent="submit">
      <!-- Correction: a balance correction's fields, its account picked first (MTKR-313). -->
      <CorrectionFields
        v-if="correcting"
        ref="correctionFields"
        :form="correctionForm"
        :account-id="correctionAccount.value"
        :correction="null"
        :now="dialog.openedAt.value"
        :submitted="correctionSubmitted"
        :unparsed="correctionUnparsed"
        @change="correction.change"
        @unparsed="correction.onUnparsed"
      >
        <template #account>
          <div class="flex flex-col gap-1" data-correction-account>
            <label
              :id="`${CORRECTION_IDS.account}-label`"
              :for="CORRECTION_IDS.account"
              class="text-sm font-medium"
              >Account</label
            >
            <AccountPicker
              variant="field"
              :model-value="correctionAccount.value"
              :input-id="CORRECTION_IDS.account"
              :labelledby="`${CORRECTION_IDS.account}-label`"
              :describedby="
                correctionSubmitted && correctionAccount.value === null
                  ? `${CORRECTION_IDS.account}-error`
                  : undefined
              "
              :source="correctionAccount.source"
              :invalid="correctionSubmitted && correctionAccount.value === null"
              can-add
              @add="startAddingAccount('correction')"
              @update:model-value="correction.pickAccount"
            />
            <small
              v-if="correctionSubmitted && correctionAccount.value === null"
              :id="`${CORRECTION_IDS.account}-error`"
              class="text-sm text-red-600 dark:text-red-400"
              >{{ PICK_ACCOUNT }}</small
            >
            <small class="text-sm text-gray-500 dark:text-gray-400"
              >Type what it holds; the app works out the difference.</small
            >
          </div>
        </template>
      </CorrectionFields>
      <DialogFieldsPhone
        v-else-if="phone"
        ref="fields"
        :draft="draft"
        :resolved="resolved"
        :stored="stored"
        :block="shownBlock"
        :position="position"
        :hints="importLine?.hints"
        :merchant-offer="merchantOffer"
        @create-merchant="toggleCreateMerchant"
        @add-account="startAddingAccount"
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
        :hints="importLine?.hints"
        :merchant-offer="merchantOffer"
        @create-merchant="toggleCreateMerchant"
        @add-account="startAddingAccount"
        @change="dialog.change"
        @input-pending="onInputPending"
        @locate="dialog.position.request()"
      />
      <!-- On the PC it stands in the field column (the 6rem label column and its 1rem gap). -->
      <RefundSwitch
        v-if="refundShown"
        :class="phone ? '' : 'ml-28'"
        :refund="resolved.refund"
        @toggle="(on) => dialog.change((d) => setRefund(d, on, resolved!.refund.byCategory))"
      />
    </form>

    <!-- Teleported to the body by its Dialog, over this one. -->
    <AccountEditDialog
      v-if="draft && resolved"
      v-model:visible="addingAccount"
      :account="null"
      @saved="onAccountAdded"
    />

    <!-- An imported line: what Keep for import and Save now do besides, and the bank's own line. -->
    <div
      v-if="importLine && draft && !loadError"
      class="mt-4 flex flex-col gap-3 border-t border-gray-200 pt-3 dark:border-gray-700"
      data-import-extras
    >
      <h3
        data-import-divider
        class="text-xs font-medium tracking-wide text-gray-500 uppercase dark:text-gray-400"
      >
        From the import
      </h3>
      <p
        v-if="followCount > 0"
        data-import-followers
        class="text-sm text-gray-500 dark:text-gray-400"
      >
        {{ followWords }}
      </p>
      <div class="flex flex-col gap-1">
        <div class="flex items-start gap-2">
          <Checkbox
            v-model="always"
            input-id="import-always"
            binary
            :disabled="ruleLabel === null"
            :pt="{
              input: { 'aria-describedby': ruleLabel === null ? 'import-always-why' : undefined },
            }"
          />
          <label for="import-always" class="min-w-0 text-sm break-words">{{
            ruleLabel ??
            `Always give lines reading “${importLine.textLabel}” a merchant or a category`
          }}</label>
        </div>
        <p
          v-if="ruleLabel === null"
          id="import-always-why"
          data-always-why
          class="ml-7 text-sm text-gray-500 dark:text-gray-400"
        >
          Pick a merchant or a category to make a rule
        </p>
      </div>
      <div class="flex items-start gap-2">
        <Checkbox v-model="exception" input-id="import-exception" binary />
        <label for="import-exception" class="min-w-0 text-sm break-words"
          >Never learn from this: it is an exception (it stays out of future guesses)</label
        >
      </div>
      <div class="flex flex-col gap-1">
        <span class="text-sm text-gray-600 dark:text-gray-300">The bank's line</span>
        <template v-if="importLine.sources && importLine.sources.length > 0">
          <div
            v-for="group in sourceGroups"
            :key="group.heading"
            data-source-group
            class="flex flex-col gap-2"
          >
            <span
              v-if="group.heading !== ''"
              data-source-heading
              class="text-xs font-medium text-gray-600 dark:text-gray-300"
              >{{ group.heading }}</span
            >
            <div
              v-for="(source, i) in group.sources"
              :key="i"
              data-raw-source
              class="flex flex-col gap-1"
            >
              <span
                :title="source.title"
                class="text-xs break-words text-gray-500 dark:text-gray-400"
                >{{ source.file }}</span
              >
              <p
                data-raw-line
                class="rounded-md border border-gray-200 bg-gray-50 p-2 font-mono text-xs break-words whitespace-pre-wrap text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
              >
                {{ layout.hideAmounts ? 'Hidden while Hide amounts is on.' : source.raw }}
              </p>
              <!-- An image of the statement shows its amounts: none while Hide amounts is on. -->
              <PdfCrop
                v-if="source.crop && !layout.hideAmounts"
                :file-id="source.crop.fileId"
                :area="source.crop.area"
                :alt="source.raw"
              />
            </div>
          </div>
        </template>
        <p
          v-else
          data-raw-line
          class="rounded-md border border-gray-200 bg-gray-50 p-2 font-mono text-xs break-words whitespace-pre-wrap text-gray-600 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
        >
          {{ rawText }}
        </p>
        <!-- An image of the statement shows its amounts: none while Hide amounts is on. -->
        <PdfCrop
          v-if="!importLine.sources?.length && importLine.crop && !layout.hideAmounts"
          :file-id="importLine.crop.fileId"
          :area="importLine.crop.area"
          :alt="importLine.raw"
        />
      </div>
    </div>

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
        <!-- A changed amount of a spread purchase: the moves keep the old one (PILE-08.9). -->
        <div role="status" aria-live="polite">
          <!-- A sync changed or deleted the open row (TXN-12.8, TXN-12.10). -->
          <Message
            v-if="elsewhereText"
            class="mb-2"
            data-elsewhere
            :severity="elsewhere === 'deleted' ? 'error' : 'warn'"
            :closable="false"
            >{{ elsewhereText }}</Message
          >
          <p
            v-if="spreadNote"
            data-spread-note
            class="mb-2 text-sm text-amber-700 dark:text-amber-400"
          >
            {{ spreadNote }}
          </p>
        </div>
        <div aria-live="polite">
          <p
            v-if="footerReason"
            id="transaction-save-reason"
            class="mb-2 text-center text-sm text-red-600 md:text-right dark:text-red-400"
          >
            {{ footerReason }}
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
            v-if="draft?.mode === 'edit' && !importLine && elsewhere !== 'deleted'"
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
          <!-- An imported line: two primary Buttons, the note under them says what each does. -->
          <div v-if="importLine" class="flex w-full flex-col gap-2">
            <div class="flex flex-wrap items-center gap-2 md:justify-end">
              <FormRefusal :text="refusal ?? null" :own-row="phone" />
              <div class="flex w-full gap-2 md:w-auto">
                <Button
                  v-if="!phone"
                  type="button"
                  label="Cancel"
                  severity="secondary"
                  text
                  @click="requestClose"
                />
                <Button
                  type="button"
                  label="Keep for import"
                  :size="phone ? 'large' : undefined"
                  :class="phone && 'flex-1'"
                  :icon="sending === 'kept' ? 'pi pi-spinner pi-spin' : undefined"
                  :aria-busy="sending === 'kept'"
                  @click="sendImport('kept')"
                />
                <Button
                  type="button"
                  label="Save now"
                  :size="phone ? 'large' : undefined"
                  :class="phone && 'flex-1'"
                  :icon="sending === 'savedNow' ? 'pi pi-spinner pi-spin' : undefined"
                  :aria-busy="sending === 'savedNow'"
                  @click="sendImport('savedNow')"
                />
              </div>
            </div>
            <p class="text-sm text-gray-500 md:text-right dark:text-gray-400" data-import-note>
              “Keep for import” waits for Import on the page; “Save now” imports this line at once
            </p>
          </div>
          <!-- Never disabled, not even while saving (a press then is ignored): a spinner says it. -->
          <!-- The phone: Save full width, where the thumb is (UX1); ✕ is the way out. -->
          <Button
            v-else-if="phone"
            type="button"
            label="Save"
            size="large"
            class="w-full"
            :icon="saving || correctionSaving ? 'pi pi-spinner pi-spin' : undefined"
            :aria-busy="saving || correctionSaving"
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
                :icon="saving || correctionSaving ? 'pi pi-spinner pi-spin' : undefined"
                :aria-busy="saving || correctionSaving"
                @click="submit"
              />
            </div>
          </template>
        </div>
      </div>
    </template>
  </Dialog>
</template>
