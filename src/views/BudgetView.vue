<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Button from 'primevue/button'
import Card from 'primevue/card'
import Message from 'primevue/message'
import IconBadge from '@/components/icons/IconBadge.vue'
import InfoHint from '@/components/InfoHint.vue'
import MoneyText from '@/components/MoneyText.vue'
import { DERIVED_CLASS } from '@/components/derived'
import ArchiveChoiceDialog from '@/components/budgets/ArchiveChoiceDialog.vue'
import AvailableText from '@/components/budgets/AvailableText.vue'
import BudgetEditDialog from '@/components/budgets/BudgetEditDialog.vue'
import BudgetGauge from '@/components/budgets/BudgetGauge.vue'
import BudgetVerdict from '@/components/budgets/BudgetVerdict.vue'
import CountInDialog from '@/components/budgets/CountInDialog.vue'
import CountedRowList from '@/components/budgets/CountedRowList.vue'
import MoveDialog from '@/components/budgets/MoveDialog.vue'
import MoveRowItem from '@/components/budgets/MoveRowItem.vue'
import PeriodStartDialog from '@/components/budgets/PeriodStartDialog.vue'
import SpreadDialog from '@/components/budgets/SpreadDialog.vue'
import TotalText from '@/components/budgets/TotalText.vue'
import {
  endedText,
  holdsDay,
  isClosed,
  movesIntoPeriod,
  movesOfPeriod,
  numberLabels,
  showsLeftPerDay,
  openEndedProjection,
  periodLimit,
  periodsBeside,
  settingsChanges,
  whyOf,
  type PeriodLimit,
  type SettingsChange,
} from '@/components/budgets/budgetPage'
import { laterChangeNote } from '@/components/budgets/budgetForm'
import { budgetLook } from '@/components/budgets/budgetLook'
import { fullnessText, gaugeInputOf } from '@/components/budgets/gaugeModel'
import { periodLabel } from '@/components/budgets/periodLabel'
import { verdictParts } from '@/components/budgets/verdictText'
import { ruleSummary, useRuleNames } from '@/components/budgets/ruleText'
import TransactionDialog from '@/components/transactions/dialog/TransactionDialog.vue'
import UndoToast from '@/components/transactions/UndoToast.vue'
import { MUTED, useRowSupport } from '@/components/transactions/rowShared'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { BudgetPeriodView, CountedRow } from '@/budgets/engine'
import { gaugeNumbers } from '@/budgets/gauge'
import type { BudgetMove, BudgetSettings, PeriodRange } from '@/budgets/types'
import { formatShortDate } from '@/format/date'
import { compareInListOrder } from '@/transactions/listOrder'
import { addDays, isCalendarDate, todayLocal } from '@/money/dates'
import { useBudgetsStore, type ArchiveUndo } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import { useDialogOpeners } from './useDialogOpeners'

// A budget's page, `/budgets/:id` (design §10.2, §11): its period's gauge and
// numbers, the transactions and moves of that period and why each counts,
// any other period before or after it, its history, and its actions.

/** Closed periods listed at first, and how many more each "Show 12 more" adds. */
const HISTORY_STEP = 12
const PROJECTED = 'Projected: the periods before it end at their by-the-end amounts'
const ESTIMATED = 'Expected payday; moves when the salary arrives'

const route = useRoute()
const router = useRouter()
const store = useBudgetsStore()
const layout = useLayoutStore()
const tags = useTagsStore()
const transactionsStore = useTransactionsStore()
const names = useRuleNames()

const id = computed(() => String(route.params.id) as ShortId)
const loadError = ref<string | null>(null)
/** Why the last action on the page (a row forced, Hide…) failed. */
const actionError = ref<string | null>(null)

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

// --- Entering, and the date shown -----------------------------------------------------------

/** The date in the URL (`?date=`), when it is one. */
function dayFromQuery(): string | null {
  const day = route.query.date
  return typeof day === 'string' && isCalendarDate(day) ? day : null
}

/** Every entry (and another budget's page): today unless the URL names a date, 12 periods of history, the store read again. */
async function enter() {
  store.historyLength = HISTORY_STEP
  store.shownDate = dayFromQuery() ?? store.today
  loadError.value = null
  actionError.value = null
  try {
    await store.load()
  } catch (e) {
    loadError.value = `Could not read the budgets. ${messageOf(e)}`
  }
}

// Leaving for another page changes the route before this one goes: only this page's routes count.
watch(
  () => route.params.id,
  (now) => {
    if (route.name === 'budget' && now !== undefined) void enter()
  },
  { immediate: true },
)
watch(
  () => route.query.date,
  () => {
    if (route.name === 'budget') store.shownDate = dayFromQuery() ?? store.today
  },
)

/** Shows the period holding `day`: the URL keeps it, so Back and a reload do too. */
function showDay(day: string) {
  const query = Object.fromEntries(Object.entries(route.query).filter(([key]) => key !== 'date'))
  void router.replace({ query: day === store.today ? query : { ...query, date: day } })
}

// --- The budget and the period shown --------------------------------------------------------

const view = computed(() => store.view(id.value))
const budget = computed(() => view.value?.budget ?? null)
const shown = computed(() => view.value?.shown ?? null)
const today = computed(() => store.today)

/** The budget's versions, oldest first. */
const versions = computed(() =>
  [...store.versionsOf(id.value)].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0)),
)
const start = computed(() => versions.value[0]?.from ?? null)
/** The settings the page goes by: the shown period's, else the last the budget had. */
const settings = computed<BudgetSettings | null>(
  () =>
    shown.value?.settings ??
    [...versions.value].reverse().find((v) => v.settings !== null)?.settings ??
    null,
)
const currency = computed(() => settings.value?.currency ?? '')
const archived = computed(() => budget.value?.archived_at_utc != null)
/** "Archived on 14 Nov", "· Hidden" after it while hidden (§10.5); null for an active budget. */
const archivedText = computed(() => {
  const at = budget.value?.archived_at_utc ?? null
  if (at === null) return null
  const hidden = budget.value?.hidden_at_utc != null ? ' · Hidden' : ''
  return `Archived on ${day(todayLocal(at))}${hidden}`
})

const look = computed(() =>
  budget.value === null ? null : budgetLook(budget.value, settings.value?.rule ?? null, tags.byId),
)
/** The line under the period: what the budget counts; an envelope counts nothing. */
const ruleText = computed(() =>
  settings.value === null
    ? null
    : settings.value.flow === 'nothing'
      ? 'No transactions counted during this period'
      : `Counts: ${countsText(settings.value)}`,
)
/** What the rule counts; a transfers-into-accounts budget counts only transfers into its accounts. */
function countsText(s: BudgetSettings): string {
  const rule = ruleSummary(s.rule, names)
  if (s.flow !== 'transfers_in') return rule
  const into = `transfers into ${s.into_accounts.map((a) => names.account(a) ?? 'an unknown account').join(', ')}`
  return s.rule.type === 'everything' ? into : `${into}: ${rule}`
}

