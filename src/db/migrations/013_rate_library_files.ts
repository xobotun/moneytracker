import type { Migration } from './index'

// Two device-local additions to the rate library, neither synced (exchange-rates decisions,
// note of 2026-12-12; MTKR-269). A new migration rather than an edit of 002, so no device
// needs its database reset.
//
// `exchange_rates.is_new`: 1 while a row stored or changed since the last "Refresh rates" may
// still improve an older applied rate. A refresh resolves again only the older rates whose
// look-back window holds such a row (RATES-08.10), then clears it, so its work does not grow
// with the history. The rows held before this migration count as looked at: the refreshes
// before it resolved every older rate again.
//
// `exchange_rate_files`: per provider, the days whose files the library holds in full: a day
// file read once its day had settled (2 full UTC days back, RATES-04.12), or a year file from its first to its
// newest publication. Such a day's file is not downloaded again, and a rate the day takes from
// an earlier day's publication at that level is as good as it gets (RATES-04.12, RATES-04.11).
export const migration: Migration = {
  version: 13,
  up: `
    ALTER TABLE exchange_rates ADD COLUMN is_new INTEGER NOT NULL DEFAULT 0 CHECK (is_new IN (0, 1));
    CREATE INDEX idx_exchange_rates_new ON exchange_rates(date) WHERE is_new = 1;
    CREATE TABLE exchange_rate_files (
      provider   TEXT NOT NULL,                                          -- a provider id ('ecb', 'fawazahmed0', …)
      from_date  TEXT NOT NULL,                                          -- 'YYYY-MM-DD' the first day held in full
      to_date    TEXT NOT NULL,                                          -- 'YYYY-MM-DD' the last day held in full
      PRIMARY KEY (provider, from_date)
    );
  `,
}
