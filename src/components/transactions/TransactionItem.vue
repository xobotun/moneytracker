<script setup lang="ts">
import { computed } from 'vue'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { UUID } from '@/db/uuid'
import type { RateTable } from '@/money/rates'
import { useLayoutStore, type TransactionRowStyle } from '@/stores/layout'
import type { ContinuationLook } from '@/transactions/rowModel'
import TransactionRow from './TransactionRow.vue'
import TransactionRowCompact from './TransactionRowCompact.vue'
import type { RowAction, RowGuessed } from './rowShared'

/**
 * A transaction as the Transactions page draws it, for any list or dialog (a transaction looks
 * the same everywhere): the full row or the compact one, by `mode` or else by the device's row
 * density. Everything passes through to the row; `useRowSupport` supplies `today`, `now`,
 * `deviceZone` and `tableFor`. The `note` slot is one muted line under the row's line 2.
 */
const props = withDefaults(
  defineProps<{
    /** Left out: the device's row density (`layout.transactionRows`). */
    mode?: TransactionRowStyle
    transaction: Transaction
    today: string
    now: Date
    /** The device's time zone, read once for the whole list. */
    deviceZone: string
    tableFor: (day: string) => RateTable
    /** The account's balance after it, when the list shows one account. */
    balance?: MoneyAmount | null
    /** The row directly above in the same day, null at the day's first row. */
    above?: Transaction | null
    /** How a full row shows when it continues the row above (the neighbour rule). */
    continues?: ContinuationLook | null
    order?: TransactionListOrder
    viewAccountId?: ShortId | null
    /** The categories filtered on: their part leads the category chip, with its amount. */
    focus?: ReadonlySet<ShortId> | null
    /** False in a dialog's header: no Button, nothing opens. */
    interactive?: boolean
    /** The row Button's name; "Edit Rewe, 14:30" when left out. */
    buttonLabel?: string
    actions?: readonly RowAction[]
    /**
     * Gives the row the actions track (a fixed width, `--txn-actions`, 12 rem unless the list sets
     * it) even with no action of its own, drawing an empty cell of that width there; a list where
     * only some rows have an action passes it on every row, so the amount columns line up.
     */
    reserveActions?: boolean
    /**
     * What of the row is a guess (an import's review, design §10): line 1 and the category chip,
     * each drawn derived with where it came from as its title; null for nothing.
     */
    guessed?: RowGuessed | null
  }>(),
  {
    mode: undefined,
    balance: null,
    above: null,
    continues: null,
    order: 'effective',
    viewAccountId: null,
    focus: null,
    interactive: true,
    buttonLabel: undefined,
    actions: () => [],
    reserveActions: false,
    guessed: null,
  },
)
const emit = defineEmits<{ open: [id: UUID] }>()

const layout = useLayoutStore()
const compact = computed(() => (props.mode ?? layout.transactionRows) === 'compact')
/** What the row takes: all the props but `mode`. */
const rowProps = computed(() => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- `mode` is the Item's own; the rows take no `mode`
  const { mode, ...rest } = props
  return rest
})
</script>

<template>
  <TransactionRowCompact
    v-if="compact"
    v-bind="rowProps"
    data-transaction-item
    @open="emit('open', $event)"
  >
    <template v-if="$slots.note" #note><slot name="note" /></template>
  </TransactionRowCompact>
  <TransactionRow v-else v-bind="rowProps" data-transaction-item @open="emit('open', $event)">
    <template v-if="$slots.note" #note><slot name="note" /></template>
  </TransactionRow>
</template>