/**
 * Today's period: the one holding today, or for an archived budget the one it would have
 * (`periodIfUnarchived`); archiving and unarchiving count from it, never from another.
 */
const todaysPeriod = computed(() => store.periodIfUnarchived(id.value))
/**
 * Whether the page is on today's period; with none (a finished date range, a journey outside its
 * dates), whether it was asked for today, whatever day a one-off's page shows in its period.
 */
const onTodaysPeriod = computed(() => {
  const p = todaysPeriod.value
  return p === null ? askedDate.value === today.value : holdsDay(p, store.shownDate)
})

const label = (p: PeriodRange) => periodLabel(p, today.value)
const day = (d: string) => formatShortDate(d, today.value)

/** With no period at the date shown: the period before it and the one after, if any. */
const beside = computed(() =>
  shown.value !== null
    ? { before: null, after: null }
    : periodsBeside(versions.value, store.shownDate, (from, to) =>
        store.periodsOf(id.value, from, to),
      ),
)
const periodBefore = computed(() => beside.value.before)
const periodAfter = computed(() => beside.value.after)

/** The date the URL asks for, which the page may show clamped into a one-off's period. */
const askedDate = computed(() => dayFromQuery() ?? today.value)
/** The settings version the date asked for falls under: the latest counting one up to it, else the first. */
const era = computed(() => {
  const counting = versions.value.filter((v) => v.settings !== null)
  return [...counting].reverse().find((v) => v.from <= askedDate.value) ?? counting[0] ?? null
})
/** The named period's definition version in effect on the date asked for (else its first); null with no named period. */
const definitionVersion = computed(() => {
  const periodId = era.value?.settings?.period_id
  if (periodId === undefined || periodId === null) return null
  const own = [...store.periodVersions]
    .filter((v) => v.period_id === periodId)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
  return [...own].reverse().find((v) => v.from <= askedDate.value) ?? own[0] ?? null
})
/**
 * Whether the budget has only one period at the date asked for: no named period, or one
 * defined as a date range or a journey (by the settings and definition versions then in
 * effect). It has no Previous / Next (§10.2); a budget that changed kind has them in its
 * recurring era.
 */
const oneOff = computed(() => {
  const periodId = era.value?.settings?.period_id
  if (periodId === undefined) return false
  if (periodId === null) return true
  const kind = definitionVersion.value?.definition.kind
  return kind === 'range' || kind === 'journey'
})
/** The one period of the one-off era (open-ended with no period); null for a recurring era, or while it has none. */
const onlyPeriod = computed<PeriodRange | null>(() => {
  const settingsFrom = era.value?.from
  if (!oneOff.value || settingsFrom === undefined) return null
  const defFrom = definitionVersion.value?.from ?? settingsFrom
  const from = defFrom > settingsFrom ? defFrom : settingsFrom
  return store.periodsOf(id.value, from, addDays(from, 3660))[0] ?? null
})
/** "Counts only 14 Sep – 30 Sep" when the date asked for lies outside a one-off's one period. */
const countsOnlyText = computed(() =>
  onlyPeriod.value === null || holdsDay(onlyPeriod.value, askedDate.value)
    ? null
    : `Counts only ${label(onlyPeriod.value)}`,
)
// The store shows the day nearest the date asked for (the URL keeps that date); an archived
// budget counts nowhere, so it has nothing to clamp to: it shows the date asked for, also when
// it is archived (or an unarchive undone) while its page shows its period.
watch(
  [onlyPeriod, () => store.shownDate, archived],
  () => {
    const p = onlyPeriod.value
    if (p === null) return
    if (archived.value) {
      if (store.shownDate !== askedDate.value) store.shownDate = askedDate.value
      return
    }
    const d = store.shownDate
    const clamped = d < p.start ? p.start : p.end !== null && d > p.end ? p.end : d
    if (clamped !== d) store.shownDate = clamped
  },
  { immediate: true },
)
/** A Previous / Next button's name: its target's period when the date shown has none. */
const targetName = (p: PeriodRange | null, word: string) => (p === null ? word : label(p))
const targetAria = (p: PeriodRange | null, word: string) =>
  p === null ? word : `${word}: ${label(p)}`

function previousPeriod() {
  const s = shown.value
  if (s !== null) showDay(addDays(s.period.start, -1))
  else if (periodBefore.value !== null) showDay(periodBefore.value.end ?? periodBefore.value.start)
}
function nextPeriod() {
  const s = shown.value
  if (s !== null) {
    if (s.period.end !== null) showDay(addDays(s.period.end, 1))
  } else if (periodAfter.value !== null) showDay(periodAfter.value.start)
}
const hasPrevious = computed(() =>
  shown.value !== null
    ? start.value !== null && shown.value.period.start > start.value
    : periodBefore.value !== null,
)
const hasNext = computed(() =>
  shown.value !== null ? shown.value.period.end !== null : periodAfter.value !== null,
)

/** Why there is no gauge at the date shown. */
const noPeriodText = computed(() =>
  start.value !== null && store.shownDate < start.value
    ? `Starts ${day(start.value)}`
    : `Not counting on ${day(store.shownDate)}`,
)
/**
 * An open-ended period holds today and every later day, yet its amounts are those of the
 * date shown (what has landed by then): another date than today is named like another period.
 */
const onAnotherDay = computed(
  () => shown.value?.period.end === null && store.shownDate !== today.value,
)
/**
 * A recurring budget on another date it does not count (the gap between an archive and an
 * unarchive from the next period): the day may lie in today's period had it never been
 * archived, yet the page is not today's.
 */
const offTodayUncounted = computed(
  () => !oneOff.value && shown.value === null && store.shownDate !== today.value,
)
// A one-off with an end has only one period: nothing to go back from. Without one, the
// note about the date asked for says it.
const bannerShown = computed(
  () =>
    (!onTodaysPeriod.value || onAnotherDay.value || offTodayUncounted.value) &&
    countsOnlyText.value === null &&
    !(oneOff.value && onlyPeriod.value?.end != null),
)
const bannerText = computed(() =>
  shown.value !== null && !onAnotherDay.value
    ? `Showing ${label(shown.value.period)}`
    : `Showing ${day(store.shownDate)}`,
)

// --- The numbers (§11) ----------------------------------------------------------------------

