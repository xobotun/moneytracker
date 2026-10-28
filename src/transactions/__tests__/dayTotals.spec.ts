import { describe, it, expect } from 'vitest'
import { asShortId } from '@/db/shortId'
import { moneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import { asUuid } from '@/db/uuid'
import type { AppliedRate, CategoryPart, Transaction } from '@/db/types'
import { RateTable } from '@/money/rates'
import { dayTotals, toBase } from '../dayTotals'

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

  it('converts the account side at the date the transaction happened, not its override', () => {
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
