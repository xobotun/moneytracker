<script setup lang="ts">
import { computed } from 'vue'
import Button from 'primevue/button'
import MoneyText from '@/components/MoneyText.vue'
import TransactionItem from '@/components/transactions/TransactionItem.vue'
import { rowTitle, useRowContext, type RowAction } from '@/components/transactions/rowShared'
import type { ShortId } from '@/db/shortId'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import type { CountedRow } from '@/budgets/engine'
import type { RateTable } from '@/money/rates'
import type { ContinuationLook } from '@/transactions/rowModel'
import type { Why } from './budgetPage'
import { missingRateNote } from './gaugeModel'

/**
 * A transaction listed on a budget's page (design §10.2): the Transactions page's own row
 * (`TransactionItem`: category chips, ≈ amount, the device's row density), so a split row's
 * category chip leads with the part that counts. What is the budget's own sits in the row's note
 * slot: why it counts as it does when that is not plain, and "counts 12.00€" when the amount the
 * budget counts differs from the one the row shows (a part, a refund's sign, another currency).
 * The whole row opens the transaction dialog (`open`). Its actions (`RowAction`s, inside the
 * row on a PC, behind ⋯ on a phone): leave it out of the budget, count it again, back to the
 * rule, count it in (a kept-out row: `force`), and spread it over periods, or redo its spread (`spread`).
 */
const props = defineProps<{
  row: CountedRow
  transaction: Transaction
  /** The budget's currency. */
  currency: string
  /** The budget has a later period after this row's own to borrow from (`hasLaterPeriod`). */
  canSpread: boolean
  /** The purchase already has a spread in this budget: its action is "Redo the spread…" (PILE-08.9). */
  spreadDone?: boolean
  why: Why
  today: string
  now: Date
  deviceZone: string
  tableFor: (day: string) => RateTable
  /** The day a row sits under: the accounted day when the budget counts by it. */
  order: TransactionListOrder
  /** The row above in the same day, and how this one continues it (the neighbour rule). */
  above?: Transaction | null
  continues?: ContinuationLook | null
}>()
const emit = defineEmits<{
  open: [id: UUID]
  force: [forced: 'in' | 'out' | null]
  spread: []
}>()

/**
 * A row that does not count is faint all over but for its actions (the way back); the time fades
 * with the rest (on a phone it sits in line 2). Each part the full or compact row draws fades
 * once (none inside another), never a `md:contents` box.
 */
const FAINT =
  '[&_[data-icon]]:opacity-60 [&_[data-title]]:opacity-60 [&_[data-line2]]:opacity-60 [&_[data-note]]:opacity-60 [&_[data-chips]]:opacity-60 [&_[data-text]]:opacity-60 [&_[data-wide-text]]:opacity-60 [&_[data-tags]]:opacity-60 [&_[data-account]]:opacity-60 [&_[data-cell]]:opacity-60 [&_[data-approx]]:opacity-60 [&_[data-base]]:opacity-60'
const ctx = useRowContext(() => null)
const title = computed(() => rowTitle(props.transaction, ctx.value))

const reason = computed(() => props.row.placement.reason.kind)
const counted = computed(() => props.row.placement.counted)
const spreadable = computed(
  () => counted.value && props.row.sign === 1 && props.row.converted !== null && props.canSpread,
)

/** A split's part that counts: its category leads the row's chip. */
const focus = computed<ReadonlySet<ShortId> | null>(() => {
  if (props.transaction.categories.length < 2) return null
  const id = props.transaction.categories[props.row.part]?.category_id
  // A part with no category (a transfer's, MTKR-291) leads no chip: the largest part with one does.
  return id === undefined || id === null ? null : new Set([id])
})

