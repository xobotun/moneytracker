<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import type { ShortId } from '@/db/shortId'
import type { Side } from '@/money/split'
import {
  ACCOUNT_SIDES,
  resetAccount,
  resetAmount,
  resetPriceCurrency,
  resetTag,
  setAccount,
  setDescription,
  setPriceCurrency,
  setTags,
  type TransactionDraft,
} from '@/transactions/draft'
import AccountAmount from './AccountAmount.vue'
import AccountPicker from './AccountPicker.vue'
import AmountInput from './AmountInput.vue'
import CurrencyField from './CurrencyField.vue'
import PlaceField from './PlaceField.vue'
import SplitEditor from './SplitEditor.vue'
import TagPicker from './TagPicker.vue'
import WhenField from './WhenField.vue'
import { INPUT_IDS, accountInputId } from './inputIds'
import {
  ACCOUNT_LABELS,
  SIGNS,
  SPLIT_BUTTON,
  useDialogFields,
  type DialogFieldsProps,
} from './useDialogFields'

/**
 * The dialog's fields on the PC (2d, UX16): every field open, labelled, in tab order — Amount and
 * its currency, the account(s) with the second amount beside its account, Merchant, Category
 * with its Split Button (split, the parts stand there: `SplitEditor`), When (`WhenField`: the
 * date and time, and a Button "Accounted for another day" that opens a row for that day, shown
 * too while the draft has one; Remove closes it), Place, Journey (not on a transfer), Tags,
 * Note. On an income or transfer
 * Merchant waits behind a Button at the end while empty (§6.4). The Place
 * field (`PlaceField`) asks for the position through `locate`. Edits go up as draft changes
 * (`change`); a field whose text is not committed or does not parse says so
 * (`input-pending`, `input-error`), and `commit()` commits typed text at once. `block` marks the
 * input that keeps Save from writing, with the reason under it. What it shares with the phone's
 * layout is `useDialogFields`.
 */
const props = defineProps<DialogFieldsProps>()
const emit = defineEmits<{
  change: [edit: (d: TransactionDraft) => TransactionDraft]
  'input-error': [inputId: string, reason: string | null]
  'input-pending': [inputId: string, pending: boolean]
  locate: []
}>()

const change = (edit: (d: TransactionDraft) => TransactionDraft) => emit('change', edit)
const {
  kind,
  main,
  second,
  position,
  marked,
  reasonAt,
  reasonId,
  amountField,
  secondField,
  currencyField,
  showSecond,
  amountName,
  typeOn,
  accountName,
  heldAccount,
  excluded,
  createIn,
  createPlainTag,
  pickTag,
  merchantShown,
  openMerchant,
  splitField,
  split,
  whenField,
  overrideField,
  commit,
} = useDialogFields(props, change)

/** The account's label: "Account"; a transfer's "From" and "To". */
const accountLabel = (side: Side) => (kind.value === 'transfer' ? ACCOUNT_LABELS[side] : 'Account')

// --- accounted for another day ----------------------------------------------------------------

/** The Button that opens the day's row; it takes the focus back when Remove closes the row. */
const OVERRIDE_BUTTON_ID = 'transaction-override-open'
/**
 * Open once asked for by its Button or once the draft has a day (a stored one), and until Remove:
 * a day emptied in the field (none) leaves the row where the user is, as on the phone.
 */
const overrideOpen = ref(false)
watch(
  () => props.draft.overrideDay,
  (day) => {
    if (day !== null) overrideOpen.value = true
  },
  { immediate: true },
)

async function openOverride(): Promise<void> {
  overrideOpen.value = true
  await nextTick()
  document.getElementById(INPUT_IDS.override)?.focus()
}

async function closeOverride(): Promise<void> {
  overrideOpen.value = false
  await nextTick()
  document.getElementById(OVERRIDE_BUTTON_ID)?.focus()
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
        :target-name="amountName"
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

    <!-- The account(s); the second amount beside the account it is in, its rate under both. -->
    <template v-for="side in ACCOUNT_SIDES[kind]" :key="side">
      <label
        :id="`${accountInputId(kind, side)}-label`"
        :for="accountInputId(kind, side)"
        :class="LABEL"
        >{{ accountLabel(side) }}</label
      >
      <div class="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1.5">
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
        <AccountAmount
          v-if="showSecond && side === second"
          ref="secondField"
          variant="field"
          :resolved="resolved"
          :invalid="marked(INPUT_IDS.secondAmount)"
          :reason="reasonAt(INPUT_IDS.secondAmount)"
          @change="change"
          @error="emit('input-error', INPUT_IDS.secondAmount, $event)"
          @pending="emit('input-pending', INPUT_IDS.secondAmount, $event)"
        />
      </div>
    </template>

    <template v-if="merchantShown">
      <label :for="INPUT_IDS.merchant" :class="LABEL">Merchant</label>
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

    <!-- Split, the parts stand where the category was; its Add a category takes the label. -->
    <label :for="INPUT_IDS.category" :class="LABEL">Category</label>
    <SplitEditor
      v-if="draft.split"
      ref="splitField"
      variant="field"
      :draft="draft"
      :resolved="resolved"
      :block="block"
      @change="change"
      @error="(inputId, reason) => emit('input-error', inputId, reason)"
      @pending="(inputId, pending) => emit('input-pending', inputId, pending)"
    />
    <div v-else class="flex min-w-0 flex-col gap-1">
      <div class="flex min-w-0 items-start gap-2">
        <TagPicker
          class="flex-1"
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
        <Button v-bind="SPLIT_BUTTON" @click="split" />
      </div>
      <small
        v-if="reasonAt(INPUT_IDS.category)"
        :id="`${INPUT_IDS.category}-error`"
        :class="REASON"
        >{{ reasonAt(INPUT_IDS.category) }}</small
      >
    </div>

    <label :for="INPUT_IDS.date" :class="LABEL">When</label>
    <div class="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
      <WhenField
        ref="whenField"
        variant="field"
        part="when"
        :draft="draft"
        :resolved="resolved"
        :stored="stored"
        @change="change"
        @error="(inputId, reason) => emit('input-error', inputId, reason)"
        @pending="(inputId, pending) => emit('input-pending', inputId, pending)"
      />
      <Button
        v-if="!overrideOpen"
        :id="OVERRIDE_BUTTON_ID"
        type="button"
        icon="pi pi-calendar-plus"
        label="Accounted for another day"
        text
        severity="secondary"
        @click="openOverride"
      />
    </div>
    <template v-if="overrideOpen">
      <label :for="INPUT_IDS.override" :class="LABEL">Accounted for</label>
      <WhenField
        ref="overrideField"
        variant="field"
        part="override"
        :draft="draft"
        :resolved="resolved"
        @change="change"
        @error="(inputId, reason) => emit('input-error', inputId, reason)"
        @pending="(inputId, pending) => emit('input-pending', inputId, pending)"
        @remove-override="closeOverride"
      />
    </template>

    <label :for="INPUT_IDS.place" :class="LABEL">Place</label>
    <PlaceField
      variant="field"
      :draft="draft"
      :resolved="resolved"
      :position="position"
      @change="change"
      @locate="emit('locate')"
    />

    <!-- A transfer takes no journey. -->
    <template v-if="kind !== 'transfer'">
      <label :for="INPUT_IDS.journey" :class="LABEL">Journey</label>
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
