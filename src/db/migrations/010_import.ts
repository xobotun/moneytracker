import type { Migration } from './index'

// The import's synced tables (docs/plans/2026-11-28-import-design.md §6). The
// review in progress is not here: it lives in the staging database, a second
// database on this device with its own schema list (`STAGING_MIGRATIONS`,
// src/db/migrations/staging/), so nothing staged reaches the app's database.
//
// `import_lines` (synced, §6.1): one row per statement line ever seen and
// decided on, the bookkeeping the Import page and the memory read. Its id is
// `nameBasedId('import_line', source, account_id, line_key, occurrence)`, so
// two devices recording the same line merge into one row. Several lines may
// point to one transaction (a typed row and its statement line, a CSV line and
// its PDF line, the two legs of an own transfer). A pending line whose
// completed line has arrived is `replaced` and names the completed line's row
// in `replaced_by`: the table references itself, like `tags`, which the sync
// merge and the CSV import cover by checking foreign keys at COMMIT. The
// `decision` column keeps the decision log (§6.1): what the app proposed, what
// was chosen, by the app or by the user, and when.
//
// `import_rules` (synced, §6.2): what the user stated once (which account a
// part of a file is, a text or an identifier and what it means, the cash
// account of an ATM withdrawal per currency, the fee and tax categories), as
// a JSON pattern and a JSON outcome. Its id is name-based too, one rule per
// question, so the newer answer replaces the older.
export const migration: Migration = {
  version: 10,
  up: `
    CREATE TABLE import_lines (
      id              TEXT PRIMARY KEY,                                  -- UUIDv5: nameBasedId('import_line', source, account_id, line_key, occurrence)
      source          TEXT NOT NULL,                                     -- the format: 'revolut-csv', 'revolut-pdf', 'revolut-savings-pdf', later others
      account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT, -- short id: the account the line belongs to (a pocket's line: the pocket's account)
      line_key        TEXT NOT NULL,                                     -- the format's key of the line (design §7), as canonical text
      occurrence      INTEGER NOT NULL CHECK (occurrence >= 1),          -- 1, 2, … among the account's lines with the same key (identical twins)
      line_at_utc     TEXT NOT NULL,                                     -- ISO 8601 UTC instant: the line's bank moment
      state           TEXT NOT NULL CHECK (state IN ('imported', 'joined', 'skipped', 'pending', 'replaced')), -- internal names; the screen says "Adds to your row", "Ignored"
      replaced_by     TEXT REFERENCES import_lines(id) ON DELETE RESTRICT, -- UUIDv5 of the completed line's row that replaced this pending one; NULL unless 'replaced'
      transaction_id  TEXT REFERENCES transactions(id) ON DELETE RESTRICT, -- the transaction it created or added to; NULL = ignored ('skipped')
      text_match      TEXT NOT NULL,                                     -- the bank's text, normalized for the memory
      kind            TEXT NOT NULL,                                     -- the line type, normalized across languages ('card_payment', 'transfer', 'interest', …)
      raw             TEXT NOT NULL CHECK (json_valid(raw)),             -- JSON object: the line as the file gave it, every field, unmasked
      written         TEXT CHECK (json_valid(written)),                  -- JSON object: the columns of its transaction this line wrote, and their values; NULL = none
      decision        TEXT CHECK (json_valid(decision)),                 -- JSON object: the decision log {records: [...]}, newest last; NULL = none
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      deleted_at_utc  TEXT,                                              -- ISO 8601 UTC instant; NULL = live
      CHECK ((state = 'skipped') = (transaction_id IS NULL)),
      CHECK ((state = 'replaced') = (replaced_by IS NOT NULL))
    );
    -- Counting a key's recorded lines (design §7), the memory's text lookup,
    -- the lines of a transaction, and an account's lines in a statement's period.
    CREATE INDEX idx_import_lines_key         ON import_lines(source, account_id, line_key);
    CREATE INDEX idx_import_lines_text        ON import_lines(text_match);
    CREATE INDEX idx_import_lines_transaction ON import_lines(transaction_id);
    CREATE INDEX idx_import_lines_account_at  ON import_lines(account_id, line_at_utc);

    CREATE TABLE import_rules (
      id              TEXT PRIMARY KEY,                                  -- UUIDv5: one rule per question
      source          TEXT,                                              -- the format it applies to; NULL = any
      account_id      TEXT REFERENCES accounts(id) ON DELETE RESTRICT,   -- short id of the account it applies to; NULL = any
      pattern         TEXT NOT NULL CHECK (json_valid(pattern)),         -- JSON object: what it matches (ImportRulePattern: a part, a text, an identifier, cash, fee, tax, moves between own accounts, a card)
      outcome         TEXT NOT NULL CHECK (json_valid(outcome)),         -- JSON object: what it gives (ImportRuleOutcome: an account, ignore, a merchant, a category, the other account)
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      deleted_at_utc  TEXT                                               -- ISO 8601 UTC instant; NULL = live
    );
  `,
}