const numbers = computed(() =>
  shown.value === null ? null : gaugeNumbers(gaugeInputOf(shown.value), today.value),
)
const future = computed(() => shown.value !== null && shown.value.period.start > today.value)
/** An envelope counts nothing (§4.2): its page says what it holds and how money came and went. */
const envelope = computed(() => shown.value?.settings.flow === 'nothing')
/** An open-ended period's amount past today is a projection (§7.1): why, for its title. */
const projectedTo = computed(() =>
  shown.value === null
    ? null
    : openEndedProjection(shown.value.period, store.shownDate, today.value),
)
const TICKS_HINT =
  'The thin mark is the pace: where an even pace puts you today. The thick mark is the limit.'
/** The shown period ended before today: its numbers are results, not a run in progress. */
const closed = computed(() => shown.value !== null && isClosed(shown.value.period, today.value))
const endedLine = computed(() =>
  shown.value === null ? null : endedText(shown.value.period, today.value),
)
const labels = computed(() => numberLabels(settings.value, closed.value))
/** The limit its verdict goes by, prorated when the period is cut short. */
const shownLimit = computed(() => (shown.value === null ? null : periodLimit(shown.value)))

const money = (value: number) => ({ value, currency: currency.value })

/** Fullness as the numbers list writes it ("61 %", "≥ 61 %"). */
const shownFullness = computed(() =>
  shown.value === null ? null : fullnessText(numbers.value?.fullness ?? null, shown.value.by_end),
)

const budgetName = (bid: ShortId) =>
  store.budgets.find((b) => b.id === bid)?.name ?? 'Another budget'
const groupName = (gid: ShortId) => store.groups.find((g) => g.id === gid)?.name ?? 'A group'

// --- The transactions of the period ----------------------------------------------------------

const byId = computed(() => new Map(store.transactions.map((t) => [t.id as string, t])))
/** The day a row sits under: the accounted day when the budget counts by it. */
const rowOrder = computed(() =>
  shown.value?.settings.options.date === 'accounted' ? 'effective' : 'transaction_at',
)
/**
 * The period's rows, each with its transaction and why it counts as it does: the newest day
 * first, a day's rows in the Transactions page's order (`compareInListOrder`), a split's parts
 * in their own order.
 */
const listed = computed(() =>
  (view.value?.rows ?? [])
    .flatMap((row) => {
      const t = byId.value.get(row.transaction_id)
      return t === undefined
        ? []
        : [{ row, t, why: whyOf(row, t, { group: groupName, budget: budgetName }) }]
    })
    .sort(
      (a, b) =>
        (a.row.counting_date === b.row.counting_date
          ? 0
          : a.row.counting_date < b.row.counting_date
            ? 1
            : -1) ||
        compareInListOrder(a.t, b.t, rowOrder.value) ||
        a.row.part - b.row.part,
    ),
)
const isKeptOut = (r: CountedRow) => r.placement.reason.kind === 'kept_out'
/** What a group above keeps out of the budget stays off the main list: its line opens it. */
const rows = computed(() => listed.value.filter((r) => !isKeptOut(r.row)))
/** A group's kept-out rows, without the why: the line above them says it. */
const keptOutRows = (groupId: ShortId) =>
  listed.value
    .filter(
      ({ row }) =>
        row.placement.reason.kind === 'kept_out' && row.placement.reason.group_id === groupId,
    )
    .map((r) => ({ ...r, why: null }))
const keptOutOpen = ref<ReadonlySet<ShortId>>(new Set())
function toggleKeptOut(groupId: ShortId) {
  const next = new Set(keptOutOpen.value)
  if (!next.delete(groupId)) next.add(groupId)
  keptOutOpen.value = next
}
const { now, deviceZone, tableFor } = useRowSupport(() => listed.value.map((r) => r.t))

async function force(row: CountedRow, forced: 'in' | 'out' | null) {
  actionError.value = null
  const pressedInRow = document.activeElement?.closest('li[data-id]') != null
  // Only "Back to the rule" (a forced-in row set free) offers Undo: the other actions leave the row on screen.
  const wasForcedIn = forced === null && row.placement.reason.kind === 'forced_in'
  try {
    await store.force(id.value, row.transaction_id, forced)
    if (wasForcedIn) {
      offerUndo({ kind: 'force', transactionId: row.transaction_id, budgetId: id.value, was: 'in' })
    }
  } catch (e) {
    actionError.value = `Could not change how the transaction counts. ${messageOf(e)}`
  }
  if (!pressedInRow) return
  await nextTick()
  // A row that moved (counted in from the kept-out list) took the focus with it: it goes to the
  // row where it landed, or else the list's heading, never the page.
  if (document.activeElement !== null && document.activeElement !== document.body) return
  const landed = page.value?.querySelector<HTMLElement>(
    `li[data-id="${row.transaction_id}"][data-part-index="${row.part}"] [data-row-button]`,
  )
  ;(landed ?? document.getElementById('budget-rows-heading'))?.focus()
}

const countInVisible = ref(false)
const spreadVisible = ref(false)
const spreadRow = ref<CountedRow | null>(null)
/** The budget's periods in a range: what tells a row with a later period from one without. */
function periodsOf(from: string, to: string) {
  return store.periodsOf(id.value, from, to)
}

/** The purchases that have a live spread in this budget: their rows offer "Redo the spread…". */
const spreadIds = computed(
  () =>
    new Set(
      store.moves
        .filter((m) => m.to_budget_id === id.value && m.spread_of !== null)
        .map((m) => m.spread_of!),
    ),
)

function openSpread(row: CountedRow) {
  spreadRow.value = row
  spreadVisible.value = true
}

// The transaction dialog, kept in the URL as on the Transactions page (`?edit=<id>`).
const page = useTemplateRef<HTMLElement>('page')
const dialog = useTemplateRef<InstanceType<typeof TransactionDialog>>('dialog')
const { dialogTarget, openRow, closeDialog, onDialogKind } = useDialogOpeners({
  dialog: () => dialog.value,
  list: () => page.value,
  scroller: () => page.value?.closest('main') ?? null,
  panelOpen: () => false,
  newKey: false,
  rewritten: () => Promise.resolve(),
})

// --- Moves ------------------------------------------------------------------------------------

const moveRows = computed(() => {
  const s = shown.value
  if (s === null) return []
  const dropped = new Set(store.result?.dropped_moves ?? [])
  const sideLabel = (bid: ShortId, d: string) => {
    const p = store.periodsOf(bid, d, d)[0]
    return `${budgetName(bid)}, ${p === undefined ? day(d) : label(p)}`
  }
  return movesOfPeriod(store.moves, id.value, s.period, sideLabel, dropped).map((row) => {
    const incoming = movesIntoPeriod(row.move, id.value, s.period)
    // An open-ended period holds a move from its day on this side: one dated after the date shown is not in yet.
    const onDay = incoming ? row.move.to_date : row.move.from_date
    const later = s.period.end === null && onDay !== null && onDay > store.shownDate
    return { row, incoming, landsOn: later ? onDay : null }
  })
})

