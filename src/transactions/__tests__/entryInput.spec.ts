import { describe, it, expect, afterEach } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { setDateTimeDisplay } from '@/format/date'
import {
  amountInputText,
  parseAmountInput,
  parseDateInput,
  parseTimeInput,
  stepDateText,
  stepTimeText,
  timeInputText,
  zoneNote,
} from '../entryInput'

afterEach(() => setDateTimeDisplay({ time: 'system', date: 'system' }))

describe('parseAmountInput', () => {
  const parse = (t: string) => parseAmountInput(t, 'EUR')

  it('reads a comma or a point as the decimal point, keeping the typed scale', () => {
    expect(parse('12,50')).toEqual({ amount: moneyAmount(1250, 2, 'EUR') })
    expect(parse('12.5')).toEqual({ amount: moneyAmount(125, 1, 'EUR') })
    expect(parse('12')).toEqual({ amount: moneyAmount(12, 0, 'EUR') })
    expect(parse('0')).toEqual({ amount: moneyAmount(0, 0, 'EUR') })
    expect(parse('.5')).toEqual({ amount: moneyAmount(5, 1, 'EUR') })
  })

  it('drops spaces, also no-break ones', () => {
    expect(parse('1 234.5')).toEqual({ amount: moneyAmount(12345, 1, 'EUR') })
    expect(parse('1 234')).toEqual({ amount: moneyAmount(1234, 0, 'EUR') })
  })

  it('is empty for nothing', () => {
    expect(parse('')).toEqual({ empty: true })
    expect(parse('  ')).toEqual({ empty: true })
  })

  it('explains what it refuses', () => {
    expect(parse('1,234.50')).toEqual({ error: 'Use one decimal point, no thousands separators' })
    expect(parse('-5')).toEqual({ error: 'Type the amount without a sign' })
    expect(parse('−5')).toEqual({ error: 'Type the amount without a sign' })
    expect(parse('0.123456789')).toEqual({ error: 'At most 8 decimals' })
    expect(parse('99999999999.12345678')).toEqual({ error: 'Too large' })
    expect(parse('12a')).toEqual({ error: 'Not an amount' })
    expect(parse(',')).toEqual({ error: 'Not an amount' })
  })

  it('reads a leading sign when the field takes one (a balance below zero: an overdraft)', () => {
    const signed = (t: string) => parseAmountInput(t, 'EUR', { signed: true })
    expect(signed('-250')).toEqual({ amount: moneyAmount(-250, 0, 'EUR') })
    expect(signed('−250,50')).toEqual({ amount: moneyAmount(-25050, 2, 'EUR') })
    expect(signed('- 1 234.5')).toEqual({ amount: moneyAmount(-12345, 1, 'EUR') })
    expect(signed('+12')).toEqual({ amount: moneyAmount(12, 0, 'EUR') })
    expect(signed('12')).toEqual({ amount: moneyAmount(12, 0, 'EUR') })
    expect(signed('-0')).toEqual({ amount: moneyAmount(0, 0, 'EUR') })
    expect(signed('-')).toEqual({ error: 'Not an amount' })
    expect(signed('--5')).toEqual({ error: 'Not an amount' })
  })

  it('takes 8 decimals for any currency', () => {
    expect(parseAmountInput('0.12345678', 'JPY')).toEqual({
      amount: moneyAmount(12345678, 8, 'JPY'),
    })
  })
})

describe('amountInputText', () => {
  it('writes the scale as stored with a point', () => {
    expect(amountInputText(moneyAmount(1250, 2, 'EUR'))).toBe('12.50')
    expect(amountInputText(moneyAmount(12, 0, 'EUR'))).toBe('12')
    expect(amountInputText(moneyAmount(12505, 3, 'EUR'))).toBe('12.505')
  })
})

describe('parseDateInput', () => {
  it('accepts a real date, also with short month and day', () => {
    expect(parseDateInput('2026-10-15')).toBe('2026-10-15')
    expect(parseDateInput('2026-1-5')).toBe('2026-01-05')
  })
  it('refuses what is not a date', () => {
    expect(parseDateInput('2026-02-30')).toBeNull()
    expect(parseDateInput('15.10.2026')).toBeNull()
    expect(parseDateInput('')).toBeNull()
  })
})

describe('parseTimeInput', () => {
  it('reads the usual ways of typing a time', () => {
    expect(parseTimeInput('14:32')).toBe('14:32')
    expect(parseTimeInput('9:05')).toBe('09:05')
    expect(parseTimeInput('905')).toBe('09:05')
    expect(parseTimeInput('1405')).toBe('14:05')
    expect(parseTimeInput('9.05')).toBe('09:05')
    expect(parseTimeInput('2:32 pm')).toBe('14:32')
    expect(parseTimeInput('12:10 AM')).toBe('00:10')
    expect(parseTimeInput('12:10 pm')).toBe('12:10')
  })
  it('refuses what is not a time', () => {
    expect(parseTimeInput('25:00')).toBeNull()
    expect(parseTimeInput('12:60')).toBeNull()
    expect(parseTimeInput('13:00 pm')).toBeNull()
    expect(parseTimeInput('')).toBeNull()
  })
})

