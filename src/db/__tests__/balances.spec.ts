import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { Database } from '../Database'
import { ALL_MIGRATIONS, runMigrations } from '../migrations'
import { AccountsRepository } from '../repositories/AccountsRepository'
import { moneyAmount, zeroMoney, type MoneyAmount } from '../MoneyAmount'
import { newId } from '../uuid'
import type { ShortId } from '../shortId'
import { balanceAndRowsBefore, balanceBefore, recalculateBalances, sumsAfter } from '../balances'

describe('recalculateBalances', () => {
  let db: Database
  let accounts: AccountsRepository

  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    accounts = new AccountsRepository(db)
  })

  afterEach(async () => {
    await db.close()
  })

  function account(name: string, currency = 'EUR') {
    return accounts.create({
      name,
      balance: zeroMoney(currency),
      tags: [],
      grouping_id: null,
      colour: '#000000',
      icon: primeIcon('wallet'),
    })
  }

  // Raw inserts keep these tests independent of TransactionsRepository, which
  // itself refreshes balances.
  async function tx(
    from: ShortId | null,
    to: ShortId | null,
    out: MoneyAmount,
    in_: MoneyAmount,
    deleted = false,
    at = '2026-10-25T12:00:00.000+02:00',
  ) {
    const now = '2026-10-25T10:00:00.000Z'
    await db.run(
      `INSERT INTO transactions (id, account_id__from, account_id__to,
         amount_value__from, amount_scale__from, amount_currency__from,
         amount_value__to, amount_scale__to, amount_currency__to,
         transaction_at_local, transaction_at_zone, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Europe/Berlin', ?, ?, ?)`,
      [
        newId(),
        from,
        to,
        out.value,
        out.scale,
        out.currency,
        in_.value,
        in_.scale,
        in_.currency,
        at,
        now,
        now,
        deleted ? now : null,
      ],
    )
  }

  /** A raw balance correction: at `at`, the account holds exactly `balance`. */
  async function correction(accountId: ShortId, balance: MoneyAmount, at: string, deleted = false) {
    const now = '2026-10-25T10:00:00.000Z'
    await db.run(
      `INSERT INTO balance_corrections (id, account_id, balance_value, balance_scale,
         balance_currency, corrected_at_local, corrected_at_zone, created_at_utc, updated_at_utc,
         deleted_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, 'Europe/Berlin', ?, ?, ?)`,
      [
        newId(),
        accountId,
        balance.value,
        balance.scale,
        balance.currency,
        at,
        now,
        now,
        deleted ? now : null,
      ],
    )
  }

  const balanceOf = async (id: ShortId) => (await accounts.findById(id))!.balance

  it('sums income, spending and transfers in the account currency', async () => {
    const cash = await account('Cash')
    const bank = await account('Bank')
    await tx(null, cash.id, moneyAmount(10000, 2, 'EUR'), moneyAmount(10000, 2, 'EUR')) // income 100
    await tx(cash.id, null, moneyAmount(2550, 2, 'EUR'), moneyAmount(9000, 2, 'AMD')) // spent 25.50
    await tx(cash.id, bank.id, moneyAmount(1000, 2, 'EUR'), moneyAmount(1000, 2, 'EUR')) // transfer 10
    await recalculateBalances(db)
    expect(await balanceOf(cash.id)).toEqual(moneyAmount(6450, 2, 'EUR'))
    expect(await balanceOf(bank.id)).toEqual(moneyAmount(1000, 2, 'EUR'))
  })

  it('adds amounts of different scales exactly', async () => {
    const btc = await account('Cold wallet', 'BTC')
    await tx(null, btc.id, moneyAmount(1, 8, 'BTC'), moneyAmount(1, 8, 'BTC')) // 0.00000001
    await tx(null, btc.id, moneyAmount(15, 1, 'BTC'), moneyAmount(15, 1, 'BTC')) // 1.5
    await recalculateBalances(db)
    expect(await balanceOf(btc.id)).toEqual(moneyAmount(150000001, 8, 'BTC'))
  })

  it('ACCT-10.7 leaves out deleted transactions and legs in another currency', async () => {
    const cash = await account('Cash')
    await tx(null, cash.id, moneyAmount(500, 2, 'EUR'), moneyAmount(500, 2, 'EUR'))
    await tx(null, cash.id, moneyAmount(700, 2, 'EUR'), moneyAmount(700, 2, 'EUR'), true)
    await tx(null, cash.id, moneyAmount(900, 2, 'USD'), moneyAmount(900, 2, 'USD'))
    await recalculateBalances(db)
    expect(await balanceOf(cash.id)).toEqual(moneyAmount(500, 2, 'EUR'))
  })

  it('puts an account without transactions at zero', async () => {
    const cash = await account('Cash')
    await db.run('UPDATE accounts SET balance_value = 777 WHERE id = ?', [cash.id])
    await recalculateBalances(db)
    expect(await balanceOf(cash.id)).toEqual(moneyAmount(0, 2, 'EUR'))
  })

  it('refreshes only the given accounts, and reports how many changed', async () => {
    const cash = await account('Cash')
    const bank = await account('Bank')
    await tx(null, cash.id, moneyAmount(100, 2, 'EUR'), moneyAmount(100, 2, 'EUR'))
    await tx(null, bank.id, moneyAmount(200, 2, 'EUR'), moneyAmount(200, 2, 'EUR'))
    expect(await recalculateBalances(db, [cash.id])).toBe(1)
    expect((await balanceOf(cash.id)).value).toBe(100)
    expect((await balanceOf(bank.id)).value).toBe(0)
    expect(await recalculateBalances(db)).toBe(1) // only Bank was stale
    expect(await recalculateBalances(db)).toBe(0)
  })

  it('does not touch updated_at_utc: the cache is not an edit', async () => {
    const cash = await account('Cash')
    await tx(null, cash.id, moneyAmount(100, 2, 'EUR'), moneyAmount(100, 2, 'EUR'))
    await recalculateBalances(db)
    expect((await accounts.findById(cash.id))!.updated_at_utc).toEqual(cash.updated_at_utc)
  })

  // What a balance shown "up to today" leaves out of the cached one.
  describe('sumsAfter', () => {
    const today = '2026-10-30'
    const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
    const on = (day: string) => `${day}T12:00:00.000+01:00`

    it("TZ-04.5 sums each account's legs dated after the day, in its own currency", async () => {
      const cash = await account('Cash')
      const bank = await account('Bank')
      await tx(cash.id, null, eur(2550), eur(2550), false, on('2026-10-31')) // rent tomorrow
      await tx(cash.id, bank.id, eur(1000), eur(1000), false, on('2026-11-02')) // a transfer out…
      await tx(bank.id, cash.id, eur(300), eur(300), false, on('2026-11-03')) // …and one back in
      await tx(null, cash.id, eur(9900), eur(9900), false, on(today)) // today counts already
      await tx(null, cash.id, eur(5000), eur(5000), false, on('2026-10-29'))
      expect(await sumsAfter(db, today)).toEqual(
        new Map([
          [cash.id, eur(-2550 - 1000 + 300)],
          [bank.id, eur(1000 - 300)],
        ]),
      )
    })

    it('leaves out deleted rows, legs in another currency and accounts with nothing later', async () => {
      const cash = await account('Cash')
      const card = await account('Card')
      await tx(cash.id, null, eur(100), eur(100), true, on('2026-10-31'))
      await tx(
        null,
        cash.id,
        moneyAmount(700, 2, 'USD'),
        moneyAmount(700, 2, 'USD'),
        false,
        on('2026-10-31'),
      )
      await tx(null, card.id, eur(400), eur(400), false, on('2026-10-30'))
      expect(await sumsAfter(db, today)).toEqual(new Map())
    })

    it('adds legs of different scales exactly', async () => {
      const btc = await account('Cold wallet', 'BTC')
      const sat = moneyAmount(1, 8, 'BTC')
      const oneAndAHalf = moneyAmount(15, 1, 'BTC')
      await tx(null, btc.id, sat, sat, false, on('2026-11-01'))
      await tx(null, btc.id, oneAndAHalf, oneAndAHalf, false, on('2026-11-05'))
      expect((await sumsAfter(db, today)).get(btc.id)).toEqual(moneyAmount(150000001, 8, 'BTC'))
    })

    it("TZ-04.5 TZ-04.6 takes each row's day where it happened, not in UTC", async () => {
      const cash = await account('Cash')
      // 20:00 UTC on the 30th, but already the 31st in Almaty: after today.
      await tx(cash.id, null, eur(100), eur(100), false, '2026-10-31T01:00:00.000+05:00')
      // 04:00 UTC on the 31st, but still the 30th in New York: today.
      await tx(cash.id, null, eur(200), eur(200), false, '2026-10-30T23:00:00.000-05:00')
      expect(await sumsAfter(db, today)).toEqual(new Map([[cash.id, eur(-100)]]))
    })

    it('ACCT-02.3 counts a correction dated after the day: what the later rows change from the balance up to it', async () => {
      const cash = await account('Cash')
      await tx(null, cash.id, eur(15000), eur(15000), false, on('2026-10-01')) // 150 by today
      await tx(cash.id, null, eur(1000), eur(1000), false, on('2026-10-31')) // −10 tomorrow
      await correction(cash.id, eur(12379), on('2026-11-02')) // set to 123.79
      await tx(cash.id, null, eur(500), eur(500), false, on('2026-11-03')) // −5 after it
      await recalculateBalances(db)
      expect(await balanceOf(cash.id)).toEqual(eur(11879))
      // Up to today it held 150: the later rows take it to 118.79.
      expect(await sumsAfter(db, today)).toEqual(new Map([[cash.id, eur(11879 - 15000)]]))
    })

    it('keeps to the later legs when the corrections lie on or before the day', async () => {
      const cash = await account('Cash')
      await tx(null, cash.id, eur(15000), eur(15000), false, on('2026-10-01'))
      await correction(cash.id, eur(12379), on(today))
      await tx(cash.id, null, eur(1000), eur(1000), false, on('2026-10-31'))
      expect(await sumsAfter(db, today)).toEqual(new Map([[cash.id, eur(-1000)]]))
    })

    it('lists an account whose only later row is a correction', async () => {
      const cash = await account('Cash')
      await tx(null, cash.id, eur(15000), eur(15000), false, on('2026-10-01'))
      await correction(cash.id, eur(15000), on('2026-11-02')) // the same amount: changes nothing
      expect(await sumsAfter(db, today)).toEqual(new Map([[cash.id, eur(0)]]))
    })
  })

  // A correction sets the balance at its moment (docs/plans/2026-11-29-balance-corrections-design.md §3).
  describe('with corrections', () => {
    const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

    it("ACCT-10.1 sets the balance to the last correction's amount plus the legs after it", async () => {
      const cash = await account('Cash')
      await tx(null, cash.id, eur(15000), eur(15000), false, '2026-11-01T09:00:00.000+01:00')
      await correction(cash.id, eur(12379), '2026-11-10T20:00:00.000+01:00')
      await tx(cash.id, null, eur(379), eur(379), false, '2026-11-11T09:00:00.000+01:00')
      await recalculateBalances(db)
      expect(await balanceOf(cash.id)).toEqual(eur(12000))
    })

    it('ACCT-07.1 ACCT-09.1 ACCT-09.2 leaves out history inserted before the correction', async () => {
      const cash = await account('Cash')
      await correction(cash.id, eur(10000), '2026-11-10T20:00:00.000+01:00')
      await recalculateBalances(db)
      expect(await balanceOf(cash.id)).toEqual(eur(10000))
      await tx(null, cash.id, eur(99900), eur(99900), false, '2025-01-01T09:00:00.000+01:00')
      await tx(cash.id, null, eur(500), eur(500), false, '2026-11-10T19:59:00.000+01:00')
      await recalculateBalances(db)
      expect(await balanceOf(cash.id)).toEqual(eur(10000))
    })

    it('ACCT-10.5 goes by the later of two corrections', async () => {
      const cash = await account('Cash')
      await correction(cash.id, eur(5000), '2026-11-12T08:00:00.000+01:00')
      await correction(cash.id, eur(7000), '2026-11-10T08:00:00.000+01:00')
      await tx(null, cash.id, eur(100), eur(100), false, '2026-11-11T08:00:00.000+01:00')
      await recalculateBalances(db)
      expect(await balanceOf(cash.id)).toEqual(eur(5000))
    })

    it('ACCT-10.3 counts a leg at the same moment before the correction', async () => {
      const cash = await account('Cash')
      const at = '2026-11-10T20:00:00.000+01:00'
      await correction(cash.id, eur(5000), at)
      await tx(cash.id, null, eur(100), eur(100), false, at)
      // The same instant written at another offset is the same moment.
      await tx(cash.id, null, eur(200), eur(200), false, '2026-11-10T23:00:00.000+04:00')
      await recalculateBalances(db)
      expect(await balanceOf(cash.id)).toEqual(eur(5000))
    })

    it('ACCT-10.2 TZ-10.2 goes by the day at the place first, as the statement does', async () => {
      const cash = await account('Cash')
      // 01:00 on the 27th in Tbilisi is 22:00 on the 26th in Berlin: an earlier
      // instant, but a later day, so it comes after a correction on the 26th.
      await correction(cash.id, eur(5000), '2026-11-26T23:00:00.000+01:00')
      await tx(cash.id, null, eur(100), eur(100), false, '2026-11-27T01:00:00.000+04:00')
      await recalculateBalances(db)
      expect(await balanceOf(cash.id)).toEqual(eur(4900))
    })

    it('ACCT-10.7 ignores a deleted correction and one in another currency', async () => {
      const cash = await account('Cash')
      await tx(null, cash.id, eur(15000), eur(15000), false, '2026-11-01T09:00:00.000+01:00')
      await correction(cash.id, eur(100), '2026-11-02T09:00:00.000+01:00', true)
      await correction(cash.id, moneyAmount(100, 2, 'USD'), '2026-11-03T09:00:00.000+01:00')
      await recalculateBalances(db)
      expect(await balanceOf(cash.id)).toEqual(eur(15000))
    })

    it('adds the legs after it at the largest scale among them and the correction', async () => {
      const btc = await account('Cold wallet', 'BTC')
      await tx(
        null,
        btc.id,
        moneyAmount(1, 8, 'BTC'),
        moneyAmount(1, 8, 'BTC'),
        false,
        '2026-11-01T09:00:00.000+01:00',
      )
      await correction(btc.id, moneyAmount(15, 1, 'BTC'), '2026-11-02T09:00:00.000+01:00')
      await recalculateBalances(db)
      expect(await balanceOf(btc.id)).toEqual(moneyAmount(15, 1, 'BTC'))
      await tx(
        null,
        btc.id,
        moneyAmount(1, 3, 'BTC'),
        moneyAmount(1, 3, 'BTC'),
        false,
        '2026-11-03T09:00:00.000+01:00',
      )
      await recalculateBalances(db)
      expect(await balanceOf(btc.id)).toEqual(moneyAmount(1501, 3, 'BTC'))
    })

    it('refreshes only the given accounts', async () => {
      const cash = await account('Cash')
      const bank = await account('Bank')
      await correction(cash.id, eur(100), '2026-11-02T09:00:00.000+01:00')
      await correction(bank.id, eur(200), '2026-11-02T09:00:00.000+01:00')
      expect(await recalculateBalances(db, [cash.id])).toBe(1)
      expect(await balanceOf(cash.id)).toEqual(eur(100))
      expect((await balanceOf(bank.id)).value).toBe(0)
    })
  })
})

