import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import { moveDayIn } from '@/budgets/piles'
import type { BudgetView } from '@/budgets/engine'
import type { BudgetMoveInput } from '@/budgets/repository'
import type { BudgetMove, PeriodRange } from '@/budgets/types'
import { usualDecimals } from '@/format/currency'
import { addDays } from '@/money/dates'
import { amountInputText, parseAmountInput } from '@/transactions/entryInput'
import { periodLabel } from './periodLabel'
import { availableToGive } from './verdictText'

/**
 * One end of a move. `budget_id`: a budget, `null` = Outside, `undefined` =
 * not chosen yet (BudgetSelect's placeholder, never Outside). `day`: a day
 * inside the chosen period; null for Outside or while no budget is chosen.
 */
export interface MoveSide {
  budget_id: ShortId | null | undefined
  day: string | null
}

export interface MoveDraft {
  amount: string // as typed
  from: MoveSide
  to: MoveSide
  note: string
}

export type CurrencyOf = (id: ShortId) => string | null

/**
 * A new move out of `budgetId`'s period holding `day` (out of Outside when null); where it goes
 * is not chosen. With `overspent` (that period is over its limit) the move goes into the budget
 * instead, and where it comes from is not chosen.
 */
export function newMoveDraft(budgetId: ShortId | null, day: string, overspent = false): MoveDraft {
  if (overspent && budgetId !== null) {
    return {
      amount: '',
      from: { budget_id: undefined, day: null },
      to: { budget_id: budgetId, day },
      note: '',
    }
  }
  return {
    amount: '',
    from: { budget_id: budgetId, day: budgetId === null ? null : day },
    to: { budget_id: undefined, day: null },
    note: '',
  }
}

export function draftFromMove(m: BudgetMove): MoveDraft {
  return {
    amount: amountInputText(m.amount),
    from: { budget_id: m.from_budget_id, day: m.from_date },
    to: { budget_id: m.to_budget_id, day: m.to_date },
    note: m.note ?? '',
  }
}

/** The giving budget's currency; the receiving budget's when the money comes from Outside; null while neither is chosen. */
export function moveCurrency(d: MoveDraft, currencyOf: CurrencyOf): string | null {
  const side =
    typeof d.from.budget_id === 'string' ? d.from : d.from.budget_id === null ? d.to : null
  return side !== null && typeof side.budget_id === 'string' ? currencyOf(side.budget_id) : null
}

export function validateMove(
  d: MoveDraft,
  currencyOf: CurrencyOf,
): { amount?: string; from?: string; to?: string } {
  const errors: { amount?: string; from?: string; to?: string } = {}
  // No currency before a budget is chosen: the amount is checked on its own.
  const parsed = parseAmountInput(d.amount, moveCurrency(d, currencyOf) ?? 'XXX')
  if ('empty' in parsed) errors.amount = 'Type an amount.'
  else if ('error' in parsed) errors.amount = `${parsed.error}.`
  else if (parsed.amount.value <= 0) errors.amount = 'The amount must be above 0.'

  if (d.from.budget_id === undefined) errors.from = 'Choose where the money comes from.'
  if (d.to.budget_id === undefined) errors.to = 'Choose where the money goes.'
  if (errors.from === undefined && errors.to === undefined) {
    if (d.from.budget_id === null && d.to.budget_id === null) {
      errors.to = 'Money cannot move from Outside to Outside.'
    } else if (d.from.budget_id === d.to.budget_id && d.from.day === d.to.day) {
      errors.to = 'That is the same period of the same budget.'
    }
  }
  return errors
}

/** A budget's view of the period holding `day`: its shown period or one of its history; undefined for none. */
export function periodHolding(view: BudgetView | undefined, day: string | null) {
  if (view === undefined || day === null) return undefined
  return [view.shown, ...view.history].find(
    (p) => p !== null && p.period.start <= day && (p.period.end === null || day <= p.period.end),
  ) ?? undefined
}

/**
 * What the giving side's period has available as its gauge shows it (`availableToGive`, the From
 * line's own figure), in that budget's currency, floored at 0 after the add-back below; null for
 * Outside, a side not chosen, a day no period of the budget's view holds, an at-least budget, or a
 * period with no number. When the
 * move being edited (`own`) gives from the same budget and period, its saved amount is added
 * back, since the gauge already counts it as given.
 */
