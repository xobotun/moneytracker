import { describe, expect, it } from 'vitest'
import {
  BIG,
  bigFit,
  compactBoxWidth,
  compactOverflowing,
  inputPadding,
  leadWidth,
  typedOverflows,
  type GuideRoom,
} from '../amountMeasure'

const room = (over: Partial<GuideRoom> = {}): GuideRoom => ({
  sign: 0,
  minus: 0,
  before: 0,
  typed: 0,
  derived: 0,
  after: 0,
  ...over,
})

describe('amountMeasure', () => {
  it('adds the pieces before the digits', () => {
    expect(leadWidth(room({ sign: 10, minus: 5, before: 12, typed: 99 }))).toBe(27)
    expect(leadWidth(room())).toBe(0)
  })

  describe('compactOverflowing', () => {
    it('never overflows with no typed text or an unmeasured ruler', () => {
      expect(compactOverflowing(room({ after: 500 }), 100)).toBe(false)
      expect(compactOverflowing(room({ typed: 500 }), 0)).toBe(false)
    })
    it('allows half a pixel of slack, suffix and lead included', () => {
      const r = room({ sign: 5, before: 5, typed: 80, after: 10 })
      expect(compactOverflowing(r, 100)).toBe(false)
      expect(compactOverflowing(r, 99.5)).toBe(false)
      expect(compactOverflowing({ ...r, typed: 80.1 }, 99.5)).toBe(true)
    })
  })

  describe('typedOverflows', () => {
    it('ignores the suffix and derived value, weighs lead and typed text', () => {
      const r = room({ before: 20, typed: 80, after: 999, derived: 999 })
      expect(typedOverflows(r, 100)).toBe(false)
      expect(typedOverflows(r, 99.5)).toBe(false)
      expect(typedOverflows({ ...r, typed: 81 }, 100)).toBe(true)
    })
    it('never overflows with no typed text', () => {
      expect(typedOverflows(room({ before: 500 }), 10)).toBe(false)
    })
  })

  describe('bigFit', () => {
    const floor = BIG.floor / BIG.size
    it('stays at full size when everything fits', () => {
      expect(bigFit(room({ typed: 100 }), 200, 1)).toBe(1)
    })
    it('shrinks to the share that fits', () => {
      expect(bigFit(room({ typed: 200 }), 150, 1)).toBeCloseTo(0.75)
    })
    it('weighs at full size: a shrunk font is no room to spare', () => {
      // Shown at 0.75, the pieces measure 150 px; at full size they are 200 px.
      expect(bigFit(room({ typed: 150 }), 150, 0.75)).toBe(0.75)
      // More room grows it back, but never past 1.
      expect(bigFit(room({ typed: 150 }), 1000, 0.75)).toBe(1)
    })
    it('stops at the floor', () => {
      expect(bigFit(room({ typed: 1000 }), 100, 1)).toBeCloseTo(floor)
    })
    it('keeps the current share for a change under the epsilon', () => {
      expect(bigFit(room({ typed: 100.2 }), 100, 1)).toBe(1)
      expect(bigFit(room({ typed: 100.2 }), 100, 0.998)).toBe(0.998)
    })
    it('keeps the current share when the overlay has no room (0 over 0)', () => {
      expect(bigFit(room(), 0, 0.8)).toBe(0.8)
      // Room but nothing shown: infinite room, so full size (as the component always did).
      expect(bigFit(room(), 100, 0.8)).toBe(1)
    })
  })

  describe('compactBoxWidth', () => {
    it('clamps what the cell shows between the ch bounds, with its padding', () => {
      const r = room({ sign: 4, minus: 1, before: 2, typed: 30, derived: 20, after: 8 })
      expect(compactBoxWidth('0.5rem', r)).toBe(
        'clamp(calc(7ch + 0.5rem + 0.5rem + 2px), calc(65px + 0.5rem + 0.5rem + 2px), calc(11ch + 0.5rem + 0.5rem + 2px))',
      )
    })
    it('is the minimum for an empty cell', () => {
      expect(compactBoxWidth('1px', room())).toContain('calc(0px + 1px')
    })
  })

  describe('inputPadding', () => {
    const r = room({ sign: 6, before: 10, after: 12 })
    it('makes room for the lead, and the suffix in a split cell', () => {
      expect(inputPadding('8px', r, { overflowing: false, compact: false })).toEqual({
        paddingLeft: 'calc(8px + 16px)',
        paddingRight: '8px',
      })
      expect(inputPadding('8px', r, { overflowing: false, compact: true })).toEqual({
        paddingLeft: 'calc(8px + 16px)',
        paddingRight: 'calc(8px + 12px)',
      })
    })
    it('keeps no room while the text overflows', () => {
      expect(inputPadding('8px', r, { overflowing: true, compact: true })).toEqual({
        paddingLeft: '8px',
        paddingRight: '8px',
      })
    })
  })
})
