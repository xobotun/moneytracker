import type { Migration } from './index'

// Settings every device shares (design §8.1 of docs/plans/2026-12-10-stories-build-design.md):
// the home time zone first. Not the device-local `settings` table (migration
// 001), which is never synced. The id is name-based (nameBasedId('synced_settings',
// key)), so two devices write one row and sync merges their picks row by row,
// the later `updated_at_utc` winning. A seed (a sync that uploads while no
// home zone exists) is stamped with the epoch, so any pick wins over it. The
// app never sets `deleted_at_utc`: a setting, once set, is only changed.
// No seed rows, no index: the id is derived from the key. Synced after
// `currency_formats` (SYNC_TABLES); it references nothing.
export const migration: Migration = {
  version: 11,
  up: `
    CREATE TABLE synced_settings (
      id              TEXT PRIMARY KEY,                                  -- UUIDv5: nameBasedId('synced_settings', key)
      key             TEXT NOT NULL,                                     -- e.g. 'time.homeZone'
      value           TEXT NOT NULL CHECK (json_valid(value)),           -- JSON, encoded as settings.value is
      created_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant; a seed: the epoch
      updated_at_utc  TEXT NOT NULL,                                     -- ISO 8601 UTC instant; a seed: the epoch
      deleted_at_utc  TEXT                                               -- ISO 8601 UTC instant; never set by the app
    )
  `,
}
