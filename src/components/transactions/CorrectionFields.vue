<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import DateInput from '@/components/DateInput.vue'
import MoneyText from '@/components/MoneyText.vue'
import TimeInput from '@/components/TimeInput.vue'
import ZonePicker from '@/components/ZonePicker.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { ACCOUNT_ICON } from '@/components/accounts/accountForm'
import AmountInput from '@/components/transactions/dialog/AmountInput.vue'
import TagPicker from '@/components/transactions/dialog/TagPicker.vue'
import { getTransactionsRepository } from '@/db/init'
import { wallOf, type LocalMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { AccountLeg } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { BalanceCorrection } from '@/db/types'
import { DEVICE_ZONE_WORDS } from '@/format/zoneName'
import { useAccountsStore } from '@/stores/accounts'
import {
  formDifference,
  formMoment,
  formRefusal,
  pickFormZone,
  type CorrectionForm,
} from '@/transactions/correctionForm'
import { balanceBefore } from '@/transactions/runningBalance'

/**
 * A balance correction's fields (docs/plans/2026-11-29-balance-corrections-design.md §5), the same
 * in the correction's own dialog (an edit, `CorrectionDialog`) and in the new-transaction dialog's
 * Correction (MTKR-313): type what the account holds, and when; the app works out the difference.
 * The account comes first: the `account` slot (the transaction dialog's picker), else its name.
 * Under the amount, faint, the app's own balance at that moment and the difference the amount typed
 * makes, both following the account, the day and the time (the account's history is read again
 * when it changes, and an amount typed takes the new account's currency). The moment is `now` until
 * a day or time is typed (faint: derived); an edit shows its own and keeps its zone. The zone
 * (`ZonePicker`) is the device's for a new correction, faint, until another is picked (now keeps
 * its instant there, a typed day and time their wall clock); an edit's is its own, and another
 * picked keeps its wall clock (`formMoment`). The amount may be below zero (an overdraft): typed
 * with a minus, or turned round by "±", as a phone's number pad has no minus. An optional
 * category, a label only (ACCT-07.15): one, never split, from the live, active categories (the
 * transaction dialog's picker, with no "Create": a correction saves no new tags); one it holds
 * that is deleted or archived shows so.
 *
 * Edits go up as functions of the form (`change`), which the owner applies to the form it holds,
 * so two commits in one tick (the amount, then the date) build on each other. Text that is no
 * value (the amount, the date, the time) goes up as `unparsed` and comes back in `unparsed`, said
 * under its field; `submitted` says the amount's refusal under it. `popup` tells whether the
 * calendar or the category's list is open (Escape is theirs). `commit()` commits text typed and
 * not committed yet.
 */
const props = defineProps<{
  /** The account corrected; null while none is picked. */
  accountId: ShortId | null
  /** The correction edited; null for a new one. */
  correction: BalanceCorrection | null
  /** What a new correction's moment is while nothing is typed: when the dialog opened. */
  now: LocalMoment
  /** Save was pressed: the amount's refusal shows. */
  submitted: boolean
  /** Why the amount, date or time text is no value, by input id. */
  unparsed: ReadonlyMap<string, string>
  form: CorrectionForm
}>()
const emit = defineEmits<{
  change: [edit: (form: CorrectionForm) => CorrectionForm]
  unparsed: [inputId: string, reason: string | null]
  popup: [open: boolean]
}>()
const change = (edit: (form: CorrectionForm) => CorrectionForm) => emit('change', edit)

const accounts = useAccountsStore()

const IDS = {
  amount: 'correction-amount',
  date: 'correction-date',
  time: 'correction-time',
  zone: 'correction-zone',
  category: 'correction-category',
  note: 'correction-note',
}

const amountField = ref<{ commit(): void } | null>(null)
const dateField = ref<{ commit(): void } | null>(null)
const timeField = ref<{ commit(): void } | null>(null)

/** The date's calendar and the category's list: while one is open, Escape is its own. */
const calendarOpen = ref(false)
const categoryListOpen = ref(false)
watch([calendarOpen, categoryListOpen], ([calendar, list]) => emit('popup', calendar || list))

const account = computed(() =>
  props.accountId === null ? undefined : accounts.byId.get(props.accountId),
)
const currency = computed(
  () => props.correction?.balance.currency ?? account.value?.balance.currency ?? 'EUR',
)
// Another account picked: an amount typed is in its currency now (a correction's amount is
// always in its account's, ACCT-07.2). Also as the fields come: an amount kept for a switch back
// to Correction may have been typed for an account in another currency.
watch(
  currency,
  (code) =>
    change((f) =>
      f.balance === null || f.balance.currency === code
        ? f
        : { ...f, balance: moneyAmount(f.balance.value, f.balance.scale, code) },
    ),
  { immediate: true },
)

/** The account's history: what the app's balance then comes from; read again for another account. */
const legs = shallowRef<AccountLeg[] | null>(null)
const readError = ref<string | null>(null)
watch(
  () => props.accountId,
  async (id) => {
    legs.value = null
    readError.value = null
    if (id === null) return
    try {
      const read = await getTransactionsRepository().accountLegs(id)
      if (props.accountId === id) legs.value = read
    } catch (e) {
      if (props.accountId === id) {
        readError.value = `Could not read the account's balance. ${(e as Error).message}`
      }
    }
  },
  { immediate: true },
)

const stored = computed(() => props.correction?.corrected_at ?? null)
const base = computed(() => ({ stored: stored.value, now: props.now }))
const moment = computed(() => formMoment(props.form, base.value))
/** The day and time shown: what is typed, else the derived moment's wall clock. */
const shown = computed(() => props.form.when ?? wallOf(moment.value))
/** "now" while a new correction's moment is derived; an edit's own moment shows as typed. */
const whenSource = computed(() => (props.form.when === null && !props.correction ? 'now' : null))
/** A new correction's zone is derived (the device's) until another is picked; an edit's is its own. */
const zoneDerived = computed(() => !props.correction && moment.value.zone === props.now.zone)

function pickZone(zone: string) {
  const at = base.value
  change((f) => pickFormZone(f, zone, at))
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
const difference = computed(() => formDifference(props.form, before.value))

const refusal = computed(() => (props.submitted ? formRefusal(props.form) : null))
/** Why the date or time text is no value, said under them (the amount says its own). */
const whenReasons = computed(() =>
  [IDS.date, IDS.time].flatMap((id) => {
    const reason = props.unparsed.get(id)
    return reason === undefined ? [] : [{ id, reason }]
  }),
)

function typeWhen(part: 'day' | 'time', value: string | null) {
  if (value === null) return // no date or time: the field says why, the last good one stays
  const at = base.value
  change((f) => ({ ...f, when: { ...(f.when ?? wallOf(formMoment(f, at))), [part]: value } }))
}

/** The category picked (a label only); null for none. */
function pickCategory(id: ShortId | ShortId[] | null) {
  change((f) => ({ ...f, categoryId: Array.isArray(id) ? (id[0] ?? null) : id }))
}

/** The amount below zero, or back above it: what is typed is committed first. */
function flipSign() {
  amountField.value?.commit()
  change((f) => {
    const b = f.balance
    if (b === null || b.value === 0) return f
    return { ...f, balance: moneyAmount(-b.value, b.scale, b.currency) }
  })
}

function commit() {
  amountField.value?.commit()
  dateField.value?.commit()
  timeField.value?.commit()
}

defineExpose({ commit })

const NOTE = 'text-sm text-gray-500 dark:text-gray-400'
</script>

<template>
  <div class="flex flex-col gap-5" data-correction-fields>
    <slot name="account">
      <div v-if="account" class="flex items-center gap-3" data-account>
        <IconBadge :icon="account.icon" :colour="account.colour" :fallback="ACCOUNT_ICON" />
        <div class="min-w-0">
          <p class="truncate font-medium">{{ account.name }}</p>
          <p :class="NOTE">Type what it holds; the app works out the difference.</p>
        </div>
      </div>
    </slot>

    <div class="flex flex-col gap-1">
      <label :for="IDS.amount" class="text-sm font-medium">I have</label>
      <div class="flex items-start gap-2">
        <AmountInput
          ref="amountField"
          :model-value="form.balance"
          class="flex-1"
          :currency="currency"
          sign=""
          signed
          :input-id="IDS.amount"
          :invalid="refusal !== null"
          :reason="refusal"
          describedby="correction-before"
          @update:model-value="(balance) => change((f) => ({ ...f, balance }))"
          @error="emit('unparsed', IDS.amount, $event)"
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
      <small v-if="readError" class="text-sm text-red-600 dark:text-red-400">{{
        readError
      }}</small>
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
          @error="emit('unparsed', IDS.date, $event)"
        />
        <TimeInput
          ref="timeField"
          aria-label="Time"
          :input-id="IDS.time"
          :model-value="shown.time"
          :source="whenSource"
          @update:model-value="typeWhen('time', $event)"
          @error="emit('unparsed', IDS.time, $event)"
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
      <label :for="IDS.note" class="text-sm font-medium">Note</label>
      <InputText
        :id="IDS.note"
        :model-value="form.note"
        maxlength="200"
        autocomplete="off"
        data-plain-enter
        @update:model-value="(note) => change((f) => ({ ...f, note: note ?? '' }))"
      />
    </div>
  </div>
</template>
