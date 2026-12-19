// The category parts a MoneyLover split writes on one row of the app
// (docs/plans/2026-12-19-moneylover-import-design.md §6.2 S1–S6, §3.5, §8 R5–R7): one part per
// mapped category, both of the row's totals kept, the bank's fee part kept as the bank wrote it,
// and whether the row still holds the parts a line wrote. Each side's parts add up exactly to that
// side's total (`assertParts`, src/db/repositories/transactionRules.ts). Pure.

import { moneyAmount, sumMoney, type MoneyAmount } from '../../db/MoneyAmount'
import type { ShortId } from '../../db/shortId'
import type { CategoryPart, Transaction } from '../../db/types'
import { sameNumber } from '../../db/repositories/transactionRules'
import { finestDecimals } from '../../format/currency'
import { inProportion } from '../reviewPatch'
import { ML_TOLERANCES } from '../tolerances'
import type { MoneyLoverChoice, WrittenFields } from '../types'
import { unitScale } from './numbers'

type Side = 'from' | 'to'
type Key = 'amount__from' | 'amount__to'
const KEY = { from: 'amount__from', to: 'amount__to' } as const
const SIDES: readonly Side[] = ['from', 'to']
const otherSide = (side: Side): Side => (side === 'from' ? 'to' : 'from')

export interface SplitMember {
  ref: string
  amount: MoneyAmount
  category: ShortId | null | undefined // undefined: unmapped; null: "No category"
}

export interface SplitInput {
  row: Transaction
  leg: ShortId
  members: readonly SplitMember[] // signed as the account saw them
  feePart: CategoryPart | null // the fee part a statement line's `written.fee_part` names
  feeCategory: ShortId | null
  written: WrittenFields | null // this group's baseline from an earlier Import
  resolve: (id: ShortId) => ShortId | null // tag ids through merges (`tagResolver`)
}

export type SplitOutcome =
  | { kind: 'parts'; categories: CategoryPart[]; highlight: boolean } // S1–S4
  | { kind: 'single'; category_id: ShortId | null } // S1a: no split, a plain augment; null: "No category" (a transfer's)
  | { kind: 'waits_category'; refs: string[] } // S6
  | { kind: 'waits_his_split' } // S5, R6: "Keep mine" is the default
  | { kind: 'waits_fee' } // S4: the fee is bigger than the largest part

// ---------- exact amounts ----------

const abs = (v: bigint) => (v < 0n ? -v : v)
const unitsAt = (m: MoneyAmount, scale: number) => BigInt(m.value) * 10n ** BigInt(scale - m.scale)
const money = (v: bigint, scale: number, currency: string) => moneyAmount(Number(v), scale, currency)
const negated = (m: MoneyAmount) => moneyAmount(-m.value, m.scale, m.currency)

/**
 * `sideHolds`' tolerance: one step of `currency`'s finest decimals (0.01 €) in units of `scale`;
 * the smallest step at `scale` when the currency's is finer. A bank's rescale rounding, not the
 * matching's "one minor unit off" (S3, `unitScale`).
 */
const minorUnit = (currency: string, scale: number) =>
  10n ** BigInt(Math.max(0, scale - finestDecimals(currency)))

/**
 * S3's one minor unit (M8) in units of `scale`, of the amounts the groups compared: the leg's total
 * and the members as MoneyLover wrote them (`unitScale`, as T9's `findGroups` measures a split
 * off). 0 when the unit is finer than `scale`: then only an exact sum passes.
 */
function splitUnit(total: MoneyAmount, members: readonly Mapped[], scale: number): bigint {
  const d = unitScale(total.currency, [total.scale, ...members.map((m) => m.amount.scale)])
  return d <= scale ? BigInt(ML_TOLERANCES.minorUnits) * 10n ** BigInt(scale - d) : 0n
}

