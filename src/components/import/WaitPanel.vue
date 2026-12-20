<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import Button from 'primevue/button'
import FormRefusal from '@/components/FormRefusal.vue'
import { DERIVED_CLASS } from '@/components/derived'
import MoneyText from '@/components/MoneyText.vue'
import TransactionItem from '@/components/transactions/TransactionItem.vue'
import { MUTED, useRowSupport } from '@/components/transactions/rowShared'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import { formatShortDate } from '@/format/date'
import { shownTime } from '@/transactions/dateOnly'
import { RowTakenTwiceError } from '@/import/commitPlan'
import { promptQuestion } from '@/import/review'
import { feeOf } from '@/import/revolutPlan'
import type { MoneyLoverOffer } from '@/import/moneylover/types'
import type {
  Candidate,
  CompletedByLine,
  Decision,
  PromptKey,
  ReviewLine,
  StagedLine,
} from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { dayOfLine, useImportStore } from '@/stores/importReview'
import RowPicker from './RowPicker.vue'
import { promptId } from './selection'
import TextWithAmounts from './TextWithAmounts.vue'
import { useOfferText } from './offerText'
import {
  candidateGap,
  lineWords,
  ML_CHOICE_WORDS,
  moneyLoverRowSummary,
  MONEYLOVER_ROW,
  sameDecision,
  sourceWords,
  SPLIT_LEAVES_EDIT,
  splitLeavesEdit,
  ZONE_SOURCE_WORDS,
  zoneCity,
} from './waitWords'

/**
 * A line decided in place (board 4, import design §9.2–§9.4), under its row, framed in amber: a
 * waiting line, a pending line recorded with its completed line, or a line adding to a transfer of
 * Pavel's by default (Pavel, 2026-12-09: "Fine, let's have both choices by default there."; the
 * row's `decides`). It shows why it waits or what it does (the review's `why`, "Why it waits:"
 * for a line that waits), how the last Import left it (`lineMark`), the statement's line as the
 * bank wrote it, what importing it as is does ("Default: …"), the rows of Pavel's that may be it,
 * each the Transactions row with where its time came from, its gap and its own choices ("Add to
 * this row"), the completed lines a pending line may be (`completed_by`, worded by
 * `completedByLine`), the pockets and accounts for a line naming none, and one Button per other
 * choice of `line.choices`, in their order; the choice the review preselects is the primary
 * Button, and goes first. "Pick one of my rows…" stands for every `pick` choice and opens
 * `RowPicker`. Below the choices, a pair Pavel kept an edit of is told that "Two separate
 * transactions" would leave the edit unused (`splitLeavesEdit`, engine call 452).
 *
 * A choice calls `decide` (a pocket or an account: `setLineAccount`); the panel then emits
 * `close`, and the line moves to its group, ticked. A choice the store or the review refuses (a
 * row another line took meanwhile) keeps the panel open, says why (`FormRefusal`) and leaves the
 * line's tick as it was. Escape and Close emit `close`; the row gives the focus back to Decide.
 */
const props = defineProps<{ line: ReviewLine }>()
const emit = defineEmits<{ close: [] }>()

const store = useImportStore()
const accounts = useAccountsStore()
const root = ref<HTMLElement | null>(null)
const busy = ref(false)
const refusal = ref<string | null>(null)
const picking = ref(false)

/** The line as the review holds it now: the store builds the review again after every choice. */
const line = computed<ReviewLine>(
  () =>
    store.review?.lines.find((l) => l.ref === props.line.ref || l.refs.includes(props.line.ref)) ??
    props.line,
)
/** A MoneyLover line (MLOVER-07.2): its rows are not a bank's lines, and it may offer choices of its own. */
const ml = computed(() => line.value.ml ?? null)
const stagedOf = (ref: string): StagedLine | null =>
  store.staged.find((s) => s.ref === ref) ??
  store.moneyloverStaged.find((s) => s.ref === ref) ??
  null
const statementLines = computed(() => line.value.refs.flatMap((r) => stagedOf(r) ?? []))
const head = computed(() => statementLines.value[0]?.line ?? null)
const currency = computed(() => head.value?.currency ?? null)
const offerText = useOfferText(() => currency.value)

const { today, now, deviceZone, tableFor } = useRowSupport(() =>
  line.value.candidates.map((c) => c.transaction),
)
const accountName = (id: ShortId | null) =>
  id === null ? null : (accounts.byId.get(id)?.name ?? null)
