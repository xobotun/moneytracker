import { describe, expect, it } from 'vitest'
import { monthGrid } from '../monthGrid'

describe('monthGrid', () => {
  it('covers November 2026 in six Monday-first weeks', () => {
    const grid = monthGrid('2026-11-14')
    expect(grid.month).toBe('2026-11')
    expect(grid.from).toBe('2026-10-26')
    expect(grid.to).toBe('2026-12-06')
    expect(grid.weeks).toHaveLength(6)
    expect(grid.weeks[0]).toEqual([
      '2026-10-26',
      '2026-10-27',
      '2026-10-28',
      '2026-10-29',
      '2026-10-30',
      '2026-10-31',
      '2026-11-01',
    ])
    expect(grid.weeks.every((week) => week.length === 7)).toBe(true)
    expect(grid.weeks[5]![6]).toBe('2026-12-06')
  })

  it('February 2027 starts on a Monday and fills four weeks', () => {
    const grid = monthGrid('2027-02-10')
    expect(grid.month).toBe('2027-02')
    expect(grid.from).toBe('2027-02-01')
    expect(grid.to).toBe('2027-02-28')
    expect(grid.weeks).toHaveLength(4)
    expect(grid.weeks.flat()).toHaveLength(28)
  })

  it('a month ending on a Tuesday runs into April', () => {
    const grid = monthGrid('2026-03-31')
    expect(grid.month).toBe('2026-03')
    expect(grid.from).toBe('2026-02-23')
    expect(grid.to).toBe('2026-04-05')
    expect(grid.weeks).toHaveLength(6)
    expect(grid.weeks[5]).toEqual([
      '2026-03-30',
      '2026-03-31',
      '2026-04-01',
      '2026-04-02',
      '2026-04-03',
      '2026-04-04',
      '2026-04-05',
    ])
  })
})
