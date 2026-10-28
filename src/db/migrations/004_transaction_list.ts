import type { Migration } from './index'

// Indexes for the Transactions list: the list groups by the day at the place
// (the first ten characters of the local ISO string) and orders by moment within
// it. One index per order (effective date, and when it was paid). The ORDER BY in
// TransactionsRepository.listPage must match these expressions character for
// character, or SQLite will not use them.
export const migration: Migration = {
  version: 4,
  up: `
    CREATE INDEX idx_transactions_list_effective ON transactions(
      substr(COALESCE(date_override_local, transaction_at_local), 1, 10),
      julianday(COALESCE(date_override_local, transaction_at_local)),
      id
    ) WHERE deleted_at_utc IS NULL;
    CREATE INDEX idx_transactions_list_at ON transactions(
      substr(transaction_at_local, 1, 10),
      julianday(transaction_at_local),
      id
    ) WHERE deleted_at_utc IS NULL;
  `,
}
