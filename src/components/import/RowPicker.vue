<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import FormRefusal from '@/components/FormRefusal.vue'
import MoneyText from '@/components/MoneyText.vue'
import TransactionItem from '@/components/transactions/TransactionItem.vue'
import { MUTED, rowTitle, useRowContext, useRowSupport } from '@/components/transactions/rowShared'
import { wallOf } from '@/db/LocalMoment'
import type { MoneyAmount } from '@/db/MoneyAmount'
import { sameNumber } from '@/db/repositories/transactionRules'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { dayName, formatDayHeader, formatShortDate, formatTimeOfDay } from '@/format/date'
import { addDays } from '@/money/dates'
import { PICK_DAYS } from '@/import/review'
import { onLineSide, sideOf } from '@/import/reviewPatch'
import type { ParsedLine, ReviewLine } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { dayOfLine, useImportStore } from '@/stores/importReview'
import { hasTimeOfDay } from '@/import/keys'
import { isDateOnly, shownTime } from '@/transactions/dateOnly'
import { bankAmountOf, holderOfRow, lineWords, pickGap } from './waitWords'

/**
 * "Pick one of my rows…" (import design §9.3, §9.8) for one line or a selection of one account:
 * Pavel's rows of the account around the lines' days (`pickableFor(refs)`, within `PICK_DAYS`,
 * wider than any automatic window), newest first, each the Transactions row with its gap from the
 * bank's line. Choosing one shows what Import would write on it (`store.pickPreview`: its amount, a
 * transfer's far side and its time, the lines' sum for a selection) or why it cannot take it (`FormRefusal`): another line of the
 * account already takes it, it is on the other side of the line, or the line is not offered it.
 * "Use this row" emits `picked`; the parent decides and closes it. `close`: Cancel or Escape.
 */
const props = defineProps<{ refs: readonly string[] }>()
const emit = defineEmits<{ picked: [transactionId: UUID]; close: [] }>()

const store = useImportStore()
const accounts = useAccountsStore()
const ctx = useRowContext(() => null)
const visible = ref(true)
const chosen = ref<UUID | null>(null)

const reviewLineOf = (ref: string): ReviewLine | null =>
  store.review?.lines.find((l) => l.ref === ref || l.refs.includes(ref)) ?? null
/** The bank's lines, as the statement gives them. */
const lines = computed<ParsedLine[]>(() =>
  props.refs.flatMap((ref) => {
    const s = [...store.staged, ...store.moneyloverStaged].find((x) => x.ref === ref)
    return s ? [s.line] : []
  }),
)
const head = computed(() => (props.refs[0] === undefined ? null : reviewLineOf(props.refs[0])))
/** The lines are a MoneyLover export's: its rows are named so in the gaps and refusals (m1). */
const owner = computed<'bank' | 'moneylover'>(() =>
  head.value?.ml !== undefined ? 'moneylover' : 'bank',
)
const lineName = computed(() =>
  owner.value === 'moneylover' ? "MoneyLover's line" : "The bank's line",
)
const account = computed(() => head.value?.account_id ?? null)
const accountName = computed(() =>
  account.value === null
    ? 'the account'
    : (accounts.byId.get(account.value)?.name ?? 'the account'),
)
/** The first line's moment, when it has a time of day (`hasTimeOfDay`): what the row's time becomes. */
const bankAt = computed(() => {
  const first = lines.value[0]
  const at = head.value?.key?.line_at ?? null
  return first !== undefined && at !== null && hasTimeOfDay(first, at) ? at : null
})
const bankAmount = computed(() => bankAmountOf(lines.value))
const bankDay = computed(() => (lines.value[0] ? dayOfLine(lines.value[0]) : null))

const rows = computed<Transaction[]>(() => store.pickableFor(props.refs))
const { today, now, deviceZone, tableFor } = useRowSupport(() => rows.value)

/** The rows under their days, newest first. */
const days = computed(() => {
  const out: { day: string; rows: Transaction[] }[] = []
  for (const t of rows.value) {
    const day = wallOf(t.transaction_at).day
    const last = out[out.length - 1]
    if (last?.day === day) last.rows.push(t)
    else out.push({ day, rows: [t] })
  }
  return out
})

