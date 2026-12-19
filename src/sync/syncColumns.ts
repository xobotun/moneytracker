// Per-table column type descriptors used by csvCodec's bulk-import path.
//
// For each table in SYNC_TABLES, lists the columns in CREATE-TABLE order
// with their SQLite affinity and nullability. The CSV import builds a
// SELECT list from this descriptor:
//
//   INTEGER     → CAST(json_extract(value, '$.col') AS INTEGER)
//   REAL        → CAST(json_extract(value, '$.col') AS REAL)
//   TEXT + null → nullif(json_extract(value, '$.col'), '')
//   TEXT + !null→ json_extract(value, '$.col')
//
// The match against PRAGMA table_info is enforced by syncColumns.spec.ts —
// changing the schema and forgetting to update this file fails CI.

import type { SyncRow } from './types'
import { EPOCH_UTC } from './types'
import { rankOf } from '../money/levels'

export interface ColumnDescriptor {
  name: string
  sqlType: 'TEXT' | 'INTEGER' | 'REAL'
  nullable: boolean
}

/**
 * Columns that cache something computed from other rows on each device (the
 * account balance, from the transactions and balance corrections). The merge and the database hash
 * ignore them — two devices may hold different values mid-flight, and that
 * must not count as a conflict or a difference — and the merge rebuilds them
 * afterwards (`recalculateBalances`). They still travel in the CSV / blob,
 * possibly stale, which is safe: any reader merges, and the merge overwrites
 * whatever value arrived.
 */
export const DERIVED_COLUMNS: Record<string, readonly string[]> = {
  accounts: ['balance_value', 'balance_scale'],
}

/**
 * Columns the merge comparison and the database hash skip: the derived ones,
 * plus the timestamps of rows each device computes on its own. Two devices
 * that resolve the same applied rate, or add the same picture (an image's id
 * comes from its content), write the same row at different moments; that is
 * neither a conflict nor a difference. A real change still counts — the merge
 * reads the timestamps to see which side moved.
 */
export const EQUALITY_IGNORED_COLUMNS: Record<string, readonly string[]> = {
  ...DERIVED_COLUMNS,
  applied_rates: ['created_at_utc', 'updated_at_utc'],
  images: ['created_at_utc', 'updated_at_utc'],
  // Every device computes the same row for a transaction
  // (docs/plans/2026-11-14-budgets-data-design.md §5).
  budget_counts: ['created_at_utc', 'updated_at_utc'],
}

/**
 * Tables each device recomputes from the other tables (`budget_counts`, from
 * the transactions and the budgets) or resolves on its own (`applied_rates`:
 * two devices resolving a day at different times differ in `reference_date`).
 * A conflict on one of their rows is settled as any other (delete wins, then
 * `ROW_RANK`, then the newest) but not reported: nobody typed the row, so no
 * change of a user is lost (a manual override outranks and still wins).
 * `images` too: a picture's id is its content, so two copies differ only in
 * being deleted, which `repairImages` decides again after the merge from the
 * pictures' uses (TAGS-04.17; Pavel asked for no prompts about pictures'
 * deletes).
 */
export const RECOMPUTED_TABLES: ReadonlySet<string> = new Set([
  'budget_counts',
  'applied_rates',
  'images',
])

/**
 * Tables whose two tombstones for one row are settled without a report: only their delete stamps
 * differ and the outcome is the same whichever wins (SYNC-06.9). `budget_moves`: a spread redone
 * on one device and its purchase deleted on another both delete the old moves.
 */
export const TOMBSTONES_SETTLED_TABLES: ReadonlySet<string> = new Set(['budget_moves'])

/**
 * Tables whose rows a device may seed on its own (`synced_settings`: the home
 * zone), stamped with the epoch so any pick wins over them. A conflict whose
 * losing copy is such a seed loses nobody's change and is settled without a
 * report: seed against seed, or a pick against a seed. Pick against pick is
 * still reported.
 */
