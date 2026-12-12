import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  dayName,
  formatDay,
  formatDayHeader,
  formatShortDate,
  formatTimeOfDay,
  formatMoment,
  pickerDateFormat,
  pickerLocale,
  setDateTimeDisplay,
  deviceZone,
} from '../date'

afterEach(() => setDateTimeDisplay({ time: 'system', date: 'system' }))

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
  it('TZ-02.2 shows the wall time written in the string, whatever the device zone', () => {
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
      // The clock preference is part of the shape; switching back finds the first formatter.
      setDateTimeDisplay({ time: '24h', date: 'system' })
      formatTimeOfDay('2026-10-25T00:05:00+04:00', 'fr-FR')
      expect(built).toHaveBeenCalledTimes(5)
      setDateTimeDisplay({ time: 'system', date: 'system' })
      formatTimeOfDay('2026-10-25T00:05:00+04:00', 'fr-FR')
      expect(built).toHaveBeenCalledTimes(5)
    } finally {
      built.mockRestore()
    }
  })
})

describe('dayName', () => {
  it('TZ-04.1 names today and yesterday by the date it is asked on, never from a cache', () => {
    expect(dayName('2026-10-30', '2026-10-30')).toBe('Today')
    expect(dayName('2026-10-30', '2026-10-31')).toBe('Yesterday')
    expect(dayName('2026-10-30', '2026-11-01')).toBeNull()
    expect(dayName('2026-10-30', '2026-10-30')).toBe('Today')
    expect(dayName('2026-12-31', '2027-01-01')).toBe('Yesterday')
    expect(dayName('2026-10-31', '2026-11-01')).toBe('Yesterday')
    expect(dayName('2026-10-31', '2026-10-30')).toBeNull()
  })
})

describe('date and time preferences', () => {
  const GB = 'en-GB'
  const US = 'en-US'
  const show = (date: 'system' | 'iso' | 'day-first' | 'month-first') =>
    setDateTimeDisplay({ time: 'system', date })

  it('formats dates by the date preference', () => {
    expect(formatDay('2026-10-30', GB)).toBe('30 Oct 2026')
    expect(formatDay('2026-10-30', US)).toBe('Oct 30, 2026')
    expect(formatShortDate('2026-11-01', '2026-10-28', GB)).toBe('1 Nov')
    expect(formatDayHeader('2026-10-30', '2026-10-30', GB)).toBe('Fri, 30 Oct')

    show('iso')
    for (const l of [GB, US]) {
      expect(formatDay('2026-10-30', l)).toBe('2026-10-30')
      expect(formatShortDate('2026-11-01', '2026-10-28', l)).toBe('2026-11-01')
      expect(formatShortDate('2025-11-01', '2026-10-28', l)).toBe('2025-11-01')
      expect(formatDayHeader('2026-10-30', '2026-10-30', l)).toBe('Fri 2026-10-30')
      expect(formatDayHeader('2025-10-30', '2026-10-30', l)).toBe('Thu 2025-10-30')
    }

    show('day-first')
    for (const l of [GB, US]) {
      expect(formatDay('2026-10-30', l)).toBe('30 Oct 2026')
      expect(formatShortDate('2026-11-01', '2026-10-28', l)).toBe('1 Nov')
      expect(formatShortDate('2025-11-01', '2026-10-28', l)).toBe('1 Nov 2025')
      expect(formatDayHeader('2026-10-30', '2026-10-30', l)).toBe('Fri, 30 Oct')
      expect(formatDayHeader('2025-10-30', '2026-10-30', l)).toBe('Thu, 30 Oct 2025')
    }

    show('month-first')
    for (const l of [GB, US]) {
      expect(formatDay('2026-10-30', l)).toBe('Oct 30, 2026')
      expect(formatShortDate('2026-11-01', '2026-10-28', l)).toBe('Nov 1')
      expect(formatShortDate('2025-11-01', '2026-10-28', l)).toBe('Nov 1, 2025')
      expect(formatDayHeader('2026-10-30', '2026-10-30', l)).toBe('Fri, Oct 30')
      expect(formatDayHeader('2025-10-30', '2026-10-30', l)).toBe('Thu, Oct 30, 2025')
    }
  })

  it('prints the full ISO date even where the others drop the year', () => {
    show('iso')
    expect(formatShortDate('2026-11-01', '2026-10-28', GB)).toBe('2026-11-01')
  })

  it('keeps the weekday in an ISO day header', () => {
    show('iso')
    expect(formatDayHeader('2026-10-30', '2026-10-30', GB)).toBe('Fri 2026-10-30')
  })

  it('uses the chosen clock whatever the locale', () => {
    setDateTimeDisplay({ time: '24h', date: 'system' })
    expect(formatTimeOfDay('2026-10-27T14:30:00+04:00', US)).toBe('14:30')
    setDateTimeDisplay({ time: '12h', date: 'system' })
    expect(formatTimeOfDay('2026-10-27T14:30:00+04:00', GB)).toMatch(/^02:30\spm$/i)
    expect(formatTimeOfDay('2026-10-27T14:30:00+04:00', US)).toMatch(/^02:30\sPM$/)
  })

  it('TZ-15.3 shows an instant as the locale does unless told otherwise', () => {
    const at = new Date(2026, 9, 30, 14, 5, 33)
    expect(formatMoment(at)).toBe(at.toLocaleString())
    setDateTimeDisplay({ time: '24h', date: 'iso' })
    expect(formatMoment(at)).toBe('2026-10-30 14:05:33')
    setDateTimeDisplay({ time: '24h', date: 'day-first' })
    expect(formatMoment(at, US)).toBe('30 Oct 2026, 14:05:33')
    setDateTimeDisplay({ time: '24h', date: 'month-first' })
    expect(formatMoment(at, GB)).toBe('Oct 30, 2026, 14:05:33')
    // A set clock with the system date keeps the locale's date fields.
    setDateTimeDisplay({ time: '12h', date: 'system' })
    expect(formatMoment(at, US)).toMatch(/^10\/30\/2026, 2:05:33\sPM$/)
  })

  it('gives the date pickers the date order', () => {
    expect(pickerDateFormat()).toBe('yy-mm-dd')
    show('iso')
    expect(pickerDateFormat()).toBe('yy-mm-dd')
    show('day-first')
    expect(pickerDateFormat()).toBe('dd M yy')
    show('month-first')
    expect(pickerDateFormat()).toBe('M dd, yy')
  })

  it("CONF-03.6 gives the date pickers the locale's month and weekday names", () => {
    const de = pickerLocale('de-DE')
    expect(de.monthNames[9]).toBe('Oktober')
    expect(de.monthNamesShort[2]).toMatch(/^Mär/)
    expect(de.dayNames[1]).toBe('Montag')
    expect(de.dayNamesShort[1]).toMatch(/^Mo\.?$/)
    expect(de.monthNames).toHaveLength(12)
    expect(de.dayNames).toHaveLength(7)
    // Sunday first, as PrimeVue indexes the days.
    expect(pickerLocale('en-GB').dayNames[0]).toBe('Sunday')
    expect(pickerLocale('en-GB').monthNames[0]).toBe('January')
  })

  it('CONF-03.6 heads the weekday columns with two letters, so no two days look alike', () => {
    expect(pickerLocale('en-GB').dayNamesMin).toEqual(['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'])
    expect(pickerLocale('de-DE').dayNamesMin).toEqual(['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'])
    expect(pickerLocale('ru-RU').dayNamesMin).toEqual(['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'])
  })
})

