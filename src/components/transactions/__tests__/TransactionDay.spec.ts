import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asUuid } from '@/db/uuid'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { DERIVED_CLASS } from '@/components/derived'
import { formatApprox, formatMoney } from '@/format/currency'
import { formatDayHeader, setDateTimeDisplay } from '@/format/date'
import { GRID_CLASS } from '../columns'
import { FUTURE_HEADER_BG, MUTED } from '../rowShared'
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
    setDateTimeDisplay({ time: 'system', date: 'system' })
    wrapper?.unmount()
    wrapper = null
  })

  function day(
    transactions: readonly Transaction[],
    over: {
      mode?: 'full' | 'compact'
      balances?: (MoneyAmount | null)[]
      table?: RateTable
      today?: string
      viewAccountId?: ShortId | null
      end?: MoneyAmount | null
    } = {},
  ) {
    const table = over.table ?? RateTable.fromApplied(ratesOn(DAY))
    wrapper = mountWith(
      TransactionDay,
      {
        day: DAY,
        today: over.today ?? TODAY,
        rows: transactions.map((transaction, i) => ({
          transaction,
          balance: over.balances?.[i] ?? null,
        })),
        mode: over.mode ?? 'full',
        order: 'effective',
        viewAccountId: over.viewAccountId ?? null,
        end: over.end ?? null,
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
    expect(w.find('[data-spent]').text()).toBe(`spent −${formatMoney(money(4120))}`)
    expect(w.find('[data-earned]').exists()).toBe(false)
    wrapper!.unmount()

    // With an income.
    w = day([euros('a', 2370), income('pay', 200000), euros('b', 1750)])
    expect(w.find('[data-spent]').text()).toBe(`spent −${formatMoney(money(4120))}`)
    expect(w.find('[data-earned]').text()).toBe(`earned +${formatMoney(money(200000))}`)
    wrapper!.unmount()

    // Some of it has no rate: a bound, naming the currency, faint as converted.
    w = day([euros('a', 4120), lone(100000)])
    const bound = w.find('[data-spent]')
    expect(bound.find('[data-total]').text()).toBe(
      `≥ −${formatApprox({ value: 41.2, currency: 'EUR' })}`,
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
      `≈ −${formatApprox({ value: 23.4, currency: 'EUR' })}`,
    )
    expect(w.find('[data-missing]').exists()).toBe(false)
  })

  it('writes the totals by the chosen bound style', () => {
    const euro = (v: number) => formatApprox({ value: v, currency: 'EUR' })
    const layout = useLayoutStore(pinia)
    const btc = moneyAmount(5, 8, 'BTC')
    const btcIncome = txn({
      id: asUuid('coin-pay'),
      account_id__from: null,
      account_id__to: id('Ledger'),
      amount__from: btc,
      amount__to: btc,
      categories: [part('Salary', 5, 5, 'BTC')],
    })
    const rows = [euros('a', 4120), lone(100000), income('pay', 200000), btcIncome]
    layout.boundStyle = 'value'
    let w = day(rows)
    expect(w.find('[data-spent] [data-total]').text()).toBe(`≤ −${euro(41.2)}`)
    expect(w.find('[data-earned] [data-total]').text()).toBe(`≥ +${euro(2000)}`)
    wrapper!.unmount()
    layout.boundStyle = 'after-sign'
    w = day(rows)
    expect(w.find('[data-spent] [data-total]').text()).toBe(`−≥${euro(41.2)}`)
    expect(w.find('[data-earned] [data-total]').text()).toBe(`+≥${euro(2000)}`)
    wrapper!.unmount()
    layout.boundStyle = 'at-least'
    w = day(rows)
    expect(w.find('[data-spent] [data-total]').text()).toBe(`≥ −${euro(41.2)}`)
    expect(w.find('[data-earned] [data-total]').text()).toBe(`≥ +${euro(2000)}`)
    wrapper!.unmount()

    // Hidden, the sign and the symbol stay.
    layout.hideAmounts = true
    w = day(rows)
    expect(w.find('[data-spent]').text()).toContain('spent')
    expect(w.find('[data-spent] [data-total]').text()).toBe('≥ −•••')
  })

  it('TZ-04.1 names today and yesterday before the date', () => {
    const named = (today: string) => day([euros('a', 100)], { today }).find('h3')
    const squash = (text: string) => text.replace(/\s+/g, ' ')
    expect(squash(named(DAY).text())).toBe(`Today ${formatDayHeader(DAY, DAY)}`)
    wrapper!.unmount()
    const next = named('2026-10-27')
    expect(squash(next.text())).toBe(`Yesterday ${formatDayHeader(DAY, '2026-10-27')}`)
    expect(next.findAll('span')[1]!.classes()).toContain('font-normal')
    wrapper!.unmount()
    // No name: the date itself in semibold, as before.
    const plain = named(TODAY)
    expect(plain.text()).toBe(formatDayHeader(DAY, TODAY))
    expect(plain.classes()).toContain('font-semibold')
  })

  it('sticks under the pinned area while its rows scroll', () => {
    const header = day([euros('a', 100)]).get('[data-day-header]')
    expect(header.classes()).toEqual(
      expect.arrayContaining([
        'sticky',
        'top-[var(--pinned-height,0px)]',
        'bg-(--p-card-background)',
      ]),
    )
  })

  it('labels what was spent and earned', () => {
    const w = day([euros('a', 2370), income('pay', 200000)])
    for (const [key, text] of [
      ['spent', `spent −${formatMoney(money(2370))}`],
      ['earned', `earned +${formatMoney(money(200000))}`],
    ] as const) {
      const total = w.get(`[data-${key}]`)
      expect(total.text()).toBe(text)
      expect(total.get('[data-label]').text()).toBe(key)
      expect(total.get('[data-label]').classes()).toEqual(
        expect.arrayContaining(['sr-only', 'md:not-sr-only']),
      )
    }
  })

  describe('with one account', () => {
    const transferOut = euros('away', 20000, {
      account_id__to: id('Cash'),
      categories: [],
    })

    it('shows its flow in its currency and the balance at the end of the day', () => {
      const w = day([euros('a', 1437), income('pay', 226300)], {
        viewAccountId: id('Revolut'),
        balances: [money(491416), money(492853)],
        end: money(480000),
      })
      expect(w.find('[data-spent]').exists()).toBe(false)
      expect(w.get('[data-flow-out]').text()).toBe(`out −${formatMoney(money(1437))}`)
      expect(w.get('[data-flow-in]').text()).toBe(`in +${formatMoney(money(226300))}`)
      expect(w.get('[data-flow-in]').classes().join(' ')).toContain('green')
      for (const key of ['out', 'in']) {
        expect(w.get(`[data-flow-${key}] [data-label]`).classes()).toEqual(
          expect.arrayContaining(['sr-only', 'md:not-sr-only']),
        )
      }
      // The prop, not a row's balance.
      expect(w.get('[data-end]').text()).toBe(`end ${formatMoney(money(480000))}`)
      wrapper!.unmount()

      // A transfer leaving the account counts out.
      const t = day([transferOut], { viewAccountId: id('Revolut'), end: null })
      expect(t.get('[data-flow-out]').text()).toBe(`out −${formatMoney(money(20000))}`)
      expect(t.find('[data-flow-in]').exists()).toBe(false)
      expect(t.find('[data-end]').exists()).toBe(false)
    })

    it('places the header on the PC grid', () => {
      const w = day([euros('a', 1437)], {
        viewAccountId: id('Revolut'),
        end: money(480000),
      })
      const header = w.get('[data-day-header]')
      for (const cls of GRID_CLASS['full-balance'].split(' '))
        expect(header.classes()).toContain(cls)
      expect((w.get('[data-totals]').element as HTMLElement).style.gridColumn).toBe('4 / 6')
      expect((w.get('[data-end]').element as HTMLElement).style.gridColumn).toBe('6')
      wrapper!.unmount()

      const all = day([euros('a', 1437)])
      for (const cls of GRID_CLASS['full'].split(' ')) {
        expect(all.get('[data-day-header]').classes()).toContain(cls)
      }
      expect((all.get('[data-totals]').element as HTMLElement).style.gridColumn).toBe('4 / 6')
    })

    it('hides flow and end with Hide amounts on', () => {
      useLayoutStore(pinia).hideAmounts = true
      const w = day([euros('a', 1437), income('pay', 226300)], {
        viewAccountId: id('Revolut'),
        end: money(480000),
      })
      expect(w.get('[data-flow-out]').findAll(HIDDEN)).toHaveLength(1)
      expect(w.get('[data-flow-in]').findAll(HIDDEN)).toHaveLength(1)
      expect(w.get('[data-end]').findAll(HIDDEN)).toHaveLength(1)
      expect(w.get('[data-day-header]').html()).not.toContain(formatMoney(money(480000)))
    })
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

  it('draws the neighbour rule', () => {
    const shop = euros('shop', 2370, { description__user: 'weekly shop' })
    const milk = euros('milk', 210, { description__user: 'milk for Ann' })
    const coffee = euros('coffee', 450, {
      merchant_id: id('Bonanza'),
      categories: [part('Café', 450)],
    })
    const w = day([shop, milk, coffee], { mode: 'compact' })
    const lis = w.findAll('li')
    expect(lis.map((li) => li.attributes('data-continuation') !== undefined)).toEqual([
      false,
      true,
      false,
    ])
    expect(lis[1]!.find('[data-tags]').classes()).toContain('opacity-60')
    expect(lis[0]!.find('[data-tags]').classes()).not.toContain('opacity-60')
    expect(lis[1]!.find('[data-text]').classes()).toContain('pl-3')
    expect(lis[0]!.find('[data-text]').classes()).not.toContain('pl-3')
    expect(lis[2]!.find('[data-text]').classes()).not.toContain('pl-3')
    expect(lis[0]!.classes()).not.toContain('border-t')
    expect(lis[1]!.classes()).not.toContain('border-t')
    expect(lis[2]!.classes()).toContain('border-t')
    expect(w.find('ul').classes()).not.toContain('divide-y')
    expect(w.findAll('[data-wide-text]').map((x) => x.text())).toEqual([
      'weekly shop',
      'milk for Ann',
      'Bonanza',
    ])
  })

  describe('grouping neighbouring rows by the setting', () => {
    const shop = euros('shop', 2370, {
      merchant_id: id('Bonanza'),
      description__user: 'weekly shop',
    })
    const milk = euros('milk', 210, {
      merchant_id: id('Bonanza'),
      description__user: 'milk for Ann',
    })
    const coffee = euros('coffee', 450, {
      merchant_id: id('Bonanza'),
      categories: [part('Café', 450)],
    })
    const setting = (value: 'always' | 'compact' | 'full' | 'never') => {
      useLayoutStore(pinia).groupNeighbours = value
    }
    const kept = (w: VueWrapper) =>
      w.findAll('li').map((li) => li.attributes('data-continuation') !== undefined)

    afterEach(() => setting('compact'))

    it('leaves compact rows plain, with no rail or dimming, under Never and Full rows only', () => {
      for (const value of ['never', 'full'] as const) {
        setting(value)
        const w = day([shop, milk, coffee], { mode: 'compact' })
        expect(kept(w)).toEqual([false, false, false])
        expect(w.findAll('[data-text]').map((x) => x.text())).toEqual([
          'weekly shop · Groceries',
          'milk for Ann · Groceries',
          'Bonanza · Café',
        ])
        expect(w.find('li:nth-child(2) [data-tags]').classes()).not.toContain('opacity-60')
        expect(w.find('li:nth-child(2) [data-text]').classes()).not.toContain('pl-3')
        expect(w.findAll('li').map((li) => li.classes().includes('border-t'))).toEqual([
          false,
          true,
          true,
        ])
        w.unmount()
      }
    })

    it("shows a continuation full row like its group's first: description in line 2, a rail, no icon, chips for screen readers only", () => {
      for (const value of ['always', 'full'] as const) {
        setting(value)
        const w = day([shop, milk, coffee], { mode: 'full' })
        expect(kept(w)).toEqual([false, true, false])
        const [first, second, third] = w.findAll('li')
        // Led by a merchant, whose description is in line 2: so is the continuation's,
        // with no title of its own; the whole group is on Revolut, so it is not named again.
        expect(second!.find('[data-title]').exists()).toBe(false)
        expect(second!.find('[data-line2]').text()).toContain('milk for Ann')
        expect(second!.find('[data-line2]').classes()).toEqual(
          expect.arrayContaining(['text-sm', ...MUTED.split(' ')]),
        )
        expect(second!.find('[data-line2]').text()).not.toContain('Revolut')
        expect(second!.find('[data-icon]').exists()).toBe(false)
        expect(second!.find('[data-rail]').exists()).toBe(true)
        expect(second!.find('[data-chips]').classes()).toContain('sr-only')
        expect(second!.find('[data-chips]').text()).toContain('Groceries')
        // Time and amounts stay.
        expect(second!.find('time').exists()).toBe(true)
        expect(second!.text()).toContain(formatMoney(money(210)))
        // The first row of a group, and a row of another group, are as before.
        expect(first!.find('[data-title]').text()).toBe('Bonanza')
        expect(first!.find('[data-line2]').text()).toContain('weekly shop')
        expect(first!.find('[data-line2]').text()).toContain('Revolut')
        expect(first!.find('[data-icon]').exists()).toBe(true)
        expect(first!.find('[data-rail]').exists()).toBe(false)
        expect(first!.find('[data-chips]').classes()).not.toContain('sr-only')
        expect(third!.find('[data-icon]').exists()).toBe(true)
        expect(third!.find('[data-line2]').text()).toContain('Revolut')
        // A rule above each group, none inside one.
        expect(w.findAll('li').map((li) => li.classes().includes('border-t'))).toEqual([
          false,
          false,
          true,
        ])
        expect(w.find('ul').classes()).not.toContain('divide-y')
        w.unmount()
      }
    })

    it('runs the rail down the right edge of the icon column, through the smaller gap above a continuation', () => {
      setting('always')
      const w = day([shop, milk, coffee], { mode: 'full' })
      const [first, second, third] = w.findAll('li')
      // The icon column's right edge, not its middle.
      const column = second!.find('[data-rail]').element.parentElement!
      expect(column.classList).toContain('justify-end')
      expect(column.classList).not.toContain('justify-center')
      expect(first!.find('[data-icon]').element.parentElement!.classList).toContain(
        'justify-center',
      )
      // Ordinary rows: py-2, 16 px between two. Above a continuation 75 % of it, 12 px:
      // its top padding is pt-1, and the rail reaches out over its padding exactly.
      for (const li of [first!, third!]) expect(li.classes()).toContain('py-2')
      expect(second!.classes()).toEqual(expect.arrayContaining(['pt-1', 'pb-2']))
      expect(second!.classes()).not.toContain('py-2')
      expect([...column.classList]).toEqual(
        expect.arrayContaining(['-mt-1', '-mb-2', 'self-stretch']),
      )
    })

    it("shows the continuations' descriptions as titles when the first row's title is its description", () => {
      setting('always')
      const plain = euros('plain', 2370, { description__user: 'weekly shop' })
      const eggs = euros('eggs', 210, { description__user: 'milk for Ann' })
      const w = day([plain, eggs], { mode: 'full' })
      expect(kept(w)).toEqual([false, true])
      const [first, second] = w.findAll('li')
      expect(first!.find('[data-title]').text()).toBe('weekly shop')
      expect(second!.find('[data-title]').text()).toBe('milk for Ann')
      expect(second!.find('[data-line2]').text()).not.toContain('milk for Ann')
      expect(second!.find('[data-line2]').text()).not.toContain('Revolut')
    })

    it('names the account on every continuation when the group is on more than one', () => {
      setting('always')
      const fromCash = euros('cash', 300, {
        merchant_id: id('Bonanza'),
        description__user: 'eggs',
        account_id__from: id('Cash'),
      })
      const w = day([shop, milk, fromCash], { mode: 'full' })
      expect(kept(w)).toEqual([false, true, true])
      const [first, second, third] = w.findAll('li')
      expect(first!.find('[data-line2]').text()).toContain('Revolut')
      expect(second!.find('[data-line2]').text()).toContain('Revolut')
      expect(third!.find('[data-line2]').text()).toContain('Cash')
    })

    it('leaves full rows as they were under Compact rows only and Never', () => {
      for (const value of ['compact', 'never'] as const) {
        setting(value)
        const w = day([shop, milk, coffee], { mode: 'full' })
        expect(kept(w)).toEqual([false, false, false])
        const second = w.findAll('li')[1]!
        expect(second.find('[data-title]').text()).toBe('Bonanza')
        expect(second.find('[data-line2]').text()).toContain('milk for Ann')
        expect(second.find('[data-icon]').exists()).toBe(true)
        expect(second.find('[data-chips]').classes()).not.toContain('sr-only')
        w.unmount()
      }
    })

    it('groups compact rows under Always and Compact rows only', () => {
      for (const value of ['always', 'compact'] as const) {
        setting(value)
        const w = day([shop, milk, coffee], { mode: 'compact' })
        expect(kept(w)).toEqual([false, true, false])
        w.unmount()
      }
    })
  })

  it('gives a day after today a header on the future background, other days the card', () => {
    expect(
      day([euros('a', 100)], { today: '2026-10-25' })
        .get('[data-day-header]')
        .classes(),
    ).toContain('bg-(--p-card-background)')
    expect(wrapper!.get('[data-day-header]').attributes('class')).toContain(FUTURE_HEADER_BG)
    wrapper!.unmount()
    expect(
      day([euros('a', 100)], { today: DAY })
        .get('[data-day-header]')
        .attributes('class'),
    ).not.toContain(FUTURE_HEADER_BG)
    wrapper!.unmount()
    expect(
      day([euros('a', 100)])
        .get('[data-day-header]')
        .attributes('class'),
    ).not.toContain(FUTURE_HEADER_BG)
  })

  it('writes the day header in the chosen date format', () => {
    const weekday = formatDayHeader(DAY, DAY).split(',')[0]
    setDateTimeDisplay({ time: 'system', date: 'iso' })
    const h3 = day([euros('a', 100)], { today: DAY }).find('h3')
    expect(h3.text().replace(/\s+/g, ' ')).toBe(`Today ${weekday} ${DAY}`)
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
