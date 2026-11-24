import type { RouteLocationRaw } from 'vue-router'
import type { ShortId } from '@/db/shortId'
import type { BudgetPeriodView } from '@/budgets/engine'
import type { Budget, BudgetGroup, PeriodRange } from '@/budgets/types'
import { addDays } from '@/money/dates'
import { budgetRoute, type PageRow, type PageSection } from './budgetsPage'
import {
  fullnessText,
  GAUGE_COLOURS,
  gaugeLabel,
  gaugeModel,
  isBound,
  type GaugeTone,
} from './gaugeModel'
import { periodLabel } from './periodLabel'
import { thresholdsText } from './thresholdsText'

// The Budgets page's calendar (design §10.1; plan 2026-11-24, P3–P10, P25–P27):
// the engine's periods of the month shown as coloured, labelled pieces per
// week, which budgets get a lane and which show below it as dials, the legend
// and the month's name. Every share, tone and word comes from the gauge
// (`gaugeModel`, `gaugeLabel`, `fullnessText`): nothing is worked out twice.

/** ended: its end is before today; running: it holds today (or runs on with no end); upcoming: it starts after today. */
export type CalendarState = 'ended' | 'running' | 'upcoming'

export interface CalendarContext {
  today: string
  thresholds: readonly number[] // the device's warning thresholds
  amountsShown: boolean // Hide amounts is off
}

/** One period of a budget as the calendar draws it. */
export interface CalendarPeriod {
  view: BudgetPeriodView
  state: CalendarState
  tone: GaugeTone // the gauge's, from the verdict by the end (P4)
  colours: { strong: string; light: string } // toneColours(tone)
  /** Ended: how full it ended ('96 %'); running: how full so far; upcoming: null. */
  doneText: string | null
  /** Running or upcoming with something booked for later: how full by its end, '≈ 70 %' or a bound ('≥ 61 %'). */
  byEndText: string | null
  /** Its hover text and aria-label: the budget, the period and the gauge's label (P26). */
  title: string
  /** Its budget's page on its first day, or on today while it runs (P27). */
  to: RouteLocationRaw
}

/** A period's colours by tone (P5): over takes the gauge's red past the limit, every other tone its spent and booked shades. */
export function toneColours(tone: GaugeTone): { strong: string; light: string } {
  return tone === 'over'
    ? { strong: GAUGE_COLOURS.overSpent, light: GAUGE_COLOURS.overBooked }
    : { strong: GAUGE_COLOURS.spent[tone], light: GAUGE_COLOURS.booked[tone] }
}

/**
 * A period's words in its tone (its label), readable on the card in both themes (4.5:1 or
 * more): darker shades of its bar's hues, since the bar's own colours (amber-500 the
 * lightest) are too light for small text on white. Over and short are red, as their bars.
 */
const TONE_TEXT: Record<GaugeTone, string> = {
  neutral: 'text-sky-700 dark:text-sky-400',
  warning: 'text-amber-700 dark:text-amber-400',
  over: 'text-red-700 dark:text-red-400',
  reached: 'text-green-800 dark:text-green-400',
  short: 'text-red-700 dark:text-red-400',
}

export function toneText(tone: GaugeTone): string {
  return TONE_TEXT[tone]
}

function stateOf(period: PeriodRange, today: string): CalendarState {
  if (period.end !== null && period.end < today) return 'ended'
  return period.start > today ? 'upcoming' : 'running'
}

const PAYDAY_NOTE = '(expected payday; moves when the salary arrives)'

/**
 * A period of `budget` for the calendar, on `ctx.today`. Its texts: how full
 * it ended, or how full so far while it runs (what is spent so far of what is
 * allotted); by its end only when its gauge draws something booked for later
 * (P8). Its title: "Food · 1 Nov – 30 Nov: 25 % so far; <the gauge's label>",
 * "not started" before it starts (and the label only with something booked),
 * and the payday note after dates that hang on a salary. No amount while
 * `ctx.amountsShown` is off.
 */
