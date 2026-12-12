<script setup lang="ts">
import { computed } from 'vue'
import Select from 'primevue/select'
import TagOptionLabel from '@/components/tags/TagOptionLabel.vue'
import type { ShortId } from '@/db/shortId'
import type { RuleNode } from '@/aggregation/types'
import { versionAt } from '@/budgets/versions'
import { useBudgetsStore } from '@/stores/budgets'
import { useTagsStore } from '@/stores/tags'
import NoteParts from './NoteParts.vue'
import type { NotePart } from './budgetForm'
import { budgetLook, type BudgetLook } from './budgetLook'
import { inPageOrder } from './budgetsPage'

/**
 * Picks a budget, each with its look, in page order: the Budgets page's
 * arrangement in effect today (whatever date a page shows), archived ones
 * last. The model: a budget's id; `null` = Outside, offered first only with
 * `outside`; `undefined` = nothing picked yet, which shows the placeholder
 * ("Choose a budget"), never Outside. Archived budgets (hidden ones too) are
 * offered only while one is the picked value, labelled "(archived)", so a
 * move or a carry toward one never shows a blank side (design §10.5);
 * `exclude` leaves budgets out, unless one is the picked value. `describe`
 * says in a few words how a budget stands, shown after its name in the list.
 */
const model = defineModel<ShortId | null | undefined>()
const props = withDefaults(
  defineProps<{
    inputId: string
    /** The id of the element that names this select (its visible label). */
    labelledby: string
    exclude?: ShortId[]
    outside?: boolean
    placeholder?: string
    invalid?: boolean
    describe?: (id: ShortId) => NotePart[] | null
  }>(),
  { exclude: () => [], outside: false, placeholder: 'Choose a budget', invalid: false },
)

const store = useBudgetsStore()
const tags = useTagsStore()

// A Select takes null for "nothing picked": Outside needs a value of its own.
const OUTSIDE = '\u0000outside'

interface Option extends Partial<BudgetLook> {
  value: string
  label: string
}

/** The budget's latest rule, which its look comes from. */
function ruleOf(id: ShortId): RuleNode | null {
  const versions = store.versionsOf(id)
  for (let i = versions.length - 1; i >= 0; i--) {
    const settings = versions[i]!.settings
    if (settings !== null) return settings.rule
  }
  return null
}

/** The page order in effect today. */
const todays = computed(
  () =>
    versionAt(
      store.arrangements.map((a) => ({ from: a.from, value: a.arrangement })),
      store.today,
    )?.value ?? { groups: [], ungrouped: [] },
)

const options = computed<Option[]>(() => {
  const excluded = new Set(props.exclude)
  const budgets = inPageOrder(todays.value, store.budgets, store.groups)
    .filter((b) => b.id === model.value || (b.archived_at_utc === null && !excluded.has(b.id)))
    .map((b) => ({
      value: b.id,
      label: b.archived_at_utc === null ? b.name : `${b.name} (archived)`,
      ...budgetLook(b, ruleOf(b.id), tags.byId),
    }))
  return props.outside ? [{ value: OUTSIDE, label: 'Outside' }, ...budgets] : budgets
})

// The Select's own value: the budget's id, the Outside sentinel, or null for nothing picked.
const picked = computed<string | null>({
  get: () => (model.value === null ? (props.outside ? OUTSIDE : null) : (model.value ?? null)),
  set: (value) => {
    model.value = value === OUTSIDE ? null : value === null ? undefined : (value as ShortId)
  },
})
</script>

<template>
  <Select
    v-model="picked"
    :input-id="inputId"
    :aria-labelledby="labelledby"
    :options="options"
    option-label="label"
    option-value="value"
    :placeholder="placeholder"
    :invalid="invalid"
    fluid
  >
    <template #value="{ value, placeholder: shownPlaceholder }">
      <TagOptionLabel
        :option="options.find((o) => o.value === value)"
        :placeholder="shownPlaceholder"
      />
    </template>
    <template #option="{ option }">
      <span class="flex min-w-0 items-center justify-between gap-3">
        <TagOptionLabel :option="option" />
        <span
          v-if="option.value !== OUTSIDE && describe?.(option.value as ShortId)"
          class="shrink-0 text-sm text-gray-500 dark:text-gray-400"
          data-option-state
        >
          <NoteParts :parts="describe(option.value as ShortId)!" />
        </span>
      </span>
    </template>
  </Select>
</template>
