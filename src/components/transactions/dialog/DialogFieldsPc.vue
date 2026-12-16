<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import { unparsedTextsAround } from '@/components/unparsedTexts'
import type { Side } from '@/money/split'
import { ACCOUNT_SIDES, type TransactionDraft } from '@/transactions/draft'
import AccountAmount from './AccountAmount.vue'
import AccountPicker from './AccountPicker.vue'
import AmountInput from './AmountInput.vue'
import CreateMerchantOffer from './CreateMerchantOffer.vue'
import CurrencyField from './CurrencyField.vue'
import PlaceField from './PlaceField.vue'
import SplitEditor from './SplitEditor.vue'
import TagPicker from './TagPicker.vue'
import WhenField from './WhenField.vue'
import { INPUT_IDS, accountInputId } from './inputIds'
import {
  ACCOUNT_LABELS,
  AUTO_NOTE_FIELD,
  MORE_FIELDS_BUTTON,
  SPLIT_BUTTON,
  inMoreFields,
  useDialogFields,
  type DialogFieldsProps,
} from './useDialogFields'

/**
 * The dialog's fields on the PC (2d, UX16): every field open, labelled, in tab order — Amount and
 * its currency, the account(s) with the second amount beside its account, Merchant, Category
 * with its Split Button (split, the parts stand there: `SplitEditor`), When (`WhenField`: the
 * date and time, and a Button "Accounted for another day" that opens a row for that day, shown
 * too while the draft has one; Remove closes it), Place, Journey (not on a transfer), Tags,
 * Note, and in edit mode the Auto note (what an import read, read-only) when the row has one. On
 * an income Merchant waits behind a Button at the end while empty (§6.4). On a transfer Merchant,
 * Category and Place wait behind "More fields" after To, and show there together once it is
 * pressed or one of them holds something (MTKR-314, `useDialogFields`); `reveal` shows them for a
 * refused Save that points at one. The Place field (`PlaceField`) asks for the position through `locate`.
 *
 * Edits go up as draft changes (`change`); a field whose text is not committed says so
 * (`input-pending`), the dialog keeps text that does not parse (`useUnparsedText`; the
 * Accounted-for row opens for one), and `commit()` commits typed text at once. `block` marks the
 * input that keeps Save from writing, with the reason under it. What it shares with the phone's
 * layout is `useDialogFields`.
 */
const props = defineProps<DialogFieldsProps>()
const emit = defineEmits<{
  change: [edit: (d: TransactionDraft) => TransactionDraft]
  'input-pending': [inputId: string, pending: boolean]
  locate: []
  'create-merchant': [on: boolean]
  'add-account': [side: Side]
}>()

const change = (edit: (d: TransactionDraft) => TransactionDraft) => emit('change', edit)
const {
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
  second,
  hintAt,
  marked,
  reasonAt,
  reasonId,
  amountField,
  secondField,
  currencyField,
  showSecond,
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
} = useDialogFields(props, change, {
  pending: (inputId, pending) => emit('input-pending', inputId, pending),
  locate: () => emit('locate'),
  addAccount: (side) => emit('add-account', side),
})

/** The account's label: "Account"; a transfer's "From" and "To". */
const accountLabel = (side: Side) => (kind.value === 'transfer' ? ACCOUNT_LABELS[side] : 'Account')

// --- accounted for another day ----------------------------------------------------------------

/** The Button that opens the day's row; it takes the focus back when Remove closes the row. */
const OVERRIDE_BUTTON_ID = 'transaction-override-open'
/**
 * Open once asked for by its Button, once the draft has a day (a stored one) or with text the
 * dialog kept for it (typed on the phone, before a layout swap), and until Remove: a day emptied
 * in the field (none) leaves the row where the user is, as on the phone.
 */
const overrideOpen = ref(unparsedTextsAround().has(INPUT_IDS.override))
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

/** A refused Save pointing at a transfer's Merchant, Category or Place: "More fields" opens first. */
async function reveal(inputId: string): Promise<void> {
  if (kind.value !== 'transfer' || moreShown.value || !inMoreFields(inputId)) return
  await openMore()
}

defineExpose({ commit, reveal })

const LABEL = 'pt-2.5 text-sm text-gray-600 dark:text-gray-300'
const NOTE = 'text-sm text-gray-500 dark:text-gray-400'
const REASON = 'text-sm text-red-600 dark:text-red-400'
</script>

