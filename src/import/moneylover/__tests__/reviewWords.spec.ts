import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import {
  FOLD_WORDS,
  ML_WORDS,
  REFUSAL,
  WHY,
  aloneWords,
  amountWords,
  changedWords,
  coversRowsWords,
  coversWords,
  dayWords,
  oneChargeWords,
  proposalWhy,
  rowWords,
  unitWords,
} from '../words'

// The words the MoneyLover review shows (build plan, Global Constraints, "Words"). Made-up values.

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

describe('the MoneyLover review words', () => {
  it('MLOVER-06.1 names the offers beside his note as the design does', () => {
    expect(ML_WORDS.useMoneyLovers).toBe("Use MoneyLover's")
    expect(ML_WORDS.keepBoth).toBe('Keep both')
    expect(ML_WORDS.useCategory).toBe("Use MoneyLover's category")
  })

  it('MLOVER-05.1 MLOVER-05.4 names a split and a cover as the design does', () => {
    expect(ML_WORDS.oneCharge).toBe('These rows are one charge')
    expect(coversWords(3)).toBe('Covers 3 of your rows')
    expect(ML_WORDS.keepMine).toBe('Keep mine')
    expect(ML_WORDS.useSplit).toBe("Use MoneyLover's split")
  })

  it('MLOVER-05.7 a grouping offered beside others names its partners or its rows, and a line’s own row alone names its amount', () => {
    expect(oneChargeWords(eur(-3000), '2026-11-05', ['Seeds'])).toBe(
      'These rows are one charge: your 30.00 of 5 Nov, with “Seeds”',
    )
    expect(oneChargeWords(eur(-3000), '2026-11-05', ['Seeds', ' ', 'Tools'])).toBe(
      'These rows are one charge: your 30.00 of 5 Nov, with “Seeds”, a row with no note and “Tools”',
    )
    expect(
      coversRowsWords([
        { amount: eur(-1800), day: '2026-11-08' },
        { amount: eur(-1200), day: '2026-11-08' },
      ]),
    ).toBe('Covers 2 of your rows: 18.00 and 12.00 of 8 Nov')
    expect(
      coversRowsWords([
        { amount: eur(-1800), day: '2026-11-08' },
        { amount: eur(-1200), day: '2026-11-09' },
      ]),
    ).toBe('Covers 2 of your rows: 18.00 of 8 Nov and 12.00 of 9 Nov')
    expect(aloneWords(eur(-2600), '2026-11-10')).toBe('Your 26.00 of 10 Nov alone')
    expect(ML_WORDS.notOneCharge).toBe('These rows are not one charge')
  })

  it('MLOVER-07.2 names the choices of an unmatched row as the design does', () => {
    expect(ML_WORDS.addAsNew).toBe('Add as a new row')
    expect(ML_WORDS.pick).toBe('Pick one of my rows…')
    expect(ML_WORDS.ignore).toBe('Ignore')
  })

  it('MLOVER-07.1 MLOVER-02.3 names the folds', () => {
    expect(FOLD_WORDS.waits_for_statement).toBe("Waits for the bank's statement")
    expect(FOLD_WORDS.account_ignored).toBe('Account ignored')
    expect(FOLD_WORDS.account_asked).not.toBe('')
  })

  it('MLOVER-03.5 says what changed in MoneyLover: the amount, the day, or both', () => {
    expect(changedWords({ from: eur(-1240), to: eur(-1420) }, null)).toBe(
      'Changed in MoneyLover: 12.40 → 14.20',
    )
    expect(changedWords(null, { from: '2026-11-03', to: '2026-11-05' })).toBe(
      'Changed in MoneyLover: 3 Nov → 5 Nov',
    )
    expect(
      changedWords(
        { from: moneyAmount(-124, 1, 'EUR'), to: eur(-1420) },
        { from: '2026-11-03', to: '2026-11-05' },
      ),
    ).toBe('Changed in MoneyLover: 12.40 → 14.20, 3 Nov → 5 Nov')
  })

  it('MLOVER-03.4 asks about a row no longer in MoneyLover as the design does', () => {
    expect(ML_WORDS.deleteRow).toBe('No longer in MoneyLover: delete the row it made')
    expect(ML_WORDS.keepIt).toBe('Keep it')
  })

  it('MLOVER-08.1 MLOVER-06.3 word the adjustment and the update', () => {
    expect(WHY.adjustment).toBe("MoneyLover's balance adjustment: ignored")
    expect(WHY.updatesNote).toBe('Updates the note MoneyLover gave')
  })

  it('MLOVER-04.4 names the MoneyLover row that holds a row he picked', () => {
    expect(REFUSAL.heldBy({ note: 'Bakery', date: '2026-11-03' })).toBe(
      "The row you chose is held by MoneyLover's “Bakery” of 3 Nov.",
    )
    expect(REFUSAL.heldBy({ note: '  ', date: '2026-11-03' })).toBe(
      "The row you chose is held by MoneyLover's a row with no note of 3 Nov.",
    )
  })

  it('MLOVER-06.7 writes amounts without a sign at the usual decimals, and days as "3 Nov"', () => {
    expect(amountWords(eur(-1240))).toBe('12.40')
    expect(amountWords(moneyAmount(124, 1, 'EUR'))).toBe('12.40')
    expect(amountWords(moneyAmount(1240, 0, 'JPY'))).toBe('1240')
    expect(dayWords('2026-01-09')).toBe('9 Jan')
    expect(rowWords('Lunch', '2026-12-24')).toBe("MoneyLover's “Lunch” of 24 Dec")
  })

  it('MLOVER-06.7 keeps the internal names off the screen', () => {
    const shown = [
      ...Object.values(ML_WORDS),
      ...Object.values(FOLD_WORDS),
      ...(Object.values(WHY) as unknown[]).filter((w): w is string => typeof w === 'string'),
    ]
    for (const words of shown) {
      expect(words).not.toMatch(/\b(joined|skipped|augment)\b/)
    }
  })

  it('MLOVER-04.2 names one minor unit of the currency, not a cent', () => {
    expect(unitWords('EUR', [2])).toBe('0.01 EUR')
    expect(unitWords('EUR', [1, 2])).toBe('0.01 EUR')
    expect(unitWords('JPY', [0])).toBe('1 JPY')
    expect(unitWords('KWD', [3])).toBe('0.001 KWD')
    expect(unitWords('BTC', [2])).toBe('0.00000001 BTC')
    expect(
      proposalWhy('minor_unit', '2026-11-10', '2026-11-11', null, 1, unitWords('JPY', [0])),
    ).toBe('Your row of 11 Nov is 1 JPY off.')
  })
})