export function calendarPeriod(
  budget: Budget,
  view: BudgetPeriodView,
  ctx: CalendarContext,
): CalendarPeriod {
  const state = stateOf(view.period, ctx.today)
  const model = gaugeModel(view, ctx.today, ctx.thresholds)
  // An envelope counts nothing, so it has no fullness (its page shows none): no percentage, ended or running.
  const doneText =
    model.kind === 'envelope'
      ? null
      : state === 'ended'
        ? fullnessText(model.fullness, view.by_end)
        : state === 'running'
          ? fullnessText(model.fullnessSoFar, view.spent)
          : null
  const booked = model.booked + model.overBooked > 0
  const byEnd = state !== 'ended' && booked ? fullnessText(model.fullness, view.by_end) : null
  const byEndText = byEnd === null || isBound(view.by_end) ? byEnd : `≈ ${byEnd}`
  const label = gaugeLabel(view, model, ctx.amountsShown)
  const status =
    state === 'upcoming'
      ? booked
        ? `not started; ${label}`
        : 'not started'
      : state === 'running' && doneText !== null
        ? `${doneText} so far; ${label}`
        : label
  const dates = periodLabel(view.period, ctx.today)
  const note = view.period.estimated ? ` ${PAYDAY_NOTE}` : ''
  return {
    view,
    state,
    tone: model.tone,
    colours: toneColours(model.tone),
    doneText,
    byEndText,
    title: `${budget.name} · ${dates}${note}: ${status}`,
    to: budgetRoute(budget.id, state === 'running' ? null : view.period.start),
  }
}

/** ended: an ended period; so-far: a running one up to today; to-come: what follows today, or an upcoming one. */
export type PiecePart = 'ended' | 'so-far' | 'to-come'

/** The part of a period that falls in one week row. */
export interface CalendarPiece {
  period: CalendarPeriod
  part: PiecePart
  column: number // 0 = Monday
  span: number // days
  roundStart: boolean // the part starts the period, in this week
  roundEnd: boolean // the part ends the period, in this week
  label: { wide: string; narrow: string } | null // only where the part ends in this week (P9)
  labelOnPhone: boolean // span > 1
}

/** A part of a period over its days; `to` null: it has no end. */
interface Part {
  part: PiecePart
  from: string
  to: string | null
}

/**
 * The parts a period splits into: an ended one is one part; a running one is
 * so far up to today, then still to come from tomorrow when it ends after
 * today (or has no end); an upcoming one is still to come.
 */
function partsOf(p: CalendarPeriod, today: string): Part[] {
  const { start, end } = p.view.period
  if (p.state === 'ended') return [{ part: 'ended', from: start, to: end }]
  if (p.state === 'upcoming') return [{ part: 'to-come', from: start, to: end }]
  const soFar: Part = { part: 'so-far', from: start, to: today }
  if (end !== null && end <= today) return [soFar]
  return [soFar, { part: 'to-come', from: addDays(today, 1), to: end }]
}

function labelOf(p: CalendarPeriod, part: PiecePart): CalendarPiece['label'] {
  if (part === 'to-come') {
    return p.byEndText === null ? null : { wide: p.byEndText, narrow: p.byEndText }
  }
  if (p.doneText === null) return null
  return part === 'ended'
    ? { wide: p.doneText, narrow: p.doneText }
    : { wide: `${p.doneText} so far`, narrow: `${p.doneText}…` }
}

/**
 * The pieces of `periods` in one week row (`week`: its seven days from
 * Monday), in the periods' order, each part once. A part crossing weeks is cut
 * per week and labelled only in the week where it ends; a part with no end
 * runs to the week's end, unrounded and unlabelled.
 */
