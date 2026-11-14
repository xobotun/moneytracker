import { moneyToNumber } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { UUID } from '@/db/uuid'
import { addDays } from '@/money/dates'
import { daysBetween } from './periods'
import type { CarryCap, CarryOver, PeriodRange } from './types'

// The ledger: what each budget period has available and where its result goes
// (design §8 carry-over, §9 moves, §4.2 "at least" budgets, §10.5 archived
// receivers, §11 Available). Pure: the caller hands in every budget's periods
// with their limits (prorated already) and "by the end" totals, the moves and
// a rate lookup. Piles are computed from the history, never stored; a future
// period's pile is projected from the "by the end" amounts of the periods
// before it, like a closed one's (§7.1): `today` only decides `closed`.
//
// An open-ended period (an envelope with no period) has no end to count by,
// so it holds money from the day the money lands: as of `as_of` (the date
// shown), a move whose day on its side is later, or a carry landing later,
// has not reached it yet. The other side is unchanged: a sender's leftover
// leaves it whatever the date shown.
//
// A budget's own pile is a list of layers, one per period that added money,
// oldest first and all of one sign. An overspend eats the oldest layers first,
// a cap trims the newest, and an expiry of N periods drops a layer at the end
// of the Nth period after the one that added it (plan calls 16–19: "plan call
// N" is item N of "Calls made" in docs/plans/2026-11-14-budgets-step1-plan.md).

export interface LedgerPeriodInput {
  period: PeriodRange
  limit_kind: 'at_most' | 'at_least'
  currency: string
  limit: number | null // prorated already; null = no limit (an envelope)
  counted: number // by the end, signed, in `currency`
  carry_over: CarryOver
}

export interface LedgerBudgetInput {
  budget_id: ShortId
  periods: readonly LedgerPeriodInput[] // in order
  archived_from: string | null // the first day nothing more lands in it (§10.5); null = active
}

export interface LedgerMove {
  id: UUID
  made_on: string // the conversion's rate day
  from_budget_id: ShortId | null // null = Outside
  from_date: string | null // a day inside the giving period
  to_budget_id: ShortId | null // null = Outside
  to_date: string | null // a day inside the receiving period
  amount: number // in the giving side's currency; the receiving one's when from Outside
  currency: string
}

/**
 * The day a move made on `madeOn` names `period` by, on either side (§9): a
 * period with an end by its middle day, start + floor(length / 2), far from
 * both edges, so the move stays in that period when a payday month's
 * estimated start moves with an early or late salary (any day inside names
 * it, but a first day would fall into the period before when the salary
 * comes late); an open-ended one, which holds money from the day it lands, by
 * the day the move is made, or by its first day when it starts later. Never
 * an open-ended period's first day for a move made after it: the move would
 * then count at dates before it was made.
 */
export function moveDayIn(period: PeriodRange, madeOn: string): string {
  if (period.end !== null) {
    return addDays(period.start, Math.floor(daysBetween(period.start, period.end) / 2))
  }
  return madeOn > period.start ? madeOn : period.start
}

export interface LedgerInput {
  budgets: readonly LedgerBudgetInput[]
  moves: readonly LedgerMove[]
  convert(value: number, from: string, to: string, day: string): number | null
  today: string
  /** The date shown: an open-ended period holds only the moves and carries landed by it. */
  as_of: string
}

export interface LedgerPeriod {
  period: PeriodRange
  pile_at_start: number
  moves_in: number
  moves_out: number
  carried_in: number // carry-over sent by other budgets (or by this one), in this period's currency
  credit: number // pile_at_start + moves_in − moves_out + carried_in
  available: number // at_most: (limit ?? 0) + credit; at_least (the target): (limit ?? 0) − credit
  /**
   * at_most: available − counted; at_least: counted − available; + = leftover /
   * doing better. Exactly 0 when it is within dust of 0 (see DUST).
   */
  result: number
  kept: number // in the own pile after the cap and the expiry
  sent: { budget_id: ShortId; amount: number }[] // in this period's currency
  dropped: number // result = kept + Σ sent + dropped
  closed: boolean // period.end < today
}

