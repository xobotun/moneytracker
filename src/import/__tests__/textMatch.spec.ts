import { describe, it, expect } from 'vitest'
import { textMatch, merchantText } from '../textMatch'

describe('textMatch', () => {
  it('reads the two interest wordings alike', () => {
    expect(textMatch('Net interest paid to "Holiday" for 12 Jan 2026')).toBe(
      textMatch('Net interest paid to "Holiday" for 12 January 2026'),
    )
    expect(textMatch('Net interest paid to "Holiday" for 12 Jan 2026')).toBe(
      'net interest paid to holiday for',
    )
  })
  it('turns punctuation into spaces', () => {
    expect(textMatch('REWE.de')).toBe('rewe de')
  })
  it('drops words holding a digit', () => {
    expect(textMatch('Top-up by *1234')).toBe('top up by')
  })
  it('folds accents', () => {
    expect(textMatch('ALDI SÜD')).toBe('aldi sud')
  })
})

describe('merchantText', () => {
  it('drops the *city suffix and keeps the case', () => {
    expect(merchantText('Flixbus*Munchen')).toBe('Flixbus')
  })
  it('drops trailing digits', () => {
    expect(merchantText('Shop 1234')).toBe('Shop')
  })
})