const intro = computed(() => {
  const ds = lines.value.flatMap((l) => dayOfLine(l) ?? []).sort()
  if (ds.length === 0) return `Your rows of ${accountName.value}, newest first.`
  const from = formatShortDate(addDays(ds[0]!, -PICK_DAYS), today.value)
  const to = formatShortDate(addDays(ds[ds.length - 1]!, PICK_DAYS), today.value)
  return `Your rows of ${accountName.value} from ${from} to ${to}, newest first.`
})

/** For one line, the rows the review offers it as "Pick one of my rows…"; null for a selection. */
const offered = computed<Set<string> | null>(() => {
  const line = head.value
  if (props.refs.length !== 1 || line === null) return null
  return new Set(line.choices.flatMap((d) => (d.kind === 'pick' ? [d.transaction_id] : [])))
})

/** Why the chosen row cannot take the bank's line; null when it can. */
function refusalFor(t: Transaction): string | null {
  const mine = new Set(props.refs.flatMap((r) => reviewLineOf(r)?.ref ?? []))
  const holder = holderOfRow(store.review, t.id, account.value, mine)
  if (holder) {
    const holderIsMl = holder.ml !== undefined
    return `This row already takes ${holderIsMl ? "MoneyLover's" : "the bank's"} line ${lineWords([...store.staged, ...store.moneyloverStaged], holder.ref, (d) => formatShortDate(d, today.value))}: decide that line otherwise first.`
  }
  const first = lines.value[0]
  if (first && account.value !== null && !onLineSide(t, first, account.value)) {
    return sideOf(first) === 'from'
      ? `${lineName.value} takes money out of ${accountName.value}; this row puts money in.`
      : `${lineName.value} puts money into ${accountName.value}; this row takes money out.`
  }
  if (offered.value !== null && !offered.value.has(t.id)) return 'This line cannot add to this row.'
  return null
}

const chosenRow = computed(() => rows.value.find((t) => t.id === chosen.value) ?? null)
/** What Import would write for the pick, as the review works it out; null when it would refuse. */
const preview = computed(() => {
  const row = chosenRow.value
  return row !== null && refusalFor(row) === null ? store.pickPreview(props.refs, row.id) : null
})
const refusal = computed(() => {
  const row = chosenRow.value
  if (row === null) return null
  return (
    refusalFor(row) ??
    (preview.value === null
      ? `The review would not give this row to ${owner.value === 'moneylover' ? 'MoneyLover’s' : 'the bank’s'} line.`
      : null)
  )
})
/** The shown change: what moves on the row, its far side and its moment, each only when it moves. */
const change = computed(() => {
  const p = preview.value
  const row = chosenRow.value
  if (p === null || row === null) return null
  const differs = (x: MoneyAmount, y: MoneyAmount) => !sameNumber(x, y) || x.currency !== y.currency
  // As the account saw it: money leaving it is negative, the transfer's far side the opposite.
  const sign = p.side === 'from' ? -1 : 1
  const signed = (x: MoneyAmount, k: number): MoneyAmount => ({ ...x, value: x.value * k })
  const pair = (x: { before: MoneyAmount; after: MoneyAmount }, k: number) => ({
    before: signed(x.before, k),
    after: signed(x.after, k),
  })
  const farId = p.side === 'from' ? row.account_id__to : row.account_id__from
  const before = wallOf(p.at.before)
  const after = wallOf(p.at.after)
  return {
    amount: differs(p.amount.before, p.amount.after) ? pair(p.amount, sign) : null,
    far:
      p.far !== null && differs(p.far.before, p.far.after)
        ? {
            ...pair(p.far, -sign),
            name: farId === null ? null : (accounts.byId.get(farId)?.name ?? null),
          }
        : null,
    time:
      before.day !== after.day || before.time !== after.time
        ? {
            from: p.at.before.local,
            to: p.at.after.local,
            day: before.day === after.day ? null : { from: before.day, to: after.day },
            // A row with a date only had no time: "no time → 16:00".
            fromDateOnly: isDateOnly(row),
          }
        : null,
  }
})
/** A moment of the change: its time ("no time" for a date only), and its day when the day changes too. */
const momentWords = (local: string, day: string | null, dateOnly = false) =>
  `${day ? `${formatShortDate(day, today.value)} ` : ''}${dateOnly ? 'no time' : formatTimeOfDay(local)}`

