// Parsing what the user types in the transaction dialog: amounts, dates, times, zones.
// The spec is docs/plans/2026-11-01-transaction-dialog-plan.md (Task 3, §6.2).
import type { LocalMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { decimalString } from '@/format/currency'
import { effectiveClock } from '@/format/date'
import { fixedOffset, offsetWords, zoneName } from '@/format/zoneName'
import { isCalendarDate } from '@/money/dates'

/** The most decimals an amount may be typed with, whatever its currency. */
export const MAX_AMOUNT_DECIMALS = 8

export type AmountParse = { amount: MoneyAmount } | { error: string } | { empty: true }

/**
 * An amount as typed: spaces (also no-break) are dropped, exactly one "." or "," is the
 * decimal point, no thousands separators. The scale is what was typed ("12" is scale 0).
 * A sign is refused (a transaction's kind gives it), unless the field is `signed`: a balance
 * correction's amount may be below zero (an overdraft), typed with "-" or "−" ("+" is allowed).
 */
export function parseAmountInput(
  text: string,
  currency: string,
  opts: { signed?: boolean } = {},
): AmountParse {
  const t = text.replace(/[\s ]/g, '')
  if (t === '') return { empty: true }
  const sign = /^[-−+]/.exec(t)?.[0]
  if (sign !== undefined && !opts.signed) return { error: 'Type the amount without a sign' }
  const parsed = unsignedAmount(sign === undefined ? t : t.slice(sign.length), currency)
  if (!('amount' in parsed) || (sign !== '-' && sign !== '−')) return parsed
  const { value, scale } = parsed.amount
  return { amount: moneyAmount(value === 0 ? 0 : -value, scale, currency) }
}

/** The digits of an amount typed without a sign: see `parseAmountInput`. */
function unsignedAmount(t: string, currency: string): AmountParse {
  if (!/^[\d.,]+$/.test(t)) return { error: 'Not an amount' }
  const parts = t.split(/[.,]/)
  if (parts.length > 2) return { error: 'Use one decimal point, no thousands separators' }
  const whole = parts[0]!
  const fraction = parts[1] ?? ''
  if (whole === '' && fraction === '') return { error: 'Not an amount' }
  if (fraction.length > MAX_AMOUNT_DECIMALS)
    return { error: `At most ${MAX_AMOUNT_DECIMALS} decimals` }
  const digits = BigInt(`${whole}${fraction}`)
  if (digits > BigInt(Number.MAX_SAFE_INTEGER)) return { error: 'Too large' }
  return { amount: moneyAmount(Number(digits), fraction.length, currency) }
}

/** An amount as an input shows it: '12.50', the scale as stored, "." as the separator. */
export function amountInputText(amount: MoneyAmount): string {
  return decimalString(amount.value, amount.scale)
}

const pad = (n: number | string) => String(n).padStart(2, '0')

/** 'YYYY-MM-DD' (also 'YYYY-M-D') of a real calendar date, as 'YYYY-MM-DD'; else null. */
export function parseDateInput(text: string): string | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim())
  if (!m) return null
  const day = `${m[1]}-${pad(m[2]!)}-${pad(m[3]!)}`
  return isCalendarDate(day) ? day : null
}

/** 'H:MM', 'HH:MM', 'HMM', 'HHMM', 'H.MM' or '2:32 pm' as 'HH:MM'; else null. */
export function parseTimeInput(text: string): string | null {
  const m = /^(\d{1,2})[:.]?(\d{2})\s*(am|pm|a|p)?$/i.exec(text.trim())
  if (!m) return null
  let hour = Number(m[1])
  const minute = Number(m[2])
  if (minute > 59) return null
  const meridiem = m[3]?.toLowerCase()
  if (meridiem) {
    if (hour < 1 || hour > 12) return null
    hour = (hour % 12) + (meridiem.startsWith('p') ? 12 : 0)
  } else if (hour > 23) {
    return null
  }
  return `${pad(hour)}:${pad(minute)}`
}

/** 'HH:MM' as an input shows it, by the clock preference: '14:32' or '02:32 PM'. */
export function timeInputText(time: string): string {
  if (effectiveClock() === '24h') return time
  const hour = Number(time.slice(0, 2))
  return `${pad(hour % 12 || 12)}${time.slice(2)} ${hour < 12 ? 'AM' : 'PM'}`
}

/**
 * The zone's name and the offset the moment was at: 'Tbilisi time (UTC+4)'. A fixed offset is its
 * own name: `Etc/GMT-3` reads 'UTC+3 time', never 'GMT-3' (`zoneName`).
 */
export function zoneNote(m: LocalMoment): string {
  const name = zoneName(m.zone)
  if (fixedOffset(m.zone) !== null) return `${name} time`
  const o = /([+-])(\d{2}):(\d{2})$/.exec(m.local)
  const minutes = o ? (o[1] === '-' ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3])) : 0
  return `${name} time (${offsetWords(minutes)})`
}
