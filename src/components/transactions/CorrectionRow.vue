<script setup lang="ts">
import { zoneTitle } from '@/format/zoneName'
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import IconBadge from '@/components/icons/IconBadge.vue'
import MoneyText from '@/components/MoneyText.vue'
import TagChip from '@/components/tags/TagChip.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { ShortId } from '@/db/shortId'
import { formatMoney } from '@/format/currency'
import { formatTimeOfDay } from '@/format/date'
import type { TagLook } from '@/tags/look'
import { useAccountsStore } from '@/stores/accounts'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import type { TransactionRowStyle } from '@/stores/layout-types'
import { correctionDifference, type CorrectionListRow } from '@/transactions/correctionRows'
import { oneLine } from '@/transactions/oneLine'
import { liveTag } from '@/transactions/rowModel'
import { COLUMNS, GRID_CLASS, columnLayout, gridColumn, type ColumnKey } from './columns'
import { CORRECTION_ICON } from './correctionLook'
import {
  MUTED,
  ROW_BUTTON_CLASS,
  ROW_CONTENT_CLASS,
  chipOf,
  opensRow,
  useRowOpen,
} from './rowShared'

/**
 * A balance correction in the Transactions list (docs/plans/2026-11-29-balance-corrections-design.md
 * §4), in the columns of the rows around it, full or compact: "Balance correction" with its account
 * and note, the time, the difference it makes in the amount column — derived, so faint, its
 * source in its title — and the amount typed: in the Balance column of a statement, else on the
 * row's line ("set to 123.79 €"). Its category, a label only (TXLIST-13.10), is a chip as a
 * transaction's is: on a third line of a full row, in the tags column of a compact one on the PC,
 * named on the line on a phone; a deleted one is not shown, a merged one shows its target. The
 * whole row opens it (`open`), like a transaction's.
 */
const props = defineProps<{
  row: CorrectionListRow
  mode: TransactionRowStyle
  viewAccountId: ShortId | null
  /** The day's first row: no rule above it. */
  first: boolean
  /** A transaction follows: the rule between them is this row's (the transaction has none above it, a correction being no row it compares itself with). */
  ruleBelow: boolean
  /** The device's time zone, read once for the whole list. */
  deviceZone: string
}>()
const emit = defineEmits<{ open: [row: CorrectionListRow] }>()

const accounts = useAccountsStore()
const layout = useLayoutStore()
const tags = useTagsStore()
/** The statement balance is revealed (its "= " shows with it: a hidden balance shows no sign of its line). */
const balanceRevealed = ref(false)

/** The badge: the app's neutral grey, like a transfer's. */
const LOOK: TagLook = { icon: CORRECTION_ICON, colour: '#64748b', fallback: CORRECTION_ICON }

const correction = computed(() => props.row.correction)
const full = computed(() => props.mode === 'full')
/** One account's statement: the Balance column shows the amount typed. */
const statement = computed(() => props.viewAccountId !== null)
const columns = computed(() => columnLayout(props.mode, statement.value))
const gridClass = computed(() => GRID_CLASS[columns.value])
const column = (key: ColumnKey) =>
  COLUMNS[columns.value].includes(key) ? gridColumn(columns.value, key) : undefined

const accountName = computed(() => accounts.byId.get(correction.value.account_id)?.name ?? '')
/** The category's chip; null with none, or a deleted one (hidden, TAGS-07.2). */
const chip = computed(() => {
  const tag = liveTag(correction.value.category_id, tags.byId)
  return tag ? chipOf(tag, 'category', tags.byId) : null
})
/** The account on the row's line: in the all-accounts list (none in a statement). */
const lineAccount = computed(() => (statement.value ? null : accountName.value || null))
/** A compact row's Account column names it from `md` up: on the line only on a phone then. */
const lineAccountClass = computed(() =>
  !full.value && column('account') ? 'md:hidden' : undefined,
)
const time = computed(() => formatTimeOfDay(correction.value.corrected_at.local))
const zone = computed(() => {
  const z = correction.value.corrected_at.zone
  return z === props.deviceZone ? undefined : zoneTitle(z)
})
const difference = computed(() => correctionDifference(props.row))
/** Where the difference comes from, for its title; its figures only while amounts show. */
const source = computed(() => {
  const before = props.row.before
  if (!before) return undefined
  return layout.hideAmounts
    ? 'Worked out: the amount counted minus the balance in the app just before it'
    : `Worked out: ${formatMoney(correction.value.balance)} counted, minus ${formatMoney(before)} in the app just before it`
})
const label = computed(
  () => `Edit the balance correction of ${accountName.value || 'the account'}, ${time.value}`,
)

const onClick = useRowOpen(opensRow, () => emit('open', props.row))
</script>

