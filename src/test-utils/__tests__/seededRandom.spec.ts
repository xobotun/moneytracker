import { describe, expect, it } from 'vitest'
import { distinctCases, seededRandom } from '../seededRandom'

describe('seededRandom', () => {
  it('gives the same sequence for the same seed and another for another seed', () => {
    const a = seededRandom(42)
    const b = seededRandom(42)
    const c = seededRandom(43)
    const seqA = Array.from({ length: 50 }, () => a.next())
    expect(Array.from({ length: 50 }, () => b.next())).toEqual(seqA)
    expect(Array.from({ length: 50 }, () => c.next())).not.toEqual(seqA)
  })

  it('stays in [0, 1) and gives at least 99,900 distinct values in 100,000 draws', () => {
    const r = seededRandom(1)
    const seen = new Set<number>()
    let inRange = true
    for (let i = 0; i < 100_000; i++) {
      const v = r.next()
      if (v < 0 || v >= 1) inRange = false
      seen.add(v)
    }
    expect(inRange).toBe(true)
    expect(seen.size).toBeGreaterThanOrEqual(99_900)
  })

  it('int stays in its closed range and reaches both ends', () => {
    const r = seededRandom(7)
    const got = new Set<number>()
    for (let i = 0; i < 2000; i++) got.add(r.int(-3, 3))
    expect([...got].sort((x, y) => x - y)).toEqual([-3, -2, -1, 0, 1, 2, 3])
    expect(() => r.int(3, 2)).toThrow(RangeError)
  })

  it('pick takes elements of the array and refuses an empty one', () => {
    const r = seededRandom(9)
    const items = ['a', 'b', 'c']
    const got = new Set(Array.from({ length: 200 }, () => r.pick(items)))
    expect([...got].sort()).toEqual(['a', 'b', 'c'])
    expect(() => r.pick([])).toThrow(RangeError)
  })

  it('shuffle is a permutation, leaves its argument alone and is reproducible', () => {
    const items = Array.from({ length: 20 }, (_, i) => i)
    const once = seededRandom(5).shuffle(items)
    expect([...once].sort((x, y) => x - y)).toEqual(items)
    expect(once).not.toEqual(items)
    expect(items).toEqual(Array.from({ length: 20 }, (_, i) => i))
    expect(seededRandom(5).shuffle(items)).toEqual(once)
  })
})

describe('distinctCases', () => {
  it('counts distinct keys apart from repeats', () => {
    const cases = distinctCases()
    expect(cases.add('a')).toBe(true)
    expect(cases.add('b')).toBe(true)
    expect(cases.add('a')).toBe(false)
    expect(cases.count).toBe(2)
    expect(cases.total).toBe(3)
  })
})
