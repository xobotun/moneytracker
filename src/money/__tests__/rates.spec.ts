import { describe, it, expect } from 'vitest'
import { asUuid } from '@/db/uuid'
import type { AppliedRate } from '@/db/types'
import { RateTable } from '../rates'

function applied(currency_a: string, currency_b: string, rate: number | null): AppliedRate {
  return {
    id: asUuid(`${currency_a}-${currency_b}`),
    date: '2026-10-24',
    currency_a,
    currency_b,
    rate,
    provider: rate === null ? null : 'fawazahmed0',
    via: null,
    reference_date: rate === null ? null : '2026-10-24',
    created_at_utc: new Date(),
    updated_at_utc: new Date(),
    deleted_at_utc: null,
  }
}

describe('RateTable over applied rates', () => {
  const table = RateTable.fromApplied([applied('EUR', 'USD', 2), applied('EUR', 'MILES', null)])

  it('converts along the stored direction and back', () => {
    expect(table.convert(10, 'EUR', 'USD')).toBe(20)
    expect(table.convert(20, 'USD', 'EUR')).toBe(10)
  })

  it('keeps a currency without any row', () => {
    expect(table.convert(5, 'BTC', 'BTC')).toBe(5)
  })

  it('has nothing for an empty row or a pair it lacks', () => {
    expect(table.convert(1, 'MILES', 'EUR')).toBeNull()
    expect(table.convert(1, 'EUR', 'GBP')).toBeNull()
    expect(table.convert(1, 'USD', 'GBP')).toBeNull()
  })

  it('uses each pair’s newest rate over several days, passing over an empty newer one', () => {
    const on = (date: string, row: AppliedRate): AppliedRate => ({ ...row, date })
    const days = RateTable.fromApplied([
      on('2026-10-24', applied('EUR', 'USD', null)),
      on('2026-10-20', applied('EUR', 'USD', 2)),
      on('2026-10-22', applied('EUR', 'USD', 4)),
      on('2026-10-10', applied('EUR', 'USD', 3)),
    ])
    expect(days.convert(1, 'EUR', 'USD')).toBe(4)
  })
})

describe('RateTable.source', () => {
  const on = (date: string, provider: string, row: AppliedRate): AppliedRate => ({
    ...row,
    date,
    provider,
  })
  const table = RateTable.fromApplied([
    on('2026-10-20', 'ecb', applied('EUR', 'USD', 2)),
    on('2026-10-22', 'fawazahmed0', applied('EUR', 'USD', 4)),
    on('2026-10-24', 'ecb', applied('EUR', 'MILES', null)),
  ])

  it('names the date and provider of the row used, including a fallback', () => {
    // the newest row with a rate, in either direction; the empty newer row is passed over
    expect(table.source('EUR', 'USD')).toEqual({ date: '2026-10-22', provider: 'fawazahmed0' })
    expect(table.source('USD', 'EUR')).toEqual({ date: '2026-10-22', provider: 'fawazahmed0' })
    expect(table.source('EUR', 'MILES')).toBeNull()
    expect(table.source('EUR', 'GBP')).toBeNull()
    expect(table.source('EUR', 'EUR')).toBeNull()
  })
})
