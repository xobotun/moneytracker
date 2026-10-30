<script setup lang="ts">
import { computed, ref } from 'vue'
import MoneyText from '@/components/MoneyText.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { formatShortDate } from '@/format/date'
import type { RateTable } from '@/money/rates'
import type { Converted } from '@/money/totals'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { toBase } from '@/transactions/dayTotals'
import { amountCells, happenedOn, transactionKind, type AmountCell } from '@/transactions/rowModel'
import { gridColumn, type ColumnLayout } from './columns'
import { KIND_COLOUR, MUTED } from './rowShared'

/**
 * The amounts on the right of a full row (design §4, §8): the amount from the
 * account, then the other side when its currency differs, each over ≈ the
 * base currency unless it already is in it. A ≈ line is a derived value: faint,
 * its title names the rate's date; with no rate at all there is none. The
 * signs are text (the kind is no secret: the colour tells it too), so Hide
 * amounts keeps them; showing one amount shows the whole transaction's.
 */
const props = defineProps<{
  transaction: Transaction
  viewAccountId: ShortId | null
  /** The rates of a day: called with the day it happened, never its override. */
  tableFor: (day: string) => RateTable
  today: string
  /** The row's PC layout: the pairs take its `from` and `paid` columns. */
  layout: ColumnLayout
}>()

const settings = useMoneySettingsStore()
const revealed = ref(false)

interface Approx {
  amount: Converted
  title: string
  /** Read after the amount by screen readers: " at the 26 Oct rate". */
  spoken: string
}

function approx(cell: AmountCell, base: string, day: string, table: RateTable): Approx | null {
  const value = toBase(cell.amount, base, table)
  const source = table.source(cell.amount.currency, base)
  if (value === null || source === null) return null
  const date = formatShortDate(source.date, props.today)
  const fallback =
    source.date === day ? '' : ` (newest before ${formatShortDate(day, props.today)})`
  return {
    amount: { value, currency: base },
    title: `at the rate of ${date}${fallback}`,
    spoken: ` at the ${date} rate${fallback}`,
  }
}

const cells = computed(() => {
  const t = props.transaction
  const base = settings.baseCurrency
  const day = happenedOn(t)
  // Called here, in the computed, so a table that fills in later redraws the row.
  const table = props.tableFor(day)
  return amountCells(t, base, props.viewAccountId).map((cell) => ({
    ...cell,
    approx: cell.inBase ? null : approx(cell, base, day, table),
  }))
})

const colour = computed(() => KIND_COLOUR[transactionKind(props.transaction)])
</script>

<template>
  <!-- A phone stacks the pairs (each amount over its ≈ line); the PC lets them fall into the row's
       grid, the first in the "from account" column, the second in "paid". -->
  <div
    class="flex shrink-0 flex-col items-end text-right tabular-nums md:contents"
    :class="colour"
    data-amounts
  >
    <div
      v-for="(cell, i) in cells"
      :key="i"
      class="flex flex-col items-end"
      :style="{ gridColumn: gridColumn(layout, i === 0 ? 'from' : 'paid') }"
      data-pair
    >
      <span class="flex items-baseline gap-1">
        <span v-if="i > 0" class="text-xs md:sr-only" :class="MUTED" data-paid-label>{{
          'paid '
        }}</span>
        <span class="font-semibold whitespace-nowrap" data-cell
          >{{ cell.sign }}<MoneyText v-model:revealed="revealed" :amount="cell.amount"
        /></span>
      </span>
      <span
        v-if="cell.approx"
        class="text-xs whitespace-nowrap"
        :class="DERIVED_CLASS"
        :title="cell.approx.title"
        data-approx
        ><MoneyText v-model:revealed="revealed" :amount="cell.approx.amount" prefix="≈" /><span
          class="sr-only"
          >{{ cell.approx.spoken }}</span
        ></span
      >
    </div>
  </div>
</template>