describe('balanceBefore', () => {
  let db: Database
  let accounts: AccountsRepository
  const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    accounts = new AccountsRepository(db)
  })

  afterEach(async () => {
    await db.close()
  })

  async function cash() {
    return (
      await accounts.create({
        name: 'Cash',
        balance: zeroMoney('EUR'),
        tags: [],
        grouping_id: null,
        colour: '#000000',
        icon: primeIcon('wallet'),
      })
    ).id
  }

  async function leg(id: ShortId, signedCents: number, at: string) {
    const now = '2026-10-25T10:00:00.000Z'
    const income = signedCents > 0
    const amount = Math.abs(signedCents)
    await db.run(
      `INSERT INTO transactions (id, account_id__from, account_id__to,
         amount_value__from, amount_scale__from, amount_currency__from,
         amount_value__to, amount_scale__to, amount_currency__to,
         transaction_at_local, transaction_at_zone, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, ?, 2, 'EUR', ?, 2, 'EUR', ?, 'Europe/Berlin', ?, ?)`,
      [newId(), income ? null : id, income ? id : null, amount, amount, at, now, now],
    )
  }

  async function correction(id: ShortId, cents: number, at: string) {
    const now = '2026-10-25T10:00:00.000Z'
    await db.run(
      `INSERT INTO balance_corrections (id, account_id, balance_value, balance_scale,
         balance_currency, corrected_at_local, corrected_at_zone, created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, 2, 'EUR', ?, 'Europe/Berlin', ?, ?)`,
      [newId(), id, cents, at, now, now],
    )
  }

  it('gives the balance before an instant', async () => {
    const id = await cash()
    await leg(id, 10000, '2026-11-01T09:00:00.000+01:00')
    await leg(id, -2500, '2026-11-02T09:00:00.000+01:00')
    await leg(id, 999, '2026-11-03T09:00:00.000+01:00')
    expect(await balanceBefore(db, id, new Date('2026-11-02T12:00:00.000Z'))).toEqual(eur(7500))
    expect(await balanceBefore(db, id, new Date('2026-10-01T00:00:00.000Z'))).toEqual(eur(0))
  })

  it('starts from the last correction before the instant', async () => {
    const id = await cash()
    await leg(id, 99900, '2026-10-01T09:00:00.000+02:00')
    await correction(id, 5000, '2026-11-01T09:00:00.000+01:00')
    await leg(id, -1000, '2026-11-02T09:00:00.000+01:00')
    await correction(id, 100, '2026-11-05T09:00:00.000+01:00')
    expect(await balanceBefore(db, id, new Date('2026-11-03T00:00:00.000Z'))).toEqual(eur(4000))
    expect(await balanceBefore(db, id, new Date('2026-11-06T00:00:00.000Z'))).toEqual(eur(100))
  })

  it('far in the future equals the rebuilt cache: ties, another currency, a deleted correction', async () => {
    const id = await cash()
    const at = '2026-11-10T20:00:00.000+01:00'
    await leg(id, 20000, '2026-11-01T09:00:00.000+01:00')
    await correction(id, 5000, at)
    await leg(id, -100, at) // the same moment: counted before the correction
    await leg(id, -300, '2026-11-11T09:00:00.000+01:00')
    // A correction in another currency and a deleted one are left out.
    const now = '2026-10-25T10:00:00.000Z'
    await db.run(
      `INSERT INTO balance_corrections (id, account_id, balance_value, balance_scale,
         balance_currency, corrected_at_local, corrected_at_zone, created_at_utc, updated_at_utc,
         deleted_at_utc)
       VALUES (?, ?, 1, 2, 'USD', '2026-11-12T09:00:00.000+01:00', 'Europe/Berlin', ?, ?, NULL),
              (?, ?, 2, 2, 'EUR', '2026-11-13T09:00:00.000+01:00', 'Europe/Berlin', ?, ?, ?)`,
      [newId(), id, now, now, newId(), id, now, now, now],
    )
    await recalculateBalances(db)
    const cached = (await accounts.findById(id))!.balance
    expect(cached).toEqual(eur(4700))
    expect(await balanceBefore(db, id, new Date('2100-01-01T00:00:00.000Z'))).toEqual(cached)
  })

  it('STMT-03.22 tells an account with no row before the instant from one whose rows come to 0.00', async () => {
    const id = await cash()
    const before = (iso: string) => balanceAndRowsBefore(db, id, new Date(iso))
    expect(await before('2026-11-01T00:00:00.000Z')).toEqual({ balance: eur(0), rows: false })
    await leg(id, 2500, '2026-11-01T09:00:00.000+01:00')
    await leg(id, -2500, '2026-11-02T09:00:00.000+01:00')
    expect(await before('2026-11-01T00:00:00.000Z')).toEqual({ balance: eur(0), rows: false })
    expect(await before('2026-11-03T00:00:00.000Z')).toEqual({ balance: eur(0), rows: true })
    // A correction alone is a row too.
    const other = await cash()
    await correction(other, 0, '2026-11-01T09:00:00.000+01:00')
    expect(await balanceAndRowsBefore(db, other, new Date('2026-11-03T00:00:00.000Z'))).toEqual({
      balance: eur(0),
      rows: true,
    })
  })
})
