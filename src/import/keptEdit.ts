import { sumMoney } from '../db/MoneyAmount'
import { sameNumber } from '../db/repositories/transactionRules'
import type { ShortId } from '../db/shortId'
import type { CategoryPart } from '../db/types'
import type { FeeSlot, KeptEdit, LineChoice } from './types'

// A kept edit holds a whole transaction, amounts included, made for the lines its dialog showed:
// one line, a "Combine into one" group (design §9.8) or a pair. So it is used only for a review
// line of exactly those lines (`LineChoice.edit_refs`). A grouping that changed since takes none
// of it, whatever changed it: a group shown apart under Seen before (Ignore selected), a group
// that lost a line (Remove file, an Import of some of its lines), a line paired since, another
// tab (the final review's third pass, (a)). The edit stays stored, so a group that comes back
// whole (Undo of an Ignore, Undo of an Import) has it again.

/**
 * The ids the transaction dialog holds a fee or interest-fee part under while it waits on its
 * first-time question (MTKR-312): never a tag's (a short id has letters and digits only), never
 * kept as a category. The dialog's Keep for import turns such a part into `KeptEdit.waiting`.
 */
export const FEE_STAND_IN: Readonly<Record<FeeSlot, ShortId>> = {
  fee: 'fee-waits' as ShortId,
  tax: 'tax-waits' as ShortId,
}

/** The fee slot a part held under `id` waits for, when `id` is a stand-in (`FEE_STAND_IN`); else null. */
export function feeSlotOf(id: string): FeeSlot | null {
  if (id === FEE_STAND_IN.fee) return 'fee'
  if (id === FEE_STAND_IN.tax) return 'tax'
  return null
}

/**
 * Whether the edit `choice` keeps on the staged line `ref` was made for exactly the staged lines
 * `refs` (`LineChoice.edit_refs`; none: `ref` alone).
 */
export function madeFor(choice: LineChoice, ref: string, refs: readonly string[]): boolean {
  const made = new Set(choice.edit_refs ?? [ref])
  const now = new Set(refs)
  return made.size === now.size && [...made].every((r) => now.has(r))
}

/**
 * The kept edit of the staged line `ref` (its `choice`) when it was made for exactly the lines
 * `refs` its review line holds (`madeFor`); else undefined.
 */
export function keptEditFor(
  choice: LineChoice | null,
  ref: string,
  refs: readonly string[],
): KeptEdit | undefined {
  if (choice === null || choice.edit === undefined) return undefined
  return madeFor(choice, ref, refs) ? choice.edit : undefined
}

/**
 * The choice of the staged line `ref` as the review plans its review line of `refs` by: without a
 * kept edit made for other lines (`keptEditFor`) and its refs; the rest of it as it is.
 */
export function choiceFor(
  choice: LineChoice | null,
  ref: string,
  refs: readonly string[],
): LineChoice | null {
  if (choice?.edit === undefined || keptEditFor(choice, ref, refs) !== undefined) return choice
  const { edit: _stale, edit_refs: _made, ...rest } = choice
  return rest
}

/**
 * `choice` without its kept edit and the tick keeping it gave (an untick stays): what is left of a
 * line whose edit is not to be used again (Combine, Split up; a line of the edit's gone for good),
 * the line proposed afresh. A choice with no edit is given back as it is; null when nothing is
 * left.
 */
export function withoutKeptEdit(choice: LineChoice | null): LineChoice | null {
  if (choice === null || choice.edit === undefined) return choice
  const { edit: _edit, edit_refs: _made, ...rest } = choice
  if (rest.ticked === true) delete rest.ticked
  return Object.keys(rest).length === 0 ? null : rest
}

/**
 * The main category of a kept edit, to keep as a rule ("Always") or for the other lines of its
 * text to follow (MATCH-14.12): its largest part that is not in `skip` (the fee's and the tax's
 * categories); when every part is (a line that is all fee, kept in that category), its largest
 * part. "To sort" (`toSort`) never is one, even when Pavel's own edit is in it: it is no answer
 * (the edit keeps it for its own line); nor is a fee part's stand-in (`FEE_STAND_IN`). Beside a
 * main part in "To sort", under a stand-in, or left out of the parts (they fall short of the
 * total), a fee or tax part is no main category either (MTKR-312): null when nothing else is left.
 */
export function mainCategoryOf(
  input: KeptEdit['input'],
  skip: ReadonlySet<string>,
  toSort: ReadonlySet<string>,
): ShortId | null {
  const size = (c: CategoryPart) => Math.abs(c.amount__from.value / 10 ** c.amount__from.scale)
  // A part with no category (a transfer's, MTKR-291) takes part in the ranking: when it is the
  // largest, the edit has no main category (category-optional design §2).
  const bySize = input.categories
    .filter(
      (c) =>
        c.category_id === null ||
        (!toSort.has(c.category_id) && feeSlotOf(c.category_id) === null),
    )
    .sort((a, b) => size(b) - size(a))
  const main = bySize.find((c) => c.category_id === null || !skip.has(c.category_id))
  if (main !== undefined) return main.category_id
  // Only a line that is all fee gives its fee category: every part is one, and they add up.
  const allFee =
    bySize.length === input.categories.length &&
    bySize.every((c) => c.amount__from.currency === input.amount__from.currency) &&
    bySize.length > 0 &&
    sameNumber(
      sumMoney(
        bySize.map((c) => c.amount__from),
        input.amount__from.currency,
      ),
      input.amount__from,
    )
  return allFee ? bySize[0]!.category_id : null
}

/**
 * The choice of the staged line `ref` as it bears on its review line of `refs`: without a kept
 * edit made for other lines (`choiceFor`), and without a "Combine into one" group fewer than two
 * of `refs` are in (`combineOf` gives each staged line's): a group that fell below two lines, or
 * whose lines show apart (under Seen before), groups nothing there. What is left is what Pavel
 * chose for that review line (the decision log's `by`).
 */
export function choiceOnLine(
  choice: LineChoice | null,
  ref: string,
  refs: readonly string[],
  combineOf: (ref: string) => string | undefined,
): LineChoice | null {
  const own = choiceFor(choice, ref, refs)
  const group = own?.combine
  if (group === undefined || refs.filter((r) => combineOf(r) === group).length >= 2) return own
  const { combine: _group, ...rest } = own!
  return rest
}
