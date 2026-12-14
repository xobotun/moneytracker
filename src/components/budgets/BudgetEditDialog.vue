<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import InputText from 'primevue/inputtext'
import Message from 'primevue/message'
import MultiSelect from 'primevue/multiselect'
import RadioButton from 'primevue/radiobutton'
import Select from 'primevue/select'
import ToggleSwitch from 'primevue/toggleswitch'
import CurrencyInput from '@/components/CurrencyInput.vue'
import DateInput from '@/components/DateInput.vue'
import InfoHint from '@/components/InfoHint.vue'
import MoneyText from '@/components/MoneyText.vue'
import IconBadge from '@/components/icons/IconBadge.vue'
import LookFields from '@/components/LookFields.vue'
import { currenciesByUse } from '@/components/accounts/accountForm'
import { DERIVED_CLASS } from '@/components/derived'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Icon } from '@/icons/types'
import { currencyCodeError, normaliseCurrencyCode } from '@/format/currency'
import { isCalendarDate } from '@/money/dates'
import type { CountedFlow } from '@/aggregation/types'
import type { LimitSuggestion, RulePreview } from '@/budgets/engine'
import type { BudgetCreateInput } from '@/budgets/repository'
import type { BudgetImpact } from '@/budgets/tagHistory'
import type { Budget, BudgetPeriod, BudgetSettings, PeriodRange } from '@/budgets/types'
import { sameValue, type ChangeScope } from '@/budgets/versions'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore, type ArchiveUndo, type BudgetEdit } from '@/stores/budgets'
import { useLayoutStore } from '@/stores/layout'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { useTagsStore } from '@/stores/tags'
import { amountInputText } from '@/transactions/entryInput'
import ArchiveChoiceDialog from './ArchiveChoiceDialog.vue'
import CarryOverFields from './CarryOverFields.vue'
import ChangeScopeDialog from './ChangeScopeDialog.vue'
import PeriodEditDialog from './PeriodEditDialog.vue'
import RewriteHistoryField, { rewriteTyped } from './RewriteHistoryField.vue'
import FooterQuestion from '@/components/FooterQuestion.vue'
import FormRefusal from '@/components/FormRefusal.vue'
import { useDiscardGuard } from '@/components/useDiscardGuard'
import { STICKY_FOOTER, INVALID_RING, firstRefused, revealRefusal } from '@/components/refusedSave'
import RuleEditor from './RuleEditor.vue'
import { differences, type ChangeLine } from './budgetPage'
import { useRuleNames } from './ruleText'
import { useCloseOnEscape } from './closeOnEscape'
import TotalText from './TotalText.vue'
import { missingRateNote } from './gaugeModel'
import { budgetLook } from './budgetLook'
import {
  CALENDAR_MONTH,
  CALENDAR_MONTH_NAME,
  calendarMonthAt,
  draftFromBudget,
  groupOf,
  laterChangeNote,
  limitKindOf,
  newBudgetDraft,
  newBudgetStart,
  defaultPeriod,
  placeInGroup,
  settingsFromDraft,
  settingsPatch,
  settingsShown,
  validateBudgetDraft,
  type BudgetDraft,
  type BudgetDraftErrors,
  type NotePart,
  type PeriodChoice,
} from './budgetForm'

/**
 * The budget form (design §10.3): edits `budget`, or makes a new one when it
 * is null. A simple budget needs a name, a condition and a limit; the rest
 * starts at its default, under "More". Name, colour and icon save as they
 * are; a change to anything kept per period asks which periods it applies
 * to (§7, ChangeScopeDialog), counted from the period on screen, and saves
 * only the settings changed (data design §2): a later change of the same
 * setting still wins from its day, and the pop-up names it. A new
 * budget goes into its group from the period holding today, and asks the
 * same when its start was set earlier (§5); so does a start moved earlier
 * than its place may follow unasked, for a budget in a group then (call 51).
 * Whatever the save, a choice that would change a closed period of any
 * budget (the store's `pastChangeOf`) lists those periods and saves only
 * once "rewrite history" is typed (BUDGET-05.9): in the scope pop-up, or,
 * for a save it does not ask, in a confirmation of its own. A refusal
 * shows in the footer and the form stays open with what was typed. An
 * archived budget keeps its settings: only its name, look and start change.
 */
const props = defineProps<{ budget: Budget | null }>()
const visible = defineModel<boolean>('visible', { required: true })
const emit = defineEmits<{ saved: [id: ShortId]; archived: [undo: ArchiveUndo] }>()

const store = useBudgetsStore()
const tags = useTagsStore()
const accounts = useAccountsStore()
const money = useMoneySettingsStore()
const layout = useLayoutStore()

/** Stands for the Calendar month a save makes, while telling what changed. */
const MADE_ON_SAVE = '(made on save)' as ShortId
/** A new budget has no id yet: its default colour is the one this picks. */
const NO_ID = '' as ShortId

const draft = ref<BudgetDraft>(newBudgetDraft(money.baseCurrency, null, store.today))
/** What an existing budget's form opened with: a save changes what differs from it. */
let openedSettings: BudgetSettings | null = null
let openedGroup: ShortId | null = null
/** The draft as the form opened with it (plain JSON): the form has changes when it differs. */
let openedDraft = ''
const submitted = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const moreOpen = ref(false)
const startError = ref<string | null>(null)
const startField = ref<InstanceType<typeof DateInput> | null>(null)
/** A new budget's start typed over its default: until then it follows the period picked. */
const startTyped = ref(false)
/** A new budget's period picked by the user: until then it follows what the budget counts (an envelope has none). */
const periodTyped = ref(false)
/** A new budget an earlier Save made before placing it failed: Save only places it again. */
const created = ref<ShortId | null>(null)

// Dialogs stacked on this one: while one is open, Escape is its own.
const iconDialogOpen = ref(false)
const currencyListOpen = ref(false)
const startCalendarOpen = ref(false)
const picking = ref(false)
const periodDialogOpen = ref(false)
const editingPeriod = ref<BudgetPeriod | null>(null)
const archiveOpen = ref(false)
const scopeOpen = ref(false)
const scopePeriod = ref<PeriodRange | null>(null)
/** The scope pop-up asks about the group of an existing budget whose start moves earlier (call 51). */
const askingStart = ref(false)
/** The answer to that question, for the start it was asked about; cleared on open. */
let startAnswer: { start: string; scope: ChangeScope } | null = null
/**
 * A save that asks no scope but would change closed periods (BUDGET-05.9): the periods, and the
 * save to go on with once "rewrite history" is typed. Cancel writes nothing.
 */
