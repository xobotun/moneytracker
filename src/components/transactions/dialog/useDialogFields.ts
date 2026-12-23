// What the dialog's two layouts share (DialogFieldsPc.vue, 2d; DialogFieldsPhone.vue, 2a): how a
// field reads the draft and the refused Save, and the edits it sends up. Each helper lives here
// once, so a field added to both layouts (Tasks 13–17) cannot drift between them; what differs
// (labels, chips, the order on screen) stays in the layout.
import { computed, inject, nextTick, provide, reactive, ref, watch, type InjectionKey } from 'vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { PositionStatus } from '@/composables/useGeolocation'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { TagKind, Transaction } from '@/db/types'
import type { Side } from '@/money/split'
import {
  createTag,
  resetPriceCurrency,
  setAccount,
  setDescription,
  setPriceCurrency,
  setTag,
  setTags,
  typeAmount,
  type DraftTagField,
  type ResolvedDraft,
  type TransactionDraft,
} from '@/transactions/draft'
import { autoNoteText } from '@/transactions/autoNote'
import { mainSide, other, sameAmount } from '@/transactions/draftAmounts'
import { startSplit } from '@/transactions/draftSplit'
import type { Nearby } from '@/transactions/placeMatch'
import type { ImportHints } from '@/views/useTransactionDialog'
import { unparsedTextsAround } from '@/components/unparsedTexts'
import { INPUT_IDS, accountInputId, type SaveBlock } from './inputIds'
import { NOTE_MAX_HEIGHT } from './noteField'

/** This opening's position as the fields show it: `useTransactionDialog`'s `position`, read. */
export interface FieldsPosition {
  status: PositionStatus
  /** The fix's accuracy in metres; null without a fix. */
  accuracy: number | null
  /** The places offered under the Place field. */
  nearby: readonly Nearby[]
  /** The places around the fix could not be looked up: nothing is known about them. */
  lookupFailed: boolean
  /** The fix itself (merchant distances, TXN-07.17); left out where there is none. */
  fix?: { lat: number; lon: number } | null
}

/** No position asked for (an edit; an income before its Place field opens). */
export const NO_POSITION: FieldsPosition = {
  status: 'idle',
  accuracy: null,
  nearby: [],
  lookupFailed: false,
}

/** The props both layouts take. */
export interface DialogFieldsProps {
  draft: TransactionDraft
  resolved: ResolvedDraft
  stored: Transaction | null
  block: SaveBlock | null
  /** Left out: no position asked for (`NO_POSITION`). */
  position?: FieldsPosition
  /** An imported line: what each field says about where its value came from, shown under it. */
  hints?: ImportHints
  /** An imported line: `Create merchant "<name>"` offered under the merchant field, and whether it is ticked. */
  merchantOffer?: { name: string; ticked: boolean } | null
}

/**
 * What the dialog asks of its fields, the PC's and the phone's alike: `commit` commits the text
 * typed and not committed yet (Save reads the draft right after, and so do a switch between the
 * layouts and a kind switch); `reveal` shows the input a refused Save is about to focus (the phone
 * opens the chip's field that holds it; on the PC every field is open).
 */
export interface DialogFields {
  commit(): void
  reveal?(inputId: string): Promise<void>
}

type Edit = (d: TransactionDraft) => TransactionDraft

/**
 * What a Button opened in this opening of the dialog, whichever layout shows it (a phone turned
 * wide keeps it): "+ Merchant" (an income's merchant field), and a transfer's "More fields"
 * (Merchant, Category and Place, MTKR-314). The dialog provides one per opening
 * (`provideOpenedFields`) and reads `merchant` for the refund switch (TXN-03.24).
 */
export interface OpenedFields {
  merchant: boolean
  more: boolean
  /** The refund switch showed in this opening: it stays, though unticking may store null again. */
  refund: boolean
}
const OPENED_FIELDS: InjectionKey<OpenedFields> = Symbol('openedFields')

/** The dialog's record of what was opened, for its fields; it clears it for each opening. */
export function provideOpenedFields(): OpenedFields {
  const opened = reactive<OpenedFields>({ merchant: false, more: false, refund: false })
  provide(OPENED_FIELDS, opened)
  return opened
}

