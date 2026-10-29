<script setup lang="ts">
import { computed } from 'vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import MoneyText from '@/components/MoneyText.vue'
import TagChip from '@/components/tags/TagChip.vue'
import { DERIVED_CLASS } from '@/components/derived'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Tag, Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import { formatShortDate, formatTimeOfDay } from '@/format/date'
import { primeIcon } from '@/icons/sets'
import type { RateTable } from '@/money/rates'
import { effectiveLook, type TagLook } from '@/tags/look'
import { pathLabel, tagPath } from '@/tags/tree'
import {
  categorySummary,
  liveTag,
  notYetHappened,
  overrideMarker,
  rowLook,
  rowText,
} from '@/transactions/rowModel'
import TransactionAmounts from './TransactionAmounts.vue'
import { MUTED, useRowContext } from './rowShared'

/**
 * A transaction in full (design §4): its badge with the time at the place
 * under it; the title, then the override marker, description and account,
 * then the categories, journey and plain tags as chips; the amounts on the
 * right, and the running balance after them when one account is shown (only
 * from `sm` up: a phone sees it in compact mode). Read-only: nothing here is
 * clickable or looks it, but for the amounts Hide amounts covers.
 */
const props = defineProps<{
  transaction: Transaction
  /** The account's balance after it, when the list shows one account. */
  balance: MoneyAmount | null
  today: string
  order: TransactionListOrder
  viewAccountId: ShortId | null
  /** The categories filtered on: their part leads the category chip, with its amount. */
  focus: ReadonlySet<ShortId> | null
  tableFor: (day: string) => RateTable
  now: Date
  /** The device's time zone, read once for the whole list. */
  deviceZone: string
}>()

const ctx = useRowContext(() => props.viewAccountId)

const TRANSFER_ICON = primeIcon('arrow-right-arrow-left')
const TRANSFER_LOOK: TagLook = { icon: TRANSFER_ICON, colour: '#64748b', fallback: TRANSFER_ICON }

const badge = computed(() => {
  const look = rowLook(props.transaction, ctx.value)
  return look === 'transfer' ? TRANSFER_LOOK : look
})

const time = computed(() => formatTimeOfDay(props.transaction.transaction_at.local))
/** The place's zone, named on hover when it is not the device's. */
const zone = computed(() => {
  const z = props.transaction.transaction_at.zone
  return z === props.deviceZone ? undefined : z
})

const text = computed(() => rowText(props.transaction, ctx.value))
const marker = computed(() =>
  overrideMarker(props.transaction, props.order, (day) => formatShortDate(day, props.today)),
)
const line2 = computed(() =>
  [text.value.description, text.value.account].filter((x): x is string => x !== null),
)

interface Chip extends TagLook {
  key: string
  label: string
  srPrefix: string
  /** The focused part's amount ("Clothing €60"). */
  part: MoneyAmount | null
  /** How many other category parts there are ("+2"). */
  extra: number
}

function chipOf(tag: Tag, role: string, byId: ReadonlyMap<ShortId, Tag>): Chip {
  return {
    key: `${role}:${tag.id}`,
    label: pathLabel(tagPath(tag, byId)),
    srPrefix: `${role}: `,
    ...effectiveLook(tag, byId),
    part: null,
    extra: 0,
  }
}

/** Line 3: deleted tags are left out, a merged one shows the tag it went into. */
const chips = computed<Chip[]>(() => {
  const t = props.transaction
  const byId = ctx.value.tagsById
  const result: Chip[] = []
  const summary = categorySummary(t, props.focus)
  const category = summary === null ? undefined : liveTag(summary.categoryId, byId)
  if (summary && category) {
    result.push({ ...chipOf(category, 'category', byId), part: summary.part, extra: summary.extra })
  }
  const journey = liveTag(t.journey_id, byId)
  if (journey) result.push(chipOf(journey, 'journey', byId))
  const seen = new Set<ShortId>()
  for (const id of t.tags) {
    const tag = liveTag(id, byId)
    if (!tag || seen.has(tag.id)) continue
    seen.add(tag.id)
    result.push(chipOf(tag, 'tag', byId))
  }
  return result
})

const faded = computed(() => notYetHappened(props.transaction, props.now))
</script>

<template>
  <li class="flex items-start gap-3 py-2" :class="faded ? 'opacity-85' : undefined">
    <div class="flex w-12 shrink-0 flex-col items-center gap-1">
      <IconBadge v-bind="badge" small />
      <time
        class="text-xs tabular-nums"
        :class="MUTED"
        :datetime="transaction.transaction_at.local"
        :title="zone"
        >{{ time }}</time
      >
    </div>
    <div class="min-w-0 flex-1">
      <p class="truncate font-medium" data-title>{{ text.title }}</p>
      <p v-if="marker || line2.length > 0" class="truncate text-sm" :class="MUTED" data-line2>
        <span v-if="marker" :class="DERIVED_CLASS" :title="marker.title" data-override
          ><span class="pi pi-calendar text-xs" aria-hidden="true" /> {{ marker.text }}</span
        ><template v-for="(part, i) in line2" :key="i"
          ><span v-if="marker || i > 0" aria-hidden="true">{{ ' · ' }}</span
          >{{ part }}</template
        >
      </p>
      <div v-if="chips.length > 0" class="mt-1 flex flex-wrap items-center gap-1" data-chips>
        <template v-for="chip in chips" :key="chip.key">
          <TagChip
            class="flex"
            :label="chip.label"
            :icon="chip.icon"
            :colour="chip.colour"
            :fallback="chip.fallback"
            :sr-prefix="chip.srPrefix"
            data-tag-chip
          />
          <MoneyText v-if="chip.part" :amount="chip.part" class="text-xs tabular-nums" data-part />
          <span v-if="chip.extra > 0" class="text-xs" :class="MUTED" data-extra
            >+{{ chip.extra }}</span
          >
        </template>
      </div>
    </div>
    <TransactionAmounts
      :transaction="transaction"
      :view-account-id="viewAccountId"
      :table-for="tableFor"
      :today="today"
    />
    <span
      v-if="balance"
      class="hidden min-w-28 shrink-0 text-right text-sm whitespace-nowrap tabular-nums sm:block"
      data-balance
      ><span class="sr-only">{{ 'balance ' }}</span
      ><MoneyText :amount="balance" signed
    /></span>
  </li>
</template>
