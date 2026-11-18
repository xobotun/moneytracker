import { describe, expect, it } from 'vitest'
import { eurTotal, periodView } from '@/budgets/__tests__/fixtures'
import { formatMoney } from '@/format/currency'
import type { VerdictMode } from '../verdictText'
import { verdictParts } from '../verdictText'
import type { NotePart } from '../budgetForm'

const TODAY = '2026-11-14'
const THRESHOLDS = [0.8, 1]
const MODES: VerdictMode[] = ['page', 'history', 'side']

/** The parts as one string, amounts written out in full. */
const text = (parts: NotePart[]) =>
  parts.map((p) => (typeof p === 'string' ? p : formatMoney(p))).join('')
const eur = (n: number) => formatMoney({ value: Math.round(n * 100), scale: 2, currency: 'EUR' })

const atLeast = {
  limit_kind: 'at_least' as const,
  limit: { value: 150000, scale: 2, currency: 'EUR' },
}
const view = {
  available: periodView({ spent: 400 }), // 700 available, 300 left
  overspent: periodView({ spent: 941.96 }),
  to_reach: periodView({ available: 1500, spent: 300, settings: atLeast }),
  reached: periodView({ available: 1500, spent: 1500, settings: atLeast }),
  none: periodView({
    totals: { by_end: { value: null, exact: null, relation: '≈', missing_rates: ['KZT'] } },
  }),
}

describe('verdictParts', () => {
  const expected: Record<keyof typeof view, [string, string, string]> = {
    available: [`Available ${eur(300)}`, `within, ${eur(300)} left`, `${eur(300)} left`],
    overspent: [`Overspent ${eur(241.96)}`, `over by ${eur(241.96)}`, `over by ${eur(241.96)}`],
    to_reach: [`Still to reach ${eur(1200)}`, `short by ${eur(1200)}`, `${eur(1200)} to reach`],
    reached: ['Target reached', 'reached', 'reached'],
    none: ['No number yet', 'no number', 'no number'],
  }
  for (const kind of Object.keys(view) as (keyof typeof view)[]) {
    it(`words a ${kind} period in the three modes`, () => {
      MODES.forEach((mode, i) => {
        const { parts } = verdictParts(view[kind], TODAY, THRESHOLDS, mode)
        expect(text(parts)).toBe(expected[kind][i])
      })
    })
  }

  it('gives an overspent page verdict the over tone and its text class', () => {
    const v = verdictParts(view.overspent, TODAY, THRESHOLDS, 'page')
    expect(v.tone).toBe('over')
    expect(v.toneClass).toContain('amber')
  })

  it('keeps the amount a separate part, so Hide amounts can hide it', () => {
    const { parts } = verdictParts(view.available, TODAY, THRESHOLDS, 'page')
    expect(parts).toEqual(['Available ', { value: 30000, scale: 2, currency: 'EUR' }])
  })

  it('reads an envelope in the side mode as what it holds', () => {
    const envelope = periodView({ settings: { flow: 'nothing', limit: null }, available: 250 })
    expect(text(verdictParts(envelope, TODAY, THRESHOLDS, 'side').parts)).toBe(`holds ${eur(250)}`)
  })

  it('names the by-the-end total relation when it is not exact', () => {
    const bound = periodView({
      spent: 400,
      totals: { by_end: { ...eurTotal(400), exact: null, relation: '≥', missing_rates: ['KZT'] } },
    })
    expect(text(verdictParts(bound, TODAY, THRESHOLDS, 'page').parts)).toBe(
      `Available ≥ ${eur(300)}`,
    )
  })

  it('a running at-least period does not count income booked for later', () => {
    // 300 received of 1500, 1500 more booked for later: by the end reaches the target.
    const running = periodView({ available: 1500, spent: 300, booked: 1500, settings: atLeast })
    expect(text(verdictParts(running, TODAY, THRESHOLDS, 'page').parts)).toBe(
      `Still to reach ${eur(1200)}`,
    )
  })
})
