import type { Database } from '@/db/Database'
import type { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import type { AccountsRepository } from '@/db/repositories/AccountsRepository'
import type { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import type { CurrencyFormatsRepository } from '@/db/repositories/CurrencyFormatsRepository'
import type { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import type { ImagesRepository } from '@/db/repositories/ImagesRepository'
import type { SettingsRepository } from '@/db/repositories/SettingsRepository'
import type { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import type { TagsRepository } from '@/db/repositories/TagsRepository'
import type { TransactionsRepository } from '@/db/repositories/TransactionsRepository'

// The `@/db/init` stand-in for the budget pages' component tests: getters
// over `held`, which the harness (./harness.ts) fills for each test. It
// imports nothing at runtime, so a spec's hoisted `vi.mock` can load it
// before anything else:
//
//   vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

/** The stub rate service: the budgets store asks it for missing rates. */
export interface StubRateService {
  ensure(day: string, pairs: [string, string][]): Promise<number>
  ensureMany(days: string[], pairs: [string, string][]): Promise<number>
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
  getAppliedRatesRepository: () => need(held.appliedRates, 'getAppliedRatesRepository'),
  getExchangeRatesRepository: () => need(held.exchangeRates, 'getExchangeRatesRepository'),
  getCurrencyFormatsRepository: () => need(held.currencyFormats, 'getCurrencyFormatsRepository'),
  getImagesRepository: () => need(held.images, 'getImagesRepository'),
  getRateService: () => need(held.rateService, 'getRateService'),
}