const pastConfirm = ref<{ impacts: BudgetImpact[]; go: () => Promise<void> } | null>(null)
const pastTyped = ref('')
const pastOpen = computed({
  get: () => pastConfirm.value !== null,
  set: (open: boolean) => {
    if (!open) pastConfirm.value = null
  },
})
/** The start a typed confirmation saved, so the save asks it once. */
let startConfirmed: string | null = null
/** What the start question offers. */
const START_SCOPES: readonly ChangeScope[] = ['from_this', 'all_history']
// Closed (an answer, Cancel or Escape): a later Save asks afresh.
watch(scopeOpen, (open) => {
  if (!open) askingStart.value = false
})
/** The budget the scope pop-up names: as saved, or a new one's as typed. */
const scopeName = computed(() => current.value?.name ?? draft.value.name.trim())
const stacked = computed(
  () =>
    iconDialogOpen.value ||
    currencyListOpen.value ||
    startCalendarOpen.value ||
    picking.value ||
    periodDialogOpen.value ||
    archiveOpen.value ||
    scopeOpen.value ||
    pastOpen.value,
)
const closeOnEscape = useCloseOnEscape(() => stacked.value)

const discardGuard = useDiscardGuard({
  hasChanges: () => JSON.stringify(plainDraft()) !== openedDraft,
  close: () => (visible.value = false),
})
const { asking: askingDiscard } = discardGuard

/** The budget as the store holds it now (a save in this form may have renamed it). */
const current = computed(() =>
  props.budget ? (store.budgets.find((b) => b.id === props.budget!.id) ?? props.budget) : null,
)
const archived = computed(() => current.value?.archived_at_utc != null)
const owner = computed(() => props.budget?.id ?? null)

function calendarMonthId(): ShortId | null {
  return (
    store.periods.find((p) => p.archived_at_utc === null && p.name === CALENDAR_MONTH_NAME)?.id ??
    null
  )
}

/** The named period a choice stands for; MADE_ON_SAVE for one Save makes. */
function periodIdFor(choice: PeriodChoice): ShortId | null {
  return choice.kind === 'named' ? choice.id : choice.kind === 'none' ? null : MADE_ON_SAVE
}

// Start from a fresh draft each time the dialog opens.
watch(
  visible,
  (open) => {
    if (open) reset()
  },
  { immediate: true },
)

function reset() {
  submitted.value = false
  saving.value = false
  error.value = null
  moreOpen.value = false
  startError.value = null
  startTyped.value = false
  periodTyped.value = false
  created.value = null
  scopeOpen.value = false
  askingStart.value = false
  startAnswer = null
  startConfirmed = null
  pastConfirm.value = null
  archiveOpen.value = false
  startCalendarOpen.value = false
  const budget = current.value
  // Those of the period on screen, else the last the budget had.
  const settings = budget ? settingsShown(store.view(budget.id), store.versionsOf(budget.id)) : null
  const d =
    budget && settings
      ? draftFromBudget(
          budget,
          settings,
          groupOf(store.arrangement, budget.id),
          store.versionsOf(budget.id)[0]?.from ?? store.today,
        )
      : newBudgetDraft(money.baseCurrency, calendarMonthId(), store.today)
  if (!budget) d.start = newBudgetStart(d.period, store.today, rangeToday)
  // A copy: the draft's nested values are edited in place (the counting options).
  openedSettings =
    budget && settings
      ? (JSON.parse(JSON.stringify(settingsFromDraft(d, periodIdFor(d.period)))) as BudgetSettings)
      : null
  openedGroup = d.group_id
  draft.value = d
  openedDraft = JSON.stringify(d)
  discardGuard.keepEditing()
}

const errors = computed(() => validateBudgetDraft(draft.value))
// Errors appear only after the first save attempt, not while typing.
const shownErrors = computed<BudgetDraftErrors>(() => (submitted.value ? errors.value : {}))
/** The refused fields as the form reads, top to bottom (the start sits under "More"). */
const REFUSAL_ORDER = [
  ['name', 'budget-name'],
  ['into_accounts', 'budget-into-accounts'],
  ['rule', 'budget-rule-empty'],
  ['limit', 'budget-limit'],
  ['currency', 'budget-currency'],
  ['carry_over', 'carry-same'],
  ['start', 'budget-start'],
] as const
const refusal = computed(() =>
  submitted.value
    ? firstRefused({ ...errors.value, start: startError.value ?? undefined }, REFUSAL_ORDER)
    : null,
)

// --- Colour and icon: the rule's first tag's until picked ---

const look = computed(() =>
  budgetLook(
    { id: props.budget?.id ?? NO_ID, colour: draft.value.colour, icon: draft.value.icon },
    draft.value.rule,
    tags.byId,
  ),
)
/** The rule's first tag, which the look comes from while it is not picked. */
const lookTag = computed(
  () =>
    budgetLook(
      { id: props.budget?.id ?? NO_ID, colour: null, icon: null },
      draft.value.rule,
      tags.byId,
    ).colourFrom,
)
const lookSource = computed(() =>
  lookTag.value ? `From ${lookTag.value.name}` : "The budget's own default",
)
const resetLookLabel = computed(() =>
  lookTag.value ? `Use ${lookTag.value.name}'s look` : 'Use the default look',
)
const shownColour = computed({
  get: () => look.value.colour,
  set: (colour: string) => (draft.value.colour = colour),
})
const shownIcon = computed({
  get: () => look.value.icon,
  set: (icon: Icon) => (draft.value.icon = icon),
})

function resetLook() {
  draft.value.colour = null
  draft.value.icon = null
}

// --- What it counts ---

const FLOWS: { value: CountedFlow; label: string }[] = [
  { value: 'spending', label: 'Spending' },
  { value: 'income', label: 'Income' },
  { value: 'transfers_in', label: 'Transfers into accounts' },
  { value: 'nothing', label: 'Nothing: an envelope' },
]

const intoOptions = computed(() =>
  accounts.accounts
    .filter((a) => a.archived_at_utc === null || draft.value.into_accounts.includes(a.id))
    .map((a) => ({
      value: a.id,
      label: a.archived_at_utc === null ? a.name : `${a.name} (archived)`,
    })),
)

// --- The start of a new budget: the start of its period holding today until typed over ---

/** The named period's own range holding today (null: none does, as a journey not under way). */
function rangeToday(id: ShortId): PeriodRange | null {
  return store.namedPeriodAt(id, store.today)
}

/** What a new budget's start defaults to (design §7), following the period picked. */
const derivedStart = computed(() => newBudgetStart(draft.value.period, store.today, rangeToday))
// Only a new budget's start derives; an existing budget's is its own.
watch(derivedStart, (day) => {
  if (!current.value && !startTyped.value) draft.value.start = day
})
/** The start field's source while it is derived, else null (typed, or an existing budget's). */
const startSource = computed(() => {
  if (current.value || startTyped.value) return null
  const choice = draft.value.period
  const holdsToday =
    choice.kind === 'new_calendar_month' || (choice.kind === 'named' && rangeToday(choice.id))
  if (holdsToday) return 'The start of the current period'
  // No period at all, or a named one not under way (a journey): the start is today.
  return choice.kind === 'none'
    ? 'Today: a budget with no period starts today'
    : 'Today: this period starts on its own date'
})

