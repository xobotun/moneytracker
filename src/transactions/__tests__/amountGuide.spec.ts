import { describe, it, expect } from 'vitest'
import type { CurrencyFormatSpec } from '@/db/types'
import { CURRENCY_FORMAT_SEED } from '@/db/migrations/005_currency_formats'
import { formatGuide } from '../amountGuide'

// The faint format guide of a money field: the row's symbol on its side, and the decimals still
// missing from what was typed, in the locale's separator unless the text has one of its own.
const row = (code: string): CurrencyFormatSpec =>
  CURRENCY_FORMAT_SEED.find((r) => r.currency === code)!
const EUR = row('EUR') // 2 decimals, € after, no space
const USD = row('USD') // 2 decimals, $ before, no space
const JPY = row('JPY') // 0 decimals, ¥ before, no space
const HUF = row('HUF') // 0 decimals, Ft after, a space
const CHF: CurrencyFormatSpec = { ...USD, currency: 'CHF', symbol: 'CHF', space: true }

/** The guide as one line, the typed text between its pieces; a no-break space read as a space. */
const shown = (r: CurrencyFormatSpec, typed: string, locale = 'en') => {
  const { before, after } = formatGuide(r, typed, locale)
  return `${before}[${typed}]${after}`.replace(/ /g, ' ')
}

describe('formatGuide', () => {
  it('guides an empty field with three zeros and the row’s decimals, the symbol on its side', () => {
    expect(formatGuide(EUR, '', 'en')).toEqual({ before: '', after: '000.00€' })
    expect(formatGuide(USD, '', 'en')).toEqual({ before: '$', after: '000.00' })
  })

  it('writes the separator as the locale does, the space as the row says', () => {
    expect(shown(EUR, '', 'de-DE')).toBe('[]000,00€')
    expect(shown(USD, '', 'de-DE')).toBe('$[]000,00')
    expect(shown(CHF, '', 'de-DE')).toBe('CHF []000,00')
    // The space is a no-break one, as formatMoney writes it.
    expect(formatGuide(CHF, '', 'en').before).toBe('CHF ')
  })

  it('a currency without decimals gets no separator and no zeros after it', () => {
    expect(shown(JPY, '')).toBe('¥[]000')
    expect(shown(HUF, '')).toBe('[]000 Ft')
    expect(shown(JPY, '50')).toBe('¥[50]')
    expect(shown(HUF, '50')).toBe('[50] Ft')
    // Fractions may still be typed; the guide adds nothing to them.
    expect(shown(JPY, '50.5')).toBe('¥[50.5]')
    expect(shown(HUF, '50,')).toBe('[50,] Ft')
  })

  it('completes typed digits with the decimals still missing', () => {
    expect(shown(EUR, '50')).toBe('[50].00€')
    expect(shown(EUR, '123.4')).toBe('[123.4]0€')
    expect(shown(EUR, '123.')).toBe('[123.]00€')
    expect(shown(EUR, '.5')).toBe('[.5]0€')
    expect(shown(USD, '50')).toBe('$[50].00')
    expect(shown(USD, '123.4')).toBe('$[123.4]0')
  })

  it('adds only the symbol once the typed decimals reach the row’s', () => {
    expect(shown(EUR, '123.45')).toBe('[123.45]€')
    expect(shown(EUR, '123.456')).toBe('[123.456]€')
    expect(shown(USD, '123.456')).toBe('$[123.456]')
  })

  it('keeps the separator typed, and uses the locale’s while none is typed', () => {
    expect(shown(EUR, '12,5')).toBe('[12,5]0€')
    expect(shown(EUR, '12,')).toBe('[12,]00€')
    expect(shown(EUR, '12.5', 'de-DE')).toBe('[12.5]0€')
    expect(shown(EUR, '50', 'de-DE')).toBe('[50],00€')
  })

  it('reads typed spaces as the field does: dropped', () => {
    expect(shown(EUR, '1 234')).toBe('[1 234].00€')
    expect(shown(EUR, '  ')).toBe('[  ]000.00€')
  })

  it('completes a signed amount in a field that takes a sign', () => {
    const signed = (r: CurrencyFormatSpec, typed: string) => {
      const { before, after } = formatGuide(r, typed, 'en', { signed: true })
      return `${before}[${typed}]${after}`
    }
    expect(signed(EUR, '-250')).toBe('[-250].00€')
    expect(signed(EUR, '−250,5')).toBe('[−250,5]0€')
    expect(signed(USD, '-12')).toBe('$[-12].00')
  })

  it('text that does not parse gets no suffix, but keeps the prefix in its place', () => {
    expect(shown(EUR, '12a')).toBe('[12a]')
    expect(shown(USD, '12a')).toBe('$[12a]')
    expect(shown(EUR, '1,234.50')).toBe('[1,234.50]')
    expect(shown(EUR, '-5')).toBe('[-5]')
    expect(shown(EUR, '.')).toBe('[.]')
  })
})
