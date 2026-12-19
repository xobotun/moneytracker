import { describe, expect, it } from 'vitest'
import { moneyAmount, sumMoney } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { accountSide, planTransaction, type PlanContext, type PlanUnit } from '../revolutPlan'
import type { Guess, ParsedLine } from '../types'
import { eur, line } from './fixtures'

const id = (s: string) => asShortId(s.padEnd(12, 'x'))
const ACCOUNT = id('account')
const OTHER = id('other')
const CASH = id('cash')
const FOOD = id('food')
const FEE = id('feecat')
const TAX = id('taxcat')
const amd = (cents: number) => moneyAmount(cents, 2, 'AMD')

const ctx: PlanContext = {
  fee: FEE,
  tax: TAX,
  cash: { EUR: CASH },
  zone: 'Europe/Berlin',
  rateOn: (_day, from, to) => (from === 'EUR' && to === 'AMD' ? 390 : null),
  currencyOf: (account) => (account === OTHER ? 'AMD' : 'EUR'),
}

function guess(over: Partial<Omit<Guess, 'zone'>> = {}): Omit<Guess, 'zone'> {
  return {
    merchant: { value: null, source: { kind: 'statement' } },
    category: { value: FOOD, source: { kind: 'statement' } },
    other_account: { value: null, source: { kind: 'statement' } },
    new_merchant: null,
    ...over,
  }
}

const AT = new Date('2026-01-03T10:20:45.000Z')
const single = (l: ParsedLine, timed = true): PlanUnit => ({
  kind: 'single',
  line: l,
  account_id: ACCOUNT,
  at: AT,
  timed,
})

/** Each side's parts add up to that side's amount. */
function expectPartsAdd(input: TransactionCreateInput) {
  for (const side of ['amount__from', 'amount__to'] as const) {
    const total = input[side]
    const sum = sumMoney(
      input.categories.map((c) => c[side]),
      total.currency,
    )
    expect(sum.value * 10 ** (total.scale - sum.scale)).toBe(total.value)
  }
}
const parts = (input: TransactionCreateInput, side: 'amount__from' | 'amount__to') =>
  input.categories.map((c) => [c.category_id, c[side].value, c[side].currency])

describe('accountSide', () => {
  it('is Amount − Fee for a CSV line and the amount for a PDF or savings line', () => {
    expect(accountSide(line({ amount: eur(-1478), fee: eur(15) }))).toEqual(eur(-1493))
    expect(accountSide(line({ source: 'revolut-pdf', amount: eur(-1493) }))).toEqual(eur(-1493))
    expect(accountSide(line({ source: 'revolut-savings-pdf', amount: eur(10) }))).toEqual(eur(10))
  })
})

