<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import MoneyText from '@/components/MoneyText.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Side } from '@/money/split'
import { DERIVED_CLASS } from '@/components/derived'
import { useTagsStore } from '@/stores/tags'
import { heldPickerOption } from '@/transactions/tagPicking'
import {
  createTag,
  shownTagName,
  type ResolvedDraft,
  type Shown,
  type TransactionDraft,
} from '@/transactions/draft'
import { mainSide, other } from '@/transactions/draftAmounts'
import {
  addPart,
  applyGapFix,
  clearPartCategory,
  NO_CATEGORY_KEY,
  NO_CATEGORY_NAME,
  removePart,
  setPartCategory,
  typePartAmount,
  undoLastEdit,
  type GapFix,
  type SplitNote,
} from '@/transactions/draftSplit'
import AmountInput from './AmountInput.vue'
import TagPicker from './TagPicker.vue'
import { INPUT_IDS, partInputId, partPickerId, type SaveBlock } from './inputIds'
import { useTypedHere } from './typedHere'
import { SPLIT_BUTTON, saveBlockAt, showsSecond } from './useDialogFields'

/**
 * The category split (2c; §6.5, UX13–15) in both layouts, standing where the category was while
 * the draft is split: "Split into 2 categories", a row per part — its category's icon and name;
 * a part with no category of its own has a category picker where its name is, the name as its
 * placeholder in the text's colour, and a category picked there becomes the part's (TXN-06.21):
 * the "No category" part (a transfer's, where it is the value chosen, or one an expense or an
 * income still lacks a category for), and a part held under a stand-in, `PartStandIn`, named by
 * it and drawn as no answer (faint, its question as its title) — its amount (both sides when the second amount shows: two currencies, or a fee), faint while
 * derived, on a transfer a "No category" Button for a part with one (TXN-06.16), and Remove — then "Add a category" (a category picker, Create included, which takes the category's input
 * id), the totals row (the transaction's own amounts), and one box with every split note, one
 * line each, in the model's order: a gap with its one-tap fixes under it, a part below zero, the
 * rates with "Undo last edit" (only while there is an edit to undo). The box shows as soon as it
 * has something to say; a refused Save marks the part amount it focuses (`block`), described by
 * the gap's line, and the dialog says the reason above Save. Saved and derived part amounts show
 * at their currency's decimals (display-only); one the user typed in this dialog shows as typed.
 * A part amount has no reset (Pavel: a stray tap would undo a typed amount): erased, it is
 * derived again in a new transaction, and 0 in an edit. The amounts are as wide as they show
 * (`AmountInput`'s compact cell); their columns align the rows and the totals, and the name takes
 * the rest. The phone's icons stand in the form's icon column, under the category's; the PC's
 * just left of the fields, in the label column's end.
 *
 * `variant`: the phone's line puts a part's two amounts on a line of their own, under its name.
 * Edits go up as draft changes (`change`); each amount reports text not committed with its input
 * id (`pending`), the dialog keeps text that does not parse (`AmountInput`), and `commit()`
 * commits them all. Removing a part keeps
 * the focus in the form: the next part's Remove, else the Split Button once the split ends; a
 * category picked for a part leaves it on that part's Remove; on
 * the PC a fix or Undo that takes its Button away leaves the focus on the amount it changed.
 */
const props = defineProps<{
  variant: 'line' | 'field'
  draft: TransactionDraft
  resolved: ResolvedDraft
  block: SaveBlock | null
  /** An imported line: the part whose category the app guessed is drawn derived, `source` its title. */
  guessed?: { categoryId: ShortId; source: string } | null
}>()
const emit = defineEmits<{
  change: [edit: (d: TransactionDraft) => TransactionDraft]
  pending: [inputId: string, pending: boolean]
}>()

const tags = useTagsStore()
const { marked, reasonAt, reasonId } = saveBlockAt(() => props.block)

const split = computed(() => props.resolved.split)
const nameOf = (id: ShortId | null) =>
  id === null ? NO_CATEGORY_NAME : (shownTagName(props.draft, id, tags.byId) ?? id)
/** Whether the part is held under a stand-in (`PartStandIn`): no category of its own to clear. */
const standsIn = (id: ShortId | null) =>
  id !== null && (props.draft.standIns ?? []).some((s) => s.id === id)
