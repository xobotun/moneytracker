<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'
import Button from 'primevue/button'
import Menu from 'primevue/menu'
import FormRefusal from '@/components/FormRefusal.vue'
import { MUTED } from '@/components/transactions/rowShared'
import { useIsPhone } from '@/composables/useIsPhone'
import { useToday } from '@/composables/useToday'
import { formatShortDate } from '@/format/date'
import type { UUID } from '@/db/uuid'
import { bulkWords } from '@/import/bulkEdit'
import { RowTakenTwiceError } from '@/import/commitPlan'
import { allAsIsRefs, tickedRefs } from '@/import/review'
import type { Review, ReviewGroup, ReviewLine } from '@/import/types'
import { DecisionRefusedError, useImportStore, type BulkEditResult } from '@/stores/importReview'
import ImportAllConfirm from './ImportAllConfirm.vue'
import BulkEditDialog from './BulkEditDialog.vue'
import ReviewDiscard from './ReviewDiscard.vue'
import RowPicker from './RowPicker.vue'
import { blockingPrompt, cashCurrency, promptWords, tickedLackWords } from './selection'
import { lineWords } from './waitWords'

/**
 * The action bar (boards 3, 6), sticky at the foot of the review: the selection ("<n> selected"
 * and what it is), what "Import all as is" takes, Ignore selected and Import all as is (outlined;
 * the latter asks `ImportAllConfirm` first), Import selected; with lines of one account selected,
 * "Pick one of my rows…" (`RowPicker` for the selection: the lines are combined, then the pick is
 * decided on the first, design §9.8) and, with two or more, "Combine into one" (both disabled for
 * lines of several accounts). The phone's bar: the count, a ⋯ Menu (Import all as is, Ignore
 * selected, Discard and the two above) and "Import <n>".
 *
 * Both Imports wait while a first-time question the lines they take need is unanswered (`prompts`,
 * the lines' `missing`), naming it. A refused or failed action says why in the bar: a refused
 * Import's lines given one row twice by their texts (`takenTwice`), else the store's `error`.
 * "Edit selected…" (one or more lines ticked) opens `BulkEditDialog`; the bar says what its Apply did (`bulkNote`, STAGE-02.10).
 * Ignore selected tells the page (`ignored`: the Import's stamp and how many lines), which offers
 * its Undo in its one corner above the bar; the bar reports its height (`height`) for that corner.
 */
const props = defineProps<{
  review: Review
  /**
   * Ignore selected made its Import: its stamp and how many lines. A function prop rather than an
   * event: an Ignore that takes the last lines empties the review and unmounts this bar before the
   * store answers, and an unmounted component's events are dropped.
   */
  ignored?: (stamp: string, lines: number) => void
}>()
const emit = defineEmits<{ height: [px: number] }>()

