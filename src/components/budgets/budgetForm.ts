import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Icon } from '@/icons/types'
import { currencyCodeError, normaliseCurrencyCode, usualDecimals } from '@/format/currency'
import { formatShortDate } from '@/format/date'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { CountedFlow, CountingOptions, RuleNode } from '@/aggregation/types'
import type { BudgetView } from '@/budgets/engine'
import { periodAt } from '@/budgets/periods'
import { EMPTY_BLOCK, emptyBlocks } from './ruleTree'
import { lastSettingsAt, sameValue, type LaterChange } from '@/budgets/versions'
import type {
  Arrangement,
  Budget,
  BudgetSettings,
  BudgetVersion,
  CarryOver,
  CarryRule,
  CarryTarget,
  PeriodDefinition,
  PeriodRange,
} from '@/budgets/types'
import { amountInputText, parseAmountInput } from '@/transactions/entryInput'

// The budget form's draft (design §10.3): what the dialog edits, how it is
// checked, and how it becomes a budget's settings, a change to them and a
// place in the page order. A simple budget fills only a name, a condition and
// a limit; everything else starts at its default.

/** The period "Calendar month (made on save)" makes: monthly from the 1st, no weekend shift. */
export const CALENDAR_MONTH: PeriodDefinition = {
  kind: 'months',
  every: 1,
  day: 1,
  anchor: '2020-01',
  weekend_shift: 'none',
  weekend: [6, 7],
  salary: null,
}

/** What a period that counts calendar months is called; a new budget picks the live one of this name. */
export const CALENDAR_MONTH_NAME = 'Calendar month'

/** The counting options a new budget starts with (design §4.4–§4.6). */
export const DEFAULT_OPTIONS: CountingOptions = {
  date: 'accounted',
  refunds: 'subtract',
  later_dated: true,
  amount_side: 'auto',
  interest: false,
}

/** Nothing carried: each period starts fresh (§8). */
export const NO_CARRY: CarryOver = {
  leftover: { to: 'drop' },
  overspend: { to: 'drop' },
  expiry: { kind: 'never' },
}

/** "Another budget" picked and none chosen yet: Save asks for one. */
export const UNCHOSEN_BUDGET = '' as ShortId

/** The period picked: a named one, none (all time from the start), or Calendar month made on save. */
export type PeriodChoice =
  | { kind: 'named'; id: ShortId }
  | { kind: 'none' }
  | { kind: 'new_calendar_month' }

export interface BudgetDraft {
  name: string
  colour: string | null // null = derived from the rule's first tag
  icon: Icon | null // null = derived from the rule's first tag
  flow: CountedFlow
  rule: RuleNode
  into_accounts: ShortId[]
  limit_kind: 'at_most' | 'at_least' | null // null = derived from the flow
  limit: string // as typed
  currency: string
  period: PeriodChoice
  group_id: ShortId | null
  start: string // 'YYYY-MM-DD'
  options: CountingOptions
  prorate_cut_short: boolean
  pace: 'straight' | 'off'
  carry_over: CarryOver
}

/** The limit's meaning by what is counted (§4.2): at most for spending and an envelope, at least otherwise. */
export function defaultLimitKind(flow: CountedFlow): 'at_most' | 'at_least' {
  return flow === 'income' || flow === 'transfers_in' ? 'at_least' : 'at_most'
}

/** The draft's limit kind: as set, or the flow's default. */
export function limitKindOf(d: Pick<BudgetDraft, 'flow' | 'limit_kind'>): 'at_most' | 'at_least' {
  return d.limit_kind ?? defaultLimitKind(d.flow)
}

/** A new budget's period by what it counts: none for an envelope (§4.2), else Calendar month. */
export function defaultPeriod(flow: CountedFlow, calendarMonthId: ShortId | null): PeriodChoice {
  if (flow === 'nothing') return { kind: 'none' }
  return calendarMonthId === null
    ? { kind: 'new_calendar_month' }
    : { kind: 'named', id: calendarMonthId }
}

/**
 * A new budget's draft: spending, Any transaction, in `baseCurrency`, on
 * Calendar month (`calendarMonthId`, or made on save when there is none),
 * starting `today` (the dialog replaces that with `newBudgetStart`, §7), in no
 * group, nothing carried.
 */
export function newBudgetDraft(
  baseCurrency: string,
  calendarMonthId: ShortId | null,
  today: string,
): BudgetDraft {
  return {
    name: '',
    colour: null,
    icon: null,
    flow: 'spending',
    rule: ANY_TRANSACTION,
    into_accounts: [],
    limit_kind: null,
    limit: '',
    currency: baseCurrency,
    period: defaultPeriod('spending', calendarMonthId),
    group_id: null,
    start: today,
    options: { ...DEFAULT_OPTIONS },
    prorate_cut_short: true,
    pace: 'straight',
    carry_over: NO_CARRY,
  }
}