/**
 * The parts as rows: each with its category's name and look (its icon, a new one's too). The "No
 * category" part (a transfer's, TXN-06.16) has no look; its name is in normal text, the value chosen.
 */
const rows = computed(() =>
  (split.value?.parts ?? []).map((part) => ({
    ...part,
    name: nameOf(part.categoryId),
    look:
      part.categoryId === null
        ? undefined
        : heldPickerOption(part.categoryId, tags.tags, props.draft.newTags),
    // A part held under a stand-in has no category: drawn as no answer, its hint as its title.
    waits:
      part.categoryId === null
        ? null
        : (props.draft.standIns?.find((s) => s.id === part.categoryId)?.hint ?? null),
    // On a transfer a part's category can be cleared: it becomes (or joins) the "No category" part.
    clearable:
      props.draft.kind === 'transfer' && part.categoryId !== null && !standsIn(part.categoryId),
    // A part with no category of its own (null, or held under a stand-in) shows none in its picker.
    ownsNone: part.categoryId === null || standsIn(part.categoryId),
  })),
)
type Row = (typeof rows.value)[number]
/** The categories the split holds: neither Add a category nor a part's picker offers them. */
const inSplit = computed(() =>
  rows.value.flatMap((row) => (row.categoryId === null ? [] : [row.categoryId])),
)

const heading = computed(() =>
  rows.value.length > 1 ? `Split into ${rows.value.length} categories` : 'Split into categories',
)
const HEADING_ID = 'transaction-split-heading'

/** The amounts a part shows: its main side, and the second one as the totals show it. */
const sides = computed(() => {
  const main = mainSide(props.draft.kind)
  const shown = [{ side: main, second: false }]
  if (showsSecond(props.resolved)) shown.push({ side: other(main), second: true })
  return shown
})
/** On the phone, two amounts go on a line of their own, under the part's name. */
const stacked = computed(() => props.variant === 'line' && sides.value.length > 1)

/** A part amount's accessible name, which names its currency: "Office amount in EUR". */
const fieldName = (row: Row, side: Side) => `${row.name} amount in ${props.resolved.currency[side]}`
/** The part amounts (input ids) the user typed in this dialog opening: the dialog keeps them across a layout swap. */
const typedHere = useTypedHere()
/**
 * Whether a part amount shows its digits as typed: one the user typed in this dialog, while it is
 * typed. Saved and derived amounts show at the currency's decimals (decisions §2.4: the rounding
 * is display-only). A new draft holds no saved part, so its typed ones were all typed here.
 */
const keepsDigits = (inputId: string, amount: Shown<MoneyAmount | null>) =>
  amount.typed && (props.draft.mode === 'new' || typedHere.has(inputId))

// --- the notes --------------------------------------------------------------------------------

const noteId = (note: SplitNote) => {
  const base = 'transaction-split-note'
  if (note.kind === 'gap') return `${base}-gap-${note.side}`
  return note.kind === 'negative' ? `${base}-negative-${note.key}` : `${base}-rates`
}
const fixesOn = (side: Side) => split.value?.fixes.filter((f) => f.side === side) ?? []
/** The line of the gap on `side`, which describes the part amount a refused Save marks there. */
function gapLineOn(side: Side): string | undefined {
  const gap = split.value?.notes.find((n) => n.kind === 'gap' && n.side === side)
  return gap ? noteId(gap) : undefined
}

// --- edits ------------------------------------------------------------------------------------

function type(key: string, side: Side, inputId: string, amount: MoneyAmount | null): void {
  typedHere.add(inputId)
  emit('change', (d) => typePartAmount(d, key, side, amount))
}

/**
 * After a fix or an Undo the box may go, and the focus with its Button: on the PC it lands on the
 * amount the edit changed, so Enter saves from there. The phone leaves it, as a focused amount
 * would raise the keyboard.
 */
async function focusAfter(inputId: string): Promise<void> {
  await nextTick()
  const lost = document.activeElement === null || document.activeElement === document.body
  if (props.variant === 'field' && lost) document.getElementById(inputId)?.focus()
}

/** The input of the amount on `side` of the part `key`, or of a total (key null). */
function amountInputId(key: string | null, side: Side): string {
  const second = side !== mainSide(props.draft.kind)
  if (key !== null) return partInputId(key, second)
  return second ? INPUT_IDS.secondAmount : INPUT_IDS.amount
}

