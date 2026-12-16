<script setup lang="ts">
import { watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Textarea from 'primevue/textarea'
import type { TagKind } from '@/db/types'
import { setIconClass } from '@/icons/sets'
import type { Side } from '@/money/split'
import { KIND_ICONS } from '@/tags/look'
import { ACCOUNT_SIDES, type TransactionDraft } from '@/transactions/draft'
import AccountAmount from './AccountAmount.vue'
import AccountPicker from './AccountPicker.vue'
import AmountInput from './AmountInput.vue'
import CreateMerchantOffer from './CreateMerchantOffer.vue'
import CurrencyField from './CurrencyField.vue'
import EntryChips from './EntryChips.vue'
import PhoneRowLabel from './PhoneRowLabel.vue'
import PlaceField from './PlaceField.vue'
import SplitEditor from './SplitEditor.vue'
import TagPicker from './TagPicker.vue'
import WhenField from './WhenField.vue'
import { INPUT_IDS, accountInputId } from './inputIds'
import { usePhoneChips } from './usePhoneChips'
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
 * Button turns into its field). Which chips are open and how they open is `usePhoneChips`. The
 * inputs keep the PC's ids (`INPUT_IDS`), so one focus map
 * serves both. The Place field (`PlaceField`) asks for the position through `locate`, and opens
 * by itself when nothing matched the position and places are nearby (UX9). In edit mode the Auto
 * note (what an import read, read-only) follows the chips when the row has one; an edit is not the
 * till, so it may scroll.
 *
 * On a transfer Merchant, Category and Place wait behind "More fields" under the accounts, and
 * show there together once it is pressed or one of them holds something (MTKR-314,
 * `useDialogFields`); the chip row then has no Place chip. `reveal` opens them for a refused Save.
 *
 * Like the PC's: edits go up as draft changes (`change`), fields report text not committed
 * (`input-pending`), the dialog keeps text that does not parse (`useUnparsedText`; a chip whose
 * field holds some, typed on the PC before a layout swap, opens), `commit()` commits typed text,
 * and `block` marks the input that keeps Save from writing, with the reason under it. What it
 * shares with the PC's layout, the fields' bindings included, is `useDialogFields`.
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
  position,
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

/** The account's name, read out for its line: "Account", "From account". */
const accountLabel = (side: Side) =>
  kind.value === 'transfer' ? `${ACCOUNT_LABELS[side]} account` : 'Account'

/** The id of the source line under a derived `inputId`, while one shows. */
const sourceId = (inputId: string, source: string | null) =>
  source ? `${inputId}-source` : undefined
/** What describes `inputId`: the reason under it, then its source. */
const describedBy = (inputId: string, source: string | null) =>
  [reasonId(inputId), sourceId(inputId, source)].filter(Boolean).join(' ') || undefined

const { opened, openChip, closeOverride, reveal: revealChip } = usePhoneChips(secondField)

/**
 * Shows the input a refused Save is about to focus: a transfer's Merchant, Category or Place
 * opens "More fields"; the rest as the chips do.
 */
async function reveal(inputId: string): Promise<void> {
  if (kind.value === 'transfer' && inMoreFields(inputId)) {
    if (!moreShown.value) await openMore(false)
    return
  }
  await revealChip(inputId)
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
</script>

<template>
  <div class="flex flex-col gap-3">
    <!-- The amount and its currency (a transfer's amounts are in their accounts' currencies). -->
    <div class="flex min-w-0 items-start gap-2">
      <AmountInput ref="amountField" class="flex-1" big v-bind="amountBind()" />
      <CurrencyField
        v-if="resolved.priceSide !== null"
        ref="currencyField"
        class="pt-1.5"
        v-bind="currencyBind()"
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
            <AccountPicker variant="line" :prefix="side" v-bind="accountBind(side)" />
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
            v-bind="secondBind()"
          />
        </div>
      </template>

      <!-- A transfer's Merchant, Category and Place, behind "More fields" until it opens. -->
      <div v-if="!moreShown" class="col-start-2">
        <Button v-bind="MORE_FIELDS_BUTTON" @click="openMore(false)" />
      </div>
      <template v-else-if="merchantShown">
        <PhoneRowLabel :for="INPUT_IDS.merchant" :icon="kindIcon('merchant')" name="Merchant" />
        <div class="flex min-w-0 flex-col gap-0.5">
          <TagPicker
            leaf-only
            v-bind="tagBind('merchant', 'Merchant')"
            :describedby="describedBy(INPUT_IDS.merchant, resolved.merchant.source)"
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

      <template v-if="moreShown">
        <PhoneRowLabel :for="INPUT_IDS.category" :icon="kindIcon('category')" name="Category" />
        <!-- Split, the parts stand where the category was; its Add a category takes the label. -->
        <div v-if="draft.split" class="flex min-w-0 flex-col gap-1">
          <SplitEditor ref="splitField" variant="line" v-bind="splitBind()" />
          <small v-if="hintAt('category')" data-hint="category" :class="SOURCE">{{
            hintAt('category')
          }}</small>
        </div>
        <div v-else class="flex min-w-0 flex-col gap-0.5">
          <div class="flex min-w-0 items-start gap-1">
            <TagPicker
              class="flex-1"
              leaf-only
              v-bind="tagBind('category', 'Category')"
              :describedby="describedBy(INPUT_IDS.category, resolved.category.source)"
              :invalid="marked(INPUT_IDS.category)"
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
      </template>

      <!-- A transfer's Place stands with its other rarely used fields, not behind a chip. -->
      <template v-if="kind === 'transfer' && moreShown">
        <PhoneRowLabel :for="INPUT_IDS.place" :icon="kindIcon('location')" name="Place" />
        <PlaceField variant="line" leaf-only v-bind="placeBind()" />
      </template>

      <!-- The fields opened from their chips, in the chips' order. -->
      <template v-if="opened.has('when')">
        <PhoneRowLabel :for="INPUT_IDS.date" icon="pi pi-clock" name="When" />
        <WhenField ref="whenField" variant="line" v-bind="whenBind('when')" />
      </template>
      <template v-if="opened.has('place') && kind !== 'transfer'">
        <PhoneRowLabel :for="INPUT_IDS.place" :icon="kindIcon('location')" name="Place" />
        <PlaceField variant="line" leaf-only v-bind="placeBind()" />
      </template>
      <template v-if="opened.has('journey') && kind !== 'transfer'">
        <PhoneRowLabel :for="INPUT_IDS.journey" :icon="kindIcon('journey')" name="Journey" />
        <div class="flex min-w-0 flex-col gap-0.5">
          <TagPicker
            leaf-only
            v-bind="tagBind('journey', 'Journey')"
            :describedby="sourceId(INPUT_IDS.journey, resolved.journey.source)"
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
        <PhoneRowLabel :for="INPUT_IDS.tags" :icon="kindIcon('tag')" name="Tags" />
        <TagPicker v-bind="tagsBind()" />
      </template>
      <template v-if="opened.has('note')">
        <PhoneRowLabel :for="INPUT_IDS.note" icon="pi pi-align-left" name="Note" />
        <InputText v-bind="noteBind()" />
      </template>
      <template v-if="opened.has('override')">
        <PhoneRowLabel :for="INPUT_IDS.override" icon="pi pi-calendar" name="Accounted for" />
        <WhenField
          ref="overrideField"
          variant="line"
          v-bind="whenBind('override')"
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
