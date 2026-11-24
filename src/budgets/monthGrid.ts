import { addDays } from '@/money/dates'

// The days a month calendar shows: whole weeks from Monday to Sunday, from
// the week holding the month's first day to the week holding its last.

export interface MonthGrid {
  month: string // 'YYYY-MM'
  from: string // the Monday on or before the 1st
  to: string // the Sunday on or after the last day
  weeks: string[][] // Monday to Sunday, 7 days each, every week holding a day of the month
}

/** The Monday-first weeks covering the month holding `day` ('YYYY-MM-DD'). */
export function monthGrid(day: string): MonthGrid {
  const month = day.slice(0, 7)
  const year = Number(day.slice(0, 4))
  const monthNumber = Number(day.slice(5, 7))
  const lastDate = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const first = `${month}-01`
  const last = `${month}-${String(lastDate).padStart(2, '0')}`
  const from = addDays(first, -daysSinceMonday(first))
  const to = addDays(last, 6 - daysSinceMonday(last))
  const weeks: string[][] = []
  for (let monday = from; monday <= to; monday = addDays(monday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, k) => addDays(monday, k)))
  }
  return { month, from, to, weeks }
}

/** 0 for a Monday … 6 for a Sunday. */
function daysSinceMonday(day: string): number {
  const weekday = new Date(
    Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))),
  ).getUTCDay()
  return (weekday + 6) % 7
}
