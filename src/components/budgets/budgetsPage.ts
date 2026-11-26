import type { RouteLocationRaw } from 'vue-router'
import type { ShortId } from '@/db/shortId'
import type { RuleNode, Total } from '@/aggregation/types'
import type { ArrangementEdit } from '@/budgets/arrangementEdits'
import type { BudgetView } from '@/budgets/engine'
import { daysBetween } from '@/budgets/periods'
import type {
  ArrangedGroup,
  Arrangement,
  Budget,
  BudgetGroup,
  BudgetVersion,
  GroupBelow,
  GroupInside,
  PeriodRange,
} from '@/budgets/types'
import { formatShortDate } from '@/format/date'
import { addDays } from '@/money/dates'
import { gaugeModel } from './gaugeModel'

// What the Budgets page lists (design §10.1), worked out from the store's
// lists: the sections in priority order, the fullness sort, the date steps,
// the period a reorder counts from, and the reorder mode's arrow moves.

/** The group dialog's sentence for each switch: its choice labels, and a rule chip's title on the page. */
export const INSIDE_SENTENCE: Record<GroupInside, string> = {
  shared: 'Shared: it counts in every budget here whose rule it matches',
  once: 'Once: it counts only in the first of them, in page order',
}
export const BELOW_SENTENCE: Record<GroupBelow['kind'], string> = {
  shared: 'Shared: the groups below count it too',
  keep_out_all: 'Keep it out of every group below',
  keep_out: 'Keep it out of the chosen groups below',
}

/** A group's two switches as short chips for its header (`name` resolves a kept-out group's id). */
export function groupRuleChips(
  arranged: ArrangedGroup,
  name: (id: ShortId) => string,
): { text: string; title: string }[] {
  const below = arranged.below
  const belowText =
    below.kind === 'shared'
      ? 'shared below'
      : below.kind === 'keep_out_all'
        ? 'keeps out below'
        : `keeps out of ${below.group_ids.map(name).join(', ')}`
  return [
    { text: arranged.inside === 'once' ? 'Once' : 'Shared', title: INSIDE_SENTENCE[arranged.inside] },
    { text: belowText, title: BELOW_SENTENCE[below.kind] },
  ]
}

export interface PageRow {
  budget: Budget
  view: BudgetView | undefined
}

export interface PageSection {
  group: BudgetGroup | null // null: the budgets in no group, below the groups
  arranged: ArrangedGroup | null // the group's place and switches; null with `group`
  rows: PageRow[]
  total: Total | null // the group's total (§5) when its budgets are like with like (`group_totals`)
}

/** Where a budget stands on a date other than today (§10.1): counting then, ended before it, or not yet started. */
export type DateState = 'running' | 'ended' | 'upcoming'

/**
 * The page's sections: each group of `a` in order with its active budgets in
 * order, then the budgets in no group, with every active budget `a` lists
 * nowhere last (where it counts, §5), in the order given. Archived budgets
 * are left out (they have their own section); an id naming no budget is
 * skipped. A group with no row in `groups` is skipped too, and its budgets
 * show with those in no group, so none goes missing.
 *
 * With `onDate` (a date other than today shown), the budgets counting on that
 * date are the ones listed, archived since or not, and the others are left
 * out (`outsideOnDate` counts them).
 */
export function pageSections(
  a: Arrangement,
  budgets: readonly Budget[],
  groups: readonly BudgetGroup[],
  view: (id: ShortId) => BudgetView | undefined,
  totals: ReadonlyMap<ShortId, Total | null>,
  onDate?: (b: Budget) => DateState,
): PageSection[] {
  const listed = (b: Budget) => (onDate ? onDate(b) === 'running' : b.archived_at_utc === null)
  const active = new Map(budgets.filter(listed).map((b) => [b.id, b]))
  const groupById = new Map(groups.map((g) => [g.id, g]))
  const placed = new Set<ShortId>()
  const rowsOf = (ids: readonly ShortId[]): PageRow[] =>
    ids.flatMap((id) => {
      const budget = active.get(id)
      if (budget === undefined || placed.has(id)) return []
      placed.add(id)
      return [{ budget, view: view(id) }]
    })
  const sections: PageSection[] = []
  for (const arranged of a.groups) {
    const group = groupById.get(arranged.group_id)
    if (group === undefined || sections.some((s) => s.group?.id === group.id)) continue
    const rows = rowsOf(arranged.budget_ids)
    sections.push({ group, arranged, rows, total: totals.get(group.id) ?? null })
  }
  const ungrouped = rowsOf(a.ungrouped)
  const unlisted = rowsOf(budgets.map((b) => b.id).filter((id) => !placed.has(id)))
  sections.push({ group: null, arranged: null, rows: [...ungrouped, ...unlisted], total: null })
  return sections
}

