/** A domain table the merge engine reconciles, plus its primary key column. */
export interface SyncTable {
  name: string
  pk: string
}

/**
 * Domain tables to merge, ordered parents-before-children so that applying
 * upserts in this order never violates a foreign key between tables
 * (algorithm step 6):
 *   - the side tables (`*_details`) reference tags
 *   - accounts reference account_groupings
 *   - transactions reference accounts and tags (merchant, location, journey)
 *   - balance corrections (migration 009) reference accounts
 *   - the import's lines (migration 010) reference accounts and transactions,
 *     its rules accounts
 *   - the budget tables (migration 008) come after transactions: budget moves
 *     (a spread's `spread_of`), overrides and counts reference transactions,
 *     and moves and overrides reference budgets. Periods and groups come
 *     before budgets, whose histories name them by JSON.
 * `tags` also references itself (parent_id, merged_into_id), and so does
 * `import_lines` (a replaced pending line's `replaced_by`), which no table
 * order can settle: `mergeDatabases` and `importAllTables` check foreign keys
 * at COMMIT. `applied_rates`, `currency_formats` and `synced_settings`
 * (migration 011, the settings every device shares) have no foreign keys and
 * sit with the other parent-free tables. `images` has none either; it comes first, as icons in
 * tags, accounts and groups refer to it (by JSON, not by a foreign key).
 * Likewise `tags` comes before accounts, which list their plain tags by JSON.
 *
 * The `settings` and `migrations` tables are intentionally absent: settings are
 * device-local-ish and ride along inside the uploaded blob without row merge;
 * migrations are reconciled by the schema gate, not by row merge. Nor is
 * `exchange_rates`, the device-local rate library: it can always be downloaded
 * again (it still rides along inside an uploaded blob, never merged); nor its
 * record of the day files it holds in full, `exchange_rate_files` (migration 013).
 * `sync_base` and `sync_base_info` (the per-row hashes of the last agreed
 * state, see syncBase.ts) are device-local in the same way. The import's
 * review in progress and its kept files (`import_staged_files`,
 * `import_staged_contents`, `import_staged_lines`, `import_staged_values`)
 * are not in the app's database at all: they live in the
 * staging database, a second database on the device (`STAGING_MIGRATIONS`),
 * which no sync, hash, merge or upload reads. Never list its tables here.
 */
export const SYNC_TABLES: readonly SyncTable[] = [
  { name: 'images', pk: 'id' },
  { name: 'tags', pk: 'id' },
  { name: 'location_details', pk: 'tag_id' },
  { name: 'merchant_details', pk: 'tag_id' },
  { name: 'journey_details', pk: 'tag_id' },
  { name: 'applied_rates', pk: 'id' },
  { name: 'currency_formats', pk: 'id' },
  { name: 'synced_settings', pk: 'id' },
  { name: 'account_groupings', pk: 'id' },
  { name: 'accounts', pk: 'id' },
  { name: 'transactions', pk: 'id' },
  { name: 'balance_corrections', pk: 'id' },
  { name: 'import_lines', pk: 'id' },
  { name: 'import_rules', pk: 'id' },
  { name: 'budget_periods', pk: 'id' },
  { name: 'budget_groups', pk: 'id' },
  { name: 'budgets', pk: 'id' },
  { name: 'budget_moves', pk: 'id' },
  { name: 'budget_overrides', pk: 'id' },
  { name: 'budget_counts', pk: 'id' },
]
