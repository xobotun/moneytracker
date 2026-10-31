import type { Migration } from './index'

// Covering indexes for everything that reads one account's legs: the balance
// rebuild (`recalculateBalances`, src/db/balances.ts) and the running balance of
// the list (`accountLegs`). Each index holds every column those queries read
// from a leg, so SQLite answers from the index alone. Without them each leg is a
// table row fetched through idx_transactions_account_*: on the async wa-sqlite
// build (IDBBatchAtomicVFS) that is a page access per leg, ~110 ms per 8,600 legs
// of one account at 15,000 rows, against ~5 ms from a covering index.
//
// Column order: the account (the seek), then what the queries read — currency,
// scale and value for the sums, then the moment and the id for the legs. The
// partial predicate must stay `deleted_at_utc IS NULL`, like the queries', and
// `deleted_at_utc` is also the last column: SQLite counts a column the query
// tests as read from the table, and without it in the index the plan is a plain
// index seek plus a row fetch per leg, not a covering one (checked).
// They replace idx_transactions_account_from / _to (dropped above): SQLite
// keeps choosing those narrower ones over a covering index with the same
// leading column, and every query they served (the list's account filter, the
// per-account counts, foreign-key checks) seeks on the account, which the new
// indexes lead with too. Device-local like every index: nothing to sync.
export const migration: Migration = {
  version: 6,
  up: `
    DROP INDEX idx_transactions_account_from;
    DROP INDEX idx_transactions_account_to;
    CREATE INDEX idx_transactions_to_legs ON transactions(
      account_id__to, amount_currency__to, amount_scale__to, amount_value__to,
      transaction_at_local, id, deleted_at_utc
    ) WHERE deleted_at_utc IS NULL;
    CREATE INDEX idx_transactions_from_legs ON transactions(
      account_id__from, amount_currency__from, amount_scale__from, amount_value__from,
      transaction_at_local, id, deleted_at_utc
    ) WHERE deleted_at_utc IS NULL;
  `,
}
