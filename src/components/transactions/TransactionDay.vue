<script setup lang="ts">
import { computed } from 'vue'
import MoneyText from '@/components/MoneyText.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { UUID } from '@/db/uuid'
import { flipRelation } from '@/format/bound'
import { dayName, formatDayHeader } from '@/format/date'
import type { RateTable } from '@/money/rates'
import type { BalanceView, Converted, Relation } from '@/money/totals'
import { useAccountsStore } from '@/stores/accounts'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import type { CorrectionListRow, DayRow } from '@/transactions/correctionRows'
import { accountDayFlow, dayTotals } from '@/transactions/dayTotals'
import { continuationLooks, type ContinuationLook } from '@/transactions/rowModel'
import CorrectionRow from './CorrectionRow.vue'
import TransactionItem from './TransactionItem.vue'
import { GRID_CLASS, columnLayout, headerPlacement } from './columns'
import { FUTURE_HEADER_BG, KIND_COLOUR, MUTED, useRowContext } from './rowShared'

/**
 * One day of the Transactions list (design §8, §11): a section headed by the
 * day (named "Today" or "Yesterday" when it is), sticking under the page's
 * pinned area while its rows scroll, with what was spent and earned that day
 * in the base currency (earned only when there was income; transfers count for
 * neither), then its rows. With one account the header shows that account's
 * money out and in over the shown rows, exact, and `end`: its true balance at
 * the end of the day, whatever the filters hide. A balance correction among the
 * rows (`CorrectionRow`) is neither spent nor earned nor money out or in: only
 * `end` counts it, and it breaks the neighbour rule's runs of rows.
 * A total that could only partly be converted is a bound naming the
 * currencies without a rate; one with no rate at all shows its own amount and
 * names its currency (like the Accounts page's BalanceDisplay).
 */
const props = defineProps<{
  /** 'YYYY-MM-DD' */
  day: string
  today: string
  rows: readonly DayRow[]
  mode: 'full' | 'compact'
  order: TransactionListOrder
  viewAccountId: ShortId | null
  /** The categories filtered on: the header adds up only their parts. */
  focus: ReadonlySet<ShortId> | null
  tableFor: (day: string) => RateTable
  now: Date
  /** The device's time zone, read once for the whole list. */
  deviceZone: string
  /** The account's balance at the end of this day; null in the all-accounts list. */
  end: MoneyAmount | null
}>()
/** A row was clicked or pressed: open it (a transaction by its id, a correction as listed). */
const emit = defineEmits<{ open: [id: UUID]; correction: [row: CorrectionListRow] }>()

/** The day's transactions, in order: what its totals, flow and neighbour rule read. */
const transactions = computed<Transaction[]>(() =>
  props.rows.flatMap((r) => ('transaction' in r ? [r.transaction] : [])),
)

const settings = useMoneySettingsStore()
const accounts = useAccountsStore()

/** A day after today: it sits in the block of future transactions, whose background its header takes. */
const isFuture = computed(() => props.day > props.today)
const headingId = computed(() => `day-${props.day}`)
const name = computed(() => dayName(props.day, props.today))
const date = computed(() => formatDayHeader(props.day, props.today))

/** The PC grid of this layout and where the header's parts sit in it. */
const layout = computed(() => columnLayout(props.mode, props.viewAccountId !== null))
const gridClass = computed(() => GRID_CLASS[layout.value])
const placement = computed(() => headerPlacement(layout.value))

/** The source a converted total's title names. */
const CONVERTED_TITLE = 'at the rates of the days the transactions happened'

interface Total {
  key: 'spent' | 'earned'
  /** The signed amount: negative for spent. Exact, or converted with its relation; null when nothing can be said. */
  amount: MoneyAmount | Converted | null
  /** Relates the signed amount's true value to the shown one (dayTotals relates magnitudes). */
  relation: Relation | undefined
  converted: boolean
  /** "no BTC → EUR rate" */
  missing: string | null
  colour: string | undefined
}

function total(key: Total['key'], view: BalanceView, base: string): Total {
  const exact = view.native !== null && view.base === null
  const shown = exact ? view.native : view.base
  const spent = key === 'spent'
  return {
    key,
    amount: shown && spent ? { ...shown, value: -shown.value } : shown,
    relation: exact ? undefined : spent ? flipRelation(view.relation) : view.relation,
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
    transactions.value,
    base,
    props.tableFor,
    props.focus,
  )
  const result: Total[] = []
  if (spent) result.push(total('spent', spent, base))
  if (earned) result.push(total('earned', earned, base))
  return result
})

const ctx = useRowContext(() => props.viewAccountId)
/**
 * How each full row that continues the one above shows, by its group (the neighbour rule), row by
 * row; compact rows read their own. A correction is in no group: the runs of transactions between
 * corrections are grouped each on their own.
 */
const looks = computed<(ContinuationLook | null)[]>(() => {
  if (props.mode !== 'full') return []
  const result: (ContinuationLook | null)[] = []
  let run: Transaction[] = []
  const flush = () => {
    result.push(...continuationLooks(run, ctx.value))
    run = []
  }
  for (const r of props.rows) {
    if ('transaction' in r) {
      run.push(r.transaction)
    } else {
      flush()
      result.push(null)
    }
  }
  flush()
  return result
})

