import { afterEach, describe, it, expect, vi } from 'vitest'
import { RETRY_FAILED_FETCH_MS } from '../retryWindow'
import { CENTRAL_BANKS, createCentralBank, RATES_REPO_FIRST_DATE } from '../providers/centralBanks'

const TODAY = '2026-10-26'

/** A fetch stub answering each URL in turn from `answers`, recording what was asked. */
function stubFetch(...answers: (Response | Error)[]) {
  const urls: string[] = []
  const inits: (RequestInit | undefined)[] = []
  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit) => {
    urls.push(String(input))
    inits.push(init)
    const answer = answers.shift()
    if (!answer) throw new Error(`unexpected request ${String(input)}`)
    if (answer instanceof Error) throw answer
    return answer
  }
  return { urls, inits, fetchFn: fetchFn as typeof fetch }
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const status = (code: number) => new Response('', { status: code })

describe('central bank providers', () => {
  it('cover the five banks of the rates repo, each in its home currency, on one level', () => {
    expect(CENTRAL_BANKS.map((b) => [b.id, b.home])).toEqual([
      ['ecb', 'EUR'],
      ['nbg', 'GEL'],
      ['nbk', 'KZT'],
      ['cba', 'AMD'],
      ['cbr', 'RUB'],
    ])
    expect(new Set(CENTRAL_BANKS.map((b) => createCentralBank(b).priority))).toEqual(new Set([10]))
  })

  it('read a dated day file and keep the publication date it names', async () => {
    const { urls, fetchFn } = stubFetch(
      json({ date: '2026-10-23', eur: { usd: 1.1193, czk: 24.327 } }),
    )
    const rows = await createCentralBank({ id: 'ecb', home: 'EUR' }, fetchFn).fetchDay(
      '2026-10-25',
      TODAY,
    )
    expect(urls).toEqual([
      'https://raw.githubusercontent.com/xobotun/exchange-rates/main/v1/ecb/2026-10-25/currencies/eur.json',
    ])
    expect(rows).toEqual([
      {
        date: '2026-10-23',
        base_currency: 'EUR',
        provider: 'ecb',
        rates: { USD: 1.1193, CZK: 24.327 },
      },
    ])
  })

  it('ask for latest only for today, bypassing the browser cache', async () => {
    const today = stubFetch(json({ date: '2026-10-26', kzt: { eur: 0.002 } }))
    await createCentralBank({ id: 'nbk', home: 'KZT' }, today.fetchFn).fetchDay(TODAY, TODAY)
    expect(today.urls[0]).toContain('/v1/nbk/latest/currencies/kzt.json')
    expect(today.inits[0]?.cache).toBe('no-store')

    // The repo's latest is already today's, so yesterday needs its own file.
    const yesterday = stubFetch(json({ date: '2026-10-25', kzt: { eur: 0.002 } }))
    await createCentralBank({ id: 'nbk', home: 'KZT' }, yesterday.fetchFn).fetchDay(
      '2026-10-25',
      TODAY,
    )
    expect(yesterday.urls[0]).toContain('/v1/nbk/2026-10-25/currencies/kzt.json')
  })

  it('give up on a stalled connection', async () => {
    const { inits, fetchFn } = stubFetch(json({ date: '2026-10-23', amd: { kzt: 1.256 } }))
    await createCentralBank({ id: 'cba', home: 'AMD' }, fetchFn).fetchDay('2026-10-23', TODAY)
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal)
  })

  const META = (id: string) =>
    `https://raw.githubusercontent.com/xobotun/exchange-rates/main/v1/${id}/meta.json`

  it(`RATES-04.14 have nothing before ${RATES_REPO_FIRST_DATE} when the meta.json says nothing of a start`, async () => {
    const { urls, fetchFn } = stubFetch(json({ provider: 'cbr' }))
    expect(
      await createCentralBank({ id: 'cbr', home: 'RUB' }, fetchFn).fetchDay('2021-06-01', TODAY),
    ).toEqual([])
    // Only the meta.json was read, no day file.
    expect(urls).toEqual([META('cbr')])
  })

  it('RATES-04.14 have nothing before the default start when the meta.json cannot be read', async () => {
    for (const answer of [status(404), new TypeError('Failed to fetch')]) {
      const { urls, fetchFn } = stubFetch(answer)
      expect(
        await createCentralBank({ id: 'cbr', home: 'RUB' }, fetchFn).fetchDay('2021-06-01', TODAY),
      ).toEqual([])
      expect(urls).toEqual([META('cbr')])
    }
  })

  it('RATES-04.14 start at the bank’s own first_date from its meta.json, when earlier than the default', async () => {
    const { urls, fetchFn } = stubFetch(
      json({ provider: 'nbg', first_date: '2020-03-01', last_date: '2026-10-25' }),
      json({ date: '2020-03-02', gel: { usd: 0.3 } }),
    )
    const bank = createCentralBank({ id: 'nbg', home: 'GEL' }, fetchFn)
    expect(await bank.fetchLastDate!()).toBe('2026-10-25')
    // Before the bank's first day: nothing is asked.
    expect(await bank.fetchDay('2020-02-29', TODAY)).toEqual([])
    expect(urls).toEqual([META('nbg')])
    // From its first day on, though before the default start: the file is asked.
    const rows = await bank.fetchDay('2020-03-02', TODAY)
    expect(rows.map((r) => r.date)).toEqual(['2020-03-02'])
    expect(urls[1]).toBe(
      'https://raw.githubusercontent.com/xobotun/exchange-rates/main/v1/nbg/2020-03-02/currencies/gel.json',
    )
  })

  it('RATES-04.14 learn the bank’s first_date when a file before the default start is asked first', async () => {
    const { urls, fetchFn } = stubFetch(
      json({ provider: 'nbg', first_date: '2020-03-01' }),
      json({ date: '2020-06-01', gel: { usd: 0.3 } }),
    )
    const bank = createCentralBank({ id: 'nbg', home: 'GEL' }, fetchFn)
    expect((await bank.fetchDay('2020-06-01', TODAY)).map((r) => r.date)).toEqual(['2020-06-01'])
    expect(urls).toHaveLength(2)
  })

  describe('RATES-04.14 the meta.json lookup is shared', () => {
    afterEach(() => vi.useRealTimers())
    const ecb = { id: 'ecb', home: 'EUR' }

    /** A fetch answering the bank's meta.json with `meta` and every other file with a 404. */
    function counting(meta: () => Response | Error) {
      const counts = { meta: 0, files: 0 }
      const fetchFn = (async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/meta.json')) {
          counts.meta++
          const answer = meta()
          if (answer instanceof Error) throw answer
          return answer
        }
        counts.files++
        return status(404)
      }) as typeof fetch
      return { counts, fetchFn }
    }
    /** 90 days of 2021 and the years 2019 to 2021, asked at once, as `ensureMany` does. */
    const askMany = async (bank: ReturnType<typeof createCentralBank>) => {
      const days = Array.from(
        { length: 90 },
        (_, i) => `2021-${i < 45 ? '05' : '06'}-${String(((i % 45) % 28) + 1).padStart(2, '0')}`,
      )
      await Promise.all([
        ...days.map((d) => bank.fetchDay(d, TODAY)),
        ...[2019, 2020, 2021].map((y) => bank.fetchYear!(y, TODAY)),
      ])
    }

    it('RATES-04.14 reads a failing meta.json once per retry window, however many days and years ask', async () => {
      vi.useFakeTimers()
      const { counts, fetchFn } = counting(() => new TypeError('Failed to fetch'))
      const bank = createCentralBank(ecb, fetchFn)
      await askMany(bank)
      expect(counts).toEqual({ meta: 1, files: 0 })
      await askMany(bank)
      expect(counts.meta).toBe(1)
      vi.advanceTimersByTime(RETRY_FAILED_FETCH_MS)
      await askMany(bank)
      expect(counts.meta).toBe(2)
    })

    it('RATES-04.14 reads a meta.json without first_date, or a 404 one, once per retry window', async () => {
      vi.useFakeTimers()
      for (const answer of [() => json({ provider: 'ecb' }), () => status(404)]) {
        const { counts, fetchFn } = counting(answer)
        const bank = createCentralBank(ecb, fetchFn)
        await askMany(bank)
        await askMany(bank)
        expect(counts).toEqual({ meta: 1, files: 0 })
      }
    })

    it('RATES-04.14 reads a good meta.json once, and then asks the files it allows', async () => {
      const { counts, fetchFn } = counting(() => json({ first_date: '2021-06-01' }))
      const bank = createCentralBank(ecb, fetchFn)
      await askMany(bank)
      await askMany(bank)
      expect(counts.meta).toBe(1)
      // Only the days from 1 June on and the years 2021 reach a file.
      expect(counts.files).toBeGreaterThan(0)
    })

    it('RATES-04.14 takes the service’s own read of the meta.json, so asking days adds no read', async () => {
      vi.useFakeTimers()
      const { counts, fetchFn } = counting(() => json({ provider: 'ecb', last_date: '2026-10-25' }))
      const bank = createCentralBank(ecb, fetchFn)
      await bank.fetchLastDate!()
      await askMany(bank)
      expect(counts.meta).toBe(1)
    })
  })

  it('RATES-04.14 have nothing for a day the repo does not hold yet (404)', async () => {
    const { fetchFn } = stubFetch(status(404))
    expect(
      await createCentralBank({ id: 'nbg', home: 'GEL' }, fetchFn).fetchDay('2022-06-01', TODAY),
    ).toEqual([])
  })

  it('reject when the repo cannot be reached', async () => {
    const { fetchFn } = stubFetch(new TypeError('Failed to fetch'))
    await expect(
      createCentralBank({ id: 'nbg', home: 'GEL' }, fetchFn).fetchDay('2026-10-20', TODAY),
    ).rejects.toThrow()
  })

  it('reject a file for another home currency', async () => {
    const { fetchFn } = stubFetch(json({ date: '2026-10-23', eur: { usd: 1.1 } }))
    await expect(
      createCentralBank({ id: 'nbk', home: 'KZT' }, fetchFn).fetchDay('2026-10-23', TODAY),
    ).rejects.toThrow()
  })

  describe('the last update (meta.json)', () => {
    const ecb = { id: 'ecb', home: 'EUR' }

    it('RATES-04.13 read the day of the repo’s last run for the bank from its meta.json, bypassing the browser cache', async () => {
      const { urls, inits, fetchFn } = stubFetch(
        json({ provider: 'ecb', first_date: '2022-01-01', last_date: '2026-12-12' }),
      )
      expect(await createCentralBank(ecb, fetchFn).fetchLastDate!()).toBe('2026-12-12')
      expect(urls).toEqual([
        'https://raw.githubusercontent.com/xobotun/exchange-rates/main/v1/ecb/meta.json',
      ])
      expect(inits[0]?.cache).toBe('no-store')
    })

    it('say nothing for a missing meta.json or one without a valid last_date', async () => {
      for (const answer of [
        status(404),
        json({ provider: 'ecb' }),
        json({ last_date: '2026-02-30' }),
        json({ last_date: 20261212 }),
      ]) {
        const { fetchFn } = stubFetch(answer)
        expect(await createCentralBank(ecb, fetchFn).fetchLastDate!()).toBeNull()
      }
    })

    it('reject when the repo cannot be reached', async () => {
      const { fetchFn } = stubFetch(new TypeError('Failed to fetch'))
      await expect(createCentralBank(ecb, fetchFn).fetchLastDate!()).rejects.toThrow()
    })
  })

  describe('year files', () => {
    const kzt = { id: 'nbk', home: 'KZT' }

    it('read a year file', async () => {
      const { urls, inits, fetchFn } = stubFetch(
        json({
          year: '2025',
          kzt: {
            '2025-01-03': { eur: 0.00191 },
            '2025-01-02': { eur: 0.0019, usd: 0.002 },
          },
        }),
      )
      expect(await createCentralBank(kzt, fetchFn).fetchYear!(2025, TODAY)).toEqual([
        {
          date: '2025-01-02',
          base_currency: 'KZT',
          provider: 'nbk',
          rates: { EUR: 0.0019, USD: 0.002 },
        },
        { date: '2025-01-03', base_currency: 'KZT', provider: 'nbk', rates: { EUR: 0.00191 } },
      ])
      expect(urls).toEqual([
        'https://raw.githubusercontent.com/xobotun/exchange-rates/main/v1/nbk/years/2025/currencies/kzt.json',
      ])
      expect(inits[0]?.cache).toBe('default')
    })

    it('bypass the browser cache only for the current year', async () => {
      const { inits, fetchFn } = stubFetch(json({ year: '2026', kzt: {} }))
      await createCentralBank(kzt, fetchFn).fetchYear!(2026, TODAY)
      expect(inits[0]?.cache).toBe('no-store')
    })

    it('RATES-04.14 have no year before the bank’s start, and none for a 404', async () => {
      const { urls, fetchFn } = stubFetch(json({ first_date: '2021-06-01' }), status(404))
      const bank = createCentralBank(kzt, fetchFn)
      expect(await bank.fetchYear!(2020, TODAY)).toEqual([])
      expect(urls).toHaveLength(1)
      expect(await bank.fetchYear!(2021, TODAY)).toEqual([])
      expect(urls).toHaveLength(2)
      expect(urls[1]).toContain('/years/2021/')
    })

    it('RATES-04.14 have no year before 2022 without a first_date in the meta.json', async () => {
      const { urls, fetchFn } = stubFetch(status(404))
      expect(await createCentralBank(kzt, fetchFn).fetchYear!(2021, TODAY)).toEqual([])
      expect(urls).toHaveLength(1)
    })

    it('reject a file for another home currency', async () => {
      const { fetchFn } = stubFetch(json({ year: '2025', eur: { '2025-01-02': { usd: 1 } } }))
      await expect(createCentralBank(kzt, fetchFn).fetchYear!(2025, TODAY)).rejects.toThrow()
    })
  })
})
