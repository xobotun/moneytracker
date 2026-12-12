<script setup lang="ts">
import { zoneTitle } from '@/format/zoneName'
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import IconBadge from '@/components/icons/IconBadge.vue'
import MoneyText from '@/components/MoneyText.vue'
import TagChip from '@/components/tags/TagChip.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { UUID } from '@/db/uuid'
import { formatShortDate } from '@/format/date'
import { primeIcon } from '@/icons/sets'
import type { RateTable } from '@/money/rates'
import type { TagLook } from '@/tags/look'
import { shownTime, timeAttribute } from '@/transactions/dateOnly'
import { useLayoutStore } from '@/stores/layout'
import {
  groupsNeighbours,
  notYetHappened,
  overrideMarker,
  rowLook,
  rowText,
  type ContinuationLook,
} from '@/transactions/rowModel'
import RowActions from './RowActions.vue'
import TransactionAmounts from './TransactionAmounts.vue'
import { COLUMNS, GRID_CLASS, columnLayout, gridColumn } from './columns'
import {
  MUTED,
  ROW_BUTTON_CLASS,
  ROW_CONTENT_CLASS,
  editLabel,
  opensRow,
  useRowOpen,
  rowChips,
  rowTitle,
  ruleAbove,
  useRowContext,
  type RowAction,
  type RowGuessed,
} from './rowShared'

/**
 * A transaction in full (design §4): its badge; the title, then the time at
 * the place (a phone's line 2 starts with it, the PC has a column for it), the
 * override marker, description and account, then the categories, journey and
 * plain tags as chips; the amounts on the right, and the running balance after
 * them when one account is shown (on a phone from Task 5 on). From `md` up the
 * content is a grid (`columns.ts`). The whole row opens it (`open`): its own
 * Button under the content (`ROW_BUTTON_CLASS`), and a click anywhere on it but
 * on an amount Hide amounts covers.
 */
const props = withDefaults(
  defineProps<{
    transaction: Transaction
    /** The account's balance after it, when the list shows one account. */
    balance: MoneyAmount | null
    /** The row directly above in the same day, null at the day's first row (no rule above it). */
    above: Transaction | null
    /** How it shows when it continues the row above (the neighbour rule, `continuationLooks`); none otherwise. */
    continues?: ContinuationLook | null
    today: string
    order: TransactionListOrder
    viewAccountId: ShortId | null
    /** The categories filtered on: their part leads the category chip, with its amount. */
    focus: ReadonlySet<ShortId> | null
    tableFor: (day: string) => RateTable
    now: Date
    /** The device's time zone, read once for the whole list. */
    deviceZone: string
    /** False in a dialog's header: no Button, nothing opens. */
    interactive?: boolean
    /** The row Button's name; "Edit Rewe, 14:30" when left out. */
    buttonLabel?: string
    /** Actions beside opening the row: inside it from `md` up, behind a ⋯ menu on a phone (`RowActions`). */
    actions?: readonly RowAction[]
    /**
     * Gives the row the actions track (a fixed width, `--txn-actions`, 12 rem unless the list sets
     * it) even with no action of its own, drawing an empty cell of that width there; a list where
     * only some rows have an action passes it on every row, so the amount columns line up.
     */
    reserveActions?: boolean
    /** What of the row is a guess: line 1 and the category chip drawn derived, their source on hover. */
    guessed?: RowGuessed | null
  }>(),
  {
    interactive: true,
    buttonLabel: undefined,
    actions: () => [],
    reserveActions: false,
    guessed: null,
  },
)
const emit = defineEmits<{ open: [id: UUID] }>()

const ctx = useRowContext(() => props.viewAccountId)
const layout = useLayoutStore()
/** The running balance is revealed (its "= " shows with it: a hidden balance shows no sign of its line). */
const balanceRevealed = ref(false)
const label = computed(() => props.buttonLabel ?? editLabel(props.transaction, ctx.value))
const title = computed(() => rowTitle(props.transaction, ctx.value))
const onClick = useRowOpen(
  (event) => props.interactive && opensRow(event),
  () => emit('open', props.transaction.id),
)

