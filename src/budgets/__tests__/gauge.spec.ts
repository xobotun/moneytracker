import { describe, expect, it } from 'vitest'
import {
  fullnessSoFar,
  gaugeNumbers,
  periodVerdict,
  verdict,
  wordsReading,
  type GaugeInput,
} from '../gauge'
import type { PeriodRange } from '../types'

const NOVEMBER: PeriodRange = {
  start: '2026-11-01',
  end: '2026-11-30',
  cut_short: false,
  full_days: 30,
  estimated: false,
}
const TODAY = '2026-11-14'

/** November, 700 available, `byEnd` by the end; the result as the ledger gives it. */
function g(byEnd: number | null, over: Partial<GaugeInput> = {}): GaugeInput {
  const input: GaugeInput = {
    period: NOVEMBER,
    available: 700,
    by_end: byEnd,
    result: 700 - (byEnd ?? 0),
    limit_kind: 'at_most',
    pace: 'straight',
    ...over,
  }
  return input
}

/** An "at least" gauge: the result is counted − available (more is better). */
function atLeast(byEnd: number, period: PeriodRange): GaugeInput {
  return g(byEnd, { limit_kind: 'at_least', result: byEnd - 700, period })
}

describe('gaugeNumbers', () => {
  it('works out the days, the pace, what is left per day and the fullness', () => {
    const n = gaugeNumbers(g(430), TODAY)
    expect(n.days_gone).toBe(14)
    expect(n.days_left).toBe(17)
    expect(n.pace).toBeCloseTo(326.67, 2)
    expect(n.left_per_day).toBeCloseTo(15.88, 2)
    expect(n.fullness).toBeCloseTo(0.6143, 4)
  })

  it('counts no day gone before the start and none left after the end', () => {
    expect(gaugeNumbers(g(0), '2026-10-20')).toMatchObject({ days_gone: 0, days_left: 30 })
    expect(gaugeNumbers(g(0), '2026-12-05')).toMatchObject({
      days_gone: 30,
      days_left: 0,
      left_per_day: null,
    })
  })

  it('leaves nothing per day once by the end reaches what is available, never less', () => {
    // 795 by the end of 700: 95 over, which the gauge shows; nothing is left per day.
    expect(gaugeNumbers(g(795), TODAY).left_per_day).toBe(0)
    expect(gaugeNumbers(g(700), TODAY).left_per_day).toBe(0)
    // An "at least" period past its target needs nothing more per day.
    expect(gaugeNumbers(atLeast(900, NOVEMBER), TODAY).left_per_day).toBe(0)
    expect(gaugeNumbers(atLeast(360, NOVEMBER), TODAY).left_per_day).toBe(20)
  })

  it('gives no pace when the pace is off', () => {
    expect(gaugeNumbers(g(430, { pace: 'off' }), TODAY).pace).toBeNull()
  })

  it('gives an open-ended period no pace, no left per day and no days left', () => {
    const open: PeriodRange = { ...NOVEMBER, end: null, full_days: null }
    expect(gaugeNumbers(g(430, { period: open }), TODAY)).toEqual({
      days_gone: 14,
      days_left: null,
      pace: null,
      left_per_day: null,
      fullness: 430 / 700,
    })
  })

  it('gives a one-day period no left per day', () => {
    const day: PeriodRange = { ...NOVEMBER, end: '2026-11-01', full_days: 1 }
    expect(gaugeNumbers(g(10, { period: day }), '2026-11-01').left_per_day).toBeNull()
  })

  it('gives no fullness with nothing available or no number by the end', () => {
    expect(gaugeNumbers(g(430, { available: 0 }), TODAY).fullness).toBeNull()
    expect(gaugeNumbers(g(430, { available: -50 }), TODAY).fullness).toBeNull()
    expect(gaugeNumbers(g(null), TODAY)).toMatchObject({ fullness: null, left_per_day: null })
  })
})

describe('fullnessSoFar', () => {
  it('fullness so far is what is spent so far of what is allotted', () => {
    expect(fullnessSoFar(g(70, { available: 100 }), 25)).toBe(0.25)
    expect(fullnessSoFar(g(70, { available: 0 }), 25)).toBeNull()
    expect(fullnessSoFar(g(70, { available: 100 }), null)).toBeNull()
  })
})

