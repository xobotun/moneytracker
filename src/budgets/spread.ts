import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import type { BudgetMoveInput } from './repository'

// "Spread over periods…" (design §9): a purchase that does not fit one period
// borrows from the next ones through moves into the purchase's period. The plan
// works in the currency's smallest unit so the shares add up to the purchase
// exactly (plan call 21).

/**
 * The prefilled shares of a purchase: this period's room first (clamped to
 * [0, purchase], so an overspent period offers none), then the rest over as
 * few later periods as `limit` allows, each rounded down to the smallest unit
 * and the remainder on the last. Throws a RangeError for a limit of 0 or less.
 */
export function spreadPlan(
  purchase: number,
  room: number,
  limit: number,
  decimals: number,
): number[] {
  const unit = 10 ** decimals
  const perPeriod = Math.round(limit * unit)
  if (!(perPeriod > 0)) {
    throw new RangeError(`spreadPlan: the limit must be above 0 in the smallest unit, got ${limit}`)
  }
  const total = Math.round(purchase * unit)
  const now = Math.min(Math.max(Math.round(room * unit), 0), total)
  const rest = total - now
  const shares = [now]
  if (rest > 0) {
    const periods = Math.ceil(rest / perPeriod)
    const share = Math.floor(rest / periods)
    for (let i = 1; i < periods; i++) shares.push(share)
    shares.push(rest - share * (periods - 1))
  }
  return shares.map((minor) => minor / unit)
}

/**
 * The moves a spread writes: one from each later period (named by a day in it:
 * its middle day, or for an open-ended one the day the spread is made,
 * `moveDayIn`) into the purchase's period, `period_days[0]` (the purchase's
 * own counting date), for each share that is not 0, noted "Spread: <the
 * purchase>". `amounts[0]` is the purchase period's own share and needs no move.
 */
export function spreadMoves(input: {
  budget_id: ShortId
  transaction_id: UUID
  period_days: readonly string[]
  amounts: readonly number[]
  currency: string
  scale: number
  made_on: string
  description: string
}): BudgetMoveInput[] {
  const { period_days: days, amounts, scale } = input
  if (days.length !== amounts.length) {
    throw new RangeError(`spreadMoves: ${amounts.length} amounts for ${days.length} periods`)
  }
  const into = days[0]
  if (into === undefined) return []
  const unit = 10 ** scale
  const moves: BudgetMoveInput[] = []
  for (let i = 1; i < days.length; i++) {
    const minor = Math.round(amounts[i]! * unit)
    if (minor === 0) continue
    moves.push({
      made_on: input.made_on,
      from_budget_id: input.budget_id,
      from_date: days[i]!,
      to_budget_id: input.budget_id,
      to_date: into,
      amount: moneyAmount(minor, scale, input.currency),
      note: `Spread: ${input.description}`,
      spread_of: input.transaction_id,
    })
  }
  return moves
}