describe('timeInputText', () => {
  it('follows the clock preference', () => {
    setDateTimeDisplay({ time: '24h', date: 'system' })
    expect(timeInputText('14:32')).toBe('14:32')
    setDateTimeDisplay({ time: '12h', date: 'system' })
    expect(timeInputText('14:32')).toBe('02:32 PM')
    expect(timeInputText('00:10')).toBe('12:10 AM')
    expect(timeInputText('12:00')).toBe('12:00 PM')
  })
})

describe('zoneNote', () => {
  it('names the zone and the offset the moment was at', () => {
    expect(zoneNote(localMoment('2026-10-27T01:05:00.000+04:00', 'Asia/Tbilisi'))).toBe(
      'Tbilisi time (UTC+4)',
    )
    expect(zoneNote(localMoment('2026-10-27T01:05:00.000+05:30', 'Asia/Kolkata'))).toBe(
      'Kolkata time (UTC+5:30)',
    )
    expect(zoneNote(localMoment('2026-10-27T01:05:00.000-03:00', 'America/Sao_Paulo'))).toBe(
      'Sao Paulo time (UTC−3)',
    )
    expect(zoneNote(localMoment('2026-01-27T01:05:00.000+00:00', 'Europe/London'))).toBe(
      'London time (UTC)',
    )
  })

  it('TZ-03.1 names a moment written with Z as UTC', () => {
    expect(zoneNote(localMoment('2026-01-27T01:05:00.000Z', 'Europe/London'))).toBe(
      'London time (UTC)',
    )
    // A fixed offset is its own name, whatever the moment is written with.
    expect(zoneNote(localMoment('2026-01-27T01:05:00.000Z', 'Etc/GMT-3'))).toBe('UTC+3 time')
  })
})

describe('stepDateText', () => {
  it('TXN-10.19 steps the segment under the caret, wrapping with no carry', () => {
    expect(stepDateText('2026-10-15', 9, 1)).toEqual({ text: '2026-10-16', start: 8, end: 10 })
    expect(stepDateText('2026-10-15', 10, -1)?.text).toBe('2026-10-14')
    expect(stepDateText('2026-10-31', 9, 1)?.text).toBe('2026-10-01')
    expect(stepDateText('2026-10-01', 9, -1)?.text).toBe('2026-10-31')
    expect(stepDateText('2026-02-01', 9, -1)?.text).toBe('2026-02-28')
    expect(stepDateText('2026-12-15', 6, 1)).toEqual({ text: '2026-01-15', start: 5, end: 7 })
    expect(stepDateText('2026-01-15', 5, -1)?.text).toBe('2026-12-15')
    expect(stepDateText('2026-10-15', 2, 1)).toEqual({ text: '2027-10-15', start: 0, end: 4 })
  })

  it('TXN-10.19 a month with fewer days takes the last day, and a typed short form is written whole', () => {
    expect(stepDateText('2026-01-31', 6, 1)?.text).toBe('2026-02-28')
    expect(stepDateText('2028-01-31', 6, 1)?.text).toBe('2028-02-29')
    expect(stepDateText('2026-10-5', 9, 1)).toEqual({ text: '2026-10-06', start: 8, end: 10 })
  })

  it('TXN-10.19 leaves text that is no date alone', () => {
    expect(stepDateText('', 0, 1)).toBeNull()
    expect(stepDateText('2026-13-01', 3, 1)).toBeNull()
  })
})

describe('stepTimeText', () => {
  it('TXN-10.20 steps hours or minutes on a 24-hour clock, wrapping with no carry', () => {
    setDateTimeDisplay({ time: '24h', date: 'system' })
    expect(stepTimeText('14:32', 1, 1)).toEqual({ text: '15:32', start: 0, end: 2 })
    expect(stepTimeText('14:32', 5, -1)).toEqual({ text: '14:31', start: 3, end: 5 })
    expect(stepTimeText('23:59', 5, 1)?.text).toBe('23:00')
    expect(stepTimeText('00:00', 5, -1)?.text).toBe('00:59')
    expect(stepTimeText('23:10', 2, 1)?.text).toBe('00:10')
    expect(stepTimeText('00:10', 0, -1)?.text).toBe('23:10')
    expect(stepTimeText('1432', 4, 1)?.text).toBe('14:33')
  })

  it('TXN-10.20 on a 12-hour clock hours wrap 1 to 12 keeping AM or PM, and AM/PM swaps', () => {
    setDateTimeDisplay({ time: '12h', date: 'system' })
    expect(stepTimeText('11:30 AM', 1, 1)).toEqual({ text: '12:30 AM', start: 0, end: 2 })
    expect(stepTimeText('12:30 PM', 1, 1)?.text).toBe('01:30 PM')
    expect(stepTimeText('01:30 PM', 1, -1)?.text).toBe('12:30 PM')
    expect(stepTimeText('12:30 AM', 1, -1)?.text).toBe('11:30 AM')
    expect(stepTimeText('02:32 PM', 7, 1)).toEqual({ text: '02:32 AM', start: 6, end: 8 })
    expect(stepTimeText('02:32 AM', 7, -1)?.text).toBe('02:32 PM')
    expect(stepTimeText('02:59 PM', 4, 1)?.text).toBe('02:00 PM')
  })

  it('TXN-10.20 leaves text that is no time alone', () => {
    expect(stepTimeText('', 0, 1)).toBeNull()
    expect(stepTimeText('25:00', 1, 1)).toBeNull()
  })
})