/** What describes the start input: its source line while derived, then its reason or hint. */
const startDescribedBy = computed(() =>
  [
    startSource.value ? 'budget-start-source' : null,
    startError.value ? 'budget-start-error' : 'budget-start-hint',
  ]
    .filter(Boolean)
    .join(' '),
)

function onStartInput(day: string | null) {
  draft.value.start = day ?? ''
  if (!current.value && day !== derivedStart.value) startTyped.value = true
}

function useDerivedStart() {
  startTyped.value = false
  draft.value.start = derivedStart.value
}

// --- The live count: what the rule counts in the period holding today ---

/**
 * Where the live count counts: the named period at today, or this calendar month, from the
 * draft's start on when that is inside it (the gauge starts there too); with no period, from
 * the start.
 */
const previewRange = computed<PeriodRange | null>(() => {
  const choice = draft.value.period
  const start = draft.value.start
  const range =
    choice.kind === 'named'
      ? store.namedPeriodAt(choice.id, store.today)
      : choice.kind === 'new_calendar_month'
        ? calendarMonthAt(store.today)
        : null
  if (range !== null) {
    const inside =
      isCalendarDate(start) && start > range.start && (range.end === null || start <= range.end)
    return inside ? { ...range, start } : range
  }
  if (choice.kind !== 'none') return null
  return isCalendarDate(start)
    ? { start, end: null, cut_short: false, full_days: null, estimated: false }
    : null
})

const preview = computed<RulePreview | null>(() => {
  const range = previewRange.value
  if (draft.value.flow === 'nothing' || range === null) return null
  if (currencyCodeError(draft.value.currency) !== null) return null
  try {
    return store.preview(
      settingsFromDraft(draft.value, null),
      range,
      owner.value,
      draft.value.group_id,
    )
  } catch (e) {
    console.warn('Could not count what the rule matches.', e)
    return null
  }
})

/** What the groups keep out of the count, null when nothing (several budgets may keep one out). */
const keptOut = computed(() => {
  const out = preview.value?.kept_out
  if (!out) return null
  // A total with no number still counts when a rate is missing: the count must say so.
  if (out.missing_rates.length > 0) return out
  const nothing = out.exact ? out.exact.value === 0 : out.value === null || out.value === 0
  return nothing ? null : out
})

/** The rates the kept-out part lacks, said after it: "no DEMO → EUR rate". */
const keptOutNote = computed(() =>
  keptOut.value
    ? missingRateNote(keptOut.value.missing_rates, normaliseCurrencyCode(draft.value.currency))
    : null,
)

const countWords = computed(() => {
  const n = preview.value?.transactions ?? 0
  const where = draft.value.period.kind === 'none' ? 'since the start' : 'in this period'
  return `${n} transaction${n === 1 ? '' : 's'} ${where}, `
})

// --- The limit and its suggestion ---

/**
 * The suggested limit (§7): the middle of what the rule as drafted counted in the last six
 * complete, full-length periods of the period picked, before the budget's start too, so a new
 * budget has one; in the drafted currency, with how many periods it came from. Null when there
 * is none.
 */
const suggestion = computed<{ amount: MoneyAmount; periods: number } | null>(() => {
  if (draft.value.flow === 'nothing' || currencyCodeError(draft.value.currency) !== null)
    return null
  const choice = draft.value.period
  let found: LimitSuggestion | null
  try {
    found = store.suggestion(
      settingsFromDraft(draft.value, periodIdFor(choice)),
      owner.value,
      choice.kind === 'new_calendar_month' ? CALENDAR_MONTH : undefined,
    )
  } catch (e) {
    console.warn('Could not work out a limit to suggest.', e)
    return null
  }
  if (found === null || found.value <= 0) return null
  return {
    amount: moneyAmount(found.value, 0, normaliseCurrencyCode(draft.value.currency)),
    periods: found.periods,
  }
})
/** Where the suggestion comes from, said under its button. */
const suggestionSource = computed(() =>
  suggestion.value === null
    ? ''
    : `median of the last ${suggestion.value.periods === 1 ? 'period' : `${suggestion.value.periods} periods`}`,
)

/** The limit changes still to come after the period on screen, as notes under the Limit field. */
const upcomingLimitNotes = computed<NotePart[][]>(() => {
  const budget = current.value
  if (budget === null) return []
  const after = store.view(budget.id)?.shown?.period.end ?? store.today
  return store
    .upcomingChanges(budget.id, after)
    .filter((change) => change.field === 'limit')
    .map((change) => laterChangeNote(change, store.today))
})

function useSuggestion() {
  if (suggestion.value) draft.value.limit = amountInputText(suggestion.value.amount)
}

const preferredCurrencies = computed(() => currenciesByUse(accounts.accounts))

// --- Period and group ---

/** What a new budget's period defaults to: none for an envelope, else Calendar month. */
const derivedPeriod = computed(() => defaultPeriod(draft.value.flow, calendarMonthId()))
// Only a new budget's period derives; an existing budget's is its own.
watch(derivedPeriod, (choice) => {
  if (!current.value && !periodTyped.value) draft.value.period = choice
})
/** Faint and named while an envelope's period is the derived "No period". */
const periodDerived = computed(
  () => !current.value && !periodTyped.value && draft.value.flow === 'nothing',
)
/** A period picked over an envelope's derived one: the reset brings "No period" back. */
const periodResettable = computed(
  () =>
    !current.value &&
    periodTyped.value &&
    draft.value.flow === 'nothing' &&
    draft.value.period.kind !== 'none',
)
function useDerivedPeriod() {
  periodTyped.value = false
  draft.value.period = derivedPeriod.value
}

const periodKey = computed({
  get: () => {
    const choice = draft.value.period
    return choice.kind === 'named' ? `named:${choice.id}` : choice.kind
  },
  set: (key: string) => {
    periodTyped.value = true
    draft.value.period =
      key === 'none'
        ? { kind: 'none' }
        : key === 'new_calendar_month'
          ? { kind: 'new_calendar_month' }
          : { kind: 'named', id: key.slice('named:'.length) as ShortId }
  },
})

const periodOptions = computed(() => {
  const picked = draft.value.period.kind === 'named' ? draft.value.period.id : null
  const named = store.periods
    .filter((p) => p.archived_at_utc === null || p.id === picked)
    .map((p) => ({
      value: `named:${p.id}`,
      label: p.archived_at_utc === null ? p.name : `${p.name} (archived)`,
    }))
  const madeOnSave =
    calendarMonthId() === null
      ? [{ value: 'new_calendar_month', label: `${CALENDAR_MONTH_NAME} (made on save)` }]
      : []
  return [...named, ...madeOnSave, { value: 'none', label: 'No period' }]
})

