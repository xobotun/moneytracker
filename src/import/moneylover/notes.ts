// The note a MoneyLover line writes on a row of the app (docs/plans/2026-12-19-moneylover-import-design.md
// §6.1, §3.5, §8 R2–R4): MoneyLover's own transfer wording left out, a split's notes joined into
// one text (S7), and what the note does against the description the row has now: fill an empty
// one, leave an equal one, keep Pavel's with MoneyLover's offered beside it, and update what the
// line wrote while the row still holds it. Pure.

import type { MoneyAmount } from '../../db/MoneyAmount'
import type { Transaction } from '../../db/types'
import type { MoneyLoverChoice, ParsedLine, WrittenFields } from '../types'

/** MoneyLover's own wording of a transfer row's note, lower case (R-transfer-names, design §2). */
const TRANSFER_WORDING = ['send to ', 'received from '] as const

/**
 * The note a line writes: the Note column, null when empty, and null when it starts (trimmed, any
 * case) with MoneyLover's wording "Send to " or "Received from ". A one-sided transfer row (a row
 * in a learned transfer category with another note) writes its note. The note is trimmed.
 */
export function mlNote(line: ParsedLine): string | null {
  const note = line.text.trim()
  if (note === '') return null
  const lower = note.toLowerCase()
  return TRANSFER_WORDING.some((w) => lower.startsWith(w)) ? null : note
}

// ---------- a split's notes as one text (S7, MLOVER-05.6) ----------

/** A decimal number as digits and a scale (18.5 → 185n, 1). */
interface Decimal {
  digits: bigint
  scale: number
}

function sameDecimal(a: Decimal, b: Decimal): boolean {
  const scale = Math.max(a.scale, b.scale)
  return a.digits * 10n ** BigInt(scale - a.scale) === b.digits * 10n ** BigInt(scale - b.scale)
}

/**
 * A word that is a number, with what may stand before it (a sign, a currency sign, a bracket) and
 * after it: the number itself "30", "30.5", "30.00" or "30,00". A number with more than two
 * decimals or with a thousands separator ("1,980.00", "18.000") is none, as the MoneyLover matching
 * reads a note's numbers (M6a, `numbersNamed` in Task 9's groups.ts): the two must agree.
 */
const NUMBER_WORD = /^[([{]*[+\-−]?\p{Sc}?(\d+)(?:[.,](\d{1,2}))?\p{Sc}?[)\]}.,;:!?]*$/u

/** Whether `word` is a number (with its sign, currency sign, brackets or end mark) worth `total`. */
function isTotal(word: string, total: Decimal): boolean {
  const m = NUMBER_WORD.exec(word)
  if (m === null) return false
  const fraction = m[2] ?? ''
  return sameDecimal({ digits: BigInt(m[1]! + fraction), scale: fraction.length }, total)
}

/** Marks left at either end once a number is taken out ("Shop -" → "Shop"). */
const LOOSE_ENDS = /^[\s\-–—:,;/|]+|[\s\-–—:,;/|]+$/g

/** The note with every number worth the bank's total taken out (by value: "18" and "18.00" alike), trimmed; null when nothing is left. */
function withoutTotal(note: string, total: Decimal): string | null {
  const words = note.trim().split(/\s+/)
  const kept = words.filter((w) => !isTotal(w, total))
  const text = kept.length === words.length ? note.trim() : kept.join(' ').replace(LOOSE_ENDS, '')
  return text === '' ? null : text
}

/** How two notes are compared: letter case and runs of spaces ignored. */
const keyOf = (note: string) => note.toLowerCase().replace(/\s+/g, ' ')

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

/** Whether `inner` stands in `outer` as whole words (so "Bus" is not in "Business"). */
function containsWords(outer: string, inner: string): boolean {
  for (let at = outer.indexOf(inner); at !== -1; at = outer.indexOf(inner, at + 1)) {
    const before = outer[at - 1]
    const after = outer[at + inner.length]
    const bounded = (c: string | undefined) => c === undefined || !LETTER_OR_DIGIT.test(c)
    if (bounded(before) && bounded(after)) return true
  }
  return false
}

/**
 * A group's notes as one text (S7, MLOVER-05.6), from the notes its lines write (`mlNote`'s), in
 * file order: a number worth the bank's total (`total`, either sign) taken out of each, notes equal
 * but for letter case kept once (the first), a note that stands as whole words in another dropped,
 * the rest joined by "; " in file order. Null when no note is left.
 */
