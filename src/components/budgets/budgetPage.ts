import { moneyToNumber, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { countingDate } from '@/aggregation/amounts'
import type { CountedFlow, CountingOptions } from '@/aggregation/types'
import { countsAnyPart } from '@/budgets/countable'
import type { BudgetPeriodView, BudgetView, CountedRow } from '@/budgets/engine'
import { LIMIT_WORD, wordsReading } from '@/budgets/gauge'
import { daysBetween } from '@/budgets/periods'
import { addDays } from '@/money/dates'
import type { BudgetMove, BudgetSettings, BudgetVersion, PeriodRange } from '@/budgets/types'
import { sameValue } from '@/budgets/versions'
import type { UpcomingChange } from '@/stores/budgets'
import { formatShortDate } from '@/format/date'
import { ruleSummary, type RuleNames } from './ruleText'

// What a budget's page (design §10.2) works out from the store's lists:
// why a row counts as it does, the period's moves, what "Count a transaction
// in…" offers, and the settings changes its history shows.

/** Whether `day` lies in `period` (an open-ended one has no last day). */
export function holdsDay(period: PeriodRange, day: string): boolean {
  return period.start <= day && (period.end === null || day <= period.end)
}

/**
 * Why a row is listed as it is, when it is not plain (§10.2): "forced in",
 * "kept out by Personal", "refund". `tagId` is the tag the words name, for a
 * link to it (the income category of "earnings, not counted"). Null for a
 * plain row: an expense, earnings, a transfer in, counted by the rule.
 */
export type Why = { text: string; tagId?: ShortId } | null

export function whyOf(
  row: CountedRow,
  t: Transaction,
  names: { group(id: ShortId): string; budget(id: ShortId): string },
): Why {
  const reason = row.placement.reason
  switch (reason.kind) {
    case 'forced_in':
      return { text: 'forced in' }
    case 'forced_out':
      return { text: 'left out' }
    case 'kept_out':
      return { text: `kept out by ${names.group(reason.group_id)}` }
    case 'once':
      return { text: `counted in ${names.budget(reason.by_budget_id)}` }
    case 'rule':
      break
  }
  switch (row.role) {
    case 'refund':
      return { text: 'refund' }
    case 'refund_ignored':
      return { text: 'refund, not counted' }
    case 'earnings_ignored': {
      const category = t.categories[row.part]?.category_id
      return category === undefined
        ? { text: 'earnings, not counted' }
        : { text: 'earnings, not counted', tagId: category }
    }
    case 'paid_back':
      return { text: 'paid back' }
    case 'transfer_out':
      return { text: 'moved out' }
    case 'spent_from':
      return { text: 'spent from it' }
    case 'interest':
      return { text: 'interest' }
    case 'interest_ignored':
      return { text: 'interest, not counted' }
    case 'expense':
    case 'earnings':
    case 'transfer_in':
      return null
  }
}

/** The limit a period's verdict goes by, and how it was prorated ("Prorated: 18 of 31 days"; null when whole). */
export interface PeriodLimit {
  value: number
  prorated: string | null
}

/**
 * The period's limit as the engine counts it (§6.5, §11; `limitOf` in the
 * engine): the setting, prorated by days when the period is cut short and the
 * budget prorates. Null without a limit (an envelope).
 */
export function periodLimit(p: BudgetPeriodView): PeriodLimit | null {
  const s = p.settings
  if (s.limit === null) return null
  const whole = moneyToNumber(s.limit)
  const { start, end, cut_short, full_days } = p.period
  if (!cut_short || !s.prorate_cut_short || end === null || !full_days) {
    return { value: whole, prorated: null }
  }
  const days = daysBetween(start, end)
  return { value: (whole * days) / full_days, prorated: `Prorated: ${days} of ${full_days} days` }
}

/**
 * Why an open-ended period's amount at `shownDate` is a projection (§7.1), for
 * its `title`; null when it is not one. Such a period holds what has landed by
 * the date shown (the ledger's `as_of`): past today, that counts moves dated
 * by then and the carries of periods still running.
 */
export function openEndedProjection(
  period: PeriodRange,
  shownDate: string,
  today: string,
): string | null {
  if (period.end !== null || shownDate <= today) return null
  const day = formatShortDate(shownDate, today)
  return `Projected: what lands by ${day}, the periods sending it ending at their by-the-end amounts`
}

/** A move listed on a budget's period (§9). */
export interface MoveRow {
  move: BudgetMove
  /** in: this budget receives it; out: it gives it; within: both sides are this budget (a spread). */
  direction: 'in' | 'out' | 'within'
  /** The other side: '<budget>, <period label>', or 'Outside'. */
  other: string
  /** It could not land (§9, plan call 20): neither side changed. */
  dropped: boolean
}

/** Whether `move` lands in this budget's `period` (its receiving side is here). */
export function movesIntoPeriod(move: BudgetMove, budgetId: ShortId, period: PeriodRange): boolean {
  return move.to_budget_id === budgetId && move.to_date !== null && holdsDay(period, move.to_date)
}

function givesFromPeriod(move: BudgetMove, budgetId: ShortId, period: PeriodRange): boolean {
  return (
    move.from_budget_id === budgetId && move.from_date !== null && holdsDay(period, move.from_date)
  )
}

/**
 * The live moves that give from or land in the budget's `period`, in the
 * store's order. `other` names the side that is not this period's: its
 * budget and the period holding its day (`label`), or Outside.
 */
export function movesOfPeriod(
  moves: readonly BudgetMove[],
  budgetId: ShortId,
  period: PeriodRange,
  label: (budgetId: ShortId, day: string) => string,
  dropped: ReadonlySet<UUID>,
): MoveRow[] {
  const out: MoveRow[] = []
  for (const move of moves) {
    if (move.deleted_at_utc !== null) continue
    const into = movesIntoPeriod(move, budgetId, period)
    if (!into && !givesFromPeriod(move, budgetId, period)) continue
    const within = move.from_budget_id === budgetId && move.to_budget_id === budgetId
    const [otherBudget, otherDay] = into
      ? [move.from_budget_id, move.from_date]
      : [move.to_budget_id, move.to_date]
    out.push({
      move,
      direction: within ? 'within' : into ? 'in' : 'out',
      other: otherBudget === null || otherDay === null ? 'Outside' : label(otherBudget, otherDay),
      dropped: dropped.has(move.id),
    })
  }
  return out
}

/** A transaction's moment as an instant, for ordering (its local text carries the offset). */
function instantOf(t: Transaction): number {
  return Date.parse(t.transaction_at.local)
}

/**
 * What "Count a transaction in…" offers (§10.2, §4.7): the transactions whose
 * counting date (by `date`) lies in the shown period and that the budget does
 * not count there: none listed, or listed but not counted (left out, kept out
 * by a group above, counted once elsewhere). Forcing in wins over all of
 * these. Left out too is what forcing in could not count: a transaction its
 * kind of counting lists no part of (a transfer in a spending budget,
 * anything in an envelope, `countsAnyPart`), and one dated after today while
 * the budget counts only up to today. Newest first. None without a shown
 * period.
 */
export function countInCandidates(
  transactions: readonly Transaction[],
  view: BudgetView,
  date: CountingOptions['date'],
  ctx: { today: string; isIncomeCategory(id: ShortId): boolean },
): Transaction[] {
  const shown = view.shown
  if (shown === null) return []
  const s = shown.settings
  const counted = new Set(
    view.rows.filter((r) => r.placement.counted).map((r) => r.transaction_id as string),
  )
  return transactions
    .map((t) => ({ t, day: countingDate(t, date), at: instantOf(t) }))
    .filter(
      ({ t, day }) =>
        !counted.has(t.id) &&
        holdsDay(shown.period, day) &&
        (s.options.later_dated || day <= ctx.today) &&
        countsAnyPart(t, s, (id) => ctx.isIncomeCategory(id)),
    )
    .sort((a, b) =>
      a.day !== b.day
        ? a.day < b.day
          ? 1
          : -1
        : a.at !== b.at
          ? b.at - a.at
          : a.t.id < b.t.id
            ? 1
            : -1,
    )
    .map(({ t }) => t)
}

/** A limit change, its amounts shown through MoneyText (Hide amounts); null = no limit. */
export interface LimitChange {
  kind: 'limit'
  from: MoneyAmount | null
  to: MoneyAmount | null
}

/** One line of a settings change: words, or a limit change. */
export type ChangeLine = string | LimitChange

/** A settings change the history shows next to the period it started (§10.2). */
export interface SettingsChange {
  from: string // 'YYYY-MM-DD': the day it applies from
  lines: ChangeLine[]
}

const FLOW_WORDS: Record<CountedFlow, string> = {
  spending: 'spending',
  income: 'income',
  transfers_in: 'savings',
  nothing: 'nothing (an envelope)',
}

const KIND_WORDS: Record<BudgetSettings['limit_kind'], string> = {
  at_most: 'at most',
  at_least: 'at least',
}

/** What changed from `a` to `b`, one line per change. */
export function differences(
  a: BudgetSettings,
  b: BudgetSettings,
  names: RuleNames,
  periodName: (id: ShortId) => string,
): ChangeLine[] {
  const lines: ChangeLine[] = []
  const period = (id: ShortId | null) => (id === null ? 'No period' : periodName(id))
  if (a.flow !== b.flow) lines.push(`Counts ${FLOW_WORDS[a.flow]} → ${FLOW_WORDS[b.flow]}`)
  if (!sameValue(a.rule, b.rule)) lines.push(`Rule: ${ruleSummary(b.rule, names)}`)
  if (a.limit_kind !== b.limit_kind) {
    lines.push(`Limit kind: ${KIND_WORDS[a.limit_kind]} → ${KIND_WORDS[b.limit_kind]}`)
  }
  if (!sameValue(a.limit, b.limit)) lines.push({ kind: 'limit', from: a.limit, to: b.limit })
  else if (a.currency !== b.currency) lines.push(`Currency ${a.currency} → ${b.currency}`)
  if (a.period_id !== b.period_id) {
    lines.push(`Period: ${period(a.period_id)} → ${period(b.period_id)}`)
  }
  if (a.pace !== b.pace) lines.push(`Pace: ${a.pace} → ${b.pace}`)
  if (!sameValue(a.carry_over, b.carry_over)) lines.push('Carry-over changed')
  if (
    !sameValue(a.options, b.options) ||
    a.prorate_cut_short !== b.prorate_cut_short ||
    !sameValue(a.into_accounts, b.into_accounts)
  ) {
    lines.push('Counting options changed')
  }
  return lines
}

/**
 * The budget's settings changes, oldest first: its start, then each version
 * that changed something ("Limit 700 € → 800 €", "Rule: Food, but not
 * #work", "Period: Calendar month → Payday month"), archived, unarchived
 * (with what changed since its last settings). A version that changed
 * nothing is left out. `versions` are one budget's, as stored.
 */
export function settingsChanges(
  versions: readonly BudgetVersion[],
  names: RuleNames,
  periodName: (id: ShortId) => string,
): SettingsChange[] {
  const sorted = versions
    .filter((v) => v.deleted_at_utc === null)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
  const out: SettingsChange[] = []
  let last: BudgetSettings | null = null
  let archived = false
  for (const [i, v] of sorted.entries()) {
    let lines: ChangeLine[]
    if (i === 0) lines = [v.settings === null ? 'Archived' : 'Started']
    else if (v.settings === null) lines = archived ? [] : ['Archived']
    else if (archived || last === null) {
      lines = [
        'Unarchived',
        ...(last === null ? [] : differences(last, v.settings, names, periodName)),
      ]
    } else lines = differences(last, v.settings, names, periodName)
    if (v.settings !== null) last = v.settings
    archived = v.settings === null
    if (lines.length > 0) out.push({ from: v.from, lines })
  }
  return out
}

/**
 * The settings changes still to come (`upcomingChanges`), oldest first, in the words History uses
 * for a change: one entry per day. `base` is any settings of the budget; only the changed fields
 * are compared, so the rest of it never shows.
 */
export function upcomingSettingsChanges(
  upcoming: readonly UpcomingChange[],
  base: BudgetSettings,
  names: RuleNames,
  periodName: (id: ShortId) => string,
): SettingsChange[] {
  const days = [...new Set(upcoming.map((u) => u.from))].sort()
  return days.map((from) => {
    const was: Record<string, unknown> = { ...base }
    const now: Record<string, unknown> = { ...base }
    for (const u of upcoming.filter((c) => c.from === from)) {
      was[u.field] = u.was
      now[u.field] = u.value
    }
    return {
      from,
      lines: differences(
        was as unknown as BudgetSettings,
        now as unknown as BudgetSettings,
        names,
        periodName,
      ),
    }
  })
}

/** The page's label for each number of the shown period's ledger. */
export interface NumberLabels {
  allotted: string
  /** What counted is called: spent, received or saved ("so far" while the period runs). */
  soFar: string
  /** What is booked after today. */
  later: string
  /** The limit in the breakdown under Allotted. */
  limit: string
}

/**
 * The words the budget page uses for its numbers. The row that holds the limit,
 * the pile and the moves reads "Allotted" (design §11); the ledger field
 * `available` and the `AvailableText` component keep their names in code.
 * Income and transfers into accounts speak of receiving and saving; the limit
 * is a "Target" when the budget wants at least that much and a "Cap" for income
 * or saving at most (`wordsReading`). `settings.flow` and
 * `settings.limit_kind` decide; nothing is stored for the words. Without
 * settings (a budget with no version yet) the spending words stand. A closed
 * period (`isClosed`) has nothing left "so far": Spent, Received, Saved.
 */
export function numberLabels(settings: BudgetSettings | null, closed: boolean): NumberLabels {
  const income = settings?.flow === 'income'
  const saving = settings?.flow === 'transfers_in'
  const so = closed ? '' : ' so far'
  return {
    allotted: 'Allotted',
    soFar: (income ? 'Received' : saving ? 'Saved' : 'Spent') + so,
    later: income ? 'Expected later' : 'Booked for later',
    limit: settings === null ? 'Limit' : LIMIT_WORD[wordsReading(settings)],
  }
}

/**
 * Whether the page shows "Left per day": only spending that wants at most. Income,
 * transfers into accounts and a spending minimum have no daily room to spend.
 */
export function showsLeftPerDay(settings: BudgetSettings): boolean {
  return settings.flow === 'spending' && settings.limit_kind === 'at_most'
}

/** Whether `period` ended before `today` (an open-ended one never does). */
export function isClosed(
  period: PeriodRange,
  today: string,
): period is PeriodRange & { end: string } {
  return period.end !== null && period.end < today
}

/**
 * The line under a closed period's label, "This period ended on 30 Sep" (the
 * day as the display date format writes it); null while the period runs. A closed period drops what is still to come (booked
 * for later, by the end, pace, left per day) and words its verdict as a result.
 */
export function endedText(period: PeriodRange, today: string): string | null {
  return isClosed(period, today)
    ? `This period ended on ${formatShortDate(period.end, today)}`
    : null
}

/**
 * For a date the budget has no period on (before its start, or archived): the
 * latest period before it and the first one after it, each null when there is
 * none. `versions` are the budget's, oldest first; `periodsOf` gives the periods
 * overlapping a stretch of days (the store's, cut at the budget's own edges).
 */
export function periodsBeside(
  versions: readonly Pick<BudgetVersion, 'from' | 'settings'>[],
  day: string,
  periodsOf: (from: string, to: string) => PeriodRange[],
): { before: PeriodRange | null; after: PeriodRange | null } {
  const at = [...versions].reverse().find((v) => v.from <= day)
  const last = at === undefined ? null : addDays(at.from, -1)
  const next = versions.find((v) => v.from > day && v.settings !== null)
  return {
    before: last === null ? null : (periodsOf(last, last)[0] ?? null),
    after: next === undefined ? null : (periodsOf(next.from, next.from)[0] ?? null),
  }
}