/**
 * The neighbour rule, when the setting applies it to full rows: the row shows
 * its description as its group's first row does (`rowText`), a rail on the
 * icon column's right edge joins it to the row above, the chips are for screen
 * readers only, and it sits closer to the row above (no rule between them).
 */
const look = computed(() =>
  groupsNeighbours(layout.groupNeighbours, 'full') ? (props.continues ?? null) : null,
)
const continuation = computed(() => look.value !== null)

const TRANSFER_ICON = primeIcon('arrow-right-arrow-left')
const TRANSFER_LOOK: TagLook = { icon: TRANSFER_ICON, colour: '#64748b', fallback: TRANSFER_ICON }

const badge = computed(() => {
  const look = rowLook(props.transaction, ctx.value)
  return look === 'transfer' ? TRANSFER_LOOK : look
})

/** '' for a row with a date only: its time is made up. */
const time = computed(() => shownTime(props.transaction))
const datetime = computed(() => timeAttribute(props.transaction))
/** The place's zone, named on hover when it is not the device's. */
const zone = computed(() => {
  const z = props.transaction.transaction_at.zone
  return z === props.deviceZone ? undefined : zoneTitle(z)
})

const text = computed(() => rowText(props.transaction, ctx.value, look.value))
const marker = computed(() =>
  overrideMarker(props.transaction, props.order, (day) => formatShortDate(day, props.today)),
)
const hasActions = computed(() => props.actions.length > 0)
const actionsTrack = computed(() => hasActions.value || props.reserveActions)
const columns = computed(() =>
  columnLayout('full', props.viewAccountId !== null, actionsTrack.value),
)
const gridClass = computed(() => GRID_CLASS[columns.value])
const balanceColumn = computed(() =>
  COLUMNS[columns.value].includes('balance') ? gridColumn(columns.value, 'balance') : undefined,
)
const line2 = computed(() =>
  [text.value.description, text.value.account].filter((x): x is string => x !== null),
)

const chips = computed(() => rowChips(props.transaction, props.focus, ctx.value.tagsById))
/** A guessed part's look and hover; nothing for a part that is no guess. */
const guessedLook = (source: string | null | undefined) =>
  source ? { class: DERIVED_CLASS, title: source } : {}
/** The category chip is the guessed one; the journey and plain tags never are. */
const chipGuess = (key: string) =>
  key.startsWith('category:') ? guessedLook(props.guessed?.category) : {}

const faded = computed(() => notYetHappened(props.transaction, props.now))
</script>