function applyFix(fix: GapFix): void {
  const shown = props.resolved
  emit('change', (d) => applyGapFix(d, shown, fix))
  void focusAfter(amountInputId(fix.key, fix.side))
}

function undo(): void {
  const edit = props.draft.lastEdit
  emit('change', undoLastEdit)
  if (edit !== null) void focusAfter(amountInputId(edit.key, edit.side))
}

/** Add a category: it holds no value of its own. */
const addPicker = ref<{ focus(query?: string): void } | null>(null)

/**
 * After a pick or a Create, Add a category is emptied for the next one: PrimeVue keeps showing
 * what it picked while the model stays null (a pick from the list, nothing typed). Emptied as
 * typing would, it keeps the focus and its list stays shut (no focus event lists it again).
 */
async function clearAdd(): Promise<void> {
  await nextTick()
  addPicker.value?.focus('')
}

function add(id: ShortId | null | ShortId[]): void {
  if (id === null || Array.isArray(id)) return
  emit('change', (d) => addPart(d, id))
  void clearAdd()
}

/** A category typed by name: made on Save, with the transaction (§7). */
function create(name: string): void {
  emit('change', (d) => {
    const made = createTag(d, 'category', name)
    return addPart(made.draft, made.id)
  })
  void clearAdd()
}

/**
 * The picker of a part with no category of its own (TXN-06.21): the "No category" part, or one
 * held under a stand-in. Its placeholder is the part's name; its accessible name names the part.
 */
const pickLabel = (index: number) => `Pick a category for part ${index + 1}`
/**
 * The part's name, its picker's placeholder, reads in the text's colour, as the name did before it
 * had a picker: a transfer's "No category" is the value chosen. The theme draws placeholders muted.
 */
const NAME_PLACEHOLDER = 'placeholder:text-(--p-inputtext-color)!'

/**
 * A category picked or created in a part's picker becomes that part's, its amounts kept
 * (`setPartCategory`): the part then shows its name, and the focus goes to its Remove, at the
 * same place in the split.
 */
async function pickFor(key: string, id: ShortId | null | ShortId[]): Promise<void> {
  if (id === null || Array.isArray(id)) return
  await afterPick(key, (d) => setPartCategory(d, key, id))
}

function createFor(key: string, name: string): Promise<void> {
  return afterPick(key, (d) => {
    const made = createTag(d, 'category', name)
    return setPartCategory(made.draft, key, made.id)
  })
}

async function afterPick(key: string, edit: (d: TransactionDraft) => TransactionDraft) {
  const at = rows.value.findIndex((row) => row.key === key)
  const before = props.draft
  emit('change', edit)
  await nextTick()
  // A pick that changed nothing (a category another part holds) leaves the focus where it is.
  if (props.draft === before) return
  const now = rows.value[at]
  if (now !== undefined) document.getElementById(removeId(now.key))?.focus()
}

/**
 * "No category" on a transfer's part (TXN-06.16): its category cleared, it becomes the "No
 * category" part, or is added to it. Beside Remove and labelled like it (from `md` up while there
 * is room); its name names the part. The focus goes to the "No category" part's Remove.
 */
const clearId = (key: string) => `${partInputId(key)}-clear`
const clearButton = (row: Row) =>
  ({
    id: clearId(row.key),
    type: 'button',
    icon: 'pi pi-eraser',
    label: NO_CATEGORY_NAME,
    text: true,
    severity: 'secondary',
    'aria-label': `No category for ${row.name}`,
    pt: { label: { class: sides.value.length > 1 ? 'hidden' : 'hidden md:inline' } },
  }) as const

async function clear(key: string): Promise<void> {
  emit('change', (d) => clearPartCategory(d, key))
  await nextTick()
  document.getElementById(removeId(NO_CATEGORY_KEY))?.focus()
}

const removeId = (key: string) => `${partInputId(key)}-remove`
/** Remove: labelled from `md` up while there is room, an icon only beside two amounts. */
const removeButton = (row: Row) =>
  ({
    id: removeId(row.key),
    type: 'button',
    icon: 'pi pi-times',
    label: 'Remove',
    text: true,
    severity: 'secondary',
    'aria-label': `Remove ${row.name}`,
    pt: { label: { class: sides.value.length > 1 ? 'hidden' : 'hidden md:inline' } },
  }) as const