export function joinedNote(notes: readonly (string | null)[], total: MoneyAmount): string | null {
  const bank: Decimal = { digits: BigInt(Math.abs(total.value)), scale: total.scale }
  const cleaned = notes.flatMap((n) => {
    const text = n === null ? null : withoutTotal(n, bank)
    return text === null ? [] : [text]
  })
  // Equal notes first, so two equal notes never drop each other as contained.
  const once = cleaned.filter((n, i) => cleaned.findIndex((m) => keyOf(m) === keyOf(n)) === i)
  const kept = once.filter(
    (n, i) => !once.some((m, j) => j !== i && containsWords(keyOf(m), keyOf(n))),
  )
  return kept.length === 0 ? null : kept.join('; ')
}

// ---------- what the note does on a row (W1–W3, R2–R4) ----------

export interface NoteWrite {
  description__user: string | null | undefined // undefined: leaves the row's note alone
  written: Pick<WrittenFields, 'description__user' | 'description_kept'>
  offers: ('moneylover' | 'both')[] // offered beside his note (W3, R3)
  ticked: boolean
}

const OFFERS: NoteWrite['offers'] = ['moneylover', 'both']

/** The baseline of a note written as `text`, with Pavel's kept part when there is one. */
function baseline(text: string, kept: string | undefined): NoteWrite['written'] {
  return kept === undefined
    ? { description__user: text }
    : { description__user: text, description_kept: kept }
}

/** A write of `text`, or none when the row holds it already. */
function writing(row: Pick<Transaction, 'description__user'>, text: string | null) {
  return text === row.description__user ? undefined : text
}

/** MoneyLover's part of the note a line wrote: the text after Pavel's kept part; null when it wrote his part alone. */
function moneyLoverPart(was: string, kept: string | undefined): string | null {
  if (kept === undefined) return was
  if (was === kept) return null
  return was.startsWith(`${kept}; `) ? was.slice(kept.length + 2) : was
}

/**
 * What a line's note does on `row` (W1–W3, R2–R4), given what it wrote before (`written`, null on
 * a first import) and Pavel's choice. A note never makes a line wait: it is always ticked.
 * - The row still holds the note the line wrote (`noteHolds`): it is updated to the new note, after
 *   Pavel's kept part ("Keep both") when there is one; with no note left in MoneyLover, to his kept
 *   part alone, or emptied (R2).
 * - The row's note is not the line's, and MoneyLover's is the one the line wrote then: Pavel's
 *   edit stands, nothing is offered, and the line keeps its record as it was (R1).
 * - Otherwise as on a first import (R3, R4): an empty description takes the note (W1); an equal
 *   one is left, the line recording no note (W2); another one stays, with "Use MoneyLover's" and
 *   "Keep both" offered, and `choice` applies them (W3). "Keep both" writes his, "; ", then
 *   MoneyLover's, and records his part as `description_kept`.
 * `written` is the baseline the line records: what it wrote that the row then holds.
 */
export function noteWrite(
  row: Pick<Transaction, 'description__user'>,
  note: string | null,
  written: WrittenFields | null,
  choice: MoneyLoverChoice['note'],
): NoteWrite {
  const done = (
    description__user: string | null | undefined,
    base: NoteWrite['written'] = {},
    offers: NoteWrite['offers'] = [],
  ): NoteWrite => ({ description__user, written: base, offers, ticked: true })
  const was = written?.description__user
  const kept = written?.description_kept
  if (written !== null && was !== undefined && noteHolds(written, row)) {
    if (note === null) {
      return kept === undefined ? done(writing(row, null)) : done(writing(row, kept), baseline(kept, kept))
    }
    const text = kept === undefined ? note : `${kept}; ${note}`
    return done(writing(row, text), baseline(text, kept))
  }
  if (note === null) return done(undefined)
  if (was !== undefined && moneyLoverPart(was, kept) === note) {
    // R1: MoneyLover's note is unchanged; Pavel's edit stands, and the record stays as it was, so
    // a rewrite of the group's record never turns his erased note into an empty one to fill.
    return done(undefined, baseline(was, kept))
  }
  const his = (row.description__user ?? '').trim()
  if (his === '') return done(note, baseline(note, undefined))
  if (his === note) return done(undefined)
  if (choice === 'moneylover') return done(note, baseline(note, undefined), OFFERS)
  if (choice === 'both') {
    const text = `${his}; ${note}`
    return done(text, baseline(text, his), OFFERS)
  }
  return done(undefined, {}, OFFERS)
}

/**
 * §3.5: the row still holds the note the line wrote: its description is exactly the text the line
 * recorded. A line that wrote no note holds nothing to compare, so it holds.
 */
export function noteHolds(
  written: WrittenFields,
  row: Pick<Transaction, 'description__user'>,
): boolean {
  return written.description__user === undefined || written.description__user === row.description__user
}