const pickedPeriod = computed(() => {
  const choice = draft.value.period
  return choice.kind === 'named' ? (store.periods.find((p) => p.id === choice.id) ?? null) : null
})

function openPeriod(period: BudgetPeriod | null) {
  editingPeriod.value = period
  periodDialogOpen.value = true
}

function onPeriodSaved(period: BudgetPeriod) {
  periodTyped.value = true
  draft.value.period = { kind: 'named', id: period.id }
}

const groupOptions = computed(() => [
  { value: null, label: 'No group' },
  ...store.arrangement.groups.map((g) => ({
    value: g.group_id,
    label: store.groups.find((x) => x.id === g.group_id)?.name ?? '',
  })),
])

// --- More: the limit's meaning, counting options, pace ---

const limitKind = computed({
  get: () => limitKindOf(draft.value),
  set: (kind: 'at_most' | 'at_least') => (draft.value.limit_kind = kind),
})
/** The kind the flow gives while none is picked: what the limit-kind reset brings back. */
const derivedLimitKind = computed(() => limitKindOf({ flow: draft.value.flow, limit_kind: null }))
const LIMIT_KINDS = [
  { value: 'at_most', label: 'At most: a limit' },
  { value: 'at_least', label: 'At least: a target' },
] as const

const DATE_OPTIONS = [
  { value: 'accounted', label: 'The date it is accounted for' },
  { value: 'happened', label: 'The day it happened' },
]
const AMOUNT_SIDE_OPTIONS = [
  { value: 'auto', label: "The side already in the budget's currency" },
  { value: 'account', label: "Always the account's side" },
  { value: 'price', label: "Always the price's side" },
]
const PACE_OPTIONS = [
  { value: 'straight', label: 'Straight: evenly through the period' },
  { value: 'off', label: 'Off' },
]
const refundsSubtract = computed({
  get: () => draft.value.options.refunds === 'subtract',
  set: (on: boolean) => (draft.value.options.refunds = on ? 'subtract' : 'ignore'),
})

// --- Saving ---

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The draft as plain data: what the store writes is copied, and a reactive proxy cannot be. */
const plainDraft = (): BudgetDraft => JSON.parse(JSON.stringify(draft.value)) as BudgetDraft

function finish(id: ShortId) {
  emit('saved', id)
  visible.value = false
}

/** Archived from the footer: the form closes, and its page offers Undo. */
function onArchived(undo: ArchiveUndo) {
  emit('archived', undo)
  visible.value = false
}

/** The draft's period as saved: Calendar month made now when it was picked so (and kept, for a retry). */
async function resolvePeriodId(): Promise<ShortId | null> {
  const choice = draft.value.period
  if (choice.kind === 'named') return choice.id
  if (choice.kind === 'none') return null
  const id =
    calendarMonthId() ??
    (await store.createPeriod(CALENDAR_MONTH_NAME, CALENDAR_MONTH, store.today)).id
  draft.value.period = { kind: 'named', id }
  return id
}

async function save() {
  if (saving.value) return
  startField.value?.commit()
  submitted.value = true
  if (errors.value.carry_over || startError.value) moreOpen.value = true
  if (Object.keys(errors.value).length > 0 || startError.value !== null) {
    if (refusal.value) await revealRefusal(refusal.value.inputId)
    return
  }
  saving.value = true
  error.value = null
  try {
    if (current.value) await saveExisting(current.value)
    else await saveNew()
  } catch (e) {
    error.value = reasonOf(e)
  } finally {
    saving.value = false
  }
}

/**
 * The period a new budget is placed in its group from (design §5): the period holding today
 * of the period picked (or holding its start, when that is later); with no period, or none
 * running then, from that day on.
 */
function placementPeriod(d: BudgetDraft): PeriodRange {
  const day = d.start > store.today ? d.start : store.today
  const choice = d.period
  const range =
    choice.kind === 'named'
      ? store.namedPeriodAt(choice.id, day)
      : choice.kind === 'new_calendar_month'
        ? calendarMonthAt(day)
        : null
  return range ?? { start: day, end: null, cut_short: false, full_days: null, estimated: false }
}

/**
 * The edits that make the Calendar month a save makes (`resolvePeriodId`), for `pastChangeOf`:
 * none when the draft names a period that exists.
 */
function periodMadeEdits(d: BudgetDraft): BudgetEdit[] {
  if (d.period.kind !== 'new_calendar_month') return []
  return [{ kind: 'new_period', id: MADE_ON_SAVE, definition: CALENDAR_MONTH, from: store.today }]
}

/** What making the new budget `d` and placing it by `scope` from `from` would change in closed periods. */
function newBudgetImpact(d: BudgetDraft, scope: ChangeScope, from: PeriodRange): BudgetImpact[] {
  const periodId = periodIdFor(d.period)
  return store.pastChangeOf([
    ...periodMadeEdits(d),
    {
      kind: 'new',
      settings: settingsFromDraft(d, periodId),
      start: d.start,
      group_id: d.group_id,
      scope,
      from,
      period_id: periodId,
    },
  ])
}

/**
 * Asks to confirm a save that asks no scope but would change `impacts` (BUDGET-05.9): `go`
 * saves once "rewrite history" is typed. True when it asks.
 */
function confirmPast(impacts: BudgetImpact[], go: () => Promise<void>): boolean {
  if (impacts.length === 0) return false
  pastTyped.value = ''
  pastConfirm.value = { impacts, go }
  return true
}

/** The confirmation's Save: the save it held, as `save` runs one. */
async function savePast() {
  const held = pastConfirm.value
  if (held === null || !rewriteTyped(pastTyped.value) || saving.value) return
  pastConfirm.value = null
  saving.value = true
  error.value = null
  try {
    await held.go()
  } catch (e) {
    error.value = reasonOf(e)
  } finally {
    saving.value = false
  }
}

/**
 * A new budget from its start, placed in its group from the period holding today. One whose
 * start was set earlier, in a group, asks the scope first (from this period on by default;
 * all history only after typing "rewrite history"), and the budget is made only once one is
 * picked (`onScope`). Otherwise, when making it would still change a closed period of any
 * budget (its group keeps money out of a shorter budget below, or what it carries reaches one),
 * it asks for "rewrite history" first (BUDGET-05.9); Cancel makes nothing.
 */
async function saveNew() {
  const d = plainDraft()
  const from = placementPeriod(d)
  if (d.group_id !== null && d.start < from.start) {
    scopePeriod.value = from
    scopeOpen.value = true
    return
  }
  if (confirmPast(newBudgetImpact(d, 'from_this', from), () => makeAndPlace(d, 'from_this', from)))
    return
  await makeAndPlace(d, 'from_this', from)
}