describe('planTransaction', () => {
  it('a card payment is an expense in the guessed category', () => {
    const p = planTransaction(single(line()), guess(), ctx)
    expect(p.missing).toEqual([])
    const i = p.input!
    expect(i.account_id__from).toBe(ACCOUNT)
    expect(i.account_id__to).toBeNull()
    expect(i.amount__from).toEqual(eur(1234))
    expect(i.amount__to).toEqual(eur(1234))
    expect(i.categories).toEqual([
      { category_id: FOOD, amount__from: eur(1234), amount__to: eur(1234) },
    ])
    expect(i.transaction_at_source).toBe('bank')
    expect(i.transaction_at.local).toBe('2026-01-03T11:20:45.000+01:00')
    expect(i.description__auto).toMatchObject({ source: 'Revolut CSV', text: 'Lidl' })
  })

  it('a weekend fee is a part of its own', () => {
    const i = planTransaction(
      single(line({ amount: eur(-1478), fee: eur(15) })),
      guess(),
      ctx,
    ).input!
    expect(i.amount__from).toEqual(eur(1493))
    expect(parts(i, 'amount__from')).toEqual([
      [FOOD, 1478, 'EUR'],
      [FEE, 15, 'EUR'],
    ])
    expectPartsAdd(i)
  })

  it('with the PDF the purchase side is the paid amount', () => {
    const l = line({
      source: 'revolut-pdf',
      started: null,
      completed: null,
      date: '2026-01-04',
      amount: eur(-1493),
      fee: eur(15),
      pdf: {
        purchase: amd(-580000),
        rate: null,
        to: null,
        city: null,
        card: null,
        reference: null,
        iban: null,
        fee: null,
        area: null,
      },
    })
    const i = planTransaction(single(l, false), guess(), ctx).input!
    expect(i.amount__from).toEqual(eur(1493))
    expect(i.amount__to).toEqual(amd(580000))
    expect(i.categories[0]!.amount__to).toEqual(amd(580000))
    expect(i.categories[1]).toEqual({
      category_id: FEE,
      amount__from: eur(15),
      amount__to: amd(0),
    })
    expectPartsAdd(i)
  })

  it('TZ-11.2 a PDF line alone is dated at noon of its booking date, a date only', () => {
    const l = line({
      source: 'revolut-pdf',
      started: null,
      completed: null,
      date: '2026-01-04',
      amount: eur(-500),
    })
    const i = planTransaction(single(l, false), guess(), ctx).input!
    expect(i.transaction_at.local).toBe('2026-01-04T12:00:00.000+01:00')
    expect(i.transaction_at.zone).toBe('Europe/Berlin')
    expect(i.transaction_at_source).toBe('date')
  })

  it('a refund is an income', () => {
    const i = planTransaction(
      single(line({ kind: 'card_refund', type: 'Card Refund', amount: eur(1234) })),
      guess(),
      ctx,
    ).input!
    expect(i.account_id__from).toBeNull()
    expect(i.account_id__to).toBe(ACCOUNT)
    expect(i.amount__to).toEqual(eur(1234))
    expectPartsAdd(i)
  })

  it('a payment from one of your accounts is a transfer', () => {
    const l = line({
      kind: 'top_up',
      type: 'Topup',
      amount: eur(5000),
      text: 'Payment from Someone',
    })
    const i = planTransaction(
      single(l),
      guess({
        other_account: { value: OTHER, source: { kind: 'statement' } },
      }),
      { ...ctx, currencyOf: () => 'EUR' },
    ).input!
    expect(i.account_id__from).toBe(OTHER)
    expect(i.account_id__to).toBe(ACCOUNT)
    expectPartsAdd(i)
  })

  it('a payment from nobody known is an income', () => {
    const i = planTransaction(
      single(line({ kind: 'top_up', type: 'Topup', amount: eur(5000), text: 'Payment from X' })),
      guess(),
      ctx,
    ).input!
    expect(i.account_id__from).toBeNull()
    expect(i.account_id__to).toBe(ACCOUNT)
  })

  it('a card top-up with a fee has unequal sides in one currency', () => {
    const l = line({ kind: 'card_top_up', type: 'Topup', amount: eur(10000), fee: eur(100) })
    const i = planTransaction(single(l), guess(), ctx).input!
    expect(i.amount__from).toEqual(eur(10000))
    expect(i.amount__to).toEqual(eur(9900))
    expect(parts(i, 'amount__from')).toEqual([
      [FOOD, 9900, 'EUR'],
      [FEE, 100, 'EUR'],
    ])
    expect(parts(i, 'amount__to')).toEqual([
      [FOOD, 9900, 'EUR'],
      [FEE, 0, 'EUR'],
    ])
    expectPartsAdd(i)
  })

  it('an ATM withdrawal moves money into the cash account', () => {
    const l = line({ kind: 'atm', type: 'ATM', amount: eur(-5000), fee: eur(200) })
    const i = planTransaction(single(l), guess(), ctx).input!
    expect(i.account_id__from).toBe(ACCOUNT)
    expect(i.account_id__to).toBe(CASH)
    expect(i.amount__from).toEqual(eur(5200))
    expect(i.amount__to).toEqual(eur(5000))
    expect(parts(i, 'amount__to')).toEqual([
      [FOOD, 5000, 'EUR'],
      [FEE, 0, 'EUR'],
    ])
    expectPartsAdd(i)
  })

  it('a missing cash account locks the line', () => {
    const l = line({ kind: 'atm', type: 'ATM', amount: eur(-5000) })
    const p = planTransaction(single(l), guess(), { ...ctx, cash: {} })
    expect(p.missing).toEqual(['cash_account'])
    expect(p.input).toBeNull()
  })

  it('interest is one income with a negative tax part', () => {
    const l = line({
      kind: 'interest',
      type: 'Interest',
      product: 'Deposit',
      amount: eur(14),
      fee: eur(4),
    })
    const i = planTransaction(single(l), guess(), ctx).input!
    expect(i.account_id__from).toBeNull()
    expect(i.amount__to).toEqual(eur(10))
    expect(parts(i, 'amount__to')).toEqual([
      [FOOD, 14, 'EUR'],
      [TAX, -4, 'EUR'],
    ])
    expectPartsAdd(i)
  })

  it('a charge is the fee alone', () => {
    const l = line({ kind: 'charge', type: 'Charge', amount: eur(0), fee: eur(500) })
    const p = planTransaction(single(l), guess({ category: null }), ctx)
    expect(p.missing).toEqual([])
    expect(p.input!.amount__from).toEqual(eur(500))
    expect(p.input!.categories).toEqual([
      { category_id: FEE, amount__from: eur(500), amount__to: eur(500) },
    ])
  })

  it('a pair is one transfer', () => {
    const out = line({ kind: 'transfer', type: 'Transfer', amount: eur(-3000) })
    const into = line({ kind: 'transfer', type: 'Transfer', product: 'Deposit', amount: eur(3000) })
    const p = planTransaction(
      { kind: 'pair', out, in: into, from: ACCOUNT, to: OTHER, at: AT, timed: true },
      guess(),
      ctx,
    )
    const i = p.input!
    expect(p.missing).toEqual([])
    expect(i.account_id__from).toBe(ACCOUNT)
    expect(i.account_id__to).toBe(OTHER)
    expect(i.amount__from).toEqual(eur(3000))
    expect(i.amount__to).toEqual(eur(3000))
    expectPartsAdd(i)
  })

  it("MATCH-06.17 a pair whose incoming leg in another currency carries a fee: the fee part's paying side is the paying total times the fee over what was paid, the totals unchanged", () => {
    // 30.00 € leave; 11,800.00 AMD are sent and a 100.00 AMD fee is taken on the way: 11,700.00 AMD arrive.
    const out = line({ kind: 'transfer', type: 'Transfer', amount: eur(-3000) })
    const into = line({
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      amount: amd(1180000),
      currency: 'AMD',
      fee: amd(10000),
    })
    const i = planTransaction(
      { kind: 'pair', out, in: into, from: ACCOUNT, to: OTHER, at: AT, timed: true },
      guess({ category: null }),
      { ...ctx, fee: FEE },
    ).input!
    expect(i.amount__from).toEqual(eur(3000))
    expect(i.amount__to).toEqual(amd(1170000))
    expect(i.categories).toEqual([
      { category_id: null, amount__from: eur(2975), amount__to: amd(1170000) },
      { category_id: FEE, amount__from: eur(25), amount__to: amd(0) },
    ])
  })

  const pairWith = (outAmount: ReturnType<typeof eur>, over: Partial<ParsedLine>) =>
    planTransaction(
      {
        kind: 'pair',
        out: line({ kind: 'transfer', type: 'Transfer', amount: outAmount }),
        in: line({ kind: 'transfer', type: 'Transfer', product: 'Deposit', ...over }),
        from: ACCOUNT,
        to: OTHER,
        at: AT,
        timed: true,
      },
      guess({ category: null }),
      { ...ctx, fee: FEE },
    ).input!

  it('MATCH-06.17 a pair whose incoming amount is at scale 2 and its fee at scale 0 (two currencies) converts the fee by the same units', () => {
    // 10.00 € leave; 1,500 JPY-like units: the account side is 1,500.00 AMD with a fee of 100 whole AMD.
    const i = pairWith(eur(-1000), {
      amount: amd(160000),
      currency: 'AMD',
      fee: moneyAmount(100, 0, 'AMD'),
    })
    // The fee is 100 of 1,600 AMD sent: 1000 * 100 / 1600 = 62.5 -> 63 cents.
    expect(i.amount__to).toEqual(amd(150000))
    expect(i.categories[1]).toEqual({ category_id: FEE, amount__from: eur(63), amount__to: amd(0) })
  })

  it('MATCH-06.17 a pair whose incoming fee is not smaller than the outgoing total keeps it inside the main part', () => {
    // A fee of 20.00 € on a 10.00 € total cannot come out of the paying side.
    const i = pairWith(eur(-1000), {
      amount: eur(1000),
      fee: eur(2000),
    })
    expect(i.categories).toHaveLength(1)
  })

  it("MATCH-06.17 a pair whose incoming leg is an interest line splits no fee part: its tax is left alone", () => {
    const i = pairWith(eur(-1000), { kind: 'interest', amount: eur(1020), fee: eur(20) })
    expect(i.categories).toHaveLength(1)
  })

  it("a line with evidence and no leg is a transfer at the day's rate", () => {
    const l = line({ kind: 'transfer', type: 'Transfer', amount: eur(-20000) })
    const i = planTransaction(
      single(l),
      guess({ other_account: { value: OTHER, source: { kind: 'statement' } } }),
      ctx,
    ).input!
    expect(i.account_id__to).toBe(OTHER)
    expect(i.amount__from).toEqual(eur(20000))
    expect(i.amount__to).toEqual(amd(7800000))
    expectPartsAdd(i)
  })

  it('a transfer with no rate known is incomplete, never a same-number amount', () => {
    const l = line({ kind: 'transfer', type: 'Transfer', amount: eur(-20000) })
    const p = planTransaction(
      single(l),
      guess({ other_account: { value: OTHER, source: { kind: 'statement' } } }),
      { ...ctx, rateOn: () => null },
    )
    expect(p.missing).toEqual(['rate'])
    const i = p.input!
    expect(i.amount__from).toEqual(eur(20000))
    expect(i.amount__to).toEqual(amd(0))
    expectPartsAdd(i)
  })

  it("an account whose currency is unknown is taken as the line's", () => {
    const l = line({ kind: 'transfer', type: 'Transfer', amount: eur(-20000) })
    const i = planTransaction(
      single(l),
      guess({ other_account: { value: OTHER, source: { kind: 'statement' } } }),
      { ...ctx, currencyOf: () => null, rateOn: () => null },
    ).input!
    expect(i.amount__to).toEqual(eur(20000))
  })

  it("a purchase in the account's own currency is ignored", () => {
    const l = line({
      source: 'revolut-pdf',
      started: null,
      completed: null,
      date: '2026-01-04',
      amount: eur(-1493),
      fee: eur(15),
      pdf: {
        purchase: eur(-1478),
        rate: null,
        to: null,
        city: null,
        card: null,
        reference: null,
        iban: null,
        fee: null,
        area: null,
      },
    })
    const i = planTransaction(single(l, false), guess(), ctx).input!
    expect(i.amount__to).toEqual(eur(1493))
    expect(parts(i, 'amount__to')).toEqual([
      [FOOD, 1478, 'EUR'],
      [FEE, 15, 'EUR'],
    ])
    expectPartsAdd(i)
  })

  it('takes the fee of a PDF line from its extras', () => {
    const l = line({
      source: 'revolut-pdf',
      started: null,
      completed: null,
      date: '2026-01-04',
      amount: eur(-1493),
      fee: eur(0),
      pdf: {
        purchase: null,
        rate: null,
        to: null,
        city: null,
        card: null,
        reference: null,
        iban: null,
        fee: eur(15),
        area: null,
      },
    })
    const i = planTransaction(single(l, false), guess(), ctx).input!
    expect(parts(i, 'amount__from')).toEqual([
      [FOOD, 1478, 'EUR'],
      [FEE, 15, 'EUR'],
    ])
    expectPartsAdd(i)
  })

  it("a dated pair is at noon of the out line's date", () => {
    const out = line({
      kind: 'transfer',
      amount: eur(-3000),
      started: null,
      completed: null,
      date: '2026-01-09',
    })
    const into = line({
      kind: 'transfer',
      amount: eur(3000),
      started: null,
      completed: null,
      date: '2026-01-10',
    })
    const i = planTransaction(
      { kind: 'pair', out, in: into, from: ACCOUNT, to: id('third'), at: AT, timed: false },
      guess(),
      ctx,
    ).input!
    expect(i.transaction_at.local).toBe('2026-01-09T12:00:00.000+01:00')
    expect(i.transaction_at_source).toBe('date')
  })

  it('TZ-11.8 a CSV line with no time of day keeps its booking moment, a date only', () => {
    // A direct debit booked at 00:00 UTC (01:00 in Berlin): it stays before the day's other
    // lines, where the bank's balances put it, and shows no time.
    const booked = new Date('2026-01-02T00:00:00.000Z')
    const l = line({ started: '2026-01-02 01:00:00', completed: '2026-01-03 01:00:00' })
    const i = planTransaction({ ...single(l, false), at: booked }, guess(), ctx).input!
    expect(i.transaction_at.local).toBe('2026-01-02T01:00:00.000+01:00')
    expect(i.transaction_at_source).toBe('date')
    // With a time of day: the bank's moment, source bank.
    const timed = planTransaction({ ...single(l), at: booked }, guess(), ctx).input!
    expect(timed.transaction_at_source).toBe('bank')
  })

  it('a dated line with no date at all uses the day of its moment in the zone', () => {
    const l = line({ date: null, completed: null, started: null })
    expect(planTransaction(single(l, false), guess(), ctx).input!.transaction_at.local).toBe(
      '2026-01-03T12:00:00.000+01:00',
    )
  })

  it('a line nothing covers is incomplete', () => {
    const p = planTransaction(single(line()), guess({ category: null }), ctx)
    expect(p.missing).toEqual(['category'])
    expect(p.input!.categories).toEqual([
      { category_id: null, amount__from: eur(1234), amount__to: eur(1234) },
    ])
  })

  it('asks for the fee category when a fee needs one', () => {
    const p = planTransaction(single(line({ amount: eur(-1478), fee: eur(15) })), guess(), {
      ...ctx,
      fee: null,
    })
    expect(p.missing).toEqual(['fee_category'])
    expect(p.input!.categories).toHaveLength(1)
  })

  it('asks for the tax category on interest', () => {
    const l = line({ kind: 'interest', type: 'Interest', amount: eur(14), fee: eur(4) })
    expect(planTransaction(single(l), guess(), { ...ctx, tax: null }).missing).toEqual([
      'tax_category',
    ])
  })
})

