import { describe, expect, it } from 'vitest'
import type { Tag } from '@/db/types'
import type { ShortId } from '@/db/shortId'
import { matchPlace } from '../placeMatch'

function found(name: string, metres: number, autoMatch = true) {
  return { tag: { id: name as ShortId, name } as Tag, metres, autoMatch }
}

describe('matchPlace', () => {
  it('fills in the smallest circle around the position', () => {
    // nearestLocations lists containing circles first, smallest first
    const r = matchPlace([found('shop', 0), found('mall', 0)])
    expect(r.place).toBe('shop')
    expect(r.nearby.map((n) => n.name)).toEqual(['mall'])
  })

  it('never fills in a place with matching off', () => {
    const r = matchPlace([found('shop', 0, false), found('mall', 0)])
    expect(r.place).toBe('mall')
    expect(r.nearby.map((n) => n.name)).toEqual(['shop'])
  })

  it('offers up to five others, nearest edge first', () => {
    const r = matchPlace([
      found('a', 0),
      found('b', 10),
      found('c', 20),
      found('d', 30),
      found('e', 40),
      found('f', 50),
      found('g', 60),
    ])
    expect(r.place).toBe('a')
    expect(r.nearby).toEqual([
      { id: 'b', name: 'b', metres: 10 },
      { id: 'c', name: 'c', metres: 20 },
      { id: 'd', name: 'd', metres: 30 },
      { id: 'e', name: 'e', metres: 40 },
      { id: 'f', name: 'f', metres: 50 },
    ])
  })

  it('fills in nothing outside every circle', () => {
    const r = matchPlace([found('a', 15), found('b', 80)])
    expect(r.place).toBeNull()
    expect(r.nearby.map((n) => n.name)).toEqual(['a', 'b'])
  })

  it('fills in nothing when no place is known', () => {
    expect(matchPlace([])).toEqual({ place: null, nearby: [] })
  })
})
