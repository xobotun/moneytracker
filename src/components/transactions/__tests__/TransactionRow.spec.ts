import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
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
import { GRID_CLASS } from '../columns'
import {
  DAY,
  DEVICE_ZONE,
  HIDDEN,
  NOW,
  TODAY,
  applied,
  euros,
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
        above: null,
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
    over: {
      balance?: MoneyAmount | null
      order?: TransactionListOrder
      now?: Date
      table?: RateTable
      focus?: ReadonlySet<ShortId> | null
      viewAccountId?: ShortId | null
      deviceZone?: string
    } = {},
  ) {
    wrapper = mountWith(
      TransactionRowCompact,
      {
        transaction,
        balance: over.balance ?? null,
        above: null,
        today: TODAY,
        order: over.order ?? 'effective',
        viewAccountId: over.viewAccountId ?? null,
        focus: over.focus ?? null,
        tableFor: onDay(over.table ?? RateTable.fromApplied(ratesOn(DAY))),
        deviceZone: over.deviceZone ?? DEVICE_ZONE,
        now: over.now ?? NOW,
      },
      pinia,
    )
    return wrapper
  }

  /** The amounts on the right, top and ≈ lines, in document order. */
  const amounts = (w: VueWrapper) => w.findAll('[data-cell], [data-approx]').map((x) => x.text())
  /** The row's content, which the PC lays out in the list's grid (the row's Button lies under it). */
  const content = (w: VueWrapper) => w.find('[data-row-content]')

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

  it('TZ-08.4 shows ≈ under non-base cells only, faint, with the rate’s date', () => {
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

  it('TZ-06.2 TZ-06.3 marks an override', () => {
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

  it('TZ-04.3 fades a row that has not happened', () => {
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
    expect(transfer.find('[data-amounts]').classes()).not.toContain('text-gray-500')
    expect(transfer.find('[data-amounts]').classes()).not.toContain('text-green-600')
    expect(transfer.find('[data-cell]').text()).toBe(formatMoney(moved))
    expect(transfer.find('.pi-arrow-right-arrow-left').exists()).toBe(true)
    expect(transfer.text()).toContain('Revolut → Cash')
  })

  it('TZ-02.2 shows the time at the place and names a zone other than the device’s', () => {
    // The list reads the device's zone once and hands it to every row; never this machine's.
    const device = deviceZone() === 'Asia/Almaty' ? 'America/Lima' : 'Asia/Almaty'
    const t = txn({ transaction_at: localMoment(`${DAY}T14:30:00.000+04:00`, 'Asia/Tbilisi') })
    const times = row(t, { deviceZone: device }).findAll('time')
    expect(times).toHaveLength(2)
    for (const time of times) {
      expect(time.text()).toBe(formatTimeOfDay(`${DAY}T14:30:00.000+04:00`))
      expect(time.attributes('title')).toBe('Asia/Tbilisi')
    }
    wrapper!.unmount()

    const here = txn({ transaction_at: localMoment(`${DAY}T14:30:00.000+04:00`, device) })
    for (const time of row(here, { deviceZone: device }).findAll('time')) {
      expect(time.attributes('title')).toBeUndefined()
    }
  })

  it('TXN-10.14 TZ-02.2 a row in a zone picked as "UTC+3" names it "UTC+3" on hover, never Etc/GMT-3', () => {
    const t = txn({ transaction_at: localMoment(`${DAY}T14:30:00.000+03:00`, 'Etc/GMT-3') })
    for (const time of row(t).findAll('time')) expect(time.attributes('title')).toBe('UTC+3')
    wrapper!.unmount()
    for (const time of compact(t).findAll('time')) expect(time.attributes('title')).toBe('UTC+3')
  })

  it('starts line 2 with the time on a phone and gives it a column on the PC', () => {
    const t = txn()
    const w = row(t)
    const times = w.findAll('time')
    expect(times).toHaveLength(2)
    expect(times[0]!.text()).toBe(times[1]!.text())
    expect(times[0]!.attributes('datetime')).toBe(t.transaction_at.local)
    expect(times[1]!.attributes('datetime')).toBe(t.transaction_at.local)
    expect(w.find('[data-line2]').element.contains(times[0]!.element)).toBe(true)
    expect(times[0]!.classes()).toContain('md:hidden')
    expect(times[1]!.classes()).toEqual(expect.arrayContaining(['hidden', 'md:block']))
    expect(times[1]!.attributes('style')).toContain('grid-column: 1')
    for (const time of times) {
      expect(time.classes()).toEqual(expect.arrayContaining(['whitespace-nowrap', 'tabular-nums']))
    }
    // The phone's line 2 reads "17:10 · Kaspi", and a row with nothing else keeps only the time.
    expect(w.find('[data-line2]').text()).toBe(`${times[0]!.text()} · Kaspi`)
    wrapper!.unmount()
    const bare = row(txn({ account_id__from: null, account_id__to: null }), {
      viewAccountId: id('Kaspi'),
    })
    expect(bare.find('[data-line2]').classes()).toContain('md:hidden')
    expect(content(bare).classes()).toContain('md:grid-flow-dense')
  })

  it('a row with a date only shows no time, in full and compact, nor in its Button’s name', () => {
    const t = txn({
      transaction_at: localMoment(`${DAY}T12:00:00.000+04:00`, 'Asia/Tbilisi'),
      transaction_at_source: 'date',
      description__user: 'milk for Ann',
    })
    const w = row(t)
    const times = w.findAll('time')
    expect(times).toHaveLength(2)
    for (const time of times) {
      expect(time.text()).toBe('')
      // The day alone, a valid `datetime` for a date.
      expect(time.attributes('datetime')).toBe(DAY)
    }
    // No dangling separator where the time would be.
    expect(w.find('[data-line2]').text()).toBe('Kaspi')
    expect(w.find('li > button').attributes('aria-label')).toBe('Edit milk for Ann')
    wrapper!.unmount()

    const c = compact(t)
    const first = c.find('[data-row-content]').element.firstElementChild as HTMLElement
    expect(first.tagName).toBe('TIME')
    expect(first.textContent).toBe('')
    expect(c.find('li > button').attributes('aria-label')).toBe('Edit milk for Ann')
  })

  it('stacks the amounts on a phone and places them in their columns on the PC', () => {
    const w = row(txn())
    for (const c of GRID_CLASS.full.split(' ')) expect(content(w).classes()).toContain(c)
    const pairs = w.findAll('[data-pair]')
    expect(pairs).toHaveLength(2)
    expect(pairs.map((p) => (p.element as HTMLElement).style.gridColumn)).toEqual(['4', '5'])
    expect(pairs[0]!.find('[data-paid-label]').exists()).toBe(false)
    const label = pairs[1]!.find('[data-paid-label]')
    expect(label.text()).toBe('paid')
    expect(label.classes()).toContain('md:sr-only')
    expect(label.element.closest('[data-cell]')).toBeNull()
    expect(w.find('[data-amounts]').classes()).toContain('md:contents')
  })

  it('adds the Balance column with one account', () => {
    const balance = moneyAmount(118080, 2, 'KZT')
    const w = row(txn(), { balance, viewAccountId: id('Kaspi') })
    for (const c of GRID_CLASS['full-balance'].split(' ')) expect(content(w).classes()).toContain(c)
    const cell = w.find('[data-balance]')
    expect((cell.element as HTMLElement).style.gridColumn).toBe('6')
    expect(cell.classes()).toContain('whitespace-nowrap')
    expect(cell.text()).toBe(`balance ${formatMoney(balance)}`)
  })

  it('shows the running balance on a phone as the last line of the amounts', () => {
    const balance = moneyAmount(-1260242660, 2, 'KZT')
    const w = row(txn(), { balance, viewAccountId: id('Kaspi') })
    const cell = w.find('[data-balance]')
    expect(cell.classes()).not.toContain('hidden')
    expect(cell.text()).toBe(`balance ${formatMoney(balance)}`)
    expect(cell.text()).toContain('\u2212')
    expect(cell.find('.text-red-600').exists()).toBe(true)
    const line = w.find('[data-balance-line]')
    expect(line.classes()).toContain('md:contents')
    const before = cell.element.previousElementSibling!
    expect(before.parentElement).toBe(line.element)
    expect(before.classList.contains('md:hidden')).toBe(true)
    expect(before.getAttribute('aria-hidden')).toBe('true')
    expect(before.textContent!.trim()).toBe('=')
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
    expect(w.find('[data-line2]').text()).toBe(
      `${formatTimeOfDay(t.transaction_at.local)} · weekly shop · Kaspi`,
    )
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

  it('TXLIST-16.5 keeps a category chip\'s part amount and "+n" in one unbreakable group with the chip', () => {
    seedStores(pinia, [tag('Clothing'), tag('Office')])
    const split = txn({
      account_id__from: id('Revolut'),
      amount__from: moneyAmount(14000, 2, 'EUR'),
      amount__to: moneyAmount(14000, 2, 'EUR'),
      categories: [part('Office', 8000), part('Clothing', 6000)],
    })
    const chips = row(split, { focus: new Set([id('Clothing')]) }).find('[data-chips]')
    const group = chips.find('[data-chip-group]')
    expect(group.exists()).toBe(true)
    expect(group.find('[data-tag-chip]').exists()).toBe(true)
    expect(group.find('[data-part]').exists()).toBe(true)
    expect(group.find('[data-extra]').exists()).toBe(true)
    // One flex item that never breaks inside: the amount and "+1" cannot wrap onto a line of their own.
    expect(group.classes()).toEqual(expect.arrayContaining(['flex-nowrap', 'max-w-full']))
  })

  it('TXLIST-16.6 keeps the " › " after a chip\'s parents out of the part that is ellipsised', () => {
    seedStores(pinia, [tag('Food'), tag('Groceries', { parent_id: id('Food') })])
    const chip = row(txn({ categories: [part('Groceries', 1000000)] })).find('[data-tag-chip]')
    const path = chip.find('[data-parents-path]')
    const sep = chip.find('[data-parents-sep]')
    expect(path.text()).toBe('Food')
    expect(path.classes()).toContain('md:truncate')
    expect(sep.element.textContent).toBe(' › ')
    expect(sep.classes()).toEqual(expect.arrayContaining(['md:shrink-0', 'md:whitespace-pre']))
    expect(sep.classes()).not.toContain('md:truncate')
    expect(chip.find('[data-parents]').element.textContent).toBe('Food › ')
  })

  it("shows a category's own name, with its parents lighter on the PC and the full path on hover", () => {
    seedStores(pinia, [tag('Food'), tag('Groceries', { parent_id: id('Food') })])
    const w = row(txn({ categories: [part('Groceries', 1000000)] }))
    const chip = w.find('[data-tag-chip]')
    expect(chip.text()).toBe('category: Food › Groceries')
    expect(chip.attributes('title')).toBe('Food › Groceries')
    const parents = chip.find('[data-parents]')
    expect(parents.element.textContent).toBe('Food › ')
    expect(parents.classes()).toContain('sr-only')
    expect(parents.classes()).toContain('md:not-sr-only')
    expect(chip.find('[data-label]').text()).toBe('Groceries')
  })

  it('keeps the override marker on line 2, after the phone time', () => {
    const t = txn({
      transaction_at: localMoment('2026-10-28T09:00:00.000+04:00', 'Asia/Tbilisi'),
      date_override: localMoment('2026-11-01T00:00:00.000+04:00', 'Asia/Tbilisi'),
    })
    const line = row(t).find('[data-line2]')
    const marker = line.find('[data-override]')
    expect(marker.exists()).toBe(true)
    const kids = Array.from(line.element.children)
    expect(kids.indexOf(line.find('time').element)).toBe(0)
    expect(kids.indexOf(marker.element)).toBeGreaterThan(0)
  })

  it('gives the time its own column and the row a 44 px height on a phone', () => {
    const t = txn()
    const li = compact(t).find('li')
    const first = li.find('[data-row-content]').element.firstElementChild as HTMLElement
    expect(first.tagName).toBe('TIME')
    expect(first.textContent).toBe(formatTimeOfDay(t.transaction_at.local))
    expect(first.classList).toContain('whitespace-nowrap')
    expect(first.classList).toContain('w-[var(--txn-time,4.5rem)]')
    expect(first.getAttribute('title')).toBe('Asia/Tbilisi')
    expect(li.classes()).toEqual(expect.arrayContaining(['min-h-11', 'md:min-h-0']))
  })

  it('lays a PC compact row out in columns', () => {
    seedStores(pinia, [tag('Groceries')])
    const w = compact(txn())
    for (const c of GRID_CLASS.compact.split(' ')) expect(content(w).classes()).toContain(c)
    const at = (selector: string) => (w.find(selector).element as HTMLElement).style.gridColumn
    expect(at('time')).toBe('1')
    expect(at('[data-wide-text]')).toBe('2')
    expect(at('[data-tags]')).toBe('3')
    expect(at('[data-account]')).toBe('4')
    expect(at('[data-amounts]')).toBe('5')
    expect(at('[data-base]')).toBe('6')
    expect(w.find('[data-tags] [data-tag-chip]').text()).toBe('category: Groceries')
    expect(w.find('[data-account]').text()).toBe('Kaspi')
    const base = w.find('[data-base]')
    expect(base.text()).toContain(`≈ ${eur(23.4)}`)
    expect(base.classes()).toEqual(expect.arrayContaining(DERIVED_CLASS.split(' ')))
    expect(base.attributes('title')).toBe(`at the rate of ${short(DAY)}`)
    expect(w.find('[data-tags]').classes()).toEqual(expect.arrayContaining(['hidden', 'md:flex']))
    for (const sel of ['[data-account]', '[data-base]'])
      expect(w.find(sel).classes()).toEqual(expect.arrayContaining(['hidden', 'md:block']))
    wrapper!.unmount()

    // One account: no account cell, the balance in the last column.
    const balance = moneyAmount(118080, 2, 'KZT')
    const one = compact(txn(), { balance, viewAccountId: id('Kaspi') })
    for (const c of GRID_CLASS['compact-balance'].split(' '))
      expect(content(one).classes()).toContain(c)
    expect(one.find('[data-account]').exists()).toBe(false)
    expect((one.find('[data-balance]').element as HTMLElement).style.gridColumn).toBe('6')
    expect(one.find('[data-balance]').classes()).toContain('whitespace-nowrap')
  })

  it('names the account the amount belongs to, and leaves the ≈ cell empty when in base', () => {
    const income = euros('pay', 5000, {
      account_id__from: null,
      account_id__to: id('Revolut'),
      categories: [part('Salary', 5000)],
    })
    const w = compact(income)
    expect(w.find('[data-account]').text()).toBe('Revolut')
    expect(w.find('[data-base]').text()).toBe('')
    expect(w.find('[data-base]').attributes('title')).toBeUndefined()
  })

  it('leads the PC tags column with the filtered category', () => {
    seedStores(pinia, [tag('Clothing'), tag('Office')])
    const split = txn({
      account_id__from: id('Revolut'),
      amount__from: moneyAmount(14000, 2, 'EUR'),
      amount__to: moneyAmount(14000, 2, 'EUR'),
      categories: [part('Office', 8000), part('Clothing', 6000)],
    })
    const w = compact(split, { focus: new Set([id('Clothing')]) })
    const tags = w.find('[data-tags]')
    expect(tags.find('[data-tag-chip]').text()).toBe('category: Clothing')
    expect(tags.find('[data-part]').text()).toBe(formatMoney(moneyAmount(6000, 2, 'EUR')))
    expect(tags.find('[data-extra]').text()).toBe('+1')
    // A chip stays on one line and shortens its parents first.
    const chip = tags.find('[data-tag-chip]')
    expect(chip.classes()).toEqual(expect.arrayContaining(['whitespace-nowrap', 'max-w-full']))
    // The phone's compact text ignores the filter.
    expect(w.find('[data-text]').text()).toBe('Office +1')
  })

  it('shows the running balance with its name, in the row and in compact', () => {
    const balance = moneyAmount(118080, 2, 'KZT')
    const full = row(txn(), { balance, viewAccountId: id('Kaspi') }).find('[data-balance]')
    expect(full.text()).toBe(`balance ${formatMoney(balance)}`)
    expect(full.classes()).not.toContain('sm:block')
    wrapper!.unmount()

    const small = compact(txn(), { balance }).find('[data-balance]')
    expect(small.text()).toBe(`balance ${formatMoney(balance)}`)
    expect(small.classes()).not.toContain('hidden')
    wrapper!.unmount()

    expect(row(txn()).find('[data-balance]').exists()).toBe(false)
  })

  it('lets a balance too long for its column grow it, never spilling out of it', () => {
    // −12,602,426.60₸ is wider than the column's usual 7rem at text-sm: the track is
    // minmax(7rem, max-content) and the cell never wraps.
    const balance = moneyAmount(-1260242660, 2, 'KZT')
    const column = row(txn(), { balance, viewAccountId: id('Kaspi') }).find('[data-balance]')
    expect(column.classes()).toContain('whitespace-nowrap')
    expect(column.classes().some((c) => /^(w|min-w)-/.test(c))).toBe(false)
    expect(GRID_CLASS['full-balance']).toContain('minmax(7rem,max-content)')
    wrapper!.unmount()

    const small = compact(txn(), { balance }).find('[data-balance]')
    expect(small.classes()).toEqual(expect.arrayContaining(['min-w-28', 'shrink-0']))
  })

  it('APP-06.7 a hidden running balance shows no "= " until it is revealed', async () => {
    const balance = moneyAmount(118080, 2, 'KZT')
    const eq = (w: VueWrapper) => w.find('[data-balance-line] .md\\:hidden[aria-hidden]').exists()
    const w = row(txn(), { balance, viewAccountId: id('Kaspi') })
    expect(eq(w)).toBe(true)
    wrapper!.unmount()
    useLayoutStore(pinia).hideAmounts = true
    const hidden = row(txn(), { balance, viewAccountId: id('Kaspi') })
    expect(eq(hidden)).toBe(false)
    await hidden.find('[data-balance] button').trigger('click')
    expect(eq(hidden)).toBe(true)
  })

  it('hides every amount with Hide amounts on', () => {
    useLayoutStore(pinia).hideAmounts = true
    const balance = moneyAmount(118080, 2, 'KZT')
    const w = row(txn(), { balance, viewAccountId: id('Kaspi') })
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
    // The amount, its ≈ base (PC column) and the balance.
    expect(c.findAll(HIDDEN)).toHaveLength(3)
    expect(c.html()).not.toContain(formatMoney(balance))
    expect(c.html()).not.toContain(eur(23.4))
  })

  it('shows the place, else the description, on line 1 of an expense without a merchant', () => {
    seedStores(pinia, [tag('Groceries')])
    const w = row(txn({ description__user: 'milk for Ann' }))
    expect(w.find('[data-title]').text()).toBe('milk for Ann')
    expect(w.find('[data-line2]').text()).toBe(
      `${formatTimeOfDay(txn().transaction_at.local)} · Kaspi`,
    )
    wrapper!.unmount()

    // One account shown: line 2 leaves it out, keeping the phone's time.
    const one = row(txn({ description__user: 'milk for Ann' }), { viewAccountId: id('Kaspi') })
    const line = one.find('[data-line2]')
    expect(line.text()).toBe(formatTimeOfDay(txn().transaction_at.local))
    expect(line.classes()).toContain('md:hidden')
  })

  it("the content stacks above the row's Button and keeps its pointer events", () => {
    const t = txn({ description__user: 'milk for Ann' })
    for (const mountRow of [row, compact]) {
      const li = mountRow(t).find('li').element
      const [overlay, content] = [...li.children] as HTMLElement[]
      // The Button comes first and fills the row, with no z-index of its own…
      expect(li.children).toHaveLength(2)
      expect(li.classList).toContain('relative')
      expect(overlay!.tagName).toBe('BUTTON')
      expect(overlay!.getAttribute('aria-label')).toBe(
        `Edit milk for Ann, ${formatTimeOfDay(t.transaction_at.local)}`,
      )
      expect([...overlay!.classList]).toEqual(expect.arrayContaining(['absolute!', 'inset-0']))
      expect([...overlay!.classList].some((c) => /(^|:)-?z-/.test(c))).toBe(false)
      expect(overlay!.children).toHaveLength(0)
      // …so the content, a wrapper of its own stacked above it (jsdom has no stacking: the
      // classes say it), keeps the pointer: hover titles and Hide amounts' button work.
      expect(content!.hasAttribute('data-row-content')).toBe(true)
      expect([...content!.classList]).toEqual(expect.arrayContaining(['relative', 'z-[1]']))
      for (const el of [content!, ...content!.querySelectorAll('*')]) {
        expect(el.classList).not.toContain('pointer-events-none')
      }
      wrapper!.unmount()
    }
  })

  it('opens from a click on its content or its Button, not from an amount revealed in it', async () => {
    useLayoutStore(pinia).hideAmounts = true
    const t = txn()
    for (const mountRow of [row, compact]) {
      const w = mountRow(t)
      await w.find('[data-row-content] time').trigger('click')
      // Enter and Space press a native button: a click (a browser check covers the keys).
      ;(w.find('[data-row-button]').element as HTMLButtonElement).click()
      expect(w.emitted('open')).toEqual([[t.id], [t.id]])
      const hidden = w.findAll(HIDDEN).length
      await w.find(HIDDEN).trigger('click')
      expect(w.findAll(HIDDEN).length).toBeLessThan(hidden)
      expect(w.emitted('open')).toHaveLength(2)
      wrapper!.unmount()
    }
  })

  it('does not open when a drag ends with text selected in it', () => {
    const t = txn({ description__user: 'milk for Ann' })
    const elsewhere = document.createElement('p')
    elsewhere.textContent = 'another row'
    document.body.append(elsewhere)
    const select = (node: Node) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      document.getSelection()!.removeAllRanges()
      document.getSelection()!.addRange(range)
    }
    for (const mountRow of [row, compact]) {
      const w = mountRow(t)
      // Selection needs the row in the document.
      document.body.append(w.element)
      const time = w.element.querySelector('time')!
      select(time)
      time.click()
      expect(w.emitted('open')).toBeUndefined()
      // A selection outside the row is no reason not to open it; nor is a caret.
      select(elsewhere)
      time.click()
      document.getSelection()!.collapse(time, 0)
      time.click()
      expect(w.emitted('open')).toEqual([[t.id], [t.id]])
      document.getSelection()!.removeAllRanges()
      w.element.remove()
      wrapper!.unmount()
    }
    elsewhere.remove()
  })

  it('TXLIST-17.6 a double-click does not open the row; a lone mouse click opens after a wait, a tap at once', async () => {
    vi.useFakeTimers()
    try {
      const t = txn()
      for (const mountRow of [row, compact]) {
        const w = mountRow(t)
        const time = w.find('[data-row-content] time')
        const click = (detail: number) =>
          time.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
        // A mouse click (detail 1) waits for a possible second click.
        click(1)
        expect(w.emitted('open')).toBeUndefined()
        await vi.advanceTimersByTimeAsync(400)
        expect(w.emitted('open')).toEqual([[t.id]])
        // A double-click: both clicks, then nothing opens.
        click(1)
        click(2)
        await vi.advanceTimersByTimeAsync(400)
        expect(w.emitted('open')).toHaveLength(1)
        // A tap opens at once.
        const tap = new MouseEvent('click', { bubbles: true, detail: 1 })
        Object.defineProperty(tap, 'pointerType', { value: 'touch' })
        time.element.dispatchEvent(tap)
        expect(w.emitted('open')).toHaveLength(2)
        wrapper!.unmount()
      }
    } finally {
      vi.useRealTimers()
    }
  })

  it('TZ-08.1 looks up the rates of the day it happened, not its override', () => {
    const asked: string[] = []
    const t = txn({ date_override: localMoment('2026-11-01T00:00:00.000+04:00', 'Asia/Tbilisi') })
    wrapper = mountWith(
      TransactionRow,
      {
        transaction: t,
        balance: null,
        above: null,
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

  it('draws guessed parts faint with their source', () => {
    seedStores(pinia, [
      tag('Food'),
      tag('Groceries', { parent_id: id('Food') }),
      tag('Lidl', { kind: 'merchant' }),
    ])
    const t = txn({ merchant_id: id('Lidl'), categories: [part('Groceries', 1000000)] })
    const guessed = { title: 'merchant name Lidl', category: 'from 4 earlier LIDL lines' }
    const props = {
      transaction: t,
      balance: null,
      above: null,
      today: TODAY,
      order: 'effective' as const,
      viewAccountId: null,
      focus: null,
      tableFor: onDay(RateTable.fromApplied(ratesOn(DAY))),
      now: NOW,
      deviceZone: DEVICE_ZONE,
    }
    const faint = (el: {
      classes: () => string[]
      attributes: (k: string) => string | undefined
    }) => ({
      faint: el.classes().includes(DERIVED_CLASS),
      title: el.attributes('title'),
    })

    // The full row: its title and its category chip.
    wrapper = mountWith(TransactionRow, { ...props, guessed }, pinia)
    expect(faint(wrapper.find('[data-title]'))).toEqual({
      faint: true,
      title: 'merchant name Lidl',
    })
    expect(faint(wrapper.find('[data-tag-chip]'))).toEqual({
      faint: true,
      title: 'from 4 earlier LIDL lines',
    })
    wrapper.unmount()

    // The compact row: its PC title and chip, and the phone's text, part by part.
    wrapper = mountWith(TransactionRowCompact, { ...props, guessed }, pinia)
    expect(faint(wrapper.find('[data-wide-title]'))).toEqual({
      faint: true,
      title: 'merchant name Lidl',
    })
    expect(faint(wrapper.find('[data-tags] [data-tag-chip]'))).toEqual({
      faint: true,
      title: 'from 4 earlier LIDL lines',
    })
    const phoneParts = wrapper.findAll('[data-text] [data-guessed]')
    expect(phoneParts.map((p) => [p.text(), p.attributes('title')])).toEqual([
      ['Lidl', 'merchant name Lidl'],
      ['Groceries', 'from 4 earlier LIDL lines'],
    ])
    wrapper.unmount()

    // Only what is guessed: a typed title stays as it is.
    wrapper = mountWith(
      TransactionRow,
      { ...props, guessed: { title: null, category: 'rule: x' } },
      pinia,
    )
    expect(faint(wrapper.find('[data-title]'))).toEqual({ faint: false, title: undefined })
    expect(faint(wrapper.find('[data-tag-chip]')).faint).toBe(true)
    wrapper.unmount()

    // With none, the row is as it always was.
    wrapper = mountWith(TransactionRow, props, pinia)
    expect(faint(wrapper.find('[data-title]'))).toEqual({ faint: false, title: undefined })
    expect(faint(wrapper.find('[data-tag-chip]'))).toEqual({
      faint: false,
      title: 'Food › Groceries',
    })
  })
})