const dayWords = (day: string) => formatShortDate(day, today.value)
/** A wall moment the statement wrote ('YYYY-MM-DD HH:MM:SS'), its time as written. */
const wallWords = (wall: string) => `${dayWords(wall.slice(0, 10))} ${wall.slice(11)}`

/** The line as names say it: "Uber, 7 Nov". */
const name = computed(() => {
  const l = head.value
  if (l === null) return 'this line'
  const day = dayOfLine(l)
  return day === null ? l.text : `${l.text}, ${dayWords(day)}`
})

// ---------- the statement's line ----------

interface StatementWords {
  ref: string
  /** The words up to the zone ("started 7 Nov 18:30:20 "), then the zone, then the rest, with the amount. */
  before: string
  zone: { words: string; title: string; derived: boolean } | null
  middle: string
  amount: MoneyAmount
  fee: MoneyAmount | null
}
/** Where a file's zone came from (`zone_source`): the home time zone, the file's earlier imports, or Pavel; the file list's picker says the same. */
const ZONE_TITLES = ZONE_SOURCE_WORDS
const statements = computed<StatementWords[]>(() =>
  statementLines.value.flatMap((s) => {
    if (ml.value !== null) return []
    const l = s.line
    const file = store.files.find((f) => f.id === s.file_id)
    const zone = file?.zone ?? null
    const head = [l.type, `"${l.text}"`]
    const tail: string[] = []
    let zoneWords: StatementWords['zone'] = null
    if (l.started !== null) {
      head.push(`started ${wallWords(l.started)}`)
      if (zone) {
        // The zone is the app's reading, not the statement's own words: shown as derived.
        zoneWords = {
          words: `(${zoneCity(zone)} time)`,
          title: ZONE_TITLES[file?.zone_source ?? 'default'],
          // What Pavel picked is his own word; the other two are the app's reading.
          derived: file?.zone_source !== 'typed',
        }
      }
      if (l.completed !== null) tail.push(`completed ${wallWords(l.completed)}`)
    } else if (l.date !== null) {
      head.push(
        l.state === 'completed' ? `booked ${dayWords(l.date)}` : `started ${dayWords(l.date)}`,
      )
    }
    if (l.state !== 'completed') tail.push(l.state)
    const fee = l.source === 'revolut-csv' || l.pdf?.fee != null ? feeOf(l) : null
    return [
      {
        ref: s.ref,
        before: `From the statement: ${head.join(' · ')}${zoneWords ? ' ' : ' · '}`,
        zone: zoneWords,
        middle: `${zoneWords ? ' · ' : ''}${tail.map((t) => `${t} · `).join('')}`,
        amount: l.amount,
        fee,
      },
    ]
  }),
)
/** A MoneyLover line's rows in the file, each in one line under "MoneyLover's row". */
const mlRows = computed(() =>
  ml.value === null
    ? []
    : statementLines.value.map((s) => ({
        ref: s.ref,
        words: moneyLoverRowSummary(s.line.raw),
        amount: s.line.amount,
      })),
)

// ---------- how it stands ----------

const MARK_WORDS = {
  changed_since:
    'Changed since you looked: what it does now is not what the review showed when you chose Import.',
  refused: 'Not imported at the last Import: the row it writes to was deleted meanwhile.',
} as const
const mark = computed(() => {
  const m = store.lineMark(line.value.ref)
  return m === null ? null : MARK_WORDS[m]
})

/** Another staged line as a refusal names it: its bank's text and its day. */
const otherLineWords = (ref: string) =>
  lineWords([...store.staged, ...store.moneyloverStaged], ref, dayWords)
/** Two of Pavel's choices that give one row to two lines (`RowTakenTwiceError`), in words. */
function takenTwiceWords(refs: readonly string[]): string | null {
  const own = new Set([...line.value.refs, ...line.value.merged])
  if (!refs.some((r) => own.has(r))) return null
  const others = refs.filter((r) => !own.has(r)).map(otherLineWords)
  return `Your row is given to this line and to ${others.join(' and ')}: take one of these choices back.`
}
const shownRefusal = computed(
  () =>
    refusal.value ?? (store.takenTwice === null ? null : takenTwiceWords(store.takenTwice.refs)),
)

// ---------- the choices ----------

const preselected = computed(() => line.value.preselected)
const isPreselected = (d: Decision) => sameDecision(d, preselected.value)
const candidateIds = computed(() => new Set(line.value.candidates.map((c) => c.transaction.id)))

