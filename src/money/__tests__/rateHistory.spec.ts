import { describe, it, expect } from 'vitest'
import type { AppliedRate } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { RateHistory } from '../rateHistory'

function row(date: string, rate: number | null): AppliedRate {
  return {
    id: `id-${date}` as UUID,
    date,
    currency_a: 'EUR',
    currency_b: 'GEL',
    rate,
    provider: rate === null ? null : 'nbg',
    via: null,
    reference_date: rate === null ? null : date,
    created_at_utc: new Date(0),
    updated_at_utc: new Date(0),
    deleted_at_utc: null,
  }
}

// Deliberately unsorted: the history must not rely on the order given.
const rows = [row('2025-10-15', 3.2), row('2025-10-01', 3.1), row('2025-10-12', null)]

describe('RateHistory', () => {
  const h = RateHistory.fromApplied(rows)

  it('gives each day the newest rate up to it', () => {
    expect(h.tableFor('2025-09-30').convert(1, 'EUR', 'GEL')).toBeNull()
    expect(h.tableFor('2025-10-12').convert(1, 'EUR', 'GEL')).toBe(3.1)
    expect(h.tableFor('2025-10-15').convert(1, 'GEL', 'EUR')).toBeCloseTo(1 / 3.2)
    expect(h.tableFor('2026-01-01').convert(1, 'EUR', 'GEL')).toBe(3.2)
  })

  it('memoizes the table of a day', () => {
    expect(h.tableFor('2025-10-12')).toBe(h.tableFor('2025-10-12'))
  })

  it('knows which days have a rate of their own', () => {
    expect(h.hasOwn('2025-10-15', 'GEL', 'EUR')).toBe(true)
    expect(h.hasOwn('2025-10-15', 'EUR', 'GEL')).toBe(true)
    expect(h.hasOwn('2025-10-12', 'EUR', 'GEL')).toBe(false)
    expect(h.hasOwn('2025-10-13', 'EUR', 'GEL')).toBe(false)
  })
})
