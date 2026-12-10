import { describe, it, expect } from 'vitest'
import { asShortId } from '@/db/shortId'
import { moneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import { asUuid } from '@/db/uuid'
import type { AppliedRate, CategoryPart, Transaction } from '@/db/types'
import { RateTable } from '@/money/rates'
import { accountDayFlow, dayTotals, toBase } from '../dayTotals'

const id = asShortId
const AT = new Date('2026-10-26T00:00:00.000Z')

function applied(date: string, a: string, b: string, rate: number): AppliedRate {
  return {
    id: asUuid(`${date}-${a}-${b}`),
    date,
    currency_a: a,
    currency_b: b,
    rate,
    provider: 'test',
    via: null,
    reference_date: date,
    created_at_utc: AT,
    updated_at_utc: AT,
    deleted_at_utc: null,
  }
}

// 1 GEL = 0.30 EUR on the 28th, 0.40 EUR on the 1st
const tables: Record<string, RateTable> = {
  '2026-10-28': RateTable.fromApplied([applied('2026-10-28', 'EUR', 'GEL', 1 / 0.3)]),
  '2026-11-01': RateTable.fromApplied([applied('2026-11-01', 'EUR', 'GEL', 1 / 0.4)]),
}
const tableFor = (day: string) => tables[day] ?? RateTable.empty

const part = (category: string, from: number, to = from, cur = 'EUR'): CategoryPart => ({
  category_id: id(category),
  amount__from: moneyAmount(from, 2, cur),
  amount__to: moneyAmount(to, 2, cur),
})

/** An expense from a GEL account of 10.00 GEL (= 3.00 EUR at the rate) by default. */
function txn(over: Partial<Transaction> = {}): Transaction {
  return {
    id: asUuid('tx'),
    account_id__from: id('Bank'),
    account_id__to: null,
    amount__from: moneyAmount(1000, 2, 'GEL'),
    amount__to: moneyAmount(1000, 2, 'GEL'),
    transaction_at: localMoment('2026-10-28T14:30:00.000+04:00', 'Asia/Tbilisi'),
    transaction_at_source: null,
    date_override: null,
    tags: [],
    categories: [part('Food', 1000, 1000, 'GEL')],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: AT,
    updated_at_utc: AT,
    deleted_at_utc: null,
    ...over,
  }
}

describe('toBase', () => {
  it('is exact when already in the base currency, converted otherwise, null without a rate', () => {
    expect(toBase(moneyAmount(1234, 2, 'EUR'), 'EUR', RateTable.empty)).toBe(12.34)
    expect(toBase(moneyAmount(1000, 2, 'GEL'), 'EUR', tables['2026-10-28']!)).toBeCloseTo(3)
    expect(toBase(moneyAmount(1000, 2, 'GEL'), 'EUR', RateTable.empty)).toBeNull()
  })
})

describe('dayTotals', () => {
  it('uses the base side exactly', () => {
    const t = txn({ amount__to: moneyAmount(299, 2, 'EUR') })
    const { spent, earned } = dayTotals([t], 'EUR', tableFor, null)
    expect(earned).toBeNull()
    expect(spent!.native).toEqual(moneyAmount(299, 2, 'EUR'))
    expect(spent!.base).toBeNull()
  })

  it('TZ-06.2 TZ-08.1 converts the account side at the date the transaction happened, not its override', () => {
    const t = txn({ date_override: localMoment('2026-11-01T00:00:00.000+04:00', 'Asia/Tbilisi') })
    const { spent } = dayTotals([t], 'EUR', tableFor, null)
    expect(spent!.native).toEqual(moneyAmount(1000, 2, 'GEL'))
    expect(spent!.base!.value).toBeCloseTo(3)
    expect(spent!.relation).toBe('≈')
  })

  it('takes the account side of an income, and adds incomes apart from expenses', () => {
    const income = txn({
      account_id__from: null,
      account_id__to: id('Bank'),
      amount__from: moneyAmount(500, 2, 'USD'),
      amount__to: moneyAmount(2000, 2, 'GEL'),
    })
    const { spent, earned } = dayTotals([income], 'EUR', tableFor, null)
    expect(spent).toBeNull()
    expect(earned!.native).toEqual(moneyAmount(2000, 2, 'GEL'))
    expect(earned!.base!.value).toBeCloseTo(6)
  })

  it('leaves transfers out', () => {
    const transfer = txn({ account_id__to: id('Other') })
    expect(dayTotals([transfer], 'EUR', tableFor, null)).toEqual({ spent: null, earned: null })
  })

  it('counts only the focused parts of a split', () => {
    const t = txn({
      amount__from: moneyAmount(14000, 2, 'EUR'),
      amount__to: moneyAmount(14000, 2, 'EUR'),
      categories: [part('Clothing', 6000), part('Gifts', 8000)],
    })
    const { spent } = dayTotals([t], 'EUR', tableFor, new Set([id('Clothing')]))
    expect(spent!.native).toEqual(moneyAmount(6000, 2, 'EUR'))
    expect(dayTotals([t], 'EUR', tableFor, new Set([id('Nothing')])).spent).toBeNull()
  })

  it('bounds a day with an amount that cannot be converted', () => {
    const eur = txn({
      account_id__from: id('Eur'),
      amount__from: moneyAmount(1000, 2, 'EUR'),
      amount__to: moneyAmount(1000, 2, 'EUR'),
    })
    const btc = txn({
      account_id__from: id('Btc'),
      amount__from: moneyAmount(1, 8, 'BTC'),
      amount__to: moneyAmount(1, 8, 'BTC'),
    })
    const { spent } = dayTotals([eur, btc], 'EUR', tableFor, null)
    expect(spent!.relation).toBe('≥')
    expect(spent!.missingRates).toEqual(['BTC'])
    expect(spent!.base).toEqual({ value: 10, currency: 'EUR' })
  })
})

describe('accountDayFlow', () => {
  const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
  const row = (out: boolean | null, cents: number, over: Partial<Transaction> = {}): Transaction =>
    txn({
      account_id__from: out === false ? null : id('Revolut'),
      account_id__to: out === true ? null : id('Revolut'),
      amount__from: eur(cents),
      amount__to: eur(cents),
      categories: [part('Food', cents, cents, 'EUR')],
      ...over,
    })

  it('adds up one account’s money out and in, transfers included', () => {
    const rows = [
      row(true, 1437),
      row(false, 226300),
      // Out of Revolut into Cash, and Cash into Revolut.
      row(null, 20000, { account_id__to: id('Cash') }),
      row(null, 5000, { account_id__from: id('Cash') }),
    ]
    expect(accountDayFlow(rows, id('Revolut'), 'EUR', null)).toEqual({
      outgoing: eur(21437),
      incoming: eur(231300),
    })
  })

  it('skips a leg in another currency and a direction with nothing', () => {
    const gel = moneyAmount(1000, 2, 'GEL')
    const rows = [row(true, 500), row(true, 1000, { amount__from: gel, amount__to: gel })]
    expect(accountDayFlow(rows, id('Revolut'), 'EUR', null)).toEqual({
      outgoing: eur(500),
      incoming: null,
    })
    expect(accountDayFlow([], id('Revolut'), 'EUR', null)).toEqual({
      outgoing: null,
      incoming: null,
    })
  })

  it('counts only the focused parts of a split', () => {
    const split = row(true, 3000, {
      categories: [part('Food', 1000), part('Fun', 2000)],
    })
    expect(accountDayFlow([split], id('Revolut'), 'EUR', new Set([id('Fun')]))).toEqual({
      outgoing: eur(2000),
      incoming: null,
    })
  })
})