/** A choice that is about one of the candidate rows, drawn on that row. */
function rowOfChoice(d: Decision): UUID | null {
  const id =
    (d.kind === 'add' && !d.use_bank_amount) || d.kind === 'link_transfer'
      ? d.transaction_id
      : (d.kind === 'update_pending' || d.kind === 'delete_pending') && d.transaction_id
        ? d.transaction_id
        : null
  return id !== null && candidateIds.value.has(id) ? id : null
}

/** The candidates, the one whose choice is preselected first. */
const candidates = computed<Candidate[]>(() => {
  const list = [...line.value.candidates]
  const first = list.findIndex((c) =>
    line.value.choices.some((d) => rowOfChoice(d) === c.transaction.id && isPreselected(d)),
  )
  if (first > 0) list.unshift(...list.splice(first, 1))
  return list
})
const choicesOnRow = (id: UUID) => line.value.choices.filter((d) => rowOfChoice(d) === id)
const rowNoteOf = (c: Candidate) =>
  [sourceWords(c.transaction), candidateGap(c, ml.value !== null ? 'moneylover' : 'bank')]
    .filter((w) => w !== null)
    .join(' · ')

const keepsPending = computed(() => line.value.choices.some((d) => d.kind === 'delete_pending'))
const bankAmountChoices = computed(
  () => line.value.choices.filter((d) => d.kind === 'add' && d.use_bank_amount).length,
)
/** A candidate row's time, for a label that names the row; none for a row with a date only. */
function rowTime(id: UUID): string {
  const t = line.value.candidates.find((c) => c.transaction.id === id)?.transaction
  return t ? shownTime(t) : ''
}
/** " at 18:31" for a candidate row; nothing for a row the panel does not list. */
const atRow = (id: UUID) => (rowTime(id) ? ` at ${rowTime(id)}` : '')

/** What a choice's Button says. */
function labelOf(d: Decision): string {
  switch (d.kind) {
    case 'add':
      if (rowOfChoice(d) !== null) return 'Add to this row'
      if (!d.use_bank_amount) return `Add to your row${atRow(d.transaction_id)}`
      return bankAmountChoices.value > 1
        ? `Use the bank's amount on your row${atRow(d.transaction_id)}`
        : "Use the bank's amount"
    case 'separate':
      return ml.value !== null ? ML_CHOICE_WORDS.separate : 'Two separate transactions'
    case 'new_transfer':
      return ml.value !== null ? ML_CHOICE_WORDS.new_transfer : 'A new transfer, not my row'
    case 'pick':
      return 'Pick one of my rows…'
    case 'ignore':
      return keepsPending.value ? 'Keep it' : 'Ignore'
    case 'link_transfer':
      return 'Same money: make it one transfer'
    case 'update_pending':
      return d.overwrite ? 'Update it' : 'Keep mine'
    case 'delete_pending':
      return 'Delete it'
    case 'import_again':
      return 'Import again'
    case 'completed_by':
      return 'This is it'
    case 'pocket':
    case 'account':
      return accountName(d.account_id) ?? ''
  }
}
/** The Button's accessible name, naming the line or the row it is about. */
function ariaOf(d: Decision): string {
  const row = 'transaction_id' in d && d.transaction_id ? atRow(d.transaction_id) : ''
  switch (d.kind) {
    case 'add':
      return d.use_bank_amount
        ? `Use the bank's amount on your row${row}`
        : `Add ${name.value} to your row${row}`
    case 'link_transfer':
      return `Same money: make ${name.value} one transfer with your row${row}`
    case 'pocket':
    case 'account':
      return `Put ${head.value?.text ?? 'this line'} in ${accountName(d.account_id) ?? ''}`
    case 'pick':
      // It opens a picker of all the rows, so the name is the line's, not one row's.
      return `${labelOf(d)}: ${name.value}`
    default:
      return row ? `${labelOf(d)}: your row${row}` : `${labelOf(d)}: ${name.value}`
  }
}

/** The other choices, in the review's order, every `pick` as one "Pick one of my rows…", the preselected first. */
const others = computed<Decision[]>(() => {
  const out: Decision[] = []
  let picked = false
  for (const d of line.value.choices) {
    if (rowOfChoice(d) !== null) continue
    if (d.kind === 'completed_by' || d.kind === 'pocket' || d.kind === 'account') continue
    if (d.kind === 'pick') {
      if (picked) continue
      picked = true
    }
    out.push(d)
  }
  const first = out.findIndex(isPreselected)
  if (first > 0) out.unshift(...out.splice(first, 1))
  return out
})
const hasIgnore = computed(() => others.value.some((d) => d.kind === 'ignore'))
/** "Two separate transactions" on a pair Pavel kept an edit of would leave the edit unused (call 452). */
const splitWarning = computed(() =>
  splitLeavesEdit(stagedOf(line.value.ref)?.choice ?? null, line.value) === 'offered'
    ? SPLIT_LEAVES_EDIT.offered
    : null,
)

