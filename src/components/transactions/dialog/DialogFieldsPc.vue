<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { TagKind, Transaction } from '@/db/types'
import type { Side } from '@/money/split'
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
import TagPicker from './TagPicker.vue'
import { INPUT_IDS, accountInputId, type SaveBlock } from './inputIds'

/**
 * The dialog's fields on the PC (2d, UX16): every field open, labelled, in tab order — Amount and
 * its currency, the account(s) with the second amount beside its account, Merchant, Category,
 * Tags, Note. On an income or transfer Merchant waits behind a Button at the end while empty
 * (§6.4). Edits go up as draft changes (`change`); a field whose text is not committed or does not
 * parse says so (`input-pending`, `input-error`), and `commit()` commits typed text at once.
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

/**
 * The second amount shows with two currencies, and whenever the sides differ: a fee in one
 * currency (100.00 € → 99.50 €) must reopen as saved.
 */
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
const accountLabel = (side: Side) => (kind.value === 'transfer' ? ACCOUNT_LABELS[side] : 'Account')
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
const merchantPicker = ref<InstanceType<typeof TagPicker> | null>(null)
async function openMerchant(): Promise<void> {
  merchantOpened.value = true
  await nextTick()
  merchantPicker.value?.focus()
}

// --- committing --------------------------------------------------------------------------------

const currencyField = ref<InstanceType<typeof CurrencyField> | null>(null)

/** Commits the text typed and not yet committed: Save reads the draft right after. */
function commit(): void {
  amountField.value?.commit()
  for (const field of secondField.value) field.commit()
  currencyField.value?.commit()
}

defineExpose({ commit })

const LABEL = 'pt-2.5 text-sm text-gray-600 dark:text-gray-300'
const REASON = 'text-sm text-red-600 dark:text-red-400'
</script>

<template>
  <div class="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-4 gap-y-3">
    <!-- Amount and its currency (a transfer's amounts are in their accounts' currencies). -->
    <label :for="INPUT_IDS.amount" :class="LABEL">Amount</label>
    <div class="flex min-w-0 items-start gap-2">
      <AmountInput
        ref="amountField"
        class="flex-1"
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

    <!-- The account(s); the second amount beside the account it is in. -->
    <template v-for="side in ACCOUNT_SIDES[kind]" :key="side">
      <label
        :id="`${accountInputId(kind, side)}-label`"
        :for="accountInputId(kind, side)"
        :class="LABEL"
        >{{ accountLabel(side) }}</label
      >
      <div class="flex min-w-0 items-start gap-2">
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <AccountPicker
            variant="field"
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
          class="w-40 shrink-0"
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
      <label :for="INPUT_IDS.merchant" :class="LABEL">Merchant</label>
      <TagPicker
        ref="merchantPicker"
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

    <label :for="INPUT_IDS.category" :class="LABEL">Category</label>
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

    <label :for="INPUT_IDS.tags" :class="LABEL">Tags</label>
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

    <label :for="INPUT_IDS.note" :class="LABEL">Note</label>
    <InputText
      :id="INPUT_IDS.note"
      :model-value="draft.description"
      placeholder="Description"
      autocomplete="off"
      fluid
      @update:model-value="(text) => change((d) => setDescription(d, text ?? ''))"
    />

    <div v-if="!merchantShown" class="col-start-2">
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
  </div>
</template>
