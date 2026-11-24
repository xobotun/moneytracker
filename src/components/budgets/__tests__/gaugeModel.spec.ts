import { describe, expect, it } from 'vitest'
import { EUR, eurTotal, periodView } from '@/budgets/__tests__/fixtures'
import { formatApprox, formatMoney } from '@/format/currency'
import { fullnessText, gaugeInputOf, gaugeLabel, gaugeModel } from '../gaugeModel'

const TODAY = '2026-11-14'
const THRESHOLDS = [0.8, 1]
const eur = (value: number) => formatApprox({ value, currency: 'EUR' })

describe('gaugeInputOf', () => {
  it("takes the ledger's available and result and the settings' limit kind and pace", () => {
    const v = periodView({ spent: 430, booked: 50 })
    expect(gaugeInputOf(v)).toEqual({
      period: v.period,
      available: 700,
      by_end: 480,
      result: 220,
      limit_kind: 'at_most',
      pace: 'straight',
    })
  })
})

describe('gaugeModel', () => {
  it('draws spent, booked, the limit and the pace within the limit', () => {
    const m = gaugeModel(periodView({ spent: 430, booked: 50 }), TODAY, THRESHOLDS)
    expect(m.kind).toBe('limit')
    expect(m.spent).toBeCloseTo(430 / 700)
    expect(m.booked).toBeCloseTo(50 / 700)
    expect([m.overSpent, m.overBooked]).toEqual([0, 0])
    expect(m.limitAt).toBe(1)
    expect(m.paceAt).toBeCloseTo(326.67 / 700, 4)
    expect(m.fullness).toBeCloseTo(480 / 700)
    expect([m.verdict, m.tone]).toEqual(['within', 'neutral'])
  })

  it('turns amber from the first threshold', () => {
    const m = gaugeModel(periodView({ spent: 600, booked: 50 }), TODAY, THRESHOLDS)
    expect(m.tone).toBe('warning')
    expect(gaugeModel(periodView({ spent: 430, booked: 50 }), TODAY, [0.5, 1]).tone).toBe('warning')
  })

  it('scales to what goes past the limit, and draws that part red', () => {
    const m = gaugeModel(periodView({ spent: 650, booked: 100 }), TODAY, THRESHOLDS)
    expect(m.spent).toBeCloseTo(650 / 750)
    expect(m.booked).toBeCloseTo(50 / 750)
    expect(m.overSpent).toBe(0)
    expect(m.overBooked).toBeCloseTo(50 / 750)
    expect(m.limitAt).toBeCloseTo(700 / 750)
    expect([m.verdict, m.tone]).toEqual(['over', 'over'])
  })

  it('splits what is already spent past the limit from what is booked past it', () => {
    const m = gaugeModel(periodView({ spent: 750, booked: 50 }), TODAY, THRESHOLDS)
    expect(m.spent).toBeCloseTo(700 / 800)
    expect(m.booked).toBe(0)
    expect(m.overSpent).toBeCloseTo(50 / 800)
    expect(m.overBooked).toBeCloseTo(50 / 800)
    expect(m.spent + m.booked + m.overSpent + m.overBooked).toBeCloseTo(1)
  })

  it('an at least budget is neutral while its period runs, with nothing drawn as over', () => {
    const atLeast = { limit_kind: 'at_least' as const }
    const running = gaugeModel(periodView({ settings: atLeast, spent: 665 }), TODAY, THRESHOLDS)
    expect([running.verdict, running.tone]).toEqual(['none', 'neutral'])
    expect([running.overSpent, running.overBooked]).toEqual([0, 0])
    // Beyond the target is good: the fill goes on past the limit, never red.
    const beyond = gaugeModel(periodView({ settings: atLeast, spent: 800 }), TODAY, THRESHOLDS)
    expect(beyond.spent).toBe(1)
    expect(beyond.limitAt).toBeCloseTo(700 / 800)
    expect([beyond.overSpent, beyond.overBooked]).toEqual([0, 0])
  })

  it('an at least budget is reached or short once its period closed', () => {
    const october = { start: '2026-10-01', end: '2026-10-31', full_days: 31 }
    const atLeast = { limit_kind: 'at_least' as const }
    const short = gaugeModel(
      periodView({ period: october, settings: atLeast, spent: 650 }),
      TODAY,
      THRESHOLDS,
    )
    expect([short.verdict, short.tone]).toEqual(['short', 'short'])
    const reached = gaugeModel(
      periodView({ period: october, settings: atLeast, spent: 720 }),
      TODAY,
      THRESHOLDS,
    )
    expect([reached.verdict, reached.tone]).toEqual(['reached', 'reached'])
  })

  it('draws no fill without a number by the end', () => {
    const noNumber = { value: null, exact: null, relation: '≈' as const, missing_rates: ['KZT'] }
    const m = gaugeModel(
      periodView({ totals: { spent: noNumber, by_end: noNumber } }),
      TODAY,
      THRESHOLDS,
    )
    expect(m.kind).toBe('unknown')
    expect([m.spent, m.booked, m.overSpent, m.overBooked]).toEqual([0, 0, 0, 0])
    expect([m.limitAt, m.paceAt]).toEqual([null, null])
    expect([m.verdict, m.tone]).toEqual(['none', 'neutral'])
  })

  it('an envelope draws no fill', () => {
    const m = gaugeModel(
      periodView({ settings: { flow: 'nothing', limit: null }, available: 120 }),
      TODAY,
      THRESHOLDS,
    )
    expect(m.kind).toBe('envelope')
    expect([m.spent, m.booked, m.overSpent, m.overBooked]).toEqual([0, 0, 0, 0])
    expect([m.limitAt, m.paceAt]).toEqual([null, null])
  })

  it('an open-ended period has no pace', () => {
    const m = gaugeModel(
      periodView({ period: { end: null, full_days: null }, settings: { period_id: null } }),
      TODAY,
      THRESHOLDS,
    )
    expect(m.paceAt).toBeNull()
    expect(m.limitAt).toBe(1)
  })

  it('draws nothing when nothing is available and nothing counted', () => {
    const m = gaugeModel(periodView({ available: 0 }), TODAY, THRESHOLDS)
    expect([m.spent, m.booked, m.overSpent, m.overBooked]).toEqual([0, 0, 0, 0])
    expect([m.limitAt, m.paceAt]).toEqual([null, null])
  })

  it('gives the fullness so far from what is spent so far, with or without a fill', () => {
    const m = gaugeModel(periodView({ spent: 430, booked: 50 }), TODAY, THRESHOLDS)
    expect(m.fullnessSoFar).toBeCloseTo(430 / 700)
    const noNumber = { value: null, exact: null, relation: '≈' as const, missing_rates: ['KZT'] }
    const unknown = periodView({ totals: { spent: noNumber, by_end: noNumber } })
    expect(gaugeModel(unknown, TODAY, THRESHOLDS).fullnessSoFar).toBeNull()
  })
})

