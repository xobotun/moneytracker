import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, watchEffect, type EffectScope } from 'vue'
import { useDayRates as useRealDayRates } from '../useDayRates'

// Every instance lives in a scope of its own, stopped after each test: an instance listens to
// `online` until then, and one left behind would ask for rates in a later test.
const scopes: EffectScope[] = []
function useDayRates(): ReturnType<typeof useRealDayRates> {
  const scope = effectScope()
  scopes.push(scope)
  return scope.run(useRealDayRates)!
}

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
const ensureCalls: { day: string; pairs: unknown; options: unknown; d: Deferred<number> }[] = []
const fakeService = {
  forgetFailures: vi.fn(),
  lastAskFailed: vi.fn(() => false),
  ensure: vi.fn((day: string, pairs: unknown, options?: unknown) => {
    const d = deferred<number>()
    ensureCalls.push({ day, pairs, options, d })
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

  afterEach(() => {
    for (const scope of scopes.splice(0)) scope.stop()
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

  describe('RATES-08.4', () => {
    const online = () => window.dispatchEvent(new Event('online'))

    it('RATES-08.4 asks a failed pair again when the browser comes back online', async () => {
      const { need } = useDayRates()
      need('2026-10-27', PAIR)
      await flush()
      call(0).d.reject(new Error('offline'))
      await flush()
      expect(ensureCalls).toHaveLength(1)

      online()
      await flush()
      expect(ensureCalls).toHaveLength(2)
      expect(call(1).day).toBe('2026-10-27')
      expect(call(1).pairs).toEqual(PAIR)
    })

    it('RATES-08.4 asks again when only some pairs of a day wrote rows', async () => {
      const { need } = useDayRates()
      need('2026-10-27', [...PAIR, ['EUR', 'KZT']])
      await flush()
      stored['2026-10-27'] = [eurUsd(1.2, '2026-10-27')] // one row for two pairs
      call(0).d.resolve(1)
      await flush()

      online()
      await flush()
      expect(ensureCalls).toHaveLength(2)
      expect(call(1).pairs).toEqual([['EUR', 'KZT']])
    })

    it('RATES-08.4 a resolved pair is not asked again', async () => {
      const { need } = useDayRates()
      need('2026-10-27', PAIR)
      await flush()
      stored['2026-10-27'] = [eurUsd(1.2, '2026-10-27')]
      call(0).d.resolve(1)
      await flush()

      online()
      await flush()
      expect(ensureCalls).toHaveLength(1)
    })

    it('RATES-08.4 a pair whose rate was stored on an earlier visit is not asked again', async () => {
      // The service writes nothing for a pair that holds its final rate: ensure answers 0.
      stored['2026-10-27'] = [eurUsd(1.1, '2026-10-27')]
      const { need } = useDayRates()
      need('2026-10-27', PAIR)
      await flush()
      call(0).d.resolve(0)
      await flush()

      online()
      online()
      await flush()
      expect(ensureCalls).toHaveLength(1)
    })

    it('RATES-08.4 a pair with only an earlier day\'s rate is asked again', async () => {
      stored['2026-10-27'] = [eurUsd(1.1, '2026-10-20')]
      const { need } = useDayRates()
      need('2026-10-27', PAIR)
      await flush()
      call(0).d.resolve(0)
      await flush()

      online()
      await flush()
      expect(ensureCalls).toHaveLength(2)
    })

    it('RATES-08.4 stops listening once disposed', async () => {
      const addSpy = vi.spyOn(window, 'addEventListener')
      const scope = effectScope()
      const { need } = scope.run(() => useDayRates())!
      need('2026-10-27', PAIR)
      await flush()
      call(0).d.reject(new Error('offline'))
      await flush()

      const removed = vi.spyOn(window, 'removeEventListener')
      scope.stop()
      // The listener it added is the one removed: none is left on the window.
      const added = addSpy.mock.calls.filter(([type]) => type === 'online').map(([, fn]) => fn)
      const gone = removed.mock.calls.filter(([type]) => type === 'online').map(([, fn]) => fn)
      expect(added).toHaveLength(1)
      expect(gone).toEqual(added)

      online()
      await flush()
      expect(fakeService.forgetFailures).not.toHaveBeenCalled()
      expect(ensureCalls).toHaveLength(1)
    })

    it('RATES-08.4 online asks only the unresolved pairs again, and again on a second online', async () => {
      const { need } = useDayRates()
      need('2026-10-27', [...PAIR, ['EUR', 'KZT']])
      await flush()
      // One ensure for both pairs of the day: it throws, so both are unresolved.
      call(0).d.reject(new Error('offline'))
      await flush()
      online()
      await flush()
      expect(ensureCalls).toHaveLength(2)
      expect(call(1).pairs).toEqual([...PAIR, ['EUR', 'KZT']])
      // This time the ask resolves: a second online has nothing to ask.
      stored['2026-10-27'] = [
        eurUsd(1.2, '2026-10-27'),
        { ...eurUsd(500, '2026-10-27'), currency_b: 'KZT' },
      ]
      call(1).d.resolve(2)
      await flush()
      online()
      await flush()
      expect(ensureCalls).toHaveLength(2)
    })

    it('RATES-08.4 a pair whose ask on online gave only an earlier day\'s rate is not asked on later online events', async () => {
      const { need } = useDayRates()
      need('2026-10-27', PAIR)
      await flush()
      call(0).d.resolve(0)
      await flush()
      online()
      await flush()
      expect(ensureCalls).toHaveLength(2)
      call(1).d.resolve(0)
      await flush()
      online()
      online()
      await flush()
      // One ask per visit: the page asked again on the first online, and is done.
      expect(ensureCalls).toHaveLength(2)
      expect(fakeService.forgetFailures).toHaveBeenCalledTimes(3)
    })

    it('RATES-08.12 a day that left the list and comes back asks again for a pair with only an earlier day\'s rate, once', async () => {
      stored['2026-10-27'] = [eurUsd(1.1, '2026-10-20')]
      const { show } = useDayRates()
      const days = new Map([['2026-10-27', PAIR]])
      show(days)
      await flush()
      call(0).d.resolve(0)
      await flush()
      // The same days again (a redraw) ask nothing.
      show(days)
      await flush()
      expect(ensureCalls).toHaveLength(1)
      // The day leaves the list (a filter) and comes back: one new ask.
      show(new Map())
      show(days)
      await flush()
      expect(ensureCalls).toHaveLength(2)
      call(1).d.resolve(0)
      await flush()
      show(days)
      await flush()
      expect(ensureCalls).toHaveLength(2)
    })

    it('RATES-08.12 a day that left and comes back does not ask again for a pair that holds its own day\'s rate', async () => {
      stored['2026-10-27'] = [eurUsd(1.1, '2026-10-27')]
      const { show } = useDayRates()
      const days = new Map([['2026-10-27', PAIR]])
      show(days)
      await flush()
      call(0).d.resolve(0)
      await flush()
      show(new Map())
      show(days)
      await flush()
      expect(ensureCalls).toHaveLength(1)
    })

    describe('RATES-08.12 a new visit', () => {
      const D = '2026-10-27'
      const days = new Map([[D, PAIR]])
      const leaveAndReturn = (show: (d: ReadonlyMap<string, typeof PAIR>) => void) => {
        show(new Map())
        show(days)
      }
      beforeEach(() => {
        stored[D] = [eurUsd(1.1, '2026-10-20')]
      })

      it('RATES-08.12 asks the service to download the day’s files again, only on the new visit', async () => {
        const { show } = useDayRates()
        show(days)
        await flush()
        expect(call(0).options).toBeUndefined()
        call(0).d.resolve(0)
        await flush()
        leaveAndReturn(show)
        await flush()
        expect(call(1).options).toEqual({ again: true })
      })

      it('RATES-08.12 reads the day’s stored table again, which another writer may have filled', async () => {
        const { show, tableFor } = useDayRates()
        show(days)
        await flush()
        call(0).d.resolve(0)
        await flush()
        expect(tableFor(D).source('EUR', 'USD')?.date).toBe('2026-10-20')
        // A refresh, a sync merge or the budgets store stored the day's own rate meanwhile.
        stored[D] = [eurUsd(1.2, D)]
        leaveAndReturn(show)
        await flush()
        expect(tableFor(D).source('EUR', 'USD')?.date).toBe(D)
        call(1).d.resolve(0)
        await flush()
      })

      it('RATES-08.12 a new device day is a new visit for every shown day', async () => {
        const { show } = useDayRates()
        show(days)
        await flush()
        call(0).d.resolve(0)
        await flush()
        show(days)
        await flush()
        expect(ensureCalls).toHaveLength(1)
        show(days, { newDay: true })
        await flush()
        expect(ensureCalls).toHaveLength(2)
        expect(call(1).options).toEqual({ again: true })
      })

      it('RATES-08.12 a new device day asks nothing for a pair that holds its own day’s rate', async () => {
        stored[D] = [eurUsd(1.1, D)]
        const { show } = useDayRates()
        show(days)
        await flush()
        call(0).d.resolve(0)
        await flush()
        show(days, { newDay: true })
        await flush()
        expect(ensureCalls).toHaveLength(1)
      })

      it('RATES-08.12 the new visit’s ask is its own: it is asked once more on the next online event', async () => {
        const { show } = useDayRates()
        show(days)
        await flush()
        call(0).d.resolve(0)
        await flush()
        online() // the visit's one ask (RATES-08.6)
        await flush()
        call(1).d.resolve(0)
        await flush()
        leaveAndReturn(show)
        await flush()
        expect(ensureCalls).toHaveLength(3)
        call(2).d.resolve(0)
        await flush()
        online()
        await flush()
        expect(ensureCalls).toHaveLength(4)
      })

      it('RATES-08.12 a failed ask forgotten by the new visit does not stand for the next ask', async () => {
        const { show } = useDayRates()
        show(days)
        await flush()
        call(0).d.reject(new Error('offline'))
        await flush()
        leaveAndReturn(show)
        await flush()
        call(1).d.resolve(0)
        await flush()
        online() // spends the visit's one ask
        await flush()
        call(2).d.resolve(0)
        await flush()
        online()
        await flush()
        expect(ensureCalls).toHaveLength(3)
      })

      it('RATES-08.12 a failed ask is not kept twice by the new visit', async () => {
        const { show } = useDayRates()
        show(days)
        await flush()
        call(0).d.reject(new Error('offline'))
        await flush()
        leaveAndReturn(show)
        await flush()
        call(1).d.reject(new Error('offline'))
        await flush()
        online() // the failed ask does not spend the visit's one ask
        await flush()
        call(2).d.resolve(0)
        await flush()
        online()
        await flush()
        expect(ensureCalls).toHaveLength(4)
      })

      it('RATES-08.12 a day whose ask is still running is not asked again by a new visit', async () => {
        const { show } = useDayRates()
        show(days)
        await flush()
        leaveAndReturn(show)
        await flush()
        call(0).d.resolve(0)
        await flush()
        expect(ensureCalls).toHaveLength(1)
      })
    })

    it('RATES-08.4 a pair that fails again on online is asked again on the next online', async () => {
      const { need } = useDayRates()
      need('2026-10-27', PAIR)
      await flush()
      call(0).d.reject(new Error('offline'))
      await flush()
      online()
      await flush()
      call(1).d.reject(new Error('offline'))
      await flush()
      online()
      await flush()
      expect(ensureCalls).toHaveLength(3)
      expect(call(2).pairs).toEqual(PAIR)
    })

    it('RATES-08.6 a pair that failed twice and then got only an earlier day\'s rate is asked once more on the next online', async () => {
      const { need } = useDayRates()
      need('2026-10-27', PAIR)
      await flush()
      call(0).d.reject(new Error('offline'))
      await flush()
      online()
      await flush()
      call(1).d.reject(new Error('offline'))
      await flush()
      // The third ask is answered, but only with an earlier day's rate.
      stored['2026-10-27'] = [eurUsd(1.1)]
      online()
      await flush()
      call(2).d.resolve(0)
      await flush()
      online()
      await flush()
      expect(ensureCalls).toHaveLength(4)
      call(3).d.resolve(0)
      await flush()
      // Then the visit's one ask without a failure is spent.
      online()
      await flush()
      expect(ensureCalls).toHaveLength(4)
    })

    it('RATES-08.4 a pair a partly written batch resolved counts as resolved', async () => {
      const { need } = useDayRates()
      need('2026-10-27', [...PAIR, ['EUR', 'KZT']])
      await flush()
      // The batch wrote EUR to USD, then threw on EUR to KZT.
      stored['2026-10-27'] = [eurUsd(1.2, '2026-10-27')]
      call(0).d.reject(new Error('rate service down'))
      await flush()
      online()
      await flush()
      expect(ensureCalls).toHaveLength(2)
      expect(call(1).pairs).toEqual([['EUR', 'KZT']])
    })

    it('RATES-08.4 the day changing asks a pair with an earlier day\'s rate again', async () => {
      const { need } = useDayRates()
      need('2026-10-27', PAIR)
      await flush()
      call(0).d.resolve(0)
      await flush()
      online()
      await flush()
      call(1).d.resolve(0)
      await flush()
      // The list now shows another day: its header asks on its own.
      need('2026-10-28', PAIR)
      await flush()
      expect(ensureCalls).toHaveLength(3)
      expect(call(2).day).toBe('2026-10-28')
    })
  })
})