async function makeAndPlace(d: BudgetDraft, scope: ChangeScope, from: PeriodRange) {
  let id = created.value
  if (id === null) {
    const periodId = await resolvePeriodId()
    const input: BudgetCreateInput = { name: d.name.trim(), colour: d.colour, icon: d.icon }
    id = (await store.createBudget(input, settingsFromDraft(d, periodId), d.start)).id
    created.value = id
  }
  const made = id
  const groupId = d.group_id
  if (groupId !== null) {
    const periodId = await resolvePeriodId()
    await store.arrange((a) => placeInGroup(a, made, groupId), scope, from, periodId)
  }
  finish(made)
}

/**
 * The start first (a later one is refused and nothing else is written), then
 * the name and look; a change kept per period asks its scope (onScope). A
 * start moved before the day its place stays from (the start of its period
 * holding today, or its old start in a period now closed: the store's
 * `placeKeptOnStartMove`), for a budget in a group then, first asks whether
 * its group counts it in the days before too (call 51:
 * from this period on by default; all history only after typing "rewrite
 * history"), as a new budget's does, and nothing is saved until one is
 * picked; then the save goes on, and may ask the settings' scope next. A
 * start moved earlier that asks no scope but would change a closed period of
 * another budget asks for "rewrite history" first (BUDGET-05.9). Cancel on a
 * later question leaves the start a question before it saved (as before).
 */
async function saveExisting(budget: Budget) {
  const id = budget.id
  const d = plainDraft()
  const first = store.versionsOf(id)[0]?.from
  if (first !== undefined && d.start !== first) {
    const answer = startAnswer?.start === d.start ? startAnswer.scope : null
    const kept = answer === null ? store.placeKeptOnStartMove(id, d.start) : null
    if (kept !== null) {
      scopePeriod.value = kept
      askingStart.value = true
      scopeOpen.value = true
      return
    }
    // Asked no scope: it still asks when it would change a closed period (BUDGET-05.9).
    if (answer === null && startConfirmed !== d.start) {
      const start = d.start
      const impacts = store.pastChangeOf({ kind: 'start', id, from: start, scope: 'from_this' })
      const go = async () => {
        startConfirmed = start
        saving.value = false
        await save()
      }
      if (confirmPast(impacts, go)) return
    }
    await store.setStart(id, d.start, answer === 'all_history' ? 'all_history' : 'from_this')
  }
  const look: Partial<BudgetCreateInput> = {}
  if (d.name.trim() !== budget.name) look.name = d.name.trim()
  if (d.colour !== budget.colour) look.colour = d.colour
  if (!sameValue(d.icon, budget.icon)) look.icon = d.icon
  if (Object.keys(look).length > 0) await store.updateBudget(id, look)

  const settingsChanged =
    openedSettings !== null &&
    Object.keys(settingsPatch(openedSettings, settingsFromDraft(d, periodIdFor(d.period)))).length >
      0
  const groupChanged = d.group_id !== openedGroup
  if (archived.value || (!settingsChanged && !groupChanged)) {
    finish(id)
    return
  }
  const start = store.versionsOf(id)[0]?.from
  const period =
    store.view(id)?.shown?.period ??
    (start === undefined ? undefined : store.periodsOf(id, start, start)[0])
  if (period === undefined) throw new Error('The budget has no period to change from.')
  // After the start's question: the pop-up opens again only once it has closed, so it starts
  // from its own default.
  await nextTick()
  scopePeriod.value = period
  scopeOpen.value = true
}

const ruleNames = useRuleNames()

/** The settings' changes as opened to as drafted (the history's lines); empty for a new budget. */
const scopeSettingsLines = computed<ChangeLine[]>(() => {
  if (!scopeOpen.value || askingStart.value || current.value === null || openedSettings === null) {
    return []
  }
  return differences(
    openedSettings,
    settingsFromDraft(draft.value, periodIdFor(draft.value.period)),
    ruleNames,
    (id) => store.periods.find((p) => p.id === id)?.name ?? 'a deleted period',
  )
})
/** The group's change of an existing budget, worded like the period's ("Group: Personal → Household"). */
const scopeGroupLine = computed<string | null>(() => {
  if (!scopeOpen.value || askingStart.value || current.value === null) return null
  if (draft.value.group_id === openedGroup) return null
  const name = (id: ShortId | null) =>
    id === null ? 'No group' : (store.groups.find((g) => g.id === id)?.name ?? 'a deleted group')
  return `Group: ${name(openedGroup)} → ${name(draft.value.group_id)}`
})
/**
 * What this save changes, as the scope pop-up's title words it: the settings' lines, then the
 * group's. Empty for a new budget, or when the pop-up asks about the group of a start moved earlier.
 */
const scopeChangeLines = computed<ChangeLine[]>(() => {
  const group = scopeGroupLine.value
  return group === null ? scopeSettingsLines.value : [...scopeSettingsLines.value, group]
})
const scopeChanges = computed<NotePart[][] | undefined>(() => {
  const lines = scopeChangeLines.value
  if (lines.length === 0) return undefined
  return lines.map((line) =>
    typeof line === 'string'
      ? [line]
      : ['Limit ', line.from ?? 'no limit', ' → ', line.to ?? 'no limit'],
  )
})
/**
 * What the periods the change leaves out keep: the old limit when only the limit changed, the
 * old group when only the group changed (or the pop-up asks about the group: a start moved
 * earlier, a new budget), the old settings and group when both did, else the old settings.
 */
const scopeSubject = computed(() => {
  const lines = scopeSettingsLines.value
  if (lines.length === 0) return 'the old group'
  if (scopeGroupLine.value !== null) return 'the old settings and group'
  return lines.every((l) => typeof l !== 'string') ? 'the old limit' : 'the old settings'
})

/**
 * The scope pop-up's notes for `scope` (data design §2): the later changes that still set a
 * setting this save changes. None for a new budget, whose pop-up asks only for its group.
 */
function scopeNotes(scope: ChangeScope): NotePart[][] {
  const budget = current.value
  const period = scopePeriod.value
  if (budget === null || period === null || openedSettings === null) return []
  const d = plainDraft()
  const patch = settingsPatch(openedSettings, settingsFromDraft(d, periodIdFor(d.period)))
  return store
    .laterChanges(budget.id, patch, scope, period)
    .map((change) => laterChangeNote(change, store.today))
}

/**
 * What the save the scope pop-up asks about would change in closed periods for `scope`
 * (BUDGET-05.9): the start moved (its group's question), the new budget made and placed, or
 * the settings and group as changed. Throws the save's refusals (the pop-up lists nothing then).
 */
