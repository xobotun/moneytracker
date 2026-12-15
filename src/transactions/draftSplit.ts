// Category splits in the transaction dialog's draft
// (docs/plans/2026-11-01-transaction-dialog-design.md §6.5, UX14–15; decisions §2.4). A split is
// explicit (`d.split`): its parts stand for the category. The parts the user typed are kept in
// the draft; `splitView` derives the rest with the split calculator on every resolve, and says
// what is wrong (a gap, a negative part, parts at different rates) and how to close a gap in one
// tap. Pure and immutable, like draft.ts.
import { moneyAmount, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import { sameNumber } from '@/db/repositories/transactionRules'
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
import { amountEdit, mainSide, other, savedSides, SIDES, zeroIn } from './draftAmounts'

/**
 * The key of a split's "No category" part (`DraftPart.categoryId` null): a transfer's split may
 * hold one (TXN-06.16). Never a category's key, which is its short id (letters and digits only).
 */
export const NO_CATEGORY_KEY = 'no-category'

/** What the "No category" part is called in the split. */
export const NO_CATEGORY_NAME = 'No category'

export interface SplitView {
  /**
   * Each part on both sides: typed, or in a new draft derived (what is left, or its other side
   * at the transaction's rate). Exact: a derived amount keeps its extra decimals; rounding is
   * display's. An edit derives nothing: a side not typed is empty (null) and counts as 0.
   */
  parts: {
    key: string
    categoryId: ShortId | null
    amount: Record<Side, Shown<MoneyAmount | null>>
  }[]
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

// --- amount edits --------------------------------------------------------------------------

/**
 * Types a part's amount; null clears it (a new draft derives it again, an edit shows it empty).
 * Typed like a total (`amountEdit`): one currency's price drops a hidden copy, and Undo can take
 * it back.
 */
export function typePartAmount(
  d: TransactionDraft,
  key: string,
  side: Side,
  amount: MoneyAmount | null,
): TransactionDraft {
  const part = d.parts.find((p) => p.key === key)
  if (part === undefined) return d
  return amountEdit(d, key, side, part.amount, amount, (typed) => ({
    ...d,
    parts: d.parts.map((p) => (p === part ? { ...p, amount: typed } : p)),
  }))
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

/** Closes a gap: the fix's part takes the difference on its side (an empty part, all of it). */
export function applyGapFix(d: TransactionDraft, r: ResolvedDraft, fix: GapFix): TransactionDraft {
  const gap = r.split?.notes.find((n) => n.kind === 'gap' && n.side === fix.side)
  const part = r.split?.parts.find((p) => p.key === fix.key)
  if (gap?.kind !== 'gap' || part === undefined) return d
  const now = part.amount[fix.side].value
  const fixed = now === null ? gap.difference : sumMoney([now, gap.difference], now.currency)
  return typePartAmount(d, fix.key, fix.side, fixed)
}

// --- parts ---------------------------------------------------------------------------------

/** A part's key is its category (a category takes one part); the "No category" part's is `NO_CATEGORY_KEY`. */
function newPart(categoryId: ShortId | null): DraftPart {
  return { key: categoryId ?? NO_CATEGORY_KEY, categoryId, amount: { from: null, to: null } }
}

/**
 * Turns the category into a split: the category shown, a derived one too, is the first part; a
 * transfer with none starts with the "No category" part (TXN-06.16), an expense or an income with
 * no part. New: its amount is derived (all of it, until other parts take some). Edit: it keeps the
 * amount it holds, the whole one, typed, since an edit derives nothing (§5).
 */
export function startSplit(d: TransactionDraft, r: ResolvedDraft): TransactionDraft {
  if (d.split) return d
  const shown = r.category.value
  if (shown === null && d.kind !== 'transfer') {
    return { ...d, split: true, category: null, parts: [] }
  }
  const amount =
    d.mode === 'edit'
      ? savedSides(r.amount.from.value, r.amount.to.value, mainSide(d.kind))
      : { from: null, to: null }
  return { ...d, split: true, category: null, parts: [{ ...newPart(shown), amount }] }
}

/** A part for `categoryId`, untyped; none when the split already has it (or there is no split). */
export function addPart(d: TransactionDraft, categoryId: ShortId): TransactionDraft {
  if (!d.split || d.parts.some((p) => p.categoryId === categoryId)) return d
  return { ...d, parts: [...d.parts, newPart(categoryId)] }
}

/**
 * Gives the part `key` the category `categoryId`, its amounts kept (TXN-06.17): the "No category"
 * part (a transfer's, or the one an expense or an income still lacks a category for), or a part
 * held under a stand-in (`PartStandIn`), which then waits on nothing. Its key becomes the
 * category's, as every part's is. Nothing when another part already has that category (the
 * part's picker does not offer it). The last amount edit can no longer be undone: its part's key
 * is gone.
 */
export function setPartCategory(
  d: TransactionDraft,
  key: string,
  categoryId: ShortId,
): TransactionDraft {
  const part = d.parts.find((p) => p.key === key)
  if (!d.split || part === undefined || d.parts.some((p) => p.categoryId === categoryId)) return d
  const picked: DraftPart = { ...part, key: categoryId, categoryId }
  return {
    ...d,
    lastEdit: null,
    undo: null,
    parts: d.parts.map((p) => (p === part ? picked : p)),
  }
}

/**
 * Clears the category of the part `key` on a transfer: it becomes the "No category" part, or, when
 * the split has one already, is added to it, side by side (a transfer holds one at most,
 * TXN-06.16). A side typed on both adds up; in a new draft a side derived on either stays derived
 * (it takes what is left); in an edit an empty side counts as 0. Nothing on an expense or an
 * income, whose parts each need a category. The last amount edit can no longer be undone: its
 * parts are gone.
 */
export function clearPartCategory(d: TransactionDraft, key: string): TransactionDraft {
  const part = d.parts.find((p) => p.key === key)
  if (d.kind !== 'transfer' || part === undefined || part.categoryId === null) return d
  const none = d.parts.find((p) => p.categoryId === null)
  const noUndo = { lastEdit: null, undo: null }
  if (none === undefined) {
    const cleared: DraftPart = { ...part, key: NO_CATEGORY_KEY, categoryId: null }
    return { ...d, ...noUndo, parts: d.parts.map((p) => (p === part ? cleared : p)) }
  }
  const amount = {} as Record<Side, MoneyAmount | null>
  for (const side of SIDES) {
    const a = none.amount[side]
    const b = part.amount[side]
    amount[side] =
      a !== null && b !== null ? sumMoney([a, b], a.currency) : d.mode === 'edit' ? (a ?? b) : null
  }
  return {
    ...d,
    ...noUndo,
    parts: d.parts.filter((p) => p !== part).map((p) => (p === none ? { ...p, amount } : p)),
  }
}

/**
 * Down to one part the split ends, its category typed as the single one (§6.5): the "No category"
 * part leaves none. Removing the only part leaves an empty split. A part held under a stand-in
 * (`PartStandIn`) has no category to type: left alone, it stays a part of the split (MTKR-312).
 */
export function removePart(d: TransactionDraft, key: string): TransactionDraft {
  const parts = d.parts.filter((p) => p.key !== key)
  if (parts.length === d.parts.length) return d
  const [last] = parts
  const standIn = last !== undefined && (d.standIns ?? []).some((s) => s.id === last.categoryId)
  if (parts.length === 1 && last !== undefined && !standIn) {
    return { ...d, split: false, parts: [], category: { value: last.categoryId } }
  }
  return { ...d, parts }
}

// --- the view ------------------------------------------------------------------------------

/** What `splitView` needs from the resolved draft. */
export interface SplitInput {
  /** Each part's typed amounts as they stand on their sides (one currency: one amount on both). */
  parts: { key: string; categoryId: ShortId | null; typed: Record<Side, MoneyAmount | null> }[]
  /** The totals as the dialog shows them; null where empty. */
  totals: Record<Side, MoneyAmount | null>
  currency: Record<Side, string>
  main: Side
  twoCurrencies: boolean
  /**
   * A new draft: untyped parts are derived. An edit derives nothing: a side not typed is empty
   * and counts as 0, so a changed total leaves a gap.
   */
  derive: boolean
  /** The part edited last (`lastEdit.key`), whose fix comes first. */
  lastEditKey: string | null
  /** The parts held under a stand-in (`PartStandIn`): no fix puts what is left into them. */
  standIns?: ReadonlySet<string>
  nameOf: (categoryId: ShortId | null) => string
}

const RATES_NOTE = 'Parts no longer share one rate'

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
      const typed = part.typed[side] ?? (input.derive ? null : zeroIn(input.currency[side]))
      if (typed !== null) state = typePart(state, part.key, side, typed)
    }
  }
  // Both totals are fixed (typed, or null: zero), so no market rate is needed.
  const { state: solved, warnings } = recompute(state, null)
  const mismatched = new Set(warnings.flatMap((w) => (w.kind === 'rate-mismatch' ? w.keys : [])))
  const hasRate = solved.total.from.value !== 0 && solved.total.to.value !== 0

  const parts = input.parts.map((part, i) => {
    const solvedPart = solved.parts[i]!
    const amount = {} as Record<Side, Shown<MoneyAmount | null>>
    for (const side of SIDES) {
      if (!input.derive && part.typed[side] === null) {
        amount[side] = { value: null, typed: true, source: null }
        continue
      }
      const typed = solvedPart.typed[side]
      const atRate = solvedPart.typed[other(side)] && hasRate && !mismatched.has(part.key)
      amount[side] = {
        value: solvedPart.amounts[side],
        typed,
        source: typed ? null : atRate ? "at the transaction's rate" : 'what is left',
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
    const fixable = parts.filter(
      (p) => p.categoryId === null || !(input.standIns?.has(p.categoryId) ?? false),
    )
    const last = fixable.find((p) => p.key === input.lastEditKey)
    const order = last ? [last, ...fixable.filter((p) => p !== last)] : fixable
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
  // Not on a side whose total is still empty: its parts share a zero, so one typed makes another
  // negative, and the missing total already keeps Save back.
  const below = (part: SplitView['parts'][number], side: Side) =>
    input.totals[side] !== null && (part.amount[side].value?.value ?? 0) < 0
  for (const part of parts) {
    if (SIDES.some((side) => below(part, side))) {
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
