import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { CURRENCY_FORMAT_SEED, SEED_AT_UTC } from '@/db/migrations/005_currency_formats'
import {
  CurrencyFormatsRepository,
  currencyFormatId,
} from '@/db/repositories/CurrencyFormatsRepository'
import { currencyFormatOf, setCurrencyFormats } from '@/format/currencyFormats'
import { useCurrencyFormatsStore } from '../currencyFormats'

// A real repository over an in-memory database, so the store is tested
// against the real write-through behaviour.
let repo: CurrencyFormatsRepository
vi.mock('@/db/init', () => ({
  getCurrencyFormatsRepository: () => repo,
}))

const seedRow = (currency: string) => CURRENCY_FORMAT_SEED.find((r) => r.currency === currency)!

describe('useCurrencyFormatsStore', () => {
  let db: Database

  beforeEach(async () => {
    setActivePinia(createPinia())
    db = await newMigratedDb()
    repo = new CurrencyFormatsRepository(db)
  })

  afterEach(async () => {
    setCurrencyFormats(CURRENCY_FORMAT_SEED)
    vi.restoreAllMocks()
    await db.close()
  })

  it('loads the rows into the cache', async () => {
    await db.run("UPDATE currency_formats SET symbol = 'EUR', space = 1 WHERE id = ?", [
      currencyFormatId('EUR'),
    ])
    const store = useCurrencyFormatsStore()

    await store.load()

    expect(store.formats.size).toBe(CURRENCY_FORMAT_SEED.length)
    expect(store.formats.get('EUR')).toMatchObject({ symbol: 'EUR', space: true })
    expect(store.formatFor('EUR')).toMatchObject({ currency: 'EUR', symbol: 'EUR', space: true })
    expect(currencyFormatOf('EUR')).toMatchObject({ symbol: 'EUR', space: true })
    expect(currencyFormatOf('USD')).toEqual(seedRow('USD'))
  })

  it('writes a format through, then shows it', async () => {
    const store = useCurrencyFormatsStore()
    await store.load()

    await store.setFormat('EUR', { symbol: 'EUR', space: true })

    expect(await repo.get('EUR')).toMatchObject({ symbol: 'EUR', space: true })
    expect(store.formats.get('EUR')).toMatchObject({ symbol: 'EUR', space: true })
    expect(currencyFormatOf('EUR')).toMatchObject({ symbol: 'EUR', space: true })
    expect(store.formatFor('EUR')).toEqual(currencyFormatOf('EUR'))
  })

  it('keeps every other currency when written to before it loaded', async () => {
    const store = useCurrencyFormatsStore()

    await store.setFormat('EUR', { symbol: 'EUR' })

    expect(currencyFormatOf('EUR').symbol).toBe('EUR')
    expect(currencyFormatOf('USD')).toEqual(seedRow('USD'))
    expect(store.formats.size).toBe(CURRENCY_FORMAT_SEED.length)
  })

  it('keeps the cache when a write fails', async () => {
    const store = useCurrencyFormatsStore()
    await store.load()
    const formats = store.formats
    vi.spyOn(repo, 'save').mockRejectedValue(new Error('disk full'))

    await expect(store.setFormat('EUR', { symbol: 'EUR' })).rejects.toThrow('disk full')

    expect(store.formats).toBe(formats)
    expect(store.formats.get('EUR')).toMatchObject({ symbol: '€' })
    expect(currencyFormatOf('EUR')).toEqual(seedRow('EUR'))
  })

  it('resets a seeded currency to its seed values and drops any other', async () => {
    const store = useCurrencyFormatsStore()
    await store.load()
    await store.setFormat('EUR', { symbol: 'EUR', space: true })

    await store.resetFormat('EUR')

    expect(currencyFormatOf('EUR')).toEqual(seedRow('EUR'))
    const euro = await repo.get('EUR')
    expect(euro).toMatchObject({ ...seedRow('EUR'), deleted_at_utc: null })
    expect(euro!.updated_at_utc.getTime()).toBeGreaterThan(new Date(SEED_AT_UTC).getTime())
    expect(store.formats.get('EUR')).toEqual(euro)

    await store.setFormat('XYZ', { position: 'after', decimals: 4 })
    expect(currencyFormatOf('XYZ')).toMatchObject({ position: 'after', decimals: 4 })

    await store.resetFormat('XYZ')

    expect(currencyFormatOf('XYZ')).toEqual({ ...seedRow('*'), currency: 'XYZ', symbol: 'XYZ' })
    expect(await repo.get('XYZ')).toBeNull()
    expect(store.formats.has('XYZ')).toBe(false)
  })

  it('changes a reset currency from what it shows, not from the values reset', async () => {
    const store = useCurrencyFormatsStore()
    await store.load()
    await store.setFormat('XYZ', { position: 'after', decimals: 4 })
    await store.resetFormat('XYZ')

    await store.setFormat('XYZ', { symbol: 'X' })

    expect(currencyFormatOf('XYZ')).toEqual({ ...seedRow('*'), currency: 'XYZ', symbol: 'X' })
  })
})
