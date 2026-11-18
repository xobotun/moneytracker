<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import IconBadge from '@/components/icons/IconBadge.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { formatShortDate } from '@/format/date'
import { useBudgetsStore } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import type { BudgetGaugeLook } from '@/stores/layout-types'
import { useTagsStore } from '@/stores/tags'
import AvailableText from './AvailableText.vue'
import BudgetGauge from './BudgetGauge.vue'
import TotalText from './TotalText.vue'
import { budgetLook } from './budgetLook'
import { openEndedProjection, periodLimit } from './budgetPage'
import { lookRule, type PageRow } from './budgetsPage'
import { gaugeModel, missingRateNote } from './gaugeModel'
import { periodLabel } from './periodLabel'

/**
 * A budget's row on the Budgets page (design §10.1), opening the budget's
 * page on the date shown (`dateQuery`, null for today): its look, name and
 * period, the gauge drawn as `look`, and what is spent against what is
 * available, with what is booked for later added ("+50 € later"); an
 * envelope says what it holds. An amount available that is prorated or
 * projected looks derived. With no period on the date, it says why
 * instead: it starts later, or it is not counting then. The row turns amber
 * with its gauge, from the device's first warning threshold on (over the limit
 * too); an "at least" budget never does while its period runs (§4.2).
 * `faint` for an archived budget.
 */
const props = defineProps<{
  row: PageRow
  look: BudgetGaugeLook
  today: string
  dateQuery: string | null
  faint?: boolean
}>()

const store = useBudgetsStore()
const tags = useTagsStore()
const layout = useLayoutStore()

const budget = computed(() => props.row.budget)
const shown = computed(() => props.row.view?.shown ?? null)
const versions = computed(() => store.versionsOf(budget.value.id))
const badge = computed(() =>
  budgetLook(budget.value, lookRule(props.row, versions.value), tags.byId),
)
const envelope = computed(() => shown.value?.settings.flow === 'nothing')
/**
 * Why the amount available (or held) is derived, for its title: its limit prorated to a
 * period cut short ("Prorated: 17 of 30 days", as on the budget's page), or projected past
 * today in an open-ended period. Null for a plain one.
 */
const availableSource = computed(() => {
  const s = shown.value
  if (s === null) return null
  return (
    periodLimit(s)?.prorated ??
    openEndedProjection(s.period, props.dateQuery ?? props.today, props.today)
  )
})
/** The currencies any of the amounts lacks a rate for, once each, in the order met. */
const rateNote = computed(() => {
  const s = shown.value
  if (s === null) return null
  const lacking = [
    ...new Set([...s.spent.missing_rates, ...s.available_missing_rates, ...s.booked.missing_rates]),
  ]
  return missingRateNote(lacking, s.settings.currency)
})
const bookedLater = computed(() => (shown.value?.booked.value ?? 0) > 0)
/** Past the first warning threshold, as the gauge's own colour says. */
const warned = computed(() => {
  if (shown.value === null || envelope.value) return false
  const tone = gaugeModel(shown.value, props.today, layout.budgetThresholds).tone
  return tone === 'warning' || tone === 'over'
})
const surface = computed(() =>
  warned.value
    ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:hover:bg-amber-900/40'
    : 'border-gray-200 bg-(--p-card-background) hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800',
)

const day = (d: string) => formatShortDate(d, props.today)
/** Why there is no period on the date shown. */
const noPeriod = computed(() => {
  const date = props.dateQuery ?? props.today
  const start = versions.value[0]?.from
  return start !== undefined && start > date
    ? `Starts ${day(start)}`
    : `Not counting on ${day(date)}`
})

const to = computed(() => ({
  name: 'budget',
  params: { id: budget.value.id },
  query: props.dateQuery === null ? {} : { date: props.dateQuery },
}))
</script>

<template>
  <RouterLink
    :to="to"
    data-budget-row
    :data-budget-id="budget.id"
    class="flex items-center gap-3 rounded-lg border p-3 transition-colors focus-visible:outline-2 focus-visible:outline-(--p-primary-color)"
    :class="[surface, faint ? 'opacity-60' : undefined]"
  >
    <IconBadge :icon="badge.icon" :colour="badge.colour" :fallback="badge.fallback" />
    <span class="flex min-w-0 flex-1 flex-col gap-1">
      <span class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span class="flex min-w-0 items-baseline gap-2">
          <span data-budget-name class="truncate font-medium">{{ budget.name }}</span>
          <span
            v-if="shown"
            data-period-label
            class="shrink-0 text-sm text-gray-500 dark:text-gray-400"
            :class="shown.period.estimated ? DERIVED_CLASS : undefined"
            :title="
              shown.period.estimated ? 'Expected payday; moves when the salary arrives' : undefined
            "
          >
            {{ periodLabel(shown.period, today) }}
          </span>
        </span>
        <span v-if="!shown" class="text-sm text-gray-500 dark:text-gray-400">{{ noPeriod }}</span>
        <span v-else-if="envelope" class="text-sm tabular-nums">
          Holds
          <AvailableText
            :value="shown.ledger.available"
            :currency="shown.settings.currency"
            :missing="shown.available_missing_rates"
            :derived="availableSource"
            data-available
          />
        </span>
        <span v-else class="flex flex-col items-start text-sm tabular-nums md:items-end">
          <span data-amounts class="whitespace-nowrap">
            <TotalText
              :total="shown.spent"
              :currency="shown.settings.currency"
              :with-note="false"
            />
            /
            <AvailableText
              :value="shown.ledger.available"
              :currency="shown.settings.currency"
              :missing="shown.available_missing_rates"
              :derived="availableSource"
              :with-note="false"
              data-available
            />
            <span v-if="bookedLater" class="text-gray-500 dark:text-gray-400">
              +<TotalText
                :total="shown.booked"
                :currency="shown.settings.currency"
                :with-note="false"
              />
              later
            </span>
          </span>
          <span v-if="rateNote" data-rate-note class="text-xs text-gray-500 dark:text-gray-400">
            {{ rateNote }}
          </span>
        </span>
      </span>
      <BudgetGauge
        v-if="shown && !envelope && look === 'bar'"
        :view="shown"
        look="bar"
        :today="today"
      />
    </span>
    <BudgetGauge
      v-if="shown && !envelope && look === 'dial'"
      :view="shown"
      look="dial"
      :today="today"
      class="shrink-0"
    />
  </RouterLink>
</template>
