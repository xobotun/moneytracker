import type { Migration } from './index'

// Balance corrections (docs/plans/2026-11-29-balance-corrections-design.md):
// "at this moment, this account holds exactly this amount". A table of its own,
// not a kind of transaction, so nothing that reads transactions (budgets, their
// counts, the aggregation rules, the day totals, an import's matching) can take
// one for income or spending. The difference a correction makes (its amount
// minus the balance just before it) is derived, never stored.
//
// The amount is in the account's currency (repository-checked); a correction in
// another currency is left out of the balance, like a leg in another currency.
// A correction may carry a category, a label only: nothing counts it
// (MTKR-291, category-optional design §6; edited in place before any real data).
// The repository checks it is a live category when set; one deleted since stays.
// The index serves the balance rebuild's search for an account's last
// correction, in the statement's order: the day at the place, the instant, the
// id (src/db/balances.ts). Synced, after `accounts` (SYNC_TABLES).
export const migration: Migration = {
  version: 9,
  up: `
    CREATE TABLE balance_corrections (
      id                  TEXT PRIMARY KEY,                                    -- UUIDv7
      account_id          TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT, -- short id
      balance_value       INTEGER NOT NULL,                                    -- money: unscaled value
      balance_scale       INTEGER NOT NULL,                                    -- money: decimal places
      balance_currency    TEXT NOT NULL,                                       -- money: currency (the account's)
      corrected_at_local  TEXT NOT NULL,                                       -- civil moment: offset-bearing ISO 8601
      corrected_at_zone   TEXT NOT NULL,                                       -- civil moment: IANA zone name
      note                TEXT,                                                -- the user's note; NULL = none
      category_id         TEXT REFERENCES tags(id) ON DELETE RESTRICT,         -- short id of a category; NULL = none (a label only)
      created_at_utc      TEXT NOT NULL,                                       -- ISO 8601 UTC instant
      updated_at_utc      TEXT NOT NULL,                                       -- ISO 8601 UTC instant
      deleted_at_utc      TEXT                                                 -- ISO 8601 UTC instant; NULL = live
    );
    CREATE INDEX idx_balance_corrections_account ON balance_corrections(
      account_id,
      substr(corrected_at_local, 1, 10),
      julianday(corrected_at_local),
      id
    ) WHERE deleted_at_utc IS NULL;
  `,
}
