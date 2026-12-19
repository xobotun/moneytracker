import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { CategoryPart, Transaction } from '@/db/types'
import {
  addPatch,
  completePatch,
  farBelowFee,
  feeChangePatch,
  inTurn,
  lineFeeSlot,
  pairOnto,
  patched,
  type AddOptions,
} from '../reviewPatch'
import type { ParsedLine, WrittenFields } from '../types'
import {
  amd,
  CASH,
  csv,
  eur,
  expense,
  FEES,
  FOOD,
  GROCERIES,
  HOUSEHOLD,
  IDBANK,
  instant,
  INTEREST,
  OWN_MOVES,
  RAINY,
  REVOLUT,
  TAXES,
} from './reviewFixtures'

// What a line adds to a row the user already has when it carries a fee: money in, an interest
// line's tax withheld or a fee taken on the way; money going out, its fee taken from the main part
// only (MTKR-317). Pure: `addPatch` over made-up rows. Every value is made up.

const part = (id: ShortId, from: number, to = from): CategoryPart => ({
  category_id: id,
  amount__from: eur(from),
  amount__to: eur(to),
})
/** A CSV interest line: Amount the gross, Fee the tax withheld; the account receives Amount − Fee. */
const interest = (gross: number, tax: number) =>
  csv(0, '2026-03-02 03:10:00', gross, 'Net interest paid for Mar 2, 2026', {
    kind: 'interest',
    type: 'Interest',
    fee: eur(tax),
  })
/** A top-up by an external card: Amount what the card paid, Fee taken on the way. */
const topUp = (amount: number, fee: number) =>
  csv(0, '2026-03-05 10:00:00', amount, 'Top-up by *1234', {
    kind: 'card_top_up',
    type: 'Topup',
    fee: eur(fee),
  })
/** The user's income of `cents` into Revolut EUR, typed, in `parts`. */
const income = (cents: number, parts: CategoryPart[], over: Partial<Transaction> = {}) =>
  expense(-cents, '2026-03-02 03:10:00', {
    account_id__from: null,
    account_id__to: REVOLUT,
    categories: parts,
    ...over,
  })
const options = (feeCategory: ShortId | null, over: Partial<AddOptions> = {}): AddOptions => ({
  merchant: null,
  feeCategory,
  at: null,
  bankAmount: false,
  bankTime: false,
  ...over,
})
/** The row after the line's add: its two totals and its parts, [category, from, to], in cents. */
function after(line: ParsedLine, row: Transaction, o: AddOptions) {
  const t = patched(row, addPatch(line, row, o))
  return {
    from: t.amount__from.value,
    to: t.amount__to.value,
    parts: t.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value]),
  }
}

describe('addPatch: a fee on money in, on a row the user already has (MTKR-317)', () => {
  it('MATCH-06.8 an interest line adding to the net the user typed splits its tax off: the main part takes the gross, the tax a negative part, the total stays the net', () => {
    // Gross 12.00, tax withheld 3.00: 9.00 reached the account, and the user typed 9.00.
    expect(after(interest(1200, 300), income(900, [part(INTEREST, 900)]), options(TAXES))).toEqual({
      from: 900,
      to: 900,
      parts: [
        [INTEREST, 1200, 1200],
        [TAXES, -300, -300],
      ],
    })
  })

  it('MATCH-06.8 on a row typed at the gross, the total becomes the net that arrived and the tax goes into a part of its own', () => {
    expect(
      after(interest(1200, 300), income(1200, [part(INTEREST, 1200)]), options(TAXES)),
    ).toEqual({
      from: 900,
      to: 900,
      parts: [
        [INTEREST, 1200, 1200],
        [TAXES, -300, -300],
      ],
    })
  })

  it('MATCH-06.8 only the main part, the largest, takes the tax: a part the user put in another category stays as typed', () => {
    for (const parts of [
      [part(INTEREST, 600), part(HOUSEHOLD, 300)],
      [part(HOUSEHOLD, 300), part(INTEREST, 600)],
    ]) {
      const got = after(interest(1200, 300), income(900, parts), options(TAXES))
      expect(got.parts).toEqual(
        parts
          .map((p) => [p.category_id, p.amount__from.value, p.amount__to.value])
          .map(([id, from, to]) => (id === INTEREST ? [id, 900, 900] : [id, from, to]))
          .concat([[TAXES, -300, -300]]),
      )
      expect([got.from, got.to]).toEqual([900, 900])
    }
  })

  it('MATCH-06.8 a fee taken on the way to money in goes into a fee part paid on the way: the fee on the paying side, 0 where the money arrives', () => {
    // The card paid 100.00, the fee was 0.50: 99.50 reached the account.
    const split = {
      from: 10000,
      to: 9950,
      parts: [
        [HOUSEHOLD, 9950, 9950],
        [FEES, 50, 0],
      ],
    }
    // Typed as what arrived, or as what the card paid.
    expect(after(topUp(10000, 50), income(9950, [part(HOUSEHOLD, 9950)]), options(FEES))).toEqual(
      split,
    )
    expect(after(topUp(10000, 50), income(10000, [part(HOUSEHOLD, 10000)]), options(FEES))).toEqual(
      split,
    )
  })

  it('MATCH-06.8 "Use the bank\'s amount" on money in sets what arrived and splits the tax off the same way', () => {
    // The user typed 9.50; the bank says 9.00 arrived after 3.00 tax on 12.00.
    expect(
      after(
        interest(1200, 300),
        income(950, [part(INTEREST, 950)]),
        options(TAXES, { bankAmount: true }),
      ),
    ).toEqual({
      from: 900,
      to: 900,
      parts: [
        [INTEREST, 1200, 1200],
        [TAXES, -300, -300],
      ],
    })
  })

  it("MATCH-06.8 no second tax part: a row that already holds a part in the answer's category stays as typed", () => {
    const row = income(900, [part(INTEREST, 1200), part(TAXES, -300)])
    expect(addPatch(interest(1200, 300), row, options(TAXES)).categories).toBeUndefined()
  })

  it('splits nothing without the answer, or for a line seen through a bridge', () => {
    const line = interest(1200, 300)
    const row = income(900, [part(INTEREST, 900)])
    expect(addPatch(line, row, options(null)).categories).toBeUndefined()
    expect(addPatch(line, row, options(TAXES, { splitFee: false })).categories).toBeUndefined()
    // Nor onto a transfer of the user's (MTKR-327: there the fee takes MATCH-07.10's shape).
    const transfer = income(9950, [part(OWN_MOVES, 9950)], { account_id__from: RAINY })
    const leg = csv(0, '2026-03-02 03:10:00', 10000, 'From Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      fee: eur(50),
    })
    expect(addPatch(leg, transfer, options(null)).categories).toBeUndefined()
    expect(addPatch(leg, transfer, options(FEES, { splitFee: false })).categories).toBeUndefined()
  })

  it('names the question a fee on a line waits on: the tax on interest coming in, the fee otherwise', () => {
    expect(lineFeeSlot(interest(1200, 300))).toBe('tax')
    expect(lineFeeSlot(topUp(10000, 50))).toBe('fee')
    expect(lineFeeSlot(csv(0, '2026-03-02 03:10:00', -1478, 'Corner Shop', { fee: eur(15) }))).toBe(
      'fee',
    )
    // Interest charged (money out) is a payment with a fee, as `planTransaction` plans it.
    expect(lineFeeSlot(interest(-1200, 300))).toBe('fee')
  })
})

