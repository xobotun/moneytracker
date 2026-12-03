<script setup lang="ts">
import { nextTick, reactive, watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import { unparsedTextsAround } from '@/components/unparsedTexts'
import type { ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import { setIconClass } from '@/icons/sets'
import type { Side } from '@/money/split'
import { KIND_ICONS } from '@/tags/look'
import {
  ACCOUNT_SIDES,
  resetPriceCurrency,
  setAccount,
  setDescription,
  setPriceCurrency,
  setTags,
  type TransactionDraft,
} from '@/transactions/draft'
import AccountAmount from './AccountAmount.vue'
import AccountPicker from './AccountPicker.vue'
import AmountInput from './AmountInput.vue'
import CreateMerchantOffer from './CreateMerchantOffer.vue'
import CurrencyField from './CurrencyField.vue'
import EntryChips, { chipId, type ChipField } from './EntryChips.vue'
import PlaceField from './PlaceField.vue'
import SplitEditor from './SplitEditor.vue'
import TagPicker from './TagPicker.vue'
import WhenField from './WhenField.vue'
import { INPUT_IDS, accountInputId } from './inputIds'
import {
  ACCOUNT_LABELS,
  AUTO_NOTE_FIELD,
  SIGNS,
  SPLIT_BUTTON,
  useDialogFields,
  type DialogFieldsProps,
} from './useDialogFields'

/**
 * The dialog's fields on the phone (2a, UX1–6): what the till needs fits above the keyboard —
 * the amount (the largest text on screen, a faint − or + from the kind) and its currency, the
 * account as a line ("from Revolut · last used"), Merchant (on an income or transfer a Button
 * while empty, §6.4), Category with an icon-only Split Button (split, the parts stand there:
 * `SplitEditor`) — and the rest waits behind a row of chips (`EntryChips`). A phone has no
 * hover, so a derived Merchant or Category says its source in a faint line under it ("from the
 * place", "Rewe's default"), which also describes the input; so does a derived Journey ("under
 * way") once its chip is opened.
 *
 * A tapped chip opens its field above the row, focused, and it stays open (Accounted for closes
 * on its Remove, the focus back on its chip; When holds the date and the time, `WhenField`);
 * `reveal(inputId)` opens the one a refused Save is about to focus (the second amount's dashed
 * Button turns into its field). The inputs keep the PC's ids (`INPUT_IDS`), so one focus map
 * serves both. The Place field (`PlaceField`) asks for the position through `locate`, and opens
 * by itself when nothing matched the position and places are nearby (UX9). In edit mode the Auto
 * note (what an import read, read-only) follows the chips when the row has one; an edit is not the
 * till, so it may scroll.
 *
 * Like the PC's: edits go up as draft changes (`change`), fields report text not committed
 * (`input-pending`), the dialog keeps text that does not parse (`useUnparsedText`; a chip whose
 * field holds some, typed on the PC before a layout swap, opens), `commit()` commits typed text,
 * and `block` marks the input that keeps Save from writing, with the reason under it. What it
 * shares with the PC's layout is `useDialogFields`.
 */
const props = defineProps<DialogFieldsProps>()
const emit = defineEmits<{
  change: [edit: (d: TransactionDraft) => TransactionDraft]
  'input-pending': [inputId: string, pending: boolean]
  locate: []
  'create-merchant': [on: boolean]
}>()

const change = (edit: (d: TransactionDraft) => TransactionDraft) => emit('change', edit)
const {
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
} = useDialogFields(props, change)

/** The account's name, read out for its line: "Account", "From account". */
const accountLabel = (side: Side) =>
  kind.value === 'transfer' ? `${ACCOUNT_LABELS[side]} account` : 'Account'

/** The id of the source line under a derived `inputId`, while one shows. */
const sourceId = (inputId: string, source: string | null) =>
  source ? `${inputId}-source` : undefined
/** What describes `inputId`: the reason under it, then its source. */
const describedBy = (inputId: string, source: string | null) =>
  [reasonId(inputId), sourceId(inputId, source)].filter(Boolean).join(' ') || undefined

// --- chips -------------------------------------------------------------------------------------

/** The chips whose field is open, above the row. */
const opened = reactive(new Set<ChipField>())
/** The inputs in each chip's field; a tapped chip focuses the first (When: the date). */
const CHIP_INPUTS: Record<ChipField, readonly string[]> = {
  when: [INPUT_IDS.date, INPUT_IDS.time],
  place: [INPUT_IDS.place],
  journey: [INPUT_IDS.journey],
  tags: [INPUT_IDS.tags],
  note: [INPUT_IDS.note],
  override: [INPUT_IDS.override],
}

// A field that holds text the dialog kept (typed on the PC, before the layouts swapped) shows it.
const unparsed = unparsedTextsAround()
for (const field of Object.keys(CHIP_INPUTS) as ChipField[]) {
  if (CHIP_INPUTS[field].some((id) => unparsed.has(id))) opened.add(field)
}

async function openChip(field: ChipField): Promise<void> {
  opened.add(field)
  await nextTick()
  document.getElementById(CHIP_INPUTS[field][0]!)?.focus()
}

/** Remove took the day away: its field closes, and the focus goes back to its chip. */
async function closeOverride(): Promise<void> {
  opened.delete('override')
  await nextTick()
  document.getElementById(chipId('override'))?.focus()
}

/**
 * Shows the input a refused Save is about to focus: the second amount's dashed Button turns into
 * the field (F4); a field behind a chip opens the chip.
 */
async function reveal(inputId: string): Promise<void> {
  if (inputId === INPUT_IDS.secondAmount) {
    await secondField.value[0]?.open()
    return
  }
  const field = (Object.keys(CHIP_INPUTS) as ChipField[]).find((f) =>
    CHIP_INPUTS[f].includes(inputId),
  )
  if (field === undefined || opened.has(field)) return
  opened.add(field)
  await nextTick()
}

// UX9: at a place the app does not know, with places nearby, the Place field opens by itself —
// below Category, so nothing the user types in moves, and without the focus (the amount keeps it).
// Only a new expense matches a place to the position.
watch(
  () =>
    props.draft.mode === 'new' &&
    kind.value === 'expense' &&
    props.resolved.place.value === null &&
    position.value.nearby.length > 0,
  (unmatched) => {
    if (unmatched) opened.add('place')
  },
  { immediate: true },
)

defineExpose({ commit, reveal })

/** The icon of a tag kind, as the Tags page draws it: a row's label. */
const kindIcon = (kind: TagKind) => setIconClass(KIND_ICONS[kind])
/** A row's label: its field's icon, the name for screen readers. */
const ROW_LABEL = 'flex justify-center pt-2.5 text-gray-500 dark:text-gray-400'
const REASON = 'text-sm text-red-600 dark:text-red-400'
/** A derived value's source, said under it (as the account line's "· last used"). */
const SOURCE = 'text-xs text-gray-500 dark:text-gray-400'
/** An imported line's hint under its account: on the side that holds the account it is about. */
const accountHint = (side: Side) =>
  props.hints?.account?.value === props.resolved.account[side].value
    ? hintAt('account', props.resolved.account[side].source)
    : null
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- The amount and its currency (a transfer's amounts are in their accounts' currencies). -->
    <div class="flex min-w-0 items-start gap-2">
      <AmountInput
        ref="amountField"
        class="flex-1"
        big
        :aria-label="amountLabel"
        :input-id="INPUT_IDS.amount"
        :model-value="resolved.amount[main].value"
        :currency="resolved.currency[main]"
        :sign="SIGNS[kind]"
        :source="resolved.amount[main].source"
        :invalid="marked(INPUT_IDS.amount)"
        :reason="reasonAt(INPUT_IDS.amount)"
        @update:model-value="typeOn(main, $event)"
        @pending="emit('input-pending', INPUT_IDS.amount, $event)"
      />
      <CurrencyField
        v-if="resolved.priceSide !== null"
        ref="currencyField"
        class="pt-1.5"
        :input-id="INPUT_IDS.currency"
        :code="resolved.priceCurrency.value"
        :source="resolved.priceCurrency.source"
        :offer="resolved.priceCurrencyOffer"
        :invalid="marked(INPUT_IDS.currency)"
        @choose="(code) => change((d) => setPriceCurrency(d, code))"
        @reset="change(resetPriceCurrency)"
        @pending="emit('input-pending', INPUT_IDS.currency, $event)"
      />
    </div>
    <small v-if="hintAt('amount')" data-hint="amount" :class="SOURCE">{{ hintAt('amount') }}</small>

    <div class="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
      <!-- The account(s) as a line each; the second amount beside its account, its rate under. -->
      <template v-for="side in ACCOUNT_SIDES[kind]" :key="side">
        <label
          :id="`${accountInputId(kind, side)}-label`"
          :for="accountInputId(kind, side)"
          :class="ROW_LABEL"
          ><span class="pi pi-wallet" aria-hidden="true" /><span class="sr-only">{{
            accountLabel(side)
          }}</span></label
        >
        <div class="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
          <div class="flex min-w-0 flex-1 flex-col gap-1">
            <AccountPicker
              variant="line"
              :prefix="side"
              :model-value="resolved.account[side].value"
              :input-id="accountInputId(kind, side)"
              :labelledby="`${accountInputId(kind, side)}-label`"
              :describedby="reasonId(accountInputId(kind, side))"
              :source="resolved.account[side].source"
              :exclude="excluded(side)"
              :held-id="heldAccount(side)"
              :invalid="marked(accountInputId(kind, side))"
              @update:model-value="(id) => change((d) => setAccount(d, side, id))"
            />
            <small v-if="accountHint(side)" data-hint="account" :class="SOURCE">{{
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
            variant="line"
            :resolved="resolved"
            :invalid="marked(INPUT_IDS.secondAmount)"
            :reason="reasonAt(INPUT_IDS.secondAmount)"
            @change="change"
            @pending="emit('input-pending', INPUT_IDS.secondAmount, $event)"
          />
        </div>
      </template>

      <template v-if="merchantShown">
        <label :for="INPUT_IDS.merchant" :class="ROW_LABEL"
          ><span :class="kindIcon('merchant')" aria-hidden="true" /><span class="sr-only"
            >Merchant</span
          ></label
        >
        <div class="flex min-w-0 flex-col gap-0.5">
          <TagPicker
            kind="merchant"
            :model-value="resolved.merchant.value"
            :pending="draft.newTags"
            :source="resolved.merchant.source"
            :input-id="INPUT_IDS.merchant"
            :describedby="describedBy(INPUT_IDS.merchant, resolved.merchant.source)"
            placeholder="Merchant"
            @update:model-value="pickTag('merchant')($event)"
            @create="createIn('merchant', $event)"
          />
          <small
            v-if="resolved.merchant.source"
            :id="sourceId(INPUT_IDS.merchant, resolved.merchant.source)"
            :class="SOURCE"
            >{{ resolved.merchant.source }}</small
          >
          <small
            v-if="hintAt('merchant', resolved.merchant.source)"
            data-hint="merchant"
            :class="SOURCE"
            >{{ hintAt('merchant', resolved.merchant.source) }}</small
          >
          <CreateMerchantOffer
            v-if="merchantOffer"
            :name="merchantOffer.name"
            :ticked="merchantOffer.ticked"
            @toggle="emit('create-merchant', $event)"
          />
        </div>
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
        ><span :class="kindIcon('category')" aria-hidden="true" /><span class="sr-only"
          >Category</span
        ></label
      >
      <!-- Split, the parts stand where the category was; its Add a category takes the label. -->
      <div v-if="draft.split" class="flex min-w-0 flex-col gap-1">
        <SplitEditor
          :guessed="guessedPart"
          :stand-in="standIn"
          ref="splitField"
          variant="line"
          :draft="draft"
          :resolved="resolved"
          :block="block"
          @change="change"
          @pending="(inputId, pending) => emit('input-pending', inputId, pending)"
        />
        <small v-if="hintAt('category')" data-hint="category" :class="SOURCE">{{
          hintAt('category')
        }}</small>
      </div>
      <div v-else class="flex min-w-0 flex-col gap-0.5">
        <div class="flex min-w-0 items-start gap-1">
          <TagPicker
            class="flex-1"
            kind="category"
            :model-value="resolved.category.value"
            :pending="draft.newTags"
            :source="resolved.category.source"
            :input-id="INPUT_IDS.category"
            :describedby="describedBy(INPUT_IDS.category, resolved.category.source)"
            :invalid="marked(INPUT_IDS.category)"
            placeholder="Category"
            @update:model-value="pickTag('category')($event)"
            @create="createIn('category', $event)"
          />
          <Button v-bind="SPLIT_BUTTON" @click="split" />
        </div>
        <small
          v-if="resolved.category.source"
          :id="sourceId(INPUT_IDS.category, resolved.category.source)"
          :class="SOURCE"
          >{{ resolved.category.source }}</small
        >
        <small
          v-if="hintAt('category', resolved.category.source)"
          data-hint="category"
          :class="SOURCE"
          >{{ hintAt('category', resolved.category.source) }}</small
        >
        <small
          v-if="reasonAt(INPUT_IDS.category)"
          :id="`${INPUT_IDS.category}-error`"
          :class="REASON"
          >{{ reasonAt(INPUT_IDS.category) }}</small
        >
      </div>

      <!-- The fields opened from their chips, in the chips' order. -->
      <template v-if="opened.has('when')">
        <label :for="INPUT_IDS.date" :class="ROW_LABEL"
          ><span class="pi pi-clock" aria-hidden="true" /><span class="sr-only">When</span></label
        >
        <WhenField
          ref="whenField"
          variant="line"
          part="when"
          :draft="draft"
          :resolved="resolved"
          :stored="stored"
          @change="change"
          @pending="(inputId, pending) => emit('input-pending', inputId, pending)"
        />
      </template>
      <template v-if="opened.has('place')">
        <label :for="INPUT_IDS.place" :class="ROW_LABEL"
          ><span :class="kindIcon('location')" aria-hidden="true" /><span class="sr-only"
            >Place</span
          ></label
        >
        <PlaceField
          variant="line"
          :draft="draft"
          :resolved="resolved"
          :position="position"
          @change="change"
          @locate="emit('locate')"
        />
      </template>
      <template v-if="opened.has('journey') && kind !== 'transfer'">
        <label :for="INPUT_IDS.journey" :class="ROW_LABEL"
          ><span :class="kindIcon('journey')" aria-hidden="true" /><span class="sr-only"
            >Journey</span
          ></label
        >
        <div class="flex min-w-0 flex-col gap-0.5">
          <TagPicker
            kind="journey"
            :model-value="resolved.journey.value"
            :pending="draft.newTags"
            :source="resolved.journey.source"
            :input-id="INPUT_IDS.journey"
            :describedby="sourceId(INPUT_IDS.journey, resolved.journey.source)"
            placeholder="Journey"
            @update:model-value="pickTag('journey')($event)"
            @create="createIn('journey', $event)"
          />
          <small
            v-if="resolved.journey.source"
            :id="sourceId(INPUT_IDS.journey, resolved.journey.source)"
            :class="SOURCE"
            >{{ resolved.journey.source }}</small
          >
        </div>
      </template>
      <template v-if="opened.has('tags')">
        <label :for="INPUT_IDS.tags" :class="ROW_LABEL"
          ><span :class="kindIcon('tag')" aria-hidden="true" /><span class="sr-only"
            >Tags</span
          ></label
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
          data-plain-enter
          fluid
          @update:model-value="(text) => change((d) => setDescription(d, text ?? ''))"
        />
      </template>
      <template v-if="opened.has('override')">
        <label :for="INPUT_IDS.override" :class="ROW_LABEL"
          ><span class="pi pi-calendar" aria-hidden="true" /><span class="sr-only"
            >Accounted for</span
          ></label
        >
        <WhenField
          ref="overrideField"
          variant="line"
          part="override"
          :draft="draft"
          :resolved="resolved"
          @change="change"
          @pending="(inputId, pending) => emit('input-pending', inputId, pending)"
          @remove-override="closeOverride"
        />
      </template>
    </div>

    <EntryChips
      :resolved="resolved"
      :draft="draft"
      :open="opened"
      :position-status="position.status"
      @open="openChip"
    />

    <!-- What an import read (edit mode), read-only, after the chips. -->
    <div v-if="autoNote" class="flex min-w-0 flex-col gap-1">
      <label :for="INPUT_IDS.autoNote" class="text-sm text-gray-600 dark:text-gray-300"
        >Auto note</label
      >
      <Textarea v-bind="AUTO_NOTE_FIELD" :model-value="autoNote" />
    </div>
  </div>
</template>