export const SEEDED_TABLES: ReadonlySet<string> = new Set(['synced_settings'])

/** True when `row` of `table` is a seed (stamped with the epoch). */
export function isSeedRow(table: string, row: SyncRow): boolean {
  return SEEDED_TABLES.has(table) && row.updated_at_utc === EPOCH_UTC
}

/**
 * How firmly a row holds in a sync conflict, for tables where some rows must
 * win whatever the timestamps. After "delete wins", the higher rank wins;
 * equal ranks fall back to the newest. Applied rates rank by `rankOf` — the
 * user's override, then the provider's level, then direct over cross, "none
 * found" last — the same order the resolver keeps, so an override is never
 * lost to a device that resolved the same day, a found rate never to an empty
 * row from a device that was offline, and a row the resolver improved is not
 * undone by a device with worse data (which would resolve it again, forever).
 *
 * A merged tag outranks a plainly deleted one. Only two tombstones get this
 * far (a live tag is never merged), and the merged one remembers where its
 * references go (decisions §2.5): a later plain delete must not lose that.
 */
export const ROW_RANK: Record<string, (row: SyncRow) => number> = {
  applied_rates: (row) =>
    rankOf({
      provider: row.provider as string | null,
      rate: row.rate as number | null,
      via: row.via as string | null,
    }),
  tags: (row) => (row.merged_into_id == null ? 0 : 1),
}

