// The amounts of the transaction dialog's draft, shared by its totals (draft.ts) and its split
// parts (draftSplit.ts): which side is which, typing an amount on one, and recording the edit
// for "Undo last edit". A leaf among the draft's modules: it needs only draft.ts's types.
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { finestDecimals } from '@/format/currency'
import type { Side } from '@/money/split'
import type { TransactionDraft } from './draft'
import type { TransactionKind } from './rowModel'

/** A record of typed amounts, one per side; null where none is typed. */
export type SideAmounts = Record<Side, MoneyAmount | null>

export const SIDES: readonly Side[] = ['from', 'to']

export function other(side: Side): Side {
  return side === 'from' ? 'to' : 'from'
}

/** The world's side, whose amount is the price (expense: to, income: from); null on a transfer. */
export const PRICE_SIDE: Record<TransactionKind, Side | null> = {
  expense: 'to',
  income: 'from',
  transfer: null,
}

/** The amount typed first: the price, a transfer's From. The other side is the second amount. */
export function mainSide(kind: TransactionKind): Side {
  return PRICE_SIDE[kind] ?? 'from'
}

/** Zero in `currency` at its finest decimals: what an empty part counts as in an edit. */
export function zeroIn(currency: string): MoneyAmount {
  return moneyAmount(0, finestDecimals(currency), currency)
}

/** The same amount to the digit: value, scale and currency. */
export function sameAmount(a: MoneyAmount | null, b: MoneyAmount | null): boolean {
  if (a === null || b === null) return a === b
  return a.value === b.value && a.scale === b.scale && a.currency === b.currency
}

/**
 * Saved amounts as typed ones. One amount on both sides is one typed amount, kept on the main
 * side: the other side's copy is not kept, so it drops out once the currencies part, as in a new
 * draft. Sides that differ (two currencies, or a fee in one) are both kept, as saved.
 */
export function savedSides(
  from: MoneyAmount | null,
  to: MoneyAmount | null,
  main: Side,
): SideAmounts {
  if (from === null || to === null || !sameAmount(from, to)) return { from, to }
  return main === 'from' ? { from, to: null } : { from: null, to }
}

/**
 * `amounts` with `amount` typed on `side` (null clears it). In a new draft, typing the main side
 * drops an amount typed on the other side in the same currency: one currency hid it, and it
 * belonged to the amount it was typed against. (The other side is an account side, so its
 * currency is its account's; an edit leaves the other side as it is, §5.)
 */
function typedOn(
  amounts: SideAmounts,
  side: Side,
  amount: MoneyAmount | null,
  main: Side,
  mode: TransactionDraft['mode'],
): SideAmounts {
  const next = { ...amounts, [side]: amount }
  const second = other(side)
  if (
    mode === 'new' &&
    amount !== null &&
    side === main &&
    next[second]?.currency === amount.currency
  ) {
    next[second] = null
  }
  return next
}

/**
 * `d` with `amounts` (the totals, key null, or the part `key`) typed on `side`, as an amount
 * edit: Undo keeps `d` without its own undo, so undos never chain. An edit that changes nothing
 * returns `d` itself, and the undo stays on the last real edit.
 */
export function amountEdit(
  d: TransactionDraft,
  key: string | null,
  side: Side,
  amounts: SideAmounts,
  amount: MoneyAmount | null,
  apply: (typed: SideAmounts) => TransactionDraft,
): TransactionDraft {
  const typed = typedOn(amounts, side, amount, mainSide(d.kind), d.mode)
  if (SIDES.every((s) => sameAmount(typed[s], amounts[s]))) return d
  return { ...apply(typed), lastEdit: { key, side }, undo: { ...d, undo: null } }
}