export interface LedgerResult {
  budgets: Map<ShortId, LedgerPeriod[]> // each budget's periods, in the input's order
  dropped_moves: UUID[] // moves that could not land, so neither side changed (plan call 20)
  missing_rates: string[] // currencies a move, a carry or a pile could not be converted from
}

type Exchange = LedgerInput['convert']

/**
 * Below this an amount is floating-point dust, not money: sums of cents are not
 * exact in binary (5 + 1.06 is 6.0600000000000005). It is a tenth of the
 * smallest unit any currency here uses (BTC's satoshi, 1e-8). Every decision on
 * an amount's sign treats dust as 0, so dust is never sent, dropped or kept as a
 * layer of its own.
 */
const DUST = 1e-9

function isDust(amount: number): boolean {
  return Math.abs(amount) < DUST
}

/** Money one period added to its budget's own pile; `origin` is that period's index. */
interface Layer {
  origin: number
  amount: number
}

interface BudgetState {
  input: LedgerBudgetInput
  out: LedgerPeriod[]
  pile: Layer[] // into the next period to evaluate, in its currency
}

interface Slot {
  state: BudgetState
  index: number
}

export function computeLedger(input: LedgerInput): LedgerResult {
  const { convert, today, as_of: asOf } = input
  const missing = new Set<string>()
  const droppedMoves: UUID[] = []
  const states = new Map<ShortId, BudgetState>()
  for (const budget of input.budgets) {
    states.set(budget.budget_id, {
      input: budget,
      out: budget.periods.map((given) => blankPeriod(given.period, today)),
      pile: [],
    })
  }

  /** The budget's period holding `day`, or null when it has none (or is not in the ledger). */
  const find = (budgetId: ShortId, day: string | null): Slot | null => {
    const state = states.get(budgetId)
    if (!state || day === null) return null
    const index = state.input.periods.findIndex(({ period }) => holds(period, day))
    return index < 0 ? null : { state, index }
  }
  /** Where money for the budget lands on `day`: `find`, but none from its archive day (§10.5). */
  const landing = (budgetId: ShortId, day: string | null): Slot | null => {
    const slot = find(budgetId, day)
    if (!slot || day === null) return null
    return archivedOn(slot.state.input, day) ? null : slot
  }
  const currencyOf = (slot: Slot): string => slot.state.input.periods[slot.index]!.currency
  const outOf = (slot: Slot): LedgerPeriod => slot.state.out[slot.index]!
  const exchange: Exchange = (value, from, to, day) =>
    from === to ? value : convert(value, from, to, day)
  /** Whether money on `day` has reached the slot's period by the date shown: only an open-ended one waits. */
  const reached = (slot: Slot, day: string): boolean =>
    slot.state.input.periods[slot.index]!.period.end !== null || day <= asOf

  // Moves first: they do not depend on any period's result. Money can still be
  // taken out of an archived budget; only what goes toward one is refused.
  for (const move of input.moves) {
    const giver = move.from_budget_id === null ? null : find(move.from_budget_id, move.from_date)
    const receiver = move.to_budget_id === null ? null : landing(move.to_budget_id, move.to_date)
    if ((move.from_budget_id !== null && !giver) || (move.to_budget_id !== null && !receiver)) {
      droppedMoves.push(move.id)
      continue
    }
    // `amount` is in the giving side's currency (the receiver's from Outside); a
    // side whose period is in another currency takes it at the day the move was made.
    const atMadeOn = (side: Slot | null): number | null =>
      side === null ? 0 : exchange(move.amount, move.currency, currencyOf(side), move.made_on)
    const outgoing = atMadeOn(giver)
    const incoming = atMadeOn(receiver)
    if (outgoing === null || incoming === null) {
      droppedMoves.push(move.id)
      missing.add(move.currency)
      continue
    }
    if (giver && reached(giver, move.from_date!)) outOf(giver).moves_out += outgoing
    if (receiver && reached(receiver, move.to_date!)) outOf(receiver).moves_in += incoming
  }

  /**
   * Carries `amount` (in the sender's currency) into the budget's period holding
   * the day after the sender's period ends (plan call 39), converted at that day;
   * whatever cannot land stays with the sender as dropped (plan call 20).
   */
  const send = (
    given: LedgerPeriodInput,
    from: LedgerPeriod,
    to: ShortId,
    amount: number,
  ): void => {
    const day = addDays(given.period.end!, 1) // an open-ended period never sends
    const target = landing(to, day)
    if (target) {
      const landed = exchange(amount, given.currency, currencyOf(target), day)
      if (landed !== null) {
        if (reached(target, day)) outOf(target).carried_in += landed
        from.sent.push({ budget_id: to, amount })
        return
      }
      missing.add(given.currency)
    }
    from.dropped += amount
  }

  // Every budget's periods together, by their last day (open-ended ones last):
  // a carry lands in a period that holds the sender's end + 1, so it ends later
  // and is evaluated after every carry into it has landed.
  const order: Slot[] = [...states.values()].flatMap((state) =>
    state.input.periods.map((_, index) => ({ state, index })),
  )
  order.sort((a, b) =>
    compareEnds(
      a.state.input.periods[a.index]!.period.end,
      b.state.input.periods[b.index]!.period.end,
    ),
  )

  for (const { state, index: k } of order) {
    const given = state.input.periods[k]!
    const out = state.out[k]!
    out.pile_at_start = sum(state.pile)
    out.credit = out.pile_at_start + out.moves_in - out.moves_out + out.carried_in
    const limit = given.limit ?? 0
    const atMost = given.limit_kind === 'at_most'
    out.available = atMost ? limit + out.credit : limit - out.credit
    // The result's sign says where the money goes (and the gauge's verdict), so
    // dust is exactly 0. Only the result snaps: `available` is the sum of its own
    // parts and must not depend on what was counted, so it stays that sum, and
    // result = available − counted holds up to the snap. Whoever weighs the two
    // reads the result's sign rather than comparing them again.
    const result = atMost ? out.available - given.counted : given.counted - out.available
    out.result = isDust(result) ? 0 : result

    // An open-ended period never ends: nothing leaves it.
    if (given.period.end === null) {
      out.kept = out.result
      state.pile = []
      continue
    }

    // The pile now sums to the result; the rule for its sign says where it goes.
    const layers = addToPile(state.pile, out.result - out.pile_at_start, k)
    const next = state.input.periods[k + 1]
    const rule =
      out.result > 0
        ? given.carry_over.leftover
        : out.result < 0
          ? given.carry_over.overspend
          : null
    let kept: Layer[] = []
    if (rule?.to === 'drop') {
      out.dropped += out.result
    } else if (rule?.to === 'budget') {
      send(given, out, rule.budget_id, out.result)
    } else if (rule?.to === 'own') {
      const past = trimNewest(layers, capOf(rule.cap, given))
      if (past !== 0) {
        if (rule.past_cap.to === 'budget') send(given, out, rule.past_cap.budget_id, past)
        else out.dropped += past
      }
      const expired = expiring(layers, k, given, next)
      out.dropped += sum(expired)
      kept = layers.filter((layer) => !expired.includes(layer))
    }
    out.kept = sum(kept)
    state.pile = intoNextPeriod(kept, given, next, exchange, missing)
  }

  return {
    budgets: new Map([...states].map(([id, state]) => [id, state.out])),
    dropped_moves: droppedMoves,
    missing_rates: [...missing],
  }
}