/** The index of the largest value by size, the first of equals (as the bank's `mainOf`). */
function largestOf(values: readonly bigint[]): number {
  let main = 0
  values.forEach((v, i) => {
    if (abs(v) > abs(values[main]!)) main = i
  })
  return main
}

/** A tag id through merges, or itself when it leads nowhere (a deleted tag still compares as itself). */
function idOf(id: ShortId | null, resolve: SplitInput['resolve']): ShortId | null {
  return id === null ? null : (resolve(id) ?? id)
}

/** The row's own part that is the bank's fee part (`feePart`'s category, through merges), if the row has it. */
function feePartOf(
  row: Transaction,
  feePart: CategoryPart | null,
  resolve: SplitInput['resolve'],
): CategoryPart | undefined {
  if (feePart === null || feePart.category_id === null) return undefined
  const id = idOf(feePart.category_id, resolve)
  return row.categories.find((c) => c.category_id !== null && idOf(c.category_id, resolve) === id)
}

/** The side of `row` the leg's account is on. */
function sideOfLeg(row: Transaction, leg: ShortId): Side {
  if (row.account_id__from === leg) return 'from'
  if (row.account_id__to === leg) return 'to'
  throw new Error(`The account ${leg} is no leg of the transaction ${row.id}`)
}

const isTransfer = (row: Transaction) => row.account_id__from !== null && row.account_id__to !== null

// ---------- the split ----------

interface Mapped {
  category: ShortId | null
  amount: MoneyAmount
}

/**
 * The parts of a confirmed split on the row (S1–S4): the members folded by category, on the leg's
 * side as the row holds money (what leaves is positive where it leaves); the bank's fee part kept
 * as it is, and the fee taken out of the largest part, unless a member in the fee's category holds
 * exactly the fee: that member is the fee part (MTKR-326). A difference of one minor unit goes to
 * the largest part, highlighted (S3, M8); a larger one (a row the bank rescaled since, R5) is
 * spread in proportion. The other side follows in proportion, its fee part kept, the rounding
 * remainder on the largest part (S2). Waits (`waits_fee`) when the largest part cannot carry the
 * fee, or when a member's category is the fee part's and it is not exactly the fee (a category
 * takes one part).
 */
function builtParts(
  input: SplitInput,
  members: readonly Mapped[],
  side: Side,
  fee: CategoryPart | undefined,
): SplitOutcome {
  const { row, resolve } = input
  const near: Key = KEY[side]
  const far: Key = KEY[otherSide(side)]
  const total = row[near]
  const folded: Mapped[] = []
  for (const m of members) {
    if (m.amount.currency !== total.currency) {
      throw new Error(`A member in ${m.amount.currency} on a side in ${total.currency}`)
    }
    const amount = side === 'from' ? negated(m.amount) : m.amount
    const i = folded.findIndex((f) => f.category === m.category)
    const same = folded[i]
    if (same) folded[i] = { ...same, amount: sumMoney([same.amount, amount], total.currency) }
    else folded.push({ category: m.category, amount })
  }

  let parts = folded
  let feeHeld = false
  if (fee !== undefined) {
    const feeId = idOf(fee.category_id, resolve)
    const feeIds = new Set([feeId, idOf(input.feeCategory, resolve)].filter((id) => id !== null))
    const held = folded.findIndex(
      (f) =>
        f.category !== null &&
        feeIds.has(f.category) &&
        fee[near].value !== 0 &&
        sameNumber(f.amount, fee[near]),
    )
    if (held >= 0) {
      parts = folded.filter((_, i) => i !== held)
      feeHeld = true
    }
    if (parts.length === 0 || parts.some((p) => p.category === feeId)) return { kind: 'waits_fee' }
  }

  const scale = Math.max(total.scale, fee?.[near].scale ?? 0, ...parts.map((p) => p.amount.scale))
  const values = parts.map((p) => unitsAt(p.amount, scale))
  const main = largestOf(values)
  if (fee !== undefined && !feeHeld) {
    const before = values[main]!
    const after = before - unitsAt(fee[near], scale)
    if (after === 0n || after < 0n !== before < 0n) return { kind: 'waits_fee' }
    values[main] = after
  }
  const target = unitsAt(total, scale) - (fee === undefined ? 0n : unitsAt(fee[near], scale))
  const diff = target - values.reduce((a, b) => a + b, 0n)
  let nearParts: MoneyAmount[]
  let highlight = false
  if (abs(diff) <= splitUnit(total, members, scale)) {
    values[main]! += diff
    highlight = diff !== 0n
    nearParts = values.map((v) => money(v, scale, total.currency))
  } else {
    // Matching joins a group only exact or one minor unit off (M7, M8, M9): a bigger difference
    // comes only from the bank changing the row after an earlier Import.
    if (input.written === null) {
      throw new Error(`A split ${diff} units off its leg on a first import`)
    }
    nearParts = inProportion(
      values.map((v) => money(v, scale, total.currency)),
      money(target, scale, total.currency),
    )
  }
  const farTotal =
    fee === undefined ? row[far] : sumMoney([row[far], negated(fee[far])], row[far].currency)
  const farParts = inProportion(nearParts, farTotal)
  const categories: CategoryPart[] = parts.map((p, i) =>
    side === 'from'
      ? { category_id: p.category, amount__from: nearParts[i]!, amount__to: farParts[i]! }
      : { category_id: p.category, amount__from: farParts[i]!, amount__to: nearParts[i]! },
  )
  return { kind: 'parts', categories: fee === undefined ? categories : [...categories, fee], highlight }
}

