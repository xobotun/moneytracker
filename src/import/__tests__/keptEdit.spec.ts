import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { FEE_STAND_IN, mainCategoryOf } from '../keptEdit'

// An edit's main category (`mainCategoryOf`): what the other lines of its text follow
// (MATCH-14.12) and what an "Always" rule gives (STAGE-04.9). Made-up ids and amounts.

const INTEREST = 'catInterest1' as ShortId
const TAXES = 'catTaxes0001' as ShortId
const FEES = 'catBankFees1' as ShortId
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

/** An income of `total` cents with these parts. */
function edit(total: number, parts: [ShortId | null, number][]): TransactionCreateInput {
  return {
    account_id__from: null,
    account_id__to: 'accRevolutEU' as ShortId,
    amount__from: eur(total),
    amount__to: eur(total),
    transaction_at: { local: '2026-11-02T03:10:00.000+01:00', zone: 'Europe/Berlin' },
    transaction_at_source: 'bank',
    date_override: null,
    tags: [],
    categories: parts.map(([id, c]) => ({
      category_id: id,
      amount__from: eur(c),
      amount__to: eur(c),
    })),
    location_lat: null,
    location_lon: null,
    location_id: null,
  } as unknown as TransactionCreateInput
}
const skip = new Set<string>([TAXES, FEES])

describe('mainCategoryOf', () => {
  it('MATCH-14.12 is the largest part outside the fee and tax categories', () => {
    expect(
      mainCategoryOf(
        edit(30, [
          [INTEREST, 31],
          [TAXES, -1],
        ]),
        skip,
      ),
    ).toBe(INTEREST)
  })

  it('MATCH-14.12 never falls back to the tax when the main part has no category: nothing to follow', () => {
    expect(
      mainCategoryOf(
        edit(30, [
          [null, 31],
          [TAXES, -1],
        ]),
        skip,
      ),
    ).toBeNull()
  })

  it('MATCH-14.12 never falls back to the fee beside a part waiting on its question or a main part with no category', () => {
    expect(
      mainCategoryOf(
        edit(2350, [
          [FEE_STAND_IN.fee, 2300],
          [FEES, 50],
        ]),
        skip,
      ),
    ).toBeNull()
    // The parts leave the main part out: it has no category yet.
    expect(mainCategoryOf(edit(2350, [[FEES, 50]]), skip)).toBeNull()
  })

  it('gives none when the largest part has no category, never the fee beside it (MTKR-291)', () => {
    // An ATM withdrawal kept as no category 100.00 € moved and Bank fees 2.00 € on the paying side.
    const atm = edit(10200, [[FEES, 200]])
    atm.categories.unshift({ category_id: null, amount__from: eur(10000), amount__to: eur(10000) })
    expect(mainCategoryOf(atm, skip)).toBeNull()
    expect(mainCategoryOf(atm, new Set<string>())).toBeNull()
  })

  it('MATCH-14.12 a line that is all fee gives its fee category', () => {
    expect(mainCategoryOf(edit(799, [[FEES, 799]]), skip)).toBe(FEES)
  })
})
