import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import type { RateProvider } from '@/money/providers'
import { RateService } from '@/money/rateService'
import { useDayRates } from '../useDayRates'

// The Transactions list's day rates over the real RateService and database, with the
// browser's online events: the service catches a failed download and resolves, as it does
// in the app, instead of rejecting like useDayRates.spec.ts's fake.

const held = vi.hoisted(() => ({
  service: null as RateService | null,
  applied: null as AppliedRatesRepository | null,
}))
vi.mock('@/db/init', () => ({
  getRateService: () => held.service,
  getAppliedRatesRepository: () => held.applied,
}))

const DAY = '2026-10-20'
const BEFORE = '2026-10-19'
let db: Database
let library: ExchangeRatesRepository
let down: boolean
const files: string[] = []
const bank: RateProvider = {
  id: 'bank',
  priority: 10,
  async fetchDay(date) {
    files.push(date)
    if (down) throw new TypeError('Failed to fetch')
    return [{ date, base_currency: 'EUR', provider: 'bank', rates: { USD: 1.2 } }]
  },
}
const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(async () => {
  db = new Database()
  await db.init()
  await runMigrations(db, ALL_MIGRATIONS)
  held.applied = new AppliedRatesRepository(db)
  library = new ExchangeRatesRepository(db)
  // The day before has its rate: the list shows it for the day until the day has its own.
  const before = { rate: 1.19, provider: 'bank', via: null, referenceDate: BEFORE }
  await held.applied.saveAuto({ date: BEFORE, x: 'EUR', y: 'USD', resolution: before })
  held.service = new RateService({
    exchangeRates: library,
    appliedRates: held.applied,
    providers: [bank],
    today: () => '2026-10-25',
    online: () => true,
  })
  down = true
  files.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(async () => {
  vi.restoreAllMocks()
  await db.close()
})

/** The list showing DAY, and each ask the service gets from it. */
function showDay() {
  const asks: Promise<number>[] = []
  const ensure = held.service!.ensure.bind(held.service)
  vi.spyOn(held.service!, 'ensure').mockImplementation((...args) => {
    const ask = ensure(...args)
    asks.push(ask)
    return ask
  })
  const scope = effectScope()
  const rates = scope.run(useDayRates)!
  rates.need(DAY, [['EUR', 'USD']])
  return { ...rates, asks, scope }
}

async function settled(asks: Promise<number>[], count: number): Promise<void> {
  await vi.waitFor(() => expect(asks).toHaveLength(count))
  await asks[count - 1]
  // The day's table is read again when the ask wrote a row, then the pairs are sorted.
  for (let i = 0; i < 5; i++) await flush()
}

it('RATES-08.11 a download that fails again on the first online event does not spend the visit’s one ask', async () => {
  const { tableFor, asks, scope } = showDay()
  // The rates repo is unreachable: the day has no rate and shows the day before's.
  await settled(asks, 1)
  expect(tableFor(DAY).source('EUR', 'USD')?.date).toBe(BEFORE)
  // The browser says online before the connection works: the download fails again.
  window.dispatchEvent(new Event('online'))
  await settled(asks, 2)
  expect(files).toEqual([DAY, DAY])
  // The connection is back: the next online event asks once more and the day gets its rate.
  down = false
  window.dispatchEvent(new Event('online'))
  await vi.waitFor(() => expect(tableFor(DAY).source('EUR', 'USD')?.date).toBe(DAY))
  expect(await held.applied!.find(DAY, 'EUR', 'USD')).toMatchObject({
    rate: 1.2,
    reference_date: DAY,
  })
  scope.stop()
})

it('RATES-08.11 a day’s rate stored from an earlier publication while the day’s download failed is asked again online', async () => {
  await library.save({ date: BEFORE, base_currency: 'EUR', provider: 'bank', rates: { USD: 1.19 } })
  const { tableFor, asks, scope } = showDay()
  await settled(asks, 1)
  expect(await held.applied!.find(DAY, 'EUR', 'USD')).toMatchObject({ reference_date: BEFORE })
  down = false
  window.dispatchEvent(new Event('online'))
  await vi.waitFor(() =>
    expect(held.applied!.find(DAY, 'EUR', 'USD')).resolves.toMatchObject({ reference_date: DAY }),
  )
  expect(tableFor(DAY).source('EUR', 'USD')?.date).toBe(DAY)
  scope.stop()
})