/**
 * Where a new budget starts by default (§7; decided 18 Nov): the start of the picked period's
 * range holding `today`, for every kind of period (`namedRange`: the named period's own range;
 * Calendar month made on save is the calendar month), so a budget that joins a period does not
 * relaunch it. Today with no period, or when no range holds today (a journey not under way); a
 * period made in the form has its own start default to today, which gives today here.
 */
export function newBudgetStart(
  period: PeriodChoice,
  today: string,
  namedRange: (id: ShortId) => PeriodRange | null,
): string {
  if (period.kind === 'new_calendar_month') return calendarMonthAt(today).start
  if (period.kind === 'named') return namedRange(period.id)?.start ?? today
  return today
}

/**
 * The settings a budget shows (its form, its look as a condition or an
 * option): those the engine applies in its period at the date shown
 * (`view.shown`), else the last ones it had (`lastSettingsAt`; an archived
 * budget keeps them). Null for a budget that never had any.
 */
export function settingsShown(
  view: Pick<BudgetView, 'shown'> | undefined,
  versions: readonly BudgetVersion[],
): BudgetSettings | null {
  return (
    view?.shown?.settings ??
    lastSettingsAt(
      versions.map((v) => ({ from: v.from, value: v.settings })),
      '9999-12-31',
    )
  )
}

/** The draft of an existing budget with settings `s`, in group `groupId`, starting on `start`. */
export function draftFromBudget(
  budget: Budget,
  s: BudgetSettings,
  groupId: ShortId | null,
  start: string,
): BudgetDraft {
  return {
    name: budget.name,
    colour: budget.colour,
    icon: budget.icon,
    flow: s.flow,
    rule: s.rule,
    into_accounts: [...s.into_accounts],
    limit_kind: s.limit_kind === defaultLimitKind(s.flow) ? null : s.limit_kind,
    limit: s.limit === null ? '' : amountInputText(s.limit),
    currency: s.currency,
    period: s.period_id === null ? { kind: 'none' } : { kind: 'named', id: s.period_id },
    group_id: groupId,
    start,
    options: { ...s.options },
    prorate_cut_short: s.prorate_cut_short,
    pace: s.pace,
    carry_over: s.carry_over,
  }
}

export interface BudgetDraftErrors {
  name?: string
  limit?: string
  into_accounts?: string
  currency?: string
  carry_over?: string
  /** An empty block in the rule: the editor marks it where it stands. */
  rule?: string
}

/** The limit typed, at the currency's decimals at least (700 → 700.00 EUR); null when it is no amount. */
function parsedLimit(text: string, currency: string): MoneyAmount | null {
  if (currencyCodeError(currency) !== null) return null
  const parsed = parseAmountInput(text, normaliseCurrencyCode(currency))
  return 'amount' in parsed ? atCurrencyDecimals(parsed.amount) : null
}

/** `amount` with at least its currency's usual decimals: the same number, written as the app writes it. */
function atCurrencyDecimals(amount: MoneyAmount): MoneyAmount {
  const scale = usualDecimals(amount.currency)
  if (amount.scale >= scale) return amount
  const value = amount.value * 10 ** (scale - amount.scale)
  return Number.isSafeInteger(value) ? moneyAmount(value, scale, amount.currency) : amount
}

/** Why the limit cannot be saved, or null. */
function limitError(d: BudgetDraft): string | null {
  if (d.flow === 'nothing') return null
  const parsed = parseAmountInput(d.limit, 'XXX')
  if ('empty' in parsed) return 'Type a limit.'
  if ('error' in parsed) return `${parsed.error}.`
  return parsed.amount.value > 0 ? null : 'The limit must be above 0.'
}

/** The carry rules the draft uses: the two sides, and what goes past a cap. */
function targetsOf(carry: CarryOver): (CarryRule | CarryTarget)[] {
  const sides = [carry.leftover, carry.overspend]
  return [...sides, ...sides.flatMap((r) => (r.to === 'own' ? [r.past_cap] : []))]
}

/** Why the carry-over cannot be saved, or null. */
function carryError(carry: CarryOver): string | null {
  if (targetsOf(carry).some((t) => t.to === 'budget' && t.budget_id === UNCHOSEN_BUDGET)) {
    return 'Choose the budget the money goes to.'
  }
  const own = [carry.leftover, carry.overspend].flatMap((r) => (r.to === 'own' ? [r] : []))
  const capTooSmall = own.some(
    (r) =>
      r.cap !== null && (r.cap.kind === 'amount' ? r.cap.amount.value <= 0 : !(r.cap.times > 0)),
  )
  if (capTooSmall) return 'A cap must be above 0.'
  const expiry = carry.expiry
  if (
    own.length > 0 &&
    expiry.kind === 'after_periods' &&
    !(Number.isInteger(expiry.periods) && expiry.periods >= 1)
  ) {
    return 'Money expires after 1 period or more.'
  }
  return null
}

