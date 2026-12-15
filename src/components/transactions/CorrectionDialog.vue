<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import DateInput from '@/components/DateInput.vue'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import MoneyText from '@/components/MoneyText.vue'
import TimeInput from '@/components/TimeInput.vue'
import ZonePicker from '@/components/ZonePicker.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { STICKY_FOOTER } from '@/components/refusedSave'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { useCloseOnEscape } from '@/components/budgets/closeOnEscape'
import { ACCOUNT_ICON } from '@/components/accounts/accountForm'
import AmountInput from '@/components/transactions/dialog/AmountInput.vue'
import TagPicker from '@/components/transactions/dialog/TagPicker.vue'
import { getTransactionsRepository } from '@/db/init'
import { momentAt, wallOf, type LocalMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { AccountLeg } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { BalanceCorrection } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { FALLBACK_ZONE, deviceZone } from '@/db/SyncedSettingKey'
import { DEVICE_ZONE_WORDS } from '@/format/zoneName'
import { useAccountsStore } from '@/stores/accounts'
import { useTransactionsStore } from '@/stores/transactions'
import {
  correctionFormOf,
  correctionPatch,
  formDifference,
  formMoment,
  formRefusal,
  newCorrectionForm,
  pickFormZone,
  type CorrectionForm,
} from '@/transactions/correctionForm'
import { balanceBefore } from '@/transactions/runningBalance'

/**
 * Correct an account's balance (docs/plans/2026-11-29-balance-corrections-design.md §5): type how
 * much it holds, and when; the app works out the difference. A new correction for `accountId`,
 * or `correction` to edit (its account stays). Under the amount, faint, the app's own balance at
 * that moment and the difference the amount typed makes, both following the day and time. The
 * moment is now until a day or time is typed (faint: derived); an edit shows its own and keeps
 * its zone. The zone (`ZonePicker`) is the device's for a new correction, faint, until another is
 * picked (now keeps its instant there, a typed day and time their wall clock); an edit's is its
 * own, and another picked keeps its wall clock (`formMoment`). Save is refused until an amount is typed. The amount may be below zero (an overdraft):
 * typed with a minus, or turned round by "±", as a phone's number pad has no minus. An optional
 * category, a label only (ACCT-07.15): one, never split, from the live, active categories (the
 * transaction dialog's picker, with no "Create": a correction saves no new tags); one it holds
 * that is deleted or archived shows so. An edit can be deleted, after a question
 * in the footer; the page offers Undo (`deleted`).
 */
const props = defineProps<{
  /** The account a new correction is for; null when editing. */
  accountId: ShortId | null
  /** The correction to edit; null for a new one. */
  correction: BalanceCorrection | null
}>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ deleted: [id: UUID] }>()

const accounts = useAccountsStore()
const transactions = useTransactionsStore()

const IDS = {
  amount: 'correction-amount',
  date: 'correction-date',
  time: 'correction-time',
  zone: 'correction-zone',
  category: 'correction-category',
}

const form = ref<CorrectionForm>(newCorrectionForm())
/** The device's zone (one reader: the synced settings' `deviceZone`). */
const ownZone = () => deviceZone() ?? FALLBACK_ZONE
/** The moment the dialog opened: what "now" saves. */
const now = shallowRef<LocalMoment>(momentAt(new Date(), ownZone()))
/** The account's history, read when the dialog opens: what the app's balance then comes from. */
const legs = shallowRef<AccountLeg[] | null>(null)
const submitted = ref(false)
const saving = ref(false)
const confirmingDelete = ref(false)
const error = ref<string | null>(null)
/** Why the amount, date or time text is no value, by input id (each field says it). */
const unparsed = ref(new Map<string, string>())
/** The date's calendar is open: Escape closes it, not the dialog (every open dialog hears it). */
const calendarOpen = ref(false)
/** The category's list is open: Escape closes it, not the dialog. */
const categoryListOpen = ref(false)
const closeOnEscape = useCloseOnEscape(() => calendarOpen.value || categoryListOpen.value)
const amountField = ref<{ commit(): void } | null>(null)
const dateField = ref<{ commit(): void } | null>(null)
const timeField = ref<{ commit(): void } | null>(null)

const accountOf = computed(() => props.correction?.account_id ?? props.accountId)
const account = computed(() =>
  accountOf.value === null ? undefined : accounts.byId.get(accountOf.value),
)
const currency = computed(
  () => props.correction?.balance.currency ?? account.value?.balance.currency ?? 'EUR',
)

