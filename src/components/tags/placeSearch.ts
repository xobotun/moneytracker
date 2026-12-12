import { roundCoordinate } from './mapView'

// Place and address search on the location map, through Photon
// (photon.komoot.io, OpenStreetMap data). Photon's usage policy allows
// search-as-you-type within fair use; the app still searches only on an
// explicit submit, at most one request a second, once per distinct query. Only
// the typed text (and a result limit) leaves the device. The browser sends the
// page's origin as the Referer, which is how the service identifies the app (a
// browser cannot set a User-Agent). No cache or service worker keeps results:
// they live in memory until the dialog closes.

export const PHOTON_URL = 'https://photon.komoot.io/api/'
export const RESULT_LIMIT = 5
/** The shortest gap between two requests to the service. */
export const MIN_REQUEST_GAP_MS = 1000

export interface PlaceResult {
  /** The place's own name, or its street and number for an address. */
  title: string
  /** The rest of the address, for telling two results apart. */
  detail: string
  latitude: number
  longitude: number
}

/** The URL of a search for `query`: nothing else about the user is in it. */
export function searchUrl(query: string): string {
  const params = new URLSearchParams({ q: query.trim(), limit: String(RESULT_LIMIT) })
  return `${PHOTON_URL}?${params.toString()}`
}

interface PhotonFeature {
  geometry?: { coordinates?: unknown }
  properties?: Record<string, unknown>
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** Photon's GeoJSON as results; a feature with no usable position is dropped. */
export function mapResults(body: unknown): PlaceResult[] {
  const features = (body as { features?: unknown } | null)?.features
  if (!Array.isArray(features)) return []
  const results: PlaceResult[] = []
  for (const feature of features as PhotonFeature[]) {
    const coordinates = feature?.geometry?.coordinates
    if (!Array.isArray(coordinates)) continue
    const [lon, lat] = coordinates as unknown[]
    if (
      typeof lat !== 'number' ||
      typeof lon !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    ) {
      continue
    }
    const p = feature.properties ?? {}
    const street = [text(p.street), text(p.housenumber)].filter(Boolean).join(' ')
    const title = text(p.name) || street || text(p.city) || text(p.country)
    if (!title) continue
    const place = [text(p.postcode), text(p.city) || text(p.district)].filter(Boolean).join(' ')
    const detail = [text(p.name) ? street : '', place, text(p.country)]
      .filter((part) => part && part !== title)
      .join(', ')
    results.push({
      title,
      detail,
      latitude: roundCoordinate(lat),
      longitude: roundCoordinate(lon),
    })
  }
  return results
}

export type SearchOutcome =
  | { kind: 'results'; results: PlaceResult[] }
  | { kind: 'offline' }
  | { kind: 'failed' }

export interface PlaceSearchDeps {
  fetch?: typeof fetch
  isOnline?: () => boolean
  now?: () => number
  wait?: (ms: number) => Promise<void>
}

/**
 * One searcher per dialog: it keeps the results of each query typed so far,
 * and spaces requests one second apart. A failed search is not cached.
 */
export function createPlaceSearch(deps: PlaceSearchDeps = {}) {
  const doFetch = deps.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args))
  const isOnline = deps.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine)
  const now = deps.now ?? (() => Date.now())
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  const cache = new Map<string, PlaceResult[]>()
  let lastRequestAt = -Infinity
  let latest = 0

  /** `null` when a newer search started meanwhile: its answer is the one to show. */
  async function search(rawQuery: string): Promise<SearchOutcome | null> {
    const query = rawQuery.trim().replace(/\s+/g, ' ')
    if (!query) return { kind: 'results', results: [] }
    const key = query.toLowerCase()
    const cached = cache.get(key)
    if (cached) return { kind: 'results', results: cached }
    if (!isOnline()) return { kind: 'offline' }
    const mine = ++latest
    const gap = lastRequestAt + MIN_REQUEST_GAP_MS - now()
    // Reserve the slot before waiting, so two quick submits do not both fire at once.
    lastRequestAt = Math.max(now(), lastRequestAt + MIN_REQUEST_GAP_MS)
    if (gap > 0) await wait(gap)
    if (mine !== latest) return null
    try {
      const response = await doFetch(searchUrl(query), { headers: { Accept: 'application/json' } })
      if (!response.ok) return mine === latest ? { kind: 'failed' } : null
      const results = mapResults(await response.json())
      cache.set(key, results)
      return mine === latest ? { kind: 'results', results } : null
    } catch {
      return mine === latest ? { kind: 'failed' } : null
    }
  }

  return { search }
}