const gapOf = (t: Transaction) =>
  pickGap(
    t,
    account.value,
    { at: bankAt.value, day: bankDay.value, amount: bankAmount.value },
    owner.value,
  )
const labelOf = (t: Transaction) => {
  const time = shownTime(t)
  return `Choose ${rowTitle(t, ctx.value)}${time === '' ? '' : `, ${time}`}`
}
const CHOSEN = 'bg-(--p-highlight-background) ring-2 ring-(--p-primary-color) ring-inset'

function use(): void {
  if (chosen.value === null || refusal.value !== null) return
  emit('picked', chosen.value)
}
function hide(open: boolean): void {
  if (open) return
  visible.value = false
  emit('close')
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    header="Pick one of my rows"
    :draggable="false"
    class="w-[46rem] max-w-[calc(100vw-2rem)]"
    @update:visible="hide"
  >
    <div class="flex flex-col gap-3">
      <p class="text-sm" data-intro>{{ intro }}</p>
      <div v-if="days.length > 0" class="max-h-[50vh] overflow-y-auto">
        <section v-for="d in days" :key="d.day" :data-day="d.day">
          <h3
            data-day-header
            class="sticky top-0 z-[5] border-b border-gray-200 bg-(--p-dialog-background) py-1.5 text-sm font-semibold dark:border-gray-700"
          >
            <span v-if="dayName(d.day, today)">{{ dayName(d.day, today) }} </span
            ><span :class="dayName(d.day, today) ? ['font-normal', MUTED] : undefined">{{
              formatDayHeader(d.day, today)
            }}</span>
          </h3>
          <ul>
            <TransactionItem
              v-for="t in d.rows"
              :key="t.id"
              :transaction="t"
              :today="today"
              :now="now"
              :device-zone="deviceZone"
              :table-for="tableFor"
              :button-label="labelOf(t)"
              :data-pick-row="t.id"
              :data-chosen="chosen === t.id ? '' : undefined"
              :class="chosen === t.id ? CHOSEN : undefined"
              @open="chosen = $event"
            >
              <template #note
                ><span data-gap>{{ gapOf(t) }}</span></template
              >
            </TransactionItem>
          </ul>
        </section>
      </div>
      <p v-else class="text-sm" :class="MUTED">No row of yours in {{ accountName }} so near.</p>
    </div>
    <template #footer>
      <div class="flex w-full flex-wrap items-center justify-end gap-2">
        <FormRefusal :text="refusal" own-row />
        <p
          v-if="change && !change.amount && !change.far && !change.time"
          class="min-w-0 flex-1 basis-40 text-sm"
          data-change
        >
          Nothing of yours changes.
        </p>
        <p v-else-if="change" class="min-w-0 flex-1 basis-40 text-sm" data-change>
          <template v-if="change.amount">
            <MoneyText :amount="change.amount.before" class="whitespace-nowrap" /> →
            <MoneyText :amount="change.amount.after" class="whitespace-nowrap" />
          </template>
          <template v-if="change.far">
            <template v-if="change.amount">, </template>{{ change.far.name ?? 'The other side' }}:
            <MoneyText :amount="change.far.before" class="whitespace-nowrap" /> →
            <MoneyText :amount="change.far.after" class="whitespace-nowrap" />
          </template>
          <template v-if="change.time">
            <template v-if="change.amount || change.far">, </template
            >{{
              momentWords(change.time.from, change.time.day?.from ?? null, change.time.fromDateOnly)
            }}
            →
            {{ momentWords(change.time.to, change.time.day?.to ?? null) }}
          </template>
        </p>
        <Button label="Cancel" text severity="secondary" @click="hide(false)" />
        <Button label="Use this row" :disabled="chosen === null || refusal !== null" @click="use" />
      </div>
    </template>
  </Dialog>
</template>