const moveVisible = ref(false)
const editingMove = ref<BudgetMove | null>(null)
function openMove(move: BudgetMove | null) {
  editingMove.value = move
  moveVisible.value = true
}

async function removeMove(move: BudgetMove) {
  actionError.value = null
  try {
    await store.removeMoves([move.id])
  } catch (e) {
    actionError.value = `Could not remove the move. ${messageOf(e)}`
    return
  }
  offerUndo({ kind: 'moves', ids: [move.id] })
}

// --- Undo (design §9): a removed move, a deleted transaction, an archive… -------------------

type Undoable =
  | { kind: 'moves'; ids: UUID[] }
  | { kind: 'transaction'; id: UUID }
  | { kind: 'start'; id: UUID }
  | { kind: 'force'; transactionId: UUID; budgetId: ShortId; was: 'in' }
  | { kind: 'archive'; undo: ArchiveUndo }
  | { kind: 'unarchive'; undo: ArchiveUndo }
const UNDO_SECONDS = 10
const undoable = ref<Undoable | null>(null)
const undoError = ref<string | null>(null)
const undoAttempts = ref(0)
let undoing = false
const undoKey = computed(() => {
  const u = undoable.value
  return u === null
    ? ''
    : u.kind === 'moves'
      ? u.ids.join()
      : u.kind === 'force'
        ? `force:${u.transactionId}`
        : u.kind === 'archive' || u.kind === 'unarchive'
          ? `${u.kind}:${u.undo.budgetId}`
          : u.id
})
const UNDO_TEXT: Record<Undoable['kind'], string> = {
  moves: 'Move removed',
  transaction: 'Transaction deleted',
  start: 'New period started',
  force: 'Back to the rule',
  archive: 'Budget archived',
  unarchive: 'Budget unarchived',
}
const undoText = computed(() => (undoable.value === null ? '' : UNDO_TEXT[undoable.value.kind]))

function offerUndo(u: Undoable) {
  undoable.value = u
  undoError.value = null
  undoAttempts.value = 0
}
function onUndoExpired() {
  if (!undoing) undoable.value = null
}
async function undo() {
  const u = undoable.value
  if (u === null || undoing) return
  undoing = true
  try {
    if (u.kind === 'moves') await store.restoreMoves(u.ids)
    else if (u.kind === 'start') await store.removeStart(u.id)
    else if (u.kind === 'force') await store.force(u.budgetId, u.transactionId, u.was)
    else if (u.kind === 'archive' || u.kind === 'unarchive') await store.undoArchive(u.undo)
    else await transactionsStore.restore(u.id)
  } catch (e) {
    if (undoable.value === u) {
      undoError.value = `Could not undo. ${messageOf(e)}`
      undoAttempts.value++
    }
    return
  } finally {
    undoing = false
  }
  if (undoable.value === u) {
    undoable.value = null
    undoError.value = null
  }
}

// --- History ------------------------------------------------------------------------------------

/**
 * The budget's settings changes, archives and unarchives included, oldest first, each once, on
 * the day it applies: where the engine and `upcomingChanges` place it (a change a restart moved
 * shows where it lands), never a second reckoning of the day.
 */
const changes = computed(() =>
  settingsChanges(
    store.versionsAsListed(id.value).map((v) => ({ from: v.from, settings: v.value })),
    names,
    (pid) => store.periods.find((p) => p.id === pid)?.name ?? 'a deleted period',
  ),
)

/** A part of how money came into or left an envelope's period, signed, in its currency. */
interface HeldFlow {
  label: string
  value: number
}

type HistoryItem =
  | {
      kind: 'period'
      view: BudgetPeriodView
      limit: PeriodLimit | null
      verdict: ReturnType<typeof verdictParts>
      /** An envelope's period (it counts nothing): how money came and went, as its page lists it; null otherwise. */
      held: HeldFlow[] | null
    }
  | {
      kind: 'change'
      change: SettingsChange
      /** Listed at the top, as still to come after the period shown. */
      upcoming: boolean
      /** Its day is after today: "(scheduled)". */
      scheduled: boolean
    }

/** How money came into and left an envelope's period: the parts that are not 0, in the page's order. */
function heldFlows(p: BudgetPeriodView): HeldFlow[] {
  const l = p.ledger
  return [
    { label: 'Pile at the start', value: l.pile_at_start },
    { label: 'Moves in', value: l.moves_in },
    { label: 'Moves out', value: -l.moves_out },
    { label: 'Carried in', value: l.carried_in },
    ...l.sent.map((s) => ({
      label: `Carried out to ${budgetName(s.budget_id)}`,
      value: -s.amount,
    })),
  ].filter((f) => f.value !== 0)
}

/**
 * The day after which a settings change is still to come: the later of today and the shown period's
 * end (the date shown, if it has none). A change that already happened is history, not a plan.
 */
const upcomingAfter = computed(() => {
  const end = shown.value?.period.end ?? store.shownDate
  return end > today.value ? end : today.value
})
/** The later limit changes, for the notes under the limit. */
const laterLimitNotes = computed(() =>
  store
    .upcomingChanges(id.value, upcomingAfter.value)
    .filter((c) => c.field === 'limit')
    .map((c) => laterChangeNote(c, today.value)),
)

/**
 * The closed periods and the settings changes, newest first: at the top, every change still to
 * come after the period shown (an archive and an unarchive too); then each change right after
 * the period that holds its day, so next to the period it started; one in no period listed (the
 * one shown, or one between it and the closed ones) in its place by date. Changes after the
 * period shown that already happened, and before the oldest period listed while there are more
 * to show, are left out. A change on a day after today is "(scheduled)" wherever it is listed.
 */
const history = computed<HistoryItem[]>(() => {
  const v = view.value
  if (v === undefined) return []
  const closed = v.history
  const upTo = shown.value?.period.end ?? store.shownDate
  const more = closed.length === store.historyLength
  const oldest = closed[closed.length - 1]?.period.start ?? null
  const item = (change: SettingsChange, upcoming: boolean): HistoryItem => ({
    kind: 'change',
    change,
    upcoming,
    scheduled: change.from > today.value,
  })
  const pending = changes.value
    .filter((c) => c.from <= upTo && !(more && oldest !== null && c.from < oldest))
    .reverse()
  const items: HistoryItem[] = []
  for (const p of closed) {
    // What changed after this period ended: its own changes and newer ones come above it.
    while (pending.length > 0 && pending[0]!.from > (p.period.end ?? p.period.start)) {
      items.push(item(pending.shift()!, false))
    }
    items.push({
      kind: 'period',
      view: p,
      limit: periodLimit(p),
      verdict: verdictParts(p, today.value, layout.budgetThresholds, 'history'),
      held: p.settings.flow === 'nothing' ? heldFlows(p) : null,
    })
  }
  for (const change of pending) items.push(item(change, false))
  const upcoming = changes.value.filter((c) => c.from > upcomingAfter.value).reverse()
  return [...upcoming.map((change) => item(change, true)), ...items]
})
const historyCount = computed(() => view.value?.history.length ?? 0)
const hasMoreHistory = computed(() => historyCount.value === store.historyLength)

