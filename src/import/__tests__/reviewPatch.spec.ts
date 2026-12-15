import { describe, expect, it } from 'vitest'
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

  it('MATCH-06.9 MATCH-05.4 "Use the bank\'s amount" changes the parts in proportion to what left the account, then takes the fee from the main part', () => {
    // 50.00 typed as Groceries 40.00 and Household 10.00; 40.60 left the account: 0.812 of each.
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
        [GROCERIES, 3188, 3188],
        [HOUSEHOLD, 812, 812],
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
