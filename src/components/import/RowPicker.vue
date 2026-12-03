<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import FormRefusal from '@/components/FormRefusal.vue'
import MoneyText from '@/components/MoneyText.vue'
import TransactionItem from '@/components/transactions/TransactionItem.vue'
import { MUTED, rowTitle, useRowContext, useRowSupport } from '@/components/transactions/rowShared'
import { wallOf } from '@/db/LocalMoment'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { dayName, formatDayHeader, formatShortDate, formatTimeOfDay } from '@/format/date'
import { addDays } from '@/money/dates'
import { PICK_DAYS } from '@/import/review'
import { onLineSide, sideOf } from '@/import/reviewPatch'
import type { ParsedLine, ReviewLine } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { dayOfLine, useImportStore } from '@/stores/importReview'
import { bankAmountOf, pickChange, pickGap } from './waitWords'

/**
 * "Pick one of my rows…" (import design §9.3, §9.8) for one line or a selection of one account:
 * Pavel's rows of the account around the lines' days (`pickableFor(refs)`, within `PICK_DAYS`,
 * wider than any automatic window), newest first, each the Transactions row with its gap from the
 * bank's line. Choosing one shows what the bank's line changes on it (its amount and time, the
 * lines' sum for a selection) or why it cannot take it (`FormRefusal`): another line of the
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
    const s = store.staged.find((x) => x.ref === ref)
    return s ? [s.line] : []
  }),
)
const head = computed(() => (props.refs[0] === undefined ? null : reviewLineOf(props.refs[0])))
const account = computed(() => head.value?.account_id ?? null)
const accountName = computed(() =>
  account.value === null
    ? 'the account'
    : (accounts.byId.get(account.value)?.name ?? 'the account'),
)
/** The first line's moment, when it has a time of day: what the row's time becomes. */
const bankAt = computed(() =>
  lines.value[0]?.started != null ? (head.value?.key?.line_at ?? null) : null,
)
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

/** The row a review line takes: the transaction its proposal adds to, completes or deletes. */
function rowOf(l: ReviewLine): string | null {
  const p = l.proposal
  return p !== null && (p.action === 'add' || p.action === 'complete' || p.action === 'delete')
    ? p.transaction_id
    : null
}
/** A review line as the refusal names it: its bank's text and its day. */
function lineWords(l: ReviewLine): string {
  const s = store.staged.find((x) => x.ref === l.ref)?.line
  const day = s ? dayOfLine(s) : null
  return `"${s?.text ?? ''}"${day ? ` of ${formatShortDate(day, today.value)}` : ''}`
}

/** Why the chosen row cannot take the bank's line; null when it can. */
function refusalFor(t: Transaction): string | null {
  const mine = new Set(props.refs.flatMap((r) => reviewLineOf(r)?.ref ?? []))
  const holder = store.review?.lines.find(
    (l) => !mine.has(l.ref) && l.account_id === account.value && rowOf(l) === t.id,
  )
  if (holder) {
    return `This row already takes the bank's line ${lineWords(holder)}: decide that line otherwise first.`
  }
  const first = lines.value[0]
  if (first && account.value !== null && !onLineSide(t, first, account.value)) {
    return sideOf(first) === 'from'
      ? `The bank's line takes money out of ${accountName.value}; this row puts money in.`
      : `The bank's line puts money into ${accountName.value}; this row takes money out.`
  }
  if (offered.value !== null && !offered.value.has(t.id)) return 'This line cannot add to this row.'
  return null
}

const chosenRow = computed(() => rows.value.find((t) => t.id === chosen.value) ?? null)
const refusal = computed(() => (chosenRow.value ? refusalFor(chosenRow.value) : null))
const change = computed(() =>
  chosenRow.value && refusal.value === null
    ? pickChange(chosenRow.value, account.value, { at: bankAt.value, amount: bankAmount.value })
    : null,
)
/** A moment of the change: its time, and its day when the day changes too. */
const momentWords = (local: string, day: string | null) =>
  `${day ? `${formatShortDate(day, today.value)} ` : ''}${formatTimeOfDay(local)}`

const gapOf = (t: Transaction) =>
  pickGap(t, account.value, { at: bankAt.value, day: bankDay.value, amount: bankAmount.value })
const labelOf = (t: Transaction) =>
  `Choose ${rowTitle(t, ctx.value)}, ${formatTimeOfDay(t.transaction_at.local)}`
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
          v-if="change && !change.amount && !change.time"
          class="min-w-0 flex-1 basis-40 text-sm"
          data-change
        >
          Nothing of yours changes.
        </p>
        <p v-else-if="change" class="min-w-0 flex-1 basis-40 text-sm" data-change>
          <template v-if="change.amount">
            <MoneyText :amount="change.amount.from" class="whitespace-nowrap" /> →
            <MoneyText :amount="change.amount.to" class="whitespace-nowrap" /> </template
          ><template v-if="change.amount && change.time">, </template
          ><template v-if="change.time"
            >{{ momentWords(change.time.from, change.time.day?.from ?? null) }} →
            {{ momentWords(change.time.to, change.time.day?.to ?? null) }}</template
          >
        </p>
        <Button label="Cancel" text severity="secondary" @click="hide(false)" />
        <Button label="Use this row" :disabled="chosen === null || refusal !== null" @click="use" />
      </div>
    </template>
  </Dialog>
</template>
