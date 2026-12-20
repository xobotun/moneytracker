<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue'
import Button from 'primevue/button'
import Message from 'primevue/message'
import SelectButton from 'primevue/selectbutton'
import { MUTED, useRowSupport } from '@/components/transactions/rowShared'
import type { Transaction } from '@/db/types'
import { GROUP_ORDER, type Review, type ReviewGroup, type ReviewLine } from '@/import/types'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'
import type { MoneyLoverFold } from '@/import/moneylover/types'
import ReviewGroupView from './ReviewGroup.vue'
import ReviewLineRow from './ReviewLineRow.vue'
import {
  FIRST_ROWS,
  GROUP_WORDS,
  OPEN_AT_FIRST,
  groupAbout,
  moneyLoverAddsAbout,
  offered,
  rangeRefs,
} from './selection'

/**
 * The review's groups and rows (boards 3, 6, import design §9, §12): a filter by group (with
 * counts; the phone's short labels), then each group (`ReviewGroup`) in `GROUP_ORDER`, Waits,
 * New, Transfer pairs and Completes open, the others folded. `open(ref)`: a row clicked, which the
 * page opens in the transaction dialog.
 *
 * The selection: a click on a box ticks its line; Shift + click ticks or unticks the rows shown
 * from the box clicked before (`rangeRefs`: a folded group, a filtered-out one and rows past "Show
 * all" are not shown); a group box its offered lines; a touch held 500 ms on a row, then on another,
 * ticks the rows shown between (the phone's range). Each is one `setTicked` write. Locked lines and
 * lines not offered are never ticked.
 *
 * Reads from the store: `staged` (the bank's texts, the choices), `setTicked`, `takenTwice` (the
 * lines a refused Import gave one row twice), and in each row `lineMark` (changed since you
 * looked, refused: the marks stay until the line leaves staging or Discard, also after the result
 * is dismissed), `decide` (through
 * `WaitPanel`) and `uncombine`.
 */
const props = defineProps<{ review: Review }>()
const emit = defineEmits<{ open: [ref: string] }>()

const store = useImportStore()
const accounts = useAccountsStore()
const tags = useTagsStore()

onMounted(async () => {
  if (!accounts.loaded) await accounts.load()
  if (!tags.loaded) await tags.load()
})

// --- groups, folds and the filter ---------------------------------------------------------------

/** The MoneyLover lines that wait quietly: under their own folds, outside every group's count (MLOVER-07.1). */
const FOLD_TITLES: Record<MoneyLoverFold, string> = {
  account_ignored: 'Account ignored',
  account_asked: 'Account not answered',
  waits_for_statement: 'Waits for the bank’s statement',
}
const FOLD_ORDER: readonly MoneyLoverFold[] = [
  'account_asked',
  'waits_for_statement',
  'account_ignored',
]
const foldedLines = computed(() => props.review.lines.filter((l) => l.ml?.fold != null))
const foldSections = computed(() =>
  FOLD_ORDER.flatMap((fold) => {
    const lines = foldedLines.value.filter((l) => l.ml?.fold === fold)
    return lines.length === 0 ? [] : [{ fold, title: FOLD_TITLES[fold], lines }]
  }),
)
/** The folds Pavel opened; all closed at first. */
const openFolds = ref(new Set<MoneyLoverFold>())
function toggleFold(fold: MoneyLoverFold): void {
  const next = new Set(openFolds.value)
  if (next.has(fold)) next.delete(fold)
  else next.add(fold)
  openFolds.value = next
}
/** The review's lines that sit in a group: the folded ones sit in none. */
const grouped = computed(() => props.review.lines.filter((l) => l.ml?.fold == null))

const byGroup = computed(() => {
  const out = new Map<ReviewGroup, ReviewLine[]>()
  for (const l of grouped.value) {
    const list = out.get(l.group)
    if (list) list.push(l)
    else out.set(l.group, [l])
  }
  return out
})

