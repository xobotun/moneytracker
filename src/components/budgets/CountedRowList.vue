<script setup lang="ts">
import { computed } from 'vue'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { UUID } from '@/db/uuid'
import type { CountedRow } from '@/budgets/engine'
import { formatDayHeader } from '@/format/date'
import type { RateTable } from '@/money/rates'
import { MUTED } from '@/components/transactions/rowShared'
import type { Why } from './budgetPage'
import CountedRowItem from './CountedRowItem.vue'

/**
 * A budget's rows under plain day headers, by counting date, newest first as given (no day
 * totals). Each day is a `<ul>` of `CountedRowItem`s: the shared row is an `<li>`. Every row
 * reserves the actions track, which is wide here: the actions are long.
 */
const props = defineProps<{
  rows: readonly { row: CountedRow; t: Transaction; why: Why }[]
  currency: string
  today: string
  now: Date
  deviceZone: string
  tableFor: (day: string) => RateTable
  order: TransactionListOrder
  /** Makes the day headings' ids unique when a page has several lists. */
  idPrefix: string
}>()
const emit = defineEmits<{
  open: [id: UUID]
  force: [row: CountedRow, forced: 'in' | 'out' | null]
  spread: [row: CountedRow]
}>()

const days = computed(() => {
  const out: { day: string; rows: (typeof props.rows)[number][] }[] = []
  for (const r of props.rows) {
    const last = out[out.length - 1]
    if (last !== undefined && last.day === r.row.counting_date) last.rows.push(r)
    else out.push({ day: r.row.counting_date, rows: [r] })
  }
  return out
})
</script>

<template>
  <div class="flex flex-col gap-3" data-counted-rows>
    <section v-for="d in days" :key="d.day" :aria-labelledby="`${idPrefix}-${d.day}`" data-day>
      <h3
        :id="`${idPrefix}-${d.day}`"
        class="py-1 text-sm font-semibold"
        :class="MUTED"
        data-day-header
      >
        {{ formatDayHeader(d.day, today) }}
      </h3>
      <ul class="flex flex-col divide-y divide-gray-100 [--txn-actions:22rem] dark:divide-gray-800">
        <CountedRowItem
          v-for="r in d.rows"
          :key="`${r.row.transaction_id}:${r.row.part}`"
          :row="r.row"
          :transaction="r.t"
          :currency="currency"
          :why="r.why"
          :today="today"
          :now="now"
          :device-zone="deviceZone"
          :table-for="tableFor"
          :order="order"
          @open="emit('open', $event)"
          @force="emit('force', r.row, $event)"
          @spread="emit('spread', r.row)"
        />
      </ul>
    </section>
  </div>
</template>
