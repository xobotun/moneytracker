import type { Migration } from '../index'
import { migration as importStagingMigration } from './001_import_staging'

/**
 * The staging database's own ordered list of migrations (docs/plans/2026-11-28-import-design.md
 * §6.3): the import's review in progress, kept on this device in a second SQLite database
 * (`moneytracker-import`), never in the app's. Applied by the same `runMigrations`, with its
 * own `migrations` table and its own versions from 1. Never mixed with `ALL_MIGRATIONS`, the
 * app's database's single list: nothing in this database is synced, hashed, merged or
 * uploaded.
 */
export const STAGING_MIGRATIONS: Migration[] = [importStagingMigration]
