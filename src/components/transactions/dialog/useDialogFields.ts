// What the dialog's two layouts share (DialogFieldsPc.vue, 2d; DialogFieldsPhone.vue, 2a): how a
// field reads the draft and the refused Save, and the edits it sends up. Each helper lives here
// once, so a field added to both layouts (Tasks 13–17) cannot drift between them; what differs
// (labels, chips, the order on screen) stays in the layout.
import { computed, nextTick, ref } from 'vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { PositionStatus } from '@/composables/useGeolocation'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { TagKind, Transaction } from '@/db/types'
import type { Side } from '@/money/split'
import {
  createTag,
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
import { INPUT_IDS, type SaveBlock } from './inputIds'

/** This opening's position as the fields show it: `useTransactionDialog`'s `position`, read. */
export interface FieldsPosition {
  status: PositionStatus
  /** The fix's accuracy in metres; null without a fix. */
  accuracy: number | null
  /** The places offered under the Place field. */
  nearby: readonly Nearby[]
  /** The places around the fix could not be looked up: nothing is known about them. */
  lookupFailed: boolean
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
  /** An imported line: the review's "To sort" stand-in, which a split draws as no answer. */
  standIn?: ShortId | null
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
export function useDialogFields(props: DialogFieldsProps, change: (edit: Edit) => void) {
  const kind = computed(() => props.draft.kind)
  const main = computed(() => mainSide(kind.value))
  const second = computed(() => other(main.value))
  const position = computed(() => props.position ?? NO_POSITION)

  /** A split's part whose category the app guessed, while it stands: drawn derived, the hint its source. */
  const guessedPart = computed(() => {
    const hint = props.hints?.category
    if (!hint?.guessed || !props.draft.split) return null
    const part = props.draft.parts.find((p) => p.categoryId === hint.value)
    return part ? { categoryId: part.categoryId, source: hint.text } : null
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

  /** On an income or transfer, Merchant shows once it has a value or the Button opened it. */
  const merchantOpened = ref(false)
  const merchantShown = computed(
    () =>
      kind.value === 'expense' || merchantOpened.value || props.resolved.merchant.value !== null,
  )
  async function openMerchant(): Promise<void> {
    merchantOpened.value = true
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

  return {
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
    autoNote,
    splitField,
    split,
    whenField,
    overrideField,
    commit,
  }
}
