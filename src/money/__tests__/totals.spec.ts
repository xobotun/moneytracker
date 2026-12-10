import { describe, it, expect } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asUuid } from '@/db/uuid'
import type { AppliedRate } from '@/db/types'
import { RateTable } from '../rates'
import { balanceView, sumConverted, totalView } from '../totals'

function applied(currency_a: string, currency_b: string, rate: number): AppliedRate {
  return {
    id: asUuid(`${currency_a}-${currency_b}`),
    date: '2026-10-24',
    currency_a,
    currency_b,
    rate,
    provider: 'test',
    via: null,
    reference_date: '2026-10-24',
    created_at_utc: new Date(),
    updated_at_utc: new Date(),
    deleted_at_utc: null,
  }
}

const rates = RateTable.fromApplied([applied('EUR', 'USD', 2), applied('EUR', 'RUB', 100)])

describe('balanceView (one balance)', () => {
  it('shows only the native amount in the base currency', () => {
    expect(balanceView(moneyAmount(1250, 2, 'EUR'), 'EUR', rates)).toEqual({
      native: moneyAmount(1250, 2, 'EUR'),
      base: null,
      relation: '≈',
      missingRates: [],
    })
  })

  it('adds the converted amount for another currency', () => {
    const view = balanceView(moneyAmount(1000, 2, 'USD'), 'EUR', rates)
    expect(view.native).toEqual(moneyAmount(1000, 2, 'USD'))
    expect(view.base!.currency).toBe('EUR')
    expect(view.base!.value).toBeCloseTo(5)
    expect(view.missingRates).toEqual([])
  })

  it('names the currency when there is no rate', () => {
    expect(balanceView(moneyAmount(1, 8, 'BTC'), 'EUR', rates)).toEqual({
      native: moneyAmount(1, 8, 'BTC'),
      base: null,
      relation: '≈',
      missingRates: ['BTC'],
    })
  })
})

describe('totalView (a group, or the whole page)', () => {
  it('is nothing for no balances', () => {
    expect(totalView([], 'EUR', rates)).toBeNull()
  })

  it('sums one currency exactly, natively', () => {
    const view = totalView([moneyAmount(15, 1, 'EUR'), moneyAmount(25, 2, 'EUR')], 'EUR', rates)!
    expect(view).toEqual({
      native: moneyAmount(175, 2, 'EUR'),
      base: null,
      relation: '≈',
      missingRates: [],
    })
  })

  it('adds the base amount when the one currency is another', () => {
    const view = totalView([moneyAmount(300, 2, 'USD'), moneyAmount(100, 2, 'USD')], 'EUR', rates)!
    expect(view.native).toEqual(moneyAmount(400, 2, 'USD'))
    expect(view.base!.value).toBeCloseTo(2)
  })

  it('ACCT-01.3 shows only the base amount for mixed currencies', () => {
    const view = totalView(
      [moneyAmount(1000, 2, 'EUR'), moneyAmount(1000, 2, 'USD')],
      'EUR',
      rates,
    )!
    expect(view.native).toBeNull()
    expect(view.base!.currency).toBe('EUR')
    expect(view.base!.value).toBeCloseTo(15)
  })

  describe('mixed currencies with a missing rate', () => {
    const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
    const btc = (sats: number) => moneyAmount(sats, 8, 'BTC')
    const aed = (fils: number) => moneyAmount(fils, 2, 'AED')

    it('ACCT-01.5 gives a lower bound (≥) when the left-out balances are positive', () => {
      const view = totalView([eur(1000), btc(1), aed(500)], 'EUR', rates)!
      expect(view.native).toBeNull()
      expect(view.base).toEqual({ value: 10, currency: 'EUR' })
      expect(view.relation).toBe('≥')
      expect(view.missingRates).toEqual(['BTC', 'AED'])
    })

    it('gives an upper bound (≤) when the left-out balances are negative', () => {
      const view = totalView([eur(1000), aed(-500)], 'EUR', rates)!
      expect(view.base).toEqual({ value: 10, currency: 'EUR' })
      expect(view.relation).toBe('≤')
    })

    it('gives no amount when the left-out balances have both signs', () => {
      const view = totalView([eur(1000), aed(-500), btc(1)], 'EUR', rates)!
      expect(view.base).toBeNull()
      expect(view.missingRates).toEqual(['AED', 'BTC'])
    })

    it('stays ≈ when every left-out balance is zero', () => {
      const view = totalView([eur(1000), aed(0)], 'EUR', rates)!
      expect(view.base).toEqual({ value: 10, currency: 'EUR' })
      expect(view.relation).toBe('≈')
      expect(view.missingRates).toEqual(['AED'])
    })
  })
})

describe('sumConverted', () => {
  const entry = (m: MoneyAmount, inBase: number | null) => ({ amount: m, inBase })

  it('bounds like totalView', () => {
    const view = sumConverted(
      [
        entry(moneyAmount(1000, 2, 'EUR'), 10),
        entry(moneyAmount(1, 8, 'BTC'), null),
        entry(moneyAmount(500, 2, 'AED'), null),
      ],
      'EUR',
    )
    expect(view).toEqual({
      native: null,
      base: { value: 10, currency: 'EUR' },
      relation: '≥',
      missingRates: ['BTC', 'AED'],
    })
  })

  it('gives no amount when the left-out ones have both signs', () => {
    const view = sumConverted(
      [entry(moneyAmount(1, 8, 'BTC'), null), entry(moneyAmount(-500, 2, 'AED'), null)],
      'EUR',
    )
    expect(view.base).toBeNull()
    expect(view.missingRates).toEqual(['BTC', 'AED'])
  })
})