/**
 * Removes a part; down to one the split ends (the category field is back). The focus goes to the
 * next part's Remove (else the one before), the Split Button once the split ended, or Add a
 * category when no part is left.
 */
async function remove(key: string): Promise<void> {
  const keys = rows.value.map((row) => row.key)
  const at = keys.indexOf(key)
  const next = keys[at + 1] ?? keys[at - 1]
  emit('change', (d) => removePart(d, key))
  await nextTick()
  const target =
    (next === undefined ? null : document.getElementById(removeId(next))) ??
    document.getElementById(SPLIT_BUTTON.id) ??
    document.getElementById(INPUT_IDS.category)
  target?.focus()
}

const amountFields = ref<{ commit(): void }[]>([])

/** Commits every part amount typed and not yet committed: Save reads the draft right after. */
function commit(): void {
  for (const field of amountFields.value) field.commit()
}

defineExpose({ commit })

const FAINT = 'text-sm text-gray-500 dark:text-gray-400'
const REASON = 'text-sm text-red-600 dark:text-red-400'
/**
 * The parts' grid: the icon, the name, one column per amount, Remove. On the phone it reaches into
 * the form's icon column (1.25rem and its 0.75rem gap), so the icons stand under the category's;
 * on the PC into the end of the label column, so the names start where the fields do.
 */
const gridClass = computed(() => {
  const two = sides.value.length > 1
  if (props.variant === 'line') {
    return two
      ? '-ml-8 grid-cols-[1.5rem_minmax(0,1fr)_auto_auto_auto]'
      : '-ml-8 grid-cols-[1.5rem_minmax(0,1fr)_auto_auto]'
  }
  return two
    ? '-ml-7 grid-cols-[1.25rem_minmax(0,1fr)_auto_auto_auto]'
    : '-ml-7 grid-cols-[1.25rem_minmax(0,1fr)_auto_auto]'
})
/** On the phone's stacked rows the name spans the amounts' columns, Remove after it. */
const NAME_SPAN = 'col-span-3'
/** Add a category spans the name and the amounts. */
const ADD_SPAN = computed(() => (sides.value.length > 1 ? 'col-span-3' : 'col-span-2'))
/** A total ends where a part's digits and symbol do: the cell's padding and border. */
const TOTAL_PAD = 'pr-[calc(0.5rem+1px)]'
/**
 * The box: a status, not an alert (it follows each edit, so it must not interrupt), its icon by
 * the first line.
 */
const MESSAGE_PT = {
  root: { role: 'status', 'aria-live': 'polite' },
  content: { class: 'items-start!' },
  icon: { class: 'mt-0.5' },
}
</script>

