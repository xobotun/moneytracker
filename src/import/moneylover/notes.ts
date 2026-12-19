// The note a MoneyLover line writes on a row of the app (docs/plans/2026-12-19-moneylover-import-design.md
// §6.1, §3.5, §8 R2–R4): MoneyLover's own transfer wording left out, a split's notes joined into
// one text (S7), and what the note does against the description the row has now: fill an empty
// one, leave an equal one, keep Pavel's with MoneyLover's offered beside it, and update what the
// line wrote while the row still holds it. Pure.

import type { MoneyAmount } from '../../db/MoneyAmount'
import type { Transaction } from '../../db/types'
import type { MoneyLoverChoice, ParsedLine, WrittenFields } from '../types'
import { sideOfNote } from './reader'

/**
 * The note a line writes: the Note column, null when empty, and null when it starts (trimmed, any
 * case) with MoneyLover's wording "Send to " or "Received from ". A one-sided transfer row (a row
 * in a learned transfer category with another note) writes its note. The note is trimmed.
 */
export function mlNote(line: ParsedLine): string | null {
  const note = line.text.trim()
  if (note === '') return null
  return sideOfNote(note) === null ? note : null // the reader's rule (R-transfer-names)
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

/** The bank's total as a note may write it: its value and its currency's code, lower case. */
interface Total extends Decimal {
  code: string
}

/** `word` without the total's currency code written against it ("18.00EUR", "EUR18"). */
function withoutCode(word: string, code: string): string {
  const lower = word.toLowerCase()
  if (lower.length > code.length && lower.endsWith(code) && /\d/.test(word[word.length - code.length - 1]!)) {
    return word.slice(0, -code.length)
  }
  if (lower.length > code.length && lower.startsWith(code) && /\d/.test(word[code.length]!)) {
    return word.slice(code.length)
  }
  return word
}

/** Whether `word` is a number (with its sign, currency sign or code, brackets or end mark) worth `total`. */
function isTotal(word: string, total: Total): boolean {
  const m = NUMBER_WORD.exec(withoutCode(word, total.code))
  if (m === null) return false
  const fraction = m[2] ?? ''
  return sameDecimal({ digits: BigInt(m[1]! + fraction), scale: fraction.length }, total)
}

/** Whether `word` is a currency sign or the total's currency code alone ("€", "EUR,"). */
function isCurrency(word: string, total: Total): boolean {
  const bare = word.replace(/^[([{]+|[)\]}.,;:!?]+$/g, '')
  return /^\p{Sc}+$/u.test(bare) || bare.toLowerCase() === total.code
}

/** Marks left at either end once a number is taken out ("Shop -" → "Shop"). */
const LOOSE_ENDS = /^[\s\-–—:,;/|]+|[\s\-–—:,;/|]+$/g

/**
 * The note with every number worth the bank's total taken out (by value: "18" and "18.00" alike),
 * with a currency sign or the total's currency code standing next to it ("18,00 €", "EUR 18"),
 * trimmed; null when nothing is left.
 */
function withoutTotal(note: string, total: Total): string | null {
  const words = note.trim().split(/\s+/)
  const numbers = words.map((w) => isTotal(w, total))
  const out = words.map(
    (w, i) =>
      numbers[i] || (isCurrency(w, total) && (numbers[i - 1] === true || numbers[i + 1] === true)),
  )
  const kept = words.filter((_, i) => !out[i])
  const text = kept.length === words.length ? note.trim() : kept.join(' ').replace(LOOSE_ENDS, '')
  return text === '' ? null : text
}

/** A decimal number of a note ("9.00", "9,5"), as T9's shapes write it. */
const DECIMAL = /(?<![\d.,])(\d+)[.,](\d{1,2})(?![.,]?\d)/g

/**
 * How two notes are compared: letter case and runs of spaces ignored, and each number by its
 * value ("Lunch 9.00" is "lunch 9", "9,50" is "9.5").
 */
function keyOf(note: string): string {
  return note
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(DECIMAL, (_, whole: string, fraction: string) => {
      const digits = fraction.replace(/0+$/, '')
      return digits === '' ? whole : `${whole}.${digits}`
    })
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u
const DIGIT = /\d/

/**
 * Whether `inner` stands in `outer` as whole words: so "Bus" is not in "Business", and "Room 1"
 * is not in "Room 1.5" (a decimal mark between digits joins them).
 */
function containsWords(outer: string, inner: string): boolean {
  const joins = (mark: string | undefined, digit: string | undefined, end: string | undefined) =>
    (mark === '.' || mark === ',') && DIGIT.test(digit ?? '') && DIGIT.test(end ?? '')
  for (let at = outer.indexOf(inner); at !== -1; at = outer.indexOf(inner, at + 1)) {
    const before = outer[at - 1]
    const after = outer[at + inner.length]
    const bounded = (c: string | undefined) => c === undefined || !LETTER_OR_DIGIT.test(c)
    if (!bounded(before) || !bounded(after)) continue
    if (joins(before, outer[at - 2], inner[0])) continue
    if (joins(after, outer[at + inner.length + 1], inner[inner.length - 1])) continue
    return true
  }
  return false
}

/**
 * Notes as one text, S7's way: notes equal but for letter case, spacing or how a number is
 * written kept once (the first), a note that stands as whole words in another dropped, the rest
 * joined by "; " in their order. Null when none is given.
 */
function together(notes: readonly string[]): string | null {
  // Equal notes first, so two equal notes never drop each other as contained.
  const once = notes.filter((n, i) => notes.findIndex((m) => keyOf(m) === keyOf(n)) === i)
  const kept = once.filter(
    (n, i) => !once.some((m, j) => j !== i && containsWords(keyOf(m), keyOf(n))),
  )
  return kept.length === 0 ? null : kept.join('; ')
}

/** Whether `note` says nothing `his` does not: equal to it as S7 compares, or standing in it as whole words. */
function within(his: string, note: string): boolean {
  return keyOf(his) === keyOf(note) || containsWords(keyOf(his), keyOf(note))
}

/**
 * A group's notes as one text (S7, MLOVER-05.6), from the notes its lines write (`mlNote`'s), in
 * file order: a number worth the bank's total (`total`, either sign) taken out of each, with a
 * currency sign or code beside it; then `together`: notes equal but for letter case, spacing or
 * how a number is written kept once (the first), a note that stands as whole words in another
 * dropped, the rest joined by "; " in file order. Null when no note is left.
 */
export function joinedNote(notes: readonly (string | null)[], total: MoneyAmount): string | null {
  const bank: Total = {
    digits: BigInt(Math.abs(total.value)),
    scale: total.scale,
    code: total.currency.toLowerCase(),
  }
  return together(
    notes.flatMap((n) => {
      const text = n === null ? null : withoutTotal(n, bank)
      return text === null ? [] : [text]
    }),
  )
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
 * What a line's note does on `row` (W1–W3, R1–R4), given what it wrote before (`written`, null on
 * a first import) and Pavel's choice. A note never makes a line wait: it is always ticked.
 * - The row still holds the note the line wrote (`noteHolds`): it is updated to the new note, after
 *   Pavel's kept part ("Keep both") when there is one, never repeating it (`together`); with no
 *   note left in MoneyLover, to his kept part alone, or emptied (R2).
 * - Otherwise his note is his edit, and a record it no longer holds stays as it was (`written`),
 *   so that edit is told on every later import, also after a group's record is rewritten:
 *   - MoneyLover's note is the one the line wrote then: his edit stands, nothing offered (R1);
 *   - his note says it already (equal as S7 compares, or holding it as whole words): nothing
 *     written, nothing offered (W2);
 *   - an empty description takes the note on a first import, or when the line wrote no note (W1,
 *     R4); one he erased since stays empty, with "Use MoneyLover's" offered (R3);
 *   - another one stays, with "Use MoneyLover's" and "Keep both" offered (W3, R3).
 *   `choice` applies only to these offers. "Keep both" writes his, "; ", then MoneyLover's, never
 *   repeating a note, and records his part as `description_kept`.
 * `written` is the baseline the line records.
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
    const text = kept === undefined ? note : together(note === null ? [kept] : [kept, note])
    return text === null ? done(writing(row, null)) : done(writing(row, text), baseline(text, kept))
  }
  const record = was === undefined ? {} : baseline(was, kept)
  if (note === null) return done(undefined, record)
  if (was !== undefined && moneyLoverPart(was, kept) === note) return done(undefined, record) // R1
  const his = (row.description__user ?? '').trim()
  if (his !== '' && within(his, note)) return done(undefined, record) // W2
  if (his === '' && was === undefined) return done(note, baseline(note, undefined)) // W1, R4
  const offers: NoteWrite['offers'] = his === '' ? ['moneylover'] : OFFERS // R3: he erased it
  if (choice === 'moneylover' || (choice === 'both' && his === '')) {
    return done(note, baseline(note, undefined), offers)
  }
  if (choice === 'both') {
    const text = together([his, note])!
    return done(text, baseline(text, his), offers)
  }
  return done(undefined, record, offers)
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
