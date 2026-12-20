// The words the MoneyLover review shows (moneylover design §5–§9; build plan Task 16, "Words"):
// each choice, offer, fold and why in one place, so the page and the tests read the same text.
// Internal names (`joined`, `skipped`, `augment`) never reach the screen. Amounts are written
// without a sign, at the currency's usual decimals at least ("12.40"); days as "3 Nov". Pure.

import type { MoneyAmount } from '../../db/MoneyAmount'
import { decimalString, usualDecimals } from '../../format/currency'
import { unitScale } from './numbers'
import type { MoneyLoverFold } from './types'

/** The labels of the choices and offers (Global Constraints, "Words"). */
export const ML_WORDS = {
  augment: 'Augment',
  add: 'Add',
  ignore: 'Ignore',
  useMoneyLovers: "Use MoneyLover's",
  keepBoth: 'Keep both',
  useCategory: "Use MoneyLover's category",
  oneCharge: 'These rows are one charge',
  notOneCharge: 'These rows are not one charge',
  addAsNew: 'Add as a new row',
  pick: 'Pick one of my rows…',
  keepMine: 'Keep mine',
  useSplit: "Use MoneyLover's split",
  deleteRow: 'No longer in MoneyLover: delete the row it made',
  keepIt: 'Keep it',
  takeEarlier: 'It is the row imported before',
  newRow: 'It is a new row',
  deleteStray: 'Delete this copy',
} as const