describe('addPatch: a fee on money going out, on a split row the user already has (MTKR-317)', () => {
  /** A card payment: Amount −40.00 €, Fee 0.60 €, so 40.60 € left the account. */
  const payment = csv(0, '2026-03-05 12:00:20', -4000, 'Corner Shop', { fee: eur(60) })
  /** The user's expense of `cents` from Revolut EUR, typed, in `parts`. */
  const spent = (cents: number, parts: CategoryPart[]) =>
    expense(-cents, '2026-03-05 12:00:00', { categories: parts })

  it('MATCH-06.13 MATCH-06.3 a fee split off what the user typed is taken from the main part only: a part he put in another category keeps its amount', () => {
    for (const parts of [
      [part(GROCERIES, 3060), part(HOUSEHOLD, 1000)],
      [part(HOUSEHOLD, 1000), part(GROCERIES, 3060)],
    ]) {
      const got = after(payment, spent(4060, parts), options(FEES))
      expect([got.from, got.to]).toEqual([4060, 4060])
      expect(got.parts).toEqual(
        parts
          .map((p) => [p.category_id, p.amount__from.value, p.amount__to.value])
          .map(([id, from, to]) => (id === GROCERIES ? [id, 3000, 3000] : [id, from, to]))
          .concat([[FEES, 60, 60]]),
      )
    }
  })

  it("MATCH-06.13 MATCH-06.4 on a split row typed at the till's price the parts stay and the fee is added beside them", () => {
    expect(
      after(payment, spent(4000, [part(GROCERIES, 3000), part(HOUSEHOLD, 1000)]), options(FEES)),
    ).toEqual({
      from: 4060,
      to: 4060,
      parts: [
        [GROCERIES, 3000, 3000],
        [HOUSEHOLD, 1000, 1000],
        [FEES, 60, 60],
      ],
    })
  })

  it("MATCH-06.13 MATCH-05.4 \"Use the bank's amount\" on a row that holds none of the bank's amounts changes the parts other than the fee's in proportion to the price, and adds the fee part", () => {
    // 50.00 typed as Groceries 40.00 and Household 10.00; the price is 40.00: 0.8 of each.
    expect(
      after(
        payment,
        spent(5000, [part(GROCERIES, 4000), part(HOUSEHOLD, 1000)]),
        options(FEES, { bankAmount: true }),
      ),
    ).toEqual({
      from: 4060,
      to: 4060,
      parts: [
        [GROCERIES, 3200, 3200],
        [HOUSEHOLD, 800, 800],
        [FEES, 60, 60],
      ],
    })
  })

  it("MATCH-06.4 MATCH-06.13 a pick on a split row that already holds one of the bank's amounts scales nothing: the fee splits off as on a plain add", () => {
    // Typed at the till's price: the parts stay and the fee is added beside them.
    expect(
      after(
        payment,
        spent(4000, [part(GROCERIES, 3000), part(HOUSEHOLD, 1000)]),
        options(FEES, { bankAmount: true, bankTime: true }),
      ),
    ).toEqual({
      from: 4060,
      to: 4060,
      parts: [
        [GROCERIES, 3000, 3000],
        [HOUSEHOLD, 1000, 1000],
        [FEES, 60, 60],
      ],
    })
    // Typed as what left the account: the fee comes off the main part alone.
    expect(
      after(
        payment,
        spent(4060, [part(GROCERIES, 3060), part(HOUSEHOLD, 1000)]),
        options(FEES, { bankAmount: true, bankTime: true }),
      ),
    ).toEqual({
      from: 4060,
      to: 4060,
      parts: [
        [GROCERIES, 3000, 3000],
        [HOUSEHOLD, 1000, 1000],
        [FEES, 60, 60],
      ],
    })
  })

  it("MATCH-06.13 MATCH-10.9 on a transfer of the user's the fee comes off the main part on the side money leaves, 0 on the other side", () => {
    // Revolut EUR → Cash EUR typed as 60.00 € / 60.00 € in two parts; 61.50 € left with a 1.50 € fee.
    const atm = csv(0, '2026-03-05 12:00:20', -6000, 'ATM', {
      kind: 'atm',
      type: 'ATM',
      fee: eur(150),
    })
    const typed = expense(-6150, '2026-03-05 12:00:00', {
      account_id__to: CASH,
      amount__to: eur(6000),
      categories: [part(OWN_MOVES, 4150, 4000), part(HOUSEHOLD, 2000)],
    })
    expect(after(atm, typed, options(FEES))).toEqual({
      from: 6150,
      to: 6000,
      parts: [
        [OWN_MOVES, 4000, 4000],
        [HOUSEHOLD, 2000, 2000],
        [FEES, 150, 0],
      ],
    })
  })
})

