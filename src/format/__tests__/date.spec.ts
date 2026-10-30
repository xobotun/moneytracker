import { describe, it, expect, vi } from 'vitest'
import {
  dayName,
  formatDay,
  formatDayHeader,
  formatShortDate,
  formatTimeOfDay,
  deviceZone,
} from '../date'

describe('formatDay', () => {
  it('names a calendar day the same in every time zone', () => {
    expect(formatDay('2026-10-24', 'en-GB')).toBe('24 Oct 2026')
    expect(formatDay('2026-01-01', 'en-GB')).toBe('1 Jan 2026')
  })
})

describe('formatDayHeader', () => {
  it('shows weekday, day and month in the current year', () => {
    expect(formatDayHeader('2026-10-26', '2026-10-28', 'en-GB')).toBe('Mon, 26 Oct')
  })

  it('adds the year when it is not the current one', () => {
    expect(formatDayHeader('2025-12-31', '2026-01-01', 'en-GB')).toBe('Wed, 31 Dec 2025')
    expect(formatDayHeader('2026-01-01', '2025-12-31', 'en-GB')).toBe('Thu, 1 Jan 2026')
  })
})

describe('formatShortDate', () => {
  it('omits the year in the current year and adds it otherwise', () => {
    expect(formatShortDate('2026-11-01', '2026-10-28', 'en-GB')).toBe('1 Nov')
    expect(formatShortDate('2025-11-01', '2026-10-28', 'en-GB')).toBe('1 Nov 2025')
  })
})

describe('formatTimeOfDay', () => {
  it('shows the wall time written in the string, whatever the device zone', () => {
    expect(formatTimeOfDay('2026-10-27T01:05:00+04:00', 'en-GB')).toBe('01:05')
    expect(formatTimeOfDay('2026-10-27T23:59:00-08:00', 'en-GB')).toBe('23:59')
  })

  it('uses a 12-hour clock where the locale does', () => {
    expect(formatTimeOfDay('2026-10-27T14:30:00+04:00', 'en-US')).toMatch(/^02:30\sPM$/)
  })
})

describe('deviceZone', () => {
  it('returns an IANA zone name', () => {
    expect(deviceZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
  })
})

describe('formatters', () => {
  it('build one Intl formatter per locale and shape, then reuse it', () => {
    const Real = Intl.DateTimeFormat
    const built = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (
      ...args: ConstructorParameters<typeof Real>
    ) {
      return new Real(...args)
    } as typeof Real)
    try {
      const days = ['2026-10-25', '2026-10-26', '2026-10-27']
      for (const d of days) formatDayHeader(d, '2026-10-28', 'fr-FR')
      expect(built).toHaveBeenCalledTimes(1)
      for (const d of days) formatShortDate(d, '2026-10-28', 'fr-FR')
      expect(built).toHaveBeenCalledTimes(2)
      days.forEach((d, i) => formatTimeOfDay(`${d}T0${i}:05:00+04:00`, 'fr-FR'))
      expect(built).toHaveBeenCalledTimes(3)
      // A day of another year shows its year: a shape of its own.
      formatShortDate('2025-11-01', '2026-10-28', 'fr-FR')
      expect(built).toHaveBeenCalledTimes(4)
    } finally {
      built.mockRestore()
    }
  })
})

describe('dayName', () => {
  it('names today and yesterday by the date it is asked on, never from a cache', () => {
    expect(dayName('2026-10-30', '2026-10-30')).toBe('Today')
    expect(dayName('2026-10-30', '2026-10-31')).toBe('Yesterday')
    expect(dayName('2026-10-30', '2026-11-01')).toBeNull()
    expect(dayName('2026-10-30', '2026-10-30')).toBe('Today')
    expect(dayName('2026-12-31', '2027-01-01')).toBe('Yesterday')
    expect(dayName('2026-10-31', '2026-11-01')).toBe('Yesterday')
    expect(dayName('2026-10-31', '2026-10-30')).toBeNull()
  })
})
