import type { Migration } from './index'

// The import's tables (docs/plans/2026-11-28-import-design.md §6). Two are
// synced, three are device-local.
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
//
// The `import_staged_*` tables (§6.3) hold the review in progress on this
// device only, like `settings`: no sync columns, not in SYNC_TABLES, never
// merged, hashed or written to CSV (they ride along unread in a SQLite-blob
// upload). Nothing reaches the synced tables before Import.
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
      text__match     TEXT NOT NULL,                                     -- the bank's text, normalized for the memory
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
    CREATE INDEX idx_import_lines_text        ON import_lines(text__match);
    CREATE INDEX idx_import_lines_transaction ON import_lines(transaction_id);
    CREATE INDEX idx_import_lines_account_at  ON import_lines(account_id, line_at_utc);

    CREATE TABLE import_rules (
      id              TEXT PRIMARY KEY,                                  -- UUIDv5: one rule per question
      source          TEXT,                                              -- the format it applies to; NULL = any
      account_id      TEXT REFERENCES accounts(id) ON DELETE RESTRICT,   -- short id of the account it applies to; NULL = any
      pattern         TEXT NOT NULL CHECK (json_valid(pattern)),         -- JSON object: what it matches (ImportRulePattern: a part, a text, an identifier, cash, fee, tax, a card)
      outcome         TEXT NOT NULL CHECK (json_valid(outcome)),         -- JSON object: what it gives (ImportRuleOutcome: an account, ignore, a merchant, a category, the other account)
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant
      deleted_at_utc  TEXT                                               -- ISO 8601 UTC instant; NULL = live
    );

    -- Device-local: a file dropped for review.
    CREATE TABLE import_staged_files (
      id              TEXT PRIMARY KEY,                                  -- UUIDv7
      name            TEXT NOT NULL,                                     -- the file's name as dropped
      format          TEXT NOT NULL,                                     -- the detected format (FileFormat), 'unknown' when not recognised
      content_hash    TEXT NOT NULL UNIQUE,                              -- hash of the file's bytes: the same file dropped twice is staged once
      added_at_utc    TEXT NOT NULL,                                     -- ISO 8601 UTC instant: when it was dropped
      zone            TEXT NOT NULL,                                     -- IANA zone name the file's wall-clock times are read in
      zone_source     TEXT NOT NULL CHECK (zone_source IN ('default', 'overlap', 'typed')), -- where the zone came from: the default, the lines already recorded, the user
      answers         TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(answers)), -- JSON object: part key -> the account question's answer
      hints           TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(hints)), -- JSON object: what the parser knows about the account (AccountHints)
      linked_to       TEXT,                                              -- UUIDv7 of another staged file this one is linked to; NULL = none
      note            TEXT,                                              -- a note on the file (why it was not read, what its parser noticed); NULL = none
      content         BLOB                                               -- the PDF's bytes, kept only for the dialog's crop; NULL = not kept
    );

    -- Device-local: a parsed line under review, with the user's choice.
    CREATE TABLE import_staged_lines (
      ref             TEXT PRIMARY KEY,                                  -- '<file id>:<position>'
      file_id         TEXT NOT NULL REFERENCES import_staged_files(id) ON DELETE RESTRICT, -- UUIDv7 of its staged file
      position        INTEGER NOT NULL,                                  -- the line's place in its file (ParsedLine.position)
      line            TEXT NOT NULL CHECK (json_valid(line)),            -- JSON object: the parsed line (ParsedLine)
      choice          TEXT CHECK (json_valid(choice))                    -- JSON object: the user's tick, decision and edits (LineChoice); NULL = none yet
    );

    -- Device-local: the review's other answers (cash accounts, fee and tax
    -- categories, rules and tags to make on Import, the last Import).
    CREATE TABLE import_staged_values (
      key             TEXT PRIMARY KEY,                                  -- a StagedValueKey: 'answers', 'rules', 'new_tags', 'last_commit'
      value           TEXT NOT NULL CHECK (json_valid(value))            -- JSON value
    );
  `,
}