describe('addPatch: "Use the bank\'s amount" or a pick on money in (MTKR-317)', () => {
  const pick = (feeCategory: ShortId) => options(feeCategory, { bankAmount: true, bankTime: true })

  it('MATCH-06.8 MATCH-06.13 a pick on interest typed at the gross scales nothing: the parts stay and the tax part goes beside them', () => {
    expect(
      after(
        interest(1200, 300),
        income(1200, [part(INTEREST, 800), part(HOUSEHOLD, 400)]),
        pick(TAXES),
      ),
    ).toEqual({
      from: 900,
      to: 900,
      parts: [
        [INTEREST, 800, 800],
        [HOUSEHOLD, 400, 400],
        [TAXES, -300, -300],
      ],
    })
  })

  it('MATCH-06.8 MATCH-06.13 a pick on a top-up typed at what was paid scales nothing: the fee comes off the main part alone', () => {
    expect(
      after(
        topUp(10000, 50),
        income(10000, [part(HOUSEHOLD, 6000), part(INTEREST, 4000)]),
        pick(FEES),
      ),
    ).toEqual({
      from: 10000,
      to: 9950,
      parts: [
        [HOUSEHOLD, 5950, 5950],
        [INTEREST, 4000, 4000],
        [FEES, 50, 0],
      ],
    })
  })

  it('MATCH-06.8 MATCH-06.13 "Use the bank\'s amount" on interest that holds none of the bank\'s amounts scales the parts to the gross, then adds the tax part', () => {
    // 9.50 typed as Interest 6.00 and Household 3.50; the gross is 12.00.
    expect(
      after(
        interest(1200, 300),
        income(950, [part(INTEREST, 600), part(HOUSEHOLD, 350)]),
        options(TAXES, { bankAmount: true }),
      ),
    ).toEqual({
      from: 900,
      to: 900,
      parts: [
        [INTEREST, 758, 758],
        [HOUSEHOLD, 442, 442],
        [TAXES, -300, -300],
      ],
    })
  })
})

describe("addPatch: a part of the user's that already holds the fee (MTKR-326)", () => {
  const payment = csv(0, '2026-03-05 12:00:20', -4000, 'Corner Shop', { fee: eur(60) })
  const spent = (cents: number, parts: CategoryPart[]) =>
    expense(-cents, '2026-03-05 12:00:00', { categories: parts })

  it('MATCH-06.10 a part holding exactly the fee counts as the fee part whatever its category: no fee part is added and nothing is taken, money out or in, picked or not', () => {
    const cases: [ParsedLine, Transaction, ShortId][] = [
      // −40.60 typed as Groceries −40.00 and Household −0.60.
      [payment, spent(4060, [part(GROCERIES, 4000), part(HOUSEHOLD, 60)]), FEES],
      // 9.00 of interest typed as Interest 12.00 and Household −3.00.
      [interest(1200, 300), income(900, [part(INTEREST, 1200), part(HOUSEHOLD, -300)]), TAXES],
      // 99.50 of a top-up typed as Household 100.00 and Interest −0.50.
      [topUp(10000, 50), income(9950, [part(HOUSEHOLD, 10000), part(INTEREST, -50)]), FEES],
    ]
    for (const [line, row, answer] of cases) {
      for (const bankAmount of [false, true]) {
        const at = { text: line.text, bankAmount }
        expect({
          at,
          parts: addPatch(line, row, options(answer, { bankAmount })).categories,
        }).toEqual({ at, parts: undefined })
      }
    }
  })

  it("MATCH-06.10 \"Use the bank's amount\" on a row that holds none of the bank's amounts keeps the user's fee part and scales the others to the price", () => {
    // −41.00 typed as Groceries −40.40 and Household −0.60; 40.60 left the account.
    expect(
      after(
        payment,
        spent(4100, [part(GROCERIES, 4040), part(HOUSEHOLD, 60)]),
        options(FEES, { bankAmount: true }),
      ),
    ).toEqual({
      from: 4060,
      to: 4060,
      parts: [
        [GROCERIES, 4000, 4000],
        [HOUSEHOLD, 60, 60],
      ],
    })
  })
})

describe('addPatch: "Use the bank\'s amount" or a pick always ends at what moved (MTKR-317)', () => {
  const pick = (feeCategory: ShortId | null) =>
    options(feeCategory, { bankAmount: true, bankTime: true })

  it("MATCH-06.13 MATCH-10.7 a pick on the user's transfer typed at what was sent sets the receiving side to what arrived: with the fee question open no fee part is split there, once answered the fee takes its part on the paying side", () => {
    // From Rainy day to Revolut EUR, typed 100.00 € / 100.00 €; 99.50 € arrived after a 0.50 € fee.
    const transfer = income(
      10000,
      [{ category_id: null, amount__from: eur(10000), amount__to: eur(10000) }],
      {
        account_id__from: RAINY,
      },
    )
    const leg = csv(0, '2026-03-02 03:10:00', 10000, 'From Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      fee: eur(50),
    })
    expect(after(leg, transfer, pick(null))).toEqual({
      from: 10000,
      to: 9950,
      parts: [[null, 10000, 9950]],
    })
    expect(after(leg, transfer, pick(FEES))).toEqual({
      from: 10000,
      to: 9950,
      parts: [
        [null, 9950, 9950],
        [FEES, 50, 0],
      ],
    })
  })

  it("MATCH-06.13 MATCH-06.4 a pick on a row at the till's price that has a fee part of the wrong size sets the fee and what left the account", () => {
    // −40.00 € typed as Groceries −39.50 € and Bank fees −0.50 €; the bank's fee is 0.60 €.
    const payment = csv(0, '2026-03-05 12:00:20', -4000, 'Corner Shop', { fee: eur(60) })
    const row = expense(-4000, '2026-03-05 12:00:00', {
      categories: [part(GROCERIES, 3950), part(FEES, 50)],
    })
    expect(after(payment, row, pick(FEES))).toEqual({
      from: 4060,
      to: 4060,
      parts: [
        [GROCERIES, 4000, 4000],
        [FEES, 60, 60],
      ],
    })
  })

  it('MATCH-06.13 a pick on an income at what was paid whose paying side is in another currency sets the receiving side to what arrived', () => {
    const paid = moneyAmount(4000000, 2, 'AMD')
    const row = income(
      10000,
      [{ category_id: HOUSEHOLD, amount__from: paid, amount__to: eur(10000) }],
      {
        amount__from: paid,
      },
    )
    const t = patched(row, addPatch(topUp(10000, 50), row, pick(FEES)))
    expect([
      t.amount__from,
      t.amount__to.value,
      t.categories.map((c) => c.amount__to.value),
    ]).toEqual([paid, 9950, [9950]])
  })
})