/**
 * What a split group writes on its row (S1–S6, R5, R6):
 * - a member with no mapped category (or one deleted since, or "No category" on a row that is not
 *   a transfer, where a part needs a category) makes it wait on the category question (S6);
 * - this group's parts still held (`partsHold`, R5) are rewritten;
 * - members all of one category are no split (S1a): a plain augment, the category offered; all
 *   "No category" (only on a transfer) is `single` with null, so no parts are written or recorded;
 * - parts Pavel made himself (several parts no line wrote, S5; the group's parts edited since,
 *   R6) wait with "Keep mine" by default (`split` absent or 'mine'); "Use MoneyLover's split"
 *   ('moneylover') writes the split;
 * - otherwise the split's parts (S1–S4, `builtParts`).
 */
export function splitOutcome(input: SplitInput, choice: MoneyLoverChoice['split']): SplitOutcome {
  const { row, members, resolve, written } = input
  if (members.length === 0) throw new Error('A split needs its members')
  const transfer = isTransfer(row)
  const waiting: string[] = []
  const mapped: Mapped[] = []
  for (const m of members) {
    const category = m.category === undefined || m.category === null ? m.category : resolve(m.category)
    if (category === undefined || (category === null && (m.category !== null || !transfer))) {
      waiting.push(m.ref)
    } else mapped.push({ category, amount: m.amount })
  }
  if (waiting.length > 0) return { kind: 'waits_category', refs: waiting }

  const side = sideOfLeg(row, input.leg)
  const fee = feePartOf(row, input.feePart, resolve)
  const build = () => builtParts(input, mapped, side, fee)
  const first = mapped[0]!.category
  const single: SplitOutcome | null = mapped.every((m) => m.category === first)
    ? { kind: 'single', category_id: first }
    : null
  const takeHis = choice !== 'moneylover'

  if (written?.categories !== undefined) {
    if (partsHold(written, row, resolve, input.feePart)) return build()
    return single ?? (takeHis ? { kind: 'waits_his_split' } : build())
  }
  if (single !== null) return single
  const his = row.categories.filter((c) => c !== fee).length > 1
  return his && takeHis ? { kind: 'waits_his_split' } : build()
}

// ---------- "still holds" (§3.5) ----------