describe('a category is optional on a transfer (MTKR-291)', () => {
  const USD_ACCOUNT = id('usdaccount')
  const otherIs = (account: ReturnType<typeof id>) =>
    guess({ category: null, other_account: { value: account, source: { kind: 'statement' } } })
  const usd = (cents: number) => moneyAmount(cents, 2, 'USD')

  it('MATCH-07.7 MATCH-14.8 an expense nothing covers gets a part with no category and waits for one', () => {
    const p = planTransaction(single(line()), guess({ category: null }), ctx)
    expect(p.missing).toEqual(['category'])
    expect(p.waiting).toEqual([])
    expect(p.input!.categories).toEqual([
      { category_id: null, amount__from: eur(1234), amount__to: eur(1234) },
    ])
  })

  it('MATCH-07.7 an income nothing covers waits for a category as well', () => {
    const l = line({ kind: 'top_up', type: 'Topup', amount: eur(5000), text: 'Payment from X' })
    const p = planTransaction(single(l), guess({ category: null }), ctx)
    expect(p.missing).toEqual(['category'])
    expect(p.input!.categories).toEqual([
      { category_id: null, amount__from: eur(5000), amount__to: eur(5000) },
    ])
  })

  it('MATCH-07.7 MATCH-07.10 an ATM withdrawal nothing covers is complete: no category 100.00 € and the fee 2.00 € → 0.00 €', () => {
    const l = line({ kind: 'atm', type: 'ATM', amount: eur(-10000), fee: eur(200) })
    const p = planTransaction(single(l), guess({ category: null }), ctx)
    expect(p.missing).toEqual([])
    expect(p.waiting).toEqual([])
    const i = p.input!
    expect(i.amount__from).toEqual(eur(10200))
    expect(i.amount__to).toEqual(eur(10000))
    expect(i.categories).toEqual([
      { category_id: null, amount__from: eur(10000), amount__to: eur(10000) },
      { category_id: FEE, amount__from: eur(200), amount__to: eur(0) },
    ])
  })

  it('MATCH-07.3 a top-up a rule maps to an account is a transfer whose moved amount has no category', () => {
    const l = line({ kind: 'card_top_up', type: 'Topup', amount: eur(10000), fee: eur(120) })
    const p = planTransaction(single(l), otherIs(OTHER), { ...ctx, currencyOf: () => 'EUR' })
    expect(p.missing).toEqual([])
    const i = p.input!
    expect(i.account_id__from).toBe(OTHER)
    expect(i.account_id__to).toBe(ACCOUNT)
    expect(i.amount__from).toEqual(eur(10000))
    expect(i.amount__to).toEqual(eur(9880))
    expect(i.categories).toEqual([
      { category_id: null, amount__from: eur(9880), amount__to: eur(9880) },
      { category_id: FEE, amount__from: eur(120), amount__to: eur(0) },
    ])
    // Without the rule it is an income, which waits for a category (MATCH-07.7).
    expect(planTransaction(single(l), guess({ category: null }), ctx).missing).toEqual(['category'])
  })

  it('MATCH-07.10 an incoming fee between two currencies is the fee at the rate the paying total uses', () => {
    // 1 EUR = 1.10 USD: 100.00 € paid is 110.00 USD, the fee 1.20 € is 1.32 USD.
    const l = line({ kind: 'card_top_up', type: 'Topup', amount: eur(10000), fee: eur(120) })
    const p = planTransaction(single(l), otherIs(USD_ACCOUNT), {
      ...ctx,
      rateOn: (_day, from, to) => (from === 'EUR' && to === 'USD' ? 1.1 : null),
      currencyOf: (a) => (a === USD_ACCOUNT ? 'USD' : 'EUR'),
    })
    expect(p.missing).toEqual([])
    const i = p.input!
    expect(i.amount__from).toEqual(usd(11000))
    expect(i.amount__to).toEqual(eur(9880))
    expect(i.categories).toEqual([
      { category_id: null, amount__from: usd(10868), amount__to: eur(9880) },
      { category_id: FEE, amount__from: usd(132), amount__to: eur(0) },
    ])
    expectPartsAdd(i)
  })

  it('MATCH-07.10 every transfer with a fee holds it as a part whose receiving side is 0', () => {
    const fee = (i: TransactionCreateInput) => i.categories.filter((c) => c.category_id === FEE)
    const shapes: TransactionCreateInput[] = [
      // an ATM withdrawal
      planTransaction(
        single(line({ kind: 'atm', type: 'ATM', amount: eur(-5000), fee: eur(200) })),
        guess({ category: null }),
        ctx,
      ).input!,
      // an outgoing line naming an account in another currency
      planTransaction(
        single(line({ kind: 'transfer', type: 'Transfer', amount: eur(-20000), fee: eur(50) })),
        otherIs(OTHER),
        ctx,
      ).input!,
      // a pair
      planTransaction(
        {
          kind: 'pair',
          out: line({ kind: 'transfer', type: 'Transfer', amount: eur(-3000), fee: eur(30) }),
          in: line({ kind: 'transfer', type: 'Transfer', product: 'Deposit', amount: eur(3000) }),
          from: ACCOUNT,
          to: OTHER,
          at: AT,
          timed: true,
        },
        guess({ category: null }),
        { ...ctx, currencyOf: () => 'EUR' },
      ).input!,
      // an incoming line in one currency
      planTransaction(
        single(line({ kind: 'card_top_up', type: 'Topup', amount: eur(10000), fee: eur(120) })),
        otherIs(OTHER),
        { ...ctx, currencyOf: () => 'EUR' },
      ).input!,
    ]
    for (const i of shapes) {
      expect(fee(i)).toHaveLength(1)
      expect(fee(i)[0]!.amount__to.value).toBe(0)
      expect(fee(i)[0]!.amount__from.value).not.toBe(0)
      expect(i.categories.filter((c) => c.category_id === null)).toHaveLength(1)
      expectPartsAdd(i)
    }
  })
})