describe("addPatch: a fee on money in, on a transfer of the user's (MTKR-327)", () => {
  /** A part of a transfer: `from` on the paying side, `to` where the money arrives. */
  const leg = (id: ShortId | null, from: number, to: number): CategoryPart => ({
    category_id: id,
    amount__from: eur(from),
    amount__to: eur(to),
  })
  /** The user's transfer from Rainy day to Revolut EUR: `from` paid, `to` arrived, in `parts`. */
  const transfer = (from: number, to: number, parts: CategoryPart[] = [leg(null, from, to)]) =>
    income(to, parts, { account_id__from: RAINY, amount__from: eur(from) })
  /** The top-up the bank shows: 100.00 € paid, a 0.50 € fee taken on the way, 99.50 € arrived. */
  const line = topUp(10000, 50)
  const pick = (feeCategory: ShortId, over: Partial<AddOptions> = {}) =>
    options(feeCategory, { bankAmount: true, bankTime: true, ...over })
  const shaped = {
    from: 10000,
    to: 9950,
    parts: [
      [null, 9950, 9950],
      [FEES, 50, 0],
    ],
  }

  it("MATCH-07.11 the fee goes into a part of its own shaped as the line's transfer holds it: the fee on the paying side, 0 where the money arrives, the moved amount the rest", () => {
    // Typed as what was paid on both sides, or as what was paid and what arrived.
    for (const row of [transfer(10000, 10000), transfer(10000, 9950)]) {
      expect(after(line, row, options(FEES))).toEqual(shaped)
    }
    // A moved amount the user put in a category keeps it.
    expect(
      after(line, transfer(10000, 10000, [leg(OWN_MOVES, 10000, 10000)]), options(FEES)),
    ).toEqual({
      from: 10000,
      to: 9950,
      parts: [
        [OWN_MOVES, 9950, 9950],
        [FEES, 50, 0],
      ],
    })
  })

  it('MATCH-07.11 only the main part, the largest, gives up the fee: a part the user put in another category keeps both its sides', () => {
    expect(
      after(
        line,
        transfer(10000, 10000, [leg(OWN_MOVES, 6000, 6000), leg(HOUSEHOLD, 4000, 4000)]),
        options(FEES),
      ),
    ).toEqual({
      from: 10000,
      to: 9950,
      parts: [
        [OWN_MOVES, 5950, 5950],
        [HOUSEHOLD, 4000, 4000],
        [FEES, 50, 0],
      ],
    })
  })

  it("MATCH-07.11 no second fee part: a part in the answer's category, or one of the user's shaped as a fee of exactly its size (paying side only), is the fee's part, and nothing is taken", () => {
    for (const fee of [FEES, HOUSEHOLD]) {
      const row = transfer(10000, 9950, [leg(null, 9950, 9950), leg(fee, 50, 0)])
      expect({ fee, parts: addPatch(line, row, options(FEES)).categories }).toEqual({
        fee,
        parts: undefined,
      })
    }
    // One of another size (his other bank's 0.70 € fee, typed so) is his: the fee splits off beside it.
    expect(
      after(
        line,
        transfer(10070, 10000, [leg(null, 10000, 10000), leg(HOUSEHOLD, 70, 0)]),
        options(FEES),
      ),
    ).toEqual({
      from: 10070,
      to: 9950,
      parts: [
        [null, 9950, 9950],
        [HOUSEHOLD, 70, 0],
        [FEES, 50, 0],
      ],
    })
  })

  it("MATCH-07.11 MATCH-06.12 an interest line's tax withheld adding to a transfer splits nothing and does not wait on the tax question; its side still ends at what arrived", () => {
    const row = transfer(1200, 900, [leg(null, 1200, 900)])
    expect(addPatch(interest(1200, 300), row, options(TAXES)).categories).toBeUndefined()
    // Typed at the gross on both sides: the side where the money arrives takes the net.
    expect(after(interest(1200, 300), transfer(1200, 1200), options(TAXES))).toEqual({
      from: 1200,
      to: 900,
      parts: [[null, 1200, 900]],
    })
  })

  it("MATCH-07.12 between two currencies the fee's paying side is the fee at the rate the paying total uses, the moved amount the rest", () => {
    // idbank AMD → Revolut EUR, 41,000.00 AMD for the 100.00 € paid: 410 AMD a euro, where the
    // day's rate is 400 (`rateOn`); a 1.20 € fee.
    const fee = topUp(10000, 120)
    for (const arrived of [10000, 9880]) {
      const row = income(
        arrived,
        [{ category_id: null, amount__from: amd(4100000), amount__to: eur(arrived) }],
        {
          account_id__from: IDBANK,
          amount__from: amd(4100000),
        },
      )
      const t = patched(row, addPatch(fee, row, options(FEES)))
      expect({
        arrived,
        from: t.amount__from,
        to: t.amount__to.value,
        parts: t.categories.map((c) => [c.category_id, c.amount__from, c.amount__to.value]),
      }).toEqual({
        arrived,
        from: amd(4100000),
        to: 9880,
        parts: [
          [null, amd(4050800), 9880],
          [FEES, amd(49200), 0],
        ],
      })
    }
    // A part of the user's that holds that fee there exactly, 492.00 AMD → 0, is the fee's part.
    const own = income(
      9880,
      [
        { category_id: null, amount__from: amd(4050800), amount__to: eur(9880) },
        { category_id: HOUSEHOLD, amount__from: amd(49200), amount__to: eur(0) },
      ],
      { account_id__from: IDBANK, amount__from: amd(4100000) },
    )
    expect(addPatch(fee, own, options(FEES)).categories).toBeUndefined()
    // A far side of 0 (no amount there yet, the day had no rate) takes no fee part of 0 → 0; the
    // side where the money arrives still ends at what arrived (MATCH-06.12).
    const none = income(
      10000,
      [{ category_id: null, amount__from: amd(0), amount__to: eur(10000) }],
      {
        account_id__from: IDBANK,
        amount__from: amd(0),
      },
    )
    const t = patched(none, addPatch(fee, none, options(FEES)))
    expect([
      t.amount__to.value,
      t.categories.map((c) => [c.category_id, c.amount__to.value]),
    ]).toEqual([9880, [[null, 9880]]])
  })

  it('MATCH-07.13 a far side smaller than the fee in its currency takes no fee part, and the line is to wait', () => {
    // 1.00 € paid, a 0.80 € fee: 0.20 € arrived, typed as 0.20 € / 0.20 €; or a far side of 0.
    for (const [l, row] of [
      [topUp(100, 80), transfer(20, 20)],
      [line, transfer(0, 9950)],
    ] as const) {
      expect({
        far: row.amount__from.value,
        parts: addPatch(l, row, options(FEES)).categories,
        waits: farBelowFee(l, row),
      }).toEqual({ far: row.amount__from.value, parts: undefined, waits: true })
    }
    // Nor after a pick whose far side a line of the far account bounds, on a side the bank's
    // amounts do not hold: no part takes the fee, and that side ends at what arrived.
    expect(after(topUp(100, 80), transfer(15, 15), pick(FEES, { farBound: true }))).toEqual({
      from: 15,
      to: 20,
      parts: [[null, 15, 20]],
    })
    // A far side that holds the fee, or one in another currency, is not such a side.
    expect(farBelowFee(line, transfer(50, 50))).toBe(false)
    expect(
      farBelowFee(
        line,
        income(10000, [{ category_id: null, amount__from: amd(100), amount__to: eur(10000) }], {
          account_id__from: IDBANK,
          amount__from: amd(100),
        }),
      ),
    ).toBe(false)
  })

  it("MATCH-10.9 the line sets only its own side's amount: the far side's total stays, only its split between the moved amount and the fee changes", () => {
    const patch = addPatch(line, transfer(10000, 10000), options(FEES))
    expect(patch).not.toHaveProperty('amount__from')
    expect(patch.amount__to).toEqual(eur(9950))
    expect(patch.categories?.map((c) => c.amount__from.value)).toEqual([9950, 50])
  })

  it('MATCH-10.10 a far side the user typed at what arrived stays: the fee still takes its part there, and the moved amount the rest of it', () => {
    expect(after(line, transfer(9950, 9950), options(FEES))).toEqual({
      from: 9950,
      to: 9950,
      parts: [
        [null, 9900, 9950],
        [FEES, 50, 0],
      ],
    })
  })

  it('MATCH-10.10 MATCH-10.7 a pick sets the far side to the price unless a line of the far account bounds it, then splits the fee off', () => {
    // Typed 95.00 € / 95.00 €: the far side follows the price, 100.00 €.
    expect(after(line, transfer(9500, 9500), pick(FEES))).toEqual(shaped)
    // Bound by the far account's own line, the far side stays as it is.
    expect(after(line, transfer(9950, 9950), pick(FEES, { farBound: true }))).toEqual({
      from: 9950,
      to: 9950,
      parts: [
        [null, 9900, 9950],
        [FEES, 50, 0],
      ],
    })
  })

  it("MATCH-06.12 a pair's incoming leg with a fee splits it off as a single line does, after an outgoing leg with no fee set its side", () => {
    const out = csv(0, '2026-03-05 10:00:00', -10000, 'To Revolut EUR', {
      kind: 'transfer',
      type: 'Transfer',
      product: 'Deposit',
      pocket: 'Rainy day',
    })
    const row = transfer(9500, 9500)
    const { patch } = pairOnto(
      row,
      [
        { line: out, at: instant('2026-03-05 10:00:00') },
        { line, at: instant('2026-03-05 10:00:00') },
      ],
      { merchant: null, feeCategory: FEES, bankAmount: true, bankTime: false, note: null },
    )
    const t = patched(row, patch)
    expect({
      from: t.amount__from.value,
      to: t.amount__to.value,
      parts: t.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value]),
    }).toEqual(shaped)
  })
})

