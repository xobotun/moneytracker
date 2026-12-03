<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Menu from 'primevue/menu'
import UndoToast from '@/components/transactions/UndoToast.vue'
import { MUTED } from '@/components/transactions/rowShared'
import { useIsPhone } from '@/composables/useIsPhone'
import type { UUID } from '@/db/uuid'
import { RowTakenTwiceError } from '@/import/commitPlan'
import { allAsIsRefs } from '@/import/review'
import type { Review, ReviewGroup, ReviewLine } from '@/import/types'
import { useImportStore } from '@/stores/importReview'
import ImportAllConfirm from './ImportAllConfirm.vue'
import ReviewDiscard from './ReviewDiscard.vue'
import RowPicker from './RowPicker.vue'
import { blockingPrompt, promptWords } from './selection'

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
 * Ignore selected offers its own Undo (`undoLast`), while its Import is the one the store can undo
 * (`undoStamp`, `canUndo`).
 */
const props = defineProps<{ review: Review }>()

const store = useImportStore()
const phone = useIsPhone()

const busy = ref(false)
const failure = ref<string | null>(null)

// --- the selection ------------------------------------------------------------------------------

const ticked = computed(() => props.review.lines.filter((l) => l.ticked))
const count = computed(() => ticked.value.length)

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
/** "3 new, 1 pending completion, 88 adding to your rows". */
const breakdown = computed(() => {
  const by = new Map<ReviewGroup, number>()
  for (const l of ticked.value) by.set(l.group, (by.get(l.group) ?? 0) + 1)
  const order: ReviewGroup[] = ['new', 'pair', 'completes', 'adds', 'waits', 'seen', 'dropped']
  return order
    .filter((g) => by.has(g))
    .map((g) => KINDS[g](by.get(g)!))
    .join(', ')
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
  const byRef = new Map(store.staged.map((s) => [s.ref, s.line]))
  return (ref: string) => {
    const line = byRef.get(ref)
    return line === undefined ? null : (line.pdf?.purchase?.currency ?? line.currency)
  }
})
const goingIn = (lines: readonly ReviewLine[]) =>
  blockingPrompt(lines, store.prompts, currencyOf.value)
const blockedSelected = computed(() =>
  goingIn(props.review.lines.filter((l) => l.ticked || (l.bridged && l.proposal !== null))),
)
const blockedAll = computed(() => goingIn(takenByAll.value))
const blockedWords = computed(() => {
  const p = blockedSelected.value ?? blockedAll.value
  return p === null ? null : promptWords(p)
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
  return store.error ?? (e instanceof Error ? e.message : String(e))
}

async function act(run: () => Promise<unknown>): Promise<boolean> {
  busy.value = true
  failure.value = null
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
  const done = await act(() => store.importAllAsIs())
  if (done) confirming.value = false
}

const UNDO_SECONDS = 10
/** The Ignore just made: its stamp, how many lines, and a key to count down afresh. */
const ignored = ref<{ stamp: string; lines: number; key: number } | null>(null)
const undoError = ref<string | null>(null)
let toastKeys = 0
/** Offered while that Ignore is still the Import the store can undo. */
const toastShown = computed(
  () => ignored.value !== null && store.canUndo && store.undoStamp === ignored.value.stamp,
)

async function ignoreSelected(): Promise<void> {
  const lines = count.value
  const before = store.undoStamp
  const done = await act(() => store.ignoreSelected())
  // `ignoreSelected` gives no stamp: its Import is the one staging keeps once it wrote.
  const after = store.undoStamp
  if (!done || after === null || after === before) return
  undoError.value = null
  ignored.value = { stamp: after, lines, key: ++toastKeys }
}

async function undoIgnore(): Promise<void> {
  const last = ignored.value
  if (last === null) return
  try {
    await store.undoLast(last.stamp)
  } catch (e) {
    undoError.value =
      store.error ?? `Could not undo (${e instanceof Error ? e.message : String(e)}).`
    return
  }
  ignored.value = null
  undoError.value = null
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
async function picked(transactionId: UUID): Promise<void> {
  const refs = pickRefs.value
  picking.value = false
  await act(async () => {
    if (refs.length > 1) await store.combine(refs)
    await store.decide(refs[0]!, { kind: 'pick', transaction_id: transactionId })
  })
}

const discarding = ref(false)

// --- the phone's ⋯ --------------------------------------------------------------------------------

const menu = ref<InstanceType<typeof Menu> | null>(null)
const menuItems = computed(() => {
  const items: { label: string; icon: string; disabled?: boolean; command: () => void }[] = [
    {
      label: 'Import all as is',
      icon: 'pi pi-check-square',
      disabled: busy.value || blockedAll.value !== null,
      command: () => (confirming.value = true),
    },
    {
      label: 'Ignore selected',
      icon: 'pi pi-eye-slash',
      disabled: busy.value || count.value === 0,
      command: () => void ignoreSelected(),
    },
  ]
  if (count.value >= 2)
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
  items.push({ label: 'Discard', icon: 'pi pi-times', command: () => (discarding.value = true) })
  return items
})
</script>

<template>
  <div class="sticky bottom-0 z-10 flex flex-col" data-action-bar>
    <div v-if="ignored && toastShown" class="pointer-events-none flex pb-2" data-undo-corner>
      <UndoToast
        :key="ignored.key"
        :text="undoError ?? `Ignored ${plural(ignored.lines, 'line', 'lines')}`"
        :seconds="UNDO_SECONDS"
        @undo="undoIgnore"
        @expire="ignored = null"
      />
    </div>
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
            :disabled="busy || count === 0 || blockedSelected !== null"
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
          <span v-if="count >= 2" :title="oneAccount ? undefined : ONE_ACCOUNT">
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
              :disabled="busy || blockedAll !== null"
              @click="confirming = true"
            />
          </span>
          <span :title="blockedSelected ? promptWords(blockedSelected) : undefined">
            <Button
              label="Import selected"
              icon="pi pi-download"
              :disabled="busy || count === 0 || blockedSelected !== null"
              :loading="busy"
              @click="importSelected"
            />
          </span>
        </div>
      </div>
      <p v-if="blockedWords" class="text-sm text-amber-700 dark:text-amber-400" data-blocked>
        {{ blockedWords }}
      </p>
      <p v-if="failure" class="text-sm text-red-600 dark:text-red-400" role="alert" data-failure>
        {{ failure }}
      </p>
    </div>
    <ImportAllConfirm
      v-model:visible="confirming"
      :counts="asIs"
      :left="leftByAll"
      :busy="busy"
      @confirm="importAll"
    />
    <ReviewDiscard v-model:visible="discarding" :files="store.files" />
    <Dialog
      v-model:visible="picking"
      modal
      header="Pick one of my rows"
      class="w-[44rem] max-w-[95vw]"
    >
      <RowPicker v-if="picking" :refs="pickRefs" @picked="picked" @close="picking = false" />
    </Dialog>
  </div>
</template>
