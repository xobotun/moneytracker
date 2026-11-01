<script setup lang="ts">
import { computed, nextTick, reactive, ref } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { TagKind, Transaction } from '@/db/types'
import { setIconClass } from '@/icons/sets'
import type { Side } from '@/money/split'
import { KIND_ICONS } from '@/tags/look'
import {
  ACCOUNT_SIDES,
  createTag,
  resetAccount,
  resetAmount,
  resetPriceCurrency,
  resetTag,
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
import { mainSide, other, sameAmount } from '@/transactions/draftAmounts'
import AccountPicker from './AccountPicker.vue'
import AmountInput from './AmountInput.vue'
import CurrencyField from './CurrencyField.vue'
import EntryChips, { type ChipField } from './EntryChips.vue'
import TagPicker from './TagPicker.vue'
import { INPUT_IDS, accountInputId, type SaveBlock } from './inputIds'

/**
 * The dialog's fields on the phone (2a, UX1–6): what the till needs fits above the keyboard —
 * the amount (the largest text on screen, a faint − or + from the kind) and its currency, the
 * account as a line ("from Revolut · last used"), Merchant (on an income or transfer a Button
 * while empty, §6.4), Category — and the rest waits behind a row of chips (`EntryChips`). A
 * tapped chip opens its field above the row, focused, and it stays open; `reveal(inputId)` opens
 * the one a refused Save is about to focus. The inputs keep the PC's ids (`INPUT_IDS`), so one
 * focus map serves both. Like the PC's: edits go up as draft changes (`change`), fields report
 * text not committed or not parsing (`input-pending`, `input-error`), `commit()` commits it, and
 * `block` marks the input that keeps Save from writing, with the reason under it.
 */
const props = defineProps<{
  draft: TransactionDraft
  resolved: ResolvedDraft
  stored: Transaction | null
  block: SaveBlock | null
}>()
const emit = defineEmits<{
  change: [edit: (d: TransactionDraft) => TransactionDraft]
  'input-error': [inputId: string, reason: string | null]
  'input-pending': [inputId: string, pending: boolean]
}>()

const change = (edit: (d: TransactionDraft) => TransactionDraft) => emit('change', edit)

const kind = computed(() => props.draft.kind)
const main = computed(() => mainSide(kind.value))
const second = computed(() => other(main.value))
const SIGNS = { expense: '−', income: '+', transfer: '' } as const

/** Whether `inputId` is the one keeping Save from writing. */
const marked = (inputId: string) => props.block?.inputId === inputId
/** The reason said under `inputId`, unless the input says it itself. */
const reasonAt = (inputId: string) =>
  props.block?.inputId === inputId && !props.block.own ? props.block.reason : null
/** The id of the reason under `inputId`, while one shows, for its `aria-describedby`. */
const reasonId = (inputId: string) => (reasonAt(inputId) ? `${inputId}-error` : undefined)

// --- amounts ---------------------------------------------------------------------------------

const amountField = ref<InstanceType<typeof AmountInput> | null>(null)
/** The second amount; a list, as it sits in the accounts' v-for (it is in one of them). */
const secondField = ref<InstanceType<typeof AmountInput>[]>([])

/** As on the PC: with two currencies, and whenever the sides differ (a fee in one currency). */
const showSecond = computed(
  () =>
    props.resolved.twoCurrencies ||
    !sameAmount(props.resolved.amount.from.value, props.resolved.amount.to.value),
)

/** What each amount is, for its reset Button. */
const amountName = (side: Side) =>
  kind.value === 'transfer'
    ? `${side === 'from' ? 'From' : 'To'} amount`
    : side === main.value
      ? 'price'
      : 'account amount'

function typeOn(side: Side, amount: MoneyAmount | null): void {
  change((d) => typeAmount(d, side, amount))
}

// --- accounts --------------------------------------------------------------------------------

const ACCOUNT_LABELS: Record<Side, string> = { from: 'From', to: 'To' }
/** The account's name, read out for its line. */
const accountLabel = (side: Side) =>
  kind.value === 'transfer' ? `${ACCOUNT_LABELS[side]} account` : 'Account'
/** What the account is, for its reset Button: "Reset the account". */
const accountName = (side: Side) =>
  kind.value === 'transfer' ? `${ACCOUNT_LABELS[side]} account` : 'account'
const heldAccount = (side: Side) =>
  props.stored === null
    ? null
    : side === 'from'
      ? props.stored.account_id__from
      : props.stored.account_id__to
/** A transfer's other account, not offered twice. */
const excluded = (side: Side) =>
  kind.value === 'transfer' ? props.resolved.account[other(side)].value : null

// --- tags --------------------------------------------------------------------------------------

const KIND_OF: Record<DraftTagField, TagKind> = {
  category: 'category',
  merchant: 'merchant',
  place: 'location',
  journey: 'journey',
}

/** A tag typed by name goes into `field`; it is created on Save (§7). */
function createIn(field: DraftTagField, name: string): void {
  change((d) => {
    const made = createTag(d, KIND_OF[field], name)
    return setTag(made.draft, field, made.id)
  })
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
  () => kind.value === 'expense' || merchantOpened.value || props.resolved.merchant.value !== null,
)
async function openMerchant(): Promise<void> {
  merchantOpened.value = true
  await nextTick()
  document.getElementById(INPUT_IDS.merchant)?.focus()
}

// --- chips -------------------------------------------------------------------------------------

/** The chips whose field is open, above the row. */
const opened = reactive(new Set<ChipField>())
/**
 * The input each chip's field focuses. When and Accounted for have none yet: their fields come
 * with the date and time inputs (Task 16), and until then their chips only show the value.
 */
const CHIP_INPUTS: Partial<Record<ChipField, string>> = {
  place: INPUT_IDS.place,
  journey: INPUT_IDS.journey,
  tags: INPUT_IDS.tags,
  note: INPUT_IDS.note,
}

async function openChip(field: ChipField): Promise<void> {
  const inputId = CHIP_INPUTS[field]
  if (inputId === undefined) return
  opened.add(field)
  await nextTick()
  document.getElementById(inputId)?.focus()
}

/** Opens the chip whose field holds `inputId`, for a refused Save to focus it. */
async function reveal(inputId: string): Promise<void> {
  const field = (Object.keys(CHIP_INPUTS) as ChipField[]).find((f) => CHIP_INPUTS[f] === inputId)
  if (field === undefined || opened.has(field)) return
  opened.add(field)
  await nextTick()
}

// --- committing --------------------------------------------------------------------------------

const currencyField = ref<InstanceType<typeof CurrencyField> | null>(null)

/** Commits the text typed and not yet committed: Save reads the draft right after. */
function commit(): void {
  amountField.value?.commit()
  for (const field of secondField.value) field.commit()
  currencyField.value?.commit()
}

defineExpose({ commit, reveal })

const ICON = (kind: TagKind) => setIconClass(KIND_ICONS[kind])
/** A row's label: its field's icon, the name for screen readers. */
const ROW_LABEL = 'flex justify-center pt-2.5 text-gray-500 dark:text-gray-400'
const REASON = 'text-sm text-red-600 dark:text-red-400'
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- The amount and its currency (a transfer's amounts are in their accounts' currencies). -->
    <div class="flex min-w-0 items-start gap-2">
      <AmountInput
        ref="amountField"
        class="flex-1"
        big
        aria-label="Amount"
        :input-id="INPUT_IDS.amount"
        :model-value="resolved.amount[main].value"
        :currency="resolved.currency[main]"
        :sign="SIGNS[kind]"
        :source="resolved.amount[main].source"
        :resettable="resolved.amount[main].resettable"
        :target-name="amountName(main)"
        :invalid="marked(INPUT_IDS.amount)"
        :reason="reasonAt(INPUT_IDS.amount)"
        @update:model-value="typeOn(main, $event)"
        @reset="change((d) => resetAmount(d, main))"
        @error="emit('input-error', INPUT_IDS.amount, $event)"
        @pending="emit('input-pending', INPUT_IDS.amount, $event)"
      />
      <CurrencyField
        v-if="resolved.priceSide !== null"
        ref="currencyField"
        class="pt-1.5"
        :input-id="INPUT_IDS.currency"
        :code="resolved.priceCurrency.value"
        :source="resolved.priceCurrency.source"
        :resettable="resolved.priceCurrency.resettable"
        :invalid="marked(INPUT_IDS.currency)"
        @choose="(code) => change((d) => setPriceCurrency(d, code))"
        @reset="change(resetPriceCurrency)"
        @error="emit('input-error', INPUT_IDS.currency, $event)"
        @pending="emit('input-pending', INPUT_IDS.currency, $event)"
      />
    </div>

    <div class="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
      <!-- The account(s) as a line each; the second amount beside the account it is in. -->
      <template v-for="side in ACCOUNT_SIDES[kind]" :key="side">
        <label
          :id="`${accountInputId(kind, side)}-label`"
          :for="accountInputId(kind, side)"
          :class="ROW_LABEL"
          ><span class="pi pi-wallet" aria-hidden="true" /><span class="sr-only">{{
            accountLabel(side)
          }}</span></label
        >
        <div class="flex min-w-0 items-start gap-2">
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <AccountPicker
              variant="line"
              :prefix="side"
              :model-value="resolved.account[side].value"
              :input-id="accountInputId(kind, side)"
              :labelledby="`${accountInputId(kind, side)}-label`"
              :describedby="reasonId(accountInputId(kind, side))"
              :target-name="accountName(side)"
              :source="resolved.account[side].source"
              :resettable="resolved.account[side].resettable"
              :exclude="excluded(side)"
              :held-id="heldAccount(side)"
              :invalid="marked(accountInputId(kind, side))"
              @update:model-value="(id) => change((d) => setAccount(d, side, id))"
              @reset="change((d) => resetAccount(d, side))"
            />
            <small
              v-if="reasonAt(accountInputId(kind, side))"
              :id="`${accountInputId(kind, side)}-error`"
              :class="REASON"
              >{{ reasonAt(accountInputId(kind, side)) }}</small
            >
          </div>
          <AmountInput
            v-if="showSecond && side === second"
            ref="secondField"
            class="w-36 shrink-0"
            :input-id="INPUT_IDS.secondAmount"
            :aria-label="`Amount in ${resolved.currency[second]}`"
            :model-value="resolved.amount[second].value"
            :currency="resolved.currency[second]"
            sign=""
            :source="resolved.amount[second].source"
            :resettable="resolved.amount[second].resettable"
            :target-name="amountName(second)"
            :invalid="marked(INPUT_IDS.secondAmount)"
            :reason="reasonAt(INPUT_IDS.secondAmount)"
            @update:model-value="typeOn(second, $event)"
            @reset="change((d) => resetAmount(d, second))"
            @error="emit('input-error', INPUT_IDS.secondAmount, $event)"
            @pending="emit('input-pending', INPUT_IDS.secondAmount, $event)"
          />
        </div>
      </template>

      <template v-if="merchantShown">
        <label :for="INPUT_IDS.merchant" :class="ROW_LABEL"
          ><span :class="ICON('merchant')" aria-hidden="true" /><span class="sr-only"
            >Merchant</span
          ></label
        >
        <TagPicker
          kind="merchant"
          :model-value="resolved.merchant.value"
          :pending="draft.newTags"
          :source="resolved.merchant.source"
          :resettable="resolved.merchant.resettable"
          :input-id="INPUT_IDS.merchant"
          placeholder="Merchant"
          @update:model-value="pickTag('merchant')($event)"
          @create="createIn('merchant', $event)"
          @reset="change((d) => resetTag(d, 'merchant'))"
        />
      </template>
      <div v-else class="col-start-2">
        <Button
          type="button"
          icon="pi pi-plus"
          label="Merchant"
          text
          size="small"
          severity="secondary"
          aria-label="Add a merchant"
          @click="openMerchant"
        />
      </div>

      <label :for="INPUT_IDS.category" :class="ROW_LABEL"
        ><span :class="ICON('category')" aria-hidden="true" /><span class="sr-only"
          >Category</span
        ></label
      >
      <div class="flex min-w-0 flex-col gap-1">
        <TagPicker
          kind="category"
          :model-value="resolved.category.value"
          :pending="draft.newTags"
          :source="resolved.category.source"
          :resettable="resolved.category.resettable"
          :input-id="INPUT_IDS.category"
          :describedby="reasonId(INPUT_IDS.category)"
          :invalid="marked(INPUT_IDS.category)"
          placeholder="Category"
          @update:model-value="pickTag('category')($event)"
          @create="createIn('category', $event)"
          @reset="change((d) => resetTag(d, 'category'))"
        />
        <small
          v-if="reasonAt(INPUT_IDS.category)"
          :id="`${INPUT_IDS.category}-error`"
          :class="REASON"
          >{{ reasonAt(INPUT_IDS.category) }}</small
        >
      </div>

      <!-- The fields opened from their chips, in the chips' order. -->
      <template v-if="opened.has('place')">
        <label :for="INPUT_IDS.place" :class="ROW_LABEL"
          ><span :class="ICON('location')" aria-hidden="true" /><span class="sr-only"
            >Place</span
          ></label
        >
        <TagPicker
          kind="location"
          :model-value="resolved.place.value"
          :pending="draft.newTags"
          :source="resolved.place.source"
          :resettable="resolved.place.resettable"
          :input-id="INPUT_IDS.place"
          placeholder="Place"
          @update:model-value="pickTag('place')($event)"
          @create="createIn('place', $event)"
          @reset="change((d) => resetTag(d, 'place'))"
        />
      </template>
      <template v-if="opened.has('journey') && kind !== 'transfer'">
        <label :for="INPUT_IDS.journey" :class="ROW_LABEL"
          ><span :class="ICON('journey')" aria-hidden="true" /><span class="sr-only"
            >Journey</span
          ></label
        >
        <TagPicker
          kind="journey"
          :model-value="resolved.journey.value"
          :pending="draft.newTags"
          :source="resolved.journey.source"
          :resettable="resolved.journey.resettable"
          :input-id="INPUT_IDS.journey"
          placeholder="Journey"
          @update:model-value="pickTag('journey')($event)"
          @create="createIn('journey', $event)"
          @reset="change((d) => resetTag(d, 'journey'))"
        />
      </template>
      <template v-if="opened.has('tags')">
        <label :for="INPUT_IDS.tags" :class="ROW_LABEL"
          ><span :class="ICON('tag')" aria-hidden="true" /><span class="sr-only">Tags</span></label
        >
        <TagPicker
          kind="tag"
          multiple
          :model-value="draft.tags"
          :pending="draft.newTags"
          :input-id="INPUT_IDS.tags"
          placeholder="#tags"
          @update:model-value="(ids) => change((d) => setTags(d, ids as ShortId[]))"
          @create="createPlainTag"
        />
      </template>
      <template v-if="opened.has('note')">
        <label :for="INPUT_IDS.note" :class="ROW_LABEL"
          ><span class="pi pi-align-left" aria-hidden="true" /><span class="sr-only"
            >Note</span
          ></label
        >
        <InputText
          :id="INPUT_IDS.note"
          :model-value="draft.description"
          placeholder="Description"
          autocomplete="off"
          fluid
          @update:model-value="(text) => change((d) => setDescription(d, text ?? ''))"
        />
      </template>
    </div>

    <EntryChips :resolved="resolved" :draft="draft" :open="opened" @open="openChip" />
  </div>
</template>