<template>
  <div v-if="split" role="group" :aria-labelledby="HEADING_ID" class="flex min-w-0 flex-col gap-2">
    <p :id="HEADING_ID" :class="['flex items-center gap-2 pt-2.5', FAINT]">
      <span class="pi pi-sitemap" aria-hidden="true" />{{ heading }}
    </p>

    <!-- One column per amount, so the rows and the totals line up; the name takes the rest. -->
    <div :class="['grid items-start gap-x-2 gap-y-1.5', gridClass]">
      <template v-for="(row, index) in rows" :key="row.key">
        <span
          :data-part-icon="row.key"
          aria-hidden="true"
          class="mt-2 flex h-6 w-5 items-center justify-center"
        >
          <IconBadge
            v-if="row.look"
            inline
            :icon="row.look.icon"
            :colour="row.look.colour"
            :fallback="row.look.fallback"
          />
        </span>
        <!-- Every part: a category picker where its name is; a part with none shows its name as the placeholder. -->
        <div
          :class="[
            'min-w-0',
            stacked && NAME_SPAN,
            (row.waits !== null || guessed?.categoryId === row.categoryId) && DERIVED_CLASS,
          ]"
          :data-part-waits="row.waits === null ? undefined : row.key"
          :title="
            row.waits !== null
              ? `${row.name}. ${row.waits}`
              : guessed?.categoryId === row.categoryId
                ? `${row.name}, ${guessed.source}`
                : row.name
          "
        >
          <TagPicker
            kind="category"
            :for-kind="draft.kind"
            :model-value="row.ownsNone ? null : row.categoryId"
            :pending="draft.newTags"
            :exclude="inSplit.filter((id) => id !== row.categoryId)"
            :open-on-focus="false"
            :input-id="partPickerId(row.key)"
            :invalid="marked(partPickerId(row.key))"
            :aria-label="pickLabel(index)"
            :input-class="NAME_PLACEHOLDER"
            :placeholder="row.name"
            @update:model-value="pickFor(row.key, $event)"
            @create="createFor(row.key, $event)"
          />
        </div>
        <span v-if="stacked" class="flex justify-end">
          <Button v-if="row.clearable" v-bind="clearButton(row)" @click="clear(row.key)" />
          <Button v-bind="removeButton(row)" @click="remove(row.key)" />
        </span>
        <AmountInput
          v-for="(at, i) in sides"
          :key="at.second ? 'second' : 'main'"
          ref="amountFields"
          compact
          :class="['justify-self-end', stacked && i === 0 && 'col-start-3']"
          :input-id="partInputId(row.key, at.second)"
          :aria-label="fieldName(row, at.side)"
          :model-value="row.amount[at.side].value"
          :round="!keepsDigits(partInputId(row.key, at.second), row.amount[at.side])"
          :currency="resolved.currency[at.side]"
          sign=""
          :source="row.amount[at.side].source"
          :invalid="marked(partInputId(row.key, at.second))"
          :describedby="marked(partInputId(row.key, at.second)) ? gapLineOn(at.side) : undefined"
          @update:model-value="type(row.key, at.side, partInputId(row.key, at.second), $event)"
          @pending="emit('pending', partInputId(row.key, at.second), $event)"
        />
        <span v-if="!stacked" class="flex justify-end">
          <Button v-if="row.clearable" v-bind="clearButton(row)" @click="clear(row.key)" />
          <Button v-bind="removeButton(row)" @click="remove(row.key)" />
        </span>
        <span v-else aria-hidden="true" />
      </template>

      <div :class="['col-start-2 flex min-w-0 flex-col gap-1', ADD_SPAN]">
        <TagPicker
          ref="addPicker"
          kind="category"
          :for-kind="draft.kind"
          :model-value="null"
          :pending="draft.newTags"
          :exclude="inSplit"
          :input-id="INPUT_IDS.category"
          :describedby="reasonId(INPUT_IDS.category)"
          :invalid="marked(INPUT_IDS.category)"
          placeholder="Add a category"
          @update:model-value="add"
          @create="create"
        />
        <small
          v-if="reasonAt(INPUT_IDS.category)"
          :id="`${INPUT_IDS.category}-error`"
          :class="REASON"
          >{{ reasonAt(INPUT_IDS.category) }}</small
        >
      </div>

      <!-- The totals row: the transaction's own amounts, under the parts' amounts. -->
      <div v-if="rows.length > 0" class="contents" data-split-total>
        <span :class="['col-start-2', FAINT]">Total</span>
        <MoneyText
          v-for="at in sides"
          :key="at.second ? 'second' : 'main'"
          :class="['justify-self-end text-right text-sm tabular-nums', TOTAL_PAD]"
          :amount="split.total[at.side]"
          :revealed="true"
        />
      </div>
    </div>

    <div v-if="split.notes.length > 0" data-split-notes>
      <Message severity="warn" :closable="false" icon="pi pi-exclamation-triangle" :pt="MESSAGE_PT">
        <div class="flex flex-col gap-1.5">
          <template v-for="note in split.notes" :key="noteId(note)">
            <p :id="noteId(note)" data-split-note>{{ note.text }}</p>
            <div v-if="note.kind === 'gap'" class="flex flex-wrap gap-1.5">
              <Button
                v-for="fix in fixesOn(note.side)"
                :key="fix.key"
                type="button"
                :label="fix.label"
                severity="secondary"
                size="small"
                @click="applyFix(fix)"
              />
            </div>
            <div v-else-if="note.kind === 'rates' && draft.undo !== null">
              <Button
                type="button"
                icon="pi pi-undo"
                label="Undo last edit"
                severity="secondary"
                size="small"
                @click="undo"
              />
            </div>
          </template>
        </div>
      </Message>
    </div>
  </div>
</template>