const pockets = computed(() => line.value.choices.filter((d) => d.kind === 'pocket'))
const otherAccounts = computed(() => line.value.choices.filter((d) => d.kind === 'account'))
/** The account Pavel gave the line himself, which he can take back. */
const accountGiven = computed(() =>
  accountName(stagedOf(line.value.ref)?.choice?.account_id ?? null),
)

/** A completed line as the panel words it, before its amount. */
function completedWords(c: CompletedByLine): string {
  const when = c.day === null ? null : `${dayWords(c.day)}${c.time ? ` ${c.time}` : ''}`
  const where = accountName(c.account_id)
  const from = c.ref !== null ? 'in this review' : 'from an earlier import'
  return [when, where, `"${c.text}"`, from].filter((w) => w !== null).join(' · ')
}
const completedBy = computed(() =>
  line.value.choices.flatMap((d) => {
    if (d.kind !== 'completed_by') return []
    const c = store.completedByLine(d)
    return c === null ? [] : [{ decision: d, line: c, key: c.ref ?? c.line_id ?? '' }]
  }),
)
const replacedBy = computed(() => {
  const p = line.value.proposal
  return p?.action === 'replace' ? store.completedByLine({ line_id: p.line_id }) : null
})

// ---------- choosing ----------

/**
 * A decide-time `RowTakenTwiceError` in words: the row is taken by another line, which Pavel must
 * decide otherwise first. The holders are the error's lines other than this one (the line, its
 * `refs` and the lines merged into it); a holder is named by `otherLineWords`. When the error names
 * no line outside those, the words say "another line" and name none.
 */
function rowTakenWords(e: RowTakenTwiceError): string {
  const own = new Set([line.value.ref, ...line.value.refs, ...line.value.merged])
  const holders = e.refs.filter((r) => !own.has(r)).map(otherLineWords)
  return holders.length > 0
    ? `Your row is taken by the line ${holders.join(' and ')}: decide that line otherwise first.`
    : 'Your row is taken by another line: decide that line otherwise first.'
}

async function choose(d: Decision): Promise<void> {
  if (busy.value) return
  busy.value = true
  refusal.value = null
  const before = line.value
  try {
    if (d.kind === 'pocket' || d.kind === 'account') {
      await store.setLineAccount(before.ref, d.account_id)
    } else {
      // A choice the review would not take is refused here and stores nothing (R3).
      await store.decide(before.ref, d, { later: true })
    }
    emit('close')
  } catch (e) {
    refusal.value =
      e instanceof RowTakenTwiceError
        ? rowTakenWords(e)
        : e instanceof Error
          ? e.message
          : String(e)
  } finally {
    busy.value = false
  }
}