function scopeImpact(scope: ChangeScope): BudgetImpact[] {
  const period = scopePeriod.value
  if (period === null) return []
  const budget = current.value
  const d = plainDraft()
  if (askingStart.value && budget !== null) {
    const start = scope === 'all_history' ? 'all_history' : 'from_this'
    return store.pastChangeOf({ kind: 'start', id: budget.id, from: d.start, scope: start })
  }
  if (budget === null) return newBudgetImpact(d, scope, period)
  if (openedSettings === null) return []
  const edits: BudgetEdit[] = periodMadeEdits(d)
  const patch = settingsPatch(openedSettings, settingsFromDraft(d, periodIdFor(d.period)))
  if (Object.keys(patch).length > 0) {
    edits.push({ kind: 'settings', id: budget.id, patch, scope, period })
  }
  const groupId = d.group_id
  if (groupId !== openedGroup) {
    const periodId =
      (patch.period_id !== undefined && scope !== 'from_next'
        ? patch.period_id
        : store.settingsAt(budget.id, period.start)?.period_id) ?? null
    edits.push({
      kind: 'arrange',
      change: (a) => placeInGroup(a, budget.id, groupId),
      scope,
      period,
      period_id: periodId,
    })
  }
  return edits.length === 0 ? [] : store.pastChangeOf(edits)
}

/**
 * The settings and group as changed, from the periods `scope` names; a new budget, made and
 * placed; or, answering the start's question, the save again with that answer.
 */
