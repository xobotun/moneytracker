import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import {
  CURRENCY_FORMAT_SEED,
  DEFAULT_FORMAT_CURRENCY,
  SEED_AT_UTC,
} from '@/db/migrations/005_currency_formats'
import { formatFromDefault } from '../../currencyFormatDefaults'
import type { CurrencyFormatPatch, CurrencyFormatSpec } from '@/db/types'
import { CurrencyFormatsRepository, currencyFormatId } from '../CurrencyFormatsRepository'

const AFTER_LIST = [
  'EUR',
  'RUB',
  'GEL',
  'KZT',
  'UAH',
  'PLN',
  'CZK',
  'HUF',
  'SEK',
  'NOK',
  'DKK',
  'TRY',
  'BYN',
  'AMD',
  'AZN',
  'UZS',
  'KGS',
  'TJS',
  'MDL',
  'RON',
  'BGN',
  'RSD',
]

/** Currencies people use, which the seed must hold whatever ICU it came from. */
const COMMON_CURRENCIES = [
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'JPY',
  'CNY',
  'KZT',
  'GEL',
  'RUB',
  'UAH',
  'PLN',
  'CZK',
  'HUF',
  'TRY',
  'MXN',
  'BRL',
  'CLP',
  'KWD',
  'INR',
  'ILS',
  'AUD',
  'CAD',
]

function seedRow(currency: string): CurrencyFormatSpec {
  const row = CURRENCY_FORMAT_SEED.find((r) => r.currency === currency)
  if (!row) throw new Error(`no seed row for ${currency}`)
  return row
}

/** The fields a format is made of, without its id and timestamps. */
function specOf(row: CurrencyFormatSpec): CurrencyFormatSpec {
  const { currency, symbol, position, space, decimals, units } = row
  return { currency, symbol, position, space, decimals, units }
}

