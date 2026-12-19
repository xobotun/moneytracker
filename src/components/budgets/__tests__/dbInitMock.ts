import type { Database } from '@/db/Database'
import type { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import type { AccountsRepository } from '@/db/repositories/AccountsRepository'
import type { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import type { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import type { CurrencyFormatsRepository } from '@/db/repositories/CurrencyFormatsRepository'
import type { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import type { ImagesRepository } from '@/db/repositories/ImagesRepository'
import type { ImportLinesRepository } from '@/db/repositories/ImportLinesRepository'
import { LooksRepository } from '@/db/repositories/LooksRepository'
import type { ImportRulesRepository } from '@/db/repositories/ImportRulesRepository'
import type { ImportStagingRepository } from '@/db/repositories/ImportStagingRepository'
import type { SettingsRepository } from '@/db/repositories/SettingsRepository'
import type { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import type { TagsRepository } from '@/db/repositories/TagsRepository'
import type { TransactionsRepository } from '@/db/repositories/TransactionsRepository'

// The `@/db/init` stand-in for the budget pages' component tests, and for the
// import's store and pages: getters over `held`, which the harness
// (./harness.ts) or the spec fills for each test. It imports nothing at
// runtime, so a spec's hoisted `vi.mock` can load it before anything else:
//
//   vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

/** The stub rate service: the budgets store asks it for missing rates. */
export interface StubRateService {
  ensure(day: string, pairs: [string, string][]): Promise<number>
  ensureMany(days: string[], pairs: [string, string][]): Promise<number>
  lastAskFailed(date: string, x: string, y: string): boolean
}

/** What the current test's `@/db/init` hands out; null outside a test. */
export const held: {
  db: Database | null
  settings: SettingsRepository | null
  tags: TagsRepository | null
  tagDetails: TagDetailsRepository | null
  accounts: AccountsRepository | null
  accountGroupings: AccountGroupingsRepository | null
  transactions: TransactionsRepository | null
  balanceCorrections: BalanceCorrectionsRepository | null
  syncedSettings: SyncedSettingsRepository | null
  importLines: ImportLinesRepository | null
  importRules: ImportRulesRepository | null
  /**
   * The import's staging database (a second in-memory database migrated with
   * `STAGING_MIGRATIONS`, which the spec opens) and its repository: what
   * `initStagingDatabase` hands out once the spec has filled them.
   */
  stagingDb: Database | null
  staging: ImportStagingRepository | null
  appliedRates: AppliedRatesRepository | null
  exchangeRates: ExchangeRatesRepository | null
  currencyFormats: CurrencyFormatsRepository | null
  images: ImagesRepository | null
  rateService: StubRateService | null
} = {
  db: null,
  settings: null,
  tags: null,
  tagDetails: null,
  accounts: null,
  accountGroupings: null,
  transactions: null,
  balanceCorrections: null,
  syncedSettings: null,
  importLines: null,
  importRules: null,
  stagingDb: null,
  staging: null,
  appliedRates: null,
  exchangeRates: null,
  currencyFormats: null,
  images: null,
  rateService: null,
}

function need<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`${what}: the budgets test harness is not set up.`)
  return value
}

/** The `@/db/init` functions the stores and pages call, over `held`. */
export const dbInit = {
  getDatabase: () => need(held.db, 'getDatabase'),
  getSettingsRepository: () => need(held.settings, 'getSettingsRepository'),
  getTagsRepository: () => need(held.tags, 'getTagsRepository'),
  getTagDetailsRepository: () => need(held.tagDetails, 'getTagDetailsRepository'),
  getAccountsRepository: () => need(held.accounts, 'getAccountsRepository'),
  getAccountGroupingsRepository: () => need(held.accountGroupings, 'getAccountGroupingsRepository'),
  getTransactionsRepository: () => need(held.transactions, 'getTransactionsRepository'),
  getBalanceCorrectionsRepository: () =>
    need(held.balanceCorrections, 'getBalanceCorrectionsRepository'),
  // The import reads the home zone at every file it reads: a spec that sets no `held.syncedSettings`
  // gets the repository over `held.db` (no row: the device's zone), one that sets it gets its own.
  getSyncedSettingsRepository: () =>
    held.syncedSettings ??
    (held.db
      ? new SyncedSettingsRepository(held.db)
      : need(held.syncedSettings, 'getSyncedSettingsRepository')),
  getImportLinesRepository: () => need(held.importLines, 'getImportLinesRepository'),
  getImportRulesRepository: () => need(held.importRules, 'getImportRulesRepository'),
  // The staging database is opened by the spec (`held.stagingDb`, `held.staging`): opening it
  // here only checks it is there, as the app's `initStagingDatabase` resolves once it is open.
  initStagingDatabase: async (): Promise<void> => {
    need(held.staging, 'initStagingDatabase')
  },
  getStagingDatabase: () => need(held.stagingDb, 'getStagingDatabase'),
  getImportStagingRepository: () => need(held.staging, 'getImportStagingRepository'),
  getAppliedRatesRepository: () => need(held.appliedRates, 'getAppliedRatesRepository'),
  getExchangeRatesRepository: () => need(held.exchangeRates, 'getExchangeRatesRepository'),
  getCurrencyFormatsRepository: () => need(held.currencyFormats, 'getCurrencyFormatsRepository'),
  getImagesRepository: () => need(held.images, 'getImagesRepository'),
  // The pickers' looks in use: always the repository over `held.db`, which every harness fills.
  getLooksRepository: () => new LooksRepository(need(held.db, 'getLooksRepository')),
  getRateService: () => need(held.rateService, 'getRateService'),
  // No sync provider: the automatic sync that `startAppWide` installs (SYNC-13) never runs here.
  getSyncBackend: () => null,
}
