import type { Migration } from './index'

// The budget tables (docs/plans/2026-11-14-budgets-data-design.md). A budget,
// a named period and a group each keep their dated history inside their own
// row, as a JSON array of cumulative entries (data design §2): the first entry
// is complete, each later one holds only the fields that changed from its
// `from` day on, a field turned off is an explicit null.
//
// `budget_counts` is derived (data design §5): one row per transaction, keyed
// by the transaction's id, listing the budgets it counted in and those that
// matched but did not count it. Every device computes the same rows, so its
// timestamps are left out of the merge comparison and the hash
// (`EQUALITY_IGNORED_COLUMNS`) and a conflict on it is settled without a
// report (`RECOMPUTED_TABLES`). It is never soft-deleted: a transaction that
// counts nowhere keeps its row with empty lists.
//
// Periods and groups are named only inside budgets' histories (JSON), so the
// only foreign keys are those of moves and overrides (to budgets and
// transactions) and of counts (to the transaction); besides the primary keys
// there is no index (step 2 plan, call 27). Budgets, periods and groups are
// archived or ended, never deleted.
export const migration: Migration = {
  version: 8,
  up: `
    CREATE TABLE budget_periods (
      id              TEXT PRIMARY KEY,                                  -- short id
      name            TEXT NOT NULL,
      history         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(history)), -- JSON array of cumulative definition entries {from, set}
      starts          TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(starts)), -- JSON array of the whole period's manual starts: 'YYYY-MM-DD', or {date, runs} for one full period
      archived_at_utc TEXT,                                              -- ISO 8601 UTC instant; NULL = active
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      deleted_at_utc  TEXT                                               -- ISO 8601 UTC instant; NULL = live
    );

    CREATE TABLE budget_groups (
      id              TEXT PRIMARY KEY,                                  -- short id
      name            TEXT NOT NULL,
      icon            TEXT NOT NULL CHECK (json_valid(icon)),            -- JSON object: the icon (src/icons/types.ts)
      colour          TEXT NOT NULL,
      history         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(history)), -- JSON array of cumulative entries: place, inside, below, ended
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      deleted_at_utc  TEXT                                               -- ISO 8601 UTC instant; NULL = live
    );

    CREATE TABLE budgets (
      id              TEXT PRIMARY KEY,                                  -- short id
      name            TEXT NOT NULL,
      colour          TEXT,                                              -- NULL = derived from the rule's first tag
      icon            TEXT CHECK (icon IS NULL OR json_valid(icon)),     -- JSON object: the icon (src/icons/types.ts); NULL = derived from the rule's first tag
      history         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(history)), -- JSON array of cumulative settings entries {from, set}
      starts          TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(starts)), -- JSON array of this budget's own manual starts, {period_id, date}, runs added for one full period
      archived_at_utc TEXT,                                              -- ISO 8601 UTC instant; NULL = active
      hidden_at_utc   TEXT,                                              -- ISO 8601 UTC instant: an archived budget hidden from "Archived budgets"; NULL = shown
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      deleted_at_utc  TEXT                                               -- ISO 8601 UTC instant; NULL = live
    );

    -- Money moved between budgets, periods of one budget, or Outside. A side
    -- with a budget names its period by a day inside it; Outside has neither.
    CREATE TABLE budget_moves (
      id                TEXT PRIMARY KEY,                                -- UUIDv7
      made_on           TEXT NOT NULL,                                   -- 'YYYY-MM-DD' the day it was made: the conversion's rate date
      budget_id__from   TEXT REFERENCES budgets(id) ON DELETE RESTRICT,  -- short id; NULL = Outside
      budget_id__to     TEXT REFERENCES budgets(id) ON DELETE RESTRICT,  -- short id; NULL = Outside
      period_date__from TEXT,                                            -- 'YYYY-MM-DD' a day inside the giving period; NULL with Outside
      period_date__to   TEXT,                                            -- 'YYYY-MM-DD' a day inside the receiving period; NULL with Outside
      amount_value      INTEGER NOT NULL,                                -- money: unscaled value
      amount_scale      INTEGER NOT NULL,                                -- money: decimal places
      amount_currency   TEXT NOT NULL,                                   -- money: currency
      note              TEXT,
      spread_of         TEXT REFERENCES transactions(id) ON DELETE RESTRICT, -- UUIDv7 of the transaction a spread wrote it for; NULL = made by hand
      created_at_utc    TEXT NOT NULL,                                   -- ISO 8601 UTC instant
      updated_at_utc    TEXT NOT NULL,                                   -- ISO 8601 UTC instant
      deleted_at_utc    TEXT,                                            -- ISO 8601 UTC instant; NULL = live
      CHECK ((budget_id__from IS NULL) = (period_date__from IS NULL)),
      CHECK ((budget_id__to IS NULL) = (period_date__to IS NULL)),
      CHECK (budget_id__from IS NOT NULL OR budget_id__to IS NOT NULL)
    );

    -- A transaction counted in a budget whatever its rule, or left out of it.
    CREATE TABLE budget_overrides (
      id              TEXT PRIMARY KEY,                                  -- UUIDv5: nameBasedId('budget_overrides', budget_id, transaction_id)
      budget_id       TEXT NOT NULL REFERENCES budgets(id) ON DELETE RESTRICT, -- short id
      transaction_id  TEXT NOT NULL REFERENCES transactions(id) ON DELETE RESTRICT, -- UUIDv7
      force           TEXT NOT NULL CHECK (force IN ('in', 'out')),
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      deleted_at_utc  TEXT                                               -- ISO 8601 UTC instant; NULL = live
    );

    CREATE TABLE budget_counts (
      id              TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE RESTRICT, -- UUIDv7: the transaction's id
      counted         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(counted)), -- JSON array of the budgets' short ids that counted a part of it
      not_counted     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(not_counted)), -- JSON array of {budget_id, why}: matched or forced, counted no part
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      deleted_at_utc  TEXT                                               -- ISO 8601 UTC instant; never set
    );
  `,
}