<template>
  <li
    class="group relative cursor-pointer"
    :class="[
      full ? 'py-2' : 'flex min-h-11 flex-col justify-center py-1 md:min-h-0',
      first ? undefined : 'border-t border-gray-100 dark:border-gray-800',
      ruleBelow ? 'border-b border-gray-100 dark:border-gray-800' : undefined,
    ]"
    :data-id="correction.id"
    data-correction
    @click="onClick"
  >
    <Button
      text
      severity="secondary"
      :class="ROW_BUTTON_CLASS"
      :aria-label="label"
      data-row-button
    />
    <div
      class="flex gap-3 md:grid-flow-dense"
      :class="[ROW_CONTENT_CLASS, gridClass, full ? 'items-start' : 'items-center']"
      data-row-content
    >
      <time
        class="shrink-0 text-sm whitespace-nowrap tabular-nums"
        :class="[MUTED, full ? 'hidden md:block' : 'w-[var(--txn-time,4.5rem)]']"
        :style="{ gridColumn: column('time') }"
        :datetime="correction.corrected_at.local"
        :title="zone"
        >{{ time }}</time
      >
      <div
        v-if="full"
        class="flex w-8 shrink-0 justify-center"
        :style="{ gridColumn: column('icon') }"
      >
        <IconBadge v-bind="LOOK" small data-icon />
      </div>
      <div class="min-w-0 flex-1" :style="{ gridColumn: column('main') }">
        <p class="truncate" :class="full ? 'font-medium' : undefined" data-title>
          Balance correction<span v-if="!full" :class="MUTED"
            ><span v-if="lineAccount" :class="lineAccountClass">{{ ` · ${lineAccount}` }}</span
            ><template v-if="!statement"
              >{{ ' · set to ' }}<MoneyText :amount="correction.balance" /></template
            ><span v-if="chip" class="md:hidden" data-category-name>{{ ` · ${chip.label}` }}</span
            ><template v-if="correction.note">{{ ` · ${oneLine(correction.note)}` }}</template></span
          >
        </p>
        <p v-if="full" class="truncate text-sm" :class="MUTED" data-line2>
          <time
            class="whitespace-nowrap tabular-nums md:hidden"
            :datetime="correction.corrected_at.local"
            :title="zone"
            >{{ time }}</time
          ><template v-if="lineAccount"
            ><span class="md:hidden" aria-hidden="true">{{ ' · ' }}</span
            >{{ lineAccount }}</template
          ><template v-if="!statement"
            ><span :class="lineAccount ? undefined : 'md:hidden'" aria-hidden="true">{{
              ' · '
            }}</span
            >set to <MoneyText :amount="correction.balance" data-set-to /></template
          ><template v-if="correction.note"
            ><span
              :class="lineAccount || !statement ? undefined : 'md:hidden'"
              aria-hidden="true"
              >{{ ' · ' }}</span
            
            >{{ oneLine(correction.note) }}</template
          >
        </p>
        <div v-if="full && chip" class="mt-1 flex flex-wrap items-center gap-1" data-chips>
          <TagChip
            class="flex"
            :label="chip.label"
            :parents="chip.parents"
            :title="chip.title"
            :icon="chip.icon"
            :colour="chip.colour"
            :fallback="chip.fallback"
            :sr-prefix="chip.srPrefix"
            data-tag-chip
          />
        </div>
      </div>
      <div
        v-if="!full && column('tags')"
        class="hidden min-w-0 flex-wrap items-center gap-1 md:flex"
        :style="{ gridColumn: column('tags') }"
        data-tags
      >
        <TagChip
          v-if="chip"
          class="flex"
          :label="chip.label"
          :parents="chip.parents"
          :title="chip.title"
          :icon="chip.icon"
          :colour="chip.colour"
          :fallback="chip.fallback"
          :sr-prefix="chip.srPrefix"
          data-tag-chip
        />
      </div>
      <p
        v-if="!full && column('account')"
        class="hidden min-w-0 truncate md:block"
        :style="{ gridColumn: column('account') }"
        data-account
      >
        {{ accountName }}
      </p>
      <!-- A phone stacks the difference over the balance; the PC lets each take its column. -->
      <div
        class="flex shrink-0 items-end gap-x-3 md:contents"
        :class="full ? 'flex-col' : 'flex-row items-baseline'"
      >
        <span
          class="text-right whitespace-nowrap tabular-nums"
          :style="{ gridColumn: column(full ? 'from' : 'amount') }"
          data-difference
        >
          <span v-if="difference" class="font-semibold" :class="DERIVED_CLASS" :title="source"
            ><span class="sr-only">{{ 'difference ' }}</span
            ><MoneyText :amount="difference" plus
          /></span>
        </span>
        <span
          v-if="statement"
          class="flex justify-end text-sm whitespace-nowrap tabular-nums md:contents"
          data-balance-line
        >
          <span
            v-if="!layout.hideAmounts || balanceRevealed"
            class="mr-1 md:hidden"
            :class="MUTED"
            aria-hidden="true"
            >= </span
          >
          <span class="text-right" :style="{ gridColumn: column('balance') }" data-balance
            ><span class="sr-only">{{ 'balance set to ' }}</span
            ><MoneyText v-model:revealed="balanceRevealed" :amount="correction.balance" signed
          /></span>
        </span>
      </div>
    </div>
  </li>
</template>