<template>
  <div class="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-4 gap-y-2">
    <!-- Amount and its currency (a transfer's amounts are in their accounts' currencies). -->
    <label :for="INPUT_IDS.amount" :class="LABEL">Amount</label>
    <div class="flex min-w-0 flex-col gap-1">
      <div class="flex min-w-0 items-start gap-2">
        <AmountInput ref="amountField" class="flex-1" v-bind="amountBind()" />
        <CurrencyField
          v-if="resolved.priceSide !== null"
          ref="currencyField"
          v-bind="currencyBind()"
        />
      </div>
      <small v-if="hintAt('amount')" data-hint="amount" :class="NOTE">{{ hintAt('amount') }}</small>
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
          <AccountPicker variant="field" v-bind="accountBind(side)" />
          <small v-if="accountHint(side)" data-hint="account" :class="NOTE">{{
            accountHint(side)
          }}</small>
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
          v-bind="secondBind()"
        />
      </div>
    </template>

    <!-- A transfer's Merchant, Category and Place, behind "More fields" until it opens. -->
    <div v-if="!moreShown" class="col-start-2">
      <Button v-bind="MORE_FIELDS_BUTTON" @click="openMore()" />
    </div>

    <template v-if="merchantShown">
      <label :for="INPUT_IDS.merchant" :class="LABEL">Merchant</label>
      <div class="flex min-w-0 flex-col gap-1">
        <TagPicker v-bind="tagBind('merchant', 'Merchant')" />
        <small v-if="hintAt('merchant')" data-hint="merchant" :class="NOTE">{{
          hintAt('merchant')
        }}</small>
        <CreateMerchantOffer
          v-if="merchantOffer"
          :name="merchantOffer.name"
          :ticked="merchantOffer.ticked"
          @toggle="emit('create-merchant', $event)"
        />
      </div>
    </template>

    <!-- Split, the parts stand where the category was; its Add a category takes the label. -->
    <template v-if="moreShown">
      <label :for="INPUT_IDS.category" :class="LABEL">Category</label>
      <div v-if="draft.split" class="flex min-w-0 flex-col gap-1">
        <SplitEditor ref="splitField" variant="field" v-bind="splitBind()" />
        <small v-if="hintAt('category')" data-hint="category" :class="NOTE">{{
          hintAt('category')
        }}</small>
      </div>
      <div v-else class="flex min-w-0 flex-col gap-1">
        <div class="flex min-w-0 items-start gap-2">
          <TagPicker
            class="flex-1"
            v-bind="tagBind('category', 'Category')"
            :describedby="reasonId(INPUT_IDS.category)"
            :invalid="marked(INPUT_IDS.category)"
          />
          <Button v-bind="SPLIT_BUTTON" @click="split" />
        </div>
        <small v-if="hintAt('category')" data-hint="category" :class="NOTE">{{
          hintAt('category')
        }}</small>
        <small
          v-if="reasonAt(INPUT_IDS.category)"
          :id="`${INPUT_IDS.category}-error`"
          :class="REASON"
          >{{ reasonAt(INPUT_IDS.category) }}</small
        >
      </div>
    </template>

    <!-- A transfer's Place stands with its other rarely used fields. -->
    <template v-if="kind === 'transfer' && moreShown">
      <label :for="INPUT_IDS.place" :class="LABEL">Place</label>
      <PlaceField variant="field" v-bind="placeBind()" />
    </template>

    <label :for="INPUT_IDS.date" :class="LABEL">When</label>
    <div class="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
      <WhenField ref="whenField" variant="field" v-bind="whenBind('when')" />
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
        v-bind="whenBind('override')"
        @remove-override="closeOverride"
      />
    </template>

    <template v-if="kind !== 'transfer'">
      <label :for="INPUT_IDS.place" :class="LABEL">Place</label>
      <PlaceField variant="field" v-bind="placeBind()" />
    </template>

    <!-- A transfer takes no journey. -->
    <template v-if="kind !== 'transfer'">
      <label :for="INPUT_IDS.journey" :class="LABEL">Journey</label>
      <TagPicker v-bind="tagBind('journey', 'Journey')" />
    </template>

    <label :for="INPUT_IDS.tags" :class="LABEL">Tags</label>
    <TagPicker v-bind="tagsBind()" />

    <label :for="INPUT_IDS.note" :class="LABEL">Note</label>
    <InputText v-bind="noteBind()" />

    <!-- What an import read (edit mode), read-only, right after the note. -->
    <template v-if="autoNote">
      <label :for="INPUT_IDS.autoNote" :class="LABEL">Auto note</label>
      <Textarea v-bind="AUTO_NOTE_FIELD" :model-value="autoNote" />
    </template>

    <div v-if="!merchantShown && kind !== 'transfer'" class="col-start-2">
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
