import { describe, it, expect } from 'vitest'
import { formatRate, gapText, ownRateText } from '../rateLine'

describe('formatRate', () => {
  it('writes 2 decimals from 1 up, else 4 significant digits', () => {
    expect(formatRate(423.2804)).toBe('423.28')
    expect(formatRate(1)).toBe('1.00')
    expect(formatRate(0.0023256)).toBe('0.002326')
    expect(formatRate(0.5)).toBe('0.5000')
  })

  it('writes the digits as the locale does', () => {
    expect(formatRate(60000, 'de-DE')).toBe('60.000,00')
    expect(formatRate(0.0023256, 'de-DE')).toBe('0,002326')
  })

  it('writes no rate at all as 0.00', () => {
    expect(formatRate(0)).toBe('0.00')
  })
})

describe('ownRateText', () => {
  it('is the rate in the first currency per the second one’s symbol', () => {
    expect(ownRateText(800 / 1.89, 'AMD', 'EUR')).toBe(`${formatRate(800 / 1.89)} AMD per €`)
    // A custom code with no format row of its own is its own symbol.
    expect(ownRateText(0.92, 'EUR', 'USDT')).toBe('0.9200 EUR per USDT')
  })
})

describe('gapText', () => {
  it('says how far the typed amount is from the day’s rate, and which way', () => {
    expect(gapText(1.6, 'rate of 24 Oct')).toBe('+1.6% over the rate of 24 Oct')
    expect(gapText(2, 'rate of 24 Oct')).toBe('+2.0% over the rate of 24 Oct')
    expect(gapText(-0.4, 'rate of 24 Oct')).toBe('−0.4% under the rate of 24 Oct')
    expect(gapText(0, 'rate of 24 Oct')).toBe('at the rate of 24 Oct')
  })
})