async function onScope(scope: ChangeScope) {
  const budget = current.value
  const period = scopePeriod.value
  if (period === null || saving.value) return
  if (askingStart.value) {
    askingStart.value = false
    startAnswer = { start: draft.value.start, scope }
    await save()
    return
  }
  if (budget === null) {
    saving.value = true
    error.value = null
    try {
      await makeAndPlace(plainDraft(), scope, period)
    } catch (e) {
      error.value = reasonOf(e)
    } finally {
      saving.value = false
    }
    return
  }
  if (openedSettings === null) return
  saving.value = true
  error.value = null
  try {
    const d = plainDraft()
    const groupId = d.group_id
    const patch = settingsPatch(openedSettings, settingsFromDraft(d, await resolvePeriodId()))
    if (Object.keys(patch).length > 0) await store.saveSettings(budget.id, patch, scope, period)
    if (groupId !== openedGroup) {
      const periodId = store.settingsAt(budget.id, period.start)?.period_id ?? null
      await store.arrange((a) => placeInGroup(a, budget.id, groupId), scope, period, periodId)
    }
    finish(budget.id)
  } catch (e) {
    error.value = reasonOf(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <Dialog
    :visible="visible"
    modal
    :header="budget ? 'Edit budget' : 'New budget'"
    :draggable="false"
    :close-on-escape="closeOnEscape"
    class="w-[36rem] max-w-[calc(100vw-2rem)]"
    @update:visible="(open: boolean) => (open ? (visible = true) : discardGuard.requestClose())"
  >
    <form class="flex flex-col gap-5" novalidate @submit.prevent="save">
      <div class="flex items-start gap-3">
        <IconBadge
          :icon="shownIcon"
          :colour="shownColour"
          :fallback="look.fallback"
          large
          class="mt-6"
        />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <label for="budget-name" class="text-sm font-medium">Name</label>
          <InputText
            id="budget-name"
            v-model="draft.name"
            autofocus
            maxlength="60"
            autocomplete="off"
            :invalid="!!shownErrors.name"
            :aria-invalid="shownErrors.name ? 'true' : undefined"
            :aria-describedby="shownErrors.name ? 'budget-name-error' : undefined"
          />
          <small
            v-if="shownErrors.name"
            id="budget-name-error"
            class="text-red-600 dark:text-red-400"
          >
            {{ shownErrors.name }}
          </small>
        </div>
      </div>

      <LookFields
        v-model:icon="shownIcon"
        v-model:colour="shownColour"
        v-model:open="iconDialogOpen"
        owner-noun="budget"
        :fallback="look.fallback"
        :icon-source="draft.icon === null ? lookSource : null"
        :colour-source="draft.colour === null ? lookSource : null"
        :reset-label="draft.colour !== null || draft.icon !== null ? resetLookLabel : null"
        @reset="resetLook"
      />

      <Message v-if="archived" severity="secondary" :closable="false">
        Unarchive the budget to change its settings.
      </Message>

      <fieldset :disabled="archived" class="flex min-w-0 flex-col gap-5">
        <fieldset class="flex min-w-0 flex-col gap-2">
          <legend class="mb-2 text-sm font-medium">What it counts</legend>
          <div v-for="flow in FLOWS" :key="flow.value" class="flex items-center gap-2">
            <RadioButton
              v-model="draft.flow"
              :input-id="`budget-flow-${flow.value}`"
              name="budget-flow"
              :value="flow.value"
              :disabled="archived"
            />
            <label :for="`budget-flow-${flow.value}`" class="text-sm">{{ flow.label }}</label>
          </div>
        </fieldset>

        <div v-if="draft.flow === 'transfers_in'" class="flex flex-col gap-1">
          <label for="budget-into-accounts" class="text-sm font-medium">Into accounts</label>
          <MultiSelect
            v-model="draft.into_accounts"
            input-id="budget-into-accounts"
            :options="intoOptions"
            option-label="label"
            option-value="value"
            display="chip"
            placeholder="Choose accounts"
            :invalid="!!shownErrors.into_accounts"
            :disabled="archived"
            fluid
          />
          <small v-if="shownErrors.into_accounts" class="text-red-600 dark:text-red-400">
            {{ shownErrors.into_accounts }}
          </small>
        </div>

        <div class="flex flex-col gap-1">
          <span id="budget-rule-label" class="text-sm font-medium">Which transactions</span>
          <p v-if="draft.flow === 'nothing'" class="text-sm text-gray-500 dark:text-gray-400">
            An envelope counts no transactions; money comes in by moves and carry-over.
          </p>
          <template v-else>
            <RuleEditor
              v-model="draft.rule"
              v-model:picking="picking"
              :owner="owner"
              labelledby="budget-rule-label"
              :refuse-empty="shownErrors.rule !== undefined"
              empty-id="budget-rule-empty"
            />
            <p
              v-if="preview"
              data-live-count
              class="text-sm"
              :class="DERIVED_CLASS"
              title="What the rule counts in the period holding today"
            >
              {{ countWords
              }}<TotalText
                :total="preview.total"
                :currency="normaliseCurrencyCode(draft.currency)"
              /><template v-if="keptOut"
                >;
                <template v-if="keptOut.exact || keptOut.value !== null"
                  ><TotalText
                    :total="keptOut"
                    :currency="normaliseCurrencyCode(draft.currency)"
                    :with-note="false"
                  />
                  of it</template
                ><template v-else>some of it</template> kept out by other rules<template
                  v-if="keptOutNote"
                >
                  ({{ keptOutNote }})</template
                ></template
              >
            </p>
          </template>
        </div>

        <div v-if="draft.flow !== 'nothing'" class="flex flex-col gap-1">
          <label for="budget-limit" class="text-sm font-medium">Limit</label>
          <div class="flex flex-wrap items-center gap-2">
            <InputText
              id="budget-limit"
              v-model="draft.limit"
              inputmode="decimal"
              autocomplete="off"
              class="w-40"
              :invalid="!!shownErrors.limit"
              :aria-invalid="shownErrors.limit ? 'true' : undefined"
              :aria-describedby="shownErrors.limit ? 'budget-limit-error' : undefined"
              :disabled="archived"
            />
            <!-- Together in one nowrap box: on a phone the (i) never drops to a line of its own. -->
            <span class="inline-flex flex-nowrap items-center gap-1">
              <Button
                v-if="suggestion"
                type="button"
                severity="secondary"
                text
                size="small"
                data-suggestion
                title="The middle of what the last periods counted, rounded"
                @click="useSuggestion"
              >
                <template v-if="layout.hideAmounts">Use the suggested limit</template>
                <template v-else>Use <MoneyText :amount="suggestion.amount" /></template>
              </Button>
              <InfoHint
                v-if="suggestion"
                class="md:hidden"
                :text="suggestionSource"
                label="About the suggested limit"
              />
            </span>
          </div>
          <small
            v-if="suggestion"
            class="hidden text-gray-500 dark:text-gray-400 md:block"
            data-suggestion-source
          >
            {{ suggestionSource }}
          </small>
          <small
            v-for="(note, n) in upcomingLimitNotes"
            :key="n"
            class="text-gray-500 dark:text-gray-400"
            data-upcoming-changes
          >
            <template v-for="(part, p) in note" :key="p">
              <template v-if="typeof part === 'string'">{{ part }}</template>
              <MoneyText v-else :amount="part" />
            </template>
          </small>
          <small
            v-if="shownErrors.limit"
            id="budget-limit-error"
            class="text-red-600 dark:text-red-400"
          >
            {{ shownErrors.limit }}
          </small>
        </div>

        <div class="flex flex-col gap-1">
          <label for="budget-currency" class="text-sm font-medium">Currency</label>
          <CurrencyInput
            v-model="draft.currency"
            :preferred="preferredCurrencies"
            input-id="budget-currency"
            fluid
            :invalid="!!shownErrors.currency"
            :disabled="archived"
            :describedby="shownErrors.currency ? 'budget-currency-error' : undefined"
            @show="currencyListOpen = true"
            @hide="currencyListOpen = false"
          />
          <small
            v-if="shownErrors.currency"
            id="budget-currency-error"
            class="text-red-600 dark:text-red-400"
          >
            {{ shownErrors.currency }}
          </small>
        </div>

        <div class="flex flex-col gap-1">
          <label id="budget-period-label" for="budget-period" class="text-sm font-medium">Period</label>
          <div>
            <Select
              v-model="periodKey"
              input-id="budget-period"
              aria-labelledby="budget-period-label"
              :class="periodDerived && DERIVED_CLASS"
              :options="periodOptions"
              option-label="label"
              option-value="value"
              :disabled="archived"
              :pt="periodDerived ? { label: { 'aria-describedby': 'budget-period-source' } } : undefined"
              fluid
            />
          </div>
          <small
            v-if="periodDerived"
            id="budget-period-source"
            data-period-source
            :class="DERIVED_CLASS"
          >
            An envelope usually has no period
          </small>
          <Button
            v-if="periodResettable"
            type="button"
            label="Use no period"
            icon="pi pi-undo"
            severity="secondary"
            text
            size="small"
            class="self-start"
            aria-label="Use no period"
            @click="useDerivedPeriod"
          />
          <div class="flex flex-wrap gap-2">
            <Button
              type="button"
              label="New period…"
              icon="pi pi-plus"
              severity="secondary"
              text
              size="small"
              @click="openPeriod(null)"
            />
            <Button
              v-if="pickedPeriod"
              type="button"
              :label="`Edit ${pickedPeriod.name}…`"
              icon="pi pi-pencil"
              severity="secondary"
              text
              size="small"
              @click="openPeriod(pickedPeriod)"
            />
          </div>
        </div>

        <div class="flex flex-col gap-1">
          <label id="budget-group-label" for="budget-group" class="text-sm font-medium">Group</label>
          <Select
            v-model="draft.group_id"
            input-id="budget-group"
            aria-labelledby="budget-group-label"
            :options="groupOptions"
            option-label="label"
            option-value="value"
            placeholder="No group"
            :disabled="archived"
            fluid
          />
        </div>
      </fieldset>

      <div>
        <Button
          type="button"
          :label="moreOpen ? 'Less' : 'More'"
          :icon="moreOpen ? 'pi pi-chevron-up' : 'pi pi-chevron-down'"
          severity="secondary"
          text
          size="small"
          :aria-expanded="moreOpen"
          aria-controls="budget-more"
          @click="moreOpen = !moreOpen"
        />
      </div>

      <div v-if="moreOpen" id="budget-more" class="flex flex-col gap-5">
        <fieldset
          :disabled="archived"
          class="flex min-w-0 flex-col gap-2"
          :class="shownErrors.carry_over ? INVALID_RING : undefined"
          :aria-invalid="shownErrors.carry_over ? 'true' : undefined"
        >
          <legend class="mb-2 text-sm font-medium">Carry-over</legend>
          <CarryOverFields
            v-model="draft.carry_over"
            :limit-kind="limitKind"
            :currency="draft.currency"
            :owner="owner"
            :disabled="archived"
          />
          <small v-if="shownErrors.carry_over" class="text-red-600 dark:text-red-400">
            {{ shownErrors.carry_over }}
          </small>
        </fieldset>

        <div class="flex flex-col gap-1">
          <label for="budget-start" class="text-sm font-medium">Start</label>
          <DateInput
            ref="startField"
            v-model:open="startCalendarOpen"
            :model-value="draft.start || null"
            input-id="budget-start"
            required
            :invalid="startError !== null"
            :describedby="startDescribedBy"
            :source="startSource"
            source-shown
            pick-label="Pick the start"
            @update:model-value="onStartInput"
            @error="startError = $event"
          />
          <Button
            v-if="!current && startTyped"
            type="button"
            label="Use the period's start"
            icon="pi pi-undo"
            severity="secondary"
            text
            size="small"
            class="self-start"
            aria-label="Use the period's start"
            @click="useDerivedStart"
          />
          <small v-if="startSource" id="budget-start-source" data-start-source :class="DERIVED_CLASS">
            {{ startSource }}
          </small>
          <small v-if="startError" id="budget-start-error" class="text-red-600 dark:text-red-400">
            {{ startError }}
          </small>
          <small v-else id="budget-start-hint" class="text-gray-500 dark:text-gray-400">
            The first day it counts. A budget's start can only move earlier.
          </small>
        </div>

        <fieldset :disabled="archived" class="flex min-w-0 flex-col gap-5">
          <div class="flex flex-col gap-1">
            <span id="budget-limit-kind-label" class="text-sm font-medium">The limit means</span>
            <div
              role="radiogroup"
              aria-labelledby="budget-limit-kind-label"
              data-limit-kind
              :aria-describedby="draft.limit_kind === null ? 'budget-limit-kind-source' : undefined"
              class="flex flex-wrap items-center gap-x-4 gap-y-2"
              :class="draft.limit_kind === null ? DERIVED_CLASS : undefined"
            >
              <div v-for="kind in LIMIT_KINDS" :key="kind.value" class="flex items-center gap-2">
                <RadioButton
                  v-model="limitKind"
                  :input-id="`budget-limit-kind-${kind.value}`"
                  name="budget-limit-kind"
                  :value="kind.value"
                  :disabled="archived"
                />
                <label :for="`budget-limit-kind-${kind.value}`" class="text-sm">
                  {{ kind.label }}
                </label>
              </div>
              <Button
                v-if="draft.limit_kind !== null"
                type="button"
                :label="derivedLimitKind === 'at_most' ? 'Use at most' : 'Use at least'"
                icon="pi pi-undo"
                severity="secondary"
                text
                size="small"
                aria-label="Use the limit's meaning from what it counts"
                @click="draft.limit_kind = null"
              />
            </div>
            <small
              v-if="draft.limit_kind === null"
              id="budget-limit-kind-source"
              data-limit-kind-source
              :class="DERIVED_CLASS"
            >
              From what it counts
            </small>
          </div>

          <fieldset class="flex min-w-0 flex-col gap-3">
            <legend class="mb-2 text-sm font-medium">Counting</legend>
            <div class="flex flex-col gap-1">
              <label id="budget-date-label" for="budget-date" class="text-sm">Which date counts</label>
              <Select
                v-model="draft.options.date"
                input-id="budget-date"
                aria-labelledby="budget-date-label"
                :options="DATE_OPTIONS"
                option-label="label"
                option-value="value"
                :disabled="archived"
                fluid
              />
            </div>
            <div class="flex flex-col gap-1">
              <label id="budget-amount-side-label" for="budget-amount-side" class="text-sm">Which amount counts</label>
              <Select
                v-model="draft.options.amount_side"
                input-id="budget-amount-side"
                aria-labelledby="budget-amount-side-label"
                :options="AMOUNT_SIDE_OPTIONS"
                option-label="label"
                option-value="value"
                :disabled="archived"
                fluid
              />
            </div>
            <div v-if="draft.flow === 'spending'" class="flex items-center gap-2">
              <ToggleSwitch
                v-model="refundsSubtract"
                input-id="budget-refunds"
                :disabled="archived"
              />
              <label for="budget-refunds" class="text-sm">Refunds take from what it counts</label>
            </div>
            <div v-if="draft.flow === 'transfers_in'" class="flex items-center gap-2">
              <ToggleSwitch
                v-model="draft.options.interest"
                input-id="budget-interest"
                :disabled="archived"
              />
              <label for="budget-interest" class="text-sm"
                >Interest paid into these accounts counts</label
              >
            </div>
            <div class="flex items-center gap-2">
              <ToggleSwitch
                v-model="draft.options.later_dated"
                input-id="budget-later-dated"
                :disabled="archived"
              />
              <label for="budget-later-dated" class="text-sm">
                Transactions dated later count, as booked for later
              </label>
            </div>
            <div class="flex items-center gap-2">
              <ToggleSwitch
                v-model="draft.prorate_cut_short"
                input-id="budget-prorate"
                :disabled="archived"
              />
              <label for="budget-prorate" class="text-sm"
                >A period cut short gets a share of the limit</label
              >
            </div>
          </fieldset>

          <div class="flex flex-col gap-1">
            <label id="budget-pace-label" for="budget-pace" class="text-sm font-medium">Pace</label>
            <Select
              v-model="draft.pace"
              input-id="budget-pace"
              aria-labelledby="budget-pace-label"
              :options="PACE_OPTIONS"
              option-label="label"
              option-value="value"
              :disabled="archived"
              fluid
            />
          </div>
        </fieldset>
      </div>

      <Message v-if="error" severity="error" :closable="false">{{ error }}</Message>
      <div data-form-footer :class="STICKY_FOOTER">
        <FooterQuestion
          v-if="askingDiscard"
          question="Discard your changes?"
          keep-label="Keep editing"
          confirm-label="Discard"
          @keep="discardGuard.keepEditing"
          @confirm="discardGuard.discard"
        />
        <div v-else class="flex flex-wrap items-center gap-2">
          <FormRefusal :text="refusal?.reason ?? null" />
          <Button
            v-if="current && !archived"
            type="button"
            label="Archive"
            icon="pi pi-inbox"
            severity="secondary"
            text
            :aria-label="`Archive ${current.name}`"
            :pt="{ label: { class: 'hidden md:inline' } }"
            :disabled="saving"
            @click="archiveOpen = true"
          />
          <!-- Kept together on the right, on a line of their own on a narrow screen. -->
          <div class="ml-auto flex gap-2">
            <Button
              type="button"
              label="Cancel"
              severity="secondary"
              text
              @click="discardGuard.requestClose"
            />
            <Button type="submit" :label="budget ? 'Save' : 'Add budget'" :loading="saving" />
          </div>
        </div>
      </div>
    </form>

    <!-- Stacked on this one (each teleports to the body). -->
    <ChangeScopeDialog
      v-if="scopePeriod"
      v-model:visible="scopeOpen"
      :period="scopePeriod"
      :what="current && !askingStart ? `${current.name}'s settings` : `${scopeName}'s group`"
      :notes="current && !askingStart ? scopeNotes : undefined"
      :changes="scopeChanges"
      :subject="scopeSubject"
      :scopes="askingStart ? START_SCOPES : undefined"
      :impact-of="scopeImpact"
      @confirm="onScope"
    />
    <Dialog
      v-model:visible="pastOpen"
      modal
      header="This changes budgets' past"
      :draggable="false"
      class="w-[30rem] max-w-[calc(100vw-2rem)]"
    >
      <form class="flex flex-col gap-4" novalidate @submit.prevent="savePast">
        <RewriteHistoryField
          v-model:typed="pastTyped"
          input-id="budget-rewrite-history"
          why="Why you type it: saving recounts budgets' periods that have already ended, so their old results would change. The app never changes closed periods without this confirmation."
          intro="Saving changes what these budgets counted in periods that have ended:"
          :impacts="pastConfirm?.impacts ?? []"
          autofocus
        />
        <div class="flex justify-end gap-2">
          <Button type="button" label="Cancel" severity="secondary" text @click="pastOpen = false" />
          <Button
            type="submit"
            label="Save"
            severity="danger"
            :disabled="!rewriteTyped(pastTyped)"
          />
        </div>
      </form>
    </Dialog>
    <ArchiveChoiceDialog
      v-if="current"
      v-model:visible="archiveOpen"
      :budget="current"
      mode="archive"
      @done="onArchived"
    />
    <PeriodEditDialog
      v-model:visible="periodDialogOpen"
      :period="editingPeriod"
      @saved="onPeriodSaved"
    />
  </Dialog>
</template>
