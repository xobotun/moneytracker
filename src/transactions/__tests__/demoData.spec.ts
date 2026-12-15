import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { addDemoTransactions, placeRunStart, RUN_PLACEMENT_ATTEMPTS } from '../demoData'

const NOW = new Date('2026-10-28T12:00:00.000Z')

type Row = {
  account_id__from: string | null
  account_id__to: string | null
  amount_currency__from: string
  amount_currency__to: string
  transaction_at_local: string
  transaction_at_zone: string
  date_override_local: string | null
  categories: string
  description__user: string | null
  description__auto: string | null
}

describe('addDemoTransactions', () => {
  let db: Database
  beforeEach(async () => {
    db = await newMigratedDb()
  })
  afterEach(async () => {
    await db.close()
  })

  const rows = () => db.exec<Row>('SELECT * FROM transactions WHERE deleted_at_utc IS NULL')

  it('creates the demo accounts and tags once', async () => {
    await addDemoTransactions(db, { count: 15, seed: 1, now: NOW })
    const names = async (sql: string) => (await db.exec<{ n: number }>(sql)).map((r) => r.n)
    const accounts = await db.exec<{ c: number }>('SELECT COUNT(*) AS c FROM accounts')
    const tags = await db.exec<{ c: number }>('SELECT COUNT(*) AS c FROM tags')
    expect(accounts[0]!.c).toBe(4)
    expect(tags[0]!.c).toBeGreaterThan(10)
    expect(await names("SELECT COUNT(*) AS n FROM accounts WHERE name NOT LIKE 'Demo %'")).toEqual([
      0,
    ])

    await addDemoTransactions(db, { count: 15, seed: 2, now: NOW })
    expect((await db.exec<{ c: number }>('SELECT COUNT(*) AS c FROM accounts'))[0]!.c).toBe(4)
    expect((await db.exec<{ c: number }>('SELECT COUNT(*) AS c FROM tags'))[0]!.c).toBe(tags[0]!.c)
    expect(await rows()).toHaveLength(30)
  })

  it('creates the requested count, all passing the rules', async () => {
    expect(await addDemoTransactions(db, { count: 60, seed: 7, now: NOW })).toBe(60)
    expect(await rows()).toHaveLength(60)
  })

  it('covers the mix', async () => {
    await addDemoTransactions(db, { count: 120, seed: 42, now: NOW })
    const all = await rows()
    const accounts = new Map(
      (await db.exec<{ id: string; currency: string }>('SELECT id, balance_currency AS currency FROM accounts')).map(
        (a) => [a.id, a.currency],
      ),
    )
    expect(all.some((r) => r.account_id__from === null && r.account_id__to !== null)).toBe(true)
    const transfers = all.filter((r) => r.account_id__from && r.account_id__to)
    expect(transfers.length).toBeGreaterThan(0)
    expect(
      transfers.some((r) => accounts.get(r.account_id__from!) !== accounts.get(r.account_id__to!)),
    ).toBe(true)
    expect(transfers.some((r) => r.amount_currency__from === r.amount_currency__to)).toBe(true)
    expect(
      all.some(
        (r) =>
          r.amount_currency__from !== r.amount_currency__to &&
          r.amount_currency__from !== 'EUR' &&
          r.amount_currency__to !== 'EUR',
      ),
    ).toBe(true)
    expect(
      all.some(
        (r) =>
          r.account_id__from &&
          !r.account_id__to &&
          r.amount_currency__from !== r.amount_currency__to &&
          (r.amount_currency__from === 'EUR' || r.amount_currency__to === 'EUR'),
      ),
    ).toBe(true)
    expect(all.some((r) => (JSON.parse(r.categories) as unknown[]).length >= 2)).toBe(true)
    expect(all.some((r) => r.date_override_local?.startsWith('2026-11-01'))).toBe(true)
    expect(all.filter((r) => new Date(r.transaction_at_local) > NOW).length).toBeGreaterThanOrEqual(
      2,
    )
    for (const zone of ['Europe/Berlin', 'Asia/Tbilisi', 'Asia/Almaty']) {
      expect(all.some((r) => r.transaction_at_zone === zone)).toBe(true)
    }
    expect(all.some((r) => r.description__user === null)).toBe(true)
    expect(all.some((r) => r.description__user !== null)).toBe(true)
    // over the 90 days before now (plus the rows not yet happened)
    const oldest = Math.min(...all.map((r) => new Date(r.transaction_at_local).getTime()))
    expect(oldest).toBeGreaterThanOrEqual(NOW.getTime() - 91 * 86_400_000)
  })

  it('TXN-03.18 writes its transfers with no category, and makes no category for them', async () => {
    await addDemoTransactions(db, { count: 120, seed: 42, now: NOW })
    const transfers = (await rows()).filter((r) => r.account_id__from && r.account_id__to)
    expect(transfers.length).toBeGreaterThan(0)
    for (const r of transfers) {
      expect(
        (JSON.parse(r.categories) as { category_id: string | null }[]).map((c) => c.category_id),
      ).toEqual([null])
    }
    const names = await db.exec<{ name: string }>(
      "SELECT name FROM tags WHERE name IN ('Demo Money moves', 'Demo Transfers')",
    )
    expect(names).toEqual([])
  })

  it('has neighbouring rows that differ only by description (the neighbour rule)', async () => {
    for (const count of [60, 300]) {
      const fresh = await newMigratedDb()
      await addDemoTransactions(fresh, { count, seed: 42, now: NOW })
      type Grouped = Row & {
        tags: string
        merchant_id: string | null
        location_id: string | null
        journey_id: string | null
      }
      const all = await fresh.exec<Grouped>(
        'SELECT * FROM transactions WHERE deleted_at_utc IS NULL',
      )
      await fresh.close()
      const categoriesOf = (r: Row) =>
        (JSON.parse(r.categories) as { category_id: string }[]).map((c) => c.category_id).sort()
      // What groups neighbours: the categories, the plain tags, the merchant, the location, the journey.
      const key = (r: Grouped) =>
        JSON.stringify([
          categoriesOf(r),
          (JSON.parse(r.tags) as string[]).sort(),
          r.merchant_id,
          r.location_id,
          r.journey_id,
        ])
      const byDay = new Map<string, (typeof all)[number][]>()
      for (const r of all) {
        const day = (r.date_override_local ?? r.transaction_at_local).slice(0, 10)
        byDay.set(day, [...(byDay.get(day) ?? []), r])
      }
      let pairs = 0
      let contrasts = 0
      for (const ofDay of byDay.values()) {
        // list order: newest first
        const sorted = [...ofDay].sort(
          (a, b) => Date.parse(b.transaction_at_local) - Date.parse(a.transaction_at_local),
        )
        for (let i = 1; i < sorted.length; i++) {
          const above = sorted[i - 1]!
          const row = sorted[i]!
          if (above.date_override_local || row.date_override_local) continue
          const sameKey = key(above) === key(row)
          const described = !!above.description__user && !!row.description__user
          if (sameKey && described && above.description__user !== row.description__user) pairs++
          if (!sameKey && categoriesOf(above).join() === categoriesOf(row).join()) contrasts++
        }
      }
      expect(pairs, `count ${count}`).toBeGreaterThanOrEqual(4)
      expect(contrasts, `count ${count}`).toBeGreaterThanOrEqual(1)
    }
  })

  it('adds the rows the visual checks need', async () => {
    await addDemoTransactions(db, { count: 300, seed: 42, now: NOW })
    const all = await db.exec<Row & { amount_value__from: number; amount_scale__from: number }>(
      'SELECT * FROM transactions WHERE deleted_at_utc IS NULL',
    )
    const accounts = await db.exec<{
      id: string
      name: string
      currency: string
      balance_value: number
      balance_scale: number
    }>('SELECT id, name, balance_currency AS currency, balance_value, balance_scale FROM accounts')
    const named = (name: string) => accounts.find((a) => a.name === name)!
    const inCurrency = (code: string) => accounts.find((a) => a.currency === code)!
    const expenseOf = (id: string) => (r: Row) =>
      r.account_id__from === id && r.account_id__to === null

    // An eight-digit KZT balance, the card paying in GEL.
    const kzt = named('Demo KZT card')
    expect(Math.abs(kzt.balance_value)).toBeGreaterThanOrEqual(10 ** 7 * 10 ** kzt.balance_scale)
    expect(
      all.some(
        (r) =>
          expenseOf(kzt.id)(r) &&
          r.amount_currency__from === 'KZT' &&
          r.amount_currency__to === 'GEL',
      ),
    ).toBe(true)

    // The EUR card abroad, and paid three days ago (NOW is 28 Oct at home), accounted for yesterday.
    const eur = named('Demo EUR card')
    expect(all.some((r) => expenseOf(eur.id)(r) && r.amount_currency__to === 'GEL')).toBe(true)
    expect(
      all.some(
        (r) =>
          r.account_id__from === eur.id &&
          r.transaction_at_local.startsWith('2026-10-25') &&
          r.date_override_local?.startsWith('2026-10-27'),
      ),
    ).toBe(true)

    expect(all.some((r) => Date.parse(r.transaction_at_local) > NOW.getTime())).toBe(true)

    // DEMO: an expense on a day with a EUR expense, and one alone on its day.
    const token = inCurrency('DEMO')
    const dayOf = (r: Row) => (r.date_override_local ?? r.transaction_at_local).slice(0, 10)
    const rowsOn = (day: string) => all.filter((r) => dayOf(r) === day)
    const tokenExpenses = all.filter(expenseOf(token.id))
    expect(
      tokenExpenses.some((t) =>
        rowsOn(dayOf(t)).some(
          (r) =>
            r.account_id__from !== null && !r.account_id__to && r.amount_currency__from === 'EUR',
        ),
      ),
    ).toBe(true)
    expect(tokenExpenses.some((t) => rowsOn(dayOf(t)).length === 1)).toBe(true)

    // BTC in each unit: at least 1 BTC, mBTC, below 1 mBTC (sat).
    const btc = inCurrency('BTC')
    const sizes = all
      .filter((r) => r.account_id__from === btc.id || r.account_id__to === btc.id)
      .map((r) => Math.abs(r.amount_value__from) / 10 ** r.amount_scale__from)
    expect(sizes.some((x) => x >= 1)).toBe(true)
    expect(sizes.some((x) => x >= 0.001 && x < 1)).toBe(true)
    expect(sizes.some((x) => x > 0 && x < 0.001)).toBe(true)

    // An expense a bank statement brought in: the dialog shows its auto note when editing it.
    const imported = all.filter((r) => r.description__auto !== null)
    expect(imported).toHaveLength(1)
    expect(imported[0]!.account_id__from).not.toBeNull()
    expect(imported[0]!.account_id__to).toBeNull()
    expect(JSON.parse(imported[0]!.description__auto!)).toEqual({
      source: 'bank statement',
      text: 'POS 4021 REWE MARKT GMBH BERLIN',
      booked: '2026-10-26',
    })

    const tags = await db.exec<{ name: string }>('SELECT name FROM tags')
    const names = [...accounts.map((a) => a.name), ...tags.map((t) => t.name)]
    expect(names.filter((n) => !n.startsWith('Demo '))).toEqual([])
  })

  it('spans `days` days', async () => {
    await addDemoTransactions(db, { count: 400, days: 1095, now: NOW })
    const all = await rows()
    const earliest = all.reduce((a, b) =>
      Date.parse(b.transaction_at_local) < Date.parse(a.transaction_at_local) ? b : a,
    )
    // Its date where it happened, days before NOW's date at home (28 Oct 2026).
    const daysBefore =
      (Date.parse('2026-10-28') - Date.parse(earliest.transaction_at_local.slice(0, 10))) /
      86_400_000
    expect([1094, 1095]).toContain(daysBefore)
  })

  it('is stable for a seed', async () => {
    await addDemoTransactions(db, { count: 20, seed: 5, now: NOW })
    const first = (await rows()).map((r) => r.transaction_at_local).sort()
    const other = await newMigratedDb()
    await addDemoTransactions(other, { count: 20, seed: 5, now: NOW })
    const second = (
      await other.exec<Row>('SELECT * FROM transactions WHERE deleted_at_utc IS NULL')
    )
      .map((r) => r.transaction_at_local)
      .sort()
    await other.close()
    expect(second).toEqual(first)
  })

  it('CONF-08.7 leaves no demo account below zero', async () => {
    for (const [count, seed] of [
      [300, 42],
      [300, 1],
      [60, 7],
    ] as const) {
      const fresh = await newMigratedDb()
      await addDemoTransactions(fresh, { count, seed, now: NOW })
      const accounts = await fresh.exec<{ name: string; balance_value: number }>(
        'SELECT name, balance_value FROM accounts',
      )
      expect(accounts.filter((a) => a.balance_value < 0).map((a) => a.name)).toEqual([])
      await fresh.close()
    }
  })

  it('CONF-08.8 a dense batch places a run anyway and says so; a normal batch is quiet', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let draws = 0
    const placed = placeRunStart(
      () => ++draws,
      () => false,
    )
    expect(draws).toBe(RUN_PLACEMENT_ATTEMPTS)
    expect(placed).toEqual({ start: RUN_PLACEMENT_ATTEMPTS, clear: false })
    expect(
      placeRunStart(
        () => 7,
        () => true,
      ),
    ).toEqual({ start: 7, clear: true })
    warn.mockRestore()
  })

  it('CONF-08.8 warns from addDemoTransactions when no slot is clear', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await addDemoTransactions(db, { count: 300, seed: 42, now: NOW })
    expect(warn).not.toHaveBeenCalled()
    await addDemoTransactions(db, { count: 1500, seed: 42, now: NOW, days: 40 })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no clear slot'))
    warn.mockRestore()
  })
})
