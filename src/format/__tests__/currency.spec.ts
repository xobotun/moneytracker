import { describe, it, expect, afterEach } from 'vitest'
import {
  currencyCodeError,
  currencyName,
  currencySuggestions,
  currencySymbol,
  formatApprox,
  formatMoney,
  normaliseCurrencyCode,
} from '../currency'
import { setCurrencyFormats } from '../currencyFormats'
import { moneyAmount } from '@/db/MoneyAmount'
import { CURRENCY_FORMAT_SEED } from '@/db/migrations/005_currency_formats'

afterEach(() => setCurrencyFormats(CURRENCY_FORMAT_SEED))

// A row with a space separates the symbol from the digits with a no-break space; compare plainly.
const plain = (s: string) => s.replace(/\u00a0/g, ' ')

describe('currencySymbol', () => {
  it('returns the narrow symbol of an ISO currency', () => {
    expect(currencySymbol('USD')).toBe('$')
    expect(currencySymbol('EUR')).toBe('€')
    expect(currencySymbol('RUB')).toBe('₽')
    expect(currencySymbol('KZT')).toBe('₸')
  })

  it('returns null when the currency has no symbol of its own', () => {
    expect(currencySymbol('CHF')).toBeNull()
  })

  it('returns null for custom codes, well-formed or not', () => {
    expect(currencySymbol('BTC')).toBeNull()
    expect(currencySymbol('USDT')).toBeNull()
    expect(currencySymbol('')).toBeNull()
  })
})

describe('currencyName', () => {
  it('returns the English name of an ISO currency', () => {
    expect(currencyName('EUR')).toBe('Euro')
    expect(currencyName('RUB')).toBe('Russian Ruble')
  })

  it('returns null for custom codes', () => {
    expect(currencyName('BTC')).toBeNull()
    expect(currencyName('USDT')).toBeNull()
  })
})

describe('currency codes', () => {
  it('normalises a typed code', () => {
    expect(normaliseCurrencyCode('  usdt ')).toBe('USDT')
  })

  it('explains what is wrong with a code', () => {
    expect(currencyCodeError('')).toBe('Enter a currency code, e.g. EUR or BTC.')
    expect(currencyCodeError('  ')).toBe('Enter a currency code, e.g. EUR or BTC.')
    expect(currencyCodeError('US D')).toBe('A currency code has no spaces.')
    expect(currencyCodeError(' btc ')).toBeNull()
  })
})

describe('currencySuggestions', () => {
  it('puts the preferred codes first', () => {
    expect(currencySuggestions('', ['RUB', 'BTC']).slice(0, 2)).toEqual(['RUB', 'BTC'])
  })

  it('matches codes by prefix, then names', () => {
    const result = currencySuggestions('ru')
    expect(result[0]!.startsWith('RU')).toBe(true)
    expect(currencySuggestions('ruble')).toEqual(expect.arrayContaining(['RUB', 'BYN']))
  })
})

