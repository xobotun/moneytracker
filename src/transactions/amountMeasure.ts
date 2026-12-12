/**
 * The maths behind `AmountInput.vue`'s measuring (MTKR-206): the guide's room, the split cell's
 * width, the big amount's fit and the overflow, over widths (px) the component measured. Pure:
 * no DOM, no state.
 */

/** The widths (px) of the guide's pieces: before the digits, the typed text and derived value, the suffix. */
export interface GuideRoom {
  sign: number
  minus: number
  before: number
  typed: number
  derived: number
  after: number
}

/** The big amount's font (rem), its floor and its line height: see `bigFit`. */
export const BIG = { size: 2.25, floor: 1.5, line: '2.5rem' } as const
/** A split cell's width in its digits' `ch`, the guide included. */
export const COMPACT_CH = { min: 7, max: 11 } as const
/** Slack (px) before a measure counts as overflowing. */
export const OVERFLOW_SLACK = 0.5
/** A change of the big font's share smaller than this is not applied (no jitter). */
export const FIT_EPSILON = 0.005

/** Everything before the digits: the sign, a derived value's minus, a symbol that comes first. */
export const leadWidth = (room: GuideRoom): number => room.sign + room.minus + room.before

/**
 * A split cell: the typed text overflows only past the widest content (`widest`, the ruler's width),
 * the suffix included (right-aligned, its room is inside the input). No typed text, or an
 * unmeasured ruler (0), never overflows.
 */
export function compactOverflowing(room: GuideRoom, widest: number): boolean {
  return (
    room.typed > 0 && widest > 0 && leadWidth(room) + room.typed + room.after > widest + OVERFLOW_SLACK
  )
}

/**
 * Left-aligned (the PC and big amounts): only the typed text must fit in `available`; the suffix
 * after it may be cut.
 */
export function typedOverflows(room: GuideRoom, available: number): boolean {
  return room.typed > 0 && leadWidth(room) + room.typed > available + OVERFLOW_SLACK
}

/**
 * The big amount's font as a share of `BIG.size`, in [floor / size, 1]. Every width but the padding
 * follows the font, so what is shown is weighed at full size (`current` undone): a shrunk font
 * never reads as room to spare. Returns `current` when the new share differs by no more than
 * `FIT_EPSILON` or is not a number (nothing measured, so nothing to weigh).
 */
export function bigFit(room: GuideRoom, available: number, current: number): number {
  const natural = (leadWidth(room) + room.typed + room.derived + room.after) / current
  const next = Math.min(1, Math.max(BIG.floor / BIG.size, available / natural))
  return Number.isFinite(next) && Math.abs(next - current) > FIT_EPSILON ? next : current
}

/** The width of a split cell's box as a CSS `clamp`: what it shows, between `COMPACT_CH`'s bounds. */
export function compactBoxWidth(pad: string, room: GuideRoom): string {
  const pads = `${pad} + ${pad} + 2px`
  const content = leadWidth(room) + room.typed + room.derived + room.after
  return `clamp(calc(${COMPACT_CH.min}ch + ${pads}), calc(${content}px + ${pads}), calc(${COMPACT_CH.max}ch + ${pads}))`
}

/**
 * The input's padding: the typed text starts after what comes first, and (a split cell,
 * right-aligned) ends before the suffix, both only while the guide shows (not `overflowing`).
 */
export function inputPadding(
  pad: string,
  room: GuideRoom,
  opts: { overflowing: boolean; compact: boolean },
): { paddingLeft: string; paddingRight: string } {
  return {
    paddingLeft: opts.overflowing ? pad : `calc(${pad} + ${leadWidth(room)}px)`,
    paddingRight: opts.compact && !opts.overflowing ? `calc(${pad} + ${room.after}px)` : pad,
  }
}
