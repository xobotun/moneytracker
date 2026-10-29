import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, watchEffect } from 'vue'
import { useDayRates } from '../useDayRates'

type Row = Record<string, unknown>
interface Deferred<T> {
  promise: Promise<T>
  resolve: (v: T) => void
  reject: (e: unknown) => void
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

let stored: Record<string, Row[]> = {}
const ensureCalls: { day: string; pairs: unknown; d: Deferred<number> }[] = []
const fakeService = {
  ensure: vi.fn((day: string, pairs: unknown) => {
    const d = deferred<number>()
    ensureCalls.push({ day, pairs, d })
    return d.promise
  }),
}
const fakeRepo = { listNewestRates: vi.fn(async (day: string) => stored[day] ?? []) }
vi.mock('@/db/init', () => ({
  getRateService: () => fakeService,
  getAppliedRatesRepository: () => fakeRepo,
}))

const eurUsd = (rate: number, date = '2026-10-26'): Row => ({
  date,
  currency_a: 'EUR',
  currency_b: 'USD',
  rate,
  via: null,
  provider: 'ecb',
  source: 'direct',
})
const call = (i: number) => ensureCalls[i]!
const flush = () => new Promise((r) => setTimeout(r, 0))
const PAIR = [['EUR', 'USD']] as const

describe('useDayRates', () => {
  beforeEach(() => {
    stored = {}
    ensureCalls.length = 0
    vi.clearAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  it('serves the stored table before the network answers', async () => {
    stored['2026-10-27'] = [eurUsd(1.1)]
    const { need, tableFor } = useDayRates()
    expect(tableFor('2026-10-27').convert(1, 'EUR', 'USD')).toBeNull()
    need('2026-10-27', PAIR)
    await flush()
    expect(ensureCalls).toHaveLength(1) // still pending
    expect(tableFor('2026-10-27').convert(1, 'EUR', 'USD')).toBe(1.1)
  })

  it('wakes only the readers of the day whose table changed', async () => {
    stored['2026-10-27'] = [eurUsd(1.1)]
    const { need, tableFor } = useDayRates()
    const runs = { '2026-10-26': 0, '2026-10-27': 0 }
    const scope = effectScope()
    scope.run(() => {
      for (const day of ['2026-10-26', '2026-10-27'] as const) {
        watchEffect(
          () => {
            runs[day]++
            tableFor(day)
          },
          { flush: 'sync' },
        )
      }
    })
    need('2026-10-27', PAIR)
    await flush()
    stored['2026-10-27'] = [eurUsd(1.2, '2026-10-27')]
    call(0).d.resolve(1)
    await flush()
    // The first read, the stored table, the table after ensure wrote a rate.
    expect(runs['2026-10-27']).toBe(3)
    expect(runs['2026-10-26']).toBe(1)
    scope.stop()
  })

  it('starts nothing new and drops late results once its scope is gone', async () => {
    const scope = effectScope()
    const { need, tableFor } = scope.run(() => useDayRates())!
    for (const d of ['2026-10-25', '2026-10-26', '2026-10-27']) need(d, PAIR)
    await flush()
    expect(ensureCalls.map((c) => c.day)).toEqual(['2026-10-25', '2026-10-26'])
    const reads = fakeRepo.listNewestRates.mock.calls.length

    scope.stop()
    stored['2026-10-25'] = [eurUsd(1.2, '2026-10-25')]
    call(0).d.resolve(1)
    call(1).d.resolve(0)
    need('2026-10-28', PAIR)
    await flush()

    // The queued day never starts, nor does a new one; a late result is not read back.
    expect(ensureCalls).toHaveLength(2)
    expect(fakeRepo.listNewestRates.mock.calls.length).toBe(reads)
    expect(tableFor('2026-10-25').convert(1, 'EUR', 'USD')).toBeNull()
  })

  it('reloads a day after ensure wrote rows', async () => {
    const { need, tableFor } = useDayRates()
    need('2026-10-27', PAIR)
    await flush()
    stored['2026-10-27'] = [eurUsd(1.2, '2026-10-27')]
    call(0).d.resolve(1)
    await flush()
    expect(tableFor('2026-10-27').convert(1, 'EUR', 'USD')).toBe(1.2)
  })

  it('does not reload when ensure wrote nothing', async () => {
    const { need } = useDayRates()
    need('2026-10-27', PAIR)
    await flush()
    const reads = fakeRepo.listNewestRates.mock.calls.length
    call(0).d.resolve(0)
    await flush()
    expect(fakeRepo.listNewestRates.mock.calls.length).toBe(reads)
  })

  it('ensures only new pairs for a known day', async () => {
    const { need } = useDayRates()
    need('2026-10-27', PAIR)
    await flush()
    call(0).d.resolve(0)
    await flush()
    need('2026-10-27', [...PAIR, ['EUR', 'KZT']])
    await flush()
    expect(ensureCalls).toHaveLength(2)
    expect(call(1).pairs).toEqual([['EUR', 'KZT']])
    need('2026-10-27', PAIR)
    await flush()
    expect(ensureCalls).toHaveLength(2)
  })

  it('ensures at most two days at once', async () => {
    const { need } = useDayRates()
    for (const d of ['2026-10-25', '2026-10-26', '2026-10-27']) need(d, PAIR)
    await flush()
    expect(ensureCalls.map((c) => c.day)).toEqual(['2026-10-25', '2026-10-26'])
    call(0).d.resolve(0)
    await flush()
    expect(ensureCalls.map((c) => c.day)).toEqual(['2026-10-25', '2026-10-26', '2026-10-27'])
  })

  it('a failed ensure keeps the stored table', async () => {
    stored['2026-10-27'] = [eurUsd(1.1)]
    const { need, tableFor } = useDayRates()
    need('2026-10-27', PAIR)
    await flush()
    call(0).d.reject(new Error('offline'))
    await flush()
    expect(console.warn).toHaveBeenCalled()
    expect(tableFor('2026-10-27').convert(1, 'EUR', 'USD')).toBe(1.1)
  })
})