describe('dates without a year', () => {
  const GB = 'en-GB'
  const show = (short: 'like-full' | 'system' | 'day-first' | 'month-first', date = 'iso' as const) =>
    setDateTimeDisplay({ time: 'system', date, short })

  it('follows its own setting for a date of this year', () => {
    show('day-first')
    expect(formatShortDate('2026-11-12', '2026-11-18', GB)).toBe('12 Nov')
    expect(formatShortDate('2025-11-12', '2026-11-18', GB)).toBe('2025-11-12')
    expect(formatDayHeader('2026-11-12', '2026-11-18', GB)).toBe('Thu, 12 Nov')
    expect(formatDayHeader('2025-11-12', '2026-11-18', GB)).toBe('Wed 2025-11-12')
    show('month-first')
    expect(formatShortDate('2026-11-12', '2026-11-18', GB)).toBe('Nov 12')
    expect(formatDayHeader('2026-11-12', '2026-11-18', GB)).toBe('Thu, Nov 12')
    show('system')
    expect(formatShortDate('2026-11-12', '2026-11-18', GB)).toBe('12 Nov')
    expect(formatShortDate('2026-11-12', '2026-11-18', 'en-US')).toBe('Nov 12')
  })

  it("'like-full' and an absent value keep what the full date setting gives", () => {
    show('like-full')
    expect(formatShortDate('2026-11-12', '2026-11-18', GB)).toBe('2026-11-12')
    setDateTimeDisplay({ time: 'system', date: 'iso' })
    expect(formatShortDate('2026-11-12', '2026-11-18', GB)).toBe('2026-11-12')
    expect(formatDayHeader('2026-11-12', '2026-11-18', GB)).toBe('Thu 2026-11-12')
  })

  it('keeps the full date setting for another year', () => {
    setDateTimeDisplay({ time: 'system', date: 'month-first', short: 'day-first' })
    expect(formatShortDate('2025-11-12', '2026-11-18', GB)).toBe('Nov 12, 2025')
  })
})