export const SYNC_COLUMNS: Record<string, ColumnDescriptor[]> = {
  images: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'media_type', sqlType: 'TEXT', nullable: false },
    { name: 'content', sqlType: 'TEXT', nullable: false },
    { name: 'width', sqlType: 'INTEGER', nullable: true },
    { name: 'height', sqlType: 'INTEGER', nullable: true },
    { name: 'source', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  tags: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'kind', sqlType: 'TEXT', nullable: false },
    { name: 'name', sqlType: 'TEXT', nullable: false },
    { name: 'parent_id', sqlType: 'TEXT', nullable: true },
    { name: 'moved_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'description', sqlType: 'TEXT', nullable: true },
    { name: 'synonyms', sqlType: 'TEXT', nullable: false },
    { name: 'retired_names', sqlType: 'TEXT', nullable: false },
    { name: 'colour', sqlType: 'TEXT', nullable: true },
    { name: 'icon', sqlType: 'TEXT', nullable: true },
    { name: 'merged_into_id', sqlType: 'TEXT', nullable: true },
    { name: 'archived_at_utc', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
    // Added by migration 007, so it comes last in the table.
    { name: 'is_income', sqlType: 'INTEGER', nullable: true },
    // Added by migration 014 (MTKR-352), last in the table: NULL = never placed among its siblings.
    { name: 'sort_order', sqlType: 'INTEGER', nullable: true },
  ],

  location_details: [
    { name: 'tag_id', sqlType: 'TEXT', nullable: true },
    { name: 'address', sqlType: 'TEXT', nullable: true },
    { name: 'latitude', sqlType: 'REAL', nullable: true },
    { name: 'longitude', sqlType: 'REAL', nullable: true },
    { name: 'merchant_id', sqlType: 'TEXT', nullable: true },
    { name: 'radius_metres', sqlType: 'INTEGER', nullable: false },
    { name: 'auto_match', sqlType: 'INTEGER', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  merchant_details: [
    { name: 'tag_id', sqlType: 'TEXT', nullable: true },
    { name: 'default_category_id', sqlType: 'TEXT', nullable: true },
    { name: 'auto_match', sqlType: 'INTEGER', nullable: false },
    { name: 'is_online', sqlType: 'INTEGER', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  journey_details: [
    { name: 'tag_id', sqlType: 'TEXT', nullable: true },
    { name: 'start_date', sqlType: 'TEXT', nullable: true },
    { name: 'end_date', sqlType: 'TEXT', nullable: true },
    { name: 'currency', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  applied_rates: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'date', sqlType: 'TEXT', nullable: false },
    { name: 'currency_a', sqlType: 'TEXT', nullable: false },
    { name: 'currency_b', sqlType: 'TEXT', nullable: false },
    { name: 'rate', sqlType: 'REAL', nullable: true },
    { name: 'provider', sqlType: 'TEXT', nullable: true },
    { name: 'via', sqlType: 'TEXT', nullable: true },
    { name: 'reference_date', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  currency_formats: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'currency', sqlType: 'TEXT', nullable: false },
    { name: 'symbol', sqlType: 'TEXT', nullable: false },
    { name: 'position', sqlType: 'TEXT', nullable: false },
    { name: 'space', sqlType: 'INTEGER', nullable: false },
    { name: 'decimals', sqlType: 'INTEGER', nullable: false },
    { name: 'units', sqlType: 'TEXT', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  synced_settings: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'key', sqlType: 'TEXT', nullable: false },
    { name: 'value', sqlType: 'TEXT', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  account_groupings: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'name', sqlType: 'TEXT', nullable: false },
    { name: 'colour', sqlType: 'TEXT', nullable: false },
    { name: 'icon', sqlType: 'TEXT', nullable: false },
    { name: 'sort_order', sqlType: 'INTEGER', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  accounts: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'name', sqlType: 'TEXT', nullable: false },
    { name: 'balance_currency', sqlType: 'TEXT', nullable: false },
    { name: 'balance_value', sqlType: 'INTEGER', nullable: false },
    { name: 'balance_scale', sqlType: 'INTEGER', nullable: false },
    { name: 'is_cash', sqlType: 'INTEGER', nullable: false },
    { name: 'tags', sqlType: 'TEXT', nullable: false },
    { name: 'colour', sqlType: 'TEXT', nullable: false },
    { name: 'icon', sqlType: 'TEXT', nullable: false },
    { name: 'grouping_id', sqlType: 'TEXT', nullable: true },
    { name: 'sort_order', sqlType: 'INTEGER', nullable: false },
    { name: 'archived_at_utc', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  transactions: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'account_id__from', sqlType: 'TEXT', nullable: true },
    { name: 'account_id__to', sqlType: 'TEXT', nullable: true },
    { name: 'amount_value__from', sqlType: 'INTEGER', nullable: false },
    { name: 'amount_scale__from', sqlType: 'INTEGER', nullable: false },
    { name: 'amount_currency__from', sqlType: 'TEXT', nullable: false },
    { name: 'amount_value__to', sqlType: 'INTEGER', nullable: false },
    { name: 'amount_scale__to', sqlType: 'INTEGER', nullable: false },
    { name: 'amount_currency__to', sqlType: 'TEXT', nullable: false },
    { name: 'transaction_at_local', sqlType: 'TEXT', nullable: false },
    { name: 'transaction_at_zone', sqlType: 'TEXT', nullable: false },
    { name: 'transaction_at_source', sqlType: 'TEXT', nullable: true },
    { name: 'date_override_local', sqlType: 'TEXT', nullable: true },
    { name: 'date_override_zone', sqlType: 'TEXT', nullable: true },
    { name: 'tags', sqlType: 'TEXT', nullable: false },
    { name: 'categories', sqlType: 'TEXT', nullable: false },
    { name: 'merchant_id', sqlType: 'TEXT', nullable: true },
    { name: 'location_lat', sqlType: 'REAL', nullable: true },
    { name: 'location_lon', sqlType: 'REAL', nullable: true },
    { name: 'location_id', sqlType: 'TEXT', nullable: true },
    { name: 'journey_id', sqlType: 'TEXT', nullable: true },
    { name: 'description__user', sqlType: 'TEXT', nullable: true },
    { name: 'description__auto', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
    { name: 'is_refund', sqlType: 'INTEGER', nullable: true },
  ],

  balance_corrections: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'account_id', sqlType: 'TEXT', nullable: false },
    { name: 'balance_value', sqlType: 'INTEGER', nullable: false },
    { name: 'balance_scale', sqlType: 'INTEGER', nullable: false },
    { name: 'balance_currency', sqlType: 'TEXT', nullable: false },
    { name: 'corrected_at_local', sqlType: 'TEXT', nullable: false },
    { name: 'corrected_at_zone', sqlType: 'TEXT', nullable: false },
    { name: 'note', sqlType: 'TEXT', nullable: true },
    { name: 'category_id', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  import_lines: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'source', sqlType: 'TEXT', nullable: false },
    { name: 'account_id', sqlType: 'TEXT', nullable: false },
    { name: 'line_key', sqlType: 'TEXT', nullable: false },
    { name: 'occurrence', sqlType: 'INTEGER', nullable: false },
    { name: 'line_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'state', sqlType: 'TEXT', nullable: false },
    { name: 'replaced_by', sqlType: 'TEXT', nullable: true },
    { name: 'transaction_id', sqlType: 'TEXT', nullable: true },
    { name: 'text_match', sqlType: 'TEXT', nullable: false },
    { name: 'kind', sqlType: 'TEXT', nullable: false },
    { name: 'raw', sqlType: 'TEXT', nullable: false },
    { name: 'written', sqlType: 'TEXT', nullable: true },
    { name: 'decision', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  import_rules: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'source', sqlType: 'TEXT', nullable: true },
    { name: 'account_id', sqlType: 'TEXT', nullable: true },
    { name: 'pattern', sqlType: 'TEXT', nullable: false },
    { name: 'outcome', sqlType: 'TEXT', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  budget_periods: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'name', sqlType: 'TEXT', nullable: false },
    { name: 'history', sqlType: 'TEXT', nullable: false },
    { name: 'starts', sqlType: 'TEXT', nullable: false },
    { name: 'archived_at_utc', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  budget_groups: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'name', sqlType: 'TEXT', nullable: false },
    { name: 'icon', sqlType: 'TEXT', nullable: false },
    { name: 'colour', sqlType: 'TEXT', nullable: false },
    { name: 'history', sqlType: 'TEXT', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  budgets: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'name', sqlType: 'TEXT', nullable: false },
    { name: 'colour', sqlType: 'TEXT', nullable: true },
    { name: 'icon', sqlType: 'TEXT', nullable: true },
    { name: 'history', sqlType: 'TEXT', nullable: false },
    { name: 'starts', sqlType: 'TEXT', nullable: false },
    { name: 'archived_at_utc', sqlType: 'TEXT', nullable: true },
    { name: 'hidden_at_utc', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  budget_moves: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'made_on', sqlType: 'TEXT', nullable: false },
    { name: 'budget_id__from', sqlType: 'TEXT', nullable: true },
    { name: 'budget_id__to', sqlType: 'TEXT', nullable: true },
    { name: 'period_date__from', sqlType: 'TEXT', nullable: true },
    { name: 'period_date__to', sqlType: 'TEXT', nullable: true },
    { name: 'amount_value', sqlType: 'INTEGER', nullable: false },
    { name: 'amount_scale', sqlType: 'INTEGER', nullable: false },
    { name: 'amount_currency', sqlType: 'TEXT', nullable: false },
    { name: 'note', sqlType: 'TEXT', nullable: true },
    { name: 'spread_of', sqlType: 'TEXT', nullable: true },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  budget_overrides: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'budget_id', sqlType: 'TEXT', nullable: false },
    { name: 'transaction_id', sqlType: 'TEXT', nullable: false },
    { name: 'force', sqlType: 'TEXT', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],

  budget_counts: [
    { name: 'id', sqlType: 'TEXT', nullable: true },
    { name: 'counted', sqlType: 'TEXT', nullable: false },
    { name: 'not_counted', sqlType: 'TEXT', nullable: false },
    { name: 'created_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'updated_at_utc', sqlType: 'TEXT', nullable: false },
    { name: 'deleted_at_utc', sqlType: 'TEXT', nullable: true },
  ],
}
