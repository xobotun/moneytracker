<script setup lang="ts">
import { computed, nextTick, reactive, ref, shallowRef, watch } from 'vue'
import Button from 'primevue/button'
import Textarea from 'primevue/textarea'
import { NOTE_MAX_HEIGHT } from '@/components/transactions/dialog/noteField'
import DateInput from '@/components/DateInput.vue'
import MoneyText from '@/components/MoneyText.vue'
import TimeInput from '@/components/TimeInput.vue'
import ZonePicker from '@/components/ZonePicker.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { ACCOUNT_ICON } from '@/components/accounts/accountForm'
import AmountInput from '@/components/transactions/dialog/AmountInput.vue'
import { chipId, type ChipField } from '@/components/transactions/dialog/EntryChips.vue'
import PhoneRowLabel from '@/components/transactions/dialog/PhoneRowLabel.vue'
import TagPicker from '@/components/transactions/dialog/TagPicker.vue'
import { CORRECTION_IDS } from '@/components/transactions/dialog/useCorrectionEntry'
import { useIsPhone } from '@/composables/useIsPhone'
import { useToday } from '@/composables/useToday'
import { getTransactionsRepository } from '@/db/init'
import { wallOf, type LocalMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { AccountLeg } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { BalanceCorrection } from '@/db/types'
import { dayName, formatShortDate } from '@/format/date'
import { DEVICE_ZONE_WORDS } from '@/format/zoneName'
import { setIconClass } from '@/icons/sets'
import { KIND_ICONS } from '@/tags/look'
import { timeInputText } from '@/transactions/entryInput'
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
 * Laid out as the other kinds' are (MTKR-336, ACCT-07.20 to 07.22): on the PC the labelled grid of
 * `DialogFieldsPc` (I have, Account, Category, When, Note); on a phone the amount large with its
 * "±", the account and the category as lines, and When and Note behind chips, as
 * `DialogFieldsPhone` and `EntryChips` do (a chip opens its field above the row, focused, and it
 * stays open). The account: the `account` slot (the transaction dialog's picker, given the
 * `variant` to draw: `field` or `line`; the label and the hint are here), else its name.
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
defineSlots<{ account?(props: { variant: 'field' | 'line' }): unknown }>()

const accounts = useAccountsStore()
const phone = useIsPhone()
const { today } = useToday()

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

// --- the phone's chips ---------------------------------------------------------------------------

type Chip = {
  field: ChipField
  name: string
  add: string
  icon: string
  value: string | null
  source: string | null
}

/** The chips whose field is open, above the row. */
const opened = reactive(new Set<ChipField>())
// A date or time typed and not a value (typed on the PC, before a layout swap) shows its field.
watch(
  () => [props.unparsed.has(IDS.date), props.unparsed.has(IDS.time)],
  ([date, time]) => {
    if (date || time) opened.add('when')
  },
  { immediate: true },
)

async function openChip(field: ChipField) {
  opened.add(field)
  await nextTick()
  document.getElementById(field === 'when' ? IDS.date : IDS.note)?.focus()
}

/** "Now, 14:32" while derived; typed, "Today, 14:32" or "24 Oct, 19:05" (as `EntryChips`). */
const whenText = computed(() => {
  const { day, time } = shown.value
  const name = dayName(day, today.value) ?? formatShortDate(day, today.value)
  return `${whenSource.value === 'now' ? 'Now' : name}, ${timeInputText(time)}`
})
const chips = computed<Chip[]>(() =>
  (
    [
      {
        field: 'when',
        name: 'When',
        add: 'When',
        icon: 'pi pi-clock',
        value: whenText.value,
        source: whenSource.value === 'now' ? 'Now' : null,
      },
      {
        field: 'note',
        name: 'Note',
        add: 'Add a note',
        icon: 'pi pi-align-left',
        value: props.form.note.trim() === '' ? null : props.form.note,
        source: null,
      },
    ] satisfies Chip[]
  ).filter((c) => !opened.has(c.field)),
)
const categoryIcon = setIconClass(KIND_ICONS.category)

const ACCOUNT_HINT = 'Type what it holds; the app works out the difference.'
const LABEL = 'pt-2.5 text-sm text-gray-600 dark:text-gray-300'
const ROW_LABEL = 'flex justify-center pt-2.5 text-gray-500 dark:text-gray-400'
const NOTE = 'text-sm text-gray-500 dark:text-gray-400'
const SOURCE = 'text-xs text-gray-500 dark:text-gray-400'
const REASON = 'text-sm text-red-600 dark:text-red-400'
</script>

<template>
  <!-- The PC: the labelled grid of the other kinds (DialogFieldsPc). -->
  <div
    v-if="!phone"
    class="grid grid-cols-[6rem_minmax(0,1fr)] items-start gap-x-4 gap-y-2"
    data-correction-fields
  >
    <label :for="IDS.amount" :class="LABEL">I have</label>
    <div class="flex min-w-0 flex-col gap-1">
      <div class="flex min-w-0 items-start gap-2">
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
      <p v-if="before" id="correction-before" :class="[NOTE, DERIVED_CLASS]" data-before>
        <span title="The balance of the account's rows and corrections up to that moment"
          >The app has <MoneyText :amount="before" signed /> then</span
        ><template v-if="difference"
          >{{ ' · '
          }}<span title="Worked out: the amount typed minus what the app has then" data-difference
            >difference <MoneyText :amount="difference" plus /></span
        ></template>
      </p>
      <small v-if="readError" :class="REASON">{{ readError }}</small>
    </div>

    <span :id="`${CORRECTION_IDS.account}-label`" :class="LABEL">Account</span>
    <div class="flex min-w-0 flex-col gap-1" data-correction-account>
      <slot name="account" variant="field">
        <div v-if="account" class="flex items-center gap-3" data-account>
          <IconBadge :icon="account.icon" :colour="account.colour" :fallback="ACCOUNT_ICON" />
          <p class="min-w-0 truncate font-medium">{{ account.name }}</p>
        </div>
      </slot>
      <small :class="NOTE">{{ ACCOUNT_HINT }}</small>
    </div>

    <label :for="IDS.category" :class="LABEL">Category</label>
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

    <label :for="IDS.date" :class="LABEL">When</label>
    <div class="flex min-w-0 flex-col gap-1">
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
      <small v-for="r in whenReasons" :key="r.id" :class="REASON">{{ r.reason }}</small>
    </div>

    <label :for="IDS.note" :class="LABEL">Note</label>
    <Textarea
      :id="IDS.note"
      :model-value="form.note"
      maxlength="200"
      autocomplete="off"
      rows="1"
      auto-resize
      :class="NOTE_MAX_HEIGHT"
      data-note-field
      @update:model-value="(note) => change((f) => ({ ...f, note: note ?? '' }))"
    />
  </div>

  <!-- The phone: the amount large, the account a line, the rest behind chips (DialogFieldsPhone). -->
  <div v-else class="flex flex-col gap-3" data-correction-fields>
    <div class="flex min-w-0 items-start gap-2">
      <AmountInput
        ref="amountField"
        :model-value="form.balance"
        class="flex-1"
        big
        aria-label="I have"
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
        class="mt-1.5 min-h-10"
        aria-label="Change the sign"
        title="Change the sign: a balance below zero, such as an overdraft"
        data-change-sign
        @click="flipSign"
      />
    </div>
    <p v-if="before" id="correction-before" :class="[SOURCE, DERIVED_CLASS]" data-before>
      <span title="The balance of the account's rows and corrections up to that moment"
        >The app has <MoneyText :amount="before" signed /> then</span
      ><template v-if="difference"
        >{{ ' · '
        }}<span title="Worked out: the amount typed minus what the app has then" data-difference
          >difference <MoneyText :amount="difference" plus /></span
      ></template>
    </p>
    <small v-if="readError" :class="REASON">{{ readError }}</small>

    <div class="grid grid-cols-[1.25rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2">
      <span :id="`${CORRECTION_IDS.account}-label`" :class="ROW_LABEL"
        ><span class="pi pi-wallet" aria-hidden="true" /><span class="sr-only">Account</span></span
      >
      <div class="flex min-w-0 flex-col gap-1" data-correction-account>
        <slot name="account" variant="line">
          <p v-if="account" class="truncate py-2 font-medium" data-account>{{ account.name }}</p>
        </slot>
        <small :class="SOURCE">{{ ACCOUNT_HINT }}</small>
      </div>

      <PhoneRowLabel :for="IDS.category" :icon="categoryIcon" name="Category" />
      <TagPicker
        kind="category"
        leaf-only
        :model-value="form.categoryId"
        :pending="[]"
        :input-id="IDS.category"
        placeholder="None"
        no-create
        data-category
        @update:model-value="pickCategory"
        @open-change="categoryListOpen = $event"
      />

      <template v-if="opened.has('when')">
        <PhoneRowLabel :for="IDS.date" icon="pi pi-clock" name="When" />
        <div class="flex min-w-0 flex-col gap-1">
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
          <small v-for="r in whenReasons" :key="r.id" :class="REASON">{{ r.reason }}</small>
        </div>
      </template>
      <template v-if="opened.has('note')">
        <PhoneRowLabel :for="IDS.note" icon="pi pi-align-left" name="Note" />
        <Textarea
          :id="IDS.note"
          :model-value="form.note"
          maxlength="200"
          autocomplete="off"
          rows="1"
          auto-resize
          :class="NOTE_MAX_HEIGHT"
          data-note-field
          @update:model-value="(note) => change((f) => ({ ...f, note: note ?? '' }))"
        />
      </template>
    </div>

    <div data-chips class="flex flex-wrap gap-1.5">
      <Button
        v-for="chip in chips"
        :id="chipId(chip.field)"
        :key="chip.field"
        type="button"
        size="small"
        rounded
        severity="secondary"
        class="max-w-full"
        :outlined="chip.value === null"
        :icon="chip.value === null ? 'pi pi-plus' : chip.icon"
        :label="chip.value ?? chip.name"
        :aria-label="chip.value === null ? chip.add : `${chip.name}: ${chip.value}`"
        :title="chip.source ?? undefined"
        :pt="{ label: { class: ['truncate', chip.source && DERIVED_CLASS] } }"
        @click="openChip(chip.field)"
      />
    </div>
  </div>
</template>