describe('verdict', () => {
  it('weighs an "at most" budget by its fullness and the sign of its result', () => {
    expect([559, 560, 700, 701].map((byEnd) => verdict(g(byEnd), TODAY))).toEqual([
      'within',
      'warning',
      'warning',
      'over',
    ])
  })

  it("trusts the ledger's result over a comparison of the two numbers", () => {
    // Float dust: the ledger snapped the result to 0, so it is not over.
    expect(verdict(g(700.0000000000001, { result: 0 }), TODAY)).toBe('warning')
  })

  it('takes the first threshold as the warning', () => {
    expect(verdict(g(430), TODAY, [0.5, 1])).toBe('warning')
    expect(verdict(g(430), TODAY, [0.7, 1])).toBe('within')
  })

  it('gives an "at least" budget no verdict while its period runs, then reached or short', () => {
    expect(verdict(atLeast(650, NOVEMBER), TODAY)).toBe('none')
    expect(verdict(atLeast(650, NOVEMBER), '2026-12-01')).toBe('short')
    expect(verdict(atLeast(700, NOVEMBER), '2026-12-01')).toBe('reached')
    const open: PeriodRange = { ...NOVEMBER, end: null, full_days: null }
    expect(verdict(atLeast(800, open), '2027-12-01')).toBe('none')
  })

  it('gives no verdict without a number by the end', () => {
    expect(verdict(g(null, { result: 100 }), TODAY)).toBe('none')
  })
})

describe('periodVerdict', () => {
  it('at most: overspent or available from the ledger result', () => {
    expect(periodVerdict(g(941.96, { result: -241.96 }), 0, 'spend_cap')).toEqual({
      kind: 'overspent',
      amount: 241.96,
    })
    expect(periodVerdict(g(580, { result: 120 }), 0, 'spend_cap')).toEqual({ kind: 'available', amount: 120 })
  })

  it('at least: still to reach against Allotted by what is received so far, then reached', () => {
    const target = (byEnd: number) =>
      g(byEnd, { limit_kind: 'at_least', available: 1500, result: byEnd - 1500 })
    expect(periodVerdict(target(1500), 300, 'target')).toEqual({ kind: 'to_reach', amount: 1200 })
    expect(periodVerdict(target(1500), 1500, 'target')).toEqual({ kind: 'reached', amount: null })
    expect(periodVerdict(target(1600), 1600, 'target')).toEqual({ kind: 'reached', amount: null })
  })

  it('says none without a number by the end', () => {
    expect(periodVerdict(g(null), 0, 'spend_cap')).toEqual({ kind: 'none', amount: null })
    expect(periodVerdict(g(null, { limit_kind: 'at_least' }), 300, 'target')).toEqual({
      kind: 'none',
      amount: null,
    })
  })
})

describe('wordsReading', () => {
  it('names the words of each flow and limit kind', () => {
    expect(wordsReading({ flow: 'spending', limit_kind: 'at_most' })).toBe('spend_cap')
    expect(wordsReading({ flow: 'nothing', limit_kind: 'at_most' })).toBe('spend_cap')
    expect(wordsReading({ flow: 'spending', limit_kind: 'at_least' })).toBe('spend_min')
    expect(wordsReading({ flow: 'income', limit_kind: 'at_least' })).toBe('target')
    expect(wordsReading({ flow: 'transfers_in', limit_kind: 'at_least' })).toBe('target')
    expect(wordsReading({ flow: 'income', limit_kind: 'at_most' })).toBe('cap')
    expect(wordsReading({ flow: 'transfers_in', limit_kind: 'at_most' })).toBe('cap')
  })
})

describe('periodVerdict by reading', () => {
  it('a cap: room left or over the cap, from the ledger result', () => {
    expect(periodVerdict(g(300, { result: 700 }), 300, 'cap')).toEqual({
      kind: 'room_left',
      amount: 700,
    })
    expect(periodVerdict(g(1100, { result: -100 }), 1100, 'cap')).toEqual({
      kind: 'over_cap',
      amount: 100,
    })
  })

  it('a spending minimum: still to spend against Allotted, then reached', () => {
    const min = (byEnd: number) =>
      g(byEnd, { limit_kind: 'at_least', available: 1500, result: byEnd - 1500 })
    expect(periodVerdict(min(1500), 300, 'spend_min')).toEqual({ kind: 'to_spend', amount: 1200 })
    expect(periodVerdict(min(1500), 1500, 'spend_min')).toEqual({ kind: 'reached', amount: null })
  })
})