describe("addPatch: both legs of a transfer of the user's carry a fee (MTKR-327)", () => {
  /** Rainy day → Revolut EUR, typed 100.00 € / 100.00 € with no category. */
  const row = income(
    10000,
    [{ category_id: null, amount__from: eur(10000), amount__to: eur(10000) }],
    { account_id__from: RAINY },
  )
  /** Rainy day's own line: Amount −100.00 €, its fee 0.20 €: 100.20 € left. */
  const out = csv(0, '2026-03-05 10:00:00', -10000, 'To Revolut EUR', {
    kind: 'transfer',
    type: 'Transfer',
    fee: eur(20),
  })
  /** Revolut's line: 100.00 € sent, a 0.50 € fee taken on the way, 99.50 € arrived. */
  const into = topUp(10000, 50)
  const shown = (t: Transaction) => ({
    from: t.amount__from.value,
    to: t.amount__to.value,
    parts: t.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value]),
  })
  const inOrder = (first: ParsedLine, second: ParsedLine) =>
    shown(
      patched(
        row,
        inTurn(
          row,
          {},
          [first, second].map((l) => (r: Transaction) => addPatch(l, r, options(FEES))),
        ).patch,
      ),
    )

  it('MATCH-06.12 whichever line adds first, each side ends at what moved on its account: the first fee in its part, the second inside the main part', () => {
    // Revolut's line first: its fee splits off; Rainy day's then raises its side to 100.20 €.
    expect(inOrder(into, out)).toEqual({
      from: 10020,
      to: 9950,
      parts: [
        [null, 9970, 9950],
        [FEES, 50, 0],
      ],
    })
    // Rainy day's line first: its fee splits off; Revolut's then lowers its side to 99.50 €.
    const outFirst = {
      from: 10020,
      to: 9950,
      parts: [
        [null, 10000, 9950],
        [FEES, 20, 0],
      ],
    }
    expect(inOrder(out, into)).toEqual(outFirst)
    // As a pair: the out leg first, as a pair always adds.
    const { patch } = pairOnto(
      row,
      [
        { line: out, at: instant('2026-03-05 10:00:00') },
        { line: into, at: instant('2026-03-05 10:00:00') },
      ],
      { merchant: null, feeCategory: FEES, bankAmount: false, bankTime: false, note: null },
    )
    expect(shown(patched(row, patch))).toEqual(outFirst)
  })

  it('MATCH-06.12 a side that holds none of the bank amounts is the user’s: it stays', () => {
    const typed = income(
      9000,
      [{ category_id: null, amount__from: eur(9000), amount__to: eur(9000) }],
      { account_id__from: RAINY },
    )
    expect(addPatch(into, typed, options(FEES)).amount__to).toBeUndefined()
  })
})

