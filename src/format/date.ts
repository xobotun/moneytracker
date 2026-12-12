import { shallowRef } from 'vue'

export const TIME_FORMATS = ['system', '24h', '12h'] as const
export const DATE_FORMATS = ['system', 'iso', 'day-first', 'month-first'] as const
/** How a date of this year is shown without its year; 'like-full' follows the full date format. */
export const SHORT_DATE_FORMATS = ['like-full', 'system', 'day-first', 'month-first'] as const
export type TimeFormat = (typeof TIME_FORMATS)[number]
export type DateFormat = (typeof DATE_FORMATS)[number]
export type ShortDateFormat = (typeof SHORT_DATE_FORMATS)[number]
export interface DateTimeDisplay {
  time: TimeFormat
  date: DateFormat
  /** Absent means 'like-full'. */
  short?: ShortDateFormat
}

/**
 * The display preferences every function here follows. A ref, so whatever a
 * template or computed formats re-renders when they change.
 */
const current = shallowRef<DateTimeDisplay>({ time: 'system', date: 'system' })

/** Sets the display preferences every function here follows (the layout store calls it on hydrate and on each change). */
export function setDateTimeDisplay(display: DateTimeDisplay): void {
  current.value = display
}

/** The clock rows show: the preference, or for 'system' the locale's hour cycle. */
export function effectiveClock(
  locale?: string,
  display: DateTimeDisplay = current.value,
): '12h' | '24h' {
  if (display.time !== 'system') return display.time
  const { hourCycle } = dateTimeFormat(locale, { hour: 'numeric' }, 'system').resolvedOptions() as {
    hourCycle?: string
  }
  return hourCycle === 'h11' || hourCycle === 'h12' ? '12h' : '24h'
}

/** The PrimeVue DatePicker `dateFormat` for the date preference. */
export function pickerDateFormat(display: DateTimeDisplay = current.value): string {
  if (display.date === 'day-first') return 'dd M yy'
  if (display.date === 'month-first') return 'M dd, yy'
  return 'yy-mm-dd'
}

/**
 * The names PrimeVue's DatePicker shows (month names for `M` and `MM` in its date format, the
 * weekday header), from the browser's locale (or `locale`) instead of PrimeVue's English.
 * Days are indexed from Sunday, as PrimeVue does.
 */
export function pickerLocale(locale?: string): {
  dayNames: string[]
  dayNamesShort: string[]
  dayNamesMin: string[]
  monthNames: string[]
  monthNamesShort: string[]
} {
  const names = (options: Intl.DateTimeFormatOptions, count: number, day: (i: number) => Date) =>
    Array.from({ length: count }, (_, i) =>
      dateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(day(i)),
    )
  // 2026-01-04 is a Sunday.
  const weekday = (i: number) => new Date(Date.UTC(2026, 0, 4 + i))
  const month = (i: number) => new Date(Date.UTC(2026, i, 1))
  return {
    dayNames: names({ weekday: 'long' }, 7, weekday),
    dayNamesShort: names({ weekday: 'short' }, 7, weekday),
    // Narrow names ("S M T W T F S") make Tuesday and Thursday look alike: the short ones cut to two letters.
    dayNamesMin: names({ weekday: 'short' }, 7, weekday).map((n) =>
      Array.from(n.replace(/\.$/, '')).slice(0, 2).join(''),
    ),
    monthNames: names({ month: 'long' }, 12, month),
    monthNamesShort: names({ month: 'short' }, 12, month),
  }
}

const formats = new Map<string, Intl.DateTimeFormat>()

/**
 * The Intl formatter for `locale` and `options`, built on first use and then
 * reused: building one costs far more than formatting with it, and the
 * Transactions list formats a date or a time for every row. The clock
 * preference goes into the options as `hourCycle` (none for 'system') when
 * `time` is given, so it is part of the cache key.
 */
function dateTimeFormat(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
  time: TimeFormat = 'system',
): Intl.DateTimeFormat {
  const withClock: Intl.DateTimeFormatOptions =
    time === 'system' ? options : { ...options, hourCycle: time === '24h' ? 'h23' : 'h12' }
  const key = `${locale ?? ''}|${JSON.stringify(withClock)}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat(locale, withClock)
    formats.set(key, format)
  }
  return format
}

function utcDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`)
}

/** The date format a date shown without its year follows: its own setting, or the full one for 'like-full' (or none). */
function shortFormat(display: DateTimeDisplay): DateFormat {
  return display.short === undefined || display.short === 'like-full' ? display.date : display.short
}

function sameYear(day: string, today: string): boolean {
  return day.slice(0, 4) === today.slice(0, 4)
}

