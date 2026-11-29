import { describe, it, expect, vi } from 'vitest'

vi.mock('../pairOverrides', () => ({ PAIR_OVERRIDES: { 'EUR/KZT': { nearPercent: 3.5 } } }))

import { DEFAULT_TOLERANCES, PAIR_OVERRIDES, tolerancesFor } from '../tolerances'

describe('tolerances', () => {
  it('gives the defaults for any pair', () => {
    expect(tolerancesFor('EUR', 'USD')).toEqual(DEFAULT_TOLERANCES)
    expect(DEFAULT_TOLERANCES.sameMomentSeconds).toBe(60)
    expect(DEFAULT_TOLERANCES.nearPercent).toBe(3)
  })
  it('holds the memory numbers', () => {
    expect(DEFAULT_TOLERANCES.memory).toEqual({
      sample: 10,
      streak: 3,
      alike: { amount: 32, account: 16, source: 8, kind: 4, sign: 2, near: 1 },
      nearPercent: 20,
    })
  })
  it('no weight is negative', () => {
    for (const w of Object.values(DEFAULT_TOLERANCES.score)) expect(w).toBeGreaterThanOrEqual(0)
  })
  it('an override for a pair applies whichever way round', () => {
    expect(PAIR_OVERRIDES['EUR/KZT']).toBeDefined()
    expect(tolerancesFor('KZT', 'EUR').nearPercent).toBe(3.5)
    expect(tolerancesFor('EUR', 'KZT').nearPercent).toBe(3.5)
    expect(tolerancesFor('KZT', 'EUR').transferDays).toBe(5)
  })
})
