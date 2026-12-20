<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import Button from 'primevue/button'
import Checkbox from 'primevue/checkbox'
import MoneyText from '@/components/MoneyText.vue'
import TransactionItem from '@/components/transactions/TransactionItem.vue'
import { rowTitle, useRowContext } from '@/components/transactions/rowShared'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { formatShortDate } from '@/format/date'
import { shownTime } from '@/transactions/dateOnly'
import type { RateTable } from '@/money/rates'
import { feeSlotOf, keptEditFor } from '@/import/keptEdit'
import { created } from '@/import/reviewPatch'
import { accountSide } from '@/import/revolutPlan'
import type { ReviewLine, StagedLine } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { useTransactionsStore } from '@/stores/transactions'
import { rowText, transactionKind } from '@/transactions/rowModel'
import { promptQuestion } from '@/import/review'
import { namingFrom, ruleWords } from './ruleWords'
import {
  blockingPrompt,
  cashCurrency,
  guessWords,
  offered,
  promptId,
  rowGuesses,
} from './selection'
import TextWithAmounts from './TextWithAmounts.vue'
import MoneyLoverCompare from './MoneyLoverCompare.vue'
import WaitPanel from './WaitPanel.vue'
import { SPLIT_LEAVES_EDIT, splitLeavesEdit } from './waitWords'

/**
 * One line of the review (boards 3, 6, import design §9, §12): its box, then the Transactions
 * page's own row (`TransactionItem`) of the transaction it would write (its `preview`; with none,
 * the line on its own, `draftInputOf`), its guesses faint with their source (`guessed`), and in
 * the row's note: the bank's text (and account, where the row does not name it), why it is in its
 * group, a waiting line's "Default: …" with an outlined "Decide" (the `WaitPanel` under the row;
 * its `close` gives the focus back to Decide; also on a line adding to a transfer of Pavel's by
 * default, `decides`), a combined row's lines with "Split up", the two amounts of a highlighted
 * row, and its marks: those an Import left (changed since you looked, refused, given one row
 * twice) and a kept edit "Two separate transactions" left unused (`splitLeavesEdit`). Nothing in
 * the row but its box and Decide (or Split up) is a Button of its own: the row opens the
 * transaction dialog (`open`), a Seen or Dropped row nothing.
 */
const props = defineProps<{
  line: ReviewLine
  /** Every staged line by ref: the bank's text, the line's choice. */
  staged: ReadonlyMap<string, StagedLine>
  /** What every row needs, worked out once for the list. */
  support: {
    today: string
    now: Date
    deviceZone: string
    tableFor: (day: string) => RateTable
  }
  /** One of the lines a refused Import gave the same row to. */
  takenTwice: boolean
  /** The row a long-press started a range on. */
  anchor?: boolean
}>()
const emit = defineEmits<{
  tick: [ref: string, ticked: boolean, shift: boolean]
  open: [ref: string]
  /** The row left the page with the focus inside it (a decision moved its line): the list finds the focus a home. */
  focusLost: [ref: string]
}>()

const store = useImportStore()
const accounts = useAccountsStore()
const transactions = useTransactionsStore()
const ctx = useRowContext(() => null)

const own = computed(() => props.staged.get(props.line.ref) ?? null)
/** The line's own currency: what a bare number in its sentences is in (a fee). */
const lineCurrency = computed(() => own.value?.line.currency ?? null)
/** The bank's text of the line, as the statement gives it. */
const bankText = computed(() => own.value?.line.text ?? '')
/**
 * Pavel kept an edit the review uses for this line: made for exactly its lines (`keptEditFor`),
 * and not one that keeps following another line's choice (`KeptEdit.follows`, MATCH-14.17),
 * whose followed fields are still guesses.
 */
const edited = computed(() => {
  const edit = keptEditFor(own.value?.choice ?? null, props.line.ref, props.line.refs)
  return edit !== undefined && edit.follows === undefined
})
// A MoneyLover line is split and covered by the review itself: no Split up, no Combine, no bulk edit.
const combined = computed(
  () =>
    props.line.ml === undefined &&
    own.value?.choice?.combine !== undefined &&
    props.line.refs.length > 1,
)
/** A MoneyLover line is edited only where Import would create its row (MLOVER-07.3). */
const editable = computed(
  () => props.line.ml === undefined || props.line.ml.outcome?.kind === 'create',
)
const openable = computed(
  () => editable.value && props.line.group !== 'seen' && props.line.group !== 'dropped',
)