/**
 * The month name (the locale's) and day of `day` in the date preference's order,
 * with the year when asked: "30 Oct 2026" (day first), "Oct 30, 2026" (month first).
 */
function orderedDate(
  day: string,
  locale: string | undefined,
  withYear: boolean,
  order: 'day-first' | 'month-first',
): string {
  const month = dateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(utcDate(day))
  const dayOfMonth = String(Number(day.slice(8, 10)))
  const year = day.slice(0, 4)
  if (order === 'day-first') return `${dayOfMonth} ${month}${withYear ? ` ${year}` : ''}`
  return `${month} ${dayOfMonth}${withYear ? `, ${year}` : ''}`
}

/**
 * A calendar day ('YYYY-MM-DD') for display, e.g. "24 Oct 2026". Formatted in
 * UTC, where the string's midnight lies, so no time zone shifts it a day.
 */
export function formatDay(date: string, locale?: string, display = current.value): string {
  if (display.date === 'iso') return date
  if (display.date !== 'system') return orderedDate(date, locale, true, display.date)
  return dateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(utcDate(date))
}

/** 'Today' or 'Yesterday' for `day` seen on `today` (both 'YYYY-MM-DD', the device's date), else null. */
export function dayName(day: string, today: string): 'Today' | 'Yesterday' | null {
  if (day === today) return 'Today'
  return utcDate(today).getTime() - utcDate(day).getTime() === 86_400_000 ? 'Yesterday' : null
}

/**
 * A day header such as "Mon, 26 Oct", with the year ("Mon, 26 Oct 2025") when it
 * is not the year of `today` (both 'YYYY-MM-DD'). The comma after the weekday is
 * guaranteed for en-GB, whose ICU data omits it; other locales get their own
 * pattern, with a comma added after the weekday only if it has none. ISO 8601
 * keeps the weekday and writes the whole date: "Mon 2026-10-26".
 */
export function formatDayHeader(
  day: string,
  today: string,
  locale?: string,
  display = current.value,
): string {
  const date = sameYear(day, today) ? shortFormat(display) : display.date
  if (date !== 'system') {
    const weekday = dateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(
      utcDate(day),
    )
    if (date === 'iso') return `${weekday} ${day}`
    return `${weekday}, ${orderedDate(day, locale, !sameYear(day, today), date)}`
  }
  const parts = dateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(sameYear(day, today) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).formatToParts(utcDate(day))
  return parts
    .map((part, i) =>
      part.type === 'literal' && parts[i - 1]?.type === 'weekday' && !part.value.includes(',')
        ? `,${part.value}`
        : part.value,
    )
    .join('')
}

/**
 * A day such as "1 Nov", with the year ("1 Nov 2025") when it is not the year of `today`; ISO 8601
 * always the full date. A day of today's year follows the setting for dates without a year, one of
 * another year the full date setting.
 */
export function formatShortDate(
  day: string,
  today: string,
  locale?: string,
  display = current.value,
): string {
  const date = sameYear(day, today) ? shortFormat(display) : display.date
  if (date === 'iso') return day
  if (date !== 'system') return orderedDate(day, locale, !sameYear(day, today), date)
  return dateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(sameYear(day, today) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(utcDate(day))
}

/**
 * The wall time written in an offset-bearing ISO moment
 * ('2026-10-27T01:05:00+04:00' → "01:05"), never converted to the device zone.
 * By the clock preference; 'system' is 12-hour where the locale uses it.
 */
export function formatTimeOfDay(local: string, locale?: string, display = current.value): string {
  const [, hh, mm] = /T(\d{2}):(\d{2})/.exec(local) ?? []
  return dateTimeFormat(
    locale,
    { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' },
    display.time,
  ).format(new Date(Date.UTC(1970, 0, 1, Number(hh), Number(mm))))
}

/**
 * An instant (a sync time) in the device's zone: date and time with seconds, by
 * the preferences. With both on 'system' it is exactly `toLocaleString()`.
 */
export function formatMoment(at: Date, locale?: string, display = current.value): string {
  const clock: Intl.DateTimeFormatOptions = {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  }
  if (display.date === 'system') {
    return dateTimeFormat(
      locale,
      { year: 'numeric', month: 'numeric', day: 'numeric', ...clock },
      display.time,
    ).format(at)
  }
  const time = dateTimeFormat(locale, { ...clock, hour: '2-digit' }, display.time).format(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  const day = `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
  if (display.date === 'iso') return `${day} ${time}`
  return `${orderedDate(day, locale, true, display.date)}, ${time}`
}

/** The device's current IANA time zone, e.g. "Europe/Berlin". */
export function deviceZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}