/** A group's line under its title, with what its lines change of Pavel's rows (`groupAbout`). */
function aboutOf(group: ReviewGroup, lines: readonly ReviewLine[]): string {
  // MoneyLover's lines bring its note or category, never the bank's data or a fee part: the
  // bank's words count the bank's lines only, and a group of MoneyLover's lines alone has its own.
  const bank = lines.filter((l) => l.ml === undefined)
  if (group === 'adds' && bank.length === 0 && lines.length > 0) {
    const parts = lines.filter((l) => store.rowChangeOf(l)?.parts === true).length
    return moneyLoverAddsAbout(lines.length, parts)
  }
  const changes = bank.map((l) => store.rowChangeOf(l))
  const skips = group === 'new' ? lines.filter((l) => l.ml?.outcome?.kind === 'skip').length : 0
  // A MoneyLover skip (a balance adjustment, an ignored row) sits under New but writes nothing.
  if (skips === lines.length && skips > 0)
    return 'MoneyLover’s own balance adjustments and ignored rows: nothing is imported for them.'
  const about = groupAbout(group, {
    of: bank.length,
    total: changes.filter((c) => c?.total === true).length,
    parts: changes.filter((c) => c?.parts === true).length,
    time: changes.filter((c) => c?.time === true).length,
  })
  return skips === 0
    ? about
    : `${about} (${skips} of them are MoneyLover’s own balance adjustments or ignored rows: nothing is imported for those.)`
}

type Filter = 'all' | ReviewGroup
const filter = ref<Filter>('all')
const folded = ref(new Set<ReviewGroup>(GROUP_ORDER.filter((g) => !OPEN_AT_FIRST.has(g))))
const showingAll = ref(new Set<ReviewGroup>())

const options = computed(() => [
  { value: 'all' as Filter, title: 'All', short: 'All', count: grouped.value.length },
  ...GROUP_ORDER.filter((g) => (byGroup.value.get(g)?.length ?? 0) > 0).map((g) => ({
    value: g as Filter,
    title: GROUP_WORDS[g].title,
    short: GROUP_WORDS[g].short,
    count: byGroup.value.get(g)!.length,
  })),
])
// A group picked in the filter shows open; one that empties takes the filter back to All.
watch(filter, (g) => {
  if (g !== 'all' && folded.value.has(g))
    folded.value = new Set([...folded.value].filter((x) => x !== g))
})
watch(byGroup, (groups) => {
  if (filter.value !== 'all' && !groups.has(filter.value)) filter.value = 'all'
})

function toggle(set: Set<ReviewGroup>, g: ReviewGroup): Set<ReviewGroup> {
  const next = new Set(set)
  if (next.has(g)) next.delete(g)
  else next.add(g)
  return next
}

const sections = computed(() =>
  GROUP_ORDER.flatMap((group) => {
    const lines = byGroup.value.get(group)
    if (lines === undefined) return []
    if (filter.value !== 'all' && filter.value !== group) return []
    const isFolded = folded.value.has(group)
    const shown = isFolded ? [] : showingAll.value.has(group) ? lines : lines.slice(0, FIRST_ROWS)
    return [{ group, lines, shown, folded: isFolded, about: aboutOf(group, lines) }]
  }),
)
/** The rows drawn, in order: what a Shift range or a long-press range runs over. */
const shownRefs = computed(() => sections.value.flatMap((s) => s.shown.map((l) => l.ref)))
const lineByRef = computed(() => new Map(props.review.lines.map((l) => [l.ref, l])))

// --- what every row needs -------------------------------------------------------------------------

// A MoneyLover line's own staged line too: its note is the row's bank text.
const staged = computed(
  () => new Map([...store.staged, ...store.moneyloverStaged].map((s) => [s.ref, s])),
)
const drawnPreviews = computed(() =>
  [
    ...sections.value.flatMap((s) => s.shown),
    ...foldSections.value.filter((f) => openFolds.value.has(f.fold)).flatMap((f) => f.lines),
  ]
    .map((l) => l.preview)
    .filter((t): t is Transaction => t !== null),
)
const rowSupport = useRowSupport(() => drawnPreviews.value)
const support = computed(() => ({
  today: rowSupport.today.value,
  now: rowSupport.now.value,
  deviceZone: rowSupport.deviceZone,
  tableFor: rowSupport.tableFor,
}))
/** The review lines holding the lines a refused Import gave one row twice. */
const takenTwice = computed(() => {
  const refs = new Set(store.takenTwice?.refs ?? [])
  return new Set(
    refs.size === 0
      ? []
      : props.review.lines.filter((l) => l.refs.some((r) => refs.has(r))).map((l) => l.ref),
  )
})

