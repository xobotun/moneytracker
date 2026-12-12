<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import InputNumber from 'primevue/inputnumber'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import ToggleSwitch from 'primevue/toggleswitch'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { currencyCodeError, normaliseCurrencyCode } from '@/format/currency'
import type { CarryCap, CarryOver, CarryRule, CarryTarget, PileExpiry } from '@/budgets/types'
import { sameValue } from '@/budgets/versions'
import { amountInputText, parseAmountInput } from '@/transactions/entryInput'
import BudgetSelect from './BudgetSelect.vue'
import { UNCHOSEN_BUDGET } from './budgetForm'

/**
 * Where a budget's leftover and overspend go when a period ends (design §8):
 * dropped, kept in its own pile (with a cap, an amount or N times the limit,
 * and what goes past it), or sent to another budget; the same way for both
 * by default. The pile's money expires never, after N periods or at each
 * year's end. An "at least" budget says "Doing better" and "Falling short".
 * `owner` (the budget edited; null for a new one) is not offered as a target.
 */
const carry = defineModel<CarryOver>({ required: true })
const props = defineProps<{
  limitKind: 'at_most' | 'at_least'
  currency: string
  owner: ShortId | null
  disabled?: boolean
}>()

type Side = 'leftover' | 'overspend'
/** One editor for both sides while they are the same, else one per side. */
type Key = Side | 'both'

const same = ref(sameValue(carry.value.leftover, carry.value.overspend))
watch(same, (on) => {
  if (on) carry.value = { ...carry.value, overspend: carry.value.leftover }
})

const words = computed(() =>
  props.limitKind === 'at_least'
    ? {
        leftover: 'Doing better',
        overspend: 'Falling short',
        both: 'Doing better and falling short',
      }
    : { leftover: 'Leftover', overspend: 'Overspend', both: 'Leftover and overspend' },
)

const keys = computed<Key[]>(() => (same.value ? ['both'] : ['leftover', 'overspend']))

const ruleOf = (key: Key): CarryRule => carry.value[key === 'both' ? 'leftover' : key]

function setRule(key: Key, rule: CarryRule) {
  carry.value =
    key === 'both'
      ? { ...carry.value, leftover: rule, overspend: rule }
      : { ...carry.value, [key]: rule }
}

const TO_OPTIONS = [
  { value: 'drop', label: 'Drop it' },
  { value: 'own', label: 'Keep it in its own pile' },
  { value: 'budget', label: 'Send it to another budget' },
]

function setTo(key: Key, to: CarryRule['to']) {
  if (to === ruleOf(key).to) return
  setRule(
    key,
    to === 'drop'
      ? { to: 'drop' }
      : to === 'own'
        ? { to: 'own', cap: null, past_cap: { to: 'drop' } }
        : { to: 'budget', budget_id: UNCHOSEN_BUDGET },
  )
}

/** A budget picker's value: undefined while none is chosen. */
const pickedBudget = (target: CarryRule | CarryTarget) =>
  target.to === 'budget' && target.budget_id !== UNCHOSEN_BUDGET ? target.budget_id : undefined

function setBudget(key: Key, id: ShortId | null | undefined) {
  setRule(key, { to: 'budget', budget_id: id ?? UNCHOSEN_BUDGET })
}

// --- Its own pile: the cap and what goes past it ---

const CAP_OPTIONS = [
  { value: 'none', label: 'No cap' },
  { value: 'amount', label: 'An amount' },
  { value: 'times_limit', label: 'A number of times the limit' },
]

type Own = Extract<CarryRule, { to: 'own' }>
const own = (key: Key) => ruleOf(key) as Own

/** The cap amounts as typed, per editor; a text that is no amount above 0 is refused on save. */
const capTexts = ref<Partial<Record<Key, string>>>({})

const pileCurrency = () =>
  currencyCodeError(props.currency) === null ? normaliseCurrencyCode(props.currency) : 'XXX'

function capText(key: Key): string {
  const typed = capTexts.value[key]
  if (typed !== undefined) return typed
  const cap = own(key).cap
  return cap?.kind === 'amount' ? amountInputText(cap.amount) : ''
}

function setCapKind(key: Key, kind: 'none' | CarryCap['kind']) {
  const cap: CarryCap | null =
    kind === 'none'
      ? null
      : kind === 'amount'
        ? { kind: 'amount', amount: moneyAmount(0, 0, pileCurrency()) }
        : { kind: 'times_limit', times: 1 }
  capTexts.value[key] = ''
  setRule(key, { ...own(key), cap })
}

function setCapText(key: Key, text: string) {
  capTexts.value[key] = text
  const parsed = parseAmountInput(text, pileCurrency())
  const amount = 'amount' in parsed ? parsed.amount : moneyAmount(0, 0, pileCurrency())
  setRule(key, { ...own(key), cap: { kind: 'amount', amount } })
}

function setTimes(key: Key, times: number | null) {
  setRule(key, { ...own(key), cap: { kind: 'times_limit', times: times ?? 0 } })
}

const PAST_CAP_OPTIONS = [
  { value: 'drop', label: 'Drop it' },
  { value: 'budget', label: 'Send it to another budget' },
]

function setPastCap(key: Key, to: CarryTarget['to']) {
  setRule(key, {
    ...own(key),
    past_cap: to === 'drop' ? { to: 'drop' } : { to: 'budget', budget_id: UNCHOSEN_BUDGET },
  })
}

function setPastCapBudget(key: Key, id: ShortId | null | undefined) {
  setRule(key, { ...own(key), past_cap: { to: 'budget', budget_id: id ?? UNCHOSEN_BUDGET } })
}