/** The inputs a transfer keeps under "More fields": Merchant, Category (or its split's parts) and Place. */
export function inMoreFields(inputId: string): boolean {
  return (
    inputId === INPUT_IDS.merchant ||
    inputId === INPUT_IDS.category ||
    inputId === INPUT_IDS.place ||
    inputId.startsWith(`${INPUT_IDS.parts}-`)
  )
}

/** A faint − or + before the amount, from the kind (UX3); none for a transfer. */
export const SIGNS = { expense: '−', income: '+', transfer: '' } as const
export const ACCOUNT_LABELS: Record<Side, string> = { from: 'From', to: 'To' }

/**
 * The Split Button beside the category (§6.5): its label shows from `md` up, so always on the
 * PC and never on the phone.
 */
export const SPLIT_BUTTON = {
  id: 'transaction-split',
  type: 'button',
  icon: 'pi pi-sitemap',
  label: 'Split',
  text: true,
  severity: 'secondary',
  'aria-label': 'Split the category',
  pt: { label: { class: 'hidden md:inline' } },
} as const

/**
 * A transfer's "More fields" (MTKR-314, TXN-03.23): opens Merchant, Category and Place, which its
 * accessible name lists; it goes once they show. Its label shows on every width, as "+ Merchant"'s.
 */
export const MORE_FIELDS_BUTTON = {
  id: 'transaction-more-fields',
  type: 'button',
  icon: 'pi pi-chevron-down',
  label: 'More fields',
  text: true,
  size: 'small',
  severity: 'secondary',
  'aria-label': 'More fields: merchant, category and place',
} as const

/**
 * The Auto note's field (edit mode): what an import read, read-only but focusable, so its text can
 * be selected and copied; faint like a derived value, its source in the title. Each layout gives
 * it its label.
 */
export const AUTO_NOTE_FIELD = {
  id: INPUT_IDS.autoNote,
  readonly: true,
  autoResize: true,
  rows: 1,
  fluid: true,
  class: DERIVED_CLASS,
  title: 'Read by an import · read-only',
} as const

/**
 * Whether the second amount shows: with two currencies, and whenever the sides differ (a fee in
 * one currency, 100.00 € → 99.50 €, must reopen as saved). A split's parts follow it.
 */
export function showsSecond(r: ResolvedDraft): boolean {
  return r.twoCurrencies || !sameAmount(r.amount.from.value, r.amount.to.value)
}

/**
 * How a refused Save (`block()`) shows at an input: `marked` when it keeps Save from writing,
 * with `reasonAt` said under it unless the input says it itself, tied by `reasonId`.
 */
export function saveBlockAt(block: () => SaveBlock | null) {
  /** Whether `inputId` is the one keeping Save from writing. */
  const marked = (inputId: string) => block()?.inputId === inputId
  /** The reason said under `inputId`, unless the input says it itself. */
  const reasonAt = (inputId: string) => {
    const at = block()
    return at?.inputId === inputId && !at.own ? at.reason : null
  }
  /** The id of the reason under `inputId`, while one shows, for its `aria-describedby`. */
  const reasonId = (inputId: string) => (reasonAt(inputId) ? `${inputId}-error` : undefined)
  return { marked, reasonAt, reasonId }
}

const KIND_OF: Record<DraftTagField, TagKind> = {
  category: 'category',
  merchant: 'merchant',
  place: 'location',
  journey: 'journey',
}

/** The edit that puts a tag typed by name into `field`; the tag is created on Save (§7). */
export const createdIn =
  (field: DraftTagField, name: string): Edit =>
  (d) => {
    const made = createTag(d, KIND_OF[field], name)
    return setTag(made.draft, field, made.id)
  }

/** Something whose typed text can be committed at once (an amount, the currency). */
interface Committable {
  commit(): void
}

/** The second amount (`AccountAmount`): `open()` turns the phone's dashed Button into the field. */
interface SecondAmountField extends Committable {
  open(): Promise<void>
}

/**
 * The shared part of a layout's fields over `props`; `change` sends an edit up. The refs
 * `amountField`, `secondField`, `currencyField`, `splitField`, `whenField` and `overrideField` are
 * the layout's template refs (by those names), which `commit()` commits.
 */
