const formats = new Map<string, Intl.DateTimeFormat>()

/**
 * The Intl formatter for `locale` and `options`, built on first use and then
 * reused: building one costs far more than formatting with it, and the
 * Transactions list formats a date or a time for every row.
 */
function dateTimeFormat(
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${locale ?? ''}|${JSON.stringify(options)}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.DateTimeFormat(locale, options)
    formats.set(key, format)
  }
  return format
}

/**
 * A calendar day ('YYYY-MM-DD') for display, e.g. "24 Oct 2026". Formatted in
 * UTC, where the string's midnight lies, so no time zone shifts it a day.
 */
export function formatDay(date: string, locale?: string): string {
  return dateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(utcDate(date))
}

function utcDate(day: string): Date {
  return new Date(`${day}T00:00:00Z`)
}

function sameYear(day: string, today: string): boolean {
  return day.slice(0, 4) === today.slice(0, 4)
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
 * pattern, with a comma added after the weekday only if it has none.
 */
export function formatDayHeader(day: string, today: string, locale?: string): string {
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

/** A day such as "1 Nov", with the year ("1 Nov 2025") when it is not the year of `today`. */
export function formatShortDate(day: string, today: string, locale?: string): string {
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
 * 12-hour where the locale uses it.
 */
export function formatTimeOfDay(local: string, locale?: string): string {
  const [, hh, mm] = /T(\d{2}):(\d{2})/.exec(local) ?? []
  return dateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(1970, 0, 1, Number(hh), Number(mm))))
}

/** The device's current IANA time zone, e.g. "Europe/Berlin". */
export function deviceZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}