/** What the budget counts, when the row's own amounts do not say it: null when they do. */
const counts = computed(() => {
  const r = props.row
  if (!counted.value || r.sign === 0) return null
  const other = r.amount.currency !== props.currency
  if (props.transaction.categories.length < 2 && r.sign === 1 && !other) return null
  if (!other) return { amount: { ...r.amount, value: r.sign * r.amount.value }, approx: false }
  if (r.converted === null) return null
  return { amount: { value: r.converted, currency: props.currency }, approx: true }
})
const noRate = computed(() =>
  counted.value &&
  props.row.sign !== 0 &&
  props.row.converted === null &&
  props.row.amount.currency !== props.currency
    ? missingRateNote([props.row.amount.currency], props.currency)
    : null,
)
const hasNote = computed(() => props.why !== null || counts.value !== null || noRate.value !== null)

const actions = computed<RowAction[]>(() => {
  const name = title.value
  const out: RowAction[] = []
  if (reason.value === 'forced_out') {
    out.push({
      key: 'count-again',
      label: 'Count it again',
      short: 'Count again',
      icon: 'pi pi-replay',
      ariaLabel: `Count again ${name}`,
      run: () => emit('force', null),
    })
  } else if (reason.value === 'kept_out') {
    out.push({
      key: 'count-in',
      label: 'Count in this budget',
      short: 'Count in',
      icon: 'pi pi-plus-circle',
      ariaLabel: `Count in ${name} for this budget`,
      run: () => emit('force', 'in'),
    })
  } else if (reason.value === 'forced_in') {
    out.push({
      key: 'back-to-rule',
      label: 'Back to the rule',
      short: 'Back to the rule',
      icon: 'pi pi-undo',
      ariaLabel: `Back to the rule for ${name}`,
      run: () => emit('force', null),
    })
  } else if (counted.value) {
    out.push({
      key: 'leave-out',
      label: 'Leave out of this budget',
      short: 'Leave out',
      icon: 'pi pi-minus-circle',
      ariaLabel: `Leave out ${name} from this budget`,
      run: () => emit('force', 'out'),
    })
  }
  if (spreadable.value) {
    out.push(
      props.spreadDone
        ? {
            key: 'spread',
            label: 'Redo the spread…',
            short: 'Redo spread',
            icon: 'pi pi-calendar',
            ariaLabel: `Redo the spread of ${name}…`,
            run: () => emit('spread'),
          }
        : {
            key: 'spread',
            label: 'Spread over periods…',
            short: 'Spread',
            icon: 'pi pi-calendar',
            ariaLabel: `Spread ${name} over periods…`,
            run: () => emit('spread'),
          },
    )
  }
  return out
})
</script>

<template>
  <TransactionItem
    :transaction="transaction"
    :today="today"
    :now="now"
    :device-zone="deviceZone"
    :table-for="tableFor"
    :order="order"
    :focus="focus"
    :actions="actions"
    reserve-actions
    :above="above"
    :continues="continues"
    :class="counted && row.sign !== 0 ? undefined : FAINT"
    :data-part-index="row.part"
    :data-reason="reason"
    @open="emit('open', $event)"
  >
    <template v-if="hasNote" #note>
      <template v-if="why">
        <Button
          v-if="why.tagId"
          as="router-link"
          :to="{ path: '/tags', query: { kind: 'category', open: why.tagId } }"
          :label="why.text"
          link
          size="small"
          class="p-0! text-sm!"
          data-why
          @click.stop
        />
        <span v-else data-why>{{ why.text }}</span>
      </template>
      <template v-if="counts">
        <template v-if="why">{{ ' · ' }}</template>
        <span data-counts>
          counts
          <!-- One piece ("≈ 2.94€"): a narrow title column breaks the note before it, not inside. -->
          <MoneyText
            :amount="counts.amount"
            :prefix="counts.approx ? '≈' : undefined"
            class="whitespace-nowrap"
          />
        </span>
      </template>
      <template v-if="noRate">
        <template v-if="why">{{ ' · ' }}</template>
        <span data-no-rate>{{ noRate }}</span>
      </template>
    </template>
  </TransactionItem>
</template>
