import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { defineComponent, h, ref, type PropType } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { primeIcon } from '@/icons/sets'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { LooksRepository } from '@/db/repositories/LooksRepository'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { setBudgetRepositories } from '@/budgets/init'
import { LayoutKeys } from '@/stores/layout-types'
import { useLayoutStore } from '@/stores/layout'
import { formatDay } from '@/format/date'
import { addDays, todayLocal } from '@/money/dates'
import { monthSpanLabel } from '@/tags/journeys'
import { useTagsStore } from '@/stores/tags'
import { PAGE_BAR } from '@/components/pageBar'
import { DERIVED_CLASS } from '@/components/derived'
import type { MapLocation } from '@/tags/locationsMap'
import type { ShortId } from '@/db/shortId'
import {
  button,
  choose,
  input,
  optionsOf,
  pageText,
  settle,
  stubBrowser,
  type,
} from '@/components/tags/__tests__/dom'
import TagsView from '../TagsView.vue'

// Real store and repositories over an in-memory database; only the
// module-level repository registry is replaced.
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
// What the tag dialog's colour picker offers as in use.
let looksRepo: LooksRepository
vi.mock('@/db/init', () => ({
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
  getSettingsRepository: () => settingsRepo,
  getLooksRepository: () => looksRepo,
}))

const AT = '2026-10-01T00:00:00.000Z'

// Leaflet does not run in jsdom: the map of all locations is a button per
// location it was given, which asks to edit it, and "Pick all", which asks to
// pick one of them from a list (as a cluster too tight to zoom apart does).
const LocationsMapStub = defineComponent({
  props: { locations: { type: Array as PropType<MapLocation[]>, required: true } },
  emits: ['edit', 'pick'],
  setup(props, { emit }) {
    return () => [
      h(
        'div',
        { 'data-map': '' },
        props.locations.map((l) =>
          h('button', { type: 'button', onClick: () => emit('edit', l.tag.id) }, l.tag.name),
        ),
      ),
      h(
        'button',
        {
          type: 'button',
          onClick: () =>
            emit(
              'pick',
              props.locations.map((l) => l.tag.id),
            ),
        },
        'Pick all',
      ),
    ]
  },
})