export function givingHolds(
  from: MoveSide,
  view: BudgetView | undefined,
  own: BudgetMove | null,
): { amount: number; currency: string } | null {
  if (typeof from.budget_id !== 'string') return null
  const period = periodHolding(view, from.day)
  if (period === undefined) return null
  let amount = availableToGive(period)
  if (amount === null) return null
  if (
    own !== null &&
    own.from_budget_id === from.budget_id &&
    own.from_date !== null &&
    period.period.start <= own.from_date &&
    (period.period.end === null || own.from_date <= period.period.end)
  ) {
    amount += own.amount.value / 10 ** own.amount.scale
  }
  return { amount: Math.max(amount, 0), currency: period.settings.currency }
}

/**
 * The holds, when the parsed amount is above them; null otherwise (and for an amount that does not
 * parse, which `validateMove` names). Only a note: the move can still be saved.
 */
export function moveWarning(
  d: MoveDraft,
  holds: { amount: number; currency: string } | null,
): { amount: number; currency: string } | null {
  if (holds === null) return null
  const parsed = parseAmountInput(d.amount, holds.currency)
  if (!('amount' in parsed)) return null
  const { value, scale } = parsed.amount
  // Minor units of the larger scale, so 80.00 and 80.004 compare exactly.
  const decimals = Math.max(scale, usualDecimals(holds.currency))
  const given = Math.round((value / 10 ** scale) * 10 ** decimals)
  return given > Math.round(holds.amount * 10 ** decimals) ? holds : null
}

/**
 * The move to write: made `today` (the conversion's rate day), Outside as a
 * null budget and date, the amount at the currency's usual decimals at least.
 * Throws for an amount that does not parse (validate first).
 */
export function moveInput(
  d: MoveDraft,
  currency: string,
  today: string,
  spreadOf: UUID | null,
): BudgetMoveInput {
  const parsed = parseAmountInput(d.amount, currency)
  if (!('amount' in parsed)) throw new RangeError(`moveInput: "${d.amount}" is not an amount`)
  const { value, scale } = parsed.amount
  const usual = usualDecimals(currency)
  const side = (s: MoveSide) => ({
    budget: s.budget_id ?? null,
    date: s.budget_id == null ? null : s.day,
  })
  const from = side(d.from)
  const to = side(d.to)
  return {
    made_on: today,
    from_budget_id: from.budget,
    from_date: from.date,
    to_budget_id: to.budget,
    to_date: to.date,
    amount: moneyAmount(value * 10 ** Math.max(usual - scale, 0), Math.max(scale, usual), currency),
    note: d.note.trim() === '' ? null : d.note.trim(),
    spread_of: spreadOf,
  }
}

const AROUND = 12

/**
 * The periods the picker offers: up to 12 before and after the one holding
 * `day`, in order (fewer where the budget has none).
 */
export function periodsAround(
  periodsOf: (from: string, to: string) => PeriodRange[],
  day: string,
): PeriodRange[] {
  const holding = periodsOf(day, day)[0]
  if (holding === undefined) return []
  const before: PeriodRange[] = []
  for (let p = holding; before.length < AROUND; ) {
    const earlier = periodsOf(addDays(p.start, -1), addDays(p.start, -1))[0]
    if (earlier === undefined) break
    before.unshift(earlier)
    p = earlier
  }
  const after: PeriodRange[] = []
  for (let p = holding; after.length < AROUND && p.end !== null; ) {
    const later = periodsOf(addDays(p.end, 1), addDays(p.end, 1))[0]
    if (later === undefined) break
    after.push(later)
    p = later
  }
  return [...before, holding, ...after]
}

/**
 * `periodsAround` as picker options for a move made `today`: the label, and as
 * the value the day the move names the period by (`moveDayIn`: its middle day,
 * or today for an open-ended one).
 */
export function periodOptions(
  periodsOf: (from: string, to: string) => PeriodRange[],
  day: string,
  today: string,
): { label: string; day: string }[] {
  return periodsAround(periodsOf, day).map((p) => ({
    label: periodLabel(p, today),
    day: moveDayIn(p, today),
  }))
}
