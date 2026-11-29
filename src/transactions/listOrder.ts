import type { LocalMoment } from '@/db/LocalMoment'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import type { Transaction } from '@/db/types'

/** The moment a row sits at in the list: the date override when the order goes by it, else when it was paid. */
export function listMoment(t: Transaction, order: TransactionListOrder): LocalMoment {
  return order === 'effective' ? (t.date_override ?? t.transaction_at) : t.transaction_at
}

/**
 * The Transactions list's order in memory, for a list held in memory (a budget's rows): newest
 * first by the day at the place, then the instant, then the id, as `TransactionsRepository.listPage`
 * orders rows (its `LIST_DAY`, `LIST_MOMENT` and `id`, all DESC). A change there changes this too
 * (and its parity test).
 */
export function compareInListOrder(
  a: Transaction,
  b: Transaction,
  order: TransactionListOrder,
): number {
  const ma = listMoment(a, order).local
  const mb = listMoment(b, order).local
  const da = ma.slice(0, 10)
  const db = mb.slice(0, 10)
  if (da !== db) return da < db ? 1 : -1
  // `julianday()` of an offset-bearing local is its instant: offsets differ, so never compare the text.
  const ia = Date.parse(ma)
  const ib = Date.parse(mb)
  if (ia !== ib) return ib - ia
  return a.id === b.id ? 0 : a.id < b.id ? 1 : -1
}
