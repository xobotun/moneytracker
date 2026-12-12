import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { setActivePinia, createPinia } from 'pinia'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import type { ShortId } from '@/db/shortId'
import { addDays, todayLocal } from '@/money/dates'
import { useAccountsStore } from '../accounts'
import { useLayoutStore } from '../layout'

// Real repositories over an in-memory database, so the store is tested
// against the real write-through behaviour rather than a hand-written fake.
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let transactionsRepo: TransactionsRepository
let correctionsRepo: BalanceCorrectionsRepository
vi.mock('@/db/init', () => ({
  getBalanceCorrectionsRepository: () => correctionsRepo,
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTransactionsRepository: () => transactionsRepo,
}))

function input(name: string) {
  return {
    name,
    balance: zeroMoney('EUR'),
    tags: [],
    grouping_id: null,
    colour: '#3b82f6',
    icon: primeIcon('wallet'),
  }
}

describe('useAccountsStore', () => {
  let db: Database
  let categoryId: ShortId // every transaction needs a category

  beforeEach(async () => {
    setActivePinia(createPinia())
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    transactionsRepo = new TransactionsRepository(db)
    correctionsRepo = new BalanceCorrectionsRepository(db)
    categoryId = (await new TagsRepository(db).create({ kind: 'category', name: 'Misc' })).id
  })

  afterEach(async () => {
    await db.close()
  })

  const names = () => useAccountsStore().accounts.map((a) => a.name)

  it('load() reads the accounts in list order', async () => {
    await accountsRepo.create(input('Cash'))
    await accountsRepo.create(input('Bank'))
    const store = useAccountsStore()
    expect(store.loaded).toBe(false)
    await store.load()
    expect(store.loaded).toBe(true)
    expect(names()).toEqual(['Cash', 'Bank'])
  })

  it('byId looks every account up, archived ones too, with one map for all readers', async () => {
    const store = useAccountsStore()
    const cash = await store.create(input('Cash'))
    const bank = await store.create(input('Bank'))
    await store.archive(bank.id)
    expect(store.byId.get(cash.id)?.name).toBe('Cash')
    expect(store.byId.get(bank.id)?.name).toBe('Bank')
    expect(store.byId).toBe(store.byId)
  })

  it('create() persists and appends', async () => {
    const store = useAccountsStore()
    await store.create(input('Cash'))
    await store.create(input('Bank'))
    expect(names()).toEqual(['Cash', 'Bank'])
    expect((await accountsRepo.list()).map((a) => a.name)).toEqual(['Cash', 'Bank'])
  })

  it('update() persists the patch', async () => {
    const store = useAccountsStore()
    const cash = await store.create(input('Cash'))
    await store.update(cash.id, { name: 'Pocket', colour: '#ef4444' })
    expect(store.accounts[0]).toMatchObject({ name: 'Pocket', colour: '#ef4444' })
    expect((await accountsRepo.findById(cash.id))!.name).toBe('Pocket')
  })

  describe('groups and order', () => {
    // Names per section, groups first (by name) and the ungrouped ones as '-'.
    const layout = () =>
      Object.fromEntries(
        useAccountsStore().sections.map((s) => [
          s.grouping?.name ?? '-',
          s.accounts.map((a) => a.name),
        ]),
      )

    async function setUp() {
      const store = useAccountsStore()
      const trip = await store.createGrouping({
        name: 'Trip',
        colour: '#000000',
        icon: primeIcon('car'),
      })
      const home = await store.createGrouping({
        name: 'Home',
        colour: '#000000',
        icon: primeIcon('home'),
      })
      const a = await store.create({ ...input('A'), grouping_id: trip.id })
      const b = await store.create({ ...input('B'), grouping_id: trip.id })
      const c = await store.create({ ...input('C'), grouping_id: home.id })
      const d = await store.create(input('D'))
      return { store, trip, home, a, b, c, d }
    }

    it('lists each group with its accounts, then the ungrouped accounts', async () => {
      await setUp()
      const store = useAccountsStore()
      expect(store.sections.map((s) => s.grouping?.name ?? null)).toEqual(['Trip', 'Home', null])
      expect(layout()).toEqual({ Trip: ['A', 'B'], Home: ['C'], '-': ['D'] })
    })

    it('always ends with the ungrouped section, even when it is empty', async () => {
      const store = useAccountsStore()
      await store.createGrouping({ name: 'Trip', colour: '#000000', icon: primeIcon('car') })
      expect(store.sections.map((s) => s.grouping?.name ?? null)).toEqual(['Trip', null])
      expect(store.sections[1]!.accounts).toEqual([])
    })

    it('ACCT-05.8 shows an account whose group was deleted elsewhere with the ungrouped ones', async () => {
      const { trip } = await setUp()
      // As a sync merge can leave it: the group row deleted, its accounts not moved.
      await db.run('UPDATE account_groupings SET deleted_at_utc = ? WHERE id = ?', [
        '2026-10-25T00:00:00.000Z',
        trip.id,
      ])
      await useAccountsStore().load()
      // Their old positions mix with the ungrouped ones; the next move renumbers.
      expect(Object.keys(layout())).toEqual(['Home', '-'])
      expect(layout()['-']!.sort()).toEqual(['A', 'B', 'D'])
    })

    it('moveAccount() places an account in a group at the given index', async () => {
      const { store, home, d } = await setUp()
      await store.moveAccount(d.id, home.id, 0)
      expect(layout()).toEqual({ Trip: ['A', 'B'], Home: ['D', 'C'], '-': [] })
      await store.moveAccount(d.id, home.id, 99) // clamped
      expect(layout()).toEqual({ Trip: ['A', 'B'], Home: ['C', 'D'], '-': [] })
      await store.load()
      expect(layout()).toEqual({ Trip: ['A', 'B'], Home: ['C', 'D'], '-': [] })
    })

    it('ACCT-05.3 moveAccountBy() steps within a group and across group boundaries', async () => {
      const { store, a, b, c } = await setUp()
      await store.moveAccountBy(a.id, 1)
      expect(layout()).toEqual({ Trip: ['B', 'A'], Home: ['C'], '-': ['D'] })
      await store.moveAccountBy(a.id, 1) // last of Trip → first of Home
      expect(layout()).toEqual({ Trip: ['B'], Home: ['A', 'C'], '-': ['D'] })
      await store.moveAccountBy(c.id, 1) // last of Home → first of the ungrouped
      expect(layout()).toEqual({ Trip: ['B'], Home: ['A'], '-': ['C', 'D'] })
      await store.moveAccountBy(c.id, -1) // first of the ungrouped → last of Home
      expect(layout()).toEqual({ Trip: ['B'], Home: ['A', 'C'], '-': ['D'] })
      await store.moveAccountBy(b.id, -1) // first of all: stays
      expect(layout()).toEqual({ Trip: ['B'], Home: ['A', 'C'], '-': ['D'] })
    })

    it('moveAccountBy() passes into an empty group', async () => {
      const store = useAccountsStore()
      await store.createGrouping({ name: 'Empty', colour: '#000000', icon: primeIcon('car') })
      const a = await store.create(input('A'))
      await store.moveAccountBy(a.id, -1)
      expect(layout()).toEqual({ Empty: ['A'], '-': [] })
    })

    it('canMoveAccountBy() is false only at the very start and end', async () => {
      const { store, a, b, d } = await setUp()
      expect(store.canMoveAccountBy(a.id, -1)).toBe(false)
      expect(store.canMoveAccountBy(a.id, 1)).toBe(true)
      expect(store.canMoveAccountBy(b.id, 1)).toBe(true)
      expect(store.canMoveAccountBy(d.id, 1)).toBe(false)
      expect(store.canMoveAccountBy(d.id, -1)).toBe(true)
    })

    it('moveGrouping() reorders the groups', async () => {
      const { store, home } = await setUp()
      await store.moveGrouping(home.id, 0)
      expect(store.sections.map((s) => s.grouping?.name ?? null)).toEqual(['Home', 'Trip', null])
    })

    it('ACCT-05.5 updateGrouping() persists the patch', async () => {
      const { store, trip } = await setUp()
      await store.updateGrouping(trip.id, { name: 'Holiday' })
      expect(store.groupings.map((g) => g.name)).toEqual(['Holiday', 'Home'])
    })

    it('removeGrouping() deletes the group and keeps its accounts below the groups', async () => {
      const { store, trip } = await setUp()
      await store.removeGrouping(trip.id)
      expect(layout()).toEqual({ Home: ['C'], '-': ['D', 'A', 'B'] })
    })

    describe('archived accounts', () => {
      const archivedNames = () => useAccountsStore().archived.map((a) => a.name)

      it('leave their section for `archived`, by name, and come back where they were', async () => {
        const { store, a, d } = await setUp()
        await store.archive(d.id)
        await store.archive(a.id)
        expect(layout()).toEqual({ Trip: ['B'], Home: ['C'], '-': [] })
        expect(archivedNames()).toEqual(['A', 'D'])
        expect(store.active.map((x) => x.name).sort()).toEqual(['B', 'C'])
        expect(store.accounts).toHaveLength(4)
        expect((await accountsRepo.findById(a.id))!.archived_at_utc).not.toBeNull()

        await store.unarchive(a.id)
        expect(layout()).toEqual({ Trip: ['A', 'B'], Home: ['C'], '-': [] })
        expect(archivedNames()).toEqual(['D'])
      })

      it('are ignored by the arrows and moves', async () => {
        const { store, b, c } = await setUp()
        await store.archive(c.id)
        // Home is empty now: B, last in Trip, steps down into it.
        expect(store.canMoveAccountBy(c.id, 1)).toBe(false)
        await store.moveAccountBy(b.id, 1)
        expect(layout()).toEqual({ Trip: ['A'], Home: ['B'], '-': ['D'] })
        expect(archivedNames()).toEqual(['C'])
      })

      it('a failed archive rethrows and leaves the state as it was', async () => {
        const { store, d } = await setUp()
        await accountsRepo.softDelete(d.id) // behind the store's back
        await expect(store.archive(d.id)).rejects.toThrow(/deleted/)
        expect(archivedNames()).toEqual([])
        expect(layout()['-']).toEqual(['D'])
      })
    })
  })

  it('ACCT-11.1 remove() soft-deletes the account', async () => {
    const store = useAccountsStore()
    const cash = await store.create(input('Cash'))
    await store.create(input('Bank'))
    await store.remove(cash.id)
    expect(names()).toEqual(['Bank'])
    expect(await accountsRepo.findById(cash.id)).toBeNull()
  })

  it('ACCT-11.2 remove() refuses an account that live transactions still use', async () => {
    const store = useAccountsStore()
    const cash = await store.create(input('Cash'))
    await transactionsRepo.create({
      account_id__from: cash.id,
      account_id__to: null,
      amount__from: moneyAmount(500, 2, 'EUR'),
      amount__to: moneyAmount(500, 2, 'EUR'),
      transaction_at: localMoment('2026-10-01T12:00:00.000+02:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [
        {
          category_id: categoryId,
          amount__from: moneyAmount(500, 2, 'EUR'),
          amount__to: moneyAmount(500, 2, 'EUR'),
        },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    await expect(store.remove(cash.id)).rejects.toThrow(/1 transaction/)
    expect(names()).toEqual(['Cash'])
    expect(await accountsRepo.findById(cash.id)).not.toBeNull()
  })

  it('ACCT-11.3 remove() refuses an account that a live balance correction still uses', async () => {
    const store = useAccountsStore()
    const cash = await store.create(input('Cash'))
    const c = await correctionsRepo.create({
      account_id: cash.id,
      balance: moneyAmount(12379, 2, 'EUR'),
      corrected_at: localMoment('2026-11-29T11:00:00.000+01:00', 'Europe/Berlin'),
    })
    expect(await store.correctionCount(cash.id)).toBe(1)
    await expect(store.remove(cash.id)).rejects.toThrow('It is still used by 1 balance correction.')
    expect(await accountsRepo.findById(cash.id)).not.toBeNull()
    await correctionsRepo.softDelete(c.id)
    await store.remove(cash.id)
    expect(await accountsRepo.findById(cash.id)).toBeNull()
  })

  describe('balances', () => {
    const income = (to: ShortId, cents: number, day = '2026-10-01') =>
      transactionsRepo.create({
        account_id__from: null,
        account_id__to: to,
        amount__from: moneyAmount(cents, 2, 'EUR'),
        amount__to: moneyAmount(cents, 2, 'EUR'),
        transaction_at: localMoment(`${day}T12:00:00.000+02:00`, 'Europe/Berlin'),
        date_override: null,
        tags: [],
        categories: [
          {
            category_id: categoryId,
            amount__from: moneyAmount(cents, 2, 'EUR'),
            amount__to: moneyAmount(cents, 2, 'EUR'),
          },
        ],
        location_lat: null,
        location_lon: null,
        location_id: null,
      })

    it('ACCT-13.8 shows the cached balance kept by transaction writes', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      await income(cash.id, 1250)
      await store.load()
      expect(store.accounts[0]!.balance).toEqual(moneyAmount(1250, 2, 'EUR'))
    })

    describe('shownBalance', () => {
      const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

      afterEach(() => {
        vi.useRealTimers()
      })

      it('leaves out the rows after today, or counts them too, by the device setting', async () => {
        const store = useAccountsStore()
        const cash = await store.create(input('Cash'))
        const bank = await store.create(input('Bank'))
        const today = todayLocal()
        await income(cash.id, 10000, today)
        await income(cash.id, 2500, addDays(today, 1)) // planned for tomorrow
        await income(bank.id, 700)
        await store.load()
        const [shownCash, shownBank] = store.accounts
        expect(shownCash!.balance).toEqual(eur(12500)) // the cache: every live row
        expect(store.shownBalance(shownCash!)).toEqual(eur(10000))
        expect(store.shownBalance(shownBank!)).toEqual(eur(700))

        useLayoutStore().balanceRows = 'including-later'
        expect(store.shownBalance(shownCash!)).toEqual(eur(12500))
        expect(store.shownBalance(shownBank!)).toEqual(eur(700))
      })

      it("ACCT-02.4 TZ-04.6 counts tomorrow's row once the date moves on with the app open", async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(new Date(2026, 9, 30, 23, 59, 30))
        const store = useAccountsStore()
        try {
          const cash = await store.create(input('Cash'))
          await income(cash.id, 2500, '2026-10-31')
          await store.load()
          expect(store.shownBalance(store.accounts[0]!)).toEqual(eur(0))

          // Past midnight; the page shown again (useToday also re-reads at midnight itself).
          vi.setSystemTime(new Date(2026, 9, 31, 0, 0, 30))
          document.dispatchEvent(new Event('visibilitychange'))
          await vi.waitFor(() => expect(store.shownBalance(store.accounts[0]!)).toEqual(eur(2500)))
        } finally {
          // Its midnight timer runs on real time: stop it with the store.
          store.$dispose()
        }
      })

      it('ACCT-02.5 says when the re-read at a new date failed, and tries again when shown again', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(new Date(2026, 9, 30, 23, 59, 30))
        const store = useAccountsStore()
        try {
          const cash = await store.create(input('Cash'))
          await income(cash.id, 2500, '2026-10-31')
          await store.load()
          expect(store.laterSumsError).toBeNull()

          const failing = vi
            .spyOn(accountsRepo, 'sumsAfter')
            .mockRejectedValue(new Error('disk busy'))
          vi.setSystemTime(new Date(2026, 9, 31, 0, 0, 30))
          document.dispatchEvent(new Event('visibilitychange'))
          await vi.waitFor(() => expect(store.laterSumsError).toContain('disk busy'))
          // Still yesterday's sums: today's row is left out, and the error says so.
          expect(store.shownBalance(store.accounts[0]!)).toEqual(eur(0))

          failing.mockRestore()
          vi.setSystemTime(new Date(2026, 9, 31, 8, 0, 0)) // the same date, shown again
          document.dispatchEvent(new Event('visibilitychange'))
          await vi.waitFor(() => expect(store.shownBalance(store.accounts[0]!)).toEqual(eur(2500)))
          expect(store.laterSumsError).toBeNull()
        } finally {
          store.$dispose()
        }
      })
    })

    it('applies only the newest of overlapping loads', async () => {
      const store = useAccountsStore()
      await store.create(input('Cash'))
      const stale = await accountsRepo.list()
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      vi.spyOn(accountsRepo, 'list').mockImplementationOnce(async () => {
        await gate
        return stale
      })
      const first = store.load()
      await accountsRepo.create(input('Bank'))
      await store.load()
      expect(names()).toEqual(['Cash', 'Bank'])

      release()
      await first
      expect(names()).toEqual(['Cash', 'Bank'])
    })

    it('recalculateBalances() repairs a stale cache and reports it', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      await income(cash.id, 1250)
      await db.run('UPDATE accounts SET balance_value = 1 WHERE id = ?', [cash.id])
      expect(await store.recalculateBalances()).toBe(1)
      expect(store.accounts[0]!.balance.value).toBe(1250)
      expect(await store.recalculateBalance(cash.id)).toBe(false) // already right
    })

    it('refuses a currency change while transactions use the account', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      await income(cash.id, 1250)
      await expect(store.update(cash.id, { balance: moneyAmount(1250, 2, 'USD') })).rejects.toThrow(
        /currency cannot change: 1 transaction uses it in EUR/,
      )
      expect((await accountsRepo.findById(cash.id))!.balance.currency).toBe('EUR')
    })

    it('ACCT-04.2 refuses a currency change while only corrections use the account', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      await correctionsRepo.create({
        account_id: cash.id,
        balance: moneyAmount(12379, 2, 'EUR'),
        corrected_at: localMoment('2026-11-29T11:00:00.000+01:00', 'Europe/Berlin'),
      })
      await expect(store.update(cash.id, { balance: moneyAmount(0, 2, 'USD') })).rejects.toThrow(
        'Its currency cannot change: 1 balance correction uses it in EUR.',
      )
      expect((await accountsRepo.findById(cash.id))!.balance.currency).toBe('EUR')
    })

    it('ACCT-04.2 words a refusal by transactions and corrections together like the delete guard', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      await income(cash.id, 1250)
      await correctionsRepo.create({
        account_id: cash.id,
        balance: moneyAmount(12379, 2, 'EUR'),
        corrected_at: localMoment('2026-11-29T11:00:00.000+01:00', 'Europe/Berlin'),
      })
      await expect(store.update(cash.id, { balance: moneyAmount(0, 2, 'USD') })).rejects.toThrow(
        'Its currency cannot change: 1 transaction and 1 balance correction use it in EUR.',
      )
    })

    it('ACCT-04.2 an account with neither may still change its currency', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      const c = await correctionsRepo.create({
        account_id: cash.id,
        balance: moneyAmount(100, 2, 'EUR'),
        corrected_at: localMoment('2026-11-29T11:00:00.000+01:00', 'Europe/Berlin'),
      })
      await correctionsRepo.softDelete(c.id) // a deleted correction does not count
      await store.update(cash.id, { balance: moneyAmount(0, 2, 'USD') })
      expect(store.accounts[0]!.balance.currency).toBe('USD')
    })

    it('ACCT-04.2 words several corrections and transactions in the plural', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      await income(cash.id, 1250)
      await income(cash.id, 300, '2026-10-02')
      for (const at of ['2026-11-29T11:00:00.000+01:00', '2026-11-30T11:00:00.000+01:00']) {
        await correctionsRepo.create({
          account_id: cash.id,
          balance: moneyAmount(12379, 2, 'EUR'),
          corrected_at: localMoment(at, 'Europe/Berlin'),
        })
      }
      await expect(store.update(cash.id, { balance: moneyAmount(0, 2, 'USD') })).rejects.toThrow(
        'Its currency cannot change: 2 transactions and 2 balance corrections use it in EUR.',
      )
    })

    it('ACCT-04.2 two corrections alone are refused in the plural', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      for (const at of ['2026-11-29T11:00:00.000+01:00', '2026-11-30T11:00:00.000+01:00']) {
        await correctionsRepo.create({
          account_id: cash.id,
          balance: moneyAmount(100, 2, 'EUR'),
          corrected_at: localMoment(at, 'Europe/Berlin'),
        })
      }
      await expect(store.update(cash.id, { balance: moneyAmount(0, 2, 'USD') })).rejects.toThrow(
        'Its currency cannot change: 2 balance corrections use it in EUR.',
      )
    })

    it('ACCT-04.2 an account with corrections still takes an edit that keeps its currency', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      await correctionsRepo.create({
        account_id: cash.id,
        balance: moneyAmount(100, 2, 'EUR'),
        corrected_at: localMoment('2026-11-29T11:00:00.000+01:00', 'Europe/Berlin'),
      })
      await store.update(cash.id, { name: 'Purse', balance: moneyAmount(0, 2, 'EUR') })
      expect(store.accounts[0]!.name).toBe('Purse')
      expect(store.accounts[0]!.balance.currency).toBe('EUR')
    })

    it('allows a currency change on an account without transactions', async () => {
      const store = useAccountsStore()
      const cash = await store.create(input('Cash'))
      await store.update(cash.id, { balance: moneyAmount(0, 2, 'USD') })
      expect(store.accounts[0]!.balance.currency).toBe('USD')
    })
  })

  it('a failed write leaves the state as it was and rethrows', async () => {
    const store = useAccountsStore()
    const cash = await store.create(input('Cash'))
    vi.spyOn(accountsRepo, 'update').mockRejectedValueOnce(new Error('disk full'))
    await expect(store.update(cash.id, { name: 'Pocket' })).rejects.toThrow('disk full')
    expect(names()).toEqual(['Cash'])
  })
})
