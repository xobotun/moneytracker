import { describe, expect, it } from 'vitest'
import { suggestLimit } from '../suggestions'

describe('suggestLimit', () => {
  it('takes the median of six periods, rounded to 10', () =>
    expect(suggestLimit([612, 655, 580, 700, 640, 598])).toBe(630))

  it('looks at the last six periods only, and rounds a half up', () =>
    expect(suggestLimit([500, 512, 498, 700, 640, 598, 300])).toBe(560))

  it('takes the periods there are when fewer than six', () => {
    expect(suggestLimit([123])).toBe(120)
    expect(suggestLimit([100, 300, 200])).toBe(200)
  })

  it('suggests nothing without a period', () => expect(suggestLimit([])).toBeNull())
})