function blankPeriod(period: PeriodRange, today: string): LedgerPeriod {
  return {
    period,
    pile_at_start: 0,
    moves_in: 0,
    moves_out: 0,
    carried_in: 0,
    credit: 0,
    available: 0,
    result: 0,
    kept: 0,
    sent: [],
    dropped: 0,
    closed: period.end !== null && period.end < today,
  }
}

function holds(period: PeriodRange, day: string): boolean {
  return period.start <= day && (period.end === null || day <= period.end)
}

/** §10.5: nothing lands in an archived budget from its archive day on. */
function archivedOn(budget: LedgerBudgetInput, day: string): boolean {
  return budget.archived_from !== null && budget.archived_from <= day
}

/** Last days in order, an open end (null) after every day. */
function compareEnds(a: string | null, b: string | null): number {
  if (a === b) return 0
  if (a === null) return 1
  if (b === null) return -1
  return a < b ? -1 : 1
}

function sum(layers: readonly Layer[]): number {
  return layers.reduce((total, layer) => total + layer.amount, 0)
}

/**
 * The pile after a period's own net (its result less the pile it started with):
 * with the pile's sign it becomes a layer of its own; against it, it eats the
 * oldest layers first and what remains becomes a layer of its own. A layer eaten
 * down to dust is used up, and dust left over joins the newest layer, so the
 * layers keep adding up to the result without a layer of dust.
 */
