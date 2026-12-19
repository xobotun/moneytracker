import type { Migration } from './index'

// `tags.sort_order`: where a tag stands among its siblings (the live tags of one kind under
// one parent; MTKR-352, TAGS-16). Position 0, 1, 2 … as `account_groupings.sort_order` does
// (migration 002), written by `TagsRepository.reorder`, which renumbers the siblings it is
// given and writes only the rows whose position changes.
//
// INTEGER, not REAL: the whole sibling list is renumbered on every reorder, as for accounts,
// so no fractional midpoints are needed and nothing runs out of precision. Two devices that
// reorder the same level settle by latest-write-wins per row, so ties and gaps can arise; the
// readers break them by name, then id (`bySiblingOrder`, src/tags/tree.ts).
//
// Nullable on purpose, unlike the accounts' `sort_order NOT NULL`: existing tags, and tags
// created or moved under another parent later, have no position and follow the ordered ones,
// by name (what the page showed before this column). NULL = never placed; creating a tag
// needs no renumbering of its siblings, and two devices that each add a tag do not clash.
//
// `ALTER TABLE ADD COLUMN` appends, so the column is last in the table (and in
// `SYNC_COLUMNS.tags`). The schema version this bumps re-keys the sync base once, as 006's
// comment says.
export const migration: Migration = {
  version: 14,
  up: `
    ALTER TABLE tags ADD COLUMN sort_order INTEGER
  `,
}
