import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { CategoryPart, Transaction } from '@/db/types'
import { addPatch, lineFeeSlot, patched, type AddOptions } from '../reviewPatch'
import type { ParsedLine } from '../types'
import {
  CASH,
  csv,
  eur,
  expense,
  FEES,
  GROCERIES,
  HOUSEHOLD,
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

  it("splits nothing without the answer, onto a transfer of the user's, or for a line seen through a bridge", () => {
    const line = interest(1200, 300)
    const row = income(900, [part(INTEREST, 900)])
    expect(addPatch(line, row, options(null)).categories).toBeUndefined()
    expect(addPatch(line, row, options(TAXES, { splitFee: false })).categories).toBeUndefined()
    // A transfer's other side is another account's, which only its own line or the user changes.
    const transfer = income(9950, [part(OWN_MOVES, 9950)], { account_id__from: RAINY })
    const leg = csv(0, '2026-03-02 03:10:00', 10000, 'From Rainy day', {
      kind: 'transfer',
      type: 'Transfer',
      fee: eur(50),
    })
    expect(addPatch(leg, transfer, options(FEES)).categories).toBeUndefined()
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

  it('MATCH-06.9 MATCH-06.3 a fee split off what the user typed is taken from the main part only: a part he put in another category keeps its amount', () => {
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

  it("MATCH-06.9 MATCH-06.4 on a split row typed at the till's price the parts stay and the fee is added beside them", () => {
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

  it("MATCH-06.9 MATCH-05.4 \"Use the bank's amount\" on a row that holds none of the bank's amounts changes the parts other than the fee's in proportion to the price, and adds the fee part", () => {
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

  it("MATCH-06.4 MATCH-06.9 a pick on a split row that already holds one of the bank's amounts scales nothing: the fee splits off as on a plain add", () => {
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

  it("MATCH-06.9 MATCH-10.5 on a transfer of the user's the fee comes off the main part on the side money leaves, 0 on the other side", () => {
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

  it('MATCH-06.8 MATCH-06.9 a pick on interest typed at the gross scales nothing: the parts stay and the tax part goes beside them', () => {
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

  it('MATCH-06.8 MATCH-06.9 a pick on a top-up typed at what was paid scales nothing: the fee comes off the main part alone', () => {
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

  it('MATCH-06.8 MATCH-06.9 "Use the bank\'s amount" on interest that holds none of the bank\'s amounts scales the parts to the gross, then adds the tax part', () => {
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
  const pick = (feeCategory: ShortId) => options(feeCategory, { bankAmount: true, bankTime: true })

  it("MATCH-06.9 MATCH-10.7 a pick on the user's transfer typed at what was sent sets the receiving side to what arrived, though no fee part is split there", () => {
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
    expect(after(leg, transfer, pick(FEES))).toEqual({
      from: 10000,
      to: 9950,
      parts: [[null, 10000, 9950]],
    })
  })

  it("MATCH-06.9 MATCH-06.4 a pick on a row at the till's price that has a fee part of the wrong size sets the fee and what left the account", () => {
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

  it('MATCH-06.9 a pick on an income at what was paid whose paying side is in another currency sets the receiving side to what arrived', () => {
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