/** The transaction directly above `i` in the same day: none at the top, or under a correction. */
function above(i: number): Transaction | null {
  const r = props.rows[i - 1]
  return r && 'transaction' in r ? r.transaction : null
}

/** One account's money out and in over the shown rows, in its own currency. */
const flow = computed(() => {
  const accountId = props.viewAccountId
  const currency = accountId ? accounts.byId.get(accountId)?.balance.currency : undefined
  if (!accountId || !currency) return null
  return accountDayFlow(
    transactions.value,
    accountId,
    currency,
    props.focus,
  )
})
</script>

<template>
  <section :aria-labelledby="headingId" :data-day="day">
    <div
      data-day-header
      class="sticky top-[var(--pinned-height,0px)] z-[5] flex flex-wrap items-baseline justify-between gap-x-3 border-b border-gray-200 bg-(--p-card-background) py-1.5 dark:border-gray-700"
      :class="[gridClass, isFuture ? FUTURE_HEADER_BG : undefined]"
    >
      <!-- With one account the name and the flow stack on the left of a phone, the end
           balance on the right; on the PC the wrapper vanishes and each part takes its columns. -->
      <div :class="viewAccountId ? 'flex flex-col md:contents' : 'contents'">
        <h3 :id="headingId" class="text-sm font-semibold" :style="{ gridColumn: placement.name }">
          <span v-if="name">{{ name }}</span
          >{{ name ? ' ' : ''
          }}<span :class="name ? ['font-normal', MUTED] : undefined">{{ date }}</span>
        </h3>
        <p
          v-if="flow ? flow.outgoing || flow.incoming : totals.length > 0"
          data-totals
          class="flex flex-wrap items-baseline gap-x-2 text-sm tabular-nums"
          :class="viewAccountId ? 'justify-start md:justify-end' : 'justify-end'"
          :style="{ gridColumn: placement.totals }"
        >
          <template v-if="flow">
            <span v-if="flow.outgoing" class="flex items-baseline gap-x-1.5" data-flow-out>
              <span :class="MUTED" class="sr-only md:not-sr-only" data-label>{{ 'out ' }}</span>
              <span>−<MoneyText :amount="flow.outgoing" /></span>
            </span>
            <span
              v-if="flow.incoming"
              class="flex items-baseline gap-x-1.5"
              :class="KIND_COLOUR.income"
              data-flow-in
            >
              <span class="sr-only md:not-sr-only" data-label>{{ 'in ' }}</span>
              <span>+<MoneyText :amount="flow.incoming" /></span>
            </span>
          </template>
          <template v-else>
            <template v-for="(t, i) in totals" :key="t.key">
              <span v-if="i > 0" :class="MUTED" aria-hidden="true">·</span>
              <span
                class="flex flex-wrap items-baseline justify-end gap-x-1.5"
                :class="t.colour"
                v-bind="{ [`data-${t.key}`]: '' }"
              >
                <span :class="MUTED" class="sr-only md:not-sr-only" data-label>{{
                  `${t.key} `
                }}</span>
                <span
                  v-if="t.amount"
                  :class="t.converted ? DERIVED_CLASS : undefined"
                  :title="t.converted ? CONVERTED_TITLE : undefined"
                  data-total
                  ><MoneyText
                    :amount="t.amount"
                    :prefix="t.relation"
                    :plus="t.key === 'earned'"
                    keep-sign
                /></span>
                <span v-if="t.missing" class="text-xs" :class="MUTED" data-missing>{{
                  t.missing
                }}</span>
              </span>
            </template>
          </template>
        </p>
      </div>
      <p
        v-if="end"
        data-end
        class="flex items-baseline gap-x-1.5 self-center text-sm tabular-nums md:justify-end"
        :style="{ gridColumn: placement.end ?? undefined }"
      >
        <span :class="MUTED">{{ 'end ' }}</span
        ><MoneyText :amount="end" signed />
      </p>
    </div>
    <!-- A row draws its own top border, so none cuts a run of continuations. -->
    <ul>
      <template
        v-for="(row, i) in rows"
        :key="'transaction' in row ? row.transaction.id : row.correction.correction.id"
      >
        <CorrectionRow
          v-if="'correction' in row"
          :row="row.correction"
          :mode="mode"
          :view-account-id="viewAccountId"
          :first="i === 0"
          :rule-below="i < rows.length - 1 && 'transaction' in rows[i + 1]!"
          :device-zone="deviceZone"
          @open="emit('correction', $event)"
        />
        <TransactionItem
          v-else
          :mode="mode"
          :transaction="row.transaction"
          :balance="row.balance"
          :above="above(i)"
          :continues="looks[i] ?? null"
          :today="today"
          :order="order"
          :view-account-id="viewAccountId"
          :focus="focus"
          :table-for="tableFor"
          :now="now"
          :device-zone="deviceZone"
          @open="emit('open', $event)"
        />
      </template>
    </ul>
  </section>
</template>
