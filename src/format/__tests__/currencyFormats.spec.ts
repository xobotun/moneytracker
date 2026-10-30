import { describe, it, expect, afterEach } from 'vitest'
import { computed } from 'vue'
import { CURRENCY_FORMAT_SEED } from '@/db/migrations/005_currency_formats'
import { currencyFormatOf, setCurrencyFormats } from '../currencyFormats'
import { formatFromDefault } from '@/db/currencyFormatDefaults'

afterEach(() => setCurrencyFormats(CURRENCY_FORMAT_SEED))

const seedRow = (currency: string) => CURRENCY_FORMAT_SEED.find((r) => r.currency === currency)!

describe('currencyFormats', () => {
  it('starts from the seed and answers an unknown currency with the default row', () => {
    expect(currencyFormatOf('EUR')).toEqual(seedRow('EUR'))
    expect(currencyFormatOf('USDT')).toEqual({ ...seedRow('*'), currency: 'USDT', symbol: 'USDT' })
  })

  it('makes the default row into a currency’s own', () => {
    expect(formatFromDefault('XYZ', seedRow('*'))).toEqual({
      currency: 'XYZ',
      symbol: 'XYZ',
      position: 'before',
      space: true,
      decimals: 2,
      units: [],
    })
  })

  it('replaces its rows and re-renders what read them', () => {
    const euroSymbol = computed(() => currencyFormatOf('EUR').symbol)
    expect(euroSymbol.value).toBe('€')

    setCurrencyFormats(
      CURRENCY_FORMAT_SEED.map((r) => (r.currency === 'EUR' ? { ...r, symbol: 'EUR' } : r)),
    )

    expect(euroSymbol.value).toBe('EUR')
  })

  it('answers from the seed’s default when the rows lack one', () => {
    setCurrencyFormats([])

    expect(currencyFormatOf('EUR')).toEqual({ ...seedRow('*'), currency: 'EUR', symbol: 'EUR' })
  })

  it('answers from the rows’ own default when they have one', () => {
    setCurrencyFormats([{ ...seedRow('*'), position: 'after', decimals: 4 }])

    expect(currencyFormatOf('USDT')).toMatchObject({
      currency: 'USDT',
      symbol: 'USDT',
      position: 'after',
      decimals: 4,
    })
  })
})
