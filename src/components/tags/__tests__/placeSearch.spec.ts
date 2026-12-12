import { describe, it, expect, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { createPlaceSearch, mapResults, searchUrl } from '../placeSearch'
import LocationMap from '../LocationMap.vue'

vi.mock('../osm', () => ({
  loadLeaflet: () => new Promise(() => {}), // the map never loads: only the search is under test
  createOsmMap: vi.fn(),
}))

const photon = {
  features: [
    {
      geometry: { coordinates: [13.4049, 52.52] },
      properties: {
        name: 'Café Einstein',
        street: 'Kurfürstenstraße',
        housenumber: '58',
        city: 'Berlin',
        country: 'Germany',
      },
    },
    {
      geometry: { coordinates: [13.4, 52.5] },
      properties: { street: 'Kollwitzplatz', city: 'Berlin' },
    },
    { geometry: { coordinates: ['x', 1] }, properties: { name: 'Broken' } },
  ],
}
const ok = (body: unknown) => ({ ok: true, json: async () => body }) as Response

describe('searchUrl', () => {
  it('TAGS-11.11 sends only the typed text and a limit to Photon', () => {
    const url = new URL(searchUrl('  Café Einstein '))
    expect(url.origin + url.pathname).toBe('https://photon.komoot.io/api/')
    expect([...url.searchParams.keys()].sort()).toEqual(['limit', 'q'])
    expect(url.searchParams.get('q')).toBe('Café Einstein')
  })
})

describe('mapResults', () => {
  it('TAGS-11.11 turns features into titled results at rounded positions, dropping unusable ones', () => {
    const results = mapResults(photon)
    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({
      title: 'Café Einstein',
      latitude: 52.52,
      longitude: 13.4049,
    })
    expect(results[0]?.detail).toBe('Kurfürstenstraße 58, Berlin, Germany')
    expect(results[1]?.title).toBe('Kollwitzplatz')
    expect(mapResults(null)).toEqual([])
  })
})

describe('createPlaceSearch', () => {
  it('TAGS-11.11 asks once per query, and keeps the answer', async () => {
    const fetch = vi.fn(async () => ok(photon))
    const s = createPlaceSearch({ fetch, wait: async () => {}, now: () => 0 })
    const first = await s.search('Einstein')
    await s.search('  einstein ')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(first).toMatchObject({ kind: 'results' })
  })

  it('TAGS-11.11 spaces two different requests at least a second apart', async () => {
    let clock = 0
    const waits: number[] = []
    const s = createPlaceSearch({
      fetch: vi.fn(async () => ok(photon)),
      now: () => clock,
      wait: async (ms) => {
        waits.push(ms)
        clock += ms
      },
    })
    await s.search('a')
    clock += 300
    await s.search('b')
    expect(waits).toEqual([700])
  })

  it('TAGS-11.11 a newer search wins over an older one still waiting', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const fetch = vi.fn(async () => ok(photon))
    const s = createPlaceSearch({ fetch, now: () => 0, wait: () => gate })
    await s.search('first') // takes the free slot at once
    const old = s.search('second') // waits a second
    const newer = s.search('third')
    release()
    expect(await old).toBeNull()
    expect(await newer).toMatchObject({ kind: 'results' })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('TAGS-11.11 offline: no request is made', async () => {
    const fetch = vi.fn()
    const s = createPlaceSearch({ fetch, isOnline: () => false })
    expect(await s.search('Berlin')).toEqual({ kind: 'offline' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('TAGS-11.11 a failed request is reported and not cached', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('net')).mockResolvedValue(ok(photon))
    const s = createPlaceSearch({ fetch, wait: async () => {}, now: () => 0 })
    expect(await s.search('Berlin')).toEqual({ kind: 'failed' })
    expect(await s.search('Berlin')).toMatchObject({ kind: 'results' })
  })
})

describe('LocationMap search', () => {
  const mountMap = (searchDeps: object) =>
    mount(LocationMap, {
      props: { latitude: null, longitude: null, radius: 10, fallback: null, searchDeps },
      global: { plugins: [PrimeVue] },
    })

  it('TAGS-11.11 a submitted search lists results, and choosing one picks its position', async () => {
    const fetch = vi.fn(async () => ok(photon))
    const w = mountMap({ fetch, wait: async () => {}, now: () => 0 })
    await w.find('input[type="search"]').setValue('Einstein')
    expect(fetch).not.toHaveBeenCalled() // typing alone sends nothing
    await w.find('input[type="search"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)
    await w.find('[aria-label="Put the pin at Café Einstein"]').trigger('click')
    expect(w.emitted('pick')).toEqual([[52.52, 13.4049]])
  })

  it('TAGS-11.11 offline, the field says search needs a connection', async () => {
    const fetch = vi.fn()
    const w = mountMap({ fetch, isOnline: () => false })
    await w.find('input[type="search"]').setValue('Berlin')
    await w.find('[aria-label="Search for the place or address"]').trigger('click')
    await flushPromises()
    expect(w.text()).toContain('Search needs a connection')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('TAGS-11.11 names the service', () => {
    expect(mountMap({}).text()).toContain('Photon')
  })
})