/** What each fold is shown under (MLOVER-02.3, 02.7, 07.1). */
export const FOLD_WORDS: Readonly<Record<MoneyLoverFold, string>> = {
  account_ignored: 'Account ignored',
  account_asked: 'Waits for its account to be answered',
  waits_for_statement: "Waits for the bank's statement",
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A day 'YYYY-MM-DD' as "3 Nov". */
export function dayWords(day: string): string {
  return `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`
}

/** An amount without its sign, at the currency's usual decimals at least: "12.40". */
export function amountWords(m: MoneyAmount): string {
  const scale = Math.max(m.scale, usualDecimals(m.currency))
  const value = BigInt(Math.abs(m.value)) * 10n ** BigInt(scale - m.scale)
  return decimalString(value, scale)
}

/** A quoted MoneyLover note or category for a sentence; "a row with no note" when empty. */
function quoted(text: string): string {
  const t = text.trim()
  return t === '' ? 'a row with no note' : `“${t}”`
}

/** "MoneyLover's “Lunch” of 3 Nov": a MoneyLover row named in a sentence. */
export function rowWords(note: string, day: string): string {
  return `MoneyLover's ${quoted(note)} of ${dayWords(day)}`
}

/** “A”, “A” and “B”, “A”, “B” and “C”: MoneyLover notes listed in a sentence. */
function listed(notes: readonly string[]): string {
  const q = notes.map(quoted)
  return q.length <= 1 ? (q[0] ?? '') : `${q.slice(0, -1).join(', ')} and ${q[q.length - 1]}`
}

/**
 * A split's offer on a line of several groupings, naming the line's partners in it, so two
 * offers on one line differ: "These rows are one charge: your 30.00 of 7 Nov, with “Seeds”".
 */
export function oneChargeWords(
  amount: MoneyAmount,
  day: string,
  partners: readonly string[],
): string {
  return `${ML_WORDS.oneCharge}: your ${amountWords(amount)} of ${dayWords(day)}, with ${listed(partners)}`
}

/** A cover's offer on a line of several groupings, naming its rows: "Covers 2 of your rows: 18.00 and 12.00 of 8 Nov". */
export function coversRowsWords(rows: readonly { amount: MoneyAmount; day: string }[]): string {
  const days = new Set(rows.map((r) => r.day))
  const each =
    days.size === 1
      ? [...rows.map((r) => amountWords(r.amount))]
      : rows.map((r) => `${amountWords(r.amount)} of ${dayWords(r.day)}`)
  const list =
    each.length <= 1
      ? each.join('')
      : `${each.slice(0, -1).join(', ')} and ${each[each.length - 1]}`
  return `${coversWords(rows.length)}: ${list}${days.size === 1 ? ` of ${dayWords(rows[0]!.day)}` : ''}`
}

/** The offer of a line's own row on a line that is "this row or this group": "Your 26.00 of 10 Nov alone". */
export function aloneWords(amount: MoneyAmount, day: string): string {
  return `Your ${amountWords(amount)} of ${dayWords(day)} alone`
}

/** A grouping as "this row or this group" names it: a split by its other lines and its row's day, a cover by its rows. */
export type GroupWords =
  | { kind: 'split'; others: number; day: string }
  | { kind: 'covers'; rows: number }

function groupPhrase(g: GroupWords): string {
  return g.kind === 'split'
    ? `with ${g.others} more MoneyLover ${g.others === 1 ? 'row' : 'rows'} it is one charge on your row of ${dayWords(g.day)}`
    : `it covers ${g.rows} of your rows together`
}

/**
 * A line whose own row competes with its one grouping, and with no other grouping ("this row"
 * against "this group"): "Your row of 6 Nov alone, or this group: with 1 more MoneyLover row it is
 * one charge on your row of 7 Nov. None is chosen." `rowDays`: the days of its own rows.
 */
export function rowOrGroupWords(rowDays: readonly string[], g: GroupWords): string {
  const row =
    rowDays.length === 1
      ? `Your row of ${dayWords(rowDays[0]!)}`
      : `One of ${rowDays.length} of your rows`
  return `${row} alone, or this group: ${groupPhrase(g)}. None is chosen.`
}

/**
 * The same choice on a line of the group with no row of its own; `alone`: the members that have
 * one. "This group, or MoneyLover's “Seeds” of 6 Nov alone on a row of yours: with 1 more
 * MoneyLover row it is one charge on your row of 7 Nov. None is chosen."
 */
export function groupOrRowWords(
  alone: readonly { note: string; day: string }[],
  g: GroupWords,
): string {
  const who =
    alone.length === 1 ? rowWords(alone[0]!.note, alone[0]!.day) : `${alone.length} of its rows`
  return `This group, or ${who} alone on a row of yours: ${groupPhrase(g)}. None is chosen.`
}

/** M10's offer: "Covers 3 of your rows". */
export function coversWords(rows: number): string {
  return `Covers ${rows} of your rows`
}

/** R8's offer: "Changed in MoneyLover: 12.40 → 14.20", the day too when it moved ("3 Nov → 5 Nov"). */
export function changedWords(
  amount: { from: MoneyAmount; to: MoneyAmount } | null,
  day: { from: string; to: string } | null,
): string {
  const parts: string[] = []
  if (amount !== null) parts.push(`${amountWords(amount.from)} → ${amountWords(amount.to)}`)
  if (day !== null) parts.push(`${dayWords(day.from)} → ${dayWords(day.to)}`)
  return `Changed in MoneyLover: ${parts.length === 0 ? 'its note or category' : parts.join(', ')}`
}

/** "Use MoneyLover's" on one field of an R8 conflict (the amount or the moment). */
export function useFieldWords(field: 'amount' | 'when'): string {
  return `${ML_WORDS.useMoneyLovers} ${field === 'amount' ? 'amount' : 'date'}`
}

/** A partner offered to a transfer side whose other side is unclear. */
export function partnerWords(note: string, account: string, day: string): string {
  return `Its other side: ${rowWords(note, day)} on ${account}`
}

/** The why of each case, as the review line says it. */
export const WHY = {
  adjustment: "MoneyLover's balance adjustment: ignored",
  updatesNote: 'Updates the note MoneyLover gave',
  updatesCategory: 'Updates the category MoneyLover gave',
  updatesBoth: 'Updates the note and the category MoneyLover gave',
  seen: 'Seen before: nothing to change.',
  ignoredEarlier: 'Ignored earlier.',
  rowDeleted: 'Seen before: its transaction was deleted.',
  ignoredEarlierChanged: 'Ignored earlier, and changed in MoneyLover since: it stays ignored.',
  ignoredByYou: 'Ignored by you.',
  ignoredChange: 'Ignored by you: this change in MoneyLover is not offered again.',
  earlierForm: 'Seen before: an earlier form of a row changed in MoneyLover since.',
  olderExport:
    'This export is older than the rows imported before: nothing goes in by itself from it.',
  addsToRow: "Adds MoneyLover's note to your row.",
  addsAsNew: 'A new row from MoneyLover.',
  ask: 'Matches none of your rows, and the bank already covers its day.',
  oneCharge: `${ML_WORDS.oneCharge}: confirm to split your row by their categories.`,
  oneChargeConfirmed: 'Splits your row by these MoneyLover rows.',
  partOfCharge: 'One row of a charge: waits for the other rows of that charge.',
  contested: 'Several groupings fit these rows: none is chosen.',
  hisSplit: 'Your row is split already: your parts stay unless you take MoneyLover’s split.',
  feeTooBig: 'The bank’s fee is larger than the part it would come out of.',
  noLonger: 'No longer in MoneyLover.',
  missingKept: 'No longer in MoneyLover: kept.',
  missingDeleted: 'No longer in MoneyLover: its row is deleted.',
  stray:
    'A row MoneyLover added that no MoneyLover row holds any more (a copy left by a sync between two devices).',
  heldTwice:
    'Two MoneyLover rows hold this row of yours (a split that no longer adds up to it, or two rows on one purchase), so neither writes to it.',
  heldTwiceLine: 'Another MoneyLover row holds the same row of yours, so this one writes nothing.',
  uncertain:
    'Rows of this day and amount were deleted or changed in MoneyLover: which row is which is yours to say.',
  severalEdited:
    'Changed in MoneyLover, and more than one row imported before fits: none is chosen.',
  sameAccount: 'Both sides are on the same account of yours: nothing moves.',
  withPartner: 'Waits with its other side',
  route: 'A move between your accounts that matches none of your rows: pick one, or add it.',
  otherSide: 'Looks like the other side of your row',
  otherSideTaken: 'The other side of your row.',
  partnerLeg: "Its other side matched your transfer, but this side's row is not taken yet.",
  partnerLegHeld:
    'Its other side matched your transfer, whose row on this account another MoneyLover row holds.',
  chain: 'Its other side went through another account of yours.',
  partnerUnclear: 'More than one MoneyLover row may be its other side: none is chosen.',
  needsCategory: 'An expense or an income needs a category: edit it to give one.',
  noCategoryPart: (category: string) =>
    `MoneyLover's “${category}” has no category of yours, and a part of this row needs one.`,
  waitsCategory: (category: string) => `Waits for a category for MoneyLover's “${category}”.`,
} as const

/** A row of the app a T5 line is proposed as the other side of: "Looks like the other side of your row of 3 Nov on Main card." */
export function otherSideWords(day: string, account: string): string {
  return `${WHY.otherSide} of ${dayWords(day)} on ${account}.`
}

/** Why a stored row decision of Pavel's did not stand (`moneyLoverRowRefusal`). */
export const REFUSAL = {
  gone: 'The row you chose is no longer there.',
  otherAccount: 'The row you chose is on none of the accounts this export is answered with.',
  otherSide: (out: boolean) =>
    out
      ? 'The row you chose puts money into the account; this line takes money out.'
      : 'The row you chose takes money out of the account; this line puts money in.',
  heldBy: (holder: { note: string; date: string } | null) =>
    holder === null
      ? 'The row you chose is held by another MoneyLover row.'
      : `The row you chose is held by ${rowWords(holder.note, holder.date)}.`,
  takenBy: (note: string | null, day: string | null) =>
    note === null || day === null
      ? 'Another line takes a row you chose.'
      : `Another line takes the row you chose: ${rowWords(note, day)}.`,
  coverSum: 'The rows you chose for this line no longer add up to it.',
  tooMuch: 'The rows you chose for that row add up to more than it.',
  seen: 'A line seen before adds to no row.',
  folded: 'This line waits quietly: it adds to no row now.',
  link: 'The row you chose is no longer one this line can be the other side of.',
} as const

/**
 * One minor unit of the amounts compared, with its currency: "0.01 EUR", "1 JPY", "0.00000001
 * BTC" (`unitScale`, numbers.ts: the finest of the currency's decimals and the amounts' own).
 */
export function unitWords(currency: string, scales: readonly number[]): string {
  return `${decimalString(1, unitScale(currency, scales))} ${currency}`
}

/** The why of a one-to-one proposal (M3, M3a, M5, M6, M4, M5a); `unit` (`unitWords`) for M5. */
export function proposalWhy(
  kind: 'near_day' | 'days_2_3' | 'minor_unit' | 'other_account' | 'ambiguous' | 'near',
  day: string,
  rowDay: string | null,
  account: string | null,
  count: number,
  unit = '',
): string {
  switch (kind) {
    case 'near_day':
    case 'days_2_3':
      return `Nothing on ${dayWords(day)}; your row of the same amount is on ${dayWords(rowDay!)}.`
    case 'minor_unit':
      return `Your row of ${dayWords(rowDay!)} is ${unit} off.`
    case 'other_account':
      return `Your row of the same day and amount is on ${account}.`
    case 'ambiguous':
      return `${count} of your rows fit: none is chosen.`
    case 'near':
      return `Your row of ${dayWords(rowDay!)} is near, but not the same amount.`
  }
}
