import type { KeptEdit, LineChoice } from './types'

// A kept edit holds a whole transaction, amounts included, made for the lines its dialog showed:
// one line, a "Combine into one" group (design §9.8) or a pair. So it is used only for a review
// line of exactly those lines (`LineChoice.edit_refs`). A grouping that changed since takes none
// of it, whatever changed it: a group shown apart under Seen before (Ignore selected), a group
// that lost a line (Remove file, an Import of some of its lines), a line paired since, another
// tab (the final review's third pass, (a)). The edit stays stored, so a group that comes back
// whole (Undo of an Ignore, Undo of an Import) has it again.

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