export function useDialogFields(
  props: DialogFieldsProps,
  change: (edit: Edit) => void,
  /** What the layout emits besides `change`: a field's pending text, and the Place field's locate. */
  up: {
    pending: (inputId: string, pending: boolean) => void
    locate: () => void
    /** An empty account list's Button "Add an account" was pressed, on `side`. */
    addAccount: (side: Side) => void
  },
) {
  const kind = computed(() => props.draft.kind)
  const main = computed(() => mainSide(kind.value))
  const second = computed(() => other(main.value))
  const position = computed(() => props.position ?? NO_POSITION)

  /** A split's part whose category the app guessed, while it stands: drawn derived, the hint its source. */
  const guessedPart = computed(() => {
    const hint = props.hints?.category
    if (!hint?.guessed || !props.draft.split) return null
    const part = props.draft.parts.find((p) => p.categoryId !== null && p.categoryId === hint.value)
    return part?.categoryId ? { categoryId: part.categoryId, source: hint.text } : null
  })

  /**
   * The hint of `field` for an imported line, shown under it. Not while the same words already show
   * as the field's source (the phone prints a derived value's source under it).
   */
  const hintAt = (
    field: 'account' | 'amount' | 'merchant' | 'category',
    shownSource?: string | null,
  ) => {
    const hint = props.hints?.[field]
    // "Nothing found to go by: pick a category" goes once a category is picked (no guess stands there).
    if (field === 'category' && hint?.guessed === false && !props.draft.split) {
      if (props.resolved.category.value !== null) return null
    }
    const text = hint?.text
    return text && text !== shownSource ? text : null
  }

  // --- the refused Save ----------------------------------------------------------------------

  const { marked, reasonAt, reasonId } = saveBlockAt(() => props.block)

  // --- amounts -------------------------------------------------------------------------------

  const amountField = ref<Committable | null>(null)
  /** The second amount; a list, as it sits in the accounts' v-for (it is in one of them). */
  const secondField = ref<SecondAmountField[]>([])

  const showSecond = computed(() => showsSecond(props.resolved))

  /** The first amount's accessible name, which names its currency: "Amount in EUR". */
  const amountLabel = computed(() => `Amount in ${props.resolved.currency[main.value]}`)

  function typeOn(side: Side, amount: MoneyAmount | null): void {
    change((d) => typeAmount(d, side, amount))
  }

  // --- accounts ------------------------------------------------------------------------------

  const heldAccount = (side: Side) =>
    props.stored === null
      ? null
      : side === 'from'
        ? props.stored.account_id__from
        : props.stored.account_id__to
  /** A transfer's other account, not offered twice. */
  const excluded = (side: Side) =>
    kind.value === 'transfer' ? props.resolved.account[other(side)].value : null

  // --- tags ----------------------------------------------------------------------------------

  /** A tag typed by name goes into `field`; it is created on Save (§7). */
  function createIn(field: DraftTagField, name: string): void {
    change(createdIn(field, name))
  }

  function createPlainTag(name: string): void {
    change((d) => {
      const made = createTag(d, 'tag', name)
      return setTags(made.draft, [...made.draft.tags, made.id])
    })
  }

  const pickTag = (field: DraftTagField) => (id: ShortId | null | ShortId[]) =>
    change((d) => setTag(d, field, id as ShortId | null))

  /** What a Button opened in this opening (the dialog's, kept across a layout swap). */
  const opened = inject(OPENED_FIELDS, null) ?? reactive<OpenedFields>({ merchant: false, more: false, refund: false })

  /**
   * A transfer's Merchant, Category and Place wait under "More fields" (MTKR-314, TXN-03.23):
   * shown once its Button is pressed, and by themselves once one of them holds a value (a
   * category, a split, a merchant, a place, an imported line's hint, text kept from a layout
   * swap) or a refused Save points at one of them. Once shown they stay for this opening: a value
   * cleared never hides them under the user. Every other kind shows them as before.
   */
  const unparsed = unparsedTextsAround()
  const moreHolds = computed(
    () =>
      props.draft.split ||
      props.resolved.merchant.value !== null ||
      props.resolved.category.value !== null ||
      props.resolved.place.value !== null ||
      hintAt('merchant') !== null ||
      hintAt('category') !== null ||
      [...unparsed.keys()].some(inMoreFields) ||
      (props.block?.inputId != null && inMoreFields(props.block.inputId)),
  )
  watch(
    () => kind.value === 'transfer' && moreHolds.value,
    (holds) => {
      if (holds) opened.more = true
    },
    { immediate: true },
  )
  const moreShown = computed(() => kind.value !== 'transfer' || opened.more)
  /** Shows the three fields; the PC's focus goes to Merchant, the phone's stays (no list, no keyboard). */
  async function openMore(focusMerchant = true): Promise<void> {
    opened.more = true
    if (!focusMerchant) return
    await nextTick()
    document.getElementById(INPUT_IDS.merchant)?.focus()
  }

  /**
   * Merchant shows on an expense, once it has a value, on an income once "+ Merchant" opened it,
   * and on a transfer with "More fields".
   */
  const merchantShown = computed(
    () =>
      kind.value === 'expense' ||
      props.resolved.merchant.value !== null ||
      (kind.value === 'transfer' ? opened.more : opened.merchant),
  )
  async function openMerchant(): Promise<void> {
    opened.merchant = true
    await nextTick()
    document.getElementById(INPUT_IDS.merchant)?.focus()
  }

  // --- the split -----------------------------------------------------------------------------

  /** The split's parts (`SplitEditor`), while the category is split. */
  const splitField = ref<Committable | null>(null)

  /**
   * Split: the category shown, a derived one too, becomes the first part, and the focus goes to
   * the split's Add a category (which takes the category's input id), listing what it can add.
   */
  async function split(): Promise<void> {
    const shown = props.resolved
    change((d) => startSplit(d, shown))
    await nextTick()
    document.getElementById(INPUT_IDS.category)?.focus()
  }

  // --- the auto note -------------------------------------------------------------------------

  /**
   * What an import read for a saved row (`description__auto`), as its Auto note shows it; null in
   * a new transaction and when it has nothing to show. Never part of the draft: not edited, never
   * saved back.
   */
  const autoNote = computed(() => {
    const auto = props.draft.mode === 'edit' ? props.stored?.description__auto : null
    return auto ? autoNoteText(auto) : null
  })

  // --- committing ----------------------------------------------------------------------------

  const currencyField = ref<Committable | null>(null)
  /** When's date and time, and the day it is accounted for (`WhenField`'s two parts). */
  const whenField = ref<Committable | null>(null)
  const overrideField = ref<Committable | null>(null)

  /** Commits the text typed and not yet committed: Save reads the draft right after. */
  function commit(): void {
    amountField.value?.commit()
    for (const field of secondField.value) field.commit()
    currencyField.value?.commit()
    splitField.value?.commit()
    whenField.value?.commit()
    overrideField.value?.commit()
  }

  // --- the bindings both layouts repeat ------------------------------------------------------
  // Each returns the props and listeners of one child as a `v-bind` object; what differs between
  // the layouts (the variant, classes, `aria-describedby`, the ref) stays in the layout's template.

  const pendingAt = (inputId: string) => ({
    onPending: (pending: boolean) => up.pending(inputId, pending),
  })
  /** For the fields that report their own input ids (`SplitEditor`, `WhenField`). */
  const onPendingIds = {
    onPending: (inputId: string, pending: boolean) => up.pending(inputId, pending),
  }

  const amountBind = () => ({
    'aria-label': amountLabel.value,
    inputId: INPUT_IDS.amount,
    modelValue: props.resolved.amount[main.value].value,
    currency: props.resolved.currency[main.value],
    sign: SIGNS[kind.value],
    source: props.resolved.amount[main.value].source,
    invalid: marked(INPUT_IDS.amount),
    reason: reasonAt(INPUT_IDS.amount),
    'onUpdate:modelValue': (amount: MoneyAmount | null) => typeOn(main.value, amount),
    ...pendingAt(INPUT_IDS.amount),
  })

  const currencyBind = () => ({
    inputId: INPUT_IDS.currency,
    code: props.resolved.priceCurrency.value,
    source: props.resolved.priceCurrency.source,
    offer: props.resolved.priceCurrencyOffer,
    invalid: marked(INPUT_IDS.currency),
    onChoose: (code: string) => change((d) => setPriceCurrency(d, code)),
    onReset: () => change(resetPriceCurrency),
    ...pendingAt(INPUT_IDS.currency),
  })

  const accountBind = (side: Side) => {
    const id = accountInputId(kind.value, side)
    return {
      modelValue: props.resolved.account[side].value,
      inputId: id,
      labelledby: `${id}-label`,
      describedby: reasonId(id),
      source: props.resolved.account[side].source,
      exclude: excluded(side),
      heldId: heldAccount(side),
      invalid: marked(id),
      canAdd: true,
      onAdd: () => up.addAccount(side),
      'onUpdate:modelValue': (accountId: ShortId | null) =>
        change((d) => setAccount(d, side, accountId as ShortId)),
    }
  }

  /** An imported line's hint under its account: on the side that holds the account it is about. */
  const accountHint = (side: Side) =>
    props.hints?.account?.value === props.resolved.account[side].value
      ? hintAt('account', props.resolved.account[side].source)
      : null

  const secondBind = () => ({
    resolved: props.resolved,
    invalid: marked(INPUT_IDS.secondAmount),
    reason: reasonAt(INPUT_IDS.secondAmount),
    onChange: change,
    ...pendingAt(INPUT_IDS.secondAmount),
  })

  /** Merchant, Category and Journey: one tag each. */
  const tagBind = (field: 'merchant' | 'category' | 'journey', placeholder: string) => ({
    kind: field,
    ...(field === 'merchant' ? { fix: position.value.fix ?? null } : {}),
    forKind: props.draft.kind,
    modelValue: props.resolved[field].value,
    pending: props.draft.newTags,
    source: props.resolved[field].source,
    inputId: INPUT_IDS[field],
    placeholder,
    'onUpdate:modelValue': (id: ShortId | ShortId[] | null) => pickTag(field)(id),
    onCreate: (name: string) => createIn(field, name),
  })

  const tagsBind = () => ({
    kind: 'tag' as const,
    multiple: true,
    modelValue: props.draft.tags,
    pending: props.draft.newTags,
    inputId: INPUT_IDS.tags,
    placeholder: '#tags',
    'onUpdate:modelValue': (ids: ShortId | ShortId[] | null) =>
      change((d) => setTags(d, ids as ShortId[])),
    onCreate: createPlainTag,
  })

  const noteBind = () => ({
    id: INPUT_IDS.note,
    modelValue: props.draft.description,
    placeholder: 'Description',
    autocomplete: 'off',
    // A note takes newlines (MTKR-378, TXN-11.15): it grows with its text up to NOTE_MAX_HEIGHT,
    // then scrolls; every Enter in it is a newline, the dialog's Enter rules skip it.
    rows: 1,
    autoResize: true,
    class: NOTE_MAX_HEIGHT,
    'data-note-field': true,
    fluid: true,
    'onUpdate:modelValue': (text: string | undefined) =>
      change((d) => setDescription(d, text ?? '')),
  })

  const splitBind = () => ({
    guessed: guessedPart.value,
    draft: props.draft,
    resolved: props.resolved,
    block: props.block,
    onChange: change,
    ...onPendingIds,
  })

  /** `WhenField`'s two parts: the date and time, and the day it is accounted for. */
  const whenBind = (part: 'when' | 'override') => ({
    part,
    draft: props.draft,
    resolved: props.resolved,
    ...(part === 'when' ? { stored: props.stored } : {}),
    onChange: change,
    ...onPendingIds,
  })

  const placeBind = () => ({
    draft: props.draft,
    resolved: props.resolved,
    position: position.value,
    onChange: change,
    onLocate: () => up.locate(),
  })

  return {
    amountBind,
    currencyBind,
    accountBind,
    accountHint,
    secondBind,
    tagBind,
    tagsBind,
    noteBind,
    splitBind,
    whenBind,
    placeBind,
    kind,
    main,
    second,
    position,
    hintAt,
    guessedPart,
    marked,
    reasonAt,
    reasonId,
    amountField,
    secondField,
    currencyField,
    showSecond,
    amountLabel,
    typeOn,
    heldAccount,
    excluded,
    createIn,
    createPlainTag,
    pickTag,
    merchantShown,
    openMerchant,
    moreShown,
    openMore,
    autoNote,
    splitField,
    split,
    whenField,
    overrideField,
    commit,
  }
}
