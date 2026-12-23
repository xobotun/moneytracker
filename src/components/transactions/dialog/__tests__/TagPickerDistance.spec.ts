import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { asShortId } from '@/db/shortId'
import type { TagDetailValues } from '@/db/types'
import { useTagsStore } from '@/stores/tags'
import { tag } from '@/tags/__tests__/fixtures'
import TagPicker from '../TagPicker.vue'

const details = (over: Partial<TagDetailValues>): TagDetailValues => ({
  address: null,
  position: null,
  merchant_id: null,
  radius_metres: 10,
  auto_match: true,
  is_online: null,
  default_category_id: null,
  start_date: null,
  end_date: null,
  currency: null,
  ...over,
})

// About 111 m per 0.001 degree of latitude.
const FIX = { lat: 52.0, lon: 13.0 }

describe('TagPicker: merchant distance', () => {
  let wrapper: VueWrapper | null = null
  beforeEach(() => {
    setActivePinia(createPinia())
    stubBrowser()
    const tags = useTagsStore()
    tags.tags = [
      tag('rewe', { kind: 'merchant', name: 'Rewe' }),
      tag('lolita', { kind: 'merchant', name: 'Lolita Bar' }),
      tag('online', { kind: 'merchant', name: 'Web Shop' }),
      tag('p1', { kind: 'location', name: 'Rewe far' }),
      tag('p2', { kind: 'location', name: 'Rewe near' }),
      tag('p3', { kind: 'location', name: 'Lolita 5km' }),
      tag('p4', {
        kind: 'location',
        name: 'Gone',
        deleted_at_utc: new Date('2026-10-28') as never,
      }),
    ]
    tags.detailsById = new Map([
      [
        asShortId('p1'),
        details({ merchant_id: asShortId('rewe'), position: { latitude: 52.01, longitude: 13 } }),
      ],
      [
        asShortId('p2'),
        details({ merchant_id: asShortId('rewe'), position: { latitude: 52.0009, longitude: 13 } }),
      ],
      [
        asShortId('p3'),
        details({
          merchant_id: asShortId('lolita'),
          position: { latitude: 52.045, longitude: 13 },
        }),
      ],
      // A deleted place of the web shop counts for nothing.
      [
        asShortId('p4'),
        details({ merchant_id: asShortId('online'), position: { latitude: 52, longitude: 13 } }),
      ],
    ])
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { render: () => null } }],
  })
  async function open(props: Record<string, unknown>) {
    wrapper = mount(TagPicker, {
      attachTo: document.body,
      props: { kind: 'merchant', modelValue: null, pending: [], inputId: 'p', ...props },
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }], router] },
    })
    await settle()
    document.querySelector<HTMLButtonElement>('button[aria-label^="Show "]')!.click()
    await settle()
    return [...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]')]
  }
  const distanceOf = (rows: HTMLElement[], name: string) =>
    rows
      .find((r) => r.textContent!.includes(name))!
      .querySelector<HTMLElement>('[data-merchant-distance]')

  it("TXN-07.17 a merchant option shows the distance to its nearest place, in the app's distance words", async () => {
    const rows = await open({ fix: FIX })
    expect(distanceOf(rows, 'Rewe')!.textContent).toBe('100\u00a0m')
    expect(distanceOf(rows, 'Lolita Bar')!.textContent).toBe('5\u00a0km')
  })

  it('TXN-07.18 no position, or a merchant with no live place, shows no distance', async () => {
    const without = await open({ fix: null })
    expect(without.some((r) => r.querySelector('[data-merchant-distance]'))).toBe(false)
    wrapper!.unmount()
    const withFix = await open({ fix: FIX })
    expect(distanceOf(withFix, 'Web Shop')).toBeNull()
  })

  it('TXN-07.19 the distance is drawn as a derived value, its source on hover; only merchants have one', async () => {
    const rows = await open({ fix: FIX })
    const el = distanceOf(rows, 'Rewe')!
    expect(el.className).toContain(DERIVED_CLASS.split(' ')[0])
    expect(el.title).toContain('position')
    wrapper!.unmount()
    const places = await open({ fix: FIX, kind: 'location' })
    expect(places.some((r) => r.querySelector('[data-merchant-distance]'))).toBe(false)
  })
})
