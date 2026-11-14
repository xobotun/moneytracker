import { describe, expect, it } from 'vitest'
import type { PeriodRange } from '@/budgets/types'
import { periodLabel } from '../periodLabel'

const TODAY = '2026-11-14'

function range(start: string, end: string | null): PeriodRange {
  return { start, end, cut_short: false, full_days: null, estimated: false }
}

describe('periodLabel', () => {
  it('names both days, the year only when it is not this one', () => {
    expect(periodLabel(range('2026-11-01', '2026-11-30'), TODAY, 'en-GB')).toBe('1 Nov – 30 Nov')
    expect(periodLabel(range('2025-12-20', '2026-01-05'), TODAY, 'en-GB')).toBe(
      '20 Dec 2025 – 5 Jan',
    )
  })

  it('names a one-day period once', () => {
    expect(periodLabel(range('2026-11-30', '2026-11-30'), TODAY, 'en-GB')).toBe('30 Nov')
  })

  it('names where an open-ended period starts', () => {
    expect(periodLabel(range('2026-03-01', null), TODAY, 'en-GB')).toBe('from 1 Mar')
  })
})
