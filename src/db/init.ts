import { shallowRef } from 'vue'
import { Database } from './Database'
import { ALL_MIGRATIONS, runMigrations } from './migrations'
import { STAGING_MIGRATIONS } from './migrations/staging'
import { SettingsRepository } from './repositories/SettingsRepository'
import { TagsRepository } from './repositories/TagsRepository'
import { TagDetailsRepository } from './repositories/TagDetailsRepository'
import { AccountsRepository } from './repositories/AccountsRepository'
import { ExchangeRatesRepository } from './repositories/ExchangeRatesRepository'
import { AppliedRatesRepository } from './repositories/AppliedRatesRepository'
import { CurrencyFormatsRepository } from './repositories/CurrencyFormatsRepository'
import { AccountGroupingsRepository } from './repositories/AccountGroupingsRepository'
import { TransactionsRepository } from './repositories/TransactionsRepository'
import { BalanceCorrectionsRepository } from './repositories/BalanceCorrectionsRepository'
import { SyncedSettingsRepository } from './repositories/SyncedSettingsRepository'
import { ImagesRepository } from './repositories/ImagesRepository'
import { LooksRepository } from './repositories/LooksRepository'
import { ImportLinesRepository } from './repositories/ImportLinesRepository'
import { ImportRulesRepository } from './repositories/ImportRulesRepository'
import { ImportStagingRepository } from './repositories/ImportStagingRepository'
import { RateService } from '../money/rateService'
import { PROVIDERS } from '../money/providers'
import { todayLocal } from '../money/dates'
import type { SyncBackend } from '../sync/SyncBackend'
import { buildBackend } from '../sync/backendFactory'
import { loadProviderConfig, saveSyncError, type ProviderConfig } from '../sync/localState'

let database: Database | null = null
// shallowRef, not a plain variable: Vue tracks reads of `.value`, so a computed
// such as "is a backend available?" re-evaluates when the provider changes.
// Shallow so the backend object itself is not wrapped in a reactive proxy.
const syncBackend = shallowRef<SyncBackend | null>(null)
let settingsRepository: SettingsRepository | null = null
let tagsRepository: TagsRepository | null = null
let tagDetailsRepository: TagDetailsRepository | null = null
let accountsRepository: AccountsRepository | null = null
let exchangeRatesRepository: ExchangeRatesRepository | null = null
let appliedRatesRepository: AppliedRatesRepository | null = null
let currencyFormatsRepository: CurrencyFormatsRepository | null = null
let accountGroupingsRepository: AccountGroupingsRepository | null = null
let transactionsRepository: TransactionsRepository | null = null
let balanceCorrectionsRepository: BalanceCorrectionsRepository | null = null
let syncedSettingsRepository: SyncedSettingsRepository | null = null
let imagesRepository: ImagesRepository | null = null
let looksRepository: LooksRepository | null = null
let importLinesRepository: ImportLinesRepository | null = null
let importRulesRepository: ImportRulesRepository | null = null
let rateService: RateService | null = null

// The import's staging database (design §6.3): the review in progress, in a
// second SQLite database on this device with its own wa-sqlite module, file
// and IndexedDB database, so nothing staged ever reaches the app's database
// (and with it a sync, a hash, a merge or an upload). Opened lazily, by the
// first caller of initStagingDatabase(), never at the app's start. Each
// Database has its own module and its own lock: never await one database
// inside the other's transaction.
//
// IDBBatchAtomicVFS names its Web Locks after the file's path only, not its
// IndexedDB database: the staging file must never be named like the app's
// database file (`moneytracker.db`), or the two would take each other's locks.
const STAGING_FILE = 'moneytracker-import.db'
const STAGING_IDB = 'moneytracker-import'
let stagingDatabase: Database | null = null
let stagingOpening: Promise<Database> | null = null
let importStagingRepository: ImportStagingRepository | null = null