// --- ticking ------------------------------------------------------------------------------------------

const failure = ref<string | null>(null)
/** The box clicked last: where a Shift range starts. */
let lastBox: string | null = null

async function write(refs: readonly string[], ticked: boolean): Promise<void> {
  const target = refs.filter((ref) => {
    const l = lineByRef.value.get(ref)
    return l !== undefined && offered(l)
  })
  if (target.length === 0) return
  failure.value = null
  try {
    await store.setTicked(target, ticked)
  } catch (e) {
    failure.value = `Could not ${ticked ? 'tick' : 'untick'} the lines (${e instanceof Error ? e.message : String(e)}).`
  }
}

function onTick(ref: string, ticked: boolean, shift: boolean): void {
  const refs = shift && lastBox !== null ? rangeRefs(shownRefs.value, lastBox, ref) : [ref]
  lastBox = ref
  void write(refs.length === 0 ? [ref] : refs, ticked)
}

function onTickGroup(group: ReviewGroup, ticked: boolean): void {
  void write(
    (byGroup.value.get(group) ?? []).map((l) => l.ref),
    ticked,
  )
}

// --- the phone's range: long-press one row, then another ---------------------------------------------

const LONG_PRESS_MS = 500
/** How far a finger may move during the press before it counts as a scroll. */
const SLOP_PX = 10
/** The row the last long-press started a range on; null when none waits for its end. */
const pressAnchor = ref<string | null>(null)
let press: {
  ref: string
  x: number
  y: number
  pointerId: number
  timer: ReturnType<typeof setTimeout>
} | null = null
/** A long-press just fired: the click its touch ends with opens nothing. */
let swallowClick = false

function endPress(): void {
  if (press !== null) clearTimeout(press.timer)
  press = null
  window.removeEventListener('pointermove', onPressMove)
  window.removeEventListener('pointerup', endPress)
  window.removeEventListener('pointercancel', endPress)
}

function onPressMove(event: PointerEvent): void {
  if (press === null || event.pointerId !== press.pointerId) return
  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > SLOP_PX) endPress()
}

function onPointerDown(event: PointerEvent): void {
  if (event.pointerType !== 'touch') return
  // A new touch is a new gesture: the click a long-press ended with, if any came, is over.
  swallowClick = false
  const target = event.target instanceof Element ? event.target : null
  const row = target?.closest('[data-review-line]')
  if (!row || target?.closest('[data-line-box], button:not([data-row-button])')) return
  const ref = row.getAttribute('data-ref')
  if (ref === null) return
  endPress()
  swallowClick = false
  press = {
    ref,
    x: event.clientX,
    y: event.clientY,
    pointerId: event.pointerId,
    timer: setTimeout(() => longPressed(ref), LONG_PRESS_MS),
  }
  window.addEventListener('pointermove', onPressMove)
  window.addEventListener('pointerup', endPress)
  window.addEventListener('pointercancel', endPress)
}

function longPressed(ref: string): void {
  endPress()
  swallowClick = true
  // The click that ends the touch comes at once, if it comes at all; a phone that sends none must
  // not leave the next tap swallowed.
  window.addEventListener('pointerup', clearSwallowSoon, { once: true })
  const from = pressAnchor.value
  if (from === ref) {
    pressAnchor.value = null
    return
  }
  if (from === null || !shownRefs.value.includes(from)) {
    pressAnchor.value = ref
    void write([ref], true)
    return
  }
  pressAnchor.value = null
  void write(rangeRefs(shownRefs.value, from, ref), true)
}

const SWALLOW_MS = 400
function clearSwallowSoon(): void {
  setTimeout(() => (swallowClick = false), SWALLOW_MS)
}

function onClickCapture(event: MouseEvent): void {
  if (!swallowClick) return
  swallowClick = false
  event.stopPropagation()
  event.preventDefault()
}

function onContextMenu(event: Event): void {
  // A held finger opens the browser's menu on some phones: the press is the list's.
  if (press !== null || swallowClick) event.preventDefault()
}

onBeforeUnmount(() => {
  endPress()
  window.removeEventListener('pointerup', clearSwallowSoon)
})

