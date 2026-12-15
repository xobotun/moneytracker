<script setup lang="ts">
import { zoneTitle } from '@/format/zoneName'
import { computed } from 'vue'
import Button from 'primevue/button'
import MoneyText from '@/components/MoneyText.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { UUID } from '@/db/uuid'
import TagChip from '@/components/tags/TagChip.vue'
import { formatShortDate } from '@/format/date'
import { shownTime, timeAttribute } from '@/transactions/dateOnly'
import type { RateTable } from '@/money/rates'
import { useLayoutStore } from '@/stores/layout'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import {
  amountCells,
  categorySummary,
  compactText,
  compactWideText,
  groupsNeighbours,
  happenedOn,
  isContinuation,
  liveTag,
  notYetHappened,
  overrideMarker,
  transactionKind,
  type ContinuationLook,
} from '@/transactions/rowModel'
import RowActions from './RowActions.vue'
import { COLUMNS, GRID_CLASS, columnLayout, gridColumn } from './columns'
import {
  KIND_COLOUR,
  MUTED,
  ROW_BUTTON_CLASS,
  ROW_CONTENT_CLASS,
  approxOf,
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
 * A transaction on one line (design §5): the time, the override marker, then the
 * text by the neighbour rule (`above` is the row directly above in the same day,
 * null for the day's first; a row that continues it draws a rail on its left
 * instead of a rule above it); the amount from the account only; the running
 * balance whenever one account is shown. From `md` up the content is a grid
 * (`columns.ts`) with the categories and tags, the account and the ≈ base amount
 * in columns of their own. The whole row opens it (`open`), as a full row does.
 */
const props = withDefaults(
  defineProps<{
    transaction: Transaction
    balance: MoneyAmount | null
    above: Transaction | null
    /** Taken for the same props as a full row's (`TransactionItem`); a compact row reads its own continuation. */
    continues?: ContinuationLook | null
    today: string
    order: TransactionListOrder
    viewAccountId: ShortId | null
    /** The categories filtered on: their part leads the PC's category chip, with its amount. */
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
    /** What of the row is a guess: its title and category drawn derived, their source on hover. */
    guessed?: RowGuessed | null
  }>(),
  {
    continues: null,
    interactive: true,
    buttonLabel: undefined,
    actions: () => [],
    reserveActions: false,
    guessed: null,
  },
)
const emit = defineEmits<{ open: [id: UUID] }>()

const ctx = useRowContext(() => props.viewAccountId)
const settings = useMoneySettingsStore()
const layout = useLayoutStore()
const label = computed(() => props.buttonLabel ?? editLabel(props.transaction, ctx.value))
const title = computed(() => rowTitle(props.transaction, ctx.value))
const onClick = useRowOpen(
  (event) => props.interactive && opensRow(event),
  () => emit('open', props.transaction.id),
)

/** The row above for the neighbour rule: none when the setting leaves compact rows alone. */
const groupAbove = computed(() =>
  groupsNeighbours(layout.groupNeighbours, 'compact') ? props.above : null,
)

const marker = computed(() =>
  overrideMarker(props.transaction, props.order, (day) => formatShortDate(day, props.today)),
)
const text = computed(() => compactText(props.transaction, groupAbove.value, ctx.value))
const cell = computed(
  () => amountCells(props.transaction, settings.baseCurrency, props.viewAccountId)[0]!,
)
const colour = computed(() => KIND_COLOUR[transactionKind(props.transaction)])
const faded = computed(() => notYetHappened(props.transaction, props.now))

const hasActions = computed(() => props.actions.length > 0)
const actionsTrack = computed(() => hasActions.value || props.reserveActions)
const columns = computed(() =>
  columnLayout('compact', props.viewAccountId !== null, actionsTrack.value),
)
const gridClass = computed(() => GRID_CLASS[columns.value])
const column = (key: Parameters<typeof gridColumn>[1]) => gridColumn(columns.value, key)

/** '' for a row with a date only: its time is made up. */
const time = computed(() => shownTime(props.transaction))
const datetime = computed(() => timeAttribute(props.transaction))
/** The place's zone, named on hover when it is not the device's. */
const zone = computed(() => {
  const z = props.transaction.transaction_at.zone
  return z === props.deviceZone ? undefined : zoneTitle(z)
})

const continuation = computed(() => isContinuation(props.transaction, groupAbove.value, ctx.value))
const wide = computed(() => compactWideText(props.transaction, groupAbove.value, ctx.value))
const chips = computed(() => rowChips(props.transaction, props.focus, ctx.value.tagsById))

/** A guessed part's look and hover; nothing for a part that is no guess. */
const guessedLook = (source: string | null | undefined) =>
  source ? { class: DERIVED_CLASS, title: source, 'data-guessed': '' } : {}
/** The category chip is the guessed one; the journey and plain tags never are. */
const chipGuess = (key: string) =>
  key.startsWith('category:') ? guessedLook(props.guessed?.category) : {}
/** The PC's title is a guess, unless the row continues the one above (it shows its description then). */
const titleGuess = computed(() => (wide.value.continuation ? null : (props.guessed?.title ?? null)))
/**
 * A phone's text when some of it is a guess: `compactText`'s parts apart (what names the row, the
 * category, the plain tags), so each guess is drawn on its own. Null: the text in one piece.
 */
const phoneParts = computed(() => {
  const g = props.guessed
  if (g === null || continuation.value) return null
  const t = props.transaction
  const byId = ctx.value.tagsById
  const lead = compactText({ ...t, categories: [], tags: [] }, null, ctx.value)
  const summary = categorySummary(t, null, byId)
  const name = summary === null ? undefined : liveTag(summary.categoryId, byId)?.name
  const category =
    summary === null || name === undefined
      ? ''
      : summary.extra > 0
        ? `${name} +${summary.extra}`
        : name
  const tags = t.tags
    .map((id) => liveTag(id, byId))
    .filter((x) => x !== undefined)
    .map((x) => `#${x.name}`)
    .join(' ')
  return [
    { text: lead, guess: g.title },
    { text: category, guess: g.category },
    { text: tags, guess: null },
  ].filter((p) => p.text !== '')
})
/** The account whose amount the row shows: the paid side of an expense or transfer, the receiving one of an income. */
const accountName = computed(() => {
  const t = props.transaction
  const id = transactionKind(t) === 'income' ? t.account_id__to : t.account_id__from
  return id === null ? '' : (ctx.value.accountsById.get(id)?.name ?? '')
})
const approx = computed(() => {
  if (cell.value.inBase) return null
  const day = happenedOn(props.transaction)
  // Called here, in the computed, so a table that fills in later redraws the row.
  return approxOf(cell.value, settings.baseCurrency, day, props.tableFor(day), props.today)
})

/** The neighbour rule's rail: a line on the left of a continuation's text, from the row's top edge to its bottom. */
const RAIL = '-my-1 self-stretch border-l border-gray-200 py-1 pl-3 dark:border-gray-700'
</script>

<template>
  <!-- 44 px high on a phone, a whole touch target; the content centred in it. -->
  <li
    class="group relative flex min-h-11 flex-col justify-center py-1 md:min-h-0"
    :class="[
      interactive ? 'cursor-pointer' : undefined,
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
    <div class="flex items-center gap-3" :class="[ROW_CONTENT_CLASS, gridClass]" data-row-content>
      <time
        class="w-[var(--txn-time,4.5rem)] shrink-0 text-sm whitespace-nowrap tabular-nums"
        :class="MUTED"
        :style="{ gridColumn: column('time') }"
        :datetime="datetime"
        :title="zone"
        >{{ time }}</time
      >
      <p
        class="flex min-w-0 flex-1 items-center md:hidden"
        :class="continuation ? RAIL : undefined"
        data-text
      >
        <span class="min-w-0 truncate">
          <span v-if="marker" :class="DERIVED_CLASS" :title="marker.title" data-override
            ><span class="pi pi-calendar text-xs" aria-hidden="true" /> {{ marker.text }}</span
          ><span v-if="marker && text" aria-hidden="true">{{ ' · ' }}</span
          ><template v-if="phoneParts"
            ><template v-for="(part, i) in phoneParts" :key="i"
              ><template v-if="i > 0">{{ ' · ' }}</template
              ><span v-bind="guessedLook(part.guess)">{{ part.text }}</span></template
            ></template
          ><template v-else>{{ text }}</template></span
        >
      </p>
      <p
        class="hidden min-w-0 items-center md:flex"
        :class="continuation ? RAIL : undefined"
        :style="{ gridColumn: column('main') }"
        data-wide-text
      >
        <span class="min-w-0 truncate">
          <span v-if="marker" :class="DERIVED_CLASS" :title="marker.title"
            ><span class="pi pi-calendar text-xs" aria-hidden="true" /> {{ marker.text }}</span
          ><span v-if="marker && (wide.title || wide.description)" aria-hidden="true">{{
            ' · '
          }}</span
          ><span v-bind="guessedLook(titleGuess)" data-wide-title>{{ wide.title }}</span
          ><span v-if="wide.description" :class="MUTED"
            ><span aria-hidden="true">{{ ' · ' }}</span
            >{{ wide.description }}</span
          ></span
        >
      </p>
      <div
        class="hidden min-w-0 flex-wrap items-center gap-1 md:flex"
        :class="continuation ? 'opacity-60' : undefined"
        :style="{ gridColumn: column('tags') }"
        data-tags
      >
        <template v-for="chip in chips" :key="chip.key">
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
          <MoneyText v-if="chip.part" :amount="chip.part" class="text-xs tabular-nums" data-part />
          <span v-if="chip.extra > 0" class="text-xs" :class="MUTED" data-extra
            >+{{ chip.extra }}</span
          >
        </template>
      </div>
      <p
        v-if="COLUMNS[columns].includes('account')"
        class="hidden min-w-0 truncate md:block"
        :style="{ gridColumn: column('account') }"
        data-account
      >
        {{ accountName }}
      </p>
      <span
        class="shrink-0 font-semibold whitespace-nowrap tabular-nums md:text-right"
        :class="colour"
        :style="{ gridColumn: column('amount') }"
        data-amounts
        data-cell
        >{{ cell.sign }}<MoneyText :amount="cell.amount"
      /></span>
      <span
        class="hidden text-right text-sm whitespace-nowrap tabular-nums md:block"
        :class="approx ? DERIVED_CLASS : undefined"
        :style="{ gridColumn: column('base') }"
        :title="approx?.title"
        data-base
        ><template v-if="approx"
          ><MoneyText :amount="approx.amount" prefix="≈" /><span class="sr-only">{{
            approx.spoken
          }}</span></template
        ></span
      >
      <span
        v-if="balance"
        class="min-w-28 shrink-0 text-right text-sm whitespace-nowrap tabular-nums"
        :style="{
          gridColumn: COLUMNS[columns].includes('balance') ? column('balance') : undefined,
        }"
        data-balance
        ><span class="sr-only">{{ 'balance ' }}</span
        ><MoneyText :amount="balance" signed
      /></span>
      <RowActions
        v-if="actionsTrack"
        :actions="actions"
        :title="title"
        :style="{ gridColumn: column('actions') }"
      />
    </div>
    <p
      v-if="$slots.note"
      class="relative z-[1] text-sm pl-[calc(var(--txn-time,4.5rem)+0.75rem)]"
      :class="MUTED"
      data-note
    >
      <slot name="note" />
    </p>
  </li>
</template>
