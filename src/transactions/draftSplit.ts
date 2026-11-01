// Category splits in the transaction dialog's draft
// (docs/plans/2026-11-01-transaction-dialog-design.md §6.5, UX14–15; decisions §2.4). A split is
// explicit (`d.split`): its parts stand for the category. The parts the user typed are kept in
// the draft; `splitView` derives the rest with the split calculator on every resolve, and says
// what is wrong (a gap, a negative part, parts at different rates) and how to close a gap in one
// tap. Pure and immutable, like draft.ts.
import { moneyAmount, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { finestDecimals, formatMoney } from '@/format/currency'
import {
  addPart as addSplitPart,
  emptySplit,
  recompute,
  typePart,
  typeTotal,
  type Side,
} from '@/money/split'
import type { DraftPart, ResolvedDraft, Shown, TransactionDraft } from './draft'
import type { TransactionKind } from './rowModel'

export interface SplitView {
  /**
   * Each part on both sides: typed, or derived (what is left, or its other side at the
   * transaction's rate). Exact: a derived amount keeps its extra decimals; rounding is display's.
   */
  parts: { key: string; categoryId: ShortId; amount: Record<Side, Shown<MoneyAmount>> }[]
  /** The transaction's own amounts (zero where a total is still empty). */
  total: Record<Side, MoneyAmount>
  /** One line each: the gaps, the negative parts, then the rates. */
  notes: SplitNote[]
  /** One-tap ways to close a gap: the part edited last first, then each other part. */
  fixes: GapFix[]
}

export type SplitNote =
  /** Every part is typed on `side` and they miss its total by `difference` (total − parts). */
  | { kind: 'gap'; side: Side; difference: MoneyAmount; text: string }
  /** A part below zero on either side: a trade-in, or more often a typo. */
  | { kind: 'negative'; key: string; text: string }
  /** The sums won over a typed amount: the parts no longer follow one rate. */
  | { kind: 'rates'; text: string }

export interface GapFix {
  label: string
  key: string
  side: Side
}

const SIDES: readonly Side[] = ['from', 'to']

function other(side: Side): Side {
  return side === 'from' ? 'to' : 'from'
}

/**
 * The amount typed first: the price, a transfer's From (draft.ts `mainSide`; repeated here so
 * this module needs only draft.ts's types).
 */
const MAIN_SIDE: Record<TransactionKind, Side> = { expense: 'to', income: 'from', transfer: 'from' }

// --- amount edits --------------------------------------------------------------------------

/**
 * `amounts` with `amount` typed on `side` (null clears it). In a new draft, typing the main side
 * drops an amount typed on the other side in the same currency: one currency hid it, and it
 * belonged to the amount it was typed against. (The other side is an account side, so its
 * currency is its account's; an edit leaves the other side as it is, §5.)
 */
export function typedOn(
  amounts: Record<Side, MoneyAmount | null>,
  side: Side,
  amount: MoneyAmount | null,
  main: Side,
  mode: TransactionDraft['mode'],
): Record<Side, MoneyAmount | null> {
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
 * `next`, an amount edit of `d` on `side` of the part `key` (null: the totals). Undo keeps `d`
 * without its own undo, so undos never chain.
 */
export function recordEdit(
  d: TransactionDraft,
  next: TransactionDraft,
  key: string | null,
  side: Side,
): TransactionDraft {
  return { ...next, lastEdit: { key, side }, undo: { ...d, undo: null } }
}

/** Types a part's amount; null clears it, and the derived value shows again. */
export function typePartAmount(
  d: TransactionDraft,
  key: string,
  side: Side,
  amount: MoneyAmount | null,
): TransactionDraft {
  const part = d.parts.find((p) => p.key === key)
  if (part === undefined) return d
  const typed = typedOn(part.amount, side, amount, MAIN_SIDE[d.kind], d.mode)
  const parts = d.parts.map((p) => (p === part ? { ...p, amount: typed } : p))
  return recordEdit(d, { ...d, parts }, key, side)
}

export function resetPartAmount(d: TransactionDraft, key: string, side: Side): TransactionDraft {
  return typePartAmount(d, key, side, null)
}

/**
 * Puts back the amounts the last amount edit changed: the totals and each part still there
 * (one added since keeps its own). Everything else typed since stays.
 */
export function undoLastEdit(d: TransactionDraft): TransactionDraft {
  const before = d.undo
  if (before === null) return d
  const amountBefore = new Map(before.parts.map((p) => [p.key, p.amount]))
  return {
    ...d,
    amount: before.amount,
    parts: d.parts.map((p) => ({ ...p, amount: amountBefore.get(p.key) ?? p.amount })),
    lastEdit: before.lastEdit,
    undo: null,
  }
}

/** Closes a gap: the fix's part takes the difference on its side. */
export function applyGapFix(d: TransactionDraft, r: ResolvedDraft, fix: GapFix): TransactionDraft {
  const gap = r.split?.notes.find((n) => n.kind === 'gap' && n.side === fix.side)
  const part = r.split?.parts.find((p) => p.key === fix.key)
  if (gap?.kind !== 'gap' || part === undefined) return d
  const now = part.amount[fix.side].value
  return typePartAmount(d, fix.key, fix.side, sumMoney([now, gap.difference], now.currency))
}

// --- parts ---------------------------------------------------------------------------------

/** A part's key is its category: a category takes one part. */
function newPart(categoryId: ShortId): DraftPart {
  return { key: categoryId, categoryId, amount: { from: null, to: null } }
}

/** Turns the category into a split: the category shown, a derived one too, is the first part. */
export function startSplit(d: TransactionDraft, r: ResolvedDraft): TransactionDraft {
  if (d.split) return d
  const shown = r.category.value
  return { ...d, split: true, category: null, parts: shown === null ? [] : [newPart(shown)] }
}

/** A part for `categoryId`, untyped; none when the split already has it (or there is no split). */
export function addPart(d: TransactionDraft, categoryId: ShortId): TransactionDraft {
  if (!d.split || d.parts.some((p) => p.categoryId === categoryId)) return d
  return { ...d, parts: [...d.parts, newPart(categoryId)] }
}

/**
 * Down to one part the split ends, its category typed as the single one (§6.5); removing the
 * only part leaves an empty split.
 */
export function removePart(d: TransactionDraft, key: string): TransactionDraft {
  const parts = d.parts.filter((p) => p.key !== key)
  if (parts.length === d.parts.length) return d
  const [last] = parts
  if (parts.length === 1 && last !== undefined) {
    return { ...d, split: false, parts: [], category: { value: last.categoryId } }
  }
  return { ...d, parts }
}

// --- the view ------------------------------------------------------------------------------

/** What `splitView` needs from the resolved draft. */
export interface SplitInput {
  /** Each part's typed amounts as they stand on their sides (one currency: one amount on both). */
  parts: { key: string; categoryId: ShortId; typed: Record<Side, MoneyAmount | null> }[]
  /** The totals as the dialog shows them; null where empty. */
  totals: Record<Side, MoneyAmount | null>
  currency: Record<Side, string>
  main: Side
  twoCurrencies: boolean
  /** A new draft: typed parts can be reset. */
  derive: boolean
  /** The part edited last (`lastEdit.key`), whose fix comes first. */
  lastEditKey: string | null
  nameOf: (categoryId: ShortId) => string
}

const RATES_NOTE = 'Parts no longer share one rate'

function sameNumber(a: MoneyAmount, b: MoneyAmount): boolean {
  const scale = BigInt(Math.max(a.scale, b.scale))
  return (
    BigInt(a.value) * 10n ** (scale - BigInt(a.scale)) ===
    BigInt(b.value) * 10n ** (scale - BigInt(b.scale))
  )
}

/** Without trailing zeros past its currency's finest decimals (2.000000 € → 2.00 €). */
function trimmed(amount: MoneyAmount): MoneyAmount {
  let { value, scale } = amount
  while (scale > finestDecimals(amount.currency) && value % 10 === 0) {
    value /= 10
    scale -= 1
  }
  return moneyAmount(value, scale, amount.currency)
}

function magnitude(amount: MoneyAmount): string {
  return formatMoney(moneyAmount(Math.abs(amount.value), amount.scale, amount.currency))
}

/**
 * The split as the dialog shows it: the parts the user typed, the rest from the split
 * calculator (decisions §2.4), and what is wrong with them. A total still empty counts as zero
 * and shows no gap: the missing amount already keeps Save back.
 */
export function splitView(input: SplitInput): SplitView {
  let state = emptySplit(input.currency.from, input.currency.to)
  for (const side of SIDES) {
    const total = input.totals[side]
    if (total !== null) state = typeTotal(state, side, total)
  }
  for (const part of input.parts) {
    state = addSplitPart(state, part.key)
    for (const side of SIDES) {
      const typed = part.typed[side]
      if (typed !== null) state = typePart(state, part.key, side, typed)
    }
  }
  // Both totals are fixed (typed, or null: zero), so no market rate is needed.
  const { state: solved, warnings } = recompute(state, null)
  const mismatched = new Set(warnings.flatMap((w) => (w.kind === 'rate-mismatch' ? w.keys : [])))
  const hasRate = solved.total.from.value !== 0 && solved.total.to.value !== 0

  const parts = input.parts.map((part, i) => {
    const solvedPart = solved.parts[i]!
    const amount = {} as Record<Side, Shown<MoneyAmount>>
    for (const side of SIDES) {
      const typed = solvedPart.typed[side]
      const atRate = solvedPart.typed[other(side)] && hasRate && !mismatched.has(part.key)
      amount[side] = {
        value: solvedPart.amounts[side],
        typed,
        source: typed ? null : atRate ? "at the transaction's rate" : 'what is left',
        resettable: typed && input.derive,
      }
    }
    return { key: part.key, categoryId: part.categoryId, amount }
  })

  const notes: SplitNote[] = []
  const fixes: GapFix[] = []
  const gaps: { difference: MoneyAmount; total: MoneyAmount }[] = []
  for (const side of [input.main, other(input.main)]) {
    const total = input.totals[side]
    const warning = warnings.find((w) => w.kind === 'sum-mismatch' && w.side === side)
    if (total === null || warning?.kind !== 'sum-mismatch') continue
    const difference = trimmed(warning.difference)
    // One currency is one amount: the other side's gap is the same one, unless it differs (a fee).
    const repeated = gaps.some(
      (g) => sameNumber(g.difference, difference) && sameNumber(g.total, total),
    )
    if (!input.twoCurrencies && repeated) continue
    gaps.push({ difference, total })
    const short = difference.value > 0
    notes.push({
      kind: 'gap',
      side,
      difference,
      text: `Parts are ${magnitude(difference)} ${short ? 'short of' : 'over'} ${formatMoney(total)}`,
    })
    const last = parts.find((p) => p.key === input.lastEditKey)
    const order = last ? [last, ...parts.filter((p) => p !== last)] : parts
    order.forEach((part, n) => {
      const name = input.nameOf(part.categoryId)
      const amount = n === 0 ? `${magnitude(difference)} ` : ''
      fixes.push({
        label: short ? `Add ${amount}to ${name}` : `Take ${amount}from ${name}`,
        key: part.key,
        side,
      })
    })
  }
  for (const part of parts) {
    if (SIDES.some((side) => part.amount[side].value.value < 0)) {
      notes.push({
        kind: 'negative',
        key: part.key,
        text: `${input.nameOf(part.categoryId)} is below zero`,
      })
    }
  }
  if (mismatched.size > 0) notes.push({ kind: 'rates', text: RATES_NOTE })

  return { parts, total: solved.total, notes, fixes }
}
