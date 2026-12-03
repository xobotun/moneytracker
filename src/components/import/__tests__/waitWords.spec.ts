import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { Review, ReviewLine, StagedLine } from '@/import/types'
import { amountPieces, durationWords, holderOfRow, lineWords, sameDecision } from '../waitWords'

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

describe('the one copy of "which line holds this row" and the line words', () => {
  const lineOn = (ref: string, account: string, proposal: unknown) =>
    ({ ref, account_id: account, proposal }) as unknown as ReviewLine
  const review = {
    lines: [
      lineOn('a', 'acc1', { action: 'add', transaction_id: 't1' }),
      lineOn('b', 'acc1', { action: 'ignore' }),
      lineOn('c', 'acc2', { action: 'delete', transaction_id: 't1' }),
    ],
  } as unknown as Review

  it('finds the holder on the same account, outside the asking lines', () => {
    expect(holderOfRow(review, 't1', 'acc1' as never, new Set())?.ref).toBe('a')
    expect(holderOfRow(review, 't1', 'acc1' as never, new Set(['a']))).toBeNull()
    expect(holderOfRow(review, 't1', 'acc2' as never, new Set(['a']))?.ref).toBe('c')
    expect(holderOfRow(null, 't1', 'acc1' as never, new Set())).toBeNull()
  })

  it('names a staged line by its text and day', () => {
    const staged = [
      {
        ref: 'a',
        line: { text: 'Kino', started: '2026-11-12 18:00:00', date: null, completed: null },
      },
    ] as unknown as StagedLine[]
    expect(lineWords(staged, 'a', (d) => `on ${d}`)).toBe('"Kino" of on 2026-11-12')
    expect(lineWords(staged, 'zz', (d) => d)).toBe('""')
  })
})
