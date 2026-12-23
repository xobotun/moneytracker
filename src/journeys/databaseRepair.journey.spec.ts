import { describe, it, expect, afterEach, vi } from 'vitest'
import { SQLiteError } from 'wa-sqlite'
import { startJourney, type Journey } from '@/test-utils/journey'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const repair = vi.hoisted(() => ({ openDatabaseRepair: vi.fn() }))
vi.mock('@/recovery/startMode', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/recovery/startMode')>()),
  openDatabaseRepair: repair.openDatabaseRepair,
}))

// A page whose reads meet a damaged database (MTKR-388, APP-13.3): the whole app over an in-memory
// database, whose repository reads are made to fail as SQLite fails on a torn file.

const malformed = () => new SQLiteError('database disk image is malformed', 11)

describe('a damaged database on a page (APP-13.3)', { timeout: 20_000 }, () => {
  let j: Journey | null = null
  afterEach(async () => {
    await j?.unmount()
    j = null
    vi.restoreAllMocks()
    repair.openDatabaseRepair.mockClear()
  })

  it('APP-13.3 the Accounts page, failing with SQLITE_CORRUPT, says so and offers Database repair', async () => {
    j = await startJourney()
    await j.seed.account({ name: 'Wallet', currency: 'EUR' })
    vi.spyOn(AccountsRepository.prototype, 'sumsAfter').mockRejectedValue(malformed())

    await j.goTo('/accounts')
    await j.waitForText('Could not load the accounts. database disk image is malformed')
    j.see('The database on this device looks damaged.')
    await j.click('Open Database repair')

    expect(repair.openDatabaseRepair).toHaveBeenCalledOnce()
  })

  it('APP-13.3 the Transactions page, failing with SQLITE_CORRUPT, offers Database repair too', async () => {
    j = await startJourney()
    vi.spyOn(TransactionsRepository.prototype, 'listPage').mockRejectedValue(malformed())

    await j.goTo('/transactions')
    await j.waitForText('database disk image is malformed')
    await j.click('Open Database repair')

    expect(repair.openDatabaseRepair).toHaveBeenCalledOnce()
  })

  it('APP-13.3 an error that is not about a damaged database offers no repair', async () => {
    j = await startJourney()
    vi.spyOn(AccountsRepository.prototype, 'sumsAfter').mockRejectedValue(
      new SQLiteError('database is locked', 5),
    )

    await j.goTo('/accounts')
    await j.waitForText('Could not load the accounts. database is locked')
    j.notSee('Open Database repair')
  })
})