/** The row after a patch: its two totals and its parts, [category, from, to], in cents. */
const shownAfter = (row: Transaction, patch: Parameters<typeof patched>[1]) => {
  const t = patched(row, patch)
  return {
    from: t.amount__from.value,
    to: t.amount__to.value,
    parts: t.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value]),
  }
}
const same = (id: ShortId) => id
/** A part of a row with another amount on each side: `from` paid, `to` arrived. */
const sides = (id: ShortId | null, from: number, to: number): CategoryPart => ({
  category_id: id,
  amount__from: eur(from),
  amount__to: eur(to),
})

describe('completePatch and feeChangePatch: a fee on money in (MTKR-325)', () => {
  it('MATCH-06.15 a pending top-up completed with a fee puts it in a part paid on the way, taken from the main part alone', () => {
    // Imported pending as an income of 50.00 € in Household; he split 20.00 € off into Food.
    const row = income(5000, [part(HOUSEHOLD, 3000), part(FOOD, 2000)])
    // The completed line: 50.00 € paid, a 0.40 € fee taken on the way, 49.60 € arrived.
    expect(shownAfter(row, completePatch(topUp(5000, 40), row, FEES, false))).toEqual({
      from: 5000,
      to: 4960,
      parts: [
        [HOUSEHOLD, 2960, 2960],
        [FOOD, 2000, 2000],
        [FEES, 40, 0],
      ],
    })
  })

  it('MATCH-06.15 MATCH-06.13 a pending top-up completed at another amount: as with "Use the bank\'s amount", the parts follow what arrived in proportion and the fee part goes beside them', () => {
    const row = income(5000, [part(HOUSEHOLD, 3000), part(FOOD, 2000)])
    // 60.00 € paid, 0.40 € fee: 59.60 € arrived.
    expect(shownAfter(row, completePatch(topUp(6000, 40), row, FEES, false))).toEqual({
      from: 6000,
      to: 5960,
      parts: [
        [HOUSEHOLD, 3576, 3576],
        [FOOD, 2384, 2384],
        [FEES, 40, 0],
      ],
    })
  })

  it('MATCH-06.15 a top-up seen again with another fee: the fee part the line wrote takes it, and what arrived comes off the main part', () => {
    const row = income(4960, [part(HOUSEHOLD, 2960), part(FOOD, 2000), sides(FEES, 40, 0)], {
      amount__from: eur(5000),
    })
    const written: WrittenFields = { fee_part: sides(FEES, 40, 0) as WrittenFields['fee_part'] }
    expect(shownAfter(row, feeChangePatch(topUp(5000, 50), row, written, FEES, same))).toEqual({
      from: 5000,
      to: 4950,
      parts: [
        [HOUSEHOLD, 2950, 2950],
        [FOOD, 2000, 2000],
        [FEES, 50, 0],
      ],
    })
  })

  it('MATCH-06.15 an interest line seen again with another tax: the tax part the line wrote takes it, the gross stays in the main part', () => {
    // 2.00 € gross with 0.50 € tax withheld: 1.50 € arrived; now 0.60 € tax, 1.40 € arrived.
    const row = income(150, [part(INTEREST, 200), part(TAXES, -50)])
    const written: WrittenFields = { fee_part: part(TAXES, -50) as WrittenFields['fee_part'] }
    // The fee question's answer does not matter: the part keeps the category it was written in.
    for (const answer of [FEES, null]) {
      expect(
        shownAfter(row, feeChangePatch(interest(200, 60), row, written, answer, same)),
      ).toEqual({
        from: 140,
        to: 140,
        parts: [
          [INTEREST, 200, 200],
          [TAXES, -60, -60],
        ],
      })
    }
  })

  it('MATCH-06.15 a tax that falls to 0 removes the tax part the line wrote: the gross arrives whole', () => {
    const row = income(150, [part(INTEREST, 200), part(TAXES, -50)])
    const written: WrittenFields = { fee_part: part(TAXES, -50) as WrittenFields['fee_part'] }
    expect(shownAfter(row, feeChangePatch(interest(200, 0), row, written, TAXES, same))).toEqual({
      from: 200,
      to: 200,
      parts: [[INTEREST, 200, 200]],
    })
  })

  it('MATCH-06.15 a fee part the line wrote that the user resized is his: a changed fee leaves his row', () => {
    const row = income(4970, [part(HOUSEHOLD, 4970), sides(FEES, 30, 0)], {
      amount__from: eur(5000),
    })
    const written: WrittenFields = { fee_part: sides(FEES, 40, 0) as WrittenFields['fee_part'] }
    expect(feeChangePatch(topUp(5000, 50), row, written, FEES, same)).toBeNull()
  })

  it("MATCH-06.15 a pending top-up completed on a transfer of the user's: the fee takes MATCH-07.10's shape, the paying side's total kept", () => {
    // Rainy day → Revolut EUR, 50.00 € / 50.00 €, the pending top-up added to it.
    const row = income(5000, [sides(null, 5000, 5000)], { account_id__from: RAINY })
    expect(
      shownAfter(row, completePatch(topUp(5000, 40), row, FEES, false, null, {}, true)),
    ).toEqual({
      from: 5000,
      to: 4960,
      parts: [
        [null, 4960, 4960],
        [FEES, 40, 0],
      ],
    })
  })

  it('MATCH-06.15 MATCH-07.12 on a transfer whose paying side is in another currency, the fee is taken at the rate that side pays', () => {
    // From the AMD account: 20,500.00 AMD for 50.00 €; 0.40 € fee: 164.00 AMD.
    const row = income(
      5000,
      [{ category_id: null, amount__from: amd(2050000), amount__to: eur(5000) }],
      {
        account_id__from: IDBANK,
        amount__from: amd(2050000),
      },
    )
    const t = patched(row, completePatch(topUp(5000, 40), row, FEES, false, null, {}, true))
    expect([
      t.amount__from,
      t.amount__to,
      t.categories.map((c) => [c.category_id, c.amount__from, c.amount__to]),
    ]).toEqual([
      amd(2050000),
      eur(4960),
      [
        [null, amd(2033600), eur(4960)],
        [FEES, amd(16400), eur(0)],
      ],
    ])
  })

  it('MATCH-06.15 with the question open the completion splits nothing yet: only what arrived is set', () => {
    const row = income(5000, [part(HOUSEHOLD, 5000)])
    const t = patched(row, completePatch(topUp(5000, 40), row, null, false))
    expect(t.categories.every((c) => c.category_id === HOUSEHOLD)).toBe(true)
    expect(t.amount__to.value).toBe(4960)
  })
})