function addToPile(pile: readonly Layer[], net: number, origin: number): Layer[] {
  const layers = pile.map((layer) => ({ ...layer }))
  let rest = net
  if (layers.length > 0 && !isDust(rest) && Math.sign(layers[0]!.amount) !== Math.sign(rest)) {
    while (layers.length > 0 && !isDust(rest)) {
      const oldest = layers[0]!
      const left = oldest.amount + rest
      if (Math.sign(left) === Math.sign(oldest.amount) && !isDust(left)) {
        oldest.amount = left
        rest = 0
      } else {
        layers.shift()
        rest = left
      }
    }
  }
  if (!isDust(rest)) layers.push({ origin, amount: rest })
  else if (layers.length > 0) layers[layers.length - 1]!.amount += rest
  return layers
}

/** A cap in the period's currency: an amount, or N times its (prorated) limit (plan call 19). */
function capOf(cap: CarryCap | null, given: LedgerPeriodInput): number {
  if (cap === null) return Infinity
  const value =
    cap.kind === 'amount' ? moneyToNumber(cap.amount) : cap.times * Math.abs(given.limit ?? 0)
  return Math.max(0, value)
}

/**
 * Trims what passes the cap off the newest layers, in place (plan call 17), and
 * returns it, signed: exactly 0 when the pile is within dust of the cap. A layer
 * that would be left with dust goes whole.
 */
function trimNewest(layers: Layer[], cap: number): number {
  let excess = Math.abs(sum(layers)) - cap
  if (!(excess >= DUST)) return 0
  const sign = Math.sign(layers[0]!.amount)
  let trimmed = 0
  while (layers.length > 0 && excess >= DUST) {
    const newest = layers[layers.length - 1]!
    const size = Math.abs(newest.amount)
    if (size - excess < DUST) {
      layers.pop()
      trimmed += size
      excess -= size
    } else {
      newest.amount -= sign * excess
      trimmed += excess
      excess = 0
    }
  }
  return sign * trimmed
}

/**
 * The layers that expire at the end of period k: those added N or more periods
 * before it, or all of them when the next period starts in a later calendar year
 * than this one (plan call 18). After the last period given, the day after its
 * end stands for the next period's start.
 */
function expiring(
  layers: readonly Layer[],
  k: number,
  given: LedgerPeriodInput,
  next: LedgerPeriodInput | undefined,
): Layer[] {
  const expiry = given.carry_over.expiry
  if (expiry.kind === 'after_periods') return layers.filter((l) => l.origin <= k - expiry.periods)
  if (expiry.kind === 'year_end') {
    const nextStart = next?.period.start ?? addDays(given.period.end!, 1)
    return nextStart.slice(0, 4) > given.period.start.slice(0, 4) ? [...layers] : []
  }
  return []
}

/**
 * The kept layers as the next period starts with them: converted into its
 * currency at its first day (the day a carry from another budget lands, plan
 * call 39) when that differs. A layer without a rate is not carried (it stays
 * this period's `kept`) and names its currency.
 */
function intoNextPeriod(
  kept: readonly Layer[],
  given: LedgerPeriodInput,
  next: LedgerPeriodInput | undefined,
  exchange: Exchange,
  missing: Set<string>,
): Layer[] {
  if (!next || next.currency === given.currency) return [...kept]
  const carried: Layer[] = []
  for (const layer of kept) {
    const amount = exchange(layer.amount, given.currency, next.currency, next.period.start)
    if (amount === null) missing.add(given.currency)
    else carried.push({ origin: layer.origin, amount })
  }
  return carried
}