/** "Choose another account": the line names no account again, and the panel asks again. */
async function takeAccountBack(): Promise<void> {
  if (busy.value) return
  busy.value = true
  refusal.value = null
  try {
    await store.setLineAccount(line.value.ref, null)
  } catch (e) {
    refusal.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}

/** One of a MoneyLover line's offers (MLOVER-06.1): the store writes it and builds the review again. */
async function takeOffer(offer: MoneyLoverOffer): Promise<void> {
  if (busy.value) return
  busy.value = true
  refusal.value = null
  try {
    await store.decideMoneyLover(offer)
    emit('close')
  } catch (e) {
    refusal.value = e instanceof Error ? e.message : String(e)
  } finally {
    busy.value = false
  }
}
/** The row an offer is for, named by its note. */
const offerTarget = computed(() => {
  const note = ml.value?.compare[0]?.moneylover[0]?.note.trim()
  return note ? note : name.value
})
/** "Go to the question" for a category MoneyLover's row waits on: its picker comes into view and takes the focus. */
function goToQuestion(q: PromptKey): void {
  const field = document.getElementById(promptId(q))
  if (field === null) return
  field.scrollIntoView?.({ block: 'center' })
  field.focus()
}

function press(d: Decision): void {
  if (d.kind === 'pick') picking.value = true
  else void choose(d)
}
function picked(id: UUID): void {
  picking.value = false
  void choose({ kind: 'pick', transaction_id: id })
}

onMounted(() => root.value?.focus())
/** The picker gone (picked, cancelled or Escape), the focus comes back into the panel, so Escape reaches it. */
watch(picking, async (open) => {
  if (open) return
  await nextTick()
  if (!root.value?.contains(document.activeElement)) root.value?.focus()
})
/** Escape closes the panel; while the picker is open, it closes only the picker (its Dialog's own). */
function onEscape(): void {
  if (!picking.value) emit('close')
}

const PRIMARY = { severity: undefined, outlined: false } as const
const SECONDARY = { severity: 'secondary', outlined: true } as const
const look = (d: Decision) => (isPreselected(d) ? PRIMARY : SECONDARY)
</script>

<template>
  <div
    ref="root"
    role="region"
    :aria-label="`Decide: ${name}`"
    tabindex="-1"
    class="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 outline-none focus-visible:ring-2 focus-visible:ring-amber-500 md:ml-9 md:p-4 dark:border-amber-700 dark:bg-amber-950/40"
    @keydown.escape.stop="onEscape"
  >
    <div class="flex items-start gap-2">
      <p class="min-w-0 flex-1 text-sm font-medium text-amber-800 dark:text-amber-300" data-why>
        <template v-if="line.group === 'waits'">Why it waits: </template
        ><TextWithAmounts :text="line.why" :currency="currency" />
      </p>
      <Button
        icon="pi pi-times"
        label="Close"
        text
        severity="secondary"
        size="small"
        :aria-label="`Close the choices for ${name}`"
        :pt="{ label: { class: 'hidden md:inline' } }"
        @click="emit('close')"
      />
    </div>
    <p v-if="mark" class="text-sm text-amber-800 dark:text-amber-300" data-mark>{{ mark }}</p>

    <p
      v-for="s in statements"
      :key="s.ref"
      class="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-2 font-mono text-xs break-words text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
      data-statement
    >
      {{ s.before
      }}<span
        v-if="s.zone"
        :class="s.zone.derived ? DERIVED_CLASS : undefined"
        :title="s.zone.title"
        >{{ s.zone.words }}</span
      >{{ s.middle }}<MoneyText :amount="s.amount" class="whitespace-nowrap" /><template
        v-if="s.fee"
      >
        · fee <MoneyText :amount="s.fee" class="whitespace-nowrap"
      /></template>
    </p>

    <p
      v-for="r in mlRows"
      :key="r.ref"
      class="rounded-md border border-gray-200 bg-gray-50 px-2.5 py-2 font-mono text-xs break-words text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300"
      data-ml-row
    >
      {{ MONEYLOVER_ROW }}: {{ r.words }} ·
      <MoneyText :amount="r.amount" class="whitespace-nowrap" />
    </p>

    <p v-if="line.default_text" class="text-sm" data-default>
      <TextWithAmounts :text="line.default_text" :currency="currency" />
    </p>
    <p v-else-if="line.locked" class="text-sm" data-default>
      No default: it stays here until you choose.
    </p>

    <div
      v-for="c in candidates"
      :key="c.transaction.id"
      :data-candidate="c.transaction.id"
      class="flex flex-col rounded-md border border-gray-200 bg-white md:flex-row md:items-center dark:border-gray-700 dark:bg-gray-900"
    >
      <ul class="min-w-0 flex-1 px-2">
        <TransactionItem
          :transaction="c.transaction"
          :interactive="false"
          :today="today"
          :now="now"
          :device-zone="deviceZone"
          :table-for="tableFor"
        >
          <template #note
            ><span data-gap>{{ rowNoteOf(c) }}</span></template
          >
        </TransactionItem>
      </ul>
      <div
        v-if="choicesOnRow(c.transaction.id).length > 0"
        class="flex flex-wrap justify-end gap-2 px-3 pb-2 md:py-2"
      >
        <Button
          v-for="d in choicesOnRow(c.transaction.id)"
          :key="JSON.stringify(d)"
          :label="labelOf(d)"
          :aria-label="ariaOf(d)"
          size="small"
          v-bind="look(d)"
          :disabled="busy"
          @click="choose(d)"
        />
      </div>
    </div>

    <div v-if="replacedBy" class="text-sm" data-replaced-by>
      Its completed line: {{ completedWords(replacedBy) }}
      <MoneyText v-if="replacedBy.amount" :amount="replacedBy.amount" class="whitespace-nowrap" />
    </div>

    <div v-if="completedBy.length > 0" class="flex flex-col gap-2">
      <p class="text-sm">Completed lines that may be it:</p>
      <div
        v-for="c in completedBy"
        :key="c.key"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-gray-200 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900"
        data-completed-by
      >
        <span class="min-w-0 flex-1" data-words>{{ completedWords(c.line) }}</span>
        <MoneyText
          v-if="c.line.amount"
          :amount="c.line.amount"
          class="whitespace-nowrap"
          data-amount
        />
        <Button
          label="This is it"
          :aria-label="`This is it: ${c.line.text}${c.line.day ? `, ${dayWords(c.line.day)}` : ''}`"
          size="small"
          severity="secondary"
          outlined
          :disabled="busy"
          @click="choose(c.decision)"
        />
      </div>
    </div>

    <div v-if="pockets.length > 0" class="flex flex-wrap items-center gap-2" data-pockets>
      <span class="text-sm" data-ask>Which pocket?</span>
      <Button
        v-for="d in pockets"
        :key="JSON.stringify(d)"
        :label="labelOf(d)"
        :aria-label="ariaOf(d)"
        size="small"
        v-bind="look(d)"
        :disabled="busy"
        @click="choose(d)"
      />
    </div>
    <div v-if="otherAccounts.length > 0" class="flex flex-wrap items-center gap-2" data-accounts>
      <span class="text-sm" data-ask>{{
        pockets.length > 0 ? 'Or another account:' : 'Which account?'
      }}</span>
      <Button
        v-for="d in otherAccounts"
        :key="JSON.stringify(d)"
        :label="labelOf(d)"
        :aria-label="ariaOf(d)"
        size="small"
        v-bind="look(d)"
        :disabled="busy"
        @click="choose(d)"
      />
    </div>
    <div v-if="accountGiven" class="flex flex-wrap items-center gap-2 text-sm" data-account-given>
      <span data-ask>In {{ accountGiven }}, as you chose.</span>
      <Button
        label="Choose another account"
        size="small"
        severity="secondary"
        outlined
        :disabled="busy"
        @click="takeAccountBack"
      />
    </div>

    <div
      v-for="q in ml?.waits_on ?? []"
      :key="JSON.stringify(q)"
      class="flex flex-wrap items-center gap-2 text-sm"
      data-ml-question
    >
      <span class="min-w-0 flex-1">{{ promptQuestion(q) }}</span>
      <Button
        label="Go to the question"
        size="small"
        outlined
        severity="secondary"
        :aria-label="`Go to the question: ${promptQuestion(q)}`"
        @click="goToQuestion(q)"
      />
    </div>

    <div v-if="ml && ml.offers.length > 0" class="flex flex-wrap items-center gap-2" data-ml-offers>
      <Button
        v-for="o in ml.offers"
        :key="o.label"
        :label="offerText(o.label)"
        size="small"
        :outlined="!o.chosen"
        :severity="o.chosen ? undefined : 'secondary'"
        :aria-label="`${offerText(o.label)} for ${offerTarget}`"
        :aria-pressed="o.chosen"
        :disabled="busy"
        @click="takeOffer(o)"
      />
    </div>

    <div v-if="others.length > 0" class="flex flex-wrap items-center gap-2" data-choices>
      <Button
        v-for="d in others"
        :key="JSON.stringify(d)"
        :label="labelOf(d)"
        :aria-label="ariaOf(d)"
        size="small"
        v-bind="look(d)"
        :disabled="busy"
        @click="press(d)"
      />
    </div>
    <p v-if="splitWarning" class="text-sm text-amber-800 dark:text-amber-300" data-split-warning>
      <span class="pi pi-exclamation-triangle mr-1 text-xs" aria-hidden="true" />{{ splitWarning }}
    </p>
    <p v-if="hasIgnore" class="text-xs" :class="MUTED">
      <template v-if="keepsPending">
        Keep it is remembered: your pending row stays, and a later statement with this line will not
        offer it again.
      </template>
      <template v-else-if="ml">
        Ignore is remembered: a later export with this row will not offer it again.
      </template>
      <template v-else>
        Ignore is remembered: a later statement with this line will not offer it again.
      </template>
    </p>

    <div class="flex">
      <FormRefusal :text="shownRefusal" own-row />
    </div>

    <RowPicker v-if="picking" :refs="line.refs" @picked="picked" @close="picking = false" />
  </div>
</template>
