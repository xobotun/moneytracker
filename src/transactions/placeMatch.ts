import type { ShortId } from '@/db/shortId'
import { haversineMetres } from '@/db/repositories/TagDetailsRepository'
import type { Tag, TagDetailValues } from '@/db/types'

/** How far from a place's edge the dialog still offers it (design §6.7). */
export const NEARBY_METRES = 500
/** How many places besides the one the place field shows are offered. */
export const NEARBY_COUNT = 5

export interface Nearby {
  id: ShortId
  name: string
  /** Distance from the position to the circle's edge. */
  metres: number
}

/**
 * One answer of `TagDetailsRepository.nearestLocations`: live, unarchived places, those whose
 * circle holds the position first, smallest first; `metres` 0 inside. Ask it for
 * `NEARBY_COUNT + 1` places: the one the field shows, and the ones offered.
 */
export interface FoundPlace {
  tag: Tag
  metres: number
  autoMatch: boolean
}

/**
 * The place to fill in: the first one that holds the position and has automatic matching on
 * (design §6.7); null when there is none.
 */
export function matchPlace(found: readonly FoundPlace[]): ShortId | null {
  return found.find((f) => f.metres === 0 && f.autoMatch)?.tag.id ?? null
}

/**
 * The places offered under the place field: every one found but `shown`, the one the field
 * shows (filled in or picked), matching off included, up to `NEARBY_COUNT`, in the same order.
 * Where the field is not filled in from the position (an income, a transfer, an edit, another
 * place picked), the one that holds the position is offered first.
 */
export function nearbyPlaces(found: readonly FoundPlace[], shown: ShortId | null): Nearby[] {
  return found
    .filter((f) => f.tag.id !== shown)
    .slice(0, NEARBY_COUNT)
    .map((f) => ({ id: f.tag.id, name: f.tag.name, metres: f.metres }))
}

/**
 * How far each merchant is from the position (TXN-07.17): the distance to the centre of its nearest
 * live, unarchived place (`location_details.merchant_id`). A merchant with no such place has no
 * entry.
 */
export function merchantDistances(
  tags: readonly Tag[],
  details: ReadonlyMap<ShortId, TagDetailValues>,
  fix: { lat: number; lon: number },
): Map<ShortId, number> {
  const nearest = new Map<ShortId, number>()
  for (const tag of tags) {
    if (tag.kind !== 'location' || tag.deleted_at_utc !== null || tag.archived_at_utc !== null) {
      continue
    }
    const d = details.get(tag.id)
    if (!d?.merchant_id || !d.position) continue
    const metres = haversineMetres(fix.lat, fix.lon, d.position.latitude, d.position.longitude)
    const best = nearest.get(d.merchant_id)
    if (best === undefined || metres < best) nearest.set(d.merchant_id, metres)
  }
  return nearest
}
