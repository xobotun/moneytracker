import { describe, expect, it } from 'vitest'
import type { ShortId } from '@/db/shortId'
import type { CategoryPart, Transaction } from '@/db/types'
import { addPatch, lineFeeSlot, patched, type AddOptions } from '../reviewPatch'
import type { ParsedLine } from '../types'
import {
  csv,
  eur,
  expense,
  FEES,
  HOUSEHOLD,
  INTEREST,
  OWN_MOVES,
  RAINY,
  REVOLUT,
  TAXES,
} from './reviewFixtures'

// What a line of money in adds to a row the user already has when it carries a fee: an interest
// line's tax withheld, or a fee taken on the way (MTKR-317). Pure: `addPatch` over made-up rows.
// Every value is made up.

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