describe('CurrencyFormatsRepository', () => {
  let db: Database
  let repo: CurrencyFormatsRepository

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new CurrencyFormatsRepository(db)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await db.close()
  })

  it('seeds a row per default currency with name-based ids and fixed timestamps', async () => {
    const rows = await repo.list()
    const byCurrency = new Map(rows.map((r) => [r.currency, r]))
    for (const code of ['EUR', 'USD', 'BTC', DEFAULT_FORMAT_CURRENCY]) {
      expect(byCurrency.has(code), code).toBe(true)
    }
    expect(rows).toHaveLength(CURRENCY_FORMAT_SEED.length)
    for (const row of rows) {
      expect(row.id).toBe(currencyFormatId(row.currency))
      expect(row.created_at_utc.toISOString()).toBe(SEED_AT_UTC)
      expect(row.updated_at_utc.toISOString()).toBe(SEED_AT_UTC)
      expect(row.deleted_at_utc).toBeNull()
    }

    // Two devices migrating at different moments write the very same rows.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-01T10:00:00.000Z'))
    const early = await newMigratedDb()
    vi.setSystemTime(new Date('2026-11-01T11:00:00.000Z'))
    const late = await newMigratedDb()
    vi.useRealTimers()
    const all = 'SELECT * FROM currency_formats ORDER BY id'
    expect(await early.exec(all)).toEqual(await late.exec(all))
    await early.close()
    await late.close()
  })

  // The seed is frozen data from one ICU build (see migration 005); these
  // checks never ask the running Intl, whose codes, symbols and decimals
  // differ between builds.
  it('seeds every ISO currency once, the ones people use among them', async () => {
    const codes = CURRENCY_FORMAT_SEED.map((r) => r.currency)
    expect(new Set(codes).size).toBe(codes.length)
    expect(codes.filter((c) => c !== DEFAULT_FORMAT_CURRENCY && !/^[A-Z]{3}$/.test(c))).toEqual([])
    expect(codes.filter((c) => /^[A-Z]{3}$/.test(c)).length).toBeGreaterThanOrEqual(160)
    expect(codes).toEqual(expect.arrayContaining([...COMMON_CURRENCIES, 'BTC', '*']))
    expect(new Set((await repo.list()).map((r) => r.currency))).toEqual(new Set(codes))
  })

  it('seeds the spacing rule and the after-list', () => {
    const codesWhere = (wrong: (row: CurrencyFormatSpec) => boolean) =>
      CURRENCY_FORMAT_SEED.filter(wrong).map((r) => r.currency)

    // A check of the seed data: the formatter applies no spacing rule.
    expect(
      codesWhere(
        (r) => r.currency !== DEFAULT_FORMAT_CURRENCY && r.space !== /\p{L}/u.test(r.symbol),
      ),
    ).toEqual([])
    expect(codesWhere((r) => r.position === 'after').sort()).toEqual([...AFTER_LIST, 'BTC'].sort())
    expect(codesWhere((r) => r.position !== 'after' && r.position !== 'before')).toEqual([])
  })

  it('seeds the symbols and decimals the app shows today for the common currencies', async () => {
    const pinned: [string, Partial<CurrencyFormatSpec>][] = [
      ['EUR', { symbol: '€', position: 'after', space: false, decimals: 2 }],
      ['USD', { symbol: '$', position: 'before', space: false, decimals: 2 }],
      ['GBP', { symbol: '£', position: 'before', space: false }],
      ['JPY', { symbol: '¥', position: 'before', decimals: 0 }],
      ['KZT', { symbol: '₸', position: 'after', space: false }],
      ['GEL', { symbol: '₾', position: 'after', space: false }],
      ['RUB', { symbol: '₽', position: 'after', space: false }],
      ['PLN', { symbol: 'zł', position: 'after', space: true }],
      ['CHF', { symbol: 'CHF', position: 'before', space: true }],
      ['MXN', { symbol: '$', position: 'before' }],
      ['CLP', { decimals: 0 }],
      ['KWD', { decimals: 3 }],
      ['HUF', { decimals: 0 }],
      ['COP', { decimals: 0 }],
    ]
    for (const [code, expected] of pinned) {
      expect(await repo.get(code), code).toMatchObject({ currency: code, ...expected })
    }
    expect(specOf((await repo.get('BTC'))!)).toEqual({
      currency: 'BTC',
      symbol: 'BTC',
      position: 'after',
      space: true,
      decimals: 2,
      units: [
        { exponent: -3, symbol: 'mBTC' },
        { exponent: -8, symbol: 'sat' },
      ],
    })
    expect(specOf((await repo.get('*'))!)).toEqual({
      currency: '*',
      symbol: '*',
      position: 'before',
      space: true,
      decimals: 2,
      units: [],
    })
  })

  it('updates a format and bumps its time', async () => {
    const saved = await repo.save('EUR', { symbol: 'EUR', space: true })

    expect(saved.id).toBe(currencyFormatId('EUR'))
    expect(saved).toMatchObject({ symbol: 'EUR', space: true, position: 'after', decimals: 2 })
    expect(saved.updated_at_utc.getTime()).toBeGreaterThan(new Date(SEED_AT_UTC).getTime())
    expect(saved.created_at_utc.toISOString()).toBe(SEED_AT_UTC)
    expect(await repo.get('EUR')).toEqual(saved)
  })

  it("creates a currency's format from the default row", async () => {
    const saved = await repo.save('XYZ', { position: 'after' })

    expect(saved.id).toBe(currencyFormatId('XYZ'))
    expect(specOf(saved)).toEqual({
      ...formatFromDefault('XYZ', specOf((await repo.get('*'))!)),
      position: 'after',
    })
    expect(specOf(saved)).toEqual({
      currency: 'XYZ',
      symbol: 'XYZ',
      position: 'after',
      space: true,
      decimals: 2,
      units: [],
    })
    expect(await repo.get('XYZ')).toEqual(saved)
  })

  it('deletes softly and brings a format back', async () => {
    await repo.delete('EUR')

    expect(await repo.get('EUR')).toBeNull()
    expect((await repo.list()).map((r) => r.currency)).not.toContain('EUR')
    const [tombstone] = await db.exec<{ deleted_at_utc: string | null }>(
      'SELECT deleted_at_utc FROM currency_formats WHERE id = ?',
      [currencyFormatId('EUR')],
    )
    expect(tombstone!.deleted_at_utc).not.toBeNull()

    const back = await repo.save('EUR', { symbol: '€' })

    expect(back.id).toBe(currencyFormatId('EUR'))
    expect(back.deleted_at_utc).toBeNull()
    expect(specOf(back)).toEqual(specOf(seedRow('EUR')))
    expect(await repo.get('EUR')).toEqual(back)
  })

  it('brings a deleted format back from what was shown, not from what was deleted', async () => {
    const xyz = await repo.save('XYZ', { position: 'after', decimals: 4 })
    await repo.delete('XYZ')

    const back = await repo.save('XYZ', { symbol: 'X' })

    // While deleted, XYZ showed as the default row made into its own.
    expect(specOf(back)).toEqual({
      ...formatFromDefault('XYZ', specOf((await repo.get('*'))!)),
      symbol: 'X',
    })
    expect(back.id).toBe(xyz.id)
    expect(back.created_at_utc).toEqual(xyz.created_at_utc)

    // A seeded currency comes back from its seed row.
    await repo.save('EUR', { symbol: 'EUR', decimals: 3 })
    await repo.delete('EUR')
    const euro = await repo.save('EUR', { space: true })
    expect(specOf(euro)).toEqual({ ...specOf(seedRow('EUR')), space: true })
    expect(euro.created_at_utc.toISOString()).toBe(SEED_AT_UTC)
  })

  it('refuses to delete the default row', async () => {
    await expect(repo.delete('*')).rejects.toThrow()
    expect(await repo.get('*')).not.toBeNull()
  })

  it('refuses invalid formats, writing nothing', async () => {
    const before = await db.exec('SELECT * FROM currency_formats ORDER BY id')
    const invalid: [string, CurrencyFormatPatch][] = [
      ['EUR', { symbol: '' }],
      ['EUR', { position: 'middle' as 'before' }],
      ['EUR', { decimals: -1 }],
      ['EUR', { decimals: 1.5 }],
      ['EUR', { decimals: 21 }],
      ['BTC', { units: [{ exponent: 0, symbol: 'x' }] }],
      ['BTC', { units: [{ exponent: -1.5, symbol: 'x' }] }],
      ['BTC', { units: [{ exponent: -3, symbol: '' }] }],
      [
        'BTC',
        {
          units: [
            { exponent: -8, symbol: 'sat' },
            { exponent: -3, symbol: 'mBTC' },
          ],
        },
      ],
      [
        'BTC',
        {
          units: [
            { exponent: -3, symbol: 'mBTC' },
            { exponent: -3, symbol: 'mBTC2' },
          ],
        },
      ],
      ['XYZ', { symbol: '' }],
      ['  ', { symbol: 'x' }],
    ]
    for (const [code, patch] of invalid) {
      await expect(repo.save(code, patch), `${code} ${JSON.stringify(patch)}`).rejects.toThrow()
    }
    expect(await db.exec('SELECT * FROM currency_formats ORDER BY id')).toEqual(before)
  })

  it('writes the same units text whatever order the keys were given in', async () => {
    const saved = await repo.save('BTC', {
      units: [
        { symbol: 'mBTC', exponent: -3 },
        { symbol: 'sat', exponent: -8 },
      ] as CurrencyFormatSpec['units'],
    })
    expect(saved.units).toEqual(seedRow('BTC').units)
    const [row] = await db.exec<{ units: string }>(
      'SELECT units FROM currency_formats WHERE id = ?',
      [currencyFormatId('BTC')],
    )
    expect(row!.units).toBe('[{"exponent":-3,"symbol":"mBTC"},{"exponent":-8,"symbol":"sat"}]')
  })
})
