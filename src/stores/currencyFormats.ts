import { shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { getCurrencyFormatsRepository } from '@/db/init'
import type { CurrencyFormat, CurrencyFormatPatch, CurrencyFormatSpec } from '@/db/types'
import { CURRENCY_FORMAT_SEED } from '@/db/migrations/005_currency_formats'
import { currencyFormatOf, setCurrencyFormats } from '@/format/currencyFormats'

/**
 * How each currency is written (the synced currency_formats table), and the
 * API to override it. No screen edits it yet.
 *
 * Write-through: a change is persisted first, then shown, both here and in
 * the cache the formatter reads (src/format/currencyFormats.ts). A failed
 * write rethrows and leaves both as they were.
 */
export const useCurrencyFormatsStore = defineStore('currencyFormats', () => {
  /** The live rows by currency, as the database holds them (empty until loaded). */
  const formats = shallowRef<ReadonlyMap<string, CurrencyFormat>>(new Map())
  let loaded = false

  function show(rows: ReadonlyMap<string, CurrencyFormat>): void {
    formats.value = rows
    setCurrencyFormats(rows.values())
  }

  /** Reads every live row into `formats` and the formatter's cache. */
  async function load(): Promise<void> {
    const rows = await getCurrencyFormatsRepository().list()
    show(new Map(rows.map((r) => [r.currency, r])))
    loaded = true
  }

  /** The rows a change goes into: the cache is rebuilt from all of them, so a change made before the first load must not leave only itself there. */
  async function loadOnce(): Promise<void> {
    if (!loaded) await load()
  }

  /** How `code` is written: the formatter's lookup. */
  function formatFor(code: string): CurrencyFormatSpec {
    return currencyFormatOf(code)
  }

  /** Changes (or adds) a currency's format. Throws, changing nothing, when the result is not a valid format. */
  async function setFormat(code: string, patch: CurrencyFormatPatch): Promise<void> {
    await loadOnce()
    const row = await getCurrencyFormatsRepository().save(code, patch)
    show(new Map(formats.value).set(row.currency, row))
  }

  /**
   * Back to the default: a currency the seed has gets its seed values written
   * back as a normal edit (which syncs); any other currency's row is deleted,
   * so it falls back to the '*' row.
   */
  async function resetFormat(code: string): Promise<void> {
    const seeded = CURRENCY_FORMAT_SEED.find((r) => r.currency === code.trim())
    if (seeded) {
      const { currency, ...values } = seeded
      await setFormat(currency, values)
      return
    }
    await loadOnce()
    await getCurrencyFormatsRepository().delete(code)
    const rows = new Map(formats.value)
    rows.delete(code.trim())
    show(rows)
  }

  return { formats, load, formatFor, setFormat, resetFormat }
})