/**
 * Shows 12 more closed periods. The last time it takes its own button away, so the focus goes to
 * the first period it showed (its dates' link), or to the heading when it showed none.
 */
async function showMoreHistory() {
  const before = historyCount.value
  store.historyLength += HISTORY_STEP
  await nextTick()
  if (hasMoreHistory.value) return
  const rows = page.value?.querySelectorAll<HTMLElement>('li[data-history]')
  const first = rows?.[before]?.querySelector<HTMLElement>('button')
  ;(first ?? document.getElementById('budget-history-heading'))?.focus()
}

/** The History table's column heads: the words follow the budget as it is now. */
const historyHeads = computed(() => {
  const l = numberLabels(settings.value, true)
  return { limit: l.limit, spent: l.soFar }
})
/** A row's own words (its phone prefixes): its period's settings, which may differ from today's. */
const rowLabels = (view: BudgetPeriodView) => numberLabels(view.settings, true)
/** The column heads name a counting period's cells: an envelope's rows name what they hold themselves. */
const historyHasColumns = computed(() =>
  history.value.some((item) => item.kind === 'period' && item.held === null),
)
/** A phone row's "·" before each of its items (`md:hidden`); the row's clip hides a line's first. */
const SEPARATOR = 'inline-block w-5 text-center md:hidden'

// --- Actions ----------------------------------------------------------------------------------

const editVisible = ref(false)
const startVisible = ref(false)
const archiveVisible = ref(false)
/** The named period the budget is on today: what "Start a new period" restarts, whatever period is shown. */
const periodToday = computed(() => store.settingsAt(id.value)?.period_id ?? null)
/**
 * "Start a new period" is offered only on a date one of the budget's periods holds: a one-off
 * opened outside its one period (shown clamped into it) or a date it does not count has none.
 * Never for a one-off period on the date shown (the store's `isOneOff`): a date range or a
 * journey has its own dates, changed in the period, and the store refuses a start in it.
 */
const startOffered = computed(
  () =>
    periodToday.value !== null &&
    !archived.value &&
    shown.value !== null &&
    countsOnlyText.value === null &&
    !store.isOneOff(periodToday.value, store.shownDate),
)

async function setHidden(hidden: boolean) {
  actionError.value = null
  try {
    await (hidden ? store.hide(id.value) : store.unhide(id.value))
  } catch (e) {
    actionError.value = `Could not ${hidden ? 'hide' : 'unhide'} the budget. ${messageOf(e)}`
  }
}

/** The Budgets page keeps the date this page was asked for. */
const backQuery = computed(() => {
  const day = dayFromQuery()
  return day === null ? {} : { date: day }
})

const ICON_ONLY_ON_PHONE = { label: { class: 'hidden md:inline' } }
</script>

