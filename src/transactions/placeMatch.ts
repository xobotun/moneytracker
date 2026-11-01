import type { ShortId } from '@/db/shortId'
import type { Tag } from '@/db/types'

/** How far from a place's edge the dialog still offers it (design §6.7). */
export const NEARBY_METRES = 500
/** How many places besides the matched one are offered. */
export const NEARBY_COUNT = 5

export interface Nearby {
  id: ShortId
  name: string
  /** Distance from the position to the circle's edge. */
  metres: number
}

/**
 * Reads the answer of `TagDetailsRepository.nearestLocations` (live, unarchived places;
 * those whose circle holds the position first, smallest first; `metres` 0 inside).
 * The place to fill in is the first one that holds the position and has automatic
 * matching on; every other place, matching off included, is offered, up to
 * `NEARBY_COUNT`, in the same order (design §6.7).
 */
export function matchPlace(found: readonly { tag: Tag; metres: number; autoMatch: boolean }[]): {
  place: ShortId | null
  nearby: Nearby[]
} {
  const match = found.find((f) => f.metres === 0 && f.autoMatch)
  const nearby = found
    .filter((f) => f !== match)
    .slice(0, NEARBY_COUNT)
    .map((f) => ({ id: f.tag.id, name: f.tag.name, metres: f.metres }))
  return { place: match?.tag.id ?? null, nearby }
}
