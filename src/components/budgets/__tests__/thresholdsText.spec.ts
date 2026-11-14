import { describe, expect, it } from 'vitest'
import { isBudgetThresholds } from '@/stores/layout-types'
import { parseThresholds, thresholdsText } from '../thresholdsText'

describe('thresholdsText', () => {
  it('writes the thresholds as percentages', () => {
    expect(thresholdsText([0.5, 0.8, 1])).toBe('50, 80, 100')
    expect(thresholdsText([0.825, 1.5])).toBe('82.5, 150')
  })
})

describe('parseThresholds', () => {
  it('reads percentages, with or without the sign', () => {
    expect(parseThresholds('80, 100')).toEqual([0.8, 1])
    expect(parseThresholds('80 %,100%')).toEqual([0.8, 1])
    expect(parseThresholds(' 50 90 ')).toEqual([0.5, 0.9])
    expect(parseThresholds('82.5')).toEqual([0.825])
  })

  it('refuses what is not 1 to 5 ascending percentages', () => {
    for (const text of [
      '100, 80',
      '80, 80',
      '',
      ' , ',
      'abc',
      '80, x',
      '0',
      '1001',
      '-5',
      '1,2,3,4,5,6',
    ]) {
      const parsed = parseThresholds(text)
      expect(parsed, text).toEqual({ error: expect.any(String) })
    }
    expect(parseThresholds('100, 80')).toEqual({
      error: 'List them smallest first, each above the one before: 80, 100.',
    })
  })

  it('gives what the device setting accepts, and reads back what it writes', () => {
    for (const text of ['1', '80, 100', '1000', '10, 20, 30, 40, 50']) {
      const parsed = parseThresholds(text)
      expect(isBudgetThresholds(parsed), text).toBe(true)
      expect(thresholdsText(parsed as number[])).toBe(text)
    }
  })
})
