import { describe, it, expect, afterEach } from 'vitest'
import {
  currencyCodeError,
  currencyName,
  currencySuggestions,
  currencySymbol,
  decimalString,
  finestDecimals,
  formatApprox,
  formatMoney,
  normaliseCurrencyCode,
  unitFor,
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

  it("RATES-02.11 returns an edited row's symbol, and null once its symbol is the code", () => {
    setCurrencyFormats(
      CURRENCY_FORMAT_SEED.map((r) =>
        r.currency === 'EUR'
          ? { ...r, symbol: 'E!' }
          : r.currency === 'USD'
            ? { ...r, symbol: 'USD' }
            : r,
      ),
    )
    expect(currencySymbol('EUR')).toBe('E!')
    expect(currencySymbol('USD')).toBeNull()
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
    // A tiny amount of a currency without units (a BTC one is written in sat, below).
    expect(plain(formatMoney(moneyAmount(1, 8, 'USDT'), 'en-US'))).toBe('USDT 0.00000001')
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

  it('still writes an amount when a synced row has absurd decimals', () => {
    for (const decimals of [150, -3, 1.5, NaN]) {
      setCurrencyFormats(
        CURRENCY_FORMAT_SEED.map((r) => (r.currency === 'EUR' ? { ...r, decimals } : r)),
      )
      expect(() => formatMoney(moneyAmount(1050, 2, 'EUR'), 'en-US')).not.toThrow()
    }
    setCurrencyFormats(
      CURRENCY_FORMAT_SEED.map((r) => (r.currency === 'EUR' ? { ...r, decimals: 150 } : r)),
    )
    expect(plain(formatMoney(moneyAmount(1050, 2, 'EUR'), 'en-US'))).toBe(`10.50${'0'.repeat(18)}€`)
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

  it('RATES-02.12 writes an approximation that rounds to zero without a minus', () => {
    expect(plain(formatApprox({ value: -0.002, currency: 'EUR' }, 'en-US'))).toBe('0.00€')
    expect(plain(formatApprox({ value: -0.004, currency: 'EUR' }, 'de-DE'))).toBe('0,00€')
    expect(plain(formatApprox({ value: -0.4, currency: 'JPY' }, 'en-US'))).toBe('¥0')
    expect(plain(formatApprox({ value: -1e-10, currency: 'BTC' }, 'en-US'))).toBe('0 sat')
    expect(plain(formatApprox({ value: -0, currency: 'EUR' }, 'en-US'))).toBe('0.00€')
    // One that still shows a digit keeps its minus.
    expect(plain(formatApprox({ value: -0.006, currency: 'EUR' }, 'en-US'))).toBe('−0.01€')
    expect(plain(formatApprox({ value: -1e-8, currency: 'BTC' }, 'en-US'))).toBe('−1 sat')
  })
})

describe('decimalString', () => {
  it('writes an unscaled value at its scale, digit for digit', () => {
    expect(decimalString(123450, 2)).toBe('1234.50')
    expect(decimalString(-5, 3)).toBe('-0.005')
    expect(decimalString(1, 8)).toBe('0.00000001')
    expect(decimalString(7, 0)).toBe('7')
    expect(decimalString(0, 0)).toBe('0')
    expect(decimalString(0, 2)).toBe('0.00')
    expect(decimalString(Number.MAX_SAFE_INTEGER, 4)).toBe('900719925474.0991')
  })

  it('takes a BigInt too, beyond what a number holds exactly', () => {
    expect(decimalString(12345678901234567890123n, 3)).toBe('12345678901234567890.123')
    expect(decimalString(-(10n ** 25n), 0)).toBe('-10000000000000000000000000')
  })
})

describe('units', () => {
  const btc = (value: number, scale = 8, locale = 'en-US') =>
    plain(formatMoney(moneyAmount(value, scale, 'BTC'), locale))
  const approx = (value: number, currency = 'BTC') =>
    plain(formatApprox({ value, currency }, 'en-US'))

  it('writes a small BTC amount in the unit that fits it', () => {
    // Exact: every stored digit, trailing zeros dropped in a unit; the base unit keeps its 2 decimals.
    expect(btc(150000000)).toBe('1.50 BTC')
    expect(btc(100000)).toBe('1 mBTC') // 0.001
    expect(btc(100)).toBe('100 sat') // 0.000001
    expect(btc(50000)).toBe('50,000 sat') // 0.0005
    expect(btc(1230000)).toBe('12.3 mBTC') // 0.0123
    expect(btc(1)).toBe('1 sat')
    expect(btc(0)).toBe('0.00 BTC')
    expect(btc(-100000)).toBe('−1 mBTC')
    expect(btc(123456789)).toBe('1.23456789 BTC')
    expect(btc(99999999)).toBe('999.99999 mBTC') // 0.99999999: every stored digit, no rounding
    expect(btc(5, 1)).toBe('500 mBTC') // 0.5 at scale 1: the digits gain zeros
    expect(btc(5, 10)).toBe('0.05 sat') // below the smallest unit: in it, with its digits
    expect(btc(1230000, 8, 'de-DE')).toBe('12,3 mBTC')

    // Approximate: a unit shows at least three significant digits, never finer than a sat.
    expect(approx(0.0012)).toBe('1.2 mBTC')
    expect(approx(0.001234)).toBe('1.23 mBTC')
    expect(approx(0.01234)).toBe('12.3 mBTC')
    expect(approx(-0.0012)).toBe('−1.2 mBTC')
    expect(approx(1.5)).toBe('1.50 BTC')
    expect(approx(0.0005)).toBe('50,000 sat')
    expect(approx(0.000000054)).toBe('5 sat') // 5.4 sat
    expect(approx(0)).toBe('0.00 BTC')

    // A currency without units is written as before; base units keep the row's decimals.
    expect(approx(23.4, 'EUR')).toBe('23.40€')
    expect(approx(0.0187, 'EUR')).toBe('0.02€')
    expect(approx(5.43, 'JPY')).toBe('¥5')
  })

  it('promotes a sub-unit that rounds up to the next unit', () => {
    expect(approx(0.99999)).toBe('1.00 BTC') // not 1,000 mBTC
    expect(approx(0.0009999999)).toBe('1 mBTC') // 99,999.99 sat, not 100,000 sat
    expect(approx(-0.99999)).toBe('−1.00 BTC')
  })
})

describe('unitFor', () => {
  const mBTC = { exponent: -3, symbol: 'mBTC' }
  const sat = { exponent: -8, symbol: 'sat' }
  const UNITS = [mBTC, sat]

  it('picks the largest unit whose 1 the amount reaches', () => {
    expect(unitFor(0, 8, UNITS)).toBeNull()
    expect(unitFor(100000000, 8, UNITS)).toBeNull() // exactly 1 BTC: the base unit
    expect(unitFor(1, 0, UNITS)).toBeNull()
    expect(unitFor(100000, 8, UNITS)).toBe(mBTC) // exactly 0.001
    expect(unitFor(99999, 8, UNITS)).toBe(sat) // just below
    expect(unitFor(-100000, 8, UNITS)).toBe(mBTC) // by the magnitude
    expect(unitFor(5, 1, UNITS)).toBe(mBTC) // 0.5, a scale short of the unit's exponent
    expect(unitFor(5, 10, UNITS)).toBe(sat) // below the smallest unit's 1: the smallest
  })

  it('is the base unit for a currency without units', () => {
    expect(unitFor(1, 8, [])).toBeNull()
    expect(unitFor(0, 8, [])).toBeNull()
  })
})

describe('finestDecimals', () => {
  it('is the format decimals or the smallest unit, whichever is finer', () => {
    expect(finestDecimals('EUR')).toBe(2)
    expect(finestDecimals('JPY')).toBe(0)
    expect(finestDecimals('BTC')).toBe(8)
  })
})
