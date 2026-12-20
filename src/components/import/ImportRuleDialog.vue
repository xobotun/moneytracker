<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import Dialog from 'primevue/dialog'
import SelectButton from 'primevue/selectbutton'
import InputText from 'primevue/inputtext'
import FormRefusal from '@/components/FormRefusal.vue'
import AccountPicker from '@/components/transactions/dialog/AccountPicker.vue'
import TagPicker from '@/components/transactions/dialog/TagPicker.vue'
import { ruleId, type ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type { ShortId } from '@/db/shortId'
import type { ImportRule, ImportRuleOutcome } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'
import { ML_WORDS } from '@/import/moneylover/words'
import { moneyLoverPartRule } from '@/import/moneylover/accounts'
import { MONEYLOVER_SOURCE } from '@/import/moneylover/types'
import type { MoneyLoverMode } from '@/import/types'
import { isMaskedCard, matchWords, namingFrom } from './ruleWords'

/**
 * Edits the outcome of an import rule (`rule`), or, with `adding`, states an identifier rule: a
 * masked card or an IBAN, and the account of Pavel's it belongs to (import design §6.2). What a
 * rule matches is not edited: a different match is a different rule. Save goes through the
 * store's `saveRule`.
 */
const props = defineProps<{ rule: ImportRule | null; adding: boolean }>()
const visible = defineModel<boolean>('visible', { required: true })

const store = useImportStore()
const accounts = useAccountsStore()
const tags = useTagsStore()

const identifier = ref('')
const account = ref<ShortId | null>(null)
const otherAccount = ref<ShortId | null>(null)
const ignore = ref(false)
const mode = ref<MoneyLoverMode>('augment')
const merchant = ref<ShortId | null>(null)
const category = ref<ShortId | null>(null)
const refusal = ref<string | null>(null)
const saving = ref(false)

watch(
  visible,
  (open) => {
    if (!open) return
    const o = props.rule?.outcome
    identifier.value = ''
    account.value = o?.account_id ?? null
    otherAccount.value = o?.other_account_id ?? null
    ignore.value = o?.ignore === true
    mode.value = o?.mode ?? 'augment'
    merchant.value = o?.merchant_id ?? null
    category.value = o?.category_id ?? null
    refusal.value = null
    saving.value = false
  },
  { immediate: true },
)

type Fields = 'account' | 'ignore' | 'merchant' | 'category' | 'other' | 'mode'
const FIELDS: Record<string, Fields[]> = {
  part: ['ignore', 'account'],
  text: ['merchant', 'category', 'other'],
  identifier: ['account'],
  cash: ['account'],
  fee: ['category'],
  tax: ['category'],
  transfer: ['category'],
  card: ['account'],
  ml_category: ['category'],
}
const isMoneyLover = computed(
  () =>
    !props.adding && props.rule?.pattern.type === 'part' && props.rule.source === MONEYLOVER_SOURCE,
)
const fields = computed<Fields[]>(() => {
  if (props.adding) return ['account']
  const own = FIELDS[props.rule?.pattern.type ?? ''] ?? []
  return isMoneyLover.value ? [...own, 'mode'] : own
})
const MODES: { value: MoneyLoverMode; label: string }[] = [
  { value: 'augment', label: ML_WORDS.augment },
  { value: 'add', label: ML_WORDS.add },
]
const showAccount = computed(
  () => fields.value.includes('account') && !(fields.value.includes('ignore') && ignore.value),
)
const names = computed(() => namingFrom(accounts.byId, tags.byId))
const header = computed(() =>
  props.rule === null ? 'Add a card or IBAN' : `Edit rule: ${matchWords(props.rule, names.value)}`,
)

const MASKED = /^\*+\d{2,8}$/
const IBAN = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/
/** The identifier as typed, spaces dropped and an IBAN in capitals; null when it is neither a masked card nor an IBAN. */
function normalisedIdentifier(text: string): string | null {
  const compact = text.replace(/\s+/g, '')
  if (isMaskedCard(compact)) return MASKED.test(compact) ? compact : null
  const upper = compact.toUpperCase()
  return IBAN.test(upper) ? upper : null
}

function mlOutcome(): ImportRuleOutcome | string {
  return account.value
    ? { account_id: account.value, mode: mode.value }
    : 'Pick an account, or ignore these lines.'
}

function outcomeOf(): ImportRuleOutcome | string {
  if (props.adding)
    return account.value ? { account_id: account.value } : 'Pick one of your accounts.'
  const pattern = props.rule!.pattern.type
  if (pattern === 'part') {
    if (isMoneyLover.value) return ignore.value ? { ignore: true } : mlOutcome()
    if (ignore.value) return { ignore: true }
    return account.value ? { account_id: account.value } : 'Pick an account, or ignore these lines.'
  }
  if (pattern === 'text') {
    const o: ImportRuleOutcome = {}
    if (merchant.value) o.merchant_id = merchant.value
    if (category.value) o.category_id = category.value
    if (otherAccount.value) o.other_account_id = otherAccount.value
    return Object.keys(o).length > 0 ? o : 'Pick a merchant, a category or an account.'
  }
  if (pattern === 'ml_category' && category.value === null) {
    // "No category" stays only for a rule that already says so (a learned transfer category).
    const was = props.rule!.outcome
    return was.category_id === undefined ? {} : 'Pick a category.'
  }
  if (fields.value.includes('category'))
    return category.value ? { category_id: category.value } : 'Pick a category.'
  return account.value ? { account_id: account.value } : 'Pick an account.'
}

async function save(): Promise<void> {
  refusal.value = null
  let input: ImportRuleInput
  if (props.adding) {
    const id = normalisedIdentifier(identifier.value)
    if (id === null) {
      refusal.value = 'Type a card as ****1234 (its last digits) or an IBAN.'
      return
    }
    const outcome = outcomeOf()
    if (typeof outcome === 'string') {
      refusal.value = outcome
      return
    }
    input = {
      source: null,
      account_id: null,
      pattern: { type: 'identifier', identifier: id },
      outcome,
    }
  } else {
    const outcome = outcomeOf()
    if (typeof outcome === 'string') {
      refusal.value = outcome
      return
    }
    const { source, account_id, pattern } = props.rule!
    // A MoneyLover account's answer: a mode alone saves in place, another account or Ignore is
    // another rule that `replaces` this one (`moneyLoverPartRule`, as the account question saves it).
    input =
      isMoneyLover.value && pattern.type === 'part'
        ? moneyLoverPartRule(
            pattern.part,
            outcome.ignore === true
              ? { ignore: true }
              : { account_id: outcome.account_id!, mode: outcome.mode ?? 'augment' },
            store.rules,
          )
        : { source, account_id, pattern, outcome }
  }
  saving.value = true
  try {
    await store.saveRule(input)
    // A part's answer is part of its id: another answer is another rule, the old one goes.
    if (props.rule !== null && !isMoneyLover.value && ruleId(input) !== props.rule.id)
      await store.removeRule(props.rule.id)
    visible.value = false
  } catch (e) {
    refusal.value = `The rule could not be saved: ${e instanceof Error ? e.message : String(e)}`
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog
    v-model:visible="visible"
    modal
    :header="header"
    :draggable="false"
    class="w-[32rem] max-w-[calc(100vw-2rem)]"
  >
    <form class="flex flex-col gap-4" novalidate @submit.prevent="save">
      <div v-if="adding" class="flex flex-col gap-1">
        <label for="rule-identifier" class="text-sm font-medium">Card or IBAN</label>
        <InputText
          id="rule-identifier"
          v-model="identifier"
          autofocus
          autocomplete="off"
          placeholder="****1234 or an IBAN"
        />
      </div>
      <div v-if="fields.includes('ignore')" class="flex items-center gap-2">
        <Checkbox v-model="ignore" binary input-id="rule-ignore" />
        <label for="rule-ignore">Ignore these lines</label>
      </div>
      <div v-if="showAccount" class="flex flex-col gap-1">
        <label id="rule-account-label" class="text-sm font-medium">
          {{ adding ? 'One of my accounts' : 'Account' }}
        </label>
        <AccountPicker
          v-model="account"
          variant="field"
          input-id="rule-account"
          labelledby="rule-account-label"
        />
      </div>
      <div v-if="fields.includes('mode') && !ignore" class="flex flex-col gap-1">
        <span id="rule-mode-label" class="text-sm font-medium">Rows in this account</span>
        <SelectButton
          v-model="mode"
          :options="MODES"
          option-value="value"
          option-label="label"
          :allow-empty="false"
          aria-labelledby="rule-mode-label"
        />
      </div>
      <div v-if="fields.includes('merchant')" class="flex flex-col gap-1">
        <label for="rule-merchant" class="text-sm font-medium">Merchant</label>
        <TagPicker v-model="merchant" kind="merchant" :pending="[]" input-id="rule-merchant" />
      </div>
      <div v-if="fields.includes('category')" class="flex flex-col gap-1">
        <label for="rule-category" class="text-sm font-medium">Category</label>
        <TagPicker v-model="category" kind="category" :pending="[]" input-id="rule-category" />
      </div>
      <div v-if="fields.includes('other')" class="flex flex-col gap-1">
        <label id="rule-other-label" class="text-sm font-medium">Other account of a transfer</label>
        <AccountPicker
          v-model="otherAccount"
          variant="field"
          input-id="rule-other"
          labelledby="rule-other-label"
        />
      </div>
      <div class="flex flex-wrap items-center justify-end gap-2" data-form-footer>
        <FormRefusal :text="refusal" />
        <Button
          type="button"
          outlined
          severity="secondary"
          label="Cancel"
          @click="visible = false"
        />
        <Button type="submit" label="Save" :loading="saving" />
      </div>
    </form>
  </Dialog>
</template>