<template>
  <Card>
    <template #title>
      <!-- The date asked for in this page's URL, not the shown one (which a one-off budget clamps). -->
      <Button
        as="router-link"
        :to="{ path: '/budgets', query: backQuery }"
        label="Budgets"
        icon="pi pi-chevron-left"
        link
        size="small"
        aria-label="Back to Budgets"
        class="mb-1 !px-0"
      />
      <div class="flex flex-wrap items-center gap-2">
        <IconBadge v-if="look" :icon="look.icon" :colour="look.colour" :fallback="look.fallback" />
        <!-- Always shown: on a phone the top bar names only the route ("Budget"), not which one. -->
        <h1>{{ budget?.name ?? 'Budget' }}</h1>
        <div v-if="budget" class="ml-auto flex flex-wrap gap-2">
          <Button
            label="Edit"
            icon="pi pi-pencil"
            severity="secondary"
            outlined
            size="small"
            :aria-label="`Edit ${budget.name}`"
            :pt="ICON_ONLY_ON_PHONE"
            @click="editVisible = true"
          />
          <Button
            label="Move money"
            icon="pi pi-arrow-right-arrow-left"
            severity="secondary"
            outlined
            size="small"
            :aria-label="`Move money from ${budget.name}`"
            :pt="ICON_ONLY_ON_PHONE"
            @click="openMove(null)"
          />
          <Button
            v-if="startOffered"
            label="Start a new period"
            icon="pi pi-step-forward"
            severity="secondary"
            outlined
            size="small"
            :aria-label="`Start a new period for ${budget.name}`"
            :pt="ICON_ONLY_ON_PHONE"
            @click="startVisible = true"
          />
          <Button
            v-if="onTodaysPeriod"
            :label="archived ? 'Unarchive' : 'Archive'"
            :icon="archived ? 'pi pi-replay' : 'pi pi-inbox'"
            severity="secondary"
            outlined
            size="small"
            :aria-label="`${archived ? 'Unarchive' : 'Archive'} ${budget.name}`"
            :pt="ICON_ONLY_ON_PHONE"
            @click="archiveVisible = true"
          />
          <Button
            v-if="archived"
            :label="budget.hidden_at_utc ? 'Unhide' : 'Hide'"
            :icon="budget.hidden_at_utc ? 'pi pi-eye' : 'pi pi-eye-slash'"
            severity="secondary"
            outlined
            size="small"
            :aria-label="`${budget.hidden_at_utc ? 'Unhide' : 'Hide'} ${budget.name}`"
            :pt="ICON_ONLY_ON_PHONE"
            @click="setHidden(!budget.hidden_at_utc)"
          />
        </div>
      </div>
    </template>

    <template #content>
      <Message v-if="loadError" severity="error" :closable="false">{{ loadError }}</Message>
      <p v-else-if="!store.loaded" :class="MUTED">Loading the budget…</p>
      <p v-else-if="!view" :class="MUTED">This budget is not there.</p>
      <div v-else ref="page" class="flex flex-col gap-6" data-budget-page>
        <Message v-if="archivedText" severity="secondary" :closable="false" data-archived>
          {{ archivedText }}
        </Message>
        <Message v-if="bannerShown" severity="info" :closable="false" data-banner>
          <div class="flex flex-wrap items-center gap-2">
            <span>{{ bannerText }}</span>
            <Button
              label="Back to today"
              icon="pi pi-replay"
              severity="secondary"
              size="small"
              text
              @click="showDay(today)"
            />
          </div>
        </Message>
        <Message v-if="actionError" severity="error" :closable="false">{{ actionError }}</Message>

        <div class="flex flex-col gap-1">
          <div class="flex items-center gap-2">
            <Button
              v-if="!oneOff"
              icon="pi pi-chevron-left"
              :label="targetName(periodBefore, 'Previous period')"
              severity="secondary"
              text
              size="small"
              :aria-label="targetAria(periodBefore, 'Previous period')"
              :disabled="!hasPrevious"
              :pt="ICON_ONLY_ON_PHONE"
              @click="previousPeriod"
            />
            <span class="flex-1 text-center font-medium">
              <span
                v-if="shown"
                :class="shown.period.estimated ? DERIVED_CLASS : undefined"
                :title="shown.period.estimated ? ESTIMATED : undefined"
                data-period-label
                >{{ label(shown.period) }}</span
              >
              <span v-else data-no-period>{{ noPeriodText }}</span>
            </span>
            <Button
              v-if="!oneOff && (hasNext || !shown)"
              icon="pi pi-chevron-right"
              icon-pos="right"
              :label="targetName(periodAfter, 'Next period')"
              severity="secondary"
              text
              size="small"
              :aria-label="targetAria(periodAfter, 'Next period')"
              :disabled="!hasNext"
              :pt="ICON_ONLY_ON_PHONE"
              @click="nextPeriod"
            />
          </div>
          <p v-if="endedLine" class="text-center text-sm" :class="MUTED" data-ended>
            {{ endedLine }}
          </p>
          <p v-if="countsOnlyText" class="text-center text-sm" :class="MUTED" data-only>
            {{ countsOnlyText }}
          </p>
          <p v-if="ruleText" class="text-center text-sm" :class="MUTED" data-rule>
            {{ ruleText }}
          </p>
        </div>

        <section
          v-if="shown && numbers"
          class="flex flex-col items-center gap-6 md:flex-row md:items-start"
          aria-label="This period"
        >
          <!-- The verdict and the ticks' hint sit beside the gauge, never in it: its role=img would hide them. -->
          <div
            v-if="!envelope && layout.budgetPageGauge === 'dial'"
            class="relative shrink-0"
            data-dial
          >
            <BudgetGauge :view="shown" look="dial" :today="today" size="page" />
            <!-- px-12: the text keeps to the square inside the ring, off its stroke. -->
            <div
              class="pointer-events-none absolute inset-0 flex items-center justify-center px-12"
            >
              <BudgetVerdict
                :view="shown"
                :today="today"
                :mode="closed ? 'history' : 'page'"
                compact
              />
            </div>
            <InfoHint label="About the ticks" :text="TICKS_HINT" class="absolute top-0 right-0" />
          </div>
          <div
            v-if="!envelope && layout.budgetPageGauge === 'bar'"
            class="flex w-full flex-col gap-2 md:w-80"
          >
            <div class="flex items-start justify-between gap-2">
              <BudgetVerdict :view="shown" :today="today" :mode="closed ? 'history' : 'page'" />
              <InfoHint label="About the ticks" :text="TICKS_HINT" />
            </div>
            <BudgetGauge :view="shown" look="bar" :today="today" size="page" class="w-full" />
          </div>
          <dl class="grid w-full grid-cols-[auto_1fr] gap-x-4 gap-y-1 md:w-auto">
            <template v-if="!envelope">
              <div class="contents" data-number="spent">
                <dt :class="MUTED">{{ labels.soFar }}</dt>
                <dd><TotalText :total="shown.spent" :currency="currency" /></dd>
              </div>
              <div v-if="!closed" class="contents" data-number="booked">
                <dt :class="MUTED">{{ labels.later }}</dt>
                <dd><TotalText :total="shown.booked" :currency="currency" /></dd>
              </div>
              <div v-if="!closed" class="contents" data-number="by-end">
                <dt :class="MUTED">By the end</dt>
                <dd><TotalText :total="shown.by_end" :currency="currency" /></dd>
              </div>
            </template>
            <div class="contents" :data-number="envelope ? 'holds' : 'allotted'">
              <dt :class="MUTED">{{ envelope ? 'Holds' : labels.allotted }}</dt>
              <dd>
                <AvailableText
                  :value="shown.ledger.available"
                  :currency="currency"
                  :missing="shown.available_missing_rates"
                  :derived="projectedTo"
                  :data-holds="envelope ? '' : undefined"
                />
              </dd>
              <dd class="col-start-2 text-sm" :class="MUTED">
                <ul class="flex flex-col">
                  <li v-if="!envelope" data-number="limit">
                    {{ labels.limit }}
                    <span
                      v-if="shownLimit"
                      class="tabular-nums"
                      :class="shownLimit.prorated ? DERIVED_CLASS : undefined"
                      :title="shownLimit.prorated ?? undefined"
                      data-limit
                      ><MoneyText :amount="money(shownLimit.value)"
                    /></span>
                    <template v-else>none</template>
                  </li>
                  <template v-if="!envelope">
                    <li
                      v-for="(note, i) in laterLimitNotes"
                      :key="i"
                      class="text-xs"
                      data-later-change
                    >
                      <template v-for="(part, j) in note" :key="j"
                        ><template v-if="typeof part === 'string'">{{ part }}</template
                        ><MoneyText v-else :amount="part"
                      /></template>
                    </li>
                  </template>
                  <li
                    v-if="!envelope || shown.ledger.pile_at_start !== 0"
                    data-number="pile-at-start"
                  >
                    Pile at the start
                    <span
                      class="tabular-nums"
                      :class="future ? DERIVED_CLASS : undefined"
                      :title="future ? PROJECTED : undefined"
                      data-pile
                      ><MoneyText :amount="money(shown.ledger.pile_at_start)"
                    /></span>
                  </li>
                  <li v-if="shown.ledger.moves_in !== 0" data-number="moves-in">
                    Moves in
                    <MoneyText :amount="money(shown.ledger.moves_in)" class="tabular-nums" />
                  </li>
                  <li v-if="shown.ledger.moves_out !== 0" data-number="moves-out">
                    Moves out
                    <MoneyText :amount="money(-shown.ledger.moves_out)" class="tabular-nums" />
                  </li>
                  <li v-if="shown.ledger.carried_in !== 0" data-number="carried-in">
                    Carried in
                    <!-- Past today a carry is projected: as the pile in a later period, as what it holds in an open-ended one. -->
                    <span
                      class="tabular-nums"
                      :class="projectedTo || future ? DERIVED_CLASS : undefined"
                      :title="projectedTo ?? (future ? PROJECTED : undefined)"
                      data-carried
                      ><MoneyText :amount="money(shown.ledger.carried_in)"
                    /></span>
                  </li>
                  <template v-if="envelope">
                    <li
                      v-for="(sent, i) in shown.ledger.sent"
                      :key="`${sent.budget_id}:${i}`"
                      data-number="carried-out"
                    >
                      Carried out to {{ budgetName(sent.budget_id) }}
                      <MoneyText :amount="money(-sent.amount)" class="tabular-nums" />
                    </li>
                  </template>
                </ul>
              </dd>
            </div>
            <div
              v-if="
                !envelope && !closed && (numbers.pace !== null || shown.settings.pace === 'off')
              "
              class="contents"
              data-number="pace"
            >
              <dt :class="MUTED">Pace</dt>
              <dd class="tabular-nums">
                <MoneyText v-if="numbers.pace !== null" :amount="money(numbers.pace)" />
                <template v-else>off</template>
              </dd>
            </div>
            <div
              v-if="
                !envelope &&
                !closed &&
                showsLeftPerDay(shown.settings) &&
                numbers.left_per_day !== null
              "
              class="contents"
              data-number="left-per-day"
            >
              <dt :class="MUTED">Left per day</dt>
              <dd class="tabular-nums"><MoneyText :amount="money(numbers.left_per_day)" /></dd>
            </div>
            <div v-if="!envelope && view.previous" class="contents" data-number="last-period">
              <dt :class="MUTED">Last period</dt>
              <dd>
                <TotalText
                  :total="view.previous.by_end"
                  :currency="view.previous.settings.currency"
                />
                of
                <AvailableText
                  :value="view.previous.ledger.available"
                  :currency="view.previous.settings.currency"
                  :missing="view.previous.available_missing_rates"
                />
                <span class="text-sm" :class="MUTED"> ({{ label(view.previous.period) }})</span>
              </dd>
            </div>
            <div v-if="!envelope && shownFullness" class="contents" data-number="fullness">
              <dt :class="MUTED">Fullness</dt>
              <dd class="tabular-nums">{{ shownFullness }}</dd>
            </div>
          </dl>
        </section>

        <div
          v-if="view.also_counted_in.length > 0 || view.kept_out_by.length > 0"
          class="flex flex-col gap-1 text-sm"
        >
          <p v-if="view.also_counted_in.length > 0" data-also-counted>
            Also counted in:
            <template v-for="(a, i) in view.also_counted_in" :key="a.budget_id"
              >{{ i > 0 ? ', ' : '' }}{{ budgetName(a.budget_id) }}
              <TotalText :total="a.total" :currency="currency"
            /></template>
          </p>
          <div v-for="k in view.kept_out_by" :key="k.group_id" data-kept-out>
            <div class="flex flex-wrap items-center gap-x-1">
              <!-- The total stands outside the Button: Hide amounts' reveal is a Button too. -->
              <Button
                type="button"
                severity="secondary"
                text
                size="small"
                :aria-expanded="keptOutOpen.has(k.group_id)"
                :aria-controls="`kept-out-${k.group_id}`"
                @click="toggleKeptOut(k.group_id)"
              >
                <span
                  :class="
                    keptOutOpen.has(k.group_id) ? 'pi pi-chevron-down' : 'pi pi-chevron-right'
                  "
                  aria-hidden="true"
                />
                <span>Kept out by {{ groupName(k.group_id) }}:</span>
              </Button>
              {{ ' ' }}
              <TotalText :total="k.total" :currency="currency" />
            </div>
            <div
              v-if="keptOutOpen.has(k.group_id)"
              :id="`kept-out-${k.group_id}`"
              class="mt-1 text-base"
            >
              <CountedRowList
                :rows="keptOutRows(k.group_id)"
                :currency="currency"
                :periods-of="periodsOf"
                :today="today"
                :now="now"
                :device-zone="deviceZone"
                :table-for="tableFor"
                :order="rowOrder"
                :id-prefix="`kept-${k.group_id}`"
                :spread-ids="spreadIds"
                @open="openRow"
                @force="force"
                @spread="openSpread"
              />
            </div>
          </div>
        </div>

        <section
          v-if="shown && !envelope"
          class="flex flex-col gap-2"
          aria-labelledby="budget-rows-heading"
        >
          <div class="flex flex-wrap items-center gap-2">
            <h2 id="budget-rows-heading" class="text-lg font-semibold" tabindex="-1">
              Transactions
            </h2>
            <Button
              class="ml-auto"
              label="Count a transaction in…"
              icon="pi pi-plus-circle"
              severity="secondary"
              text
              size="small"
              :aria-label="`Count a transaction in ${budget?.name ?? 'this budget'}…`"
              :pt="ICON_ONLY_ON_PHONE"
              @click="countInVisible = true"
            />
          </div>
          <div v-if="rows.length > 0">
            <CountedRowList
              :rows="rows"
              :currency="currency"
              :periods-of="periodsOf"
              :today="today"
              :now="now"
              :device-zone="deviceZone"
              :table-for="tableFor"
              :order="rowOrder"
              id-prefix="counted"
              :spread-ids="spreadIds"
              @open="openRow"
              @force="force"
              @spread="openSpread"
            />
          </div>
          <p v-else class="text-sm" :class="MUTED">Nothing counts in this period yet.</p>
        </section>

        <section
          v-if="moveRows.length > 0 || (shown && envelope)"
          class="flex flex-col gap-2"
          aria-labelledby="budget-moves-heading"
        >
          <h2 id="budget-moves-heading" class="text-lg font-semibold">Moves</h2>
          <ul
            v-if="moveRows.length > 0"
            class="flex flex-col divide-y divide-gray-100 dark:divide-gray-800"
          >
            <MoveRowItem
              v-for="m in moveRows"
              :key="m.row.move.id"
              :row="m.row"
              :incoming="m.incoming"
              :lands-on="m.landsOn"
              :today="today"
              @edit="openMove(m.row.move)"
              @remove="removeMove(m.row.move)"
            />
          </ul>
          <p v-else class="text-sm" :class="MUTED">No moves yet.</p>
        </section>

        <section class="flex flex-col gap-2" aria-labelledby="budget-history-heading">
          <h2 id="budget-history-heading" tabindex="-1" class="text-lg font-semibold">History</h2>
          <ol
            v-if="history.length > 0"
            class="grid grid-cols-1 md:grid-cols-[minmax(12rem,auto)_auto_auto_auto] md:justify-start md:gap-x-6"
          >
            <li
              v-if="historyHasColumns"
              class="sr-only md:not-sr-only md:col-span-full md:grid md:grid-cols-subgrid md:border-b md:border-gray-200 md:pb-1 md:dark:border-gray-700"
              :class="MUTED"
              data-history-header
            >
              <span class="text-xs font-medium uppercase">Period</span>
              <span class="text-xs font-medium uppercase">{{ historyHeads.limit }}</span>
              <span class="text-xs font-medium uppercase">{{ historyHeads.spent }}</span>
              <span class="text-xs font-medium uppercase">Verdict</span>
            </li>
            <template
              v-for="item in history"
              :key="
                item.kind === 'period'
                  ? `period:${item.view.period.start}`
                  : `${item.upcoming ? 'upcoming' : 'change'}:${item.change.from}`
              "
            >
              <li
                v-if="item.kind === 'period'"
                class="flex flex-wrap items-center gap-x-2 gap-y-0 border-b border-gray-100 py-2 md:col-span-full md:grid md:grid-cols-subgrid md:gap-x-6 dark:border-gray-800"
                :data-history="item.view.period.start"
              >
                <Button
                  :label="label(item.view.period)"
                  link
                  size="small"
                  class="basis-full justify-start! p-0! md:basis-auto"
                  :aria-label="`Show ${label(item.view.period)}`"
                  @click="showDay(item.view.period.start)"
                />
                <!-- An envelope counts nothing: what it held at the end, and how money came and went. -->
                <template v-if="item.held">
                  <span class="text-sm md:col-span-3 md:flex md:gap-x-6">
                    <span data-held>
                      Held
                      <AvailableText
                        :value="item.view.ledger.available"
                        :currency="item.view.settings.currency"
                        :missing="item.view.available_missing_rates"
                      />
                    </span>
                    <span
                      v-if="item.held.length > 0"
                      class="text-sm"
                      :class="MUTED"
                      data-held-flows
                    >
                      <template v-for="(f, i) in item.held" :key="f.label"
                        >{{ i > 0 ? ' · ' : '' }}{{ f.label }}
                        <MoneyText
                          :amount="{ value: f.value, currency: item.view.settings.currency }"
                          class="tabular-nums"
                      /></template>
                    </span>
                  </span>
                </template>
                <!-- Below md one line that wraps: each item leads with its "·", and the line starts a
                     separator's width left of its clip, so a line's first "·" never shows. -->
                <span v-else class="basis-full overflow-x-clip md:contents">
                  <span class="-ml-5 flex flex-wrap items-baseline md:contents">
                    <span class="text-sm" :class="MUTED">
                      <span :class="SEPARATOR" aria-hidden="true">·</span>
                      <span class="md:hidden">{{ `${rowLabels(item.view).limit} ` }}</span>
                      <span
                        v-if="item.limit"
                        :class="item.limit.prorated ? DERIVED_CLASS : undefined"
                        :title="item.limit.prorated ?? undefined"
                        data-limit
                        ><MoneyText
                          :amount="{
                            value: item.limit.value,
                            currency: item.view.settings.currency,
                          }"
                      /></span>
                      <template v-else>none</template>
                    </span>
                    <span class="text-sm">
                      <span :class="[SEPARATOR, MUTED]" aria-hidden="true">·</span>
                      <span class="md:hidden">{{ `${rowLabels(item.view).soFar} ` }}</span>
                      <TotalText
                        :total="item.view.by_end"
                        :currency="item.view.settings.currency"
                      />
                    </span>
                    <span class="text-sm">
                      <span :class="[SEPARATOR, MUTED]" aria-hidden="true">·</span>
                      <span
                        class="font-medium tabular-nums"
                        :class="item.verdict.toneClass"
                        data-verdict
                      >
                        <template v-for="(part, i) in item.verdict.parts" :key="i">
                          <template v-if="typeof part === 'string'">{{ part }}</template>
                          <MoneyText v-else :amount="part" />
                        </template>
                      </span>
                    </span>
                  </span>
                </span>
              </li>
              <li
                v-else
                class="border-b border-gray-100 py-2 text-sm md:col-span-full dark:border-gray-800"
                :class="MUTED"
                :data-change="item.upcoming ? undefined : item.change.from"
                :data-upcoming="item.upcoming ? item.change.from : undefined"
              >
                From {{ day(item.change.from) }}:
                <template v-for="(line, i) in item.change.lines" :key="i"
                  >{{ i > 0 ? '; ' : ''
                  }}<template v-if="typeof line === 'string'">{{ line }}</template
                  ><template v-else
                    >Limit <MoneyText v-if="line.from" :amount="line.from" /><template v-else
                      >none</template
                    >
                    →
                    <MoneyText v-if="line.to" :amount="line.to" /><template v-else
                      >none</template
                    ></template
                  ></template
                ><template v-if="item.scheduled"> (scheduled)</template>
              </li>
            </template>
          </ol>
          <p v-else class="text-sm" :class="MUTED">No closed periods before this one.</p>
          <Button
            v-if="hasMoreHistory"
            class="self-start"
            label="Show 12 more"
            icon="pi pi-angle-down"
            severity="secondary"
            text
            size="small"
            @click="showMoreHistory"
          />
        </section>
      </div>

      <div class="pointer-events-none sticky bottom-4 z-10 mt-4 flex" data-undo-corner>
        <UndoToast
          v-if="undoable"
          :key="undoKey"
          :text="undoError ?? undoText"
          :seconds="UNDO_SECONDS"
          :attempt="undoAttempts"
          @undo="undo"
          @expire="onUndoExpired"
        />
      </div>

      <template v-if="budget">
        <BudgetEditDialog
          v-model:visible="editVisible"
          :budget="budget"
          @archived="offerUndo({ kind: 'archive', undo: $event })"
        />
        <MoveDialog
          v-model:visible="moveVisible"
          :move="editingMove"
          :budget-id="id"
          :day="store.shownDate"
          @removed="offerUndo({ kind: 'moves', ids: [$event] })"
        />
        <SpreadDialog
          v-if="spreadRow"
          v-model:visible="spreadVisible"
          :budget-id="id"
          :row="spreadRow"
        />
        <PeriodStartDialog
          v-if="periodToday !== null"
          v-model:visible="startVisible"
          :budget="budget"
          :period-id="periodToday"
          @done="offerUndo({ kind: 'start', id: $event.id })"
        />
        <CountInDialog v-model:visible="countInVisible" :budget-id="id" />
        <ArchiveChoiceDialog
          v-model:visible="archiveVisible"
          :budget="budget"
          :mode="archived ? 'unarchive' : 'archive'"
          @done="offerUndo({ kind: archived ? 'archive' : 'unarchive', undo: $event })"
        />
      </template>
      <TransactionDialog
        ref="dialog"
        :target="dialogTarget"
        :list-account-id="null"
        @close="closeDialog"
        @deleted="offerUndo({ kind: 'transaction', id: $event })"
        @kind="onDialogKind"
      />
    </template>
  </Card>
</template>