describe('fullnessText', () => {
  it('fullnessText writes the share, with a bound only for ≥ and ≤', () => {
    expect(fullnessText(0.7, eurTotal(70))).toBe('70 %')
    const bound = { exact: null, value: 61, relation: '≥' as const, missing_rates: ['KZT'] }
    expect(fullnessText(0.61, bound)).toBe('≥ 61 %')
    expect(fullnessText(0.61, { ...bound, relation: '≤' })).toBe('≤ 61 %')
    expect(fullnessText(0.61, { ...bound, relation: '≈' })).toBe('61 %')
    // An exact total is no bound, whatever its relation says.
    expect(fullnessText(0.7, { ...eurTotal(70), relation: '≥' })).toBe('70 %')
    expect(fullnessText(null, eurTotal(70))).toBeNull()
  })
})

describe('gaugeLabel', () => {
  it('names the fullness and the verdict, and the amounts while they are shown', () => {
    const v = periodView({ spent: 430, booked: 50 })
    const m = gaugeModel(v, TODAY, THRESHOLDS)
    expect(gaugeLabel(v, m, false)).toBe('69 % of the limit, within')
    expect(gaugeLabel(v, m, true)).toBe(
      `69 % of the limit, within: ${formatMoney(EUR(480))} of ${eur(700)} allotted`,
    )
  })

  it('says at least, and names the currency, for a total missing a rate', () => {
    const bound = { value: 430, exact: null, relation: '≥' as const, missing_rates: ['KZT'] }
    const v = periodView({ totals: { spent: bound, by_end: bound } })
    const m = gaugeModel(v, TODAY, THRESHOLDS)
    expect(gaugeLabel(v, m, false)).toBe('at least 61 % of the limit, within; no KZT → EUR rate')
    expect(gaugeLabel(v, m, true)).toBe(
      `at least 61 % of the limit, within: ≥ ${eur(430)} of ${eur(700)} allotted; no KZT → EUR rate`,
    )
  })

  it('says so when there is no number, an envelope, or a target', () => {
    const noNumber = { value: null, exact: null, relation: '≈' as const, missing_rates: ['KZT'] }
    const unknown = periodView({ totals: { spent: noNumber, by_end: noNumber } })
    expect(gaugeLabel(unknown, gaugeModel(unknown, TODAY, THRESHOLDS), false)).toBe(
      'No number by the end; no KZT → EUR rate',
    )
    const envelope = periodView({ settings: { flow: 'nothing', limit: null }, available: 120 })
    expect(gaugeLabel(envelope, gaugeModel(envelope, TODAY, THRESHOLDS), true)).toBe(
      `An envelope holding ${eur(120)}`,
    )
    expect(gaugeLabel(envelope, gaugeModel(envelope, TODAY, THRESHOLDS), false)).toBe('An envelope')
    const target = periodView({ settings: { limit_kind: 'at_least', limit: EUR(700) }, spent: 350 })
    expect(gaugeLabel(target, gaugeModel(target, TODAY, THRESHOLDS), false)).toBe(
      '50 % of the target, still running',
    )
  })

  it('names the limit as the page does, for all four readings', () => {
    const words = (flow: 'spending' | 'income', limit_kind: 'at_most' | 'at_least') => {
      const v = periodView({ settings: { flow, limit_kind, limit: EUR(700) }, spent: 350 })
      return gaugeLabel(v, gaugeModel(v, TODAY, THRESHOLDS), false)
    }
    expect(words('spending', 'at_most')).toMatch(/ of the limit,/)
    expect(words('spending', 'at_least')).toMatch(/ of the target,/)
    expect(words('income', 'at_least')).toMatch(/ of the target,/)
    expect(words('income', 'at_most')).toMatch(/ of the cap,/)
  })
})