/**
 * The transaction the row shows: the preview, or the line on its own. An incomplete line shows no
 * category (its part with none, MTKR-291), and a row nothing else names (no merchant, place, note
 * or category) is called by the bank's text.
 */
const drawn = computed<Transaction | null>(() => {
  const l = props.line
  let t = l.preview
  if (t === null) {
    const input = store.draftInputOf(l.ref)
    if (input === null) return null
    // A fee part waiting on its question has no category to show (MTKR-312).
    const categories = input.categories.filter(
      (c) => c.category_id === null || feeSlotOf(c.category_id) === null,
    )
    t = created((l.key?.id ?? l.ref) as UUID, { ...input, categories })
  }
  if (l.missing.includes('category')) t = { ...t, categories: [] }
  const untitled =
    transactionKind(t) !== 'transfer' && rowText(t, ctx.value).title === '' && bankText.value !== ''
  return untitled ? { ...t, description__user: bankText.value } : t
})

const ruleNames = computed(() => namingFrom(accounts.byId, ctx.value.tagsById))
const guessed = computed(() => {
  const d = drawn.value
  if (d === null) return null
  const tagsById = ctx.value.tagsById
  const rule = (id: UUID) => {
    const r = store.rules.find((x) => x.id === id)
    return r === undefined ? null : ruleWords(r, ruleNames.value)
  }
  return rowGuesses(props.line, d, {
    edited: edited.value,
    tagsById,
    words: (s) =>
      guessWords(s, tagsById, {
        text: bankText.value,
        rule,
        day: (day) => formatShortDate(day, props.support.today),
      }),
  })
})

const accountName = computed(() =>
  props.line.account_id === null ? null : (accounts.byId.get(props.line.account_id)?.name ?? null),
)
/**
 * The line's day (the review has no day headers), then the bank's text and the line's account, as
 * far as the row does not show them already.
 */
const bankLine = computed(() => {
  const d = drawn.value
  if (d === null) return ''
  const text = rowText(d, ctx.value)
  const parts = [formatShortDate(d.transaction_at.local.slice(0, 10), props.support.today)]
  const bank = bankText.value
  if (!combined.value && bank !== '' && bank.toLowerCase() !== text.title.toLowerCase())
    parts.push(bank)
  const name = accountName.value
  if (name !== null) {
    const named =
      text.account === name || (transactionKind(d) === 'transfer' && text.title.includes(name))
    if (!named) parts.push(name)
  }
  return parts.join(' · ')
})

/** Why it is in its group; a combined row's "<n> lines combined into one." is said by its list of lines. */
const why = computed(() => {
  const l = props.line
  let text = l.why
  if (combined.value && text === `${l.refs.length} lines combined into one.`) text = ''
  if (l.missing.includes('category') && !text.includes('No category yet'))
    text = `${text}${text === '' ? '' : ' '}No category yet.`
  return text
})
/**
 * The first-time question above the review this line waits for, while it is asked (STAGE-07.8):
 * "Go to the question" brings its picker into view and focuses it. Null when it waits for none.
 */
const question = computed(() => {
  // A MoneyLover line names its own category question (`waits_on`), not the first one asked.
  if (props.line.ml !== undefined) {
    const asked = new Set(store.prompts.map((p) => JSON.stringify(p)))
    return props.line.ml.waits_on.find((p) => asked.has(JSON.stringify(p))) ?? null
  }
  return blockingPrompt([props.line], store.prompts, () => cashCurrency(props.line, props.staged))
})
function goToQuestion(): void {
  const q = question.value
  const field = q === null ? null : document.getElementById(promptId(q))
  if (field === null) return
  field.scrollIntoView?.({ block: 'center' })
  field.focus()
}
const WHY_COLOUR: Partial<Record<ReviewLine['group'], string>> = {
  waits: 'text-amber-700 dark:text-amber-400',
  adds: 'text-blue-700 dark:text-blue-400',
  completes: 'text-violet-700 dark:text-violet-400',
}

/** A combined row's lines, by their bank texts. */
const combinedTexts = computed(() =>
  props.line.refs.map((r) => props.staged.get(r)?.line.text ?? '').filter((t) => t !== ''),
)
/**
 * Decide: a waiting line; a pending line recorded with a completed one, which Pavel may stop; and
 * a line that adds to a transfer of his by default (a pair, or a line naming the other account),
 * which offers "A new transfer, not my row" and "Two separate transactions" (the review offers the
 * first only where a transfer of his fits; Pavel, 2026-12-09: "Fine, let's have both choices by
 * default there.").
 */
