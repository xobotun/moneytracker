import { describe, expect, it } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { RateTable } from '@/money/rates'
import { countingDate, countPart } from '../amounts'
import {
  applied,
  EUR_CTX,
  GEL_CTX,
  gel,
  id,
  income,
  INCOME,
  kaspiForGel,
  OPTIONS,
  part,
  tables,
  transfer,
  tx,
} from './fixtures'

describe('countingDate', () => {
  it('TZ-02.1 TZ-07.1 TZ-07.3 counts by the override date unless told otherwise, never by _utc', () => {
    const t = tx({
      transaction_at: localMoment('2025-11-01T00:30:00.000+04:00', 'Asia/Tbilisi'),
      date_override: localMoment('2025-12-01T00:30:00.000+04:00', 'Asia/Tbilisi'),
    })
    expect(countingDate(t, 'accounted')).toBe('2025-12-01')
    expect(countingDate(t, 'happened')).toBe('2025-11-01')
  })

  it('counts by the day it happened when there is no override', () =>
    expect(countingDate(tx({}), 'accounted')).toBe('2025-11-10'))
})

describe('countPart', () => {
  it("TZ-07.1 TZ-07.5 TZ-08.1 counts an overridden row in its override's period at the rate of the day it happened", () => {
    const t = tx({
      account_id__from: id('gel-card'),
      amount__from: gel(30),
      amount__to: gel(30),
      categories: [part('Groceries', 3000, 'GEL')],
      transaction_at: localMoment('2025-10-31T20:00:00.000+04:00', 'Asia/Tbilisi'),
      date_override: localMoment('2025-11-01T12:00:00.000+04:00', 'Asia/Tbilisi'),
    })
    const c = countPart(t, 0, 'spending', new Set(), OPTIONS, {
      currency: 'EUR',
      isIncomeCategory: (i) => INCOME.has(i),
      rateFor: tables({
        '2025-10-31': [applied('2025-10-31', 'EUR', 'GEL', 3)],
        '2025-11-01': [applied('2025-11-01', 'EUR', 'GEL', 4)],
      }),
    })
    expect(c).toMatchObject({
      transaction_id: t.id,
      part: 0,
      counting_date: '2025-11-01',
      happened_on: '2025-10-31',
      role: 'expense',
      sign: 1,
      amount: gel(30),
      converted: 10,
    })
  })

  it('TZ-07.3 counts by the day it happened when told so', () => {
    const t = tx({ date_override: localMoment('2025-12-01T12:00:00.000+01:00', 'Europe/Berlin') })
    const options = { ...OPTIONS, date: 'happened' as const }
    expect(countPart(t, 0, 'spending', new Set(), options, EUR_CTX)!.counting_date).toBe(
      '2025-11-10',
    )
  })

  it('counts each part of a split with its own amount', () => {
    const t = tx({ categories: [part('Groceries', 600), part('Office', 400)] })
    expect(countPart(t, 1, 'spending', new Set(), OPTIONS, EUR_CTX)).toMatchObject({
      part: 1,
      amount: moneyAmount(400, 2, 'EUR'),
      converted: 4,
    })
  })

  it('leaves a salary on the joint account out of a spending budget', () =>
    expect(
      countPart(income('joint', 'Salary', 3000_00), 0, 'spending', new Set(), OPTIONS, EUR_CTX),
    ).toMatchObject({ role: 'earnings_ignored', sign: 0, converted: 0 }))

  it('subtracts a REWE refund, or ignores it when told', () => {
    expect(
      countPart(income('card', 'Groceries', 1250), 0, 'spending', new Set(), OPTIONS, EUR_CTX),
    ).toMatchObject({
      role: 'refund',
      sign: -1,
      amount: moneyAmount(1250, 2, 'EUR'),
      converted: -12.5,
    })
    expect(
      countPart(
        income('card', 'Groceries', 1250),
        0,
        'spending',
        new Set(),
        { ...OPTIONS, refunds: 'ignore' },
        EUR_CTX,
      ),
    ).toMatchObject({ role: 'refund_ignored', sign: 0, converted: 0 })
  })

  it('counts earnings and what was paid back in an income budget', () => {
    expect(
      countPart(income('joint', 'Salary', 3000_00), 0, 'income', new Set(), OPTIONS, EUR_CTX),
    ).toMatchObject({ role: 'earnings', sign: 1, converted: 3000 })
    expect(
      countPart(
        tx({ categories: [part('Salary', 1000)] }),
        0,
        'income',
        new Set(),
        OPTIONS,
        EUR_CTX,
      ),
    ).toMatchObject({ role: 'paid_back', sign: -1, converted: -10 })
    expect(
      countPart(income('card', 'Groceries', 1250), 0, 'income', new Set(), OPTIONS, EUR_CTX),
    ).toBeNull()
    expect(countPart(tx({}), 0, 'income', new Set(), OPTIONS, EUR_CTX)).toBeNull()
  })

  it('GAUGE-02.8 an income marked a refund rolls a spending budget back even in an income category', () => {
    const salaryBack = { ...income('joint', 'Salary', 40_00), is_refund: true }
    expect(
      countPart(salaryBack, 0, 'spending', new Set(), OPTIONS, EUR_CTX),
    ).toMatchObject({ role: 'refund', sign: -1, converted: -0.4 * 100 })
    expect(
      countPart(salaryBack, 0, 'spending', new Set(), { ...OPTIONS, refunds: 'ignore' }, EUR_CTX),
    ).toMatchObject({ role: 'refund_ignored', sign: 0 })
  })

  it('GAUGE-02.8 an income marked earnings stays out of a spending budget even outside an income category', () => {
    const gift = { ...income('card', 'Groceries', 1250), is_refund: false }
    expect(countPart(gift, 0, 'spending', new Set(), OPTIONS, EUR_CTX)).toMatchObject({
      role: 'earnings_ignored',
      sign: 0,
      converted: 0,
    })
  })

  it('GAUGE-02.8 an income with no switch set follows its category, as a null one does', () => {
    for (const is_refund of [undefined, null]) {
      expect(
        countPart({ ...income('card', 'Groceries', 1250), is_refund }, 0, 'spending', new Set(), OPTIONS, EUR_CTX),
      ).toMatchObject({ role: 'refund', sign: -1 })
      expect(
        countPart({ ...income('joint', 'Salary', 1250), is_refund }, 0, 'spending', new Set(), OPTIONS, EUR_CTX),
      ).toMatchObject({ role: 'earnings_ignored', sign: 0 })
    }
  })

  it('GAUGE-02.9 an income budget counts an income marked earnings in any category, and not one marked a refund', () => {
    const gift = { ...income('card', 'Groceries', 1250), is_refund: false }
    expect(countPart(gift, 0, 'income', new Set(), OPTIONS, EUR_CTX)).toMatchObject({
      role: 'earnings',
      sign: 1,
      converted: 12.5,
    })
    const salaryBack = { ...income('joint', 'Salary', 1250), is_refund: true }
    expect(countPart(salaryBack, 0, 'income', new Set(), OPTIONS, EUR_CTX)).toBeNull()
  })

  it('GAUGE-02.8 GAUGE-01.6 a mixed split counts part by part with no switch, and as a whole when one is set', () => {
    const mixed = {
      ...income('joint', 'Salary', 1020_00),
      categories: [part('Salary', 1000_00), part('Groceries', 20_00)],
    }
    const roles = (t: typeof mixed) =>
      [0, 1].map((i) => countPart(t, i, 'spending', new Set(), OPTIONS, EUR_CTX)?.role)
    expect(roles(mixed)).toEqual(['earnings_ignored', 'refund'])
    expect(roles({ ...mixed, is_refund: true })).toEqual(['refund', 'refund'])
    expect(roles({ ...mixed, is_refund: false })).toEqual(['earnings_ignored', 'earnings_ignored'])
  })

  it('GAUGE-02.8 the switch means nothing on an expense', () => {
    expect(
      countPart({ ...tx({}), is_refund: true }, 0, 'spending', new Set(), OPTIONS, EUR_CTX),
    ).toMatchObject({ role: 'expense', sign: 1 })
  })

  it('counts transfers into the chosen accounts', () => {
    const into = new Set([id('savings'), id('savings2')])
    expect(
      countPart(transfer('card', 'savings', 500_00), 0, 'transfers_in', into, OPTIONS, EUR_CTX),
    ).toMatchObject({ role: 'transfer_in', sign: 1, converted: 500 })
    expect(
      countPart(transfer('savings', 'card', 200_00), 0, 'transfers_in', into, OPTIONS, EUR_CTX),
    ).toMatchObject({ role: 'transfer_out', sign: -1, converted: -200 })
    expect(
      countPart(transfer('savings', 'savings2', 100_00), 0, 'transfers_in', into, OPTIONS, EUR_CTX),
    ).toBeNull()
    expect(
      countPart(transfer('card', 'cash', 100_00), 0, 'transfers_in', into, OPTIONS, EUR_CTX),
    ).toBeNull()
    expect(
      countPart(tx({ account_id__from: id('savings') }), 0, 'transfers_in', into, OPTIONS, EUR_CTX),
    ).toMatchObject({ role: 'spent_from', sign: -1, converted: -10 })
    expect(countPart(tx({}), 0, 'transfers_in', into, OPTIONS, EUR_CTX)).toBeNull()
    expect(
      countPart(income('savings', 'Interest', 400), 0, 'transfers_in', into, OPTIONS, EUR_CTX),
    ).toMatchObject({ role: 'interest_ignored', sign: 0, converted: 0 })
    expect(
      countPart(
        income('savings', 'Interest', 400),
        0,
        'transfers_in',
        into,
        { ...OPTIONS, interest: true },
        EUR_CTX,
      ),
    ).toMatchObject({ role: 'interest', sign: 1, converted: 4 })
    expect(
      countPart(income('card', 'Interest', 400), 0, 'transfers_in', into, OPTIONS, EUR_CTX),
    ).toBeNull()
    expect(
      countPart(transfer('card', 'savings', 500_00), 0, 'spending', new Set(), OPTIONS, EUR_CTX),
    ).toBeNull()
    expect(
      countPart(transfer('card', 'savings', 500_00), 0, 'income', new Set(), OPTIONS, EUR_CTX),
    ).toBeNull()
  })

  it('picks the side in the budget currency, else the account side', () => {
    // ₸12,500 from 'kaspi' for ₾65.00
    const t = kaspiForGel()
    expect(countPart(t, 0, 'spending', new Set(), OPTIONS, GEL_CTX)!.amount).toEqual(
      moneyAmount(6500, 2, 'GEL'),
    )
    expect(
      countPart(t, 0, 'spending', new Set(), { ...OPTIONS, amount_side: 'account' }, GEL_CTX)!
        .amount.currency,
    ).toBe('KZT')
    expect(countPart(t, 0, 'spending', new Set(), OPTIONS, EUR_CTX)!.amount.currency).toBe('KZT')
    expect(
      countPart(t, 0, 'spending', new Set(), { ...OPTIONS, amount_side: 'price' }, EUR_CTX)!.amount,
    ).toEqual(moneyAmount(6500, 2, 'GEL'))
  })

  it('takes the account side of an income from the receiving leg', () => {
    // 100.00 USD paid, 92.00 EUR received into a EUR account.
    const t = tx({
      account_id__from: null,
      account_id__to: id('card'),
      amount__from: moneyAmount(10000, 2, 'USD'),
      amount__to: moneyAmount(9200, 2, 'EUR'),
      categories: [part('Salary', 10000, 'USD', 9200, 'EUR')],
    })
    const options = { ...OPTIONS, amount_side: 'account' as const }
    expect(countPart(t, 0, 'income', new Set(), options, GEL_CTX)!.amount).toEqual(
      moneyAmount(9200, 2, 'EUR'),
    )
  })

  it('converts the counted side at the rate, signed; null without one', () => {
    // 3 GEL to 1 EUR: ₾65.00 is 21.67 €; KZT has no rate on 10 Nov.
    const rates = tables({ '2025-11-10': [applied('2025-11-10', 'EUR', 'GEL', 3)] })
    const ctx = { ...EUR_CTX, rateFor: rates }
    const price = { ...OPTIONS, amount_side: 'price' as const }
    expect(countPart(kaspiForGel(), 0, 'spending', new Set(), price, ctx)!.converted).toBeCloseTo(
      65 / 3,
    )
    expect(countPart(kaspiForGel(), 0, 'spending', new Set(), OPTIONS, ctx)!.converted).toBeNull()
    expect(
      countPart(income('card', 'Salary', 1000), 0, 'spending', new Set(), OPTIONS, {
        ...GEL_CTX,
        rateFor: () => RateTable.empty,
      }),
    ).toMatchObject({ sign: 0, converted: 0 })
  })

  it('counts nothing for an envelope', () =>
    expect(countPart(tx({}), 0, 'nothing', new Set(), OPTIONS, EUR_CTX)).toBeNull())
})
