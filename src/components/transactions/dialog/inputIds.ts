// The transaction dialog's inputs by id: what the labels point at, and where a refused Save puts
// the focus. The PC and phone layouts give their fields the same ids, so one focus map serves
// both (docs/plans/2026-11-01-transaction-dialog-plan.md, Task 9).
import type { Side } from '@/money/split'
import { ACCOUNT_SIDES, type ResolvedDraft } from '@/transactions/draft'
import { mainSide } from '@/transactions/draftAmounts'
import type { SplitView } from '@/transactions/draftSplit'
import type { TransactionKind } from '@/transactions/rowModel'

export const INPUT_IDS = {
  /** The amount typed first: the price, a transfer's From amount. */
  amount: 'transaction-amount',
  /** The price's currency (not on a transfer). */
  currency: 'transaction-currency',
  /** The account of an expense or income. */
  account: 'transaction-account',
  accountFrom: 'transaction-account-from',
  accountTo: 'transaction-account-to',
  /** The other side's amount: the account amount (expense, income), the To amount (transfer). */
  secondAmount: 'transaction-second-amount',
  merchant: 'transaction-merchant',
  /** A split's part amounts, by part (`partInputId`); they stand where the category was. */
  parts: 'transaction-part',
  /** The category; while it is split, the split's "Add a category". */
  category: 'transaction-category',
  /** When: the date and the time (the phone opens both from the When chip). */
  date: 'transaction-date',
  time: 'transaction-time',
  /** "No exact time" (a date only), beside the time. A checkbox: it never refuses Save, so not in `INPUT_ORDER`. */
  dateOnly: 'transaction-date-only',
  /** The day it is accounted for (the date override), once asked for. */
  override: 'transaction-override',
  /** The place and the journey (the phone opens them from their chips). */
  place: 'transaction-place',
  journey: 'transaction-journey',
  tags: 'transaction-tags',
  /** An income's refund switch. A checkbox: it never refuses Save, so not in `INPUT_ORDER`. */
  refund: 'transaction-refund',
  note: 'transaction-note',
  /**
   * What an import read, shown in edit mode only. Read-only, so it never refuses Save and is not
   * in `INPUT_ORDER`.
   */
  autoNote: 'transaction-auto-note',
} as const

/**
 * A split part's amount: on the main side (the price, a transfer's From), or the second one
 * (shown with two currencies, or a fee). By part key and role, not side, so an id outlives a
 * kind switch, which swaps the sides.
 */
export function partInputId(key: string, second = false): string {
  return `${INPUT_IDS.parts}-${key}${second ? '-second' : ''}`
}

/** The category picker of the split part `key` (TXN-06.21, TXN-06.18). */
export function partPickerId(key: string): string {
  return `${partInputId(key)}-category`
}

const isPartInput = (id: string) => id.startsWith(`${INPUT_IDS.parts}-`)

/**
 * The inputs in the order of the form (the PC's tab order): which refusal comes first when
 * several fields hold text that does not parse. A field added later goes in at its place; the
 * part amounts all stand at `INPUT_IDS.parts`.
 */
export const INPUT_ORDER: readonly string[] = [
  INPUT_IDS.amount,
  INPUT_IDS.currency,
  INPUT_IDS.account,
  INPUT_IDS.accountFrom,
  INPUT_IDS.accountTo,
  INPUT_IDS.secondAmount,
  INPUT_IDS.merchant,
  INPUT_IDS.parts,
  INPUT_IDS.category,
  INPUT_IDS.date,
  INPUT_IDS.time,
  INPUT_IDS.override,
  INPUT_IDS.place,
  INPUT_IDS.journey,
  INPUT_IDS.tags,
  INPUT_IDS.note,
]

/** Where `id` stands in the form: its place in `INPUT_ORDER`, after them all when unknown. */
function placeOf(id: string): number {
  const at = INPUT_ORDER.indexOf(isPartInput(id) ? INPUT_IDS.parts : id)
  return at === -1 ? INPUT_ORDER.length : at
}

/**
 * The first of `ids` in the form's order; ids it does not know come last. Ids at one place (the
 * unknown ones, a split's part amounts) keep the order given.
 */
export function firstInOrder(ids: Iterable<string>): string | undefined {
  let first: string | undefined
  for (const id of ids) if (first === undefined || placeOf(id) < placeOf(first)) first = id
  return first
}

/** The account picker of `side`: an expense's or income's one, a transfer's From or To. */
export function accountInputId(kind: TransactionKind, side: Side): string {
  if (kind !== 'transfer') return INPUT_IDS.account
  return side === 'from' ? INPUT_IDS.accountFrom : INPUT_IDS.accountTo
}

/**
 * The input a `blocked` Save names. A category missing from a split is asked for at its "Add a
 * category", which takes the category's id. A gap goes to the amount of the part its first fix
 * names (the part edited last, else the first part), on the gap's side: an amount, never a fix
 * Button, so a second Enter cannot change an amount. Null when `split` has no part to point at.
 */
export function blockedInputId(
  kind: TransactionKind,
  blocked: NonNullable<ResolvedDraft['blocked']>,
  split: SplitView | null,
): string | null {
  switch (blocked.field) {
    case 'account':
      return accountInputId(kind, blocked.side ?? ACCOUNT_SIDES[kind][0]!)
    case 'amount':
      return blocked.side === null || blocked.side === mainSide(kind)
        ? INPUT_IDS.amount
        : INPUT_IDS.secondAmount
    case 'category': {
      // A split asks at the picker of the first part with no category; else at "Add a category".
      const bare = split?.parts.find((p) => p.categoryId === null)
      return bare ? partPickerId(bare.key) : INPUT_IDS.category
    }
    case 'parts': {
      const fix = split?.fixes.find((f) => f.side === blocked.side)
      return fix ? partInputId(fix.key, fix.side !== mainSide(kind)) : null
    }
  }
}

/**
 * What refuses Save, as the dialog shows it once Save was pressed: the input it marks and
 * focuses, and why. `own`: the input says the reason under itself (text that does not parse).
 */
export interface SaveBlock {
  inputId: string | null
  reason: string
  own: boolean
}
