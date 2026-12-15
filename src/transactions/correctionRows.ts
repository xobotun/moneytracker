import { sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type {
  TransactionListFilter,
  TransactionListOrder,
  TransactionListRow,
} from '@/db/repositories/TransactionsRepository'
import type { BalanceCorrection, Transaction } from '@/db/types'
import { listMoment } from './listOrder'

// Balance corrections in the Transactions list
// (docs/plans/2026-11-29-balance-corrections-design.md §4): rows of their own among the
// transactions, in the list's order, read apart from the transactions' pages and merged in.

/** A balance correction as a row of the Transactions list. */
export interface CorrectionListRow {
  correction: BalanceCorrection
  /** 'YYYY-MM-DD': the day at the place (a correction has no date override). */
  day: string
  /** The account's balance just before it; null when it cannot be worked out (its account gone). */
  before: MoneyAmount | null
}

/** A row of the Transactions list: a transaction, or a balance correction. */
export type ListEntry = TransactionListRow | CorrectionListRow

/** A row as a day of the list draws it, with the account's balance after it in a statement. */
export type DayRow =
  | { transaction: Transaction; balance: MoneyAmount | null }
  | { correction: CorrectionListRow; balance: MoneyAmount | null }

export function isCorrectionRow(entry: ListEntry): entry is CorrectionListRow {
  return 'correction' in entry
}

/**
 * Whether the list shows `correction` under `filter`, its accounts aside (the read applies
 * them). A correction's only tag is its category, a label (ACCT-07.14), so under a tag filter it
 * shows only when the filter picks categories alone and they (with their sub-categories, as
 * `filter.tags` holds them) include its category; a pick of any other kind hides it (TXLIST-13.10).
 * Never under an import's filter, which no import line made one. Under a search, only when its
 * note matched (its id among `search.ids`, as a transaction's description is) or its category is
 * among the categories whose name matched.
 */
export function showsCorrection(
  filter: TransactionListFilter,
  correction: BalanceCorrection,
): boolean {
  if (filter.importedAt !== undefined) return false
  const category = correction.category_id
  if (filter.tags !== undefined) {
    const kinds = Object.keys(filter.tags)
    if (kinds.length !== 1 || kinds[0] !== 'category') return false
    if (category === null || !filter.tags.category!.includes(category)) return false
  }
  if (filter.search === undefined || filter.search.ids.includes(correction.id)) return true
  return (
    category !== null &&
    filter.search.tags.some((match) => match.kind === 'category' && match.ids.includes(category))
  )
}

/**
 * The difference a correction makes: its amount minus the balance just before it. Derived, never
 * stored. Null without a balance before it, or when that is in another currency (a correction in
 * another currency than its account's sets nothing).
 */
export function correctionDifference(row: CorrectionListRow): MoneyAmount | null {
  const { balance } = row.correction
  const before = row.before
  if (before === null || before.currency !== balance.currency) return null
  return sumMoney([balance, { ...before, value: -before.value }], balance.currency)
}

/**
 * The list's order between two rows, newest first, as `listPage` orders transactions: the day
 * at the place, then the instant, then the id. At the same day and instant a correction sits
 * above the transactions — it comes after them in the account's history: the amount counted
 * includes everything at that moment (`accountLegs`).
 */
export function compareEntries(a: ListEntry, b: ListEntry, order: TransactionListOrder): number {
  if (a.day !== b.day) return a.day < b.day ? 1 : -1
  const ia = Date.parse(momentOf(a, order))
  const ib = Date.parse(momentOf(b, order))
  if (ia !== ib) return ib - ia
  const ca = isCorrectionRow(a)
  const cb = isCorrectionRow(b)
  if (ca !== cb) return ca ? -1 : 1
  const ida = idOf(a)
  const idb = idOf(b)
  return ida === idb ? 0 : ida < idb ? 1 : -1
}

function momentOf(entry: ListEntry, order: TransactionListOrder): string {
  return isCorrectionRow(entry)
    ? entry.correction.corrected_at.local
    : listMoment(entry.transaction, order).local
}

function idOf(entry: ListEntry): string {
  return isCorrectionRow(entry) ? entry.correction.id : entry.transaction.id
}

/**
 * `rows` — one stretch of the list, newest first, made of whole days — with the corrections
 * that belong in it merged in, in the list's order: those on a day from `from` (null: no lower
 * bound, the list is read to its end) up to `to`, both 'YYYY-MM-DD' and inclusive.
 */
export function withCorrections(
  rows: readonly TransactionListRow[],
  corrections: readonly CorrectionListRow[],
  span: { from: string | null; to: string },
  order: TransactionListOrder,
): ListEntry[] {
  const inSpan = corrections
    .filter((c) => c.day <= span.to && (span.from === null || c.day >= span.from))
    .sort((a, b) => compareEntries(a, b, order))
  if (inSpan.length === 0) return [...rows]
  const result: ListEntry[] = []
  let next = 0
  for (const row of rows) {
    while (next < inSpan.length && compareEntries(inSpan[next]!, row, order) < 0) {
      result.push(inSpan[next++]!)
    }
    result.push(row)
  }
  result.push(...inSpan.slice(next))
  return result
}
