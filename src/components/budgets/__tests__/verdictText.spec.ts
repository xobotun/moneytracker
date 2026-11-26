import { describe, expect, it } from 'vitest'
import { eurTotal, periodView } from '@/budgets/__tests__/fixtures'
import { formatMoney } from '@/format/currency'
import { GAUGE_COLOURS } from '../gaugeModel'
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
  flow: 'income' as const, // a target to reach; a spending minimum reads "to spend" (below)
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

describe('verdictParts by flow and limit kind', () => {
  const limit = { value: 150000, scale: 2, currency: 'EUR' }
  const income = (kind: 'at_most' | 'at_least', spent: number) =>
    periodView({
      available: 1500,
      spent,
      settings: { flow: 'income', limit_kind: kind, limit },
    })
  const parts = (v: ReturnType<typeof periodView>, mode: VerdictMode) =>
    verdictParts(v, TODAY, THRESHOLDS, mode)

  for (const flow of ['income', 'transfers_in'] as const) {
    it(`words ${flow} at most as a cap: room left, over the cap by (red)`, () => {
      const v = (spent: number) =>
        periodView({ available: 1500, spent, settings: { flow, limit_kind: 'at_most', limit } })
      const room = parts(v(300), 'page')
      expect(text(room.parts)).toBe(`Room left ${eur(1200)}`)
      expect(room.tone).toBe('neutral')
      const over = parts(v(1600), 'page')
      expect(text(over.parts)).toBe(`Over the cap by ${eur(100)}`)
      expect(over.tone).toBe('over')
      // Red words, as the design says; the dial keeps its over tone, and "Overspent" stays amber.
      expect(over.toneClass).toBe(GAUGE_COLOURS.overSpent)
      expect(text(parts(v(300), 'history').parts)).toBe(`within, ${eur(1200)} left`)
      expect(text(parts(v(1600), 'history').parts)).toBe(`over the cap by ${eur(100)}`)
      for (const mode of ['history', 'side'] as const) {
        expect(parts(v(1600), mode).toneClass, mode).toBe(GAUGE_COLOURS.overSpent)
      }
    })

    it(`words ${flow} at least as a target to reach`, () => {
      const v = (spent: number) =>
        periodView({ available: 1500, spent, settings: { flow, limit_kind: 'at_least', limit } })
      expect(text(parts(v(300), 'page').parts)).toBe(`Still to reach ${eur(1200)}`)
      expect(text(parts(v(1600), 'page').parts)).toBe('Target reached')
      expect(text(parts(v(300), 'history').parts)).toBe(`short by ${eur(1200)}`)
      expect(text(parts(v(1600), 'history').parts)).toBe('reached')
    })
  }

  it('words a spending minimum as still to spend, then target reached', () => {
    const v = (spent: number) =>
      periodView({ available: 1500, spent, settings: { ...atLeast, flow: 'spending' } })
    expect(text(parts(v(300), 'page').parts)).toBe(`Still to spend ${eur(1200)}`)
    expect(text(parts(v(1500), 'page').parts)).toBe('Target reached')
    expect(text(parts(v(300), 'history').parts)).toBe(`short by ${eur(1200)}`)
    expect(text(parts(v(1500), 'history').parts)).toBe('reached')
    expect(text(parts(v(300), 'side').parts)).toBe(`${eur(1200)} to spend`)
  })

  it('keeps income at least on the target words', () => {
    expect(text(parts(income('at_least', 300), 'page').parts)).toBe(`Still to reach ${eur(1200)}`)
  })
})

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
    expect(v.toneClass).toBe(GAUGE_COLOURS.spent.over)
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

  const inexact = (value: number, relation: '≈' | '≥' | '≤') => ({
    value,
    exact: null,
    relation,
    missing_rates: ['KZT'],
  })

  it('prefixes an overspent amount with the by-the-end relation', () => {
    const v = periodView({ totals: { by_end: inexact(941.96, '≥') } })
    expect(text(verdictParts(v, TODAY, THRESHOLDS, 'page').parts)).toBe(
      `Overspent ≥ ${eur(241.96)}`,
    )
  })

  it('takes the relation of "still to reach" from what is received, not by the end', () => {
    const laterUnrated = periodView({
      available: 1500,
      spent: 300,
      settings: atLeast,
      totals: { by_end: inexact(300, '≥') },
    })
    expect(text(verdictParts(laterUnrated, TODAY, THRESHOLDS, 'page').parts)).toBe(
      `Still to reach ${eur(1200)}`,
    )
    const spentUnrated = periodView({
      available: 1500,
      settings: atLeast,
      totals: { spent: inexact(300, '≤'), by_end: inexact(300, '≤') },
    })
    expect(text(verdictParts(spentUnrated, TODAY, THRESHOLDS, 'page').parts)).toBe(
      `Still to reach ≤ ${eur(1200)}`,
    )
  })

  it('marks what an envelope holds approximate only when a rate is missing', () => {
    const settings = { flow: 'nothing' as const, limit: null }
    const exact = periodView({ settings, available: 250 })
    expect(text(verdictParts(exact, TODAY, THRESHOLDS, 'side').parts)).toBe(`holds ${eur(250)}`)
    const unrated = periodView({ settings, available: 250, available_missing_rates: ['KZT'] })
    expect(text(verdictParts(unrated, TODAY, THRESHOLDS, 'side').parts)).toBe(`holds ≈ ${eur(250)}`)
  })
})