const decides = computed(() => {
  const l = props.line
  // A MoneyLover line that waits is decided in the panel even where only its offers are open
  // (a row no longer in MoneyLover: delete it or keep it).
  if (combined.value || (l.choices.length === 0 && (l.ml?.offers.length ?? 0) === 0)) return false
  if (l.group === 'waits' || l.proposal?.action === 'replace') return true
  return l.proposal?.action === 'add' && l.choices.some((d) => d.kind === 'new_transfer')
})

// --- a highlighted row: Pavel's amount and the bank's -------------------------------------------

const yours = ref<MoneyAmount | null>(null)
const magnitude = (m: MoneyAmount) => moneyAmount(Math.abs(m.value), m.scale, m.currency)
watch(
  // Read again after any write the transactions store hears of: Pavel may change his row meanwhile.
  () => {
    const p = props.line.proposal
    const id = props.line.highlight && p !== null && 'transaction_id' in p ? p.transaction_id : null
    return [id, transactions.revision] as const
  },
  async ([id], _, onCleanup) => {
    let stale = false
    onCleanup(() => (stale = true))
    yours.value = null
    if (id === null) return
    const row = await transactions.find(id)
    if (stale || row === null) return
    const account = props.line.account_id
    const leg =
      row.account_id__to === account && row.account_id__from !== account
        ? row.amount__to
        : row.amount__from
    yours.value = magnitude(leg)
  },
  { immediate: true },
)
const bankAmount = computed(() =>
  own.value === null ? null : magnitude(accountSide(own.value.line)),
)

// --- marks an Import left ---------------------------------------------------------------------------

const marks = computed(() => {
  const out: string[] = []
  const mark = store.lineMark(props.line.ref)
  // Once Pavel ticked the line again, "tick it again" is done: the mark says only what happened.
  const again = props.line.ticked ? '' : ' Tick it again to import it as it is now.'
  if (mark === 'changed_since') out.push(`Changed since you looked: it was not imported.${again}`)
  if (mark === 'refused')
    out.push(`Not imported: your row was deleted while it was imported.${again}`)
  if (props.takenTwice)
    out.push('Given the same row of yours as another line: take one of the two choices back.')
  // "Two separate transactions" split the pair Pavel kept an edit of: neither leg takes it.
  if (splitLeavesEdit(own.value?.choice ?? null, props.line) === 'taken')
    out.push(SPLIT_LEAVES_EDIT.taken)
  return out
})

// --- the box ----------------------------------------------------------------------------------------

const time = computed(() => (drawn.value === null ? '' : shownTime(drawn.value)))
const boxLabel = computed(() => {
  const name = bankText.value || (drawn.value === null ? '' : rowTitle(drawn.value, ctx.value))
  return `Select ${name}${time.value === '' ? '' : `, ${time.value}`}`
})
/** Whether Shift was held on the click that ticks the box: the change event does not say. */
let shift = false
function rememberShift(event: MouseEvent): void {
  shift = event.shiftKey
}
function tick(value: boolean): void {
  emit('tick', props.line.ref, value, shift)
  shift = false
}

// --- Decide, and the panel under the row ----------------------------------------------------------

const rowEl = useTemplateRef<HTMLElement>('rowEl')
// A decision may move the line to another group: this row unmounts, with Decide and the panel.
onBeforeUnmount(() => {
  if (rowEl.value?.contains(document.activeElement)) emit('focusLost', props.line.ref)
})

const deciding = ref(false)
const decideButton = useTemplateRef<{ $el: HTMLElement }>('decide')
async function closePanel(): Promise<void> {
  deciding.value = false
  await nextTick()
  decideButton.value?.$el.focus()
}

const splitError = ref<string | null>(null)
async function splitUp(): Promise<void> {
  splitError.value = null
  try {
    await store.uncombine(props.line.ref)
  } catch (e) {
    splitError.value = `Could not split the lines up (${e instanceof Error ? e.message : String(e)}).`
  }
}
</script>