// --- Expiry: for the money a pile holds ---

const keepsPile = computed(
  () => carry.value.leftover.to === 'own' || carry.value.overspend.to === 'own',
)

const EXPIRY_OPTIONS = [
  { value: 'never', label: 'Never' },
  { value: 'after_periods', label: 'After a number of periods' },
  { value: 'year_end', label: 'At the end of each year' },
]

function setExpiryKind(kind: PileExpiry['kind']) {
  const expiry: PileExpiry = kind === 'after_periods' ? { kind, periods: 1 } : { kind }
  carry.value = { ...carry.value, expiry }
}

function setExpiryPeriods(periods: number | null) {
  carry.value = { ...carry.value, expiry: { kind: 'after_periods', periods: periods ?? 0 } }
}

const excluded = computed(() => (props.owner === null ? [] : [props.owner]))
</script>

<template>
  <div class="flex flex-col gap-4">
    <div class="flex items-center gap-2">
      <ToggleSwitch v-model="same" input-id="carry-same" :disabled="disabled" />
      <label for="carry-same" class="text-sm"
        >The same for {{ words.leftover.toLowerCase() }} and
        {{ words.overspend.toLowerCase() }}</label
      >
    </div>

    <fieldset v-for="key in keys" :key="key" class="flex flex-col gap-2">
      <legend :id="`carry-${key}-legend`" class="mb-1 text-sm font-medium">{{ words[key] }}</legend>
      <Select
        :model-value="ruleOf(key).to"
        :input-id="`carry-${key}-to`"
        :options="TO_OPTIONS"
        option-label="label"
        option-value="value"
        :aria-label="words[key]"
        :disabled="disabled"
        fluid
        @update:model-value="setTo(key, $event)"
      />
      <BudgetSelect
        v-if="ruleOf(key).to === 'budget'"
        :model-value="pickedBudget(ruleOf(key))"
        :input-id="`carry-${key}-budget`"
        :labelledby="`carry-${key}-legend`"
        :exclude="excluded"
        :disabled="disabled"
        @update:model-value="setBudget(key, $event)"
      />
      <template v-if="ruleOf(key).to === 'own'">
        <div class="flex flex-col gap-1">
          <label :id="`carry-${key}-cap-label`" :for="`carry-${key}-cap`" class="text-sm">Cap</label>
          <Select
            :model-value="own(key).cap?.kind ?? 'none'"
            :input-id="`carry-${key}-cap`"
            :aria-labelledby="`carry-${key}-cap-label`"
            :options="CAP_OPTIONS"
            option-label="label"
            option-value="value"
            :disabled="disabled"
            fluid
            @update:model-value="setCapKind(key, $event)"
          />
          <InputText
            v-if="own(key).cap?.kind === 'amount'"
            :id="`carry-${key}-cap-amount`"
            :model-value="capText(key)"
            inputmode="decimal"
            autocomplete="off"
            :aria-label="`${words[key]}: the cap, in ${currency}`"
            :disabled="disabled"
            @update:model-value="setCapText(key, $event ?? '')"
          />
          <InputNumber
            v-else-if="own(key).cap?.kind === 'times_limit'"
            :model-value="(own(key).cap as { times: number }).times"
            :input-id="`carry-${key}-cap-times`"
            :min-fraction-digits="0"
            :max-fraction-digits="2"
            suffix=" × the limit"
            :aria-label="`${words[key]}: the cap, in times the limit`"
            :disabled="disabled"
            @update:model-value="setTimes(key, $event)"
          />
        </div>
        <div v-if="own(key).cap !== null" class="flex flex-col gap-1">
          <label :id="`carry-${key}-past-cap-label`" :for="`carry-${key}-past-cap`" class="text-sm">Past the cap</label>
          <Select
            :model-value="own(key).past_cap.to"
            :input-id="`carry-${key}-past-cap`"
            :aria-labelledby="`carry-${key}-past-cap-label`"
            :options="PAST_CAP_OPTIONS"
            option-label="label"
            option-value="value"
            :disabled="disabled"
            fluid
            @update:model-value="setPastCap(key, $event)"
          />
          <BudgetSelect
            v-if="own(key).past_cap.to === 'budget'"
            :model-value="pickedBudget(own(key).past_cap)"
            :input-id="`carry-${key}-past-cap-budget`"
            :labelledby="`carry-${key}-past-cap-label`"
            :exclude="excluded"
            :disabled="disabled"
            @update:model-value="setPastCapBudget(key, $event)"
          />
        </div>
      </template>
    </fieldset>

    <div v-if="keepsPile" class="flex flex-col gap-1">
      <label id="carry-expiry-label" for="carry-expiry" class="text-sm font-medium">The pile's money expires</label>
      <Select
        :model-value="carry.expiry.kind"
        input-id="carry-expiry"
        aria-labelledby="carry-expiry-label"
        :options="EXPIRY_OPTIONS"
        option-label="label"
        option-value="value"
        :disabled="disabled"
        fluid
        @update:model-value="setExpiryKind($event)"
      />
      <InputNumber
        v-if="carry.expiry.kind === 'after_periods'"
        :model-value="carry.expiry.periods"
        input-id="carry-expiry-periods"
        :min="1"
        :max-fraction-digits="0"
        suffix=" periods"
        aria-label="Expires after this many periods"
        :disabled="disabled"
        @update:model-value="setExpiryPeriods($event)"
      />
    </div>
  </div>
</template>