<template>
  <!-- Rows are py-2: 16 px between two, across their rule. Above a continuation, with no rule,
       that would look doubled: 75 % of it, 12 px (pt-1), and the rail reaches over exactly
       its padding (-mt-1 -mb-2) to meet the next. -->
  <li
    class="group relative"
    :class="[
      interactive ? 'cursor-pointer' : undefined,
      continuation ? 'pt-1 pb-2' : 'py-2',
      faded ? 'opacity-85' : undefined,
      ruleAbove(above, continuation),
    ]"
    :data-id="transaction.id"
    :data-continuation="continuation ? '' : undefined"
    @click="onClick"
  >
    <Button
      v-if="interactive"
      text
      severity="secondary"
      :class="ROW_BUTTON_CLASS"
      :aria-label="label"
      data-row-button
    />
    <div
      class="flex items-start gap-3 md:grid-flow-dense"
      :class="[ROW_CONTENT_CLASS, gridClass]"
      data-row-content
    >
      <div
        class="flex w-8 shrink-0"
        :class="continuation ? '-mt-1 -mb-2 justify-end self-stretch' : 'justify-center'"
        :style="{ gridColumn: gridColumn(columns, 'icon') }"
      >
        <span v-if="continuation" class="w-px bg-gray-200 dark:bg-gray-700" data-rail />
        <IconBadge v-else v-bind="badge" small data-icon />
      </div>
      <div class="min-w-0 flex-1" :style="{ gridColumn: gridColumn(columns, 'main') }">
        <p
          v-if="text.title !== null"
          class="truncate font-medium"
          v-bind="guessedLook(guessed?.title)"
          data-title
        >
          {{ text.title }}
        </p>
        <p
          class="truncate text-sm"
          :class="[MUTED, marker || line2.length > 0 ? '' : time === '' ? 'hidden' : 'md:hidden']"
          data-line2
        >
          <time
            class="whitespace-nowrap tabular-nums md:hidden"
            :datetime="datetime"
            :title="zone"
            >{{ time }}</time
          ><span
            v-if="time !== '' && (marker || line2.length > 0)"
            class="md:hidden"
            aria-hidden="true"
            >{{ ' · ' }}</span
          ><span v-if="marker" :class="DERIVED_CLASS" :title="marker.title" data-override
            ><span class="pi pi-calendar text-xs" aria-hidden="true" /> {{ marker.text }}</span
          ><template v-for="(part, i) in line2" :key="i"
            ><span v-if="marker || i > 0" aria-hidden="true">{{ ' · ' }}</span
            >{{ part }}</template
          >
        </p>
        <p v-if="$slots.note" class="text-sm" :class="MUTED" data-note><slot name="note" /></p>
        <div
          v-if="chips.length > 0"
          :class="continuation ? 'sr-only' : 'mt-1 flex flex-wrap items-center gap-1'"
          data-chips
        >
          <!-- A chip with its part amount and "+n" is one item of the wrapping row: they move
               to a new line together, never apart. -->
          <span
            v-for="chip in chips"
            :key="chip.key"
            class="flex max-w-full min-w-0 flex-nowrap items-center gap-1"
            data-chip-group
          >
            <TagChip
              class="flex"
              :label="chip.label"
              :parents="chip.parents"
              :title="chip.title"
              :icon="chip.icon"
              :colour="chip.colour"
              :fallback="chip.fallback"
              :sr-prefix="chip.srPrefix"
              v-bind="chipGuess(chip.key)"
              data-tag-chip
            />
            <MoneyText
              v-if="chip.part"
              :amount="chip.part"
              class="shrink-0 text-xs tabular-nums"
              data-part
            />
            <span v-if="chip.extra > 0" class="shrink-0 text-xs" :class="MUTED" data-extra
              >+{{ chip.extra }}</span
            >
          </span>
        </div>
      </div>
      <!-- After the title in the document (its phone twin is in line 2); the grid puts it first, so
         the row packs densely: a cell placed before the cursor would else open a second row. -->
      <time
        class="hidden text-sm whitespace-nowrap tabular-nums md:block"
        :class="MUTED"
        :style="{ gridColumn: gridColumn(columns, 'time') }"
        :datetime="datetime"
        :title="zone"
        >{{ time }}</time
      >
      <div class="flex shrink-0 flex-col items-end md:contents">
        <TransactionAmounts
          :transaction="transaction"
          :view-account-id="viewAccountId"
          :table-for="tableFor"
          :today="today"
          :layout="columns"
        />
        <span v-if="balance" class="flex justify-end md:contents" data-balance-line>
          <span
            v-if="!layout.hideAmounts || balanceRevealed"
            class="mr-1 text-sm md:hidden"
            :class="MUTED"
            aria-hidden="true"
            >=
          </span>
          <span
            class="text-right text-sm whitespace-nowrap tabular-nums"
            :style="{ gridColumn: balanceColumn }"
            data-balance
            ><span class="sr-only">{{ 'balance ' }}</span
            ><MoneyText v-model:revealed="balanceRevealed" :amount="balance" signed
          /></span>
        </span>
      </div>
      <RowActions
        v-if="actionsTrack"
        :actions="actions"
        :title="title"
        :style="{ gridColumn: gridColumn(columns, 'actions') }"
      />
    </div>
  </li>
</template>
