import type { Migration } from './index'

// `transactions.is_refund`: the refund switch on an income (budgets design §4.2). NULL = by
// category (income in an income category is earnings, elsewhere a refund: `isIncomeCategory`,
// src/tags/income.ts); 1 = this income is a refund, 0 = this income is earnings, whatever its
// category. Only incomes carry it; an expense or a transfer stores NULL.
//
// Nullable on purpose, a deliberate exception to CLAUDE.md's `INTEGER NOT NULL DEFAULT 0` flags,
// like `tags.is_income` (migration 007): NULL means "follow the category", not false.
//
// `ALTER TABLE ADD COLUMN` appends, so the column is last in the table (and in
// `SYNC_COLUMNS.transactions`). The schema version this bumps re-keys the sync base once, as
// 006's comment says.
export const migration: Migration = {
  version: 12,
  up: `
    ALTER TABLE transactions ADD COLUMN is_refund INTEGER
      CHECK (is_refund IS NULL OR is_refund IN (0, 1))
  `,
}
