<script setup lang="ts">
import { computed } from 'vue'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { UUID } from '@/db/uuid'
import type { CountedRow } from '@/budgets/engine'
import { dayName, formatDayHeader } from '@/format/date'
import { groupByDay } from '@/transactions/groupByDay'
import { continuationLooks } from '@/transactions/rowModel'
import { useLayoutStore } from '@/stores/layout'
import type { RateTable } from '@/money/rates'
import { TIME_VAR, timeColumnWidth } from '@/components/transactions/columns'
import { FUTURE_HEADER_BG, MUTED, useRowContext } from '@/components/transactions/rowShared'
import type { PeriodRange } from '@/budgets/types'
import type { Why } from './budgetPage'
import { hasLaterPeriod } from './spreadForm'
import CountedRowItem from './CountedRowItem.vue'

/**
 * A budget's rows under plain day headers, by counting date, newest first as given (no day
 * totals). Each day is a `<ul>` of `CountedRowItem`s: the shared row is an `<li>`. Every row
 * reserves the actions track, so the amounts line up. The list is a size container: from
 * 64 rem wide its actions show their short labels side by side in a 15 rem track (a rem of
 * slack over the widest pair, "Back to the rule" + "Spread", for a wider system font); a
 * narrower list (any PC width where the list is under 64 rem, the sidebar open or not) puts
 * them behind the same `⋯` menu the phone uses, one icon wide (2.5 rem), so the title keeps
 * the room it has on the Transactions page. A container query, not `md:`, because it tells a
 * narrow list from a wide one on a PC, not a phone from a PC.
 */
const props = defineProps<{
  rows: readonly { row: CountedRow; t: Transaction; why: Why }[]
  currency: string
  /** The budget's periods in a range, to tell a row that has a later period to spread into. */
  periodsOf: (from: string, to: string) => PeriodRange[]
  today: string
  now: Date
  deviceZone: string
  tableFor: (day: string) => RateTable
  order: TransactionListOrder
  /** Makes the day headings' ids unique when a page has several lists. */
  idPrefix: string
  /** The purchases that have a spread in this budget: their row offers "Redo the spread…". */
  spreadIds?: ReadonlySet<UUID>
}>()
const emit = defineEmits<{
  open: [id: UUID]
  force: [row: CountedRow, forced: 'in' | 'out' | null]
  spread: [row: CountedRow]
}>()

const layout = useLayoutStore()
/** Whether each counting day's period has a later one to spread into: worked out once per list render, not per row. */
const canSpreadOn = computed(
  () =>
    new Map(
      [...new Set(props.rows.map((r) => r.row.counting_date))].map((day) => [
        day,
        hasLaterPeriod(props.periodsOf, day),
      ]),
    ),
)
/** The actions track and which of the two forms of the actions shows, by the list's width (literal classes: Tailwind reads them here). */
const ACTIONS_TRACK =
  '[--txn-actions:2.5rem] [&_[data-row-actions-inline]]:hidden [&_[data-row-actions-collapsed]]:block @5xl:[--txn-actions:15rem] @5xl:[&_[data-row-actions-inline]]:flex @5xl:[&_[data-row-actions-collapsed]]:hidden'
const ctx = useRowContext(() => null)
/** Each day's rows with the neighbour rule's look for the full row (a compact row reads its own), as TransactionDay. */
const days = computed(() =>
  groupByDay(props.rows, (r) => r.row.counting_date).map(({ day, rows }) => {
    const looks =
      layout.transactionRows === 'full'
        ? continuationLooks(
            rows.map((r) => r.t),
            ctx.value,
          )
        : []
    return {
      day,
      name: dayName(day, props.today),
      date: formatDayHeader(day, props.today),
      rows: rows.map((r, i) => ({
        ...r,
        above: rows[i - 1]?.t ?? null,
        continues: looks[i] ?? null,
      })),
    }
  }),
)
</script>

<template>
  <div
    class="@container flex flex-col gap-3"
    :style="{ [TIME_VAR]: timeColumnWidth() }"
    data-counted-rows
  >
    <section v-for="d in days" :key="d.day" :aria-labelledby="`${idPrefix}-${d.day}`" data-day>
      <h3
        :id="`${idPrefix}-${d.day}`"
        class="border-b border-gray-200 py-1.5 text-sm font-semibold dark:border-gray-700"
        :class="d.day > today ? FUTURE_HEADER_BG : undefined"
        data-day-header
      >
        <span v-if="d.name">{{ d.name }}</span
        >{{ d.name ? ' ' : ''
        }}<span :class="d.name ? ['font-normal', MUTED] : undefined">{{ d.date }}</span>
      </h3>
      <ul :class="ACTIONS_TRACK">
        <CountedRowItem
          v-for="r in d.rows"
          :key="`${r.row.transaction_id}:${r.row.part}`"
          :row="r.row"
          :transaction="r.t"
          :currency="currency"
          :can-spread="canSpreadOn.get(r.row.counting_date) ?? false"
          :spread-done="spreadIds?.has(r.row.transaction_id) ?? false"
          :why="r.why"
          :today="today"
          :now="now"
          :device-zone="deviceZone"
          :table-for="tableFor"
          :order="order"
          :above="r.above"
          :continues="r.continues"
          @open="emit('open', $event)"
          @force="emit('force', r.row, $event)"
          @spread="emit('spread', r.row)"
        />
      </ul>
    </section>
  </div>
</template>
