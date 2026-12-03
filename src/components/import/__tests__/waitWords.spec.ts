import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { amountPieces, durationWords, sameDecision } from '../waitWords'

const eur = (value: number, scale = 2) => moneyAmount(value, scale, 'EUR')

describe('amountPieces', () => {
  it('picks out the review’s amounts, by symbol or code, signed', () => {
    expect(
      amountPieces(
        'Two of your rows fit: −7.90 € at 18:30 and 8000 AMD at 18:31.',
        ['EUR', 'AMD'],
        'EUR',
      ),
    ).toEqual([
      'Two of your rows fit: ',
      eur(-790),
      ' at 18:30 and ',
      moneyAmount(8000, 0, 'AMD'),
      ' at 18:31.',
    ])
  })

  it('reads a decimal without a currency in the line’s own, and leaves percentages, counts and times', () => {
    expect(
      amountPieces(
        'Your row: same day, 10 h 28 min apart, the fee explains 0.15, 1.7 % apart in EUR, 2 completed lines.',
        ['EUR'],
        'EUR',
      ),
    ).toEqual([
      'Your row: same day, 10 h 28 min apart, the fee explains ',
      eur(15),
      ', 1.7 % apart in EUR, 2 completed lines.',
    ])
  })

  it('leaves a text with no amount whole', () => {
    expect(amountPieces('Names no pocket: Rainy day?', ['EUR'], 'EUR')).toEqual([
      'Names no pocket: Rainy day?',
    ])
  })
})

describe('durationWords', () => {
  it('says a gap in the largest unit that keeps it short', () => {
    expect([20, 45, 600, 3 * 3600 + 60, 9 * 86_400].map(durationWords)).toEqual([
      '20 s',
      '45 s',
      '10 min',
      '3 h',
      '9 days',
    ])
  })
})

describe('sameDecision', () => {
  it('compares the fields, not the object', () => {
    const id = '0194a000-0000-7000-8000-000000000001' as never
    expect(
      sameDecision(
        { kind: 'add', transaction_id: id, use_bank_amount: false },
        { use_bank_amount: false, transaction_id: id, kind: 'add' },
      ),
    ).toBe(true)
    expect(
      sameDecision(
        { kind: 'add', transaction_id: id, use_bank_amount: false },
        { kind: 'add', transaction_id: id, use_bank_amount: true },
      ),
    ).toBe(false)
    expect(
      sameDecision(
        { kind: 'update_pending', overwrite: true },
        { kind: 'update_pending', overwrite: true, transaction_id: id },
      ),
    ).toBe(false)
    expect(sameDecision({ kind: 'separate' }, null)).toBe(false)
  })
})