describe("completePatch and feeChangePatch: a part of the user's that holds the fee (MTKR-326)", () => {
  /** −40.60 € typed as Groceries −40.00 € and Household −0.60 €: he put the fee into Household. */
  const row = expense(-4060, '2026-03-05 12:00:00', {
    categories: [part(GROCERIES, 4000), part(HOUSEHOLD, 60)],
  })
  const paid = (fee: number) =>
    csv(0, '2026-03-05 12:00:20', -4000, 'Corner Shop', { fee: eur(fee) })
  /** What the recorded line had: its fee and what it moved. */
  const was = (fee: number, moved: number) => ({ fee: eur(fee), moved: eur(moved) })

  it("MATCH-06.14 a completion at the same fee keeps the user's part as the fee's: nothing is split off beside it, with the question open or answered", () => {
    for (const answer of [FEES, null]) {
      expect({ answer, ...shownAfter(row, completePatch(paid(60), row, answer, false)) }).toEqual({
        answer,
        from: 4060,
        to: 4060,
        parts: [
          [GROCERIES, 4000, 4000],
          [HOUSEHOLD, 60, 60],
        ],
      })
    }
  })

  it("MATCH-06.14 a completion at another fee than the pending line's: the user's part follows the bank's fee, the price stays where it was", () => {
    // The pending line's fee was 0.60 €, the size of his Household part.
    expect(
      shownAfter(row, completePatch(paid(70), row, FEES, false, null, {}, false, was(60, 4060))),
    ).toEqual({
      from: 4070,
      to: 4070,
      parts: [
        [GROCERIES, 4000, 4000],
        [HOUSEHOLD, 70, 70],
      ],
    })
  })

  it("MATCH-06.14 a seen line whose fee changed: the user's part follows the bank's fee", () => {
    for (const answer of [FEES, null]) {
      expect({
        answer,
        ...shownAfter(row, feeChangePatch(paid(70), row, {}, answer, same, false, was(60, 4060))),
      }).toEqual({
        answer,
        from: 4070,
        to: 4070,
        parts: [
          [GROCERIES, 4000, 4000],
          [HOUSEHOLD, 70, 70],
        ],
      })
    }
  })

  it("MATCH-06.14 money in: interest whose tax the user typed into a part of his own follows the bank's tax", () => {
    // 9.00 € typed as Interest 12.00 € and Household −3.00 €; the tax is now 3.50 €.
    const typed = income(900, [part(INTEREST, 1200), part(HOUSEHOLD, -300)])
    expect(
      shownAfter(
        typed,
        feeChangePatch(interest(1200, 350), typed, {}, TAXES, same, false, was(300, 900)),
      ),
    ).toEqual({
      from: 850,
      to: 850,
      parts: [
        [INTEREST, 1200, 1200],
        [HOUSEHOLD, -350, -350],
      ],
    })
    expect(shownAfter(typed, completePatch(interest(1200, 300), typed, TAXES, false))).toEqual({
      from: 900,
      to: 900,
      parts: [
        [INTEREST, 1200, 1200],
        [HOUSEHOLD, -300, -300],
      ],
    })
  })

  it("MATCH-06.14 MATCH-06.10 a row at the till's price is not such a row: a part of the fee's size there is his, and the fee splits off beside it", () => {
    // −40.00 € typed as Groceries −39.40 € and Household −0.60 €; the pending line had no fee.
    const till = expense(-4000, '2026-03-05 12:00:00', {
      categories: [part(GROCERIES, 3940), part(HOUSEHOLD, 60)],
    })
    for (const patch of [
      completePatch(paid(60), till, FEES, false, null, {}, false, was(0, 4000)),
      feeChangePatch(paid(60), till, {}, FEES, same, false, was(0, 4000)),
    ]) {
      expect(shownAfter(till, patch)).toEqual({
        from: 4060,
        to: 4060,
        parts: [
          [GROCERIES, 3940, 3940],
          [HOUSEHOLD, 60, 60],
          [FEES, 60, 60],
        ],
      })
    }
  })

  it("MATCH-06.14 a part that did not hold the line's fee before is not the fee's: the new fee splits off beside it", () => {
    // −41.00 € typed as Groceries −40.00 € and Household −1.00 €; the pending line's fee was 0.60 €.
    const other = expense(-4100, '2026-03-05 12:00:00', {
      categories: [part(GROCERIES, 4000), part(HOUSEHOLD, 100)],
    })
    const after = shownAfter(
      other,
      completePatch(paid(70), other, FEES, false, null, {}, false, was(60, 4060)),
    )
    expect(after.from).toBe(4070)
    expect(after.parts).toContainEqual([FEES, 70, 70])
  })
})

describe('addPatch: "Use the bank\'s amount" or a pick on money in whose fee part has another size (MTKR-325)', () => {
  const pick = (feeCategory: ShortId) => options(feeCategory, { bankAmount: true, bankTime: true })

  it("MATCH-06.13 a pick of interest whose tax part has another size: the tax part takes the bank's tax, the main part the gross", () => {
    // 9.00 € typed as Interest 11.00 € and Taxes −2.00 €; the bank: 12.00 € gross, 3.00 € tax.
    expect(
      after(
        interest(1200, 300),
        income(900, [part(INTEREST, 1100), part(TAXES, -200)]),
        pick(TAXES),
      ),
    ).toEqual({
      from: 900,
      to: 900,
      parts: [
        [INTEREST, 1200, 1200],
        [TAXES, -300, -300],
      ],
    })
  })

  it('MATCH-06.13 "Use the bank\'s amount" on interest at neither amount whose tax part has another size', () => {
    expect(
      after(
        interest(1200, 300),
        income(950, [part(INTEREST, 1150), part(TAXES, -200)]),
        options(TAXES, { bankAmount: true }),
      ),
    ).toEqual({
      from: 900,
      to: 900,
      parts: [
        [INTEREST, 1200, 1200],
        [TAXES, -300, -300],
      ],
    })
  })

  it("MATCH-06.13 a pick of a top-up whose fee part has another size: the fee part takes the bank's fee", () => {
    const row = income(9970, [part(HOUSEHOLD, 9970), sides(FEES, 30, 0)], {
      amount__from: eur(10000),
    })
    expect(after(topUp(10000, 50), row, pick(FEES))).toEqual({
      from: 10000,
      to: 9950,
      parts: [
        [HOUSEHOLD, 9950, 9950],
        [FEES, 50, 0],
      ],
    })
  })
})

