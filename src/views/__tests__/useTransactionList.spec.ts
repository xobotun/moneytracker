import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref } from 'vue'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { Database } from '@/db/Database'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionListFilter,
  type TransactionListOrder,
} from '@/db/repositories/TransactionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { newId } from '@/db/uuid'
import type { ShortId } from '@/db/shortId'
import { primeIcon } from '@/icons/sets'
import { addDays } from '@/money/dates'
import { useTransactionList } from '../useTransactionList'

// The real repositories over an in-memory database; only the module-level
// repository registry is replaced.
let transactionsRepo: TransactionsRepository
let accountsRepo: AccountsRepository
let correctionsRepo: BalanceCorrectionsRepository
vi.mock('@/db/init', () => ({
  getBalanceCorrectionsRepository: () => correctionsRepo,
  getTransactionsRepository: () => transactionsRepo,
  getAccountsRepository: () => accountsRepo,
}))

const TODAY = '2026-10-28'

interface Params {
  filter: TransactionListFilter
  order: TransactionListOrder
  today: string
  startDay: string | null
  accountId: ShortId | null
  key?: string
}

describe('useTransactionList', () => {
  let db: Database
  let kaspi: ShortId
  let revolut: ShortId
  let category: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    transactionsRepo = new TransactionsRepository(db)
    correctionsRepo = new BalanceCorrectionsRepository(db)
    accountsRepo = new AccountsRepository(db)
    const account = async (name: string, currency: string) =>
      (
        await accountsRepo.create({
          name,
          balance: moneyAmount(0, 2, currency),
          tags: [],
          colour: '#336699',
          icon: primeIcon('wallet'),
          grouping_id: null,
        })
      ).id
    kaspi = await account('Kaspi KZT', 'KZT')
    revolut = await account('Revolut EUR', 'EUR')
    category = (await new TagsRepository(db).create({ kind: 'category', name: 'Misc' })).id
  })

  afterEach(async () => {
    await db.close()
  })

  /**
   * Inserts expenses straight into the table (the rules and balances do not
   * matter here, and 60 checked writes are slow): one per entry, at 12:00
   * UTC plus `minute` minutes on `day`.
   */
  async function bulk(rows: { day: string; account: ShortId; minute?: number }[]) {
    await db.run(
      `INSERT INTO transactions (id, account_id__from, account_id__to,
         amount_value__from, amount_scale__from, amount_currency__from,
         amount_value__to, amount_scale__to, amount_currency__to,
         transaction_at_local, transaction_at_zone, tags, categories,
         created_at_utc, updated_at_utc)
       SELECT json_extract(value, '$.id'), json_extract(value, '$.account'), NULL,
              100, 2, 'EUR', 100, 2, 'EUR',
              json_extract(value, '$.at'), 'UTC', '[]', '[]',
              '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'
       FROM json_each(?)`,
      [
        JSON.stringify(
          rows.map((r) => ({
            id: newId(),
            account: r.account,
            at: `${r.day}T12:${String(r.minute ?? 0).padStart(2, '0')}:00.000+00:00`,
          })),
        ),
      ],
    )
  }

  function list(over: Partial<Params> = {}) {
    const params = ref<Params>({
      filter: {},
      order: 'effective',
      today: TODAY,
      startDay: null,
      accountId: null,
      ...over,
    })
    return { params, list: useTransactionList(params) }
  }

  const days = (rows: { day: string }[]) => [...new Set(rows.map((r) => r.day))]

  it('pages and resets on a filter change', async () => {
    // One Kaspi row a day from today back 54 days, three more on the day the
    // first page ends on (the 50th row's), two Revolut rows after today.
    await bulk([
      ...Array.from({ length: 55 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })),
      ...[1, 2, 3].map((minute) => ({ day: addDays(TODAY, -49), account: kaspi, minute })),
      { day: addDays(TODAY, 1), account: revolut },
      { day: addDays(TODAY, 3), account: revolut },
    ])
    const { params, list: l } = list()

    await l.reload()
    expect(days(l.future.value)).toEqual([addDays(TODAY, 3), addDays(TODAY, 1)])
    // A page of 50 rows, then the rest of the day it ended on: a day is never cut in two.
    expect(l.past.value).toHaveLength(53)
    expect(l.past.value[0]!.day).toBe(TODAY)
    expect(l.atTop.value).toBe(true)
    expect(l.past.value.filter((r) => r.day === addDays(TODAY, -49))).toHaveLength(4)
    expect(l.done.value).toBe(false)
    expect(l.error.value).toBeNull()

    await l.loadMore()
    expect(l.past.value).toHaveLength(58)
    expect(days(l.past.value).slice(-1)[0]).toBe(addDays(TODAY, -54))
    expect(new Set(l.past.value.map((r) => r.transaction.id)).size).toBe(58)
    expect(l.done.value).toBe(true)
    await l.loadMore() // nothing left: a no-op
    expect(l.past.value).toHaveLength(58)

    // A new filter starts the list over.
    params.value = { ...params.value, filter: { accountIds: [revolut] } }
    await vi.waitFor(() => expect(l.past.value).toHaveLength(0))
    expect(l.future.value).toHaveLength(2)
    expect(l.done.value).toBe(true)

    // A start day: the list opens around it, a page down from it (48 rows) and
    // the page above it, which here reaches today.
    params.value = { ...params.value, filter: {}, startDay: addDays(TODAY, -10) }
    await vi.waitFor(() => expect(l.past.value).toHaveLength(58))
    expect(l.past.value[10]!.day).toBe(addDays(TODAY, -10))
    expect(l.future.value).toHaveLength(2)
    expect(l.atTop.value).toBe(true)
    expect(l.done.value).toBe(true)
  })

  /** Every row from today down, newest first: the list without a start day, read whole. */
  async function wholeList(filter: TransactionListFilter = {}) {
    return transactionsRepo.listPage({
      filter: { ...filter, fromDay: TODAY },
      order: 'effective',
      limit: 10000,
    })
  }
  const ids = (rows: { transaction: { id: string } }[]) => rows.map((r) => r.transaction.id)

  it('opens at a start day and loads the newer days above it, a page at a time, up to today', async () => {
    // One Kaspi row a day from today back 160 days, three more on the day the
    // first page up ends on (the 50th row above the start day's), two after today.
    await bulk([
      ...Array.from({ length: 161 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })),
      ...[1, 2, 3].map((minute) => ({ day: addDays(TODAY, -51), account: kaspi, minute })),
      { day: addDays(TODAY, 1), account: revolut },
      { day: addDays(TODAY, 3), account: revolut },
    ])
    const { list: l } = list({ startDay: addDays(TODAY, -101) })
    await l.reload()
    // It opens around the day: a page down from it and the page above it, which
    // runs on to the start of its newest day (today−51 comes whole).
    expect(l.past.value).toHaveLength(103)
    expect(l.past.value[0]!.day).toBe(addDays(TODAY, -51))
    expect(l.past.value.filter((r) => r.day === addDays(TODAY, -51))).toHaveLength(4)
    expect(l.past.value[53]!.day).toBe(addDays(TODAY, -101))
    expect(l.startDay.value).toBe(addDays(TODAY, -101))
    expect(l.atTop.value).toBe(false)
    expect(l.done.value).toBe(false)
    expect(days(l.future.value)).toEqual([addDays(TODAY, 3), addDays(TODAY, 1)])

    // The next pages up, up to today and no further: the future block is not part of them.
    const before: number[] = []
    while (!l.atTop.value) await l.loadNewer(() => before.push(l.past.value.length))
    expect(before).toEqual([103, 153])
    expect(l.past.value[0]!.day).toBe(TODAY)
    await l.loadNewer(() => before.push(-1)) // at the top: a no-op
    expect(before).toEqual([103, 153])

    // Downwards as before; together, the list without a start day, each row once.
    while (!l.done.value) await l.loadMore()
    expect(ids(l.past.value)).toEqual(ids(await wholeList()))
    expect(l.error.value).toBeNull()
  })

  it('TXLIST-11.8 says a page above the jump is loading, from the ask until its rows are added', async () => {
    await bulk(
      Array.from({ length: 120 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })),
    )
    const { list: l } = list({ startDay: addDays(TODAY, -100) })
    await l.reload()
    expect(l.loadingNewer.value).toBe(false)

    const seen: boolean[] = []
    const load = l.loadNewer(() => seen.push(l.loadingNewer.value))
    expect(l.loadingNewer.value).toBe(true)
    await load
    // Still said while the rows were measured, gone once they are in.
    expect(seen).toEqual([true])
    expect(l.loadingNewer.value).toBe(false)
  })

  it('lands on the oldest day when nothing lies on or before the day jumped to', async () => {
    await bulk([
      ...Array.from({ length: 70 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })),
      { day: addDays(TODAY, -69), account: kaspi, minute: 5 },
      { day: addDays(TODAY, 2), account: revolut },
    ])
    const { list: l } = list({ startDay: addDays(TODAY, -100) })
    await l.reload()
    // The nearest day with rows, after it: the oldest one, whole, at the bottom;
    // the page above it as with any jump.
    expect(days(l.past.value).slice(-1)).toEqual([addDays(TODAY, -69)])
    expect(l.past.value.filter((r) => r.day === addDays(TODAY, -69))).toHaveLength(2)
    expect(l.past.value).toHaveLength(52)
    expect(l.done.value).toBe(true)
    expect(l.atTop.value).toBe(false)
    await l.loadNewer()
    expect(ids(l.past.value)).toEqual(ids(await wholeList()))
    expect(l.atTop.value).toBe(true)
  })

  it('is at the top at once when nothing lies up to today', async () => {
    await bulk([{ day: addDays(TODAY, 2), account: revolut }])
    const { list: l } = list({ startDay: addDays(TODAY, -5) })
    await l.reload()
    expect(l.past.value).toEqual([])
    expect(l.atTop.value).toBe(true)
    expect(l.future.value).toHaveLength(1)
  })

  it('opens at today for a start day from today on', async () => {
    await bulk([
      { day: addDays(TODAY, -1), account: kaspi },
      { day: TODAY, account: kaspi },
      { day: addDays(TODAY, 2), account: revolut },
    ])
    for (const startDay of [TODAY, addDays(TODAY, 2)]) {
      const { list: l } = list({ startDay })
      await l.reload()
      expect(days(l.past.value)).toEqual([TODAY, addDays(TODAY, -1)])
      expect(l.atTop.value).toBe(true)
      expect(l.startDay.value).toBeNull()
      expect(days(l.future.value)).toEqual([addDays(TODAY, 2)])
    }
  })

  it('applies the filter and the order to the pages up', async () => {
    await bulk([
      ...Array.from({ length: 30 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })),
      ...Array.from({ length: 30 }, (_, i) => ({
        day: addDays(TODAY, -i),
        account: revolut,
        minute: 30,
      })),
    ])
    const { list: l } = list({
      filter: { accountIds: [revolut] },
      order: 'transaction_at',
      startDay: addDays(TODAY, -20),
    })
    await l.reload()
    while (!l.atTop.value) await l.loadNewer()
    expect(l.past.value).toHaveLength(30)
    expect(new Set(l.past.value.map((r) => r.transaction.account_id__from))).toEqual(
      new Set([revolut]),
    )
    expect(l.past.value[0]!.day).toBe(TODAY)
  })

  it('keeps the running balances and day ends for the days loaded above', async () => {
    await bulk(
      Array.from({ length: 70 }, (_, i) => ({ day: addDays(TODAY, -i), account: revolut })),
    )
    const { list: l } = list({
      filter: { accountIds: [revolut] },
      order: 'transaction_at',
      accountId: revolut,
      startDay: addDays(TODAY, -60),
    })
    await l.reload()
    while (!l.atTop.value) await l.loadNewer()
    expect(l.past.value[0]!.day).toBe(TODAY)
    for (const row of l.past.value) {
      expect(l.balances.value.get(row.transaction.id)).toBeDefined()
      expect(l.dayEnds.value.get(row.day)).toBeDefined()
    }
    // −€1.00 a day for 70 days: −€70.00 after today's row.
    expect(l.balances.value.get(l.past.value[0]!.transaction.id)).toEqual(
      moneyAmount(-7000, 2, 'EUR'),
    )
  })

  it('drops a page up that a reload overtook, and waits for the first page before loading one', async () => {
    await bulk(Array.from({ length: 70 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })))
    const { list: l } = list({ startDay: addDays(TODAY, -60) })
    // Before the first page arrives, the top row is not this list's yet.
    const first = l.reload()
    await l.loadNewer()
    await first
    expect(l.past.value[0]!.day).toBe(addDays(TODAY, -10))
    expect(l.past.value).toHaveLength(60)

    const newer = l.loadNewer()
    const again = l.reload()
    await Promise.all([newer, again])
    expect(l.past.value[0]!.day).toBe(addDays(TODAY, -10))
    expect(l.past.value).toHaveLength(60)
    expect(l.atTop.value).toBe(false)

    // The reloaded list loads its own page up.
    await l.loadNewer()
    expect(ids(l.past.value)).toEqual(ids(await wholeList()))
    expect(l.atTop.value).toBe(true)
  })

  it('keeps only the newest results when the filter changes during a load', async () => {
    await bulk([
      { day: TODAY, account: kaspi },
      { day: TODAY, account: revolut, minute: 5 },
    ])
    const { params, list: l } = list()
    const first = l.reload()
    params.value = { ...params.value, filter: { accountIds: [revolut] } }
    await first
    await vi.waitFor(() => expect(l.loading.value).toBe(false))
    expect(l.past.value.map((r) => r.transaction.account_id__from)).toEqual([revolut])
  })

  it('computes balances only for one account', async () => {
    const at = (day: string) => localMoment(`${day}T09:00:00.000+05:00`, 'Asia/Almaty')
    const tenge = (value: number) => moneyAmount(value, 2, 'KZT')
    const spend = (day: string, value: number) =>
      transactionsRepo.create({
        account_id__from: kaspi,
        account_id__to: null,
        amount__from: tenge(value),
        amount__to: tenge(value),
        transaction_at: at(day),
        date_override: null,
        tags: [],
        categories: [
          { category_id: category, amount__from: tenge(value), amount__to: tenge(value) },
        ],
        location_lat: null,
        location_lon: null,
        location_id: null,
      })
    const income = await transactionsRepo.create({
      account_id__from: null,
      account_id__to: kaspi,
      amount__from: tenge(500000),
      amount__to: tenge(500000),
      transaction_at: at(addDays(TODAY, -3)),
      date_override: null,
      tags: [],
      categories: [
        { category_id: category, amount__from: tenge(500000), amount__to: tenge(500000) },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    const groceries = await spend(addDays(TODAY, -2), 120000)
    const coffee = await spend(addDays(TODAY, -1), 30000)

    const all = list()
    await all.list.reload()
    expect(all.list.past.value).toHaveLength(3)
    expect(all.list.balances.value.size).toBe(0)
    expect(all.list.dayEnds.value.size).toBe(0)

    const one = list({ filter: { accountIds: [kaspi] }, order: 'transaction_at', accountId: kaspi })
    await one.list.reload()
    const balances = one.list.balances.value
    expect(balances.get(income.id)).toEqual(tenge(500000))
    expect(balances.get(groceries.id)).toEqual(tenge(380000))
    expect(balances.get(coffee.id)).toEqual(tenge(350000))
    // The newest row's balance is the account's own.
    expect((await accountsRepo.findById(kaspi))!.balance).toEqual(balances.get(coffee.id))
    // One entry per day of its legs: the last balance of each.
    expect([...one.list.dayEnds.value]).toEqual([
      [addDays(TODAY, -3), tenge(500000)],
      [addDays(TODAY, -2), tenge(380000)],
      [addDays(TODAY, -1), tenge(350000)],
    ])

    // Back to every account: no balances.
    one.params.value = { ...one.params.value, filter: {}, order: 'effective', accountId: null }
    await vi.waitFor(() => expect(one.list.balances.value.size).toBe(0))
    expect(one.list.dayEnds.value.size).toBe(0)
  })

  it('reads the corrections the filter shows, each with the balance before it', async () => {
    const tenge = (value: number) => moneyAmount(value, 2, 'KZT')
    const euro = (value: number) => moneyAmount(value, 2, 'EUR')
    const income = await transactionsRepo.create({
      account_id__from: null,
      account_id__to: kaspi,
      amount__from: tenge(500000),
      amount__to: tenge(500000),
      transaction_at: localMoment(`${addDays(TODAY, -3)}T09:00:00.000+05:00`, 'Asia/Almaty'),
      date_override: null,
      tags: [],
      categories: [
        { category_id: category, amount__from: tenge(500000), amount__to: tenge(500000) },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    const counted = await correctionsRepo.create({
      account_id: kaspi,
      balance: tenge(450000),
      corrected_at: localMoment(`${addDays(TODAY, -1)}T09:00:00.000+05:00`, 'Asia/Almaty'),
    })
    const opened = await correctionsRepo.create({
      account_id: revolut,
      balance: euro(10000),
      corrected_at: localMoment(`${addDays(TODAY, 2)}T09:00:00.000+01:00`, 'Europe/Berlin'),
    })

    const all = list()
    await all.list.reload()
    expect(all.list.corrections.value).toEqual([
      // Nothing before it: zero.
      { correction: opened, day: addDays(TODAY, 2), before: moneyAmount(0, 0, 'EUR') },
      { correction: counted, day: addDays(TODAY, -1), before: tenge(500000) },
    ])
    // The rows stay the transactions' own: the page merges the corrections in.
    expect(all.list.past.value.map((r) => r.transaction.id)).toEqual([income.id])

    const one = list({ filter: { accountIds: [kaspi] }, order: 'transaction_at', accountId: kaspi })
    await one.list.reload()
    expect(one.list.corrections.value.map((r) => r.correction.id)).toEqual([counted.id])
    // The statement's balance after the correction is its amount.
    expect(one.list.balances.value.get(counted.id)).toEqual(tenge(450000))
    expect(one.list.dayEnds.value.get(addDays(TODAY, -1))).toEqual(tenge(450000))

    // A category filter or a search shows none.
    const tagged = list({ filter: { tags: { category: [category] } } })
    await tagged.list.reload()
    expect(tagged.list.corrections.value).toEqual([])

    // A refresh reads them again.
    await correctionsRepo.softDelete(counted.id)
    await all.list.refresh()
    expect(all.list.corrections.value.map((r) => r.correction.id)).toEqual([opened.id])
  })

  it('refresh keeps the pages loaded and the jump', async () => {
    // One row a day from today back 229 days. Jumped to today−100: the page down
    // from it and the page above (today−50 … today−149), then one more page down
    // (… today−199); today−200 and older, and today−49 and newer, are not loaded.
    await bulk(Array.from({ length: 230 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })))
    const { list: l } = list({ startDay: addDays(TODAY, -100) })
    await l.reload()
    await l.loadMore()
    const before = ids(l.past.value)
    expect(days(l.past.value)[0]).toBe(addDays(TODAY, -50))
    expect(days(l.past.value).slice(-1)[0]).toBe(addDays(TODAY, -199))
    expect(l.done.value).toBe(false)
    expect(l.atTop.value).toBe(false)
    const openings = l.openings.value

    // New rows: one inside the span, one above it, one below it, one after today.
    await bulk([
      { day: addDays(TODAY, -120), account: kaspi, minute: 30 },
      { day: addDays(TODAY, -10), account: kaspi, minute: 30 },
      { day: addDays(TODAY, -220), account: kaspi, minute: 30 },
      { day: addDays(TODAY, 2), account: revolut },
    ])
    await l.refresh()

    // The same span, plus the row saved inside it, in the list's order.
    const span = (await wholeList()).filter(
      (r) => r.day <= addDays(TODAY, -50) && r.day >= addDays(TODAY, -199),
    )
    expect(ids(l.past.value)).toEqual(ids(span))
    expect(l.past.value).toHaveLength(before.length + 1)
    expect(days(l.future.value)).toEqual([addDays(TODAY, 2)])
    expect(l.startDay.value).toBe(addDays(TODAY, -100))
    expect(l.atTop.value).toBe(false)
    expect(l.done.value).toBe(false)
    expect(l.openings.value).toBe(openings)
    expect(l.error.value).toBeNull()

    // Paging goes on from where it was, each row once.
    while (!l.atTop.value) await l.loadNewer()
    while (!l.done.value) await l.loadMore()
    expect(ids(l.past.value)).toEqual(ids(await wholeList()))
  })

  it('refresh reads from today at the top, and to the end once everything is loaded', async () => {
    await bulk([
      { day: addDays(TODAY, -1), account: kaspi },
      { day: addDays(TODAY, -3), account: kaspi },
    ])
    const { list: l } = list()
    await l.reload()
    expect(l.done.value).toBe(true)
    const openings = l.openings.value
    await bulk([
      { day: TODAY, account: kaspi },
      { day: addDays(TODAY, -9), account: kaspi },
    ])
    await l.refresh()
    expect(ids(l.past.value)).toEqual(ids(await wholeList()))
    expect(days(l.past.value)).toEqual([
      TODAY,
      addDays(TODAY, -1),
      addDays(TODAY, -3),
      addDays(TODAY, -9),
    ])
    expect(l.openings.value).toBe(openings)

    // The first row of an empty list shows too.
    const empty = list({ filter: { accountIds: [revolut] } })
    await empty.list.reload()
    expect(empty.list.past.value).toEqual([])
    await bulk([{ day: addDays(TODAY, -2), account: revolut }])
    await empty.list.refresh()
    expect(days(empty.list.past.value)).toEqual([addDays(TODAY, -2)])
  })

  it('refresh keeps a page down that lands while it reads', async () => {
    await bulk(Array.from({ length: 120 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })))
    const { list: l } = list()
    await l.reload()
    expect(l.past.value).toHaveLength(50)
    await Promise.all([l.loadMore(), l.refresh()])
    expect(ids(l.past.value)).toEqual(ids((await wholeList()).slice(0, 100)))
  })

  it('counts each reload that lands as an opening', async () => {
    await bulk([{ day: TODAY, account: kaspi }])
    const { list: l } = list()
    expect(l.openings.value).toBe(0)
    // Before the list has loaded, a refresh reads nothing: the first load will.
    const pages = vi.spyOn(transactionsRepo, 'listPage')
    await l.refresh()
    expect(pages).not.toHaveBeenCalled()
    expect(l.past.value).toEqual([])
    pages.mockRestore()
    await l.reload()
    expect(l.openings.value).toBe(1)
    await l.loadMore()
    await l.refresh()
    expect(l.openings.value).toBe(1)
    // Overtaken: only the newest lands.
    await Promise.all([l.reload(), l.reload()])
    expect(l.openings.value).toBe(2)
  })

  it('starts over on a new key only; a new filter under the same key comes with the next refresh', async () => {
    await bulk([
      { day: TODAY, account: kaspi },
      { day: TODAY, account: revolut, minute: 5 },
    ])
    const { params, list: l } = list({ key: 'every account' })
    await l.reload()
    expect(l.past.value).toHaveLength(2)
    const openings = l.openings.value

    // What the filter resolves to changed (a write's new tag, new description matches): no reload.
    params.value = { ...params.value, filter: { accountIds: [revolut] } }
    await new Promise((r) => setTimeout(r, 20))
    expect(l.openings.value).toBe(openings)
    expect(l.past.value).toHaveLength(2)
    // The refresh reads with it.
    await l.refresh()
    expect(l.past.value.map((r) => r.transaction.account_id__from)).toEqual([revolut])
    expect(l.openings.value).toBe(openings)

    // Another key is another list.
    params.value = { ...params.value, key: 'Revolut' }
    await vi.waitFor(() => expect(l.openings.value).toBe(openings + 1))
  })

  it('refresh after a failed page reads the span only, clears the error and pages on', async () => {
    await bulk(Array.from({ length: 120 }, (_, i) => ({ day: addDays(TODAY, -i), account: kaspi })))
    const { list: l } = list()
    await l.reload()
    vi.spyOn(transactionsRepo, 'listPage').mockRejectedValueOnce(new Error('disk gone'))
    await l.loadMore()
    expect(l.error.value).toBe('Could not load the transactions. disk gone')
    expect(l.done.value).toBe(true)

    await l.refresh()
    // The failure stopped the paging; it did not reach the end: the 50 rows on screen, no more.
    expect(l.past.value).toHaveLength(50)
    expect(l.error.value).toBeNull()
    expect(l.done.value).toBe(false)
    while (!l.done.value) await l.loadMore()
    expect(ids(l.past.value)).toEqual(ids(await wholeList()))
  })

  it('never lists a row twice when a page read across a write lands after the refresh', async () => {
    // Rows at 12:30; the page down from the 50th is held back until after the refresh.
    await bulk(
      Array.from({ length: 120 }, (_, i) => ({
        day: addDays(TODAY, -i),
        account: kaspi,
        minute: 30,
      })),
    )
    const { list: l } = list()
    await l.reload()
    const real = transactionsRepo.listPage.bind(transactionsRepo)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    vi.spyOn(transactionsRepo, 'listPage').mockImplementationOnce(async (q) => {
      await gate
      return real(q)
    })
    const more = l.loadMore()
    // A write on the last day loaded, earlier that day: past the page's cursor, and in the span.
    await bulk([{ day: addDays(TODAY, -49), account: kaspi, minute: 5 }])
    await l.refresh()
    release()
    await more
    const listed = ids(l.past.value)
    expect(new Set(listed).size).toBe(listed.length)
    expect(listed).toEqual(ids((await wholeList()).slice(0, 100)))
  })

  it('refresh measures for the caller right before its rows land', async () => {
    await bulk([{ day: TODAY, account: kaspi }])
    const { list: l } = list()
    await l.reload()
    await bulk([{ day: TODAY, account: revolut, minute: 5 }])
    const seen: number[] = []
    await l.refresh(() => seen.push(l.past.value.length))
    expect(seen).toEqual([1])
    expect(l.past.value).toHaveLength(2)
  })

  it('reports a failed load', async () => {
    transactionsRepo = {
      listPage: async () => {
        throw new Error('disk gone')
      },
    } as unknown as TransactionsRepository
    const { list: l } = list()
    await l.reload()
    expect(l.error.value).toBe('Could not load the transactions. disk gone')
    expect(l.loading.value).toBe(false)
    // A failed load lands too: the cleared list opens like any other.
    expect(l.openings.value).toBe(1)
  })
})