describe('TagsView', () => {
  let db: Database
  let pinia: Pinia
  let router: Router
  let wrapper: VueWrapper | null = null

  beforeAll(stubBrowser)

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    settingsRepo = new SettingsRepository(db)
    looksRepo = new LooksRepository(db)
    // A merge, a move or a delete asks the budgets first; there are none here.
    setBudgetRepositories(createSqliteBudgetRepositories(db))
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/tags', component: TagsView }],
    })
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    setBudgetRepositories(null)
    await db.close()
  })

  // `transitions`: run Vue's real transitions (stubbed by default), which PrimeVue's
  // Dialog needs to bind its Escape listener.
  async function mountView(path = '/tags', transitions = false) {
    await router.push(path)
    await router.isReady()
    wrapper = mount(TagsView, {
      attachTo: document.body,
      global: {
        plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]],
        // Leaflet does not run in jsdom.
        stubs: {
          LocationMap: true,
          LocationsMap: LocationsMapStub,
          ...(transitions ? { transition: false } : {}),
        },
      },
    })
    await settle()
    return wrapper
  }

  /** The names in the tree, in order, indented by two spaces per level. */
  function treeRows(): string[] {
    const list = document.querySelector('ul[aria-label]:not([aria-label^="Deleted"])')
    return [...(list?.querySelectorAll(':scope > li') ?? [])].map((li) => {
      const row = li.firstElementChild as HTMLElement
      const depth = parseFloat(row.style.paddingLeft) / 1.25 || 0
      return '  '.repeat(depth) + li.querySelector('.font-medium')!.textContent!.trim()
    })
  }

  async function foodTree() {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    await tagsRepo.create({ kind: 'category', name: 'snacks', parent_id: food.id })
    await tagsRepo.create({ kind: 'category', name: 'Bakery', parent_id: food.id })
    await tagsRepo.create({ kind: 'category', name: 'cars' })
    return food
  }

  it('opens the tab named in the query', async () => {
    await foodTree()
    await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
    await mountView('/tags?kind=merchant')
    expect(treeRows()).toEqual(['Rewe'])
    expect(document.querySelector('[role=tab][aria-selected=true]')!.textContent).toBe('Merchants')
  })

  it('opens the tag named by ?open=', async () => {
    const salary = await tagsRepo.create({ kind: 'category', name: 'Salary', is_income: true })
    await tagsRepo.create({ kind: 'category', name: 'Food' })
    await mountView(`/tags?kind=category&open=${salary.id}`)
    expect(document.querySelector('[role=dialog] .p-dialog-title')?.textContent).toBe(
      'Edit category',
    )
    expect(input('tag-name').value).toBe('Salary')
    // Dropped once open: a reload or a tab switch does not open it again.
    expect(router.currentRoute.value.query).toEqual({ kind: 'category' })
  })

  it('pins the tabs and the filter row over the list as it scrolls', async () => {
    await foodTree()
    await mountView('/tags?kind=category')
    const pinned = document.querySelector('[role=tablist]')!.closest('.sticky')!
    expect([...pinned.classList]).toEqual(expect.arrayContaining(['sticky', 'top-0', 'z-10']))
    // Marked for main.css: what Tab reaches below it scrolls clear of it (usePinnedHeader).
    expect(pinned.hasAttribute('data-pinned')).toBe(true)
    expect(pinned.querySelector('input[type=search]')).not.toBeNull()
    expect(pinned.querySelector('[aria-label^="Rows: slim or detailed"]')).not.toBeNull()
    // The rows scroll under it, in the open tab's panel.
    expect(pinned.querySelector('ul[aria-label="Categories"]')).toBeNull()
    expect(document.querySelector('[role=tabpanel] ul[aria-label="Categories"]')).not.toBeNull()
  })

  it('keeps its Add button at the right when the title is in the top bar', async () => {
    await foodTree()
    wrapper = null
    await router.push('/tags')
    await router.isReady()
    wrapper = mount(TagsView, {
      attachTo: document.body,
      global: {
        plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]],
        stubs: { LocationMap: true, LocationsMap: LocationsMapStub },
        provide: { [PAGE_BAR as symbol]: { inBar: ref(true), titleHidden: ref(false) } },
      },
    })
    await settle()
    const add = button('Add category')
    // A wrapper carries the margin: PrimeVue's Button sets its own display and margins.
    expect(add.parentElement!.classList.contains('ml-auto')).toBe(true)
  })

  it('switches tabs through the URL', async () => {
    await foodTree()
    await mountView()
    ;[...document.querySelectorAll<HTMLElement>('[role=tab]')]
      .find((t) => t.textContent === 'Locations')!
      .click()
    await settle()
    expect(router.currentRoute.value.query.kind).toBe('location')
    expect(pageText()).toContain('Add your first location')
  })

  it('shows the content as the panel of the open tab, which follows the tab', async () => {
    /** The element the open tab controls, checked to be a tab panel labelled by that tab. */
    function openPanel(): HTMLElement {
      const tab = document.querySelector<HTMLElement>('[role=tab][aria-selected=true]')!
      const panel = document.getElementById(tab.getAttribute('aria-controls')!)
      expect(panel?.getAttribute('role')).toBe('tabpanel')
      expect(panel!.getAttribute('aria-labelledby')).toBe(tab.id)
      return panel!
    }
    await foodTree()
    await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
    await mountView('/tags?kind=merchant')
    expect(document.querySelectorAll('[role=tabpanel]')).toHaveLength(1)
    expect(openPanel().querySelector('ul[aria-label="Merchants"]')?.textContent).toContain('Rewe')
    ;[...document.querySelectorAll<HTMLElement>('[role=tab]')]
      .find((t) => t.textContent === 'Categories')!
      .click()
    await settle()
    expect(openPanel().querySelector('ul[aria-label="Categories"]')?.textContent).toContain('Food')
  })

  it('shows the tree nested and sorted', async () => {
    await foodTree()
    await mountView()
    expect(treeRows()).toEqual(['cars', 'Food', '  Bakery', '  snacks'])
  })

  it('sorts journeys by date, newest first, undated ones on top; other tabs by name', async () => {
    const journey = async (
      name: string,
      start: string | null,
      parent: { id: ShortId } | null = null,
    ) => {
      const tag = await tagsRepo.create({ kind: 'journey', name, parent_id: parent?.id ?? null })
      if (start) await detailsRepo.setJourney(tag.id, { start_date: start, end_date: null })
      return tag
    }
    const summer = await journey('Summer 2025', '2025-07-01')
    await journey('Lisbon', '2025-07-01', summer)
    await journey('Porto', '2025-07-10', summer)
    await journey('Armenia 2024', '2024-05-01')
    await journey('Georgia', '2026-09-15')
    await journey('Someday', null)
    await useLayoutStore().setTagRows('slim')
    await mountView('/tags?kind=journey')
    // Slim rows too: the dates are read with the tags.
    expect(treeRows()).toEqual([
      'Someday',
      'Georgia',
      'Summer 2025',
      '  Porto',
      '  Lisbon',
      'Armenia 2024',
    ])
  })

  it('TAGS-01.13 collapses and expands a branch, and remembers the fold on the device', async () => {
    const food = await foodTree()
    await mountView()
    button('Collapse Food').click()
    await settle()
    expect(treeRows()).toEqual(['cars', 'Food'])
    expect(useLayoutStore().collapsedTagBranches).toEqual([food.id])
    expect(await settingsRepo.get(LayoutKeys.collapsedTagBranches)).toEqual([food.id])
    // Leaving the page and coming back keeps it folded.
    wrapper?.unmount()
    await mountView()
    expect(treeRows()).toEqual(['cars', 'Food'])
    button('Expand Food').click()
    await settle()
    expect(treeRows()).toEqual(['cars', 'Food', '  Bakery', '  snacks'])
    expect(await settingsRepo.get(LayoutKeys.collapsedTagBranches)).toEqual([])
  })

  it('filters to matches and their ancestors, by any name', async () => {
    const food = await foodTree()
    await tagsRepo.update(food.id, { synonyms: ['Groceries'] })
    await mountView()
    const filter = document.querySelector<HTMLInputElement>('input[type=search]')!
    filter.value = 'BAK'
    filter.dispatchEvent(new Event('input'))
    await settle()
    expect(treeRows()).toEqual(['Food', '  Bakery'])
    filter.value = 'grocer'
    filter.dispatchEvent(new Event('input'))
    await settle()
    expect(treeRows()).toEqual(['Food'])
    filter.value = 'zzz'
    filter.dispatchEvent(new Event('input'))
    await settle()
    expect(pageText()).toContain('Nothing matches “zzz”.')
  })

  /** The list item of the tag called `name`. */
  const rowOf = (name: string) =>
    [...document.querySelectorAll('li')].find(
      (li) => li.querySelector('.font-medium')?.textContent?.trim() === name,
    )!

  /** The other names on the row of `name`, one per pill. */
  const namesOn = (name: string) =>
    [...rowOf(name).querySelectorAll('[data-names] > li')].map((pill) => pill.textContent?.trim())

  it('shows other names, merged ones included', async () => {
    const lunch = await tagsRepo.create({ kind: 'category', name: 'Lunch' })
    const food = await tagsRepo.create({ kind: 'category', name: 'Food', synonyms: ['Eats'] })
    await tagsRepo.merge(lunch.id, food.id)
    await mountView()
    expect(treeRows()).toEqual(['Food'])
    expect(namesOn('Food')).toEqual(['Eats', 'Lunch'])
  })

  /** The linked tag shown on the row of `name`, as its text. */
  function linkOn(name: string): string | undefined {
    return rowOf(name).querySelector('[data-link]')?.textContent?.replace(/\s+/g, ' ').trim()
  }

  it("shows a merchant's default category, as plain text", async () => {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    const groceries = await tagsRepo.create({
      kind: 'category',
      name: 'Groceries',
      parent_id: food.id,
    })
    const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
    await tagsRepo.create({ kind: 'merchant', name: 'Edeka' })
    await detailsRepo.setMerchant(rewe.id, { default_category_id: groceries.id })
    await mountView('/tags?kind=merchant')
    expect(linkOn('Rewe')).toBe('default category: Food › Groceries')
    expect(linkOn('Edeka')).toBeUndefined()
    expect(document.querySelector('main a, ul a')).toBeNull()
  })

  it("shows a location's merchant, marking one deleted since", async () => {
    const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
    const mitte = await tagsRepo.create({ kind: 'location', name: 'Rewe Mitte' })
    await detailsRepo.setLocation(mitte.id, {
      address: null,
      latitude: null,
      longitude: null,
      merchant_id: rewe.id,
    })
    await mountView('/tags?kind=location')
    expect(linkOn('Rewe Mitte')).toBe('merchant: Rewe')

    await tagsRepo.softDelete(rewe.id)
    button('Edit Rewe Mitte').click()
    await settle()
    button('Save').click()
    await settle()
    expect(linkOn('Rewe Mitte')).toBe('merchant: Rewe (deleted)')
  })

  it('shows other names as pills, then the description, on every tab', async () => {
    await tagsRepo.create({
      kind: 'tag',
      name: 'mia',
      synonyms: ['Mia K.', 'Mimi'],
      description: 'Our daughter',
    })
    await tagsRepo.create({ kind: 'tag', name: 'plain' })
    await mountView('/tags?kind=tag')
    // One pill per name, in a list screen readers announce as other names.
    expect(namesOn('mia')).toEqual(['Mia K.', 'Mimi'])
    expect(rowOf('mia').querySelector('[data-names]')!.getAttribute('aria-label')).toBe(
      'Other names',
    )
    expect(rowOf('mia').querySelector('[data-description]')?.textContent?.trim()).toBe(
      'Our daughter',
    )
    expect(rowOf('plain').querySelector('[data-names]')).toBeNull()
    expect(rowOf('plain').querySelector('[data-description]')).toBeNull()
  })

  it('keeps the line breaks of a description on detailed rows', async () => {
    await tagsRepo.create({ kind: 'tag', name: 'mia', description: 'Our daughter\nBorn in May' })
    await mountView('/tags?kind=tag')
    const description = rowOf('mia').querySelector('[data-description]')!
    expect(description.textContent).toContain('Our daughter\nBorn in May')
    expect(description.className).toContain('whitespace-pre-line')
  })

  describe('row style', () => {
    async function rewe() {
      const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
      const merchant = await tagsRepo.create({
        kind: 'merchant',
        name: 'Rewe',
        synonyms: ['REWE Markt'],
        description: 'The supermarket',
      })
      await detailsRepo.setMerchant(merchant.id, { default_category_id: food.id })
    }

    it('slim rows keep to one line, showing more on wider screens', async () => {
      await rewe()
      await useLayoutStore().setTagRows('slim')
      await mountView('/tags?kind=merchant')
      const row = rowOf('Rewe')
      expect(row.querySelector('[data-description]')).toBeNull()
      expect(row.querySelector('[data-facts]')).toBeNull()
      // The link from sm up, the other names and description from md up.
      expect(row.querySelector('[data-link]')!.className).toContain('hidden md:flex')
      const names = row.querySelector('[data-names]')!
      expect(names.className).toContain('hidden')
      expect(names.className).toContain('md:flex')
      // On the name's line, cut at its edge rather than wrapped.
      expect(names.parentElement).toBe(row.querySelector('.font-medium')!.parentElement)
      expect(names.className).toContain('overflow-hidden')
      expect(names.className).not.toContain('flex-wrap')
      expect(namesOn('Rewe')).toEqual(['REWE Markt'])
      const description = row.querySelector('.md\\:block')!
      expect(description.parentElement).toBe(names.parentElement)
      expect(description.textContent?.trim()).toBe('The supermarket')
      expect(description.className).toContain('truncate')
    })

    it('slim rows keep a multi-line description on their one line', async () => {
      await tagsRepo.create({ kind: 'tag', name: 'mia', description: 'Our daughter\nBorn in May' })
      await useLayoutStore().setTagRows('slim')
      await mountView('/tags?kind=tag')
      const row = rowOf('mia')
      expect(row.querySelector('[data-description]')).toBeNull()
      const description = row.querySelector('.md\\:block')!
      expect(description.parentElement).toBe(row.querySelector('.font-medium')!.parentElement)
      expect(description.className).not.toContain('whitespace-pre-line')
    })

    it('switches with the selector and keeps the choice on this device', async () => {
      await rewe()
      await mountView('/tags?kind=merchant')
      expect(rowOf('Rewe').querySelector('[data-description]')).not.toBeNull()
      button('Slim').click()
      await settle()
      expect(rowOf('Rewe').querySelector('[data-description]')).toBeNull()
      expect(await settingsRepo.get(LayoutKeys.tagRows)).toBe('slim')
    })

    it("detailed rows list a location's place, radius and matching", async () => {
      const market = await tagsRepo.create({ kind: 'location', name: 'Market' })
      await detailsRepo.setLocation(market.id, {
        address: 'Weg 1',
        latitude: 52.5,
        longitude: 13.4,
        merchant_id: null,
        radius_metres: 30,
        auto_match: false,
      })
      const spot = await tagsRepo.create({ kind: 'location', name: 'Spot' })
      await detailsRepo.setLocation(spot.id, {
        address: null,
        latitude: 52.52,
        longitude: 13.405,
        merchant_id: null,
      })
      await mountView('/tags?kind=location')
      const facts = (name: string) =>
        rowOf(name).querySelector('[data-facts]')?.textContent?.replace(/\s+/g, ' ').trim()
      expect(facts('Market')).toBe('Weg 1 · within 30 m · not matched automatically')
      expect(facts('Spot')).toBe('52.52, 13.405 · within 10 m')
    })

    it('detailed rows say when a merchant is not matched automatically', async () => {
      await rewe()
      const kiosk = await tagsRepo.create({ kind: 'merchant', name: 'Kiosk' })
      await detailsRepo.setMerchant(kiosk.id, { default_category_id: null, auto_match: false })
      await mountView('/tags?kind=merchant')
      const facts = (name: string) =>
        rowOf(name).querySelector('[data-facts]')?.textContent?.replace(/\s+/g, ' ').trim()
      expect(facts('Kiosk')).toBe('not matched automatically')
      expect(facts('Rewe')).toBeUndefined()
    })

    it("detailed rows list a journey's dates, derived ones fainter", async () => {
      const summer = await tagsRepo.create({ kind: 'journey', name: 'Summer' })
      const lisbon = await tagsRepo.create({
        kind: 'journey',
        name: 'Lisbon',
        parent_id: summer.id,
      })
      await detailsRepo.setJourney(lisbon.id, { start_date: '2026-07-01', end_date: '2026-07-05' })
      await mountView('/tags?kind=journey')
      await settle()
      const parts = (name: string) => [
        ...rowOf(name).querySelectorAll<HTMLElement>('[data-facts] > span:not([aria-hidden])'),
      ]
      const from = `from ${formatDay('2026-07-01')}`
      const to = `to ${formatDay('2026-07-05')}`
      expect(parts('Lisbon').map((p) => p.textContent?.trim())).toEqual([from, to])
      expect(parts('Lisbon').every((p) => !p.className.includes(DERIVED_CLASS))).toBe(true)
      // Summer's dates come from Lisbon's: derived, fainter.
      expect(parts('Summer').map((p) => p.textContent?.trim())).toEqual([from, to])
      expect(parts('Summer').every((p) => p.className.includes(DERIVED_CLASS))).toBe(true)
    })

    it("detailed rows list a journey's currency, an inherited one fainter", async () => {
      const caucasus = await tagsRepo.create({ kind: 'journey', name: 'Caucasus' })
      await detailsRepo.setJourney(caucasus.id, {
        start_date: null,
        end_date: null,
        currency: 'EUR',
      })
      const georgia = await tagsRepo.create({
        kind: 'journey',
        name: 'Georgia',
        parent_id: caucasus.id,
      })
      await tagsRepo.create({ kind: 'journey', name: 'Tbilisi', parent_id: georgia.id })
      await detailsRepo.setJourney(georgia.id, {
        start_date: null,
        end_date: null,
        currency: 'GEL',
      })
      await tagsRepo.create({ kind: 'journey', name: 'Yerevan', parent_id: caucasus.id })
      await tagsRepo.create({ kind: 'journey', name: 'Summer' })
      await mountView('/tags?kind=journey')
      const fact = (name: string) =>
        rowOf(name).querySelector<HTMLElement>('[data-facts] > span:not([aria-hidden])')
      expect(fact('Caucasus')!.textContent?.trim()).toBe('in EUR')
      expect(fact('Caucasus')!.className).not.toContain(DERIVED_CLASS)
      expect(fact('Georgia')!.textContent?.trim()).toBe('in GEL')
      expect(fact('Tbilisi')!.textContent?.trim()).toBe('in GEL')
      expect(fact('Tbilisi')!.className).toContain(DERIVED_CLASS)
      expect(fact('Tbilisi')!.title).toBe('Inherited from Georgia')
      expect(fact('Yerevan')!.textContent?.trim()).toBe('in EUR')
      expect(fact('Yerevan')!.title).toBe('Inherited from Caucasus')
      expect(fact('Summer')).toBeNull()
    })
  })

  describe('map of locations', () => {
    /** Berlin (placed), Rewe Mitte under it (placed), Kiosk and Old Kiosk (no position). */
    async function locations() {
      const berlin = await tagsRepo.create({ kind: 'location', name: 'Berlin' })
      await detailsRepo.setLocation(berlin.id, {
        address: null,
        latitude: 52.52,
        longitude: 13.405,
        merchant_id: null,
        radius_metres: 9000,
      })
      const mitte = await tagsRepo.create({
        kind: 'location',
        name: 'Rewe Mitte',
        parent_id: berlin.id,
      })
      await detailsRepo.setLocation(mitte.id, {
        address: null,
        latitude: 52.523,
        longitude: 13.41,
        merchant_id: null,
        radius_metres: 30,
        auto_match: false,
      })
      await tagsRepo.create({ kind: 'location', name: 'Kiosk' })
      await tagsRepo.create({ kind: 'location', name: 'Old Kiosk', synonyms: ['Rewe Kiosk'] })
      return { berlin, mitte }
    }

    /** The names on the (stubbed) map, or null when no map shows. */
    function onMap(): string[] | null {
      const map = document.querySelector('[data-map]')
      return map && [...map.querySelectorAll('button')].map((b) => b.textContent!.trim())
    }

    const hasButton = (text: string) =>
      [...document.querySelectorAll('button')].some((b) => b.textContent?.trim() === text)

    it('is offered on the Locations tab only', async () => {
      await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      await locations()
      await mountView('/tags?kind=merchant')
      expect(hasButton('Slim')).toBe(true)
      expect(hasButton('Map')).toBe(false)
      await router.replace({ query: { kind: 'location' } })
      await settle()
      expect(hasButton('Map')).toBe(true)
    })

    it('replaces the list with the placed locations, filtered, and counts the unplaced', async () => {
      await locations()
      await mountView('/tags?kind=location')
      expect(onMap()).toBeNull()
      button('Map').click()
      await settle()
      expect(treeRows()).toEqual([])
      expect(onMap()).toEqual(['Berlin', 'Rewe Mitte'])
      expect(pageText()).toContain('2 locations have no position, so they are not on the map.')
      expect(await settingsRepo.get(LayoutKeys.locationsView)).toBe('map')

      const filter = document.querySelector<HTMLInputElement>('input[type=search]')!
      filter.value = 'rewe'
      filter.dispatchEvent(new Event('input'))
      await settle()
      expect(onMap()).toEqual(['Rewe Mitte'])
      expect(pageText()).toContain('1 location has no position, so it is not on the map.')
      filter.value = 'zzz'
      filter.dispatchEvent(new Event('input'))
      await settle()
      expect(onMap()).toEqual([])
      expect(pageText()).toContain('Nothing matches “zzz”.')
    })

    it('goes back to the list with Slim or Detailed', async () => {
      await locations()
      await useLayoutStore().setLocationsView('map')
      await mountView('/tags?kind=location')
      expect(onMap()).toEqual(['Berlin', 'Rewe Mitte'])
      button('Slim').click()
      await settle()
      expect(onMap()).toBeNull()
      expect(treeRows()).toEqual(['Berlin', '  Rewe Mitte', 'Kiosk', 'Old Kiosk'])
      expect(await settingsRepo.get(LayoutKeys.locationsView)).toBe('list')
      expect(await settingsRepo.get(LayoutKeys.tagRows)).toBe('slim')
      button('Map').click()
      await settle()
      button('Detailed').click()
      await settle()
      expect(onMap()).toBeNull()
      expect(await settingsRepo.get(LayoutKeys.tagRows)).toBe('detailed')
    })

    it('opens the edit dialog for a location picked on the map', async () => {
      await locations()
      await useLayoutStore().setLocationsView('map')
      await mountView('/tags?kind=location')
      button('Rewe Mitte').click()
      await settle()
      expect(document.querySelector('[role=dialog] .p-dialog-title')!.textContent).toBe(
        'Edit location',
      )
      expect(input('tag-name').value).toBe('Rewe Mitte')
    })

    it('lists the locations of a cluster too tight to zoom apart, and edits the one picked', async () => {
      await locations()
      await useLayoutStore().setLocationsView('map')
      await mountView('/tags?kind=location')
      button('Pick all').click()
      await settle()
      const titles = () =>
        [...document.querySelectorAll('[role=dialog] .p-dialog-title')].map((t) => t.textContent)
      expect(titles()).toEqual(['2 locations here'])
      const rows = [...document.querySelectorAll('[role=dialog] li button')]
      expect(rows.map((b) => b.textContent?.trim())).toEqual(['Berlin', 'Rewe Mitte'])
      expect(rows.map((b) => b.getAttribute('aria-label'))).toEqual([
        'Edit Berlin',
        'Edit Rewe Mitte',
      ])

      button('Edit Rewe Mitte').click()
      await settle()
      expect(titles()).toEqual(['Edit location'])
      expect(input('tag-name').value).toBe('Rewe Mitte')
    })
  })

  it('marks duplicates and explains them', async () => {
    for (const id of ['reweA0000001', 'reweB0000001']) {
      await db.run(
        `INSERT INTO tags (id, kind, name, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'merchant', 'Rewe', ?, ?, ?)`,
        [id, AT, AT, AT],
      )
    }
    await tagsRepo.create({ kind: 'merchant', name: 'Edeka' })
    await mountView('/tags?kind=merchant')
    expect(document.querySelectorAll('.p-tag').length).toBe(2)
    expect(pageText()).toContain('Some merchants share a name with another one at the same level')
  })

  /** A correction on a new account that names the category: the live use that keeps it listed once deleted. */
  async function useByCorrection(categoryId: ShortId): Promise<void> {
    const wallet = await new AccountsRepository(db).create({
      name: 'Wallet',
      balance: zeroMoney('EUR'),
      tags: [],
      grouping_id: null,
      colour: '#000000',
      icon: primeIcon('wallet'),
    })
    await new BalanceCorrectionsRepository(db).create({
      account_id: wallet.id,
      balance: moneyAmount(100, 2, 'EUR'),
      corrected_at: localMoment('2026-10-01T12:00:00.000+02:00', 'Europe/Berlin'),
      category_id: categoryId,
    })
  }

  it('TAGS-07.8 does not list a deleted category nothing uses, and shows no toggle for it', async () => {
    const food = await foodTree()
    const fresh = await tagsRepo.create({ kind: 'category', name: 'Fresh', parent_id: food.id })
    await tagsRepo.softDelete(fresh.id)
    await mountView()
    expect(pageText()).not.toContain('Show deleted')
    expect(pageText()).not.toContain('Fresh')
  })

  it('TAGS-07.8 lists deleted tags something uses and restores one', async () => {
    const food = await foodTree()
    const old = await tagsRepo.create({ kind: 'category', name: 'Old', parent_id: food.id })
    await useByCorrection(old.id)
    await tagsRepo.softDelete(old.id)
    await mountView()
    expect(pageText()).not.toContain('was under Food')
    expect(pageText()).toContain('Show deleted categories (1)')
    input('tags-show-deleted').click()
    await settle()
    expect(document.querySelector('ul[aria-label="Deleted categories"]')).not.toBeNull()
    expect(pageText()).toContain('Old was under Food')
    button('Restore Old').click()
    await settle()
    expect(treeRows()).toContain('  Old')
    expect(pageText()).not.toContain('Show deleted')
  })

  describe('current journey', () => {
    const today = todayLocal()
    const daysAgo = (n: number) => addDays(today, -n)
    async function journey(
      name: string,
      dates: { start?: string; end?: string; currency?: string } = {},
      parent: { id: ShortId } | null = null,
    ) {
      const tag = await tagsRepo.create({ kind: 'journey', name, parent_id: parent?.id ?? null })
      await detailsRepo.setJourney(tag.id, {
        start_date: dates.start ?? null,
        end_date: dates.end ?? null,
        currency: dates.currency ?? null,
      })
      return tag
    }
    /** The parts of the current-journey bar, one per item, joined by spaces. */
    function bar(): string | undefined {
      const shown = document.querySelector('[data-current-journey]')
      return shown
        ? [...shown.children].map((part) => part.textContent?.replace(/\s+/g, ' ').trim()).join(' ')
        : undefined
    }

    it('shows the deepest journey under way at the top of the tab', async () => {
      const caucasus = await journey('Caucasus', { start: daysAgo(30) })
      await journey('Georgia', { start: daysAgo(20) }, caucasus)
      await journey('Lisbon', { start: daysAgo(100), end: daysAgo(90) })
      await mountView('/tags?kind=journey')
      expect(bar()).toBe(
        `Current journey: Caucasus › Georgia since ${formatDay(daysAgo(20))} Continue journey End journey On this journey on this device`,
      )
      expect(button('Continue Georgia with a new journey')).toBeDefined()
      expect(button('End Georgia today')).toBeDefined()
    })

    it('ends the journey under way today; the bar shows the next one, then none', async () => {
      const caucasus = await journey('Caucasus', { start: daysAgo(30) })
      const georgia = await journey('Georgia', { start: daysAgo(20), currency: 'GEL' }, caucasus)
      await mountView('/tags?kind=journey')
      button('End Georgia today').click()
      await settle()
      expect(await detailsRepo.getJourney(georgia.id)).toMatchObject({
        start_date: daysAgo(20),
        end_date: today,
        currency: 'GEL',
      })
      expect(bar()).toBe(
        `Current journey: Caucasus since ${formatDay(daysAgo(30))} Continue journey End journey On this journey on this device`,
      )
      expect(treeRows()).toEqual(['Caucasus', '  Georgia'])

      button('End Caucasus today').click()
      await settle()
      expect((await detailsRepo.getJourney(caucasus.id))!.end_date).toBe(today)
      expect(bar()).toBeUndefined()
    })

    it('TZ-04.7 the current-journey bar moves at midnight', async () => {
      // The device's date moves at its local midnight; the clock is faked from 23:59 on 15 June, the last day of Lisbon, whose end date (the 16th) is the day it has ended.
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
      try {
        vi.setSystemTime(new Date(2026, 5, 15, 23, 59, 0))
        await journey('Lisbon', { start: '2026-06-01', end: '2026-06-16' })
        await journey('Porto', { start: '2026-06-16' })
        await mountView('/tags?kind=journey')
        expect(bar()).toContain('Current journey: Lisbon')
        expect(bar()).not.toContain('Porto')

        await vi.advanceTimersByTimeAsync(2 * 60_000) // 00:01 on the 16th
        await settle()
        expect(bar()).toContain('Current journey: Porto')
        expect(bar()).not.toContain('Lisbon')
      } finally {
        vi.useRealTimers()
      }
    })

    it('shows nothing when no journey is under way, or on other tabs', async () => {
      await journey('Lisbon', { start: daysAgo(100), end: daysAgo(90) })
      await journey('Someday')
      await mountView('/tags?kind=journey')
      expect(bar()).toBeUndefined()
      await journey('Georgia', { start: daysAgo(20) })
      await useTagsStore().load()
      await router.replace({ query: { kind: 'category' } })
      await settle()
      expect(bar()).toBeUndefined()
    })

    it('the switch keeps this device on the journey', async () => {
      await journey('Georgia', { start: daysAgo(20) })
      await mountView('/tags?kind=journey')
      const onJourney = () => input('tags-on-journey')
      expect(document.querySelector('label[for="tags-on-journey"]')?.textContent?.trim()).toBe(
        'On this journey on this device',
      )
      expect(onJourney().closest('[data-current-journey]')).not.toBeNull()
      expect(onJourney().checked).toBe(false)

      onJourney().click()
      await settle()
      expect(onJourney().checked).toBe(true)
      expect(useLayoutStore().onJourney).toBe(true)
      expect(await settingsRepo.get(LayoutKeys.onJourney)).toBe(true)

      // Nothing under way: the switch stays on, where a hand can still turn it off.
      button('End Georgia today').click()
      await settle()
      expect(bar()).toBeUndefined()
      expect(pageText()).toContain('No journey under way.')
      expect(onJourney().checked).toBe(true)
      onJourney().click()
      await settle()
      expect(useLayoutStore().onJourney).toBe(false)
      expect(await settingsRepo.get(LayoutKeys.onJourney)).toBe(false)
      // Off, with nothing under way, there is nothing to show.
      expect(onJourney()).toBeNull()
    })

    it('TAGS-12.12 the switch is reachable on an empty Journeys tab', async () => {
      await mountView('/tags?kind=journey')
      expect(pageText()).toContain('Add your first journey')
      expect(pageText()).toContain('No journey under way.')
      expect(input('tags-on-journey').checked).toBe(false)
      input('tags-on-journey').click()
      await settle()
      expect(useLayoutStore().onJourney).toBe(true)
      expect(await settingsRepo.get(LayoutKeys.onJourney)).toBe(true)
    })

    it('says so when the switch could not be kept, and shows it as it was', async () => {
      await journey('Georgia', { start: daysAgo(20) })
      await mountView('/tags?kind=journey')
      vi.spyOn(settingsRepo, 'set').mockRejectedValueOnce(new Error('disk full'))

      input('tags-on-journey').click()
      await settle()
      expect(input('tags-on-journey').checked).toBe(false)
      expect(useLayoutStore().onJourney).toBe(false)
      expect(document.querySelector('[data-current-journey]')!.textContent).toContain(
        'Could not keep the journey switch on this device. disk full',
      )

      // The next try goes through, and the line goes.
      input('tags-on-journey').click()
      await settle()
      expect(input('tags-on-journey').checked).toBe(true)
      expect(pageText()).not.toContain('Could not keep the journey switch')
    })

    it('continues a top-level journey: both go under a new journey named after its months', async () => {
      const georgia = await journey('Georgia', { start: daysAgo(20), currency: 'GEL' })
      await mountView('/tags?kind=journey')
      button('Continue Georgia with a new journey').click()
      await settle()
      const label = monthSpanLabel(daysAgo(20), today)
      expect(pageText()).toContain('New journey')
      expect(document.querySelector('[data-continue-note]')!.textContent?.trim()).toBe(
        `“Georgia” ends today. Both go under a new journey “${label}”.`,
      )
      // It goes next to Georgia: no parent to choose; it starts today and
      // inherits the new parent's look and currency.
      expect(input('tag-parent')).toBeNull()
      expect(input('tag-start-date').value).toBe(today)
      expect(pageText()).toContain(`Inherited: from ${label}`)
      expect(input('tag-currency').value).toBe('GEL')

      await type('tag-name', 'Armenia')
      button('Add journey').click()
      await settle()
      expect(treeRows()).toEqual([label, '  Armenia', '  Georgia'])
      expect(bar()).toContain(`Current journey: ${label} › Armenia since ${formatDay(today)}`)
      expect((await detailsRepo.getJourney(georgia.id))!.end_date).toBe(today)
    })

    it('continues a journey that has a parent next to it', async () => {
      const caucasus = await journey('Caucasus')
      const georgia = await journey('Georgia', { start: daysAgo(20) }, caucasus)
      await mountView('/tags?kind=journey')
      button('Continue Georgia with a new journey').click()
      await settle()
      expect(document.querySelector('[data-continue-note]')!.textContent?.trim()).toBe(
        '“Georgia” ends today. The new journey goes next to it, under “Caucasus”.',
      )
      await type('tag-name', 'Armenia')
      button('Add journey').click()
      await settle()
      expect(treeRows()).toEqual(['Caucasus', '  Armenia', '  Georgia'])
      expect((await detailsRepo.getJourney(georgia.id))!.end_date).toBe(today)
    })

    it('changes nothing when cancelled', async () => {
      const georgia = await journey('Georgia', { start: daysAgo(20) })
      await mountView('/tags?kind=journey')
      button('Continue Georgia with a new journey').click()
      await settle()
      await type('tag-name', 'Armenia')
      button('Cancel').click()
      await settle()
      // A name was typed: Cancel asks first.
      button('Discard').click()
      await settle()
      expect(treeRows()).toEqual(['Georgia'])
      expect((await tagsRepo.findById(georgia.id))!.parent_id).toBeNull()
      expect((await detailsRepo.getJourney(georgia.id))!.end_date).toBeNull()
      // The next new journey is an ordinary one again.
      button('Add journey').click()
      await settle()
      expect(document.querySelector('[data-continue-note]')).toBeNull()
      expect(input('tag-parent')).not.toBeNull()
    })
  })

  describe('link dropdowns', () => {
    /** Types `text` into the filter. */
    async function find(text: string) {
      const filter = document.querySelector<HTMLInputElement>('input[type=search]')!
      filter.value = text
      filter.dispatchEvent(new Event('input'))
      await settle()
    }
    const chosen = () => input('tags-link-filter').textContent?.trim()
    /** The dropdown's option labels, opening and closing it again. */
    async function options() {
      const labels = (await optionsOf('tags-link-filter')).map((o) => o.textContent?.trim())
      ;(input('tags-link-filter').closest('.p-select') as HTMLElement).click()
      await settle()
      return labels
    }

    /**
     * Merchants Rewe, Edeka and Kaiser's (archived); locations Berlin (placed,
     * no merchant) > Rewe Mitte (placed, Rewe), Kiez Laden (Edeka, unplaced)
     * and Kiosk (no merchant, unplaced).
     */
    async function stores() {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      const edeka = await tagsRepo.create({ kind: 'merchant', name: 'Edeka' })
      const kaisers = await tagsRepo.create({ kind: 'merchant', name: "Kaiser's" })
      await tagsRepo.archive(kaisers.id)
      const place = async (
        name: string,
        merchant: { id: ShortId } | null,
        at: { latitude: number; longitude: number } | null,
        parent: ShortId | null = null,
      ) => {
        const tag = await tagsRepo.create({ kind: 'location', name, parent_id: parent })
        await detailsRepo.setLocation(tag.id, {
          address: null,
          latitude: at?.latitude ?? null,
          longitude: at?.longitude ?? null,
          merchant_id: merchant?.id ?? null,
        })
        return tag
      }
      const berlin = await place('Berlin', null, { latitude: 52.52, longitude: 13.405 })
      await place('Rewe Mitte', rewe, { latitude: 52.523, longitude: 13.41 }, berlin.id)
      await place('Kiez Laden', edeka, null)
      await place('Kiosk', null, null)
    }

    it('keep the locations of one merchant, or of none, with their ancestors', async () => {
      await stores()
      await mountView('/tags?kind=location')
      expect(chosen()).toBe('Any merchant')
      // Archived merchants are not offered.
      expect(await options()).toEqual(['Any merchant', 'No merchant', 'Edeka', 'Rewe'])
      await choose('tags-link-filter', 'Rewe')
      expect(treeRows()).toEqual(['Berlin', '  Rewe Mitte'])
      await choose('tags-link-filter', 'No merchant')
      expect(treeRows()).toEqual(['Berlin', 'Kiosk'])
      await choose('tags-link-filter', 'Any merchant')
      expect(treeRows()).toEqual(['Berlin', '  Rewe Mitte', 'Kiez Laden', 'Kiosk'])
    })

    /** Places "Rewe online" (no merchant) and "Alexanderplatz" (merchant Rewe), plus merchant Lidl. */
    async function rewePlaces() {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      await tagsRepo.create({ kind: 'merchant', name: 'Lidl' })
      await tagsRepo.create({ kind: 'location', name: 'Rewe online' })
      const alex = await tagsRepo.create({ kind: 'location', name: 'Alexanderplatz' })
      await detailsRepo.setLocation(alex.id, {
        address: null,
        latitude: null,
        longitude: null,
        merchant_id: rewe.id,
      })
      return rewe
    }

    it('TAGS-11.9 finds the stores of a merchant by its name, own names first', async () => {
      await rewePlaces()
      await mountView('/tags?kind=location')
      expect(treeRows()).toEqual(['Alexanderplatz', 'Rewe online'])
      await find('Rewe')
      expect(treeRows()).toEqual(['Rewe online', 'Alexanderplatz'])
    })

    it('TAGS-11.9 still filters by the Merchant dropdown while a name is typed', async () => {
      await rewePlaces()
      await mountView('/tags?kind=location')
      await find('Rewe')
      await choose('tags-link-filter', 'Lidl')
      expect(treeRows()).toEqual([])
    })

    it('TAGS-11.9 shows the parent of a place found through its merchant, open', async () => {
      const rewe = await rewePlaces()
      const berlin = await tagsRepo.create({ kind: 'location', name: 'Berlin' })
      const mitte = await tagsRepo.create({
        kind: 'location',
        name: 'Mitte',
        parent_id: berlin.id,
      })
      await detailsRepo.setLocation(mitte.id, {
        address: null,
        latitude: null,
        longitude: null,
        merchant_id: rewe.id,
      })
      await mountView('/tags?kind=location')
      await find('Rewe')
      expect(treeRows()).toEqual(['Rewe online', 'Alexanderplatz', 'Berlin', '  Mitte'])
    })

    it('TAGS-11.9 does not match through a deleted merchant, and follows a merge', async () => {
      const rewe = await rewePlaces()
      const old = await tagsRepo.create({ kind: 'merchant', name: 'Reve' })
      const far = await tagsRepo.create({ kind: 'location', name: 'Far' })
      await detailsRepo.setLocation(far.id, {
        address: null,
        latitude: null,
        longitude: null,
        merchant_id: old.id,
      })
      await tagsRepo.merge(old.id, rewe.id)
      await mountView('/tags?kind=location')
      await find('Rewe')
      expect(treeRows()).toEqual(['Rewe online', 'Alexanderplatz', 'Far'])
      await tagsRepo.softDelete(rewe.id)
      await mountView('/tags?kind=location')
      await find('Rewe')
      expect(treeRows()).toEqual(['Rewe online'])
    })

    it('combine with the filter text, which also finds a place by its merchant’s name', async () => {
      await stores()
      await mountView('/tags?kind=location')
      // A merchant's name finds its stores as text (TAGS-11.9).
      await find('edeka')
      expect(treeRows()).toEqual(['Kiez Laden'])
      await find('zzz')
      expect(pageText()).toContain('Nothing matches “zzz”.')
      await find('k')
      expect(treeRows()).toEqual(['Kiez Laden', 'Kiosk'])
      await choose('tags-link-filter', 'Edeka')
      expect(treeRows()).toEqual(['Kiez Laden'])
      await find('kiosk')
      expect(pageText()).toContain('Nothing matches “kiosk” with the merchant chosen.')
      await find('')
      await choose('tags-link-filter', 'No merchant')
      await find('mitte')
      expect(treeRows()).toEqual([])
    })

    /** A place named `name` under `parent`, linked to `merchant`, at `at` when placed. */
    async function placeOf(
      name: string,
      merchant: { id: ShortId } | null,
      parent: ShortId | null = null,
      at: { latitude: number; longitude: number } | null = null,
    ) {
      const t = await tagsRepo.create({ kind: 'location', name, parent_id: parent })
      await detailsRepo.setLocation(t.id, {
        address: null,
        latitude: at?.latitude ?? null,
        longitude: at?.longitude ?? null,
        merchant_id: merchant?.id ?? null,
      })
      return t
    }
    const placedAt = { latitude: 52.5, longitude: 13.4 }

    it('TAGS-11.9 finds a place by its merchant\u2019s other name or merged name, though its own name does not match', async () => {
      const rewe = await tagsRepo.create({
        kind: 'merchant',
        name: 'Rewe',
        synonyms: ['REWE Markt'],
      })
      const old = await tagsRepo.create({ kind: 'merchant', name: 'Reve' })
      await tagsRepo.merge(old.id, rewe.id)
      await placeOf('Alexanderplatz', rewe)
      await placeOf('Kiosk', null)
      await mountView('/tags?kind=location')
      await find('markt')
      expect(treeRows()).toEqual(['Alexanderplatz'])
      await find('reve')
      expect(treeRows()).toEqual(['Alexanderplatz'])
      // A place with no merchant is found by its own names only.
      await find('rewe')
      expect(treeRows()).toEqual(['Alexanderplatz'])
    })

    it('TAGS-11.9 TAGS-01.12 matches a merchant\u2019s name ignoring case and accents, as own names match', async () => {
      const cafe = await tagsRepo.create({ kind: 'merchant', name: 'Caf\u00e9 Kranz' })
      await placeOf('Hauptbahnhof', cafe)
      await mountView('/tags?kind=location')
      await find('CAF\u00c9 kr')
      expect(treeRows()).toEqual(['Hauptbahnhof'])
      await find('cafe')
      expect(treeRows()).toEqual(['Hauptbahnhof'])
    })

    it('TAGS-11.12 finds a place by its address, after the places found by name', async () => {
      const home = await tagsRepo.create({ kind: 'location', name: 'Home' })
      await detailsRepo.setLocation(home.id, { address: 'Kollwitzplatz 3, Berlin', latitude: null, longitude: null, merchant_id: null })
      await placeOf('Kollwitz Bakery', null)
      await placeOf('Alexanderplatz', null)
      await mountView('/tags?kind=location')
      await find('kollwitz')
      expect(treeRows()).toEqual(['Kollwitz Bakery', 'Home'])
    })

    it('TAGS-11.9 still finds a place through an archived merchant', async () => {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      await placeOf('Alexanderplatz', rewe)
      await tagsRepo.archive(rewe.id)
      await mountView('/tags?kind=location')
      await find('rewe')
      expect(treeRows()).toEqual(['Alexanderplatz'])
    })

    it('TAGS-11.9 lists a place found both ways once, as an own match, and a parent kept for a merchant match after own matches', async () => {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      const berlin = await placeOf('Berlin', null)
      await placeOf('Mitte', rewe, berlin.id)
      await placeOf('Aaa', rewe)
      await placeOf('Zoo Rewe', rewe)
      await placeOf('Rewe Mitte', rewe)
      await mountView('/tags?kind=location')
      await find('Rewe')
      expect(treeRows()).toEqual(['Rewe Mitte', 'Zoo Rewe', 'Aaa', 'Berlin', '  Mitte'])
    })

    it('TAGS-11.9 shows on the map exactly the places the list shows', async () => {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      const lidl = await tagsRepo.create({ kind: 'merchant', name: 'Lidl' })
      await placeOf('Rewe online', null, null, placedAt)
      await placeOf('Alexanderplatz', rewe, null, placedAt)
      await placeOf('Kiosk', lidl, null, placedAt)
      await placeOf('Unplaced', rewe)
      await mountView('/tags?kind=location')
      await find('Rewe')
      const listed = treeRows().map((n) => n.trim())
      expect(listed).toEqual(['Rewe online', 'Alexanderplatz', 'Unplaced'])
      await useLayoutStore().setLocationsView('map')
      await mountView('/tags?kind=location')
      await find('Rewe')
      const map = document.querySelector('[data-map]')!
      const names = [...map.querySelectorAll('button')].map((b) => b.textContent!.trim())
      expect(names.sort()).toEqual(listed.filter((n) => n !== 'Unplaced').sort())
      expect(pageText()).toContain('1 location has no position, so it is not on the map.')
    })

    it('keep the placed locations of the merchant on the map', async () => {
      await stores()
      await useLayoutStore().setLocationsView('map')
      await mountView('/tags?kind=location')
      const onMap = () =>
        [...document.querySelectorAll('[data-map] button')].map((b) => b.textContent!.trim())
      expect(onMap()).toEqual(['Berlin', 'Rewe Mitte'])
      await choose('tags-link-filter', 'Rewe')
      expect(onMap()).toEqual(['Rewe Mitte'])
      await choose('tags-link-filter', 'No merchant')
      expect(onMap()).toEqual(['Berlin'])
      expect(pageText()).toContain('1 location has no position, so it is not on the map.')
      await choose('tags-link-filter', 'Edeka')
      expect(onMap()).toEqual([])
    })

    it('keep the merchants whose default category is the chosen one or under it', async () => {
      const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
      const groceries = await tagsRepo.create({
        kind: 'category',
        name: 'Groceries',
        parent_id: food.id,
      })
      const bread = await tagsRepo.create({
        kind: 'category',
        name: 'Bread',
        parent_id: groceries.id,
      })
      const fun = await tagsRepo.create({ kind: 'category', name: 'Fun' })
      const merchant = async (name: string, category: { id: ShortId } | null) => {
        const tag = await tagsRepo.create({ kind: 'merchant', name })
        await detailsRepo.setMerchant(tag.id, { default_category_id: category?.id ?? null })
      }
      await merchant('Rewe', groceries)
      await merchant('Bakery', bread)
      await merchant('Cinema', fun)
      await merchant('Kiosk', null)
      await mountView('/tags?kind=merchant')
      expect(chosen()).toBe('Any category')
      expect(await options()).toEqual([
        'Any category',
        'No default category',
        'Food',
        'Food › Groceries',
        'Food › Groceries › Bread',
        'Fun',
      ])
      await choose('tags-link-filter', 'Food')
      expect(treeRows()).toEqual(['Bakery', 'Rewe'])
      await choose('tags-link-filter', 'Food › Groceries › Bread')
      expect(treeRows()).toEqual(['Bakery'])
      await choose('tags-link-filter', 'No default category')
      expect(treeRows()).toEqual(['Kiosk'])
      await choose('tags-link-filter', 'Fun')
      expect(treeRows()).toEqual(['Cinema'])
    })

    it('reset when switching tabs, and show only on the Locations and Merchants tabs', async () => {
      await stores()
      await mountView('/tags?kind=location')
      await choose('tags-link-filter', 'Rewe')
      await router.replace({ query: { kind: 'merchant' } })
      await settle()
      expect(chosen()).toBe('Any category')
      await router.replace({ query: { kind: 'location' } })
      await settle()
      expect(chosen()).toBe('Any merchant')
      expect(treeRows()).toEqual(['Berlin', '  Rewe Mitte', 'Kiez Laden', 'Kiosk'])
      await router.replace({ query: { kind: 'journey' } })
      await settle()
      expect(input('tags-link-filter')).toBeNull()
    })
  })

  describe('archived tags', () => {
    /** Summer (archived) > Lisbon, Summer > Porto (archived), Winter (archived), Autumn. */
    async function journeys() {
      const summer = await tagsRepo.create({ kind: 'journey', name: 'Summer' })
      await tagsRepo.create({ kind: 'journey', name: 'Lisbon', parent_id: summer.id })
      const porto = await tagsRepo.create({ kind: 'journey', name: 'Porto', parent_id: summer.id })
      const winter = await tagsRepo.create({ kind: 'journey', name: 'Winter' })
      await tagsRepo.create({ kind: 'journey', name: 'Autumn' })
      for (const t of [summer, porto, winter]) await tagsRepo.archive(t.id)
    }

    const archivedRows = () =>
      [...document.querySelectorAll('li')]
        .filter((li) => li.querySelector('[data-archived]'))
        .map((li) => li.querySelector('.font-medium')!.textContent!.trim())
    const marked = (name: string) => rowOf(name).querySelector('.p-tag')?.textContent?.trim()

    it('leave the tree, but an archived parent of active ones stays, faint and marked', async () => {
      await journeys()
      await mountView('/tags?kind=journey')
      expect(treeRows()).toEqual(['Autumn', 'Summer', '  Lisbon'])
      expect(archivedRows()).toEqual(['Summer'])
      expect(rowOf('Summer').querySelector('[data-archived]')!.className).toContain('opacity-60')
      expect(marked('Summer')).toBe('Archived')
      expect(marked('Lisbon')).toBeUndefined()
    })

    it('show with the toggle of their tab, and the filter applies to them', async () => {
      await journeys()
      await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      await mountView('/tags?kind=journey')
      expect(pageText()).toContain('Show archived journeys (3)')
      input('tags-show-archived').click()
      await settle()
      expect(treeRows()).toEqual(['Autumn', 'Summer', '  Lisbon', '  Porto', 'Winter'])
      expect(archivedRows()).toEqual(['Summer', 'Porto', 'Winter'])

      const filter = document.querySelector<HTMLInputElement>('input[type=search]')!
      filter.value = 'win'
      filter.dispatchEvent(new Event('input'))
      await settle()
      expect(treeRows()).toEqual(['Winter'])

      // The toggle is the tab's own: another tab has none to show.
      await router.replace({ query: { kind: 'merchant' } })
      await settle()
      expect(pageText()).not.toContain('Show archived')
      await router.replace({ query: { kind: 'journey' } })
      await settle()
      expect(input('tags-show-archived').checked).toBe(true)
    })

    it('hide an archived parent whose active children the filter leaves out', async () => {
      await journeys()
      await mountView('/tags?kind=journey')
      const filter = document.querySelector<HTMLInputElement>('input[type=search]')!
      filter.value = 'summer'
      filter.dispatchEvent(new Event('input'))
      await settle()
      expect(pageText()).toContain('Nothing matches “summer”.')
      filter.value = 'lis'
      filter.dispatchEvent(new Event('input'))
      await settle()
      expect(treeRows()).toEqual(['Summer', '  Lisbon'])
    })

    it('says so when every tag of the tab is archived', async () => {
      const old = await tagsRepo.create({ kind: 'merchant', name: "Kaiser's" })
      await tagsRepo.archive(old.id)
      await mountView('/tags?kind=merchant')
      expect(pageText()).toContain('Every merchant is archived.')
      expect(pageText()).not.toContain('Add your first merchant')
      input('tags-show-archived').click()
      await settle()
      expect(treeRows()).toEqual(["Kaiser's"])
    })

    it('leave the map unless shown, then are drawn faint', async () => {
      const berlin = await tagsRepo.create({ kind: 'location', name: 'Berlin' })
      const closed = await tagsRepo.create({ kind: 'location', name: "Kaiser's" })
      await tagsRepo.create({ kind: 'location', name: 'Unplaced closed' })
      for (const t of [berlin, closed]) {
        await detailsRepo.setLocation(t.id, {
          address: null,
          latitude: 52.52,
          longitude: 13.405,
          merchant_id: null,
        })
      }
      await tagsRepo.archive(closed.id)
      await tagsRepo.archive((await tagsRepo.findByName('location', 'Unplaced closed'))!.id)
      await useLayoutStore().setLocationsView('map')
      await mountView('/tags?kind=location')
      const onMap = () =>
        [...document.querySelectorAll('[data-map] button')].map((b) => b.textContent!.trim())
      expect(onMap()).toEqual(['Berlin'])
      expect(pageText()).not.toContain('no position')
      input('tags-show-archived').click()
      await settle()
      expect(onMap()).toEqual(['Berlin', "Kaiser's"])
      expect(pageText()).toContain('1 location has no position')
    })

    it('archives from the edit dialog, and unarchives from the shown list', async () => {
      await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      await tagsRepo.create({ kind: 'merchant', name: 'Edeka' })
      await mountView('/tags?kind=merchant')
      button('Edit Rewe').click()
      await settle()
      button('Archive Rewe').click()
      await settle()
      expect(document.querySelector('[role=dialog]')).toBeNull()
      expect(treeRows()).toEqual(['Edeka'])

      input('tags-show-archived').click()
      await settle()
      button('Edit Rewe').click()
      await settle()
      button('Unarchive Rewe').click()
      await settle()
      expect(treeRows()).toEqual(['Edeka', 'Rewe'])
      expect(archivedRows()).toEqual([])
      expect(pageText()).not.toContain('Show archived')
    })
  })

  it('shows an empty state per kind', async () => {
    await mountView('/tags?kind=journey')
    expect(pageText()).toContain('Trips and stays')
    button('Add your first journey').click()
    await settle()
    expect(pageText()).toContain('New journey')
  })

  it('adds a child from a row', async () => {
    await foodTree()
    await mountView()
    button('Add a category under Food').click()
    await settle()
    await type('tag-name', 'Drinks')
    button('Add category').click()
    await settle()
    expect(treeRows()).toEqual(['cars', 'Food', '  Bakery', '  Drinks', '  snacks'])
  })

  it('Escape in the merge dialog leaves the edit dialog and its draft open', async () => {
    await tagsRepo.create({ kind: 'category', name: 'Lunch' })
    await tagsRepo.create({ kind: 'category', name: 'Food' })
    await mountView('/tags', true)
    button('Edit Lunch').click()
    await settle()
    await type('tag-name', 'Lunches')
    button('Merge Lunch into another category').click()
    await settle()
    // The dialogs bind their Escape listener once their enter transition ran.
    await new Promise((r) => setTimeout(r, 100))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }))
    await settle()
    await new Promise((r) => setTimeout(r, 100)) // the leave transitions
    const headers = [...document.querySelectorAll('[role=dialog] .p-dialog-title')].map(
      (h) => h.textContent,
    )
    expect(headers).toEqual(['Edit category'])
    expect(input('tag-name').value).toBe('Lunches')
  })

  it('merges from the edit dialog and updates the tree', async () => {
    await foodTree()
    await tagsRepo.create({ kind: 'category', name: 'Lunch' })
    await mountView()
    button('Edit Lunch').click()
    await settle()
    button('Merge Lunch into another category').click()
    await settle()
    await choose('merge-target', 'Food')
    button('Merge').click()
    await settle()
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(treeRows()).toEqual(['cars', 'Food', '  Bakery', '  snacks'])
    expect(pageText()).toContain('Lunch')
  })
  describe('reorder mode (TAGS-16)', () => {
    it('TAGS-16.5 moves a tag with its arrows within its level, and the tree keeps the order', async () => {
      await foodTree()
      await mountView('/tags?kind=category')
      expect(treeRows()).toEqual(['cars', 'Food', '  Bakery', '  snacks'])

      button('Reorder categories').click()
      await settle()
      // Archived tags show too, and the filter is out of the way.
      expect(document.querySelector('input[type=search]')).toBeNull()
      expect(button('Move Food up').disabled).toBe(false)
      expect(button('Move cars up').disabled).toBe(true)
      expect(button('Move snacks down').disabled).toBe(true)

      button('Move Food up').click()
      await settle()
      expect(treeRows()).toEqual(['Food', '  Bakery', '  snacks', 'cars'])
      button('Move snacks up').click()
      await settle()
      expect(treeRows()).toEqual(['Food', '  snacks', '  Bakery', 'cars'])
      expect(pageText()).toContain('snacks moved to position 1 of 2.')

      button('Done').click()
      await settle()
      expect(treeRows()).toEqual(['Food', '  snacks', '  Bakery', 'cars'])
      expect(document.querySelector('[data-move]')).toBeNull()
    })

    it('TAGS-16.5 drops a dragged tag on a tag of its own level only', async () => {
      await foodTree()
      await mountView('/tags?kind=category')
      button('Reorder categories').click()
      await settle()
      const items = () => [...document.querySelectorAll<HTMLElement>('[data-drop-key]')]
      const drag = async (from: string, to: string) => {
        const src = items().find((li) => li.textContent!.includes(from))!
        const dst = items().find((li) => li.textContent!.includes(to))!
        src.dispatchEvent(new Event('dragstart', { bubbles: true }))
        dst.dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
        dst.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
        src.dispatchEvent(new Event('dragend', { bubbles: true }))
        await settle()
      }
      await drag('Bakery', 'snacks') // children of Food: swap
      expect(treeRows()).toEqual(['cars', 'Food', '  snacks', '  Bakery'])
      await drag('cars', 'snacks') // another level: nothing happens
      expect(treeRows()).toEqual(['cars', 'Food', '  snacks', '  Bakery'])
      await drag('Food', 'cars')
      expect(treeRows()).toEqual(['Food', '  snacks', '  Bakery', 'cars'])
    })

    it('TAGS-16.5 offers no Reorder on Journeys, and not while a filter is typed', async () => {
      await foodTree()
      await tagsRepo.create({ kind: 'journey', name: 'Lisbon' })
      await mountView('/tags?kind=journey')
      expect(document.querySelector('[aria-label="Reorder journeys"]')).toBeNull()
      await router.push('/tags?kind=category')
      await settle()
      expect(document.querySelector('[aria-label="Reorder categories"]')).not.toBeNull()
      const filter = document.querySelector<HTMLInputElement>('input[type=search]')!
      filter.value = 'foo'
      filter.dispatchEvent(new Event('input'))
      await settle()
      expect(document.querySelector('[aria-label="Reorder categories"]')).toBeNull()
    })

    it('TAGS-16.2 shows a new tag last once its level is ordered', async () => {
      const food = await foodTree()
      await tagsRepo.reorder([
        food.id,
        ...(await tagsRepo.list('category')).filter((t) => t.name === 'cars').map((t) => t.id),
      ])
      await tagsRepo.create({ kind: 'category', name: 'Apples' })
      await mountView('/tags?kind=category')
      expect(treeRows()).toEqual(['Food', '  Bakery', '  snacks', 'cars', 'Apples'])
    })
  })
})
