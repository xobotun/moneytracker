<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import Select from 'primevue/select'
import { DERIVED_CLASS } from '@/components/derived'
import type { ShortId } from '@/db/shortId'
import type { Account } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'

/**
 * Picks the account of one side (§6.3): the active accounts in their groups, as the Accounts page
 * orders them. An archived account the row holds (`heldId`, or the value itself) stays offered,
 * marked "(archived)". `exclude`: the account the other side of a transfer uses. A `source`
 * marks the value as derived: faint, the source said after it ("· last used") and as its title;
 * `resettable` adds a Button that brings the derived account back (`reset`). `variant`: a field
 * (the PC's labelled row) or a line of text (the phone's "from Revolut EUR"; `prefix`, which an
 * empty line asks with: "To which account?").
 */
const model = defineModel<ShortId | null>({ required: true })
const props = defineProps<{
  variant: 'line' | 'field'
  prefix?: 'from' | 'to'
  source?: string | null
  resettable?: boolean
  exclude?: ShortId | null
  heldId?: ShortId | null
  inputId: string
  invalid?: boolean
  /** The ids that name the picker (its label's). */
  labelledby?: string
  /** The id of what describes the picker (the reason under it). */
  describedby?: string
  /** What the account is, for the reset Button: "Reset the <targetName>". */
  targetName?: string
}>()
const emit = defineEmits<{ reset: [] }>()

const accounts = useAccountsStore()

const archivedMark = (a: Account) => (a.archived_at_utc === null ? '' : ' (archived)')
const option = (a: Account) => ({ id: a.id, label: a.name + archivedMark(a) })

const groups = computed(() => {
  const offered = (a: Account) => a.id !== props.exclude
  const sections = accounts.sections
    .map((s) => ({ grouping: s.grouping, accounts: s.accounts.filter(offered) }))
    .filter((s) => s.accounts.length > 0)
  const grouped = sections.some((s) => s.grouping !== null)
  const list = sections.map((s) => ({
    label: s.grouping?.name ?? (grouped ? 'Other accounts' : 'Accounts'),
    items: s.accounts.map(option),
  }))
  const held = [...new Set([model.value, props.heldId])].flatMap((id) => {
    const account = id === null || id === undefined ? undefined : accounts.byId.get(id)
    return account && account.archived_at_utc !== null && offered(account) ? [account] : []
  })
  if (held.length > 0) list.push({ label: 'Archived', items: held.map(option) })
  return list
})

const labelOf = (id: ShortId) => {
  const account = accounts.byId.get(id)
  return account ? account.name + archivedMark(account) : id
}

/** A line with no account still says which side it is: "To which account?". */
const placeholder = computed(() =>
  props.prefix ? `${props.prefix === 'from' ? 'From' : 'To'} which account?` : 'Pick an account',
)

const LINE_PT = {
  root: { class: 'border-0! bg-transparent! shadow-none!' },
  label: { class: 'px-0!' },
  // A narrow chevron: the line shares its row with the second amount.
  dropdown: { class: 'w-7!' },
}
/** `label` is the Select's focusable element, where the description belongs. */
const passThrough = computed(() => {
  const describe = { 'aria-describedby': props.describedby }
  return props.variant === 'line'
    ? { ...LINE_PT, label: { ...LINE_PT.label, ...describe } }
    : { label: describe }
})
</script>

<template>
  <div class="flex min-w-0 items-center gap-1" :title="source ?? undefined">
    <Select
      v-model="model"
      :input-id="inputId"
      :options="groups"
      option-group-label="label"
      option-group-children="items"
      option-label="label"
      option-value="id"
      :placeholder="placeholder"
      :invalid="invalid"
      :aria-labelledby="labelledby"
      :pt="passThrough"
      class="min-w-0 flex-1"
    >
      <!-- One run of text, cut at its end when narrow: the source gives way before the name
           (the phone's line beside the second amount). -->
      <template #value="{ value, placeholder }">
        <span v-if="value" class="block truncate">
          <span v-if="prefix">{{ `${prefix} ` }}</span>
          <span :class="source && DERIVED_CLASS">{{ labelOf(value) }}</span>
          <span v-if="source" class="text-sm text-gray-500 dark:text-gray-400">{{
            ` · ${source}`
          }}</span>
        </span>
        <span v-else>{{ placeholder }}</span>
      </template>
    </Select>
    <Button
      v-if="resettable"
      type="button"
      icon="pi pi-undo"
      label="Reset"
      text
      size="small"
      severity="secondary"
      :aria-label="`Reset the ${targetName ?? 'account'}`"
      :pt="{ label: { class: 'hidden md:inline' } }"
      @click="emit('reset')"
    />
  </div>
</template>