/** The parts other than the fee part's category, folded by category through merges. */
function foldedParts(
  parts: readonly CategoryPart[],
  feeId: ShortId | null | undefined,
  resolve: SplitInput['resolve'],
): Map<ShortId | null, CategoryPart> | null {
  const out = new Map<ShortId | null, CategoryPart>()
  for (const part of parts) {
    const id = idOf(part.category_id, resolve)
    if (feeId !== undefined && id !== null && id === feeId) continue
    const same = out.get(id)
    if (same === undefined) {
      out.set(id, { ...part, category_id: id })
      continue
    }
    for (const key of [KEY.from, KEY.to]) {
      if (same[key].currency !== part[key].currency) return null
    }
    out.set(id, {
      category_id: id,
      amount__from: sumMoney([same.amount__from, part.amount__from], part.amount__from.currency),
      amount__to: sumMoney([same.amount__to, part.amount__to], part.amount__to.currency),
    })
  }
  return out
}

/**
 * Whether one side of the row still holds the parts as written: each part at its written amount
 * scaled by the side's total now over its total then (a bank line that rescaled the parts in
 * proportion, or split its fee off them in proportion, `withSideAmount`), or every part but the
 * written largest at its written amount (a bank line whose fee or new total the main part alone
 * took, `withFeeFromMain`); within one minor unit.
 */
function sideHolds(
  then: ReadonlyMap<ShortId | null, CategoryPart>,
  now: ReadonlyMap<ShortId | null, CategoryPart>,
  key: Key,
): boolean {
  const ids = [...then.keys()]
  const was = ids.map((id) => then.get(id)![key])
  const is = ids.map((id) => now.get(id)![key])
  const currency = was[0]!.currency
  if ([...was, ...is].some((m) => m.currency !== currency)) return false
  const scale = Math.max(finestDecimals(currency), ...was.map((m) => m.scale), ...is.map((m) => m.scale))
  const unit = minorUnit(currency, scale)
  const a = was.map((m) => unitsAt(m, scale))
  const b = is.map((m) => unitsAt(m, scale))
  const totalThen = a.reduce((x, y) => x + y, 0n)
  const totalNow = b.reduce((x, y) => x + y, 0n)
  // The written largest (the first of equals, as the bank picks it) takes the rounding remainder
  // of a rescale (`inProportion`) and the whole change of a main-only one: the totals pin it once
  // the others hold, so it is not compared itself.
  const main = largestOf(a)
  const isMain = (i: number) => i === main
  const scaled =
    totalThen === 0n
      ? a.every((v, i) => abs(b[i]! - v) <= unit)
      : a.every(
          (v, i) => isMain(i) || abs(b[i]! * totalThen - v * totalNow) <= unit * abs(totalThen),
        )
  return scaled || a.every((v, i) => isMain(i) || abs(b[i]! - v) <= unit)
}

/**
 * §3.5: the row still holds the parts the line wrote: same categories (through `resolve`, on both
 * sides of the comparison, as a tag merge never rewrites `import_lines`), each at its written amount
 * scaled by total now / total then within one minor unit, the bank's fee part left out (also
 * when the bank took its fee or a new total from the main part alone), on both sides of the row.
 * A line that wrote no parts holds nothing to compare, so it holds.
 */
export function partsHold(
  written: WrittenFields,
  row: Transaction,
  resolve: SplitInput['resolve'],
  feePart: CategoryPart | null,
): boolean {
  if (written.categories === undefined) return true
  const feeId =
    feePart === null || feePart.category_id === null ? undefined : idOf(feePart.category_id, resolve)
  const then = foldedParts(written.categories, feeId, resolve)
  const now = foldedParts(row.categories, feeId, resolve)
  if (then === null || now === null || then.size !== now.size) return false
  if ([...then.keys()].some((id) => !now.has(id))) return false
  if (then.size === 0) return true
  return SIDES.every((side) => sideHolds(then, now, KEY[side]))
}