/**
 * What stops the draft from saving: a name; a limit above 0, except for an
 * envelope; Into accounts for transfers in; a currency; a budget wherever
 * "another budget" is picked, a rule with no empty block (unless an envelope),
 * a cap above 0 and an expiry of 1 period or more (when a pile is kept).
 */
export function validateBudgetDraft(d: BudgetDraft): BudgetDraftErrors {
  const errors: BudgetDraftErrors = {}
  if (d.name.trim() === '') errors.name = 'Give the budget a name.'
  const limit = limitError(d)
  if (limit !== null) errors.limit = limit
  if (d.flow === 'transfers_in' && d.into_accounts.length === 0) {
    errors.into_accounts = 'Choose the accounts the money goes into.'
  }
  const currency = currencyCodeError(d.currency)
  if (currency !== null) errors.currency = currency
  if (d.flow !== 'nothing' && emptyBlocks(d.rule).length > 0) errors.rule = EMPTY_BLOCK
  const carry = carryError(d.carry_over)
  if (carry !== null) errors.carry_over = carry
  return errors
}

/** `rule` with a cap's amount in `currency`: a pile's cap is in the budget's currency (§8). */
function capInCurrency(rule: CarryRule, currency: string): CarryRule {
  if (rule.to !== 'own' || rule.cap?.kind !== 'amount' || rule.cap.amount.currency === currency) {
    return rule
  }
  const { value, scale } = rule.cap.amount
  return { ...rule, cap: { kind: 'amount', amount: moneyAmount(value, scale, currency) } }
}

/**
 * The settings the draft stands for, on the named period `periodId` (null:
 * none). The limit is null for an envelope, and for text that is no amount
 * (validation refuses that first); Into accounts only for transfers in.
 */
export function settingsFromDraft(d: BudgetDraft, periodId: ShortId | null): BudgetSettings {
  const currency = normaliseCurrencyCode(d.currency)
  const isCode = currencyCodeError(currency) === null
  return {
    flow: d.flow,
    rule: d.rule,
    into_accounts: d.flow === 'transfers_in' ? [...d.into_accounts] : [],
    limit_kind: limitKindOf(d),
    limit: d.flow === 'nothing' ? null : parsedLimit(d.limit, currency),
    currency,
    period_id: periodId,
    options: { ...d.options },
    prorate_cut_short: d.prorate_cut_short,
    pace: d.pace,
    carry_over: isCode
      ? {
          leftover: capInCurrency(d.carry_over.leftover, currency),
          overspend: capInCurrency(d.carry_over.overspend, currency),
          expiry: d.carry_over.expiry,
        }
      : d.carry_over,
  }
}

/** The top-level settings that differ between `before` and `after`, as `after` has them. */
export function settingsPatch(
  before: BudgetSettings,
  after: BudgetSettings,
): Partial<BudgetSettings> {
  const patch: Record<string, unknown> = {}
  for (const key of Object.keys(after) as (keyof BudgetSettings)[]) {
    if (!sameValue(before[key], after[key])) patch[key] = after[key]
  }
  return patch as Partial<BudgetSettings>
}

/** What a later change of each setting is named as in the scope pop-up; the limit names its amount. */
const LATER_FIELD_NAMES: Record<Exclude<keyof BudgetSettings, 'limit'>, string> = {
  flow: 'what it counts',
  rule: 'the rule',
  into_accounts: 'the accounts',
  limit_kind: 'the kind of limit',
  currency: 'the currency',
  period_id: 'the period',
  options: 'the counting options',
  prorate_cut_short: 'prorating',
  pace: 'the pace',
  carry_over: 'the carry-over',
}

/**
 * A piece of a note: text, or an amount, which shows through MoneyText so Hide amounts hides it
 * like every amount the app shows.
 */
export type NotePart = string | MoneyAmount

/**
 * The scope pop-up's note on a later change that still sets a field the save changes (data
 * design §2): "A change on 1 Dec still sets 900.00 €.", its amount a part of its own.
 */
export function laterChangeNote(change: LaterChange<BudgetSettings>, today: string): NotePart[] {
  const lead = `A change on ${formatShortDate(change.from, today)} still sets `
  if (change.field !== 'limit') return [`${lead}${LATER_FIELD_NAMES[change.field]}.`]
  return change.value === null ? [`${lead}no limit.`] : [lead, change.value as MoneyAmount, '.']
}

/** The group the budget is in (null: below the groups). */
export function groupOf(a: Arrangement, budgetId: ShortId): ShortId | null {
  return a.groups.find((g) => g.budget_ids.includes(budgetId))?.group_id ?? null
}

export { placeInGroup } from '@/budgets/groupsPolicy'

/** The calendar month holding `day`: the live count's range while Calendar month is made on save. */
export function calendarMonthAt(day: string): PeriodRange {
  const range = periodAt(
    {
      versions: [{ from: '2020-01-01', value: CALENDAR_MONTH }],
      starts: [],
      budgetId: null,
      salaryDays: [],
      journeyDates: () => null,
      today: day,
    },
    day,
  )
  return range!
}
