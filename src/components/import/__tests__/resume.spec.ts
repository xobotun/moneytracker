import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setDateTimeDisplay } from '@/format/date'
import { CSV_FILE, csv, staged } from '@/import/__tests__/reviewFixtures'
import { resumeOf } from '../resume'

beforeEach(() => setDateTimeDisplay({ time: '24h', date: 'day-first' }))
afterEach(() => setDateTimeDisplay({ time: 'system', date: 'system' }))

describe('resumeOf', () => {
  it('counts the staged lines and names their first and last day', () => {
    const lines = [
      staged(CSV_FILE, csv(0, '2026-11-09 09:12:00', -1240, 'Lidl')),
      staged(CSV_FILE, csv(1, '2026-11-01 10:05:12', -3120, 'REWE.de')),
      staged(CSV_FILE, csv(2, '2026-11-05 12:00:00', -1199, 'nahkauf')),
    ]
    expect(resumeOf(lines, '2026-11-28')).toEqual({ waiting: 3, period: '1 Nov – 9 Nov' })
  })

  it('names one day once, and the year of another year', () => {
    const one = [staged(CSV_FILE, csv(0, '2025-12-20 09:00:00', -100, 'Lidl'))]
    expect(resumeOf(one, '2026-11-28')).toEqual({ waiting: 1, period: '20 Dec 2025' })
  })

  it('has no period with no line', () => {
    expect(resumeOf([], '2026-11-28')).toEqual({ waiting: 0, period: null })
  })
})