<template>
  <li
    ref="rowEl"
    class="flex flex-col"
    :class="[
      // The bar sits in the margin (-ml-3 = border 4 + padding 8), so a highlighted row's box,
      // time and icon line up with the rows around it.
      line.highlight ? '-ml-3 border-l-4 border-amber-400 pl-2 dark:border-amber-500' : undefined,
      anchor ? 'rounded-md ring-2 ring-(--p-primary-color)' : undefined,
    ]"
    :data-ref="line.ref"
    :data-highlighted="line.highlight ? '' : undefined"
    data-review-line
  >
    <div class="flex items-start gap-2">
      <span
        v-if="line.ml?.fold == null && (line.locked || offered(line))"
        class="flex shrink-0 pt-2.5"
        :title="line.locked ? 'Pick one of the choices first' : undefined"
        data-line-box
        @click.capture="rememberShift"
      >
        <Checkbox
          :model-value="line.ticked"
          binary
          :disabled="line.locked"
          :aria-label="boxLabel"
          @update:model-value="tick($event === true)"
        />
      </span>
      <span v-else class="w-5 shrink-0" aria-hidden="true" />
      <div class="min-w-0 flex-1">
        <ul role="presentation">
          <TransactionItem
            v-if="drawn"
            :transaction="drawn"
            :today="support.today"
            :now="support.now"
            :device-zone="support.deviceZone"
            :table-for="support.tableFor"
            :guessed="guessed"
            :interactive="openable"
            @open="emit('open', line.ref)"
          >
            <template #note>
              <span v-if="bankLine" class="block" data-bank>{{ bankLine }}</span>
              <span v-if="why" class="block" :class="WHY_COLOUR[line.group]" data-why
                ><TextWithAmounts :text="why" :currency="lineCurrency"
              /></span>
              <span
                v-if="question && !(deciding && line.ml)"
                class="flex flex-wrap items-center gap-2 py-1"
              >
                <Button
                  label="Go to the question"
                  size="small"
                  outlined
                  severity="secondary"
                  :aria-label="`Go to the question: ${promptQuestion(question)}`"
                  data-go-to-question
                  @click="goToQuestion"
                />
              </span>
              <span v-if="combined" class="flex flex-wrap items-center gap-2 py-1" data-combined>
                <span>{{ line.refs.length }} lines combined: {{ combinedTexts.join(', ') }}</span>
                <Button
                  label="Split up"
                  size="small"
                  outlined
                  severity="secondary"
                  :aria-label="`Split up the ${line.refs.length} lines combined`"
                  @click="splitUp"
                />
              </span>
              <span v-else-if="decides" class="flex flex-wrap items-center gap-2 py-1">
                <span v-if="line.default_text" data-default
                  ><TextWithAmounts :text="line.default_text" :currency="lineCurrency"
                /></span>
                <Button
                  v-if="decides"
                  ref="decide"
                  label="Decide"
                  size="small"
                  :outlined="!line.locked"
                  :severity="line.locked ? undefined : 'secondary'"
                  :aria-expanded="deciding"
                  @click="deciding = !deciding"
                />
              </span>
              <span v-if="line.ml !== undefined && editable && openable" class="flex py-1">
                <Button
                  label="Edit"
                  icon="pi pi-pencil"
                  size="small"
                  outlined
                  severity="secondary"
                  :aria-label="`Edit ${boxLabel.replace(/^Select /, '')}`"
                  data-ml-edit
                  @click="emit('open', line.ref)"
                />
              </span>
              <span v-if="line.highlight && yours && bankAmount" class="block" data-highlight
                >yours <MoneyText :amount="yours" /> · the bank's <MoneyText :amount="bankAmount"
              /></span>
              <span
                v-for="mark in marks"
                :key="mark"
                class="block text-amber-700 dark:text-amber-400"
                data-mark
                ><span class="pi pi-exclamation-triangle mr-1 text-xs" aria-hidden="true" />{{
                  mark
                }}</span
              >
              <span v-if="splitError" class="block text-red-600 dark:text-red-400" role="alert">{{
                splitError
              }}</span>
            </template>
          </TransactionItem>
          <li v-else class="py-2 text-sm" data-bank>
            {{ bankText }} ·
            <TextWithAmounts :text="why" :currency="lineCurrency" />
            <!-- A MoneyLover line with no row to draw (a proposal, a row no longer in MoneyLover) is still decided here. -->
            <span v-if="decides" class="flex flex-wrap items-center gap-2 py-1">
              <Button
                ref="decide"
                label="Decide"
                size="small"
                :outlined="!line.locked"
                :severity="line.locked ? undefined : 'secondary'"
                :aria-expanded="deciding"
                :aria-label="`Decide: ${bankText}`"
                @click="deciding = !deciding"
              />
            </span>
          </li>
        </ul>
        <MoneyLoverCompare
          v-if="line.ml !== undefined && line.ml.compare.length > 0"
          :entries="line.ml.compare"
          :offers="deciding ? [] : line.ml.offers"
        />
      </div>
    </div>
    <WaitPanel v-if="deciding" :line="line" @close="closePanel" />
  </li>
</template>
