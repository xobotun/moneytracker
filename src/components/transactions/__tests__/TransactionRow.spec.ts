import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import type { TransactionListOrder } from '@/db/repositories/TransactionsRepository'
import { DERIVED_CLASS } from '@/components/derived'
import { formatApprox, formatMoney } from '@/format/currency'
import { deviceZone, formatShortDate, formatTimeOfDay } from '@/format/date'
import { RateTable } from '@/money/rates'
import { useLayoutStore } from '@/stores/layout'
import { merged, tag } from '@/tags/__tests__/fixtures'
import TransactionRow from '../TransactionRow.vue'
import TransactionRowCompact from '../TransactionRowCompact.vue'
import {
  DAY,
  DEVICE_ZONE,
  HIDDEN,
  NOW,
  TODAY,
  applied,
  id,
  mountWith,
  part,
  ratesOn,
  seedStores,
  txn,
} from './fixtures'

const short = (day: string) => formatShortDate(day, TODAY)
const eur = (value: number) => formatApprox({ value, currency: 'EUR' })
const onDay = (table: RateTable) => () => table

describe('TransactionRow', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    seedStores(pinia)
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function row(
    transaction: Transaction,
    over: {
      balance?: MoneyAmount | null
      order?: TransactionListOrder
      viewAccountId?: ShortId | null
      focus?: ReadonlySet<ShortId> | null
      table?: RateTable
      now?: Date
      deviceZone?: string
    } = {},
  ) {
    wrapper = mountWith(
      TransactionRow,
      {
        transaction,
        balance: over.balance ?? null,
        today: TODAY,
        order: over.order ?? 'effective',
        viewAccountId: over.viewAccountId ?? null,
        focus: over.focus ?? null,
        tableFor: onDay(over.table ?? RateTable.fromApplied(ratesOn(DAY))),
        now: over.now ?? NOW,
        deviceZone: over.deviceZone ?? DEVICE_ZONE,
      },
      pinia,
    )
    return wrapper
  }

  function compact(
    transaction: Transaction,
    over: { balance?: MoneyAmount | null; order?: TransactionListOrder; now?: Date } = {},
  ) {
    wrapper = mountWith(
      TransactionRowCompact,
      {
        transaction,
        balance: over.balance ?? null,
        above: null,
        today: TODAY,
        order: over.order ?? 'effective',
        viewAccountId: null,
        now: over.now ?? NOW,
      },
      pinia,
    )
    return wrapper
  }

  /** The amounts on the right, top and ≈ lines, in document order. */
  const amounts = (w: VueWrapper) => w.findAll('[data-cell], [data-approx]').map((x) => x.text())

  it('renders the three §4 amount layouts', () => {
    const kzt = moneyAmount(1250000, 2, 'KZT')
    const gel = moneyAmount(6500, 2, 'GEL')
    const rate = ` at the ${short(DAY)} rate`

    // A KZT account paying GEL: both amounts, each with its ≈ base.
    expect(amounts(row(txn()))).toEqual([
      `−${formatMoney(kzt)}`,
      `≈ ${eur(23.4)}${rate}`,
      formatMoney(gel),
      `≈ ${eur(23.1)}${rate}`,
    ])
    wrapper!.unmount()

    // A EUR account paying GEL: ≈ under the GEL amount only.
    const paid = moneyAmount(2340, 2, 'EUR')
    const t = txn({ account_id__from: id('Revolut'), amount__from: paid })
    expect(amounts(row(t))).toEqual([
      `−${formatMoney(paid)}`,
      formatMoney(gel),
      `≈ ${eur(23.1)}${rate}`,
    ])
    wrapper!.unmount()

    // A KZT account paying KZT: one amount.
    expect(amounts(row(txn({ amount__to: kzt })))).toEqual([
      `−${formatMoney(kzt)}`,
      `≈ ${eur(23.4)}${rate}`,
    ])
  })

  it('shows ≈ under non-base cells only, faint, with the rate’s date', () => {
    const t = txn({ account_id__from: id('Revolut'), amount__from: moneyAmount(2340, 2, 'EUR') })
    const approx = row(t).findAll('[data-approx]')
    expect(approx).toHaveLength(1)
    expect(approx[0]!.classes()).toContain(DERIVED_CLASS)
    expect(approx[0]!.attributes('title')).toBe(`at the rate of ${short(DAY)}`)
    wrapper!.unmount()

    // No rate on the day itself: the newest before it, said so.
    const older = RateTable.fromApplied(ratesOn('2026-10-24'))
    expect(row(t, { table: older }).find('[data-approx]').attributes('title')).toBe(
      `at the rate of ${short('2026-10-24')} (newest before ${short(DAY)})`,
    )
    wrapper!.unmount()

    // No rate at all: no ≈ line, never a wrong one.
    const btc = moneyAmount(100000, 8, 'BTC')
    const coins = txn({
      account_id__from: id('Ledger'),
      amount__from: btc,
      amount__to: btc,
      categories: [part('Groceries', 100000, 100000, 'BTC')],
    })
    const w = row(coins)
    expect(w.findAll('[data-cell]')).toHaveLength(1)
    expect(w.find('[data-approx]').exists()).toBe(false)
  })

  it('marks an override', () => {
    const t = txn({
      transaction_at: localMoment('2026-10-28T09:00:00.000+04:00', 'Asia/Tbilisi'),
      date_override: localMoment('2026-11-01T00:00:00.000+04:00', 'Asia/Tbilisi'),
    })
    const title = `Date override: accounted for ${short('2026-11-01')}, paid on ${short('2026-10-28')}`

    // Under the override's day: the day it was paid.
    const marker = row(t).find('[data-override]')
    expect(marker.text()).toBe(`paid ${short('2026-10-28')}`)
    expect(marker.attributes('title')).toBe(title)
    expect(marker.classes()).toContain(DERIVED_CLASS)
    expect(marker.find('.pi-calendar').exists()).toBe(true)
    wrapper!.unmount()

    // Under the day it happened (one account): the day it counts for.
    expect(row(t, { order: 'transaction_at' }).find('[data-override]').text()).toBe(
      `accounted for ${short('2026-11-01')}`,
    )
    wrapper!.unmount()

    // Compact: the marker starts the line.
    const line = compact(t, { order: 'transaction_at' }).find('[data-text]')
    expect(line.find('[data-override]').attributes('title')).toBe(title)
    expect(line.text().startsWith(`accounted for ${short('2026-11-01')}`)).toBe(true)
    wrapper!.unmount()

    expect(row(txn()).find('[data-override]').exists()).toBe(false)
  })

  it('fades a row that has not happened', () => {
    const later = txn({
      transaction_at: localMoment('2026-10-29T10:00:00.000+04:00', 'Asia/Tbilisi'),
    })
    expect(row(later).find('li').classes()).toContain('opacity-85')
    wrapper!.unmount()
    expect(compact(later).find('li').classes()).toContain('opacity-85')
    wrapper!.unmount()

    // Happened, only counted later: full opacity.
    const counted = txn({
      date_override: localMoment('2026-11-01T00:00:00.000+04:00', 'Asia/Tbilisi'),
    })
    expect(row(counted).find('li').classes()).not.toContain('opacity-85')
  })

  it('colours income and transfers', () => {
    const expense = row(txn())
    expect(expense.find('[data-amounts]').classes()).not.toContain('text-green-600')
    expect(expense.find('[data-amounts]').classes()).not.toContain('text-gray-500')
    wrapper!.unmount()

    const salary = moneyAmount(200000, 2, 'EUR')
    const income = row(
      txn({
        account_id__from: null,
        account_id__to: id('Revolut'),
        amount__from: salary,
        amount__to: salary,
        categories: [part('Salary', 200000)],
      }),
    )
    expect(income.find('[data-amounts]').classes()).toContain('text-green-600')
    expect(income.find('[data-cell]').text()).toBe(`+${formatMoney(salary)}`)
    wrapper!.unmount()

    const moved = moneyAmount(5000, 2, 'EUR')
    const transfer = row(
      txn({
        account_id__from: id('Revolut'),
        account_id__to: id('Cash'),
        amount__from: moved,
        amount__to: moved,
        categories: [part('Groceries', 5000)],
      }),
    )
    expect(transfer.find('[data-amounts]').classes()).toContain('text-gray-500')
    expect(transfer.find('[data-cell]').text()).toBe(formatMoney(moved))
    expect(transfer.find('.pi-arrow-right-arrow-left').exists()).toBe(true)
    expect(transfer.text()).toContain('Revolut → Cash')
  })

  it('shows the time at the place and names a zone other than the device’s', () => {
    // The list reads the device's zone once and hands it to every row; never this machine's.
    const device = deviceZone() === 'Asia/Almaty' ? 'America/Lima' : 'Asia/Almaty'
    const t = txn({ transaction_at: localMoment(`${DAY}T14:30:00.000+04:00`, 'Asia/Tbilisi') })
    const time = row(t, { deviceZone: device }).find('time')
    expect(time.text()).toBe(formatTimeOfDay(`${DAY}T14:30:00.000+04:00`))
    expect(time.attributes('title')).toBe('Asia/Tbilisi')
    wrapper!.unmount()

    const here = txn({ transaction_at: localMoment(`${DAY}T14:30:00.000+04:00`, device) })
    expect(row(here, { deviceZone: device }).find('time').attributes('title')).toBeUndefined()
  })

  it('shows the categories, journey and plain tags as chips, a merged one as the tag it went into', () => {
    seedStores(pinia, [
      tag('Clothing'),
      tag('Office'),
      tag('Food'),
      merged('Groceries', 'Food'),
      tag('Georgia', { kind: 'journey' }),
      tag('home', { kind: 'tag' }),
      tag('Rewe', { kind: 'merchant' }),
    ])
    const t = txn({
      merchant_id: id('Rewe'),
      description__user: 'weekly shop',
      categories: [part('Groceries', 1000000), part('Office', 250000)],
      journey_id: id('Georgia'),
      tags: [id('home')],
    })
    const w = row(t)
    expect(w.text()).toContain('Rewe')
    expect(w.find('[data-line2]').text()).toBe('weekly shop · Kaspi')
    const chips = w.find('[data-chips]')
    expect(chips.findAll('[data-tag-chip]').map((c) => c.text())).toEqual([
      'category: Food',
      'journey: Georgia',
      'tag: home',
    ])
    expect(chips.find('[data-extra]').text()).toBe('+1')
    wrapper!.unmount()

    // A category filter leads with its part and that part's amount.
    const split = txn({
      account_id__from: id('Revolut'),
      amount__from: moneyAmount(14000, 2, 'EUR'),
      amount__to: moneyAmount(14000, 2, 'EUR'),
      categories: [part('Office', 8000), part('Clothing', 6000)],
    })
    const focused = row(split, { focus: new Set([id('Clothing')]) }).find('[data-chips]')
    expect(focused.find('[data-tag-chip]').text()).toBe('category: Clothing')
    expect(focused.find('[data-part]').text()).toBe(formatMoney(moneyAmount(6000, 2, 'EUR')))
    expect(focused.find('[data-extra]').text()).toBe('+1')
  })

  it('shows the running balance with its name, from sm up in full mode and always in compact', () => {
    const balance = moneyAmount(118080, 2, 'KZT')
    const full = row(txn(), { balance }).find('[data-balance]')
    expect(full.text()).toBe(`balance ${formatMoney(balance)}`)
    expect(full.classes()).toEqual(expect.arrayContaining(['hidden', 'sm:block']))
    wrapper!.unmount()

    const small = compact(txn(), { balance }).find('[data-balance]')
    expect(small.text()).toBe(`balance ${formatMoney(balance)}`)
    expect(small.classes()).not.toContain('hidden')
    wrapper!.unmount()

    expect(row(txn()).find('[data-balance]').exists()).toBe(false)
  })

  it('widens the balance column for a balance too long for it, never spilling out of it', () => {
    // −₸12,602,426.60 is wider than the column's usual 7rem at text-sm.
    const balance = moneyAmount(-1260242660, 2, 'KZT')
    for (const render of [row, compact]) {
      const column = render(txn(), { balance }).find('[data-balance]')
      expect(column.classes()).toEqual(expect.arrayContaining(['min-w-28', 'shrink-0']))
      expect(column.classes()).not.toContain('w-28')
      wrapper!.unmount()
    }
  })

  it('hides every amount with Hide amounts on', () => {
    useLayoutStore(pinia).hideAmounts = true
    const balance = moneyAmount(118080, 2, 'KZT')
    const w = row(txn(), { balance })
    const html = w.html()
    for (const text of [
      formatMoney(moneyAmount(1250000, 2, 'KZT')),
      formatMoney(moneyAmount(6500, 2, 'GEL')),
      eur(23.4),
      eur(23.1),
      formatMoney(balance),
    ]) {
      expect(html).not.toContain(text)
    }
    // Two amounts, their two ≈ lines, the balance.
    expect(w.findAll(HIDDEN)).toHaveLength(5)
    // The colours and signs stay: the kind is no secret.
    expect(w.find('[data-cell]').text()).toBe('−•••')
    wrapper!.unmount()

    const c = compact(txn(), { balance })
    expect(c.findAll(HIDDEN)).toHaveLength(2)
    expect(c.html()).not.toContain(formatMoney(balance))
  })

  it('shows the place, else the description, on line 1 of an expense without a merchant', () => {
    seedStores(pinia, [tag('Groceries')])
    const w = row(txn({ description__user: 'milk for Ann' }))
    expect(w.find('[data-title]').text()).toBe('milk for Ann')
    expect(w.find('[data-line2]').text()).toBe('Kaspi')
    wrapper!.unmount()

    // One account shown: line 2 leaves it out.
    const one = row(txn({ description__user: 'milk for Ann' }), { viewAccountId: id('Kaspi') })
    expect(one.find('[data-line2]').exists()).toBe(false)
  })

  it('looks up the rates of the day it happened, not its override', () => {
    const asked: string[] = []
    const t = txn({ date_override: localMoment('2026-11-01T00:00:00.000+04:00', 'Asia/Tbilisi') })
    wrapper = mountWith(
      TransactionRow,
      {
        transaction: t,
        balance: null,
        today: TODAY,
        order: 'effective',
        viewAccountId: null,
        focus: null,
        tableFor: (day: string) => {
          asked.push(day)
          return RateTable.fromApplied([applied(day, 'EUR', 'GEL', 65 / 23.1)])
        },
        now: NOW,
        deviceZone: DEVICE_ZONE,
      },
      pinia,
    )
    expect(new Set(asked)).toEqual(new Set([DAY]))
  })
})