let opened = ''
const discardGuard = useDiscardGuard({
  hasChanges: () => JSON.stringify(form.value) !== opened,
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

watch(
  visible,
  (open) => {
    if (!open) return
    form.value = props.correction ? correctionFormOf(props.correction) : newCorrectionForm()
    opened = JSON.stringify(form.value)
    now.value = momentAt(new Date(), ownZone())
    submitted.value = false
    saving.value = false
    confirmingDelete.value = false
    categoryListOpen.value = false
    error.value = null
    unparsed.value = new Map()
    discardGuard.keepEditing()
    void readLegs()
  },
  { immediate: true },
)

async function readLegs() {
  const id = accountOf.value
  legs.value = null
  if (id === null) return
  try {
    const read = await getTransactionsRepository().accountLegs(id)
    if (accountOf.value === id) legs.value = read
  } catch (e) {
    error.value = `Could not read the account's balance. ${(e as Error).message}`
  }
}

const stored = computed(() => props.correction?.corrected_at ?? null)
const moment = computed(() => formMoment(form.value, { stored: stored.value, now: now.value }))
/** The day and time shown: what is typed, else the derived moment's wall clock. */
const shown = computed(() => form.value.when ?? wallOf(moment.value))
/** "now" while a new correction's moment is derived; an edit's own moment shows as typed. */
const whenSource = computed(() => (form.value.when === null && !props.correction ? 'now' : null))
/** A new correction's zone is derived (the device's) until another is picked; an edit's is its own. */
const zoneDerived = computed(() => !props.correction && moment.value.zone === now.value.zone)

function pickZone(zone: string) {
  form.value = pickFormZone(form.value, zone, { stored: stored.value, now: now.value })
}

/** The app's balance just before the correction: its own, or a new one's at the moment shown. */
const before = computed(() =>
  legs.value === null
    ? null
    : balanceBefore(legs.value, currency.value, {
        at: moment.value.local,
        id: props.correction?.id ?? null,
      }),
)
const difference = computed(() => formDifference(form.value, before.value))

const refusal = computed(() => (submitted.value ? formRefusal(form.value) : null))
/** Why the date or time text is no value, said under them (the amount says its own). */
const whenReasons = computed(() =>
  [IDS.date, IDS.time].flatMap((id) => {
    const reason = unparsed.value.get(id)
    return reason === undefined ? [] : [{ id, reason }]
  }),
)

function typeWhen(part: 'day' | 'time', value: string | null) {
  if (value === null) return // no date or time: the field says why, the last good one stays
  form.value = { ...form.value, when: { ...shown.value, [part]: value } }
}

function onUnparsed(inputId: string, reason: string | null) {
  const next = new Map(unparsed.value)
  if (reason === null) next.delete(inputId)
  else next.set(inputId, reason)
  unparsed.value = next
}

/** The category picked (a label only); null for none. */
function pickCategory(id: ShortId | ShortId[] | null) {
  form.value = { ...form.value, categoryId: Array.isArray(id) ? (id[0] ?? null) : id }
}

/** The amount below zero, or back above it: what is typed is committed first. */
function flipSign() {
  amountField.value?.commit()
  const b = form.value.balance
  if (b === null || b.value === 0) return
  form.value = { ...form.value, balance: moneyAmount(-b.value, b.scale, b.currency) }
}

async function save() {
  amountField.value?.commit()
  dateField.value?.commit()
  timeField.value?.commit()
  submitted.value = true
  if (formRefusal(form.value) !== null || unparsed.value.size > 0) return
  const balance = form.value.balance!
  const note = form.value.note.trim() === '' ? null : form.value.note.trim()
  saving.value = true
  error.value = null
  try {
    if (props.correction) {
      const patch = correctionPatch(props.correction, form.value, moment.value)
      await transactions.updateCorrection(props.correction.id, patch)
    } else if (accountOf.value !== null) {
      await transactions.createCorrection({
        account_id: accountOf.value,
        balance,
        corrected_at: moment.value,
        note,
        category_id: form.value.categoryId,
      })
    }
    visible.value = false
  } catch (e) {
    error.value = `Could not save the correction. ${(e as Error).message}`
  } finally {
    saving.value = false
  }
}

async function remove() {
  const c = props.correction
  if (!c) return
  saving.value = true
  error.value = null
  try {
    await transactions.removeCorrection(c.id)
    visible.value = false
    emit('deleted', c.id)
  } catch (e) {
    error.value = `Could not delete the correction. ${(e as Error).message}`
    confirmingDelete.value = false
  } finally {
    saving.value = false
  }
}

const NOTE = 'text-sm text-gray-500 dark:text-gray-400'
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="correction ? 'Edit balance correction' : 'Correct the balance'"
    :draggable="false"
    :close-on-escape="closeOnEscape"
    class="w-[30rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
  >
    <form class="flex flex-col gap-5" novalidate data-correction-form @submit.prevent="save">
      <div v-if="account" class="flex items-center gap-3" data-account>
        <IconBadge :icon="account.icon" :colour="account.colour" :fallback="ACCOUNT_ICON" />
        <div class="min-w-0">
          <p class="truncate font-medium">{{ account.name }}</p>
          <p :class="NOTE">Type what it holds; the app works out the difference.</p>
        </div>
      </div>

      <div class="flex flex-col gap-1">
        <label :for="IDS.amount" class="text-sm font-medium">I have</label>
        <div class="flex items-start gap-2">
          <AmountInput
            ref="amountField"
            v-model="form.balance"
            class="flex-1"
            :currency="currency"
            sign=""
            signed
            :input-id="IDS.amount"
            :invalid="refusal !== null"
            :reason="refusal"
            describedby="correction-before"
            @error="onUnparsed(IDS.amount, $event)"
          />
          <!-- A phone's number pad has no minus: the sign is one tap here. -->
          <Button
            type="button"
            label="±"
            severity="secondary"
            outlined
            class="min-h-10"
            aria-label="Change the sign"
            title="Change the sign: a balance below zero, such as an overdraft"
            data-change-sign
            @click="flipSign"
          />
        </div>
        <p
          v-if="before"
          id="correction-before"
          class="text-sm"
          :class="[NOTE, DERIVED_CLASS]"
          data-before
        >
          <span title="The balance of the account's rows and corrections up to that moment"
            >The app has <MoneyText :amount="before" signed /> then</span
          ><template v-if="difference"
            >{{ ' · '
            }}<span title="Worked out: the amount typed minus what the app has then" data-difference
              >difference <MoneyText :amount="difference" plus /></span
          ></template>
        </p>
      </div>

      <div class="flex flex-col gap-1">
        <label :for="IDS.date" class="text-sm font-medium">When</label>
        <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <DateInput
            ref="dateField"
            v-model:open="calendarOpen"
            required
            :input-id="IDS.date"
            :model-value="shown.day"
            :source="whenSource"
            @update:model-value="typeWhen('day', $event)"
            @error="onUnparsed(IDS.date, $event)"
          />
          <TimeInput
            ref="timeField"
            aria-label="Time"
            :input-id="IDS.time"
            :model-value="shown.time"
            :source="whenSource"
            @update:model-value="typeWhen('time', $event)"
            @error="onUnparsed(IDS.time, $event)"
          />
          <ZonePicker
            :model-value="moment.zone"
            label="Time zone"
            :input-id="IDS.zone"
            :derived="zoneDerived"
            :source="DEVICE_ZONE_WORDS"
            :moment="moment"
            @update:model-value="pickZone"
          />
        </div>
        <small
          v-for="r in whenReasons"
          :key="r.id"
          class="text-sm text-red-600 dark:text-red-400"
          >{{ r.reason }}</small
        >
      </div>

      <div class="flex flex-col gap-1">
        <label :for="IDS.category" class="text-sm font-medium">Category</label>
        <TagPicker
          kind="category"
          :model-value="form.categoryId"
          :pending="[]"
          :input-id="IDS.category"
          placeholder="None"
          no-create
          data-category
          @update:model-value="pickCategory"
          @open-change="categoryListOpen = $event"
        />
      </div>

      <div class="flex flex-col gap-1">
        <label for="correction-note" class="text-sm font-medium">Note</label>
        <InputText id="correction-note" v-model="form.note" maxlength="200" autocomplete="off" />
      </div>

      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>

      <div data-form-footer :class="STICKY_FOOTER">
        <FooterQuestion
          v-if="askingDiscard"
          question="Discard your changes?"
          keep-label="Keep editing"
          confirm-label="Discard"
          @keep="discardGuard.keepEditing"
          @confirm="discardGuard.discard"
        />
        <div
          v-else-if="confirmingDelete && correction"
          class="flex flex-col gap-3 rounded-md border border-red-300 p-3 dark:border-red-800"
          role="alert"
        >
          <p>Delete this correction? The balances after it go back to the sum of the rows.</p>
          <div class="flex justify-end gap-2">
            <Button
              type="button"
              label="Keep it"
              severity="secondary"
              text
              @click="confirmingDelete = false"
            />
            <Button
              type="button"
              label="Delete correction"
              severity="danger"
              :loading="saving"
              @click="remove"
            />
          </div>
        </div>
        <div v-else class="flex flex-wrap items-center gap-2">
          <FormRefusal :text="refusal" own-row />
          <Button
            v-if="correction"
            type="button"
            label="Delete"
            icon="pi pi-trash"
            severity="danger"
            text
            aria-label="Delete the correction"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving"
            @click="confirmingDelete = true"
          />
          <div class="ml-auto flex gap-2">
            <Button
              type="button"
              label="Cancel"
              severity="secondary"
              text
              @click="discardGuard.requestClose"
            />
            <Button type="submit" :label="correction ? 'Save' : 'Correct'" :loading="saving" />
          </div>
        </div>
      </div>
    </form>
  </Dialog>
</template>