export async function initDatabase(): Promise<void> {
  database = new Database()
  await database.init({ filePath: 'moneytracker.db', persist: true })
  await runMigrations(database, ALL_MIGRATIONS)
  settingsRepository = new SettingsRepository(database)
  tagsRepository = new TagsRepository(database)
  tagDetailsRepository = new TagDetailsRepository(database)
  accountsRepository = new AccountsRepository(database)
  exchangeRatesRepository = new ExchangeRatesRepository(database)
  appliedRatesRepository = new AppliedRatesRepository(database)
  currencyFormatsRepository = new CurrencyFormatsRepository(database)
  accountGroupingsRepository = new AccountGroupingsRepository(database)
  transactionsRepository = new TransactionsRepository(database)
  balanceCorrectionsRepository = new BalanceCorrectionsRepository(database)
  syncedSettingsRepository = new SyncedSettingsRepository(database)
  imagesRepository = new ImagesRepository(database)
  looksRepository = new LooksRepository(database)
  importLinesRepository = new ImportLinesRepository(database)
  importRulesRepository = new ImportRulesRepository(database)
  rateService = new RateService({
    exchangeRates: exchangeRatesRepository,
    appliedRates: appliedRatesRepository,
    providers: PROVIDERS,
    today: () => todayLocal(),
  })

  // Build the sync backend from the stored provider config. null when the
  // user has not configured a provider; Settings.vue's "Sync now" button
  // disables itself in that case.
  applyStoredProviderConfig()
}

export function getDatabase(): Database {
  if (!database) throw new Error('Database not initialized. Call initDatabase() first.')
  return database
}

/** Registers the backend used to sync the local database with the remote (null = sync off). */
export function setSyncBackend(backend: SyncBackend | null): void {
  syncBackend.value = backend
}

/**
 * Returns the registered backend, or null when no provider is configured.
 * Reactive: reading it inside a computed or watcher tracks provider switches.
 */
export function getSyncBackend(): SyncBackend | null {
  return syncBackend.value
}

/** Rebuilds and registers the backend for `cfg`. Call after the provider config changes. */
export function applyProviderConfig(cfg: ProviderConfig): void {
  setSyncBackend(buildBackend(cfg))
}

/**
 * Registers the backend from the stored provider config at app startup.
 * Never throws: sync is optional, so unreadable storage or a malformed config
 * turns sync off (and records why, if storage allows) instead of failing the
 * whole app start.
 */
export function applyStoredProviderConfig(load: () => ProviderConfig = loadProviderConfig): void {
  try {
    applyProviderConfig(load())
  } catch (e) {
    setSyncBackend(null)
    console.warn('Sync disabled: could not load the sync provider settings.', e)
    const reason = e instanceof Error ? e.message : String(e)
    try {
      saveSyncError({
        atUtc: new Date().toISOString(),
        message: `Sync is off: the saved sync settings could not be loaded (${reason}). Re-enter them below.`,
      })
    } catch {
      // Storage itself is unusable; the warning above is all we can do.
    }
  }
}

export function getSettingsRepository(): SettingsRepository {
  if (!settingsRepository) throw new Error('Database not initialized. Call initDatabase() first.')
  return settingsRepository
}

export function getTagsRepository(): TagsRepository {
  if (!tagsRepository) throw new Error('Database not initialized. Call initDatabase() first.')
  return tagsRepository
}

export function getTagDetailsRepository(): TagDetailsRepository {
  if (!tagDetailsRepository) throw new Error('Database not initialized. Call initDatabase() first.')
  return tagDetailsRepository
}

export function getAccountsRepository(): AccountsRepository {
  if (!accountsRepository) throw new Error('Database not initialized. Call initDatabase() first.')
  return accountsRepository
}

