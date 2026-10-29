import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asUuid } from '@/db/uuid'
import type { Transaction } from '@/db/types'
import { DERIVED_CLASS } from '@/components/derived'
import { formatApprox, formatMoney } from '@/format/currency'
import { formatDayHeader } from '@/format/date'
import { RateTable } from '@/money/rates'
import { useLayoutStore } from '@/stores/layout'
import { tag } from '@/tags/__tests__/fixtures'
import TransactionDay from '../TransactionDay.vue'
import {
  DAY,
  DEVICE_ZONE,
  HIDDEN,
  NOW,
  TODAY,
  euros,
  id,
  mountWith,
  part,
  ratesOn,
  seedStores,
  txn,
} from './fixtures'

const money = (cents: number, currency = 'EUR') => moneyAmount(cents, 2, currency)

describe('TransactionDay', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    seedStores(pinia, [
      tag('Groceries'),
      tag('Café'),
      tag('Salary'),
      tag('Bonanza', { kind: 'merchant' }),
    ])
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function day(
    transactions: readonly Transaction[],
    over: { mode?: 'full' | 'compact'; balances?: (MoneyAmount | null)[]; table?: RateTable } = {},
  ) {
    const table = over.table ?? RateTable.fromApplied(ratesOn(DAY))
    wrapper = mountWith(
      TransactionDay,
      {
        day: DAY,
        today: TODAY,
        rows: transactions.map((transaction, i) => ({
          transaction,
          balance: over.balances?.[i] ?? null,
        })),
        mode: over.mode ?? 'full',
        order: 'effective',
        viewAccountId: null,
        focus: null,
        tableFor: () => table,
        deviceZone: DEVICE_ZONE,
        now: NOW,
      },
      pinia,
    )
    return wrapper
  }

  const income = (name: string, cents: number) =>
    euros(name, cents, {
      account_id__from: null,
      account_id__to: id('Revolut'),
      categories: [part('Salary', cents)],
    })

  const lone = (cents: number) => {
    const amount = moneyAmount(cents, 8, 'BTC')
    return txn({
      id: asUuid('coins'),
      account_id__from: id('Ledger'),
      amount__from: amount,
      amount__to: amount,
      categories: [part('Groceries', cents, cents, 'BTC')],
    })
  }

  it('is a section headed by its day, with its rows as list items', () => {
    const w = day([euros('a', 2370), euros('b', 1750)])
    expect(w.element.tagName).toBe('SECTION')
    expect(w.attributes('data-day')).toBe(DAY)
    expect(w.find('h3').text()).toBe(formatDayHeader(DAY, TODAY))
    expect(w.attributes('aria-labelledby')).toBe(w.find('h3').attributes('id'))
    expect(w.findAll('ul > li')).toHaveLength(2)
  })

  it('day header shows spent, earned when present, and a bound with the missing currency', () => {
    // Only expenses: no earned part.
    let w = day([euros('a', 2370), euros('b', 1750)])
    expect(w.find('[data-spent]').text()).toBe(`−${formatMoney(money(4120))}`)
    expect(w.find('[data-earned]').exists()).toBe(false)
    wrapper!.unmount()

    // With an income.
    w = day([euros('a', 2370), income('pay', 200000), euros('b', 1750)])
    expect(w.find('[data-spent]').text()).toBe(`−${formatMoney(money(4120))}`)
    expect(w.find('[data-earned]').text()).toBe(`+${formatMoney(money(200000))}`)
    wrapper!.unmount()

    // Some of it has no rate: a bound, naming the currency, faint as converted.
    w = day([euros('a', 4120), lone(100000)])
    const bound = w.find('[data-spent]')
    expect(bound.find('[data-total]').text()).toBe(
      `−≥ ${formatApprox({ value: 41.2, currency: 'EUR' })}`,
    )
    expect(bound.find('[data-total]').classes()).toContain(DERIVED_CLASS)
    expect(bound.find('[data-missing]').text()).toBe('no BTC → EUR rate')
    wrapper!.unmount()

    // Nothing of it has a rate: its own amount and the note, never a bare ≈.
    w = day([lone(100000)])
    const own = w.find('[data-spent]')
    expect(own.find('[data-total]').text()).toBe(`−${formatMoney(moneyAmount(100000, 8, 'BTC'))}`)
    expect(own.find('[data-missing]').text()).toBe('no BTC → EUR rate')
    wrapper!.unmount()

    // One other currency, converted: ≈ the base currency.
    w = day([txn({ amount__to: money(1250000, 'KZT') })])
    expect(w.find('[data-spent] [data-total]').text()).toBe(
      `−≈ ${formatApprox({ value: 23.4, currency: 'EUR' })}`,
    )
    expect(w.find('[data-missing]').exists()).toBe(false)
  })

  it('compact rows apply the neighbour rule within a day', () => {
    const shop = euros('shop', 2370, { description__user: 'weekly shop' })
    const milk = euros('milk', 210, { description__user: 'milk for Ann' })
    const coffee = euros('coffee', 450, {
      merchant_id: id('Bonanza'),
      categories: [part('Café', 450)],
    })
    const balances = [money(118080), money(120450), money(120660)]
    const w = day([shop, milk, coffee], { mode: 'compact', balances })
    expect(w.findAll('[data-text]').map((x) => x.text())).toEqual([
      'weekly shop · Groceries',
      'milk for Ann',
      'Bonanza · Café',
    ])
    expect(w.findAll('[data-balance]').map((x) => x.text())).toEqual(
      balances.map((b) => `balance ${formatMoney(b)}`),
    )
    wrapper!.unmount()

    // First in its day: the run starts again.
    expect(day([milk], { mode: 'compact' }).find('[data-text]').text()).toBe(
      'milk for Ann · Groceries',
    )
  })

  it('hides every amount, the header’s too, with Hide amounts on', () => {
    useLayoutStore(pinia).hideAmounts = true
    const w = day([txn(), income('pay', 200000)], { balances: [money(118080, 'KZT'), null] })
    const html = w.html()
    for (const text of [
      formatMoney(money(1250000, 'KZT')),
      formatMoney(money(200000)),
      formatMoney(money(118080, 'KZT')),
      formatApprox({ value: 23.4, currency: 'EUR' }),
    ]) {
      expect(html).not.toContain(text)
    }
    // Row 1: two amounts, two ≈ lines, the balance; row 2: one amount; header: spent, earned.
    expect(w.findAll(HIDDEN)).toHaveLength(8)
  })
})