const root = useTemplateRef<HTMLElement>('root')
let observer: ResizeObserver | null = null
onMounted(() => {
  if (root.value === null || typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(() => emit('height', root.value?.offsetHeight ?? 0))
  observer.observe(root.value)
})
onBeforeUnmount(() => {
  observer?.disconnect()
  emit('height', 0)
})

const store = useImportStore()
const phone = useIsPhone()

const busy = ref(false)
const failure = ref<string | null>(null)
/** What the last bulk Apply did, said under the bar until the next action. */
const bulkNote = ref<string | null>(null)

// --- the selection ------------------------------------------------------------------------------

const ticked = computed(() => props.review.lines.filter((l) => l.ticked))
const count = computed(() => ticked.value.length)
/** A MoneyLover line is split and covered by the review itself: Combine and bulk edit are not offered for it. */
const hasMoneyLover = computed(() => ticked.value.some((l) => l.ml !== undefined))

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const KINDS: Record<ReviewGroup, (n: number) => string> = {
  waits: (n) => plural(n, 'that waits', 'that wait'),
  new: (n) => `${n} new`,
  pair: (n) => plural(n, 'transfer pair', 'transfer pairs'),
  completes: (n) => plural(n, 'pending completion', 'pending completions'),
  adds: (n) => plural(n, 'adding to your row', 'adding to your rows'),
  seen: (n) => `${n} seen before`,
  dropped: (n) => `${n} dropped`,
}
/** MoneyLover's own skips (balance adjustments, ignored rows) sit under New but write nothing. */
const isSkip = (l: ReviewLine) => l.ml?.outcome?.kind === 'skip'
/** "3 new, 1 pending completion, 88 adding to your rows". */
const breakdown = computed(() => {
  const by = new Map<ReviewGroup, number>()
  let skips = 0
  for (const l of ticked.value) {
    if (isSkip(l)) skips++
    else by.set(l.group, (by.get(l.group) ?? 0) + 1)
  }
  const order: ReviewGroup[] = ['new', 'pair', 'completes', 'adds', 'waits', 'seen', 'dropped']
  const parts = order.filter((g) => by.has(g)).map((g) => KINDS[g](by.get(g)!))
  if (skips > 0) parts.push(`${skips} MoneyLover ${skips === 1 ? 'line' : 'lines'} ignored`)
  return parts.join(', ')
})

/** What "Import all as is" takes, and what it leaves. */
const asIs = computed(() => store.allAsIsCounts)
const asIsNote = computed(() => {
  const { total, waitingTicked, waitingLeft } = asIs.value
  const complete = total - waitingTicked
  const takes = `“Import all as is” takes the ${complete} ${complete === 1 ? 'line that is complete and doesn’t wait' : 'lines that are complete and don’t wait'}`
  if (waitingLeft === 0) return takes
  return `${takes}; the ${waitingLeft} that ${waitingLeft === 1 ? 'waits stays' : 'wait stay'} here unless ticked`
})
const taken = computed(() => new Set(allAsIsRefs(props.review)))
const takenByAll = computed(() =>
  props.review.lines.filter((l) => l.refs.some((r) => taken.value.has(r))),
)
/** The waiting lines "Import all as is" leaves: the question says what they lack. */
const leftByAll = computed(() =>
  props.review.lines.filter((l) => l.group === 'waits' && !l.refs.some((r) => taken.value.has(r))),
)

// --- first-time questions ---------------------------------------------------------------------------

const currencyOf = computed(() => {
  const byRef = new Map(store.staged.map((s) => [s.ref, s]))
  const reviewLines = new Map(props.review.lines.map((l) => [l.ref, l]))
  return (ref: string) => {
    const line = reviewLines.get(ref)
    return line === undefined ? null : cashCurrency(line, byRef)
  }
})
const goingIn = (lines: readonly ReviewLine[]) =>
  blockingPrompt(lines, store.prompts, currencyOf.value)
const blockedSelected = computed(() =>
  goingIn(props.review.lines.filter((l) => l.ticked || (l.bridged && l.proposal !== null))),
)
const blockedAll = computed(() => goingIn(takenByAll.value))
/**
 * Import selected waits while it would write nothing because each ticked line lacks something, a
 * category above all (STAGE-08.19): its words say what. Null otherwise.
 */
const lackingSelected = computed(() =>
  blockedSelected.value !== null || tickedRefs(props.review).length > 0
    ? null
    : tickedLackWords(ticked.value),
)
/** Why Import selected waits, for its title. */
const selectedWords = computed(() =>
  blockedSelected.value !== null ? promptWords(blockedSelected.value) : lackingSelected.value,
)
const blockedWords = computed(() => {
  const p = blockedSelected.value ?? blockedAll.value
  return p === null ? lackingSelected.value : promptWords(p)
})

// --- one account ----------------------------------------------------------------------------------

const oneAccount = computed(() => {
  const accounts = new Set(ticked.value.map((l) => l.account_id))
  return accounts.size === 1 && !accounts.has(null)
})
const ONE_ACCOUNT = 'Select lines of one account'

// --- refused and failed actions ---------------------------------------------------------------------

function refusal(e: unknown): string {
  const twice = store.takenTwice
  if (e instanceof RowTakenTwiceError && twice !== null) {
    const byRef = new Map(store.staged.map((s) => [s.ref, s.line.text]))
    const texts = twice.refs.map((r) => byRef.get(r) ?? 'a line')
    const lead = texts.length === 2 ? 'Two lines' : `${texts.length} lines`
    const named =
      texts.length <= 1
        ? texts.join('')
        : `${texts.slice(0, -1).join(', ')} and ${texts[texts.length - 1]}`
    return `${lead} are given the same row of yours: ${named}. Take one of the choices back, then import.`
  }
  // The failed Import's counts are the page's section's ("Imported N of M lines", STAGE-16.10), so
  // the bar says only why and what stays, never the counts again. An error that also tells of
  // lines stuck in the review keeps all its words.
  const said = store.failureReason
  const failed = store.lastFailure
  if (
    said !== null &&
    !said.stuck &&
    said.written > 0 &&
    failed !== null &&
    failed.stamp === store.undoStamp
  )
    return `The other lines stay in the review: ${said.reason}`
  return store.error ?? (e instanceof Error ? e.message : String(e))
}

async function act(run: () => Promise<unknown>): Promise<boolean> {
  busy.value = true
  failure.value = null
  bulkNote.value = null
  try {
    await run()
    return true
  } catch (e) {
    failure.value = refusal(e)
    return false
  } finally {
    busy.value = false
  }
}

// --- the actions --------------------------------------------------------------------------------------

function importSelected(): void {
  void act(() => store.importSelected())
}

const confirming = ref(false)
async function importAll(): Promise<void> {
  await act(() => store.importAllAsIs())
  // Done or failed, the question goes: a failure says why in the bar, not behind the mask.
  confirming.value = false
}

async function ignoreSelected(): Promise<void> {
  const lines = count.value
  let stamp: string | null = null
  const done = await act(async () => {
    stamp = await store.ignoreSelected()
  })
  // No stamp: nothing new was ignored (the lines were ignored already), so there is nothing to undo.
  if (done && stamp !== null) props.ignored?.(stamp, lines)
}

function combine(): void {
  void act(() => store.combine(ticked.value.map((l) => l.ref)))
}

const picking = ref(false)
const pickRefs = ref<string[]>([])
function openPicker(): void {
  pickRefs.value = ticked.value.map((l) => l.ref)
  picking.value = true
}
const { today } = useToday()
const dayWords = (day: string) => formatShortDate(day, today.value)
/**
 * A decision the review refused, in words: the review's own reason, or another line's holding of
 * the row. The holders are the error's lines outside `own` (the lines of the selection being
 * picked for), each named by `lineWords`; when it names none outside `own`, the words say
 * "another line" and name no holder.
 */
function pickRefusal(e: DecisionRefusedError | RowTakenTwiceError, own: readonly string[]): string {
  if (e instanceof DecisionRefusedError) return e.message
  const holders = e.refs
    .filter((r) => !own.includes(r))
    .map((r) => lineWords(store.staged, r, dayWords))
  return holders.length > 0
    ? `Your row is taken by the line ${holders.join(' and ')}: decide that line otherwise first.`
    : 'Your row is taken by another line: decide that line otherwise first.'
}
async function picked(transactionId: UUID): Promise<void> {
  const refs = pickRefs.value
  picking.value = false
  busy.value = true
  failure.value = null
  let combined = false
  try {
    if (refs.length > 1) {
      await store.combine(refs)
      combined = true
    }
    await store.decide(refs[0]!, { kind: 'pick', transaction_id: transactionId })
  } catch (e) {
    // The pick failed: the lines are left as they were, not combined with no row.
    if (combined) {
      try {
        await store.uncombine(refs[0]!)
      } catch {
        // The store's own error shows below.
      }
    }
    failure.value =
      e instanceof DecisionRefusedError || e instanceof RowTakenTwiceError
        ? pickRefusal(e, refs)
        : refusal(e)
  } finally {
    busy.value = false
  }
}

const editing = ref(false)
function edited(result: BulkEditResult): void {
  bulkNote.value = bulkWords(result)
}

const discarding = ref(false)

// --- the phone's ⋯ --------------------------------------------------------------------------------

const menu = ref<InstanceType<typeof Menu> | null>(null)
const menuItems = computed(() => {
  const items: { label: string; icon: string; disabled?: boolean; command: () => void }[] = [
    {
      label: 'Import all as is',
      icon: 'pi pi-check-square',
      disabled: busy.value || asIs.value.total === 0 || blockedAll.value !== null,
      command: () => (confirming.value = true),
    },
    {
      label: 'Ignore selected',
      icon: 'pi pi-eye-slash',
      disabled: busy.value || count.value === 0,
      command: () => void ignoreSelected(),
    },
  ]
  if (count.value >= 2 && !hasMoneyLover.value)
    items.push({
      label: 'Combine into one',
      icon: 'pi pi-link',
      disabled: busy.value || !oneAccount.value,
      command: combine,
    })
  if (count.value >= 1)
    items.push({
      label: 'Pick one of my rows…',
      icon: 'pi pi-list',
      disabled: busy.value || !oneAccount.value,
      command: openPicker,
    })
  if (count.value >= 1 && !hasMoneyLover.value)
    items.push({
      label: 'Edit selected…',
      icon: 'pi pi-pencil',
      disabled: busy.value,
      command: () => (editing.value = true),
    })
  items.push({ label: 'Discard', icon: 'pi pi-times', command: () => (discarding.value = true) })
  return items
})
</script>

<template>
  <div ref="root" class="sticky bottom-0 z-10 flex flex-col" data-action-bar>
    <div
      class="flex flex-col gap-2 rounded-xl border border-gray-200 bg-(--p-card-background) p-3 shadow-lg dark:border-gray-700"
    >
      <!-- The phone's bar (board 6). -->
      <div v-if="phone" class="flex items-center gap-2">
        <span class="font-semibold" data-selected-count>{{ count }} selected</span>
        <Button
          class="ml-auto"
          icon="pi pi-ellipsis-h"
          text
          severity="secondary"
          aria-label="More actions"
          aria-haspopup="true"
          @click="menu?.toggle($event)"
        />
        <Menu ref="menu" :model="menuItems" popup />
        <span :title="blockedWords ?? undefined">
          <Button
            :label="`Import ${count}`"
            icon="pi pi-download"
            :disabled="busy || count === 0 || blockedSelected !== null || lackingSelected !== null"
            :loading="busy"
            @click="importSelected"
          />
        </span>
      </div>
      <!-- The PC's bar (board 3). -->
      <div v-else class="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div class="min-w-0 grow">
          <p>
            <span class="font-semibold" data-selected-count>{{ count }} selected</span>
            <span v-if="breakdown" class="text-sm" :class="MUTED"> · {{ breakdown }}</span>
          </p>
          <p class="text-sm" :class="MUTED" data-as-is-note>{{ asIsNote }}</p>
        </div>
        <div class="flex flex-wrap items-center justify-end gap-2">
          <span v-if="count >= 1" :title="oneAccount ? undefined : ONE_ACCOUNT">
            <Button
              label="Pick one of my rows…"
              icon="pi pi-list"
              outlined
              severity="secondary"
              :disabled="busy || !oneAccount"
              @click="openPicker"
            />
          </span>
          <span v-if="count >= 2 && !hasMoneyLover" :title="oneAccount ? undefined : ONE_ACCOUNT">
            <Button
              label="Combine into one"
              icon="pi pi-link"
              outlined
              severity="secondary"
              :disabled="busy || !oneAccount"
              @click="combine"
            />
          </span>
          <Button
            v-if="count >= 1 && !hasMoneyLover"
            label="Edit selected…"
            icon="pi pi-pencil"
            outlined
            severity="secondary"
            :disabled="busy"
            @click="editing = true"
          />
          <Button
            label="Ignore selected"
            icon="pi pi-eye-slash"
            outlined
            severity="secondary"
            :disabled="busy || count === 0"
            @click="ignoreSelected"
          />
          <span :title="blockedAll ? promptWords(blockedAll) : undefined">
            <Button
              label="Import all as is"
              icon="pi pi-check-square"
              outlined
              severity="secondary"
              :disabled="busy || asIs.total === 0 || blockedAll !== null"
              @click="confirming = true"
            />
          </span>
          <span :title="selectedWords ?? undefined">
            <Button
              label="Import selected"
              icon="pi pi-download"
              :disabled="
                busy || count === 0 || blockedSelected !== null || lackingSelected !== null
              "
              :loading="busy"
              @click="importSelected"
            />
          </span>
        </div>
      </div>
      <p v-if="blockedWords" class="text-sm text-amber-700 dark:text-amber-400" data-blocked>
        {{ blockedWords }}
      </p>
      <p v-if="bulkNote" class="text-sm" data-bulk-note>{{ bulkNote }}</p>
      <FormRefusal :text="failure" own-row data-failure />
    </div>
    <ImportAllConfirm
      v-model:visible="confirming"
      :counts="asIs"
      :left="leftByAll"
      :busy="busy"
      @confirm="importAll"
    />
    <BulkEditDialog
      v-if="editing"
      :refs="ticked.map((l) => l.ref)"
      @done="edited"
      @close="editing = false"
    />
    <ReviewDiscard v-model:visible="discarding" :files="store.files" />
    <RowPicker v-if="picking" :refs="pickRefs" @picked="picked" @close="picking = false" />
  </div>
</template>
