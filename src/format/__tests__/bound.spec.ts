import { describe, it, expect } from 'vitest'
import { BOUND_STYLES, boundLead, boundedParts, flipRelation } from '../bound'

describe('boundedParts', () => {
  it('reads a bound as at least this much, before the minus', () => {
    expect(boundedParts(-10, '≤', false, 'at-least')).toEqual({
      sign: '−',
      symbol: '≥',
      signFirst: false,
    })
    expect(boundedParts(-10, '≥', false, 'at-least').symbol).toBe('≤')
    expect(boundedParts(10, '≥', true, 'at-least')).toEqual({
      sign: '+',
      symbol: '≥',
      signFirst: false,
    })
    // Positives never flip.
    expect(boundedParts(10, '≤', false, 'at-least')).toEqual({
      sign: '',
      symbol: '≤',
      signFirst: false,
    })
    expect(boundedParts(-23.4, '≈', false, 'at-least').symbol).toBe('≈')
  })

  it('reads a bound as the exact relation of the value', () => {
    expect(boundedParts(-10, '≤', false, 'value').symbol).toBe('≤')
    expect(boundedParts(-10, '≥', false, 'value').symbol).toBe('≥')
    expect(boundedParts(-10, '≤', false, 'value').signFirst).toBe(false)
  })

  it('reads a bound after the minus', () => {
    expect(boundedParts(-10, '≤', false, 'after-sign')).toEqual({
      sign: '−',
      symbol: '≥',
      signFirst: true,
    })
    expect(boundedParts(10, '≥', true, 'after-sign')).toEqual({
      sign: '+',
      symbol: '≥',
      signFirst: true,
    })
  })

  it('never flips ≈, and has no symbol without a relation', () => {
    for (const style of BOUND_STYLES) {
      expect(boundedParts(-5, '≈', false, style).symbol).toBe('≈')
      expect(boundedParts(5, '≈', false, style).symbol).toBe('≈')
      expect(boundedParts(-5, undefined, false, style).symbol).toBeUndefined()
    }
  })

  it('flips ≥ and ≤ into each other', () => {
    expect(flipRelation('≥')).toBe('≤')
    expect(flipRelation('≤')).toBe('≥')
    expect(flipRelation('≈')).toBe('≈')
  })
})

describe('boundLead', () => {
  it('writes what stands before the digits', () => {
    expect(boundLead(boundedParts(-10, '≤', false, 'at-least'), true)).toBe('≥ −')
    expect(boundLead(boundedParts(-10, '≤', false, 'value'), true)).toBe('≤ −')
    expect(boundLead(boundedParts(-10, '≤', false, 'after-sign'), true)).toBe('−≥')
    expect(boundLead(boundedParts(10, '≥', true, 'after-sign'), true)).toBe('+≥')
    expect(boundLead(boundedParts(-10, '≈', false, 'after-sign'), false)).toBe('≈ ')
    expect(boundLead(boundedParts(10, '≥', false, 'after-sign'), true)).toBe('≥ ')
    expect(boundLead(boundedParts(-10, undefined, false, 'at-least'), true)).toBe('−')
  })
})