// --- focus after a decision -----------------------------------------------------------------------

const list = useTemplateRef<HTMLElement>('list')
/**
 * The row of `ref` left the page with the focus in it, Decide or its panel: a decision moved the
 * line to another group. The focus goes to the moved row if it is shown, else to the list.
 */
async function focusLost(ref: string): Promise<void> {
  await nextTick()
  await nextTick()
  const here = list.value
  if (here === null || here.contains(document.activeElement)) return
  const row = here.querySelector<HTMLElement>(`[data-review-line][data-ref="${ref}"]`)
  const target = row?.querySelector<HTMLElement>('input, button') ?? here
  target.focus()
}
</script>

<template>
  <section
    aria-label="Lines to review"
    ref="list"
    tabindex="-1"
    class="flex flex-col gap-4 outline-none [-webkit-touch-callout:none]"
    data-review-list
    @pointerdown="onPointerDown"
    @click.capture="onClickCapture"
    @contextmenu="onContextMenu"
  >
    <div v-if="grouped.length > 0" class="flex flex-col gap-1">
      <div class="max-w-full overflow-x-auto">
        <SelectButton
          v-model="filter"
          :options="options"
          option-value="value"
          option-label="title"
          :allow-empty="false"
          aria-label="Show the lines of"
        >
          <template #option="{ option }">
            <span class="md:hidden">{{ option.short }}</span
            ><span class="hidden md:inline">{{ option.title }}</span
            >{{ ' ' }}<span class="text-xs tabular-nums opacity-70">{{ option.count }}</span>
          </template>
        </SelectButton>
      </div>
      <p class="hidden text-sm md:block" :class="MUTED">
        Click a line to edit it · Shift-click a box to select a range
      </p>
      <p class="text-sm md:hidden" :class="MUTED" aria-live="polite">
        {{
          pressAnchor === null
            ? 'Long-press a line, then long-press another: the lines between are selected too.'
            : 'Long-press another line to select the lines between, or this one again to stop.'
        }}
      </p>
    </div>
    <Message v-if="failure" severity="error">{{ failure }}</Message>
    <ReviewGroupView
      v-for="s in sections"
      :key="s.group"
      :group="s.group"
      :lines="s.lines"
      :shown="s.shown"
      :folded="s.folded"
      :staged="staged"
      :support="support"
      :taken-twice="takenTwice"
      :anchor="pressAnchor"
      :about="s.about"
      @fold="folded = toggle(folded, s.group)"
      @show-all="showingAll = toggle(showingAll, s.group)"
      @tick-group="onTickGroup(s.group, $event)"
      @tick="onTick"
      @open="emit('open', $event)"
      @focus-lost="focusLost"
    />
    <section
      v-for="f in foldSections"
      :key="f.fold"
      class="flex flex-col gap-1"
      :aria-label="f.title"
      :data-ml-fold="f.fold"
    >
      <div class="flex items-center gap-2 border-b border-gray-200 pb-1 dark:border-gray-700">
        <h3 class="font-semibold" data-fold-title>{{ f.title }}</h3>
        <span class="text-sm tabular-nums" :class="MUTED" data-fold-count>{{
          f.lines.length
        }}</span>
        <Button
          class="ml-auto"
          :label="openFolds.has(f.fold) ? 'Fold' : 'Unfold'"
          :icon="openFolds.has(f.fold) ? 'pi pi-chevron-up' : 'pi pi-chevron-down'"
          text
          severity="secondary"
          size="small"
          :aria-expanded="openFolds.has(f.fold)"
          :aria-label="`${openFolds.has(f.fold) ? 'Fold' : 'Unfold'} ${f.title}`"
          @click="toggleFold(f.fold)"
        />
      </div>
      <ul v-if="openFolds.has(f.fold)" class="flex flex-col">
        <ReviewLineRow
          v-for="line in f.lines"
          :key="line.ref"
          :line="line"
          :staged="staged"
          :support="support"
          :taken-twice="takenTwice.has(line.ref)"
          :anchor="false"
          @tick="onTick"
          @open="emit('open', $event)"
          @focus-lost="focusLost"
        />
      </ul>
    </section>
  </section>
</template>
