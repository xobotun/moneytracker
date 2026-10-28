<script setup lang="ts">
import { computed } from 'vue'
import MoneyText from '@/components/MoneyText.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import { formatShortDate } from '@/format/date'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import {
  amountCells,
  compactText,
  notYetHappened,
  overrideMarker,
  transactionKind,
} from '@/transactions/rowModel'
import { KIND_COLOUR, useRowContext } from './rowShared'

/**
 * A transaction on one line (design §5): the override marker, then the text by
 * the neighbour rule (`above` is the row directly above in the same day, null
 * for the day's first); the amount from the account only; the running balance
 * whenever one account is shown.
 */
const props = defineProps<{
  transaction: Transaction
  balance: MoneyAmount | null
  above: Transaction | null
  today: string
  order: TransactionListOrder
  viewAccountId: ShortId | null
  now: Date
}>()

const ctx = useRowContext(() => props.viewAccountId)
const settings = useMoneySettingsStore()

const marker = computed(() =>
  overrideMarker(props.transaction, props.order, (day) => formatShortDate(day, props.today)),
)
const text = computed(() => compactText(props.transaction, props.above, ctx.value))
const cell = computed(
  () => amountCells(props.transaction, settings.baseCurrency, props.viewAccountId)[0]!,
)
const colour = computed(() => KIND_COLOUR[transactionKind(props.transaction)])
const faded = computed(() => notYetHappened(props.transaction, props.now))
</script>

<template>
  <li class="flex items-baseline gap-3 py-1" :class="faded ? 'opacity-85' : undefined">
    <p class="min-w-0 flex-1 truncate" data-text>
      <span v-if="marker" :class="DERIVED_CLASS" :title="marker.title" data-override
        ><span class="pi pi-calendar text-xs" aria-hidden="true" /> {{ marker.text }}</span
      ><span v-if="marker && text" aria-hidden="true">{{ ' · ' }}</span
      >{{ text }}
    </p>
    <span
      class="shrink-0 font-semibold whitespace-nowrap tabular-nums"
      :class="colour"
      data-amounts
      data-cell
      >{{ cell.sign }}<MoneyText :amount="cell.amount"
    /></span>
    <span
      v-if="balance"
      class="min-w-28 shrink-0 text-right text-sm whitespace-nowrap tabular-nums"
      data-balance
      ><span class="sr-only">{{ 'balance ' }}</span
      ><MoneyText :amount="balance" signed
    /></span>
  </li>
</template>