describe('a later write of the paying line keeps the fee part the incoming line put on a transfer (MTKR-325)', () => {
  // Rainy day → Revolut EUR, typed 100.00 € / 100.00 €. Rainy day's pending −100.00 € was added to
  // it; Revolut's top-up (100.00 € paid, a 0.50 € fee taken on the way) then made it 100.00 € →
  // 99.50 €: no category 99.50 € → 99.50 €, Bank fees 0.50 € → 0.00 €.
  const row = income(9950, [sides(null, 9950, 9950), sides(FEES, 50, 0)], {
    account_id__from: RAINY,
    amount__from: eur(10000),
  })
  const rainy = (cents: number, fee: number) =>
    csv(0, '2026-03-05 10:00:00', cents, 'To Revolut EUR', {
      kind: 'transfer',
      type: 'Transfer',
      fee: eur(fee),
    })

  it('MATCH-06.16 completed at −101.00 € with no fee: the main part takes the change, the fee part stays', () => {
    expect(
      shownAfter(row, completePatch(rainy(-10100, 0), row, FEES, false, null, {}, true)),
    ).toEqual({
      from: 10100,
      to: 9950,
      parts: [
        [null, 10050, 9950],
        [FEES, 50, 0],
      ],
    })
  })

  it('MATCH-06.16 completed at −100.00 € with its own 0.20 € fee: no second fee part, the main part takes it', () => {
    expect(
      shownAfter(row, completePatch(rainy(-10000, 20), row, FEES, false, null, {}, true)),
    ).toEqual({
      from: 10020,
      to: 9950,
      parts: [
        [null, 9970, 9950],
        [FEES, 50, 0],
      ],
    })
  })

  it('MATCH-06.16 a pick by the paying line keeps it too', () => {
    expect(
      after(
        rainy(-10000, 20),
        row,
        options(FEES, { bankAmount: true, bankTime: true, farBound: true }),
      ),
    ).toEqual({
      from: 10020,
      to: 9950,
      parts: [
        [null, 9970, 9950],
        [FEES, 50, 0],
      ],
    })
  })

  it("MATCH-06.16 the paying line's fee changed later: the main part takes the change", () => {
    // Rainy day's line added with its 0.20 € fee inside the main part (MATCH-06.12); now 0.30 €.
    const both = {
      ...row,
      amount__from: eur(10020),
      categories: [sides(null, 9970, 9950), sides(FEES, 50, 0)],
    }
    expect(shownAfter(both, feeChangePatch(rainy(-10000, 30), both, {}, FEES, same, true))).toEqual(
      {
        from: 10030,
        to: 9950,
        parts: [
          [null, 9980, 9950],
          [FEES, 50, 0],
        ],
      },
    )
  })
})

describe("on a transfer, the user's own fee part follows the bank's fee; the other account's line's stays (MTKR-325)", () => {
  // Revolut EUR → Cash, typed 61.00 € → 60.00 € with his own fee part: Bank fees 1.00 € → 0.
  const typedTransfer = (fee: CategoryPart) =>
    expense(-6000, '2026-03-05 10:00:00', {
      account_id__to: CASH,
      amount__from: eur(6100),
      categories: [sides(null, 6000, 6000), fee],
    })
  /** The withdrawal: −60.00 €, the bank's fee `fee`. */
  const atm = (fee: number) =>
    csv(0, '2026-03-05 10:00:20', -6000, 'Cash at Main St', {
      kind: 'atm',
      type: 'ATM',
      fee: eur(fee),
    })
  const was = { fee: eur(100), moved: eur(6100) }
  const followed = (fee: ShortId) => ({
    from: 6150,
    to: 6000,
    parts: [
      [null, 6000, 6000],
      [fee, 150, 0],
    ],
  })
  const kept = {
    from: 6150,
    to: 6000,
    parts: [
      [null, 6050, 6000],
      [FEES, 100, 0],
    ],
  }
  const pick = (farFee?: ShortId | null) =>
    options(FEES, {
      bankAmount: true,
      bankTime: true,
      farBound: true,
      ...(farFee !== undefined ? { farFee } : {}),
    })

  it("MATCH-06.16 a pick: his fee part takes the bank's fee; one the far account's line wrote, or one whose owner is not known yet, stays", () => {
    const row = typedTransfer(sides(FEES, 100, 0))
    expect(after(atm(150), row, pick(null))).toEqual(followed(FEES))
    expect(after(atm(150), row, pick(FEES))).toEqual(kept)
    expect(after(atm(150), row, pick())).toEqual(kept)
  })

  it("MATCH-06.16 MATCH-06.14 a completion or a changed fee: his fee part follows the bank's fee, in the fee category or in one of his own", () => {
    for (const id of [FEES, HOUSEHOLD]) {
      const row = typedTransfer(sides(id, 100, 0))
      expect(
        shownAfter(row, completePatch(atm(150), row, FEES, false, null, {}, true, was, null)),
      ).toEqual(followed(id))
      expect(
        shownAfter(row, feeChangePatch(atm(150), row, {}, FEES, same, true, was, null)),
      ).toEqual(followed(id))
    }
    // The far account's line wrote it: it stays, and the main part takes the difference.
    const row = typedTransfer(sides(FEES, 100, 0))
    expect(
      shownAfter(row, completePatch(atm(150), row, FEES, false, null, {}, true, was, FEES)),
    ).toEqual(kept)
  })

  it("MATCH-06.16 money in: a pick of a top-up on his transfer whose fee part he typed at another size: the part takes the bank's fee in MATCH-07.10's shape; the far account's line's stays", () => {
    // Rainy day → Revolut EUR typed 100.00 € → 99.70 €, his Bank fees 0.30 € → 0.
    const row = income(9970, [sides(null, 9970, 9970), sides(FEES, 30, 0)], {
      account_id__from: RAINY,
      amount__from: eur(10000),
    })
    expect(after(topUp(10000, 50), row, pick(null))).toEqual({
      from: 10000,
      to: 9950,
      parts: [
        [null, 9950, 9950],
        [FEES, 50, 0],
      ],
    })
    expect(after(topUp(10000, 50), row, pick(FEES))).toEqual({
      from: 10000,
      to: 9950,
      parts: [
        [null, 9970, 9950],
        [FEES, 30, 0],
      ],
    })
  })
})
