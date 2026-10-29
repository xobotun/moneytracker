<script setup lang="ts">
import { computed } from 'vue'
import MoneyText from '@/components/MoneyText.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import { formatDayHeader } from '@/format/date'
import type { RateTable } from '@/money/rates'
import type { BalanceView, Converted, Relation } from '@/money/totals'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { dayTotals } from '@/transactions/dayTotals'
import TransactionRow from './TransactionRow.vue'
import TransactionRowCompact from './TransactionRowCompact.vue'
import { KIND_COLOUR, MUTED } from './rowShared'

/**
 * One day of the Transactions list (design §8, §11): a section headed by the
 * day, then what was spent and earned that day in the base currency (earned
 * only when there was income; transfers count for neither), then its rows.
 * A total that could only partly be converted is a bound naming the
 * currencies without a rate; one with no rate at all shows its own amount and
 * names its currency (like the Accounts page's BalanceDisplay).
 */
const props = defineProps<{
  /** 'YYYY-MM-DD' */
  day: string
  today: string
  rows: readonly { transaction: Transaction; balance: MoneyAmount | null }[]
  mode: 'full' | 'compact'
  order: TransactionListOrder
  viewAccountId: ShortId | null
  /** The categories filtered on: the header adds up only their parts. */
  focus: ReadonlySet<ShortId> | null
  tableFor: (day: string) => RateTable
  now: Date
  /** The device's time zone, read once for the whole list. */
  deviceZone: string
}>()

const settings = useMoneySettingsStore()

const headingId = computed(() => `day-${props.day}`)
const heading = computed(() => formatDayHeader(props.day, props.today))

/** The source a converted total's title names. */
const CONVERTED_TITLE = 'at the rates of the days the transactions happened'

interface Total {
  key: 'spent' | 'earned'
  sign: '−' | '+'
  /** The exact amount, or the converted one with its relation; null when nothing can be said. */
  amount: MoneyAmount | Converted | null
  relation: Relation | undefined
  converted: boolean
  /** "no BTC → EUR rate" */
  missing: string | null
  colour: string | undefined
}

function total(key: Total['key'], view: BalanceView, base: string): Total {
  const exact = view.native !== null && view.base === null
  return {
    key,
    sign: key === 'spent' ? '−' : '+',
    amount: exact ? view.native : view.base,
    relation: exact ? undefined : view.relation,
    converted: !exact && view.base !== null,
    missing:
      view.missingRates.length > 0 ? `no ${view.missingRates.join(', ')} → ${base} rate` : null,
    colour: key === 'earned' ? KIND_COLOUR.income : undefined,
  }
}

const totals = computed<Total[]>(() => {
  const base = settings.baseCurrency
  // Called in the computed, so the totals follow tables that fill in later.
  const { spent, earned } = dayTotals(
    props.rows.map((r) => r.transaction),
    base,
    props.tableFor,
    props.focus,
  )
  const result: Total[] = []
  if (spent) result.push(total('spent', spent, base))
  if (earned) result.push(total('earned', earned, base))
  return result
})
</script>

<template>
  <section :aria-labelledby="headingId" :data-day="day">
    <div
      class="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-gray-200 py-1.5 dark:border-gray-700"
    >
      <h3 :id="headingId" class="text-sm font-semibold">{{ heading }}</h3>
      <p
        v-if="totals.length > 0"
        class="flex flex-wrap items-baseline justify-end gap-x-2 text-sm tabular-nums"
      >
        <template v-for="(t, i) in totals" :key="t.key">
          <span v-if="i > 0" :class="MUTED" aria-hidden="true">·</span>
          <span
            class="flex flex-wrap items-baseline justify-end gap-x-1.5"
            :class="t.colour"
            v-bind="{ [`data-${t.key}`]: '' }"
          >
            <span
              v-if="t.amount"
              :class="t.converted ? DERIVED_CLASS : undefined"
              :title="t.converted ? CONVERTED_TITLE : undefined"
              data-total
              >{{ t.sign }}<MoneyText :amount="t.amount" :prefix="t.relation"
            /></span>
            <span v-if="t.missing" class="text-xs" :class="MUTED" data-missing>{{
              t.missing
            }}</span>
          </span>
        </template>
      </p>
    </div>
    <ul class="divide-y divide-gray-100 dark:divide-gray-800">
      <template v-for="(row, i) in rows" :key="row.transaction.id">
        <TransactionRowCompact
          v-if="mode === 'compact'"
          :transaction="row.transaction"
          :balance="row.balance"
          :above="rows[i - 1]?.transaction ?? null"
          :today="today"
          :order="order"
          :view-account-id="viewAccountId"
          :now="now"
        />
        <TransactionRow
          v-else
          :transaction="row.transaction"
          :balance="row.balance"
          :today="today"
          :order="order"
          :view-account-id="viewAccountId"
          :focus="focus"
          :table-for="tableFor"
          :now="now"
          :device-zone="deviceZone"
        />
      </template>
    </ul>
  </section>
</template>