/**
 * The budgets `pageSections` leaves out on a date other than today: those
 * that had ended before it, and those that start after it, each in the order
 * given.
 */
export function outsideOnDate(
  budgets: readonly Budget[],
  onDate: (b: Budget) => DateState,
): { ended: Budget[]; upcoming: Budget[] } {
  const state = new Map(budgets.map((b) => [b.id, onDate(b)]))
  return {
    ended: budgets.filter((b) => state.get(b.id) === 'ended'),
    upcoming: budgets.filter((b) => state.get(b.id) === 'upcoming'),
  }
}

/**
 * The budgets in page order (§5), as pickers offer them: the active ones as
 * the Budgets page lists them under `a` (`pageSections`: groups top to
 * bottom, then those in no group), then the archived ones in the order given.
 */
export function inPageOrder(
  a: Arrangement,
  budgets: readonly Budget[],
  groups: readonly BudgetGroup[],
): Budget[] {
  const active = pageSections(a, budgets, groups, () => undefined, new Map()).flatMap((s) =>
    s.rows.map((r) => r.budget),
  )
  return [...active, ...budgets.filter((b) => b.archived_at_utc !== null)]
}

/**
 * The rows fullest first (§11 Fullness): "at most" budgets by how full they
 * are by the end, most first; then "at least" ones, the least reached first;
 * then envelopes and rows with no number (no period on the date, no amount
 * available, a total with no number). Ties keep the page order.
 */
