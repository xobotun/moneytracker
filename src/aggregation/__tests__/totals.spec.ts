import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { totalOf } from '../totals'
import { amt } from './fixtures'

describe('totalOf', () => {
  it('adds amounts in the budget currency exactly', () =>
    expect(
      totalOf([amt(60, 'EUR', 1), amt(80, 'EUR', 1), amt(20, 'EUR', -1), amt(5, 'EUR', 0)], 'EUR'),
    ).toEqual({
      value: 120,
      exact: moneyAmount(12000, 2, 'EUR'),
      relation: '≈',
      missing_rates: [],
    }))

  it('converts amounts in other currencies, approximately', () =>
    expect(totalOf([amt(100, 'EUR', 1), amt(30, 'GEL', -1, -10)], 'EUR')).toEqual({
      value: 90,
      exact: null,
      relation: '≈',
      missing_rates: [],
    }))

  it('converts amounts all in one other currency, without an exact sum in the budget’s', () =>
    expect(totalOf([amt(30, 'GEL', 1, 10), amt(15, 'GEL', 1, 5)], 'EUR')).toEqual({
      value: 15,
      exact: null,
      relation: '≈',
      missing_rates: [],
    }))

  it('a missing rate gives a lower bound naming the currency', () =>
    expect(totalOf([amt(100, 'EUR', 1), amt(52000, 'KZT', 1, null)], 'EUR')).toEqual({
      value: 100,
      exact: null,
      relation: '≥',
      missing_rates: ['KZT'],
    }))

  it('a missing rate on a refund gives an upper bound', () =>
    expect(totalOf([amt(100, 'EUR', 1), amt(5200, 'KZT', -1, null)], 'EUR')).toEqual({
      value: 100,
      exact: null,
      relation: '≤',
      missing_rates: ['KZT'],
    }))

  it('gives no number when the left-out amounts have both signs', () =>
    expect(
      totalOf([amt(100, 'EUR', 1), amt(52000, 'KZT', 1, null), amt(1000, 'KZT', -1, null)], 'EUR'),
    ).toEqual({ value: null, exact: null, relation: '≈', missing_rates: ['KZT'] }))

  it('gives no number when no amount could be converted', () =>
    expect(totalOf([amt(52000, 'KZT', 1, null)], 'EUR')).toEqual({
      value: null,
      exact: null,
      relation: '≈',
      missing_rates: ['KZT'],
    }))

  it('leaves out an amount that is listed but not counted, rate or not', () =>
    expect(totalOf([amt(100, 'EUR', 1), amt(52000, 'KZT', 0, 0)], 'EUR')).toEqual({
      value: 100,
      exact: moneyAmount(10000, 2, 'EUR'),
      relation: '≈',
      missing_rates: [],
    }))

  it('is zero for nothing', () =>
    expect(totalOf([], 'EUR')).toEqual({
      value: 0,
      exact: moneyAmount(0, 2, 'EUR'),
      relation: '≈',
      missing_rates: [],
    }))
})