export function getExchangeRatesRepository(): ExchangeRatesRepository {
  if (!exchangeRatesRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return exchangeRatesRepository
}

export function getAppliedRatesRepository(): AppliedRatesRepository {
  if (!appliedRatesRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return appliedRatesRepository
}

export function getCurrencyFormatsRepository(): CurrencyFormatsRepository {
  if (!currencyFormatsRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return currencyFormatsRepository
}

export function getAccountGroupingsRepository(): AccountGroupingsRepository {
  if (!accountGroupingsRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return accountGroupingsRepository
}

export function getTransactionsRepository(): TransactionsRepository {
  if (!transactionsRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return transactionsRepository
}

export function getSyncedSettingsRepository(): SyncedSettingsRepository {
  if (!syncedSettingsRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return syncedSettingsRepository
}

export function getBalanceCorrectionsRepository(): BalanceCorrectionsRepository {
  if (!balanceCorrectionsRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return balanceCorrectionsRepository
}

export function getImagesRepository(): ImagesRepository {
  if (!imagesRepository) throw new Error('Database not initialized. Call initDatabase() first.')
  return imagesRepository
}

export function getLooksRepository(): LooksRepository {
  if (!looksRepository) throw new Error('Database not initialized. Call initDatabase() first.')
  return looksRepository
}

export function getImportLinesRepository(): ImportLinesRepository {
  if (!importLinesRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return importLinesRepository
}

export function getImportRulesRepository(): ImportRulesRepository {
  if (!importRulesRepository)
    throw new Error('Database not initialized. Call initDatabase() first.')
  return importRulesRepository
}

async function openStagingDatabase(): Promise<Database> {
  const db = new Database()
  await db.init({ filePath: STAGING_FILE, persist: true, idbName: STAGING_IDB })
  try {
    await runMigrations(db, STAGING_MIGRATIONS)
  } catch (e) {
    await db.close()
    throw e
  }
  return db
}

/**
 * Opens the staging database once: a call while it opens waits for the same
 * open, and a call after it resolves at once. A failed open is forgotten, so
 * the next call tries again.
 */
export function initStagingDatabase(): Promise<void> {
  if (stagingOpening === null) {
    const opening = openStagingDatabase()
    stagingOpening = opening
    opening.then(
      (db) => {
        // closeDatabase() may have run meanwhile: it closes this one itself.
        if (stagingOpening !== opening) return
        stagingDatabase = db
        importStagingRepository = new ImportStagingRepository(db)
      },
      () => {
        if (stagingOpening === opening) stagingOpening = null
      },
    )
  }
  return stagingOpening.then(() => {})
}

export function getStagingDatabase(): Database {
  if (!stagingDatabase)
    throw new Error('Staging database not open. Call initStagingDatabase() first.')
  return stagingDatabase
}

/** The import's review in progress, over the staging database. */
export function getImportStagingRepository(): ImportStagingRepository {
  if (!importStagingRepository)
    throw new Error('Staging database not open. Call initStagingDatabase() first.')
  return importStagingRepository
}

/** Resolves and refreshes exchange rates (see src/money/rateService.ts). */
export function getRateService(): RateService {
  if (!rateService) throw new Error('Database not initialized. Call initDatabase() first.')
  return rateService
}

/**
 * Closes the database and the staging database (waiting for an open still in
 * flight), and resets module-level singletons. Useful for testing.
 */
export async function closeDatabase(): Promise<void> {
  if (database) {
    await database.close()
  }
  const opening = stagingOpening
  stagingOpening = null
  stagingDatabase = null
  importStagingRepository = null
  if (opening) {
    // A failed open has nothing to close.
    const staging = await opening.catch(() => null)
    await staging?.close()
  }
  database = null
  syncBackend.value = null
  settingsRepository = null
  tagsRepository = null
  tagDetailsRepository = null
  accountsRepository = null
  exchangeRatesRepository = null
  appliedRatesRepository = null
  currencyFormatsRepository = null
  accountGroupingsRepository = null
  transactionsRepository = null
  balanceCorrectionsRepository = null
  syncedSettingsRepository = null
  imagesRepository = null
  importLinesRepository = null
  importRulesRepository = null
  rateService = null
}
