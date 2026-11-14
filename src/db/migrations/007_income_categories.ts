import type { Migration } from './index'

// `tags.is_income`: whether a category's income is earnings (a salary) or a
// refund (budgets design §4.2). Only categories carry it; every other kind
// stores NULL.
//
// Nullable on purpose, a deliberate exception to CLAUDE.md's
// `INTEGER NOT NULL DEFAULT 0` flags: NULL = inherited from the parent
// category, and a top-level NULL = not income (like `colour` / `icon`).
// `isIncomeCategory` (src/tags/income.ts) resolves it.
//
// The schema version this bumps re-keys the sync base once, as 006's comment
// says. `ALTER TABLE ADD COLUMN` appends, so the column is last in the table
// (and in `SYNC_COLUMNS.tags`).
export const migration: Migration = {
  version: 7,
  up: `
    ALTER TABLE tags ADD COLUMN is_income INTEGER
      CHECK (is_income IS NULL OR is_income IN (0, 1))
  `,
}