export function byFullness(
  rows: readonly PageRow[],
  today: string,
  thresholds: readonly number[],
): PageRow[] {
  const rank = (row: PageRow): [number, number] => {
    const shown = row.view?.shown
    if (shown === null || shown === undefined || shown.settings.flow === 'nothing') return [2, 0]
    const fullness = gaugeModel(shown, today, thresholds).fullness
    if (fullness === null) return [2, 0]
    return shown.settings.limit_kind === 'at_most' ? [0, -fullness] : [1, fullness]
  }
  return rows
    .map((row, index) => ({ row, index, rank: rank(row) }))
    .sort((x, y) => x.rank[0] - y.rank[0] || x.rank[1] - y.rank[1] || x.index - y.index)
    .map((x) => x.row)
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The last day of the month (1–12) of `year`. */
function lastDayOf(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** `day` a week or a month on (step 1) or back (−1); a month keeps the day, clamped to the month's end. */
export function stepDate(day: string, unit: 'week' | 'month', step: 1 | -1): string {
  if (unit === 'week') return addDays(day, 7 * step)
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const months = y * 12 + (m - 1) + step
  const year = Math.floor(months / 12)
  const month = (months % 12) + 1
  return `${year}-${pad(month)}-${pad(Math.min(d, lastDayOf(year, month)))}`
}

/** The calendar month holding `day`, as a period. */
function calendarMonth(day: string): PeriodRange {
  const [y, m] = day.split('-').map(Number) as [number, number]
  const start = `${y}-${pad(m)}-01`
  const end = `${y}-${pad(m)}-${pad(lastDayOf(y, m))}`
  return { start, end, cut_short: false, full_days: daysBetween(start, end), estimated: false }
}

/**
 * The period a reorder counts from (§7): the named period most of `rows`
 * show (ties: the first in page order), its own range holding `shownDate`;
 * with none (no budget has a period then, or that one has no range on the
 * day), the calendar month of `shownDate`.
 */
export function scopePeriod(
  rows: readonly PageRow[],
  shownDate: string,
  namedPeriodAt: (id: ShortId, day: string) => PeriodRange | null,
): PeriodRange {
  return scopeReference(rows, shownDate, namedPeriodAt).period
}

/**
 * `scopePeriod` with the named period it is a range of (`period_id`, null for
 * the calendar month), which the reorder's versions follow when a salary
 * moves that period's start (final review L2).
 */
export function scopeReference(
  rows: readonly PageRow[],
  shownDate: string,
  namedPeriodAt: (id: ShortId, day: string) => PeriodRange | null,
): { period: PeriodRange; period_id: ShortId | null } {
  const counts = new Map<ShortId, number>() // in page order of first use
  for (const row of rows) {
    const id = row.view?.shown?.settings.period_id
    if (id === null || id === undefined) continue
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  let most: ShortId | null = null
  for (const [id, n] of counts) if (most === null || n > counts.get(most)!) most = id
  const range = most === null ? null : namedPeriodAt(most, shownDate)
  return range === null
    ? { period: calendarMonth(shownDate), period_id: null }
    : { period: range, period_id: most }
}

/**
 * `a` with the active budgets it lists nowhere added at the end of
 * `ungrouped`, where they count anyway (§5): every row the page shows then
 * has a place in a list, which the reorder mode's indexes count in.
 */
export function withUnlisted(a: Arrangement, budgets: readonly Budget[]): Arrangement {
  const listed = new Set([...a.groups.flatMap((g) => g.budget_ids), ...a.ungrouped])
  const unlisted = budgets
    .filter((b) => b.archived_at_utc === null && !listed.has(b.id))
    .map((b) => b.id)
  return { groups: a.groups, ungrouped: [...a.ungrouped, ...unlisted] }
}

/**
 * The move of budget `id` one row up (−1) or down (1) through the whole page
 * of `sections` (shown from `a`, which lists every row: `withUnlisted`): past
 * its neighbour in its section, or, at the section's end, to the top of the
 * next section or the end of the one before. Null at the page's ends.
 * Indexes count in `a`'s lists, archived budgets included.
 */
export function stepEdit(
  a: Arrangement,
  sections: readonly PageSection[],
  id: ShortId,
  step: 1 | -1,
): ArrangementEdit | null {
  const at = sections.findIndex((s) => s.rows.some((r) => r.budget.id === id))
  const section = sections[at]
  if (section === undefined) return null
  const listOf = (s: PageSection): readonly ShortId[] =>
    s.arranged === null
      ? a.ungrouped
      : (a.groups.find((g) => g.group_id === s.arranged!.group_id)?.budget_ids ?? [])
  const move = (s: PageSection, index: number): ArrangementEdit => ({
    kind: 'move_budget',
    budget_id: id,
    group_id: s.arranged?.group_id ?? null,
    index,
  })
  const neighbour = section.rows[section.rows.findIndex((r) => r.budget.id === id) + step]
  if (neighbour !== undefined) {
    // Up: the neighbour's place. Down: its place counted with this budget still above it,
    // which is the place after it once this budget has left the list.
    const list = listOf(section)
    const index = list.indexOf(neighbour.budget.id)
    return move(section, index === -1 ? (step === 1 ? list.length : 0) : index)
  }
  const next = sections[at + step]
  if (next === undefined) return null
  return move(next, step === 1 ? 0 : listOf(next).length)
}

/** The rule a budget's look comes from (budgetLook): the shown period's, else its latest settings'. */
export function lookRule(row: PageRow, versions: readonly BudgetVersion[]): RuleNode | null {
  const shown = row.view?.shown
  if (shown) return shown.settings.rule
  for (let i = versions.length - 1; i >= 0; i--) {
    const settings = versions[i]!.settings
    if (settings !== null) return settings.rule
  }
  return null
}

/** A budget's page on the date shown (`date`, null for today): the address a row or a dial opens. */
export function budgetRoute(id: ShortId, date: string | null): RouteLocationRaw {
  return { name: 'budget', params: { id }, query: date === null ? {} : { date } }
}

/** Why a budget has no period on `date`: it starts later, or it is not counting then. */
export function noPeriodText(
  versions: readonly BudgetVersion[],
  date: string,
  today: string,
): string {
  const start = versions[0]?.from
  return start !== undefined && start > date
    ? `Starts ${formatShortDate(start, today)}`
    : `Not counting on ${formatShortDate(date, today)}`
}
