import { describe, it, expect } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { addInput } from '@/import/moneylover/transfers'
import { mlLine } from '@/import/moneylover/__tests__/mlFixtures'
import { autoNoteText } from '../autoNote'

// Every value is made up (never copied from a real export).

describe('autoNoteText of a row the MoneyLover import added', () => {
  it('MLOVER-07.3 says where the row came from and MoneyLover\'s category', () => {
    const market = mlLine({
      product: 'Wallet',
      amount: moneyAmount(-960, 2, 'EUR'),
      text: 'Market',
      date: '2026-11-05',
      ml: { category: 'Groceries', transfer: null, transfer_category: false, adjustment: false },
    })
    const input = addInput(market, asShortId('mlAcctWalt01'), asShortId('mlCatGroc001'), 'Europe/Berlin')
    expect(autoNoteText(input.description__auto!)).toBe('Statement: MoneyLover\nCategory: Groceries')
  })
})