describe('formatMoney', () => {
  // Each case at en-US and at de-DE, from the seeded rows: [what, written by locale, en-US, de-DE].
  const CASES: [string, (locale: string) => string, string, string][] = [
    ['EUR 1234.50', (l) => formatMoney(moneyAmount(123450, 2, 'EUR'), l), '1,234.50€', '1.234,50€'],
    ['USD 1234.50', (l) => formatMoney(moneyAmount(123450, 2, 'USD'), l), '$1,234.50', '$1.234,50'],
    [
      'KZT −11619.31',
      (l) => formatMoney(moneyAmount(-1161931, 2, 'KZT'), l),
      '−11,619.31₸',
      '−11.619,31₸',
    ],
    ['GEL −10.50', (l) => formatMoney(moneyAmount(-1050, 2, 'GEL'), l), '−10.50₾', '−10,50₾'],
    ['RUB 500 (scale 0)', (l) => formatMoney(moneyAmount(500, 0, 'RUB'), l), '500.00₽', '500,00₽'],
    ['PLN 10.50', (l) => formatMoney(moneyAmount(1050, 2, 'PLN'), l), '10.50 zł', '10,50 zł'],
    ['CHF 10.00', (l) => formatMoney(moneyAmount(1000, 2, 'CHF'), l), 'CHF 10.00', 'CHF 10,00'],
    ['JPY 10 (scale 2)', (l) => formatMoney(moneyAmount(1000, 2, 'JPY'), l), '¥10', '¥10'],
    ['EUR 0', (l) => formatMoney(moneyAmount(0, 2, 'EUR'), l), '0.00€', '0,00€'],
    ['USD 0', (l) => formatMoney(moneyAmount(0, 2, 'USD'), l), '$0.00', '$0,00'],
    [
      'XYZ 10.50 (no row)',
      (l) => formatMoney(moneyAmount(1050, 2, 'XYZ'), l),
      'XYZ 10.50',
      'XYZ 10,50',
    ],
    [
      'USDT 0.50 (no row)',
      (l) => formatMoney(moneyAmount(5, 1, 'USDT'), l),
      'USDT 0.50',
      'USDT 0,50',
    ],
    [
      'BTC 1.50000001 (scale 8)',
      (l) => formatMoney(moneyAmount(150000001, 8, 'BTC'), l),
      '1.50000001 BTC',
      '1,50000001 BTC',
    ],
    [
      'approx EUR 1234.5678',
      (l) => formatApprox({ value: 1234.5678, currency: 'EUR' }, l),
      '1,234.57€',
      '1.234,57€',
    ],
  ]

  it('writes each currency by its row, with the locale’s digits', () => {
    for (const [what, write, enUS, deDE] of CASES) {
      const texts = { 'en-US': write('en-US'), 'de-DE': write('de-DE') }
      expect(plain(texts['en-US']), `${what}, en-US`).toBe(enUS)
      expect(plain(texts['de-DE']), `${what}, de-DE`).toBe(deDE)
      for (const text of Object.values(texts)) {
        expect(text.startsWith('\u2212'), `${what}: the minus first`).toBe(enUS.startsWith('−'))
        expect(text, what).not.toContain('-')
      }
    }
  })

  it('writes exact amounts digit for digit', () => {
    expect(plain(formatMoney(moneyAmount(123456789012345, 8, 'BTC'), 'en-US'))).toBe(
      '1,234,567.89012345 BTC',
    )
    expect(plain(formatMoney(moneyAmount(1, 8, 'BTC'), 'en-US'))).toBe('0.00000001 BTC')
    expect(formatMoney(moneyAmount(-5, 3, 'EUR'), 'en-US')).toBe('−0.005€')
  })

  it('follows an edited row without a reload', () => {
    const amount = moneyAmount(1050, 2, 'EUR')
    expect(plain(formatMoney(amount, 'en-US'))).toBe('10.50€')

    setCurrencyFormats(
      CURRENCY_FORMAT_SEED.map((r) =>
        r.currency === 'EUR'
          ? { ...r, symbol: 'EUR', position: 'before' as const, space: true }
          : r,
      ),
    )

    expect(plain(formatMoney(amount, 'en-US'))).toBe('EUR 10.50')
  })

  it('uses the symbol and the currency’s usual decimals', () => {
    expect(plain(formatMoney(moneyAmount(123456, 2, 'EUR'), 'en-US'))).toBe('1,234.56€')
    expect(plain(formatMoney(moneyAmount(-2550, 2, 'USD'), 'en-US'))).toBe('−$25.50')
    expect(plain(formatMoney(moneyAmount(500, 0, 'RUB'), 'en-US'))).toBe('500.00₽')
  })

  it('keeps every stored decimal, but drops none the currency has none of', () => {
    expect(plain(formatMoney(moneyAmount(1000, 2, 'JPY'), 'en-US'))).toBe('¥10')
    expect(plain(formatMoney(moneyAmount(1050, 2, 'JPY'), 'en-US'))).toBe('¥10.5')
    expect(plain(formatMoney(moneyAmount(150000001, 8, 'BTC'), 'en-US'))).toBe('1.50000001 BTC')
  })

  it('writes a negative amount with a minus sign', () => {
    const texts = [
      formatMoney(moneyAmount(-126024266, 2, 'KZT'), 'en-US'),
      formatApprox({ value: -23.4, currency: 'EUR' }, 'de-DE'),
      formatMoney(moneyAmount(-5, 1, 'USDT'), 'en-US'),
      formatApprox({ value: -23.4, currency: 'USDT' }, 'de-DE'),
    ]
    for (const t of texts) {
      expect(t).toContain('\u2212')
      expect(t).not.toContain('-')
    }
    expect(texts[0]!.startsWith('\u2212')).toBe(true)
  })

  it('shows the code for a currency without a symbol, and for a custom one by the default row', () => {
    expect(plain(formatMoney(moneyAmount(1000, 2, 'CHF'), 'en-US'))).toBe('CHF 10.00')
    expect(plain(formatMoney(moneyAmount(5, 1, 'USDT'), 'en-US'))).toBe('USDT 0.50')
  })
})

describe('formatApprox', () => {
  it('rounds to the currency’s usual decimals', () => {
    expect(plain(formatApprox({ value: 1234.5678, currency: 'EUR' }, 'en-US'))).toBe('1,234.57€')
    expect(plain(formatApprox({ value: 1234.5678, currency: 'JPY' }, 'en-US'))).toBe('¥1,235')
    expect(plain(formatApprox({ value: 0.123, currency: 'USDT' }, 'en-US'))).toBe('USDT 0.12')
  })
})
