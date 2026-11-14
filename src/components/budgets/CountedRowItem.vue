<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import MoneyText from '@/components/MoneyText.vue'
import {
  MUTED,
  ROW_BUTTON_CLASS,
  ROW_CONTENT_CLASS,
  editLabel,
  opensRow,
  useRowContext,
} from '@/components/transactions/rowShared'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import type { CountedRow } from '@/budgets/engine'
import { formatShortDate } from '@/format/date'
import { useTagsStore } from '@/stores/tags'
import { liveTag, rowText } from '@/transactions/rowModel'
import type { Why } from './budgetPage'
import { missingRateNote } from './gaugeModel'

/**
 * A transaction listed on a budget's page (design §10.2): its day, its title,
 * the amount that counts (the part, for a split) with its sign, converted
 * beside it when in another currency, and why it counts as it does when that
 * is not plain. The whole row opens the transaction dialog (`open`), as on
 * the Transactions list: its own Button (`data-row-button`) under the content.
 * Its actions: leave it out of the budget, count it again, back to the rule
 * (`force`), and spread it over periods (`spread`).
 */
const props = defineProps<{
  row: CountedRow
  transaction: Transaction
  /** The budget's currency. */
  currency: string
  why: Why
  today: string
}>()
const emit = defineEmits<{
  open: [id: UUID]
  force: [forced: 'in' | 'out' | null]
  spread: []
}>()

const ctx = useRowContext(() => null)
const tags = useTagsStore()
const label = computed(() => editLabel(props.transaction, ctx.value))
const title = computed(() => rowText(props.transaction, ctx.value).title)
/** The part's category, named when the transaction is split. */
const partCategory = computed(() => {
  if (props.transaction.categories.length < 2) return null
  const id = props.transaction.categories[props.row.part]?.category_id ?? null
  return liveTag(id, tags.byId)?.name ?? null
})

/** The counted amount with its sign: a refund takes from the total. */
const signed = computed(() => {
  const a = props.row.amount
  return props.row.sign === -1 ? { ...a, value: -a.value } : a
})
const otherCurrency = computed(() => props.row.amount.currency !== props.currency)
const noRate = computed(() =>
  props.row.converted === null
    ? missingRateNote([props.row.amount.currency], props.currency)
    : null,
)

const reason = computed(() => props.row.placement.reason.kind)
const counted = computed(() => props.row.placement.counted)
const spreadable = computed(
  () => counted.value && props.row.sign === 1 && props.row.converted !== null,
)

/** A click on the row opens it, but not one on its actions or its link. */
function onClick(event: MouseEvent) {
  const target = event.target instanceof Element ? event.target : null
  if (target?.closest('a')) return
  if (opensRow(event)) emit('open', props.transaction.id)
}

const ACTION_PT = { label: { class: 'hidden md:inline' } }
</script>

<template>
  <li
    class="group relative cursor-pointer py-2"
    :data-id="transaction.id"
    :data-part="row.part"
    :data-reason="reason"
    @click="onClick"
  >
    <Button
      text
      severity="secondary"
      :class="ROW_BUTTON_CLASS"
      :aria-label="label"
      data-row-button
    />
    <div class="flex flex-wrap items-start gap-x-3 gap-y-1" :class="ROW_CONTENT_CLASS">
      <div class="min-w-0 flex-1">
        <p class="truncate font-medium" :class="counted ? undefined : MUTED" data-title>
          {{ title }}
        </p>
        <p class="truncate text-sm" :class="MUTED">
          <time :datetime="row.counting_date">{{ formatShortDate(row.counting_date, today) }}</time>
          <template v-if="partCategory">{{ ' · ' }}{{ partCategory }}</template>
          <template v-if="why">
            {{ ' · ' }}
            <Button
              v-if="why.tagId"
              as="router-link"
              :to="{ path: '/tags', query: { kind: 'category', open: why.tagId } }"
              :label="why.text"
              link
              size="small"
              class="p-0! text-sm!"
              data-why
            />
            <span v-else data-why>{{ why.text }}</span>
          </template>
        </p>
      </div>
      <div class="flex shrink-0 flex-col items-end text-right tabular-nums">
        <span :class="row.sign === 0 || !counted ? MUTED : undefined" data-amount>
          <MoneyText :amount="signed" />
        </span>
        <span v-if="otherCurrency" class="text-sm" :class="MUTED" data-converted>
          <MoneyText
            v-if="row.converted !== null"
            :amount="{ value: row.converted, currency }"
            prefix="≈"
          />
          <template v-else>{{ noRate }}</template>
        </span>
      </div>
      <div class="flex w-full flex-wrap justify-end gap-1">
        <Button
          v-if="reason === 'forced_out'"
          type="button"
          label="Count it again"
          icon="pi pi-replay"
          severity="secondary"
          text
          size="small"
          :aria-label="`Count ${title} again`"
          :pt="ACTION_PT"
          @click="emit('force', null)"
        />
        <Button
          v-else-if="reason === 'forced_in'"
          type="button"
          label="Back to the rule"
          icon="pi pi-undo"
          severity="secondary"
          text
          size="small"
          :aria-label="`Back to the rule for ${title}`"
          :pt="ACTION_PT"
          @click="emit('force', null)"
        />
        <Button
          v-else-if="counted"
          type="button"
          label="Leave out of this budget"
          icon="pi pi-minus-circle"
          severity="secondary"
          text
          size="small"
          :aria-label="`Leave ${title} out of this budget`"
          :pt="ACTION_PT"
          @click="emit('force', 'out')"
        />
        <Button
          v-if="spreadable"
          type="button"
          label="Spread over periods…"
          icon="pi pi-calendar"
          severity="secondary"
          text
          size="small"
          :aria-label="`Spread ${title} over periods…`"
          :pt="ACTION_PT"
          @click="emit('spread')"
        />
      </div>
    </div>
  </li>
</template>
