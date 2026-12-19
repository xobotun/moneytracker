import { describe, expect, it } from 'vitest'
import { timeAgo } from '../ago'

const NOW = new Date('2026-12-19T10:00:00.000Z')
const before = (ms: number) => new Date(NOW.getTime() - ms)
const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

describe('timeAgo', () => {
  it.each([
    [0, 'just now'],
    [59 * 1000, 'just now'],
    [MIN, '1 minute ago'],
    [5 * MIN + 59 * 1000, '5 minutes ago'],
    [59 * MIN, '59 minutes ago'],
    [HOUR, '1 hour ago'],
    [23 * HOUR + 59 * MIN, '23 hours ago'],
    [DAY, '1 day ago'],
    [4 * DAY + HOUR, '4 days ago'],
    [-5 * MIN, 'just now'], // a clock ahead of this one
  ])('SYNC-13.11 %i ms before reads "%s"', (ms, words) => {
    expect(timeAgo(before(ms), NOW)).toBe(words)
  })
})
