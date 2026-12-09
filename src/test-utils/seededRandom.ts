/**
 * A seeded random generator for tests (mulberry32: 32-bit state, integer maths with
 * `Math.imul`, a full period of 2^32), so a failing generated case can be replayed from its
 * seed. Test code only: never use it for ids or anything the app ships.
 */
export interface SeededRandom {
  /** The next number in [0, 1). */
  next(): number
  /** An integer in [min, max], both included. */
  int(min: number, max: number): number
  /** One element of a non-empty array. */
  pick<T>(items: readonly T[]): T
  /** A shuffled copy (Fisher-Yates); the argument is left alone. */
  shuffle<T>(items: readonly T[]): T[]
}

export function seededRandom(seed: number): SeededRandom {
  let state = seed >>> 0
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (min: number, max: number): number => {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
      throw new RangeError(`int(${min}, ${max}): need integers with min <= max`)
    }
    return min + Math.floor(next() * (max - min + 1))
  }
  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) throw new RangeError('pick of an empty array')
    return items[int(0, items.length - 1)]!
  }
  const shuffle = <T>(items: readonly T[]): T[] => {
    const out = [...items]
    for (let i = out.length - 1; i > 0; i--) {
      const j = int(0, i)
      const held = out[i]!
      out[i] = out[j]!
      out[j] = held
    }
    return out
  }
  return { next, int, pick, shuffle }
}

export interface DistinctCases {
  /** Records a case by its key; returns true when the key is new. */
  add(key: string): boolean
  /** How many distinct keys were recorded. */
  readonly count: number
  /** How many cases were recorded, repeats included. */
  readonly total: number
}

/**
 * Counts the distinct cases a generating test produced, so it can report and assert real
 * coverage: `expect(cases.count).toBeGreaterThan(900)` fails when the generator collapses
 * to a few repeating cases.
 */
export function distinctCases(): DistinctCases {
  const seen = new Set<string>()
  let total = 0
  return {
    add(key) {
      total++
      const isNew = !seen.has(key)
      seen.add(key)
      return isNew
    },
    get count() {
      return seen.size
    },
    get total() {
      return total
    },
  }
}
