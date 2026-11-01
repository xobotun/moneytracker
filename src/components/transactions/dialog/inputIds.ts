// The transaction dialog's inputs by id: what the labels point at, and where a refused Save puts
// the focus. The PC and phone layouts give their fields the same ids, so one focus map serves
// both (docs/plans/2026-11-01-transaction-dialog-plan.md, Task 9).
import type { Side } from '@/money/split'
import { ACCOUNT_SIDES, type ResolvedDraft } from '@/transactions/draft'
import { mainSide } from '@/transactions/draftAmounts'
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
  category: 'transaction-category',
  tags: 'transaction-tags',
  note: 'transaction-note',
} as const

/** The account picker of `side`: an expense's or income's one, a transfer's From or To. */
export function accountInputId(kind: TransactionKind, side: Side): string {
  if (kind !== 'transfer') return INPUT_IDS.account
  return side === 'from' ? INPUT_IDS.accountFrom : INPUT_IDS.accountTo
}

/** The input a `blocked` Save names; null where no field is built for it yet (parts: Task 15). */
export function blockedInputId(
  kind: TransactionKind,
  blocked: NonNullable<ResolvedDraft['blocked']>,
): string | null {
  switch (blocked.field) {
    case 'account':
      return accountInputId(kind, blocked.side ?? ACCOUNT_SIDES[kind][0]!)
    case 'amount':
      return blocked.side === null || blocked.side === mainSide(kind)
        ? INPUT_IDS.amount
        : INPUT_IDS.secondAmount
    case 'category':
      return INPUT_IDS.category
    case 'parts':
      return null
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
