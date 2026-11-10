import { describe, expect, it } from 'vitest'
import type { Tag } from '@/db/types'
import type { ShortId } from '@/db/shortId'
import { matchPlace, nearbyPlaces } from '../placeMatch'

function found(name: string, metres: number, autoMatch = true) {
  return { tag: { id: name as ShortId, name } as Tag, metres, autoMatch }
}

const names = (places: { name: string }[]) => places.map((p) => p.name)

describe('matchPlace', () => {
  it('fills in the smallest circle around the position', () => {
    // nearestLocations lists containing circles first, smallest first
    expect(matchPlace([found('shop', 0), found('mall', 0)])).toBe('shop')
  })

  it('never fills in a place with matching off', () => {
    expect(matchPlace([found('shop', 0, false), found('mall', 0)])).toBe('mall')
  })

  it('fills in nothing outside every circle', () => {
    expect(matchPlace([found('a', 15), found('b', 80)])).toBeNull()
  })

  it('fills in nothing when no place is known', () => {
    expect(matchPlace([])).toBeNull()
  })
})

describe('nearbyPlaces', () => {
  it('offers every place but the one the field shows, matching off included', () => {
    expect(names(nearbyPlaces([found('shop', 0), found('mall', 0)], 'shop' as ShortId))).toEqual([
      'mall',
    ])
    const off = [found('shop', 0, false), found('mall', 0)]
    expect(names(nearbyPlaces(off, matchPlace(off)))).toEqual(['shop'])
  })

  it('offers up to five, nearest edge first', () => {
    const r = nearbyPlaces(
      [
        found('a', 0),
        found('b', 10),
        found('c', 20),
        found('d', 30),
        found('e', 40),
        found('f', 50),
        found('g', 60),
      ],
      'a' as ShortId,
    )
    expect(r).toEqual([
      { id: 'b', name: 'b', metres: 10 },
      { id: 'c', name: 'c', metres: 20 },
      { id: 'd', name: 'd', metres: 30 },
      { id: 'e', name: 'e', metres: 40 },
      { id: 'f', name: 'f', metres: 50 },
    ])
  })

  it('offers the place around the position first when the field shows another or none', () => {
    const places = [found('a', 0), found('b', 10), found('c', 20)]
    expect(names(nearbyPlaces(places, null))).toEqual(['a', 'b', 'c'])
    expect(names(nearbyPlaces(places, 'c' as ShortId))).toEqual(['a', 'b'])
  })

  it('offers nothing when no place is known', () => {
    expect(nearbyPlaces([], null)).toEqual([])
  })
})