export function weekPieces(
  periods: readonly CalendarPeriod[],
  week: readonly string[],
  today: string,
): CalendarPiece[] {
  const first = week[0]
  const last = week[week.length - 1]
  if (first === undefined || last === undefined) return []
  return periods.flatMap((period) =>
    partsOf(period, today).flatMap(({ part, from, to }): CalendarPiece[] => {
      if (from > last || (to !== null && to < first)) return []
      const column = week.indexOf(from < first ? first : from)
      const span = week.indexOf(to === null || to > last ? last : to) - column + 1
      const endsHere = to !== null && to <= last
      return [
        {
          period,
          part,
          column,
          span,
          roundStart: from >= first && from === period.view.period.start,
          roundEnd: endsHere && to === period.view.period.end,
          label: endsHere ? labelOf(period, part) : null,
          labelOnPhone: span > 1,
        },
      ]
    }),
  )
}

/** An envelope's period (it counts nothing) or one with no end: drawn as a dial, not a lane. */
function holdsAPile(v: BudgetPeriodView): boolean {
  return v.settings.flow === 'nothing' || v.period.end === null
}

/**
 * A listed budget shows as a dial below the calendar rather than as a lane
 * (P10): when its shown period is an envelope's or has no end; with no shown
 * period, when it has periods in the month and every one is such a period. A
 * budget with no period in the month keeps its (empty) lane.
 */
export function isPile(row: PageRow, monthPeriods: readonly BudgetPeriodView[]): boolean {
  const shown = row.view?.shown ?? null
  if (shown !== null) return holdsAPile(shown)
  return monthPeriods.length > 0 && monthPeriods.every(holdsAPile)
}

/** A budget's row of the calendar with its periods in the month. */
export interface CalendarLane {
  row: PageRow
  periods: CalendarPeriod[]
}

export interface CalendarLaneGroup {
  group: BudgetGroup | null // null: the budgets in no group
  lanes: CalendarLane[]
}

/**
 * The page's sections as the calendar draws them: each section's lanes (its
 * budgets that are not piles, with their periods in the month), leaving out
 * a section with no lane; and the piles, in page order, for the dials below.
 */
export function calendarLayout(
  sections: readonly PageSection[],
  monthPeriods: (id: ShortId) => readonly BudgetPeriodView[],
  ctx: CalendarContext,
): { groups: CalendarLaneGroup[]; piles: PageRow[] } {
  const groups: CalendarLaneGroup[] = []
  const piles: PageRow[] = []
  for (const section of sections) {
    const lanes: CalendarLane[] = []
    for (const row of section.rows) {
      const periods = monthPeriods(row.budget.id)
      if (isPile(row, periods)) piles.push(row)
      else lanes.push({ row, periods: periods.map((v) => calendarPeriod(row.budget, v, ctx)) })
    }
    if (lanes.length > 0) groups.push({ group: section.group, lanes })
  }
  return { groups, piles }
}

export type LegendKey = 'within' | 'warning' | 'over' | 'reached' | 'so-far' | 'to-come'

/** The calendar's legend (P25), its warning step at the device's first threshold, written as Settings writes it. */
export function legendItems(thresholds: readonly number[]): { key: LegendKey; text: string }[] {
  const warning = thresholdsText(thresholds.slice(0, 1))
  return [
    { key: 'within', text: `under ${warning} %` },
    { key: 'warning', text: `${warning} % or more` },
    { key: 'over', text: 'over or short' },
    { key: 'reached', text: 'target reached' },
    { key: 'so-far', text: 'so far' },
    { key: 'to-come', text: 'still to come' },
  ]
}

function monthText(day: string, withYear: boolean, locale?: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: withYear ? 'numeric' : undefined,
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, d)))
}

/** The month holding `day` with its year: 'November 2026'. */
export function monthTitle(day: string, locale?: string): string {
  return monthText(day, true, locale)
}

/** The month holding `day`, without its year: 'November'. */
export function monthName(day: string, locale?: string): string {
  return monthText(day, false, locale)
}
