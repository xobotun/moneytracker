import { describe, expect, it } from 'vitest'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { asShortId } from '@/db/shortId'
import { applyBulk, editWith, type BulkContext } from '../bulkEdit'
import { FEE_STAND_IN } from '../keptEdit'

// MTKR-350: the pure part of the bulk edit. Every value is made up.

const id = (s: string) => asShortId(s.padEnd(12, 'x'))
const REVOLUT = id('revolut')
const RAINY = id('rainy')
const HOLIDAY = id('holiday')
const USD = id('usd')
const GROC = id('groceries')
const HOUSE = id('household')
const eur = (value: number) => ({ value, scale: 2, currency: 'EUR' })

const ctx: BulkContext = {
  own: REVOLUT,
  skip: new Set<string>(),
  currencyOf: (a) => (a === USD ? 'USD' : 'EUR'),
}

const expense = (over: Partial<TransactionCreateInput> = {}): TransactionCreateInput =>
  ({
    account_id__from: REVOLUT,
    account_id__to: null,
    amount__from: eur(-1000),
    amount__to: eur(-1000),
    merchant_id: null,
    categories: [{ category_id: GROC, amount__from: eur(-1000), amount__to: eur(-1000) }],
    ...over,
  }) as TransactionCreateInput

const transfer = (): TransactionCreateInput =>
  expense({
    account_id__to: RAINY,
    amount__to: eur(1000),
    categories: [{ category_id: null, amount__from: eur(-1000), amount__to: eur(1000) }],
  })

describe('applyBulk', () => {
  it('STAGE-02.8 puts the category on the largest part that is not a fee part, and leaves the others', () => {
    const input = expense({
      categories: [
        { category_id: FEE_STAND_IN.fee, amount__from: eur(-15), amount__to: eur(-15) },
        { category_id: GROC, amount__from: eur(-700), amount__to: eur(-700) },
        { category_id: null, amount__from: eur(-285), amount__to: eur(-285) },
      ],
    })
    const made = applyBulk(input, { category: HOUSE }, ctx)
    expect(made).toHaveProperty('input')
    const parts = (made as { input: TransactionCreateInput }).input.categories
    expect(parts.map((p) => p.category_id)).toEqual([FEE_STAND_IN.fee, HOUSE, null])
  })

  it('STAGE-02.8 a line that is all fee has no main part: it is left as it is', () => {
    const input = expense({
      categories: [{ category_id: FEE_STAND_IN.fee, amount__from: eur(-1000), amount__to: eur(-1000) }],
    })
    expect(applyBulk(input, { category: HOUSE }, ctx)).toEqual({ skip: 'category' })
  })

  it('STAGE-02.10 a transfer takes neither a category nor a merchant', () => {
    expect(applyBulk(transfer(), { category: HOUSE }, ctx)).toEqual({ skip: 'category' })
    expect(applyBulk(transfer(), { merchant: id('shop') }, ctx)).toEqual({ skip: 'merchant' })
  })

  it('STAGE-02.9 an account field changes the far side of a transfer, in the same currency', () => {
    const made = applyBulk(transfer(), { to: HOLIDAY }, ctx) as { input: TransactionCreateInput }
    expect(made.input.account_id__to).toBe(HOLIDAY)
    expect(made.input.account_id__from).toBe(REVOLUT)
  })

  it('STAGE-02.9 the statement’s own account, another currency and an expense are refused', () => {
    expect(applyBulk(transfer(), { from: HOLIDAY }, ctx)).toEqual({ skip: 'account' })
    expect(applyBulk(transfer(), { to: USD }, ctx)).toEqual({ skip: 'account' })
    expect(applyBulk(expense(), { to: HOLIDAY }, ctx)).toEqual({ skip: 'account' })
  })

  it('STAGE-02.10 takes every field or none: a refused field leaves the whole line unchanged', () => {
    expect(applyBulk(transfer(), { to: HOLIDAY, category: HOUSE }, ctx)).toEqual({ skip: 'category' })
  })
})

describe('editWith', () => {
  it('STAGE-02.8 keeps a fee part waiting on its question as waiting, not as a category', () => {
    const input = expense({
      categories: [
        { category_id: HOUSE, amount__from: eur(-985), amount__to: eur(-985) },
        { category_id: FEE_STAND_IN.fee, amount__from: eur(-15), amount__to: eur(-15) },
      ],
    })
    const edit = editWith(undefined, input, ['fee'])
    expect(edit.input.categories.map((c) => c.category_id)).toEqual([HOUSE])
    expect(edit.waiting).toEqual([{ slot: 'fee', from: eur(-15), to: eur(-15) }])
    expect(edit.fee_slots).toEqual(['fee'])
  })
})
