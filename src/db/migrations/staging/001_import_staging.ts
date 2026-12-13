import type { Migration } from '../index'

// The staging database (docs/plans/2026-11-28-import-design.md §6.3): the
// import's review in progress, on this device only, in a second SQLite
// database persisted to its own IndexedDB database (`moneytracker-import`).
// The app's database never holds these tables, so nothing here is synced,
// hashed, merged or written into a SQLite-blob upload; no sync columns. The
// two databases are never ATTACHed: each file is atomic on its own, so one
// transaction cannot span both.
//
// A dropped file stays here, with its bytes, after its lines are imported,
// until the user removes it: it can be downloaded again under its name (the
// user's copy may be gone, or it came through Android's "Send to …"; design
// §12.1). A file is in the review while it has staged lines or has never been
// imported. Every staged file has its bytes in `import_staged_contents`: the
// repository writes them with the file (`ImportStagingRepository.addFile`).
export const migration: Migration = {
  version: 1,
  up: `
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
      period_from     TEXT,                                              -- 'YYYY-MM-DD' the first day its lines cover (ParsedFile.period), given when staged; NULL = no lines
      period_to       TEXT,                                              -- 'YYYY-MM-DD' the last day its lines cover (ParsedFile.period), given when staged; NULL = no lines
      imported_at_utc TEXT,                                              -- ISO 8601 UTC instant: when its lines were last committed by an Import; NULL = never
      left_lines      TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(left_lines)), -- JSON array of UUIDs: the import lines its lines left staging as (recorded, or seen as recorded); a pending line of the file never pairs with one of them (design §9.4)
      kept_answers    TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(kept_answers)) -- JSON object: part key -> the answer it had (other than the user's, in answers) and its source when an Import took some of the file's lines (KeptPartAnswer); used only when the part's own answering gives none
    );

    -- A staged file's bytes, in a table of their own: written once when the
    -- file is staged, so an answer about the file never rewrites them.
    CREATE TABLE import_staged_contents (
      file_id         TEXT PRIMARY KEY REFERENCES import_staged_files(id) ON DELETE RESTRICT, -- UUIDv7 of its staged file
      content         BLOB NOT NULL                                      -- the file's bytes as dropped: for its Download, and a PDF's for the dialog's crop
    );

    -- A parsed line under review, with the user's choice.
    CREATE TABLE import_staged_lines (
      ref             TEXT PRIMARY KEY,                                  -- '<file id>:<position>'
      file_id         TEXT NOT NULL REFERENCES import_staged_files(id) ON DELETE RESTRICT, -- UUIDv7 of its staged file
      position        INTEGER NOT NULL,                                  -- the line's place in its file (ParsedLine.position)
      line            TEXT NOT NULL CHECK (json_valid(line)),            -- JSON object: the parsed line (ParsedLine)
      choice          TEXT CHECK (json_valid(choice))                    -- JSON object: the user's tick, decision and edits (LineChoice); NULL = none yet
    );
    -- A file's lines: whether it is still in the review, and its removal.
    CREATE INDEX idx_import_staged_lines_file ON import_staged_lines(file_id);

    -- The review's other answers (cash accounts, fee and tax categories,
    -- rules and tags to make on Import, the last Import).
    CREATE TABLE import_staged_values (
      key             TEXT PRIMARY KEY,                                  -- a StagedValueKey: 'answers', 'rules', 'new_tags', 'last_commit' (the last Import's later batches under 'last_commit#<n>', each part's summary under 'last_commit~<n>'), 'failed_import' (the last Import that failed after writing batches), 'kept_lines' (the lines this review's Imports took with a choice the lines left follow)
      value           TEXT NOT NULL CHECK (json_valid(value))            -- JSON value
    );
  `,
}
