import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { defineComponent, h } from 'vue'
import { config, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TagDetailsRepository, noDetails } from '@/db/repositories/TagDetailsRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { LooksRepository } from '@/db/repositories/LooksRepository'
import { moneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import { getBudgetRepositories, setBudgetRepositories } from '@/budgets/init'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { CALENDAR_MONTH, settings, tagRule } from '@/budgets/__tests__/fixtures'
import { useAccountsStore } from '@/stores/accounts'
import { useBudgetsStore } from '@/stores/budgets'
import { useTransactionsStore } from '@/stores/transactions'
import { LayoutKeys } from '@/stores/layout-types'
import { useLayoutStore } from '@/stores/layout'
import type { Tag, TagKind } from '@/db/types'
import type { ShortId } from '@/db/shortId'
import { DERIVED_CLASS } from '@/components/derived'
import LookFields from '@/components/LookFields.vue'
import { COLOUR_PRESETS, COLOUR_PRESET_NAMES } from '@/format/colours'
import { QUICK_ICONS, iconLabel } from '@/icons/sets'
import { sameIcon } from '@/icons/types'
import { STICKY_FOOTER } from '@/components/refusedSave'
import { formatDay } from '@/format/date'
import { todayLocal } from '@/money/dates'
import { useTagsStore } from '@/stores/tags'
import { installSelectEscape } from '@/composables/selectEscape'
import TagEditDialog from '../TagEditDialog.vue'
import { button, choose, input, optionsOf, pageText, settle, stubBrowser, type } from './dom'
import { addAccount, correct, spend, transfer } from './records'

// Real store and repositories over an in-memory database; only the
// module-level repository registry is replaced.
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
// What the budgets store reads, for the edits that may change budgets' past.
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let transactionsRepo: TransactionsRepository
let appliedRepo: AppliedRatesRepository
// What the colour picker offers as in use.
let looksRepo: LooksRepository
vi.mock('@/db/init', () => ({
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
  getSettingsRepository: () => settingsRepo,
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTransactionsRepository: () => transactionsRepo,
  getAppliedRatesRepository: () => appliedRepo,
  getLooksRepository: () => looksRepo,
  getRateService: () => ({ ensureMany: async () => 0 }),
}))

// Leaflet does not run in jsdom: the map is a button that picks Munich, and
// shows where it was asked to open.
const MapStub = defineComponent({
  props: { latitude: Number, longitude: Number, radius: Number, fallback: Object },
  emits: ['pick'],
  setup(props, { emit }) {
    return () =>
      h(
        'button',
        {
          type: 'button',
          'data-fallback': JSON.stringify(props.fallback ?? null),
          onClick: () => emit('pick', 48.137154, 11.576124),
        },
        'Pick on the map',
      )
  },
})

describe('TagEditDialog', () => {
  let db: Database
  let pinia: Pinia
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
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    transactionsRepo = new TransactionsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)
    looksRepo = new LooksRepository(db)
    // A move or a delete asks the budgets first, whether there are any.
    setBudgetRepositories(createSqliteBudgetRepositories(db, () => new Date()))
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    setBudgetRepositories(null)
    await db.close()
  })

  async function open(
    kind: TagKind,
    tag: Tag | null,
    parentId: ShortId | null = null,
    continues: Tag | null = null,
  ) {
    await useTagsStore().load()
    wrapper = mount(TagEditDialog, {
      attachTo: document.body,
      props: { kind, tag, parentId, continues, visible: true },
      global: {
        plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]],
        stubs: { LocationMap: MapStub },
      },
    })
    await settle()
    return wrapper
  }

  async function save(label = 'Save') {
    button(label).click()
    await settle()
  }

  const text = pageText

  it('creates a top-level category with a preset colour and the kind icon', async () => {
    const w = await open('category', null)
    expect(text()).toContain('New category')
    await type('tag-name', 'Food')
    await save('Add category')
    const food = await tagsRepo.findByName('category', 'Food', null)
    expect(food).toMatchObject({ icon: primeIcon('tag') })
    expect(food!.colour).not.toBeNull()
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it("APP-08.5 Escape in a journey's open currency list closes the list, then the dialog", async () => {
    const stopEscape = installSelectEscape()
    const stubs = config.global.stubs
    config.global.stubs = { ...stubs, transition: false } // a Dialog listens for Escape once it has entered
    try {
      const w = await open('journey', null)
      const field = () => input('tag-currency')
      const press = () =>
        field().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
        )
      document
        .querySelector('[data-pc-name="autocomplete"] button')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await settle()
      expect(field().getAttribute('aria-expanded')).toBe('true')
      press()
      await settle()
      expect(field().getAttribute('aria-expanded')).toBe('false')
      expect(w.emitted('update:visible')).toBeUndefined()
      press()
      await settle()
      expect(w.emitted('update:visible')).toEqual([[false]])
    } finally {
      config.global.stubs = stubs
      stopEscape()
    }
  })

  it('asks for a name before saving', async () => {
    await open('category', null)
    await save('Add category')
    expect(text()).toContain('Give the tag a name.')
    expect(await tagsRepo.list()).toEqual([])
  })

  it('a refused Save focuses and marks the field, and the footer says why', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      const w = await open('category', null)
      await save('Add category')
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
      expect(document.activeElement).toBe(input('tag-name'))
      expect(input('tag-name').getAttribute('aria-invalid')).toBe('true')
      const refusal = document.querySelector('[data-refusal]')
      expect(refusal?.textContent?.trim()).toBe('Give the tag a name.')
      expect(refusal!.closest('[data-form-footer]')?.className).toContain(STICKY_FOOTER)
      expect(w.emitted('update:visible')).toBeUndefined()
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it.each([
    [
      'radius',
      'location',
      'tag-radius',
      '0',
      'The radius is a whole number of metres, at least 1.',
    ],
    ['currency', 'journey', 'tag-currency', 'a b', 'A currency code has no spaces.'],
  ] as const)(
    'a refused Save focuses and marks the %s field',
    async (_what, kind, id, typed, reason) => {
      HTMLElement.prototype.scrollIntoView = vi.fn()
      try {
        await open(kind, null)
        await type('tag-name', 'Place')
        input(id).value = typed
        input(id).dispatchEvent(new Event('input'))
        input(id).dispatchEvent(new Event('blur'))
        await settle()
        await save(kind === 'journey' ? 'Add journey' : 'Add location')
        expect(document.activeElement).toBe(input(id))
        const shown = document.querySelector('[data-refusal]')?.textContent?.trim()
        expect(shown).toBe(reason)
      } finally {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
      }
    },
  )

  it('text typed while the details are still being read counts as a change', async () => {
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    const store = useTagsStore()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const real = store.details.bind(store)
    vi.spyOn(store, 'details').mockImplementation(async (t) => {
      await gate
      return real(t)
    })
    const w = await open('location', shop)
    await type('tag-name', 'Shop 2')
    release()
    await settle()
    button('Cancel').click()
    await settle()
    expect(text()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  it("Cancel on a changed form asks 'Discard your changes?'", async () => {
    const w = await open('category', null)
    button('Cancel').click()
    await settle()
    expect(w.emitted('update:visible')).toEqual([[false]]) // unchanged: closes at once
    await w.setProps({ visible: false })
    await w.setProps({ visible: true })
    await settle()
    await type('tag-name', 'Food')
    button('Cancel').click()
    await settle()
    expect(text()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toHaveLength(1)
    button('Keep editing').click()
    await settle()
    expect(text()).not.toContain('Discard your changes?')
    button('Cancel').click()
    await settle()
    button('Discard').click()
    await settle()
    expect(w.emitted('update:visible')).toEqual([[false], [false]])
  })

  it('an edit of a stored tag, untouched, closes without asking once its details are read', async () => {
    const place = await tagsRepo.create({ kind: 'location', name: 'Home' })
    const w = await open('location', place)
    button('Cancel').click()
    await settle()
    expect(text()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('creates a child that inherits its look', async () => {
    const food = await tagsRepo.create({
      kind: 'category',
      name: 'Food',
      colour: '#ef4444',
      icon: primeIcon('tag'),
    })
    await open('category', null, food.id)
    expect(text()).toContain('Inherited: from Food')
    await type('tag-name', 'Groceries')
    await save('Add category')
    expect(await tagsRepo.findByName('category', 'Groceries', food.id)).toMatchObject({
      colour: null,
      icon: null,
    })
  })

  it('renames and moves in one save', async () => {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    const fun = await tagsRepo.create({ kind: 'category', name: 'Fun' })
    const snacks = await tagsRepo.create({ kind: 'category', name: 'Snacks', parent_id: food.id })
    await open('category', snacks)
    await type('tag-name', 'Treats')
    await choose('tag-parent', 'Fun')
    await save()
    expect(await tagsRepo.findById(snacks.id)).toMatchObject({ name: 'Treats', parent_id: fun.id })
  })

  it('moves a child back to the top level', async () => {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    const snacks = await tagsRepo.create({ kind: 'category', name: 'Snacks', parent_id: food.id })
    await open('category', snacks)
    await choose('tag-parent', 'None (top level)')
    await save()
    expect(await tagsRepo.findById(snacks.id)).toMatchObject({ parent_id: null })
  })

  /** Holds back the next details read until `release()` is called. */
  function slowDetails() {
    const read = detailsRepo.values.bind(detailsRepo)
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    vi.spyOn(detailsRepo, 'values').mockImplementationOnce(async (id, kind) => {
      await gate
      return read(id, kind)
    })
    return () => release()
  }

  it('keeps what was typed while the details load', async () => {
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    await detailsRepo.setLocation(shop.id, {
      address: 'Weg 1',
      latitude: null,
      longitude: null,
      merchant_id: null,
    })
    const release = slowDetails()
    await open('location', shop)
    await type('tag-name', 'Rewe')
    release()
    await settle()
    expect(input('tag-name').value).toBe('Rewe')
    expect(input('tag-address').value).toBe('Weg 1')
  })

  it('TAGS-11.13 searching for a place, by the button or Enter, never saves or closes the dialog', async () => {
    const realFetch = globalThis.fetch
    const fetchMock = vi.fn(
      async () =>
        ({
          ok: true,
          json: async () => ({
            features: [
              {
                geometry: { coordinates: [11.576124, 48.137154] },
                properties: { name: 'Marienplatz', city: 'Munich' },
              },
            ],
          }),
        }) as Response,
    )
    vi.stubGlobal('fetch', fetchMock)
    try {
      await useTagsStore().load()
      // The real LocationMap, not the stub: its search sits inside the dialog's form.
      const w = mount(TagEditDialog, {
        attachTo: document.body,
        props: { kind: 'location', tag: null, parentId: null, continues: null, visible: true },
        global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
      })
      wrapper = w
      await settle()
      await type('tag-name', 'Unfinished')
      const box = () => document.querySelector<HTMLInputElement>('input[type=search]')!
      box().value = 'Marienplatz'
      box().dispatchEvent(new Event('input'))
      await settle()

      button('Search for the place or address').click()
      await settle()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(text()).toContain('Marienplatz')

      box().value = 'Marienplatz 2'
      box().dispatchEvent(new Event('input'))
      box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      // The searcher spaces requests one second apart.
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 3000 })
      await settle()

      expect(w.emitted('update:visible')).toBeUndefined()
      expect(await tagsRepo.findByName('location', 'Unfinished', null)).toBeNull()
      expect(text()).toContain('New location')
    } finally {
      vi.stubGlobal('fetch', realFetch)
    }
  })

  it('ignores details that arrive after the dialog moved on', async () => {
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    await detailsRepo.setLocation(shop.id, {
      address: 'Weg 1',
      latitude: null,
      longitude: null,
      merchant_id: null,
    })
    const release = slowDetails()
    const w = await open('location', shop)
    await w.setProps({ visible: false })
    await w.setProps({ tag: null, visible: true })
    await settle()
    release()
    await settle()
    expect(text()).toContain('New location')
    expect(input('tag-address').value).toBe('')
  })

  it('keeps Save disabled when the details could not be read', async () => {
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    await detailsRepo.setLocation(shop.id, {
      address: 'Weg 1',
      latitude: 52.5,
      longitude: 13.4,
      merchant_id: null,
    })
    vi.spyOn(detailsRepo, 'values').mockRejectedValue(new Error('disk on fire'))
    await open('location', shop)
    expect(text()).toContain("Could not load the location's details. disk on fire")
    expect(button('Save').disabled).toBe(true)
    // Saving the empty details would have wiped the stored ones.
    expect(await detailsRepo.getLocation(shop.id)).toMatchObject({
      address: 'Weg 1',
      latitude: 52.5,
    })
  })

  it('does not offer the tag itself or its descendants as a parent', async () => {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    await tagsRepo.create({ kind: 'category', name: 'Groceries', parent_id: food.id })
    await tagsRepo.create({ kind: 'category', name: 'Fun' })
    await open('category', food)
    const options = (await optionsOf('tag-parent')).map((o) => o.textContent?.trim())
    expect(options).toEqual(['None (top level)', 'Fun'])
  })

  it('renders its look through the shared LookFields, and a picked icon and colour reach it', async () => {
    const w = await open('category', null)
    expect(w.findAllComponents(LookFields)).toHaveLength(1)
    const look = () => w.getComponent(LookFields)
    const colour = COLOUR_PRESETS.find((c) => c !== look().props('colour'))!
    button(COLOUR_PRESET_NAMES[colour]!).click()
    await settle()
    expect(look().props('colour')).toBe(colour)
    const quick = primeIcon(
      QUICK_ICONS.find((n) => !sameIcon(primeIcon(n), look().props('icon')!))!,
    )
    button(iconLabel(quick)).click()
    await settle()
    expect(sameIcon(look().props('icon')!, quick)).toBe(true)
    await type('tag-name', 'Food')
    await save('Add category')
    const food = await tagsRepo.findByName('category', 'Food', null)
    expect(food!.colour).toBe(colour)
    expect(sameIcon(food!.icon!, quick)).toBe(true)
  })

  it('an inherited look the app filled in is not a change; a picked one is', async () => {
    const food = await tagsRepo.create({
      kind: 'category',
      name: 'Food',
      colour: '#ef4444',
      icon: primeIcon('tag'),
    })
    const w = await open('category', null, food.id)
    button('Cancel').click()
    await settle()
    expect(text()).not.toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toEqual([[false]])
    await w.setProps({ visible: false })
    await w.setProps({ visible: true })
    await settle()
    const colour = COLOUR_PRESETS.find((c) => c !== w.getComponent(LookFields).props('colour'))!
    button(COLOUR_PRESET_NAMES[colour]!).click()
    await settle()
    button('Cancel').click()
    await settle()
    expect(text()).toContain('Discard your changes?')
    expect(w.emitted('update:visible')).toHaveLength(1)
  })

  it('shows the inherited colour as derived and resets an own one', async () => {
    const food = await tagsRepo.create({
      kind: 'category',
      name: 'Food',
      colour: '#ef4444',
      icon: primeIcon('tag'),
    })
    const snacks = await tagsRepo.create({
      kind: 'category',
      name: 'Snacks',
      parent_id: food.id,
      colour: '#3b82f6',
    })
    await open('category', snacks)
    const inherited = () => [...document.querySelectorAll('[title="Inherited: from Food"]')]
    expect(inherited()).toHaveLength(1) // only the icon so far
    button('Use the colour from Food').click()
    await settle()
    // Now the colour too (the icon comes first in the dialog).
    expect(inherited()).toHaveLength(2)
    expect(inherited()[1]!.querySelector('[aria-label="Custom colour"]')).not.toBeNull()
    for (const picker of inherited()) expect(picker.className).toContain(DERIVED_CLASS)
    await save()
    expect(await tagsRepo.findById(snacks.id)).toMatchObject({ colour: null })
  })

  it('resets the colour and the icon one at a time, each line naming its source', async () => {
    const food = await tagsRepo.create({
      kind: 'category',
      name: 'Food',
      colour: '#ef4444',
      icon: primeIcon('tag'),
    })
    const snacks = await tagsRepo.create({
      kind: 'category',
      name: 'Snacks',
      parent_id: food.id,
      colour: '#3b82f6',
      icon: primeIcon('gift'),
    })
    await open('category', snacks)
    expect(text()).not.toContain('Inherited: from Food')
    button('Use the colour from Food').click()
    await settle()
    expect(text()).toContain('Inherited: from Food') // the colour line; the icon still has its Reset
    expect(() => button('Use the icon from Food')).not.toThrow()
    button('Use the icon from Food').click()
    await settle()
    expect(() => button('Use the icon from Food')).toThrow()
    await save()
    expect(await tagsRepo.findById(snacks.id)).toMatchObject({ colour: null, icon: null })
  })

  it('a per-part reset reads grammatically and carries its text as a hover title', async () => {
    const lone = await tagsRepo.create({
      kind: 'category',
      name: 'Lone',
      colour: '#3b82f6',
      icon: primeIcon('gift'),
    })
    await open('category', lone)
    expect(button('Use the default colour').title).toBe('Use the default colour')
    expect(button('Use the default icon').title).toBe('Use the default icon')
  })

  it('resetting only the icon keeps an own colour', async () => {
    const food = await tagsRepo.create({
      kind: 'category',
      name: 'Food',
      colour: '#ef4444',
      icon: primeIcon('tag'),
    })
    const snacks = await tagsRepo.create({
      kind: 'category',
      name: 'Snacks',
      parent_id: food.id,
      colour: '#3b82f6',
      icon: primeIcon('gift'),
    })
    await open('category', snacks)
    button('Use the icon from Food').click()
    await settle()
    await save()
    expect(await tagsRepo.findById(snacks.id)).toMatchObject({ colour: '#3b82f6', icon: null })
  })

  describe('income flag', () => {
    const switchEl = () => input('tag-is-income')

    it("shows a sub-category's inherited income flag as derived", async () => {
      const earnings = await tagsRepo.create({
        kind: 'category',
        name: 'Earnings',
        is_income: true,
      })
      const salary = await tagsRepo.create({
        kind: 'category',
        name: 'Salary',
        parent_id: earnings.id,
      })
      await open('category', salary)
      expect(switchEl().checked).toBe(true)
      const derived = switchEl().closest('[title]')!
      expect(derived.getAttribute('title')).toBe('Inherited: from Earnings')
      expect(derived.className).toContain(DERIVED_CLASS)
    })

    it('only the income value looks derived, not its label', async () => {
      const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
      await open('category', food)
      const label = document.querySelector('label[for=tag-is-income]')!
      // Every ancestor up to the dialog's content: none fades the label.
      for (
        let el: Element | null = label;
        el && !el.classList.contains('p-dialog-content');
        el = el.parentElement
      ) {
        expect(el.className).not.toContain(DERIVED_CLASS)
      }
      expect(switchEl().closest(`.${DERIVED_CLASS}`)).not.toBeNull()
      const inherited = [...document.querySelectorAll('span')].find(
        (s) => s.textContent?.trim() === 'Inherited: the default',
      )!
      expect(inherited.className).toContain(DERIVED_CLASS)
    })

    it('shows a top-level category as not income, inherited from the default', async () => {
      const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
      await open('category', food)
      expect(switchEl().checked).toBe(false)
      expect(switchEl().closest('[title]')!.getAttribute('title')).toBe('Inherited: the default')
    })

    it('saves an own income flag and resets it to inherited', async () => {
      const earnings = await tagsRepo.create({
        kind: 'category',
        name: 'Earnings',
        is_income: true,
      })
      const refunds = await tagsRepo.create({
        kind: 'category',
        name: 'Refunds',
        parent_id: earnings.id,
      })
      await open('category', refunds)
      switchEl().click() // on -> off: typed, no longer derived
      await settle()
      expect(switchEl().checked).toBe(false)
      expect(switchEl().closest('[title]')).toBeNull() // no longer derived
      await save()
      expect((await tagsRepo.findById(refunds.id))!.is_income).toBe(false)

      wrapper!.unmount()
      wrapper = null
      document.body.innerHTML = ''
      await open('category', (await tagsRepo.findById(refunds.id))!)
      expect(switchEl().checked).toBe(false)
      button('Inherit the income flag').click()
      await settle()
      expect(switchEl().checked).toBe(true)
      expect(switchEl().closest('[title]')!.getAttribute('title')).toBe('Inherited: from Earnings')
      await save()
      expect((await tagsRepo.findById(refunds.id))!.is_income).toBeNull()
    })

    it('creates a category with a typed income flag', async () => {
      await open('category', null)
      await type('tag-name', 'Salary')
      switchEl().click()
      await settle()
      await save('Add category')
      expect((await tagsRepo.findByName('category', 'Salary', null))!.is_income).toBe(true)
    })

    it('shows no income switch for a merchant', async () => {
      const shop = await tagsRepo.create({ kind: 'merchant', name: 'Shop' })
      await open('merchant', shop)
      expect(document.getElementById('tag-is-income')).toBeNull()
    })
  })

  it("edits a location's address, position and merchant", async () => {
    const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    const getCurrentPosition = vi.fn((ok: PositionCallback) =>
      ok({ coords: { latitude: 52.5200081, longitude: 13.4049541 } } as GeolocationPosition),
    )
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } })
    try {
      await open('location', shop)
      await type('tag-address', 'Alexanderplatz 1')
      button('Use my position').click()
      await settle()
      await choose('tag-merchant', 'Rewe')
      await save()
    } finally {
      vi.stubGlobal('navigator', navigator)
    }
    expect(await detailsRepo.getLocation(shop.id)).toEqual({
      tag_id: shop.id,
      address: 'Alexanderplatz 1',
      latitude: 52.520008,
      longitude: 13.404954,
      merchant_id: rewe.id,
      radius_metres: 10,
      auto_match: true,
    })
  })

  it('picks the position on the map', async () => {
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    await open('location', shop)
    button('Pick on the map').click()
    await settle()
    await save()
    expect(await detailsRepo.getLocation(shop.id)).toMatchObject({
      latitude: 48.137154,
      longitude: 11.576124,
    })
  })

  it('opens the map on the nearest ancestor with a position', async () => {
    const berlin = await tagsRepo.create({ kind: 'location', name: 'Berlin' })
    await detailsRepo.setLocation(berlin.id, {
      address: null,
      latitude: 52.52,
      longitude: 13.405,
      merchant_id: null,
    })
    const mitte = await tagsRepo.create({ kind: 'location', name: 'Mitte', parent_id: berlin.id })
    await open('location', null, mitte.id)
    expect(button('Pick on the map').dataset.fallback).toBe(
      JSON.stringify({ latitude: 52.52, longitude: 13.405 }),
    )
  })

  it('turns automatic matching off for a location', async () => {
    const market = await tagsRepo.create({ kind: 'location', name: 'Market' })
    await open('location', market)
    expect(input('tag-auto-match').checked).toBe(true)
    input('tag-auto-match').click()
    await settle()
    await save()
    expect((await detailsRepo.getLocation(market.id))!.auto_match).toBe(false)
  })

  it('turns automatic matching off for a merchant', async () => {
    const shop = await tagsRepo.create({ kind: 'merchant', name: 'Shop' })
    await open('merchant', shop)
    expect(input('tag-auto-match').checked).toBe(true)
    input('tag-auto-match').click()
    await settle()
    await save()
    expect((await detailsRepo.getMerchant(shop.id))!.auto_match).toBe(false)
  })

  it('marks a merchant as an online shop', async () => {
    const shop = await tagsRepo.create({ kind: 'merchant', name: 'Shop' })
    await open('merchant', shop)
    expect(input('tag-online').checked).toBe(false)
    input('tag-online').click()
    await settle()
    await save()
    expect((await detailsRepo.getMerchant(shop.id))!.is_online).toBe(true)
  })

  it("edits a location's radius; empty is the default", async () => {
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    await open('location', shop)
    expect(input('tag-radius').value).toBe('10 m')
    // InputNumber takes a typed value when it loses focus.
    input('tag-radius').value = '80'
    input('tag-radius').dispatchEvent(new Event('blur'))
    await settle()
    await save()
    expect((await detailsRepo.getLocation(shop.id))!.radius_metres).toBe(80)
  })

  it('shows why the device gave no position', async () => {
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    const getCurrentPosition = vi.fn((_ok: PositionCallback, fail: PositionErrorCallback) =>
      fail({ message: 'User denied Geolocation' } as GeolocationPositionError),
    )
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } })
    try {
      await open('location', shop)
      button('Use my position').click()
      await settle()
    } finally {
      vi.stubGlobal('navigator', navigator)
    }
    expect(text()).toContain('Could not get the position. User denied Geolocation')
  })

  it("shows each default category's icon in its colour, in the list and once picked", async () => {
    await tagsRepo.create({
      kind: 'category',
      name: 'Food',
      colour: '#ef4444',
      icon: primeIcon('gift'),
    })
    const shop = await tagsRepo.create({ kind: 'merchant', name: 'Shop' })
    await open('merchant', shop)
    const options = await optionsOf('tag-default-category')
    const option = (label: string) => options.find((o) => o.textContent?.trim() === label)!
    const icon = option('Food').querySelector<HTMLElement>('.pi-gift')!
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.style.color).toBe('rgb(239, 68, 68)')
    expect(option('None').querySelector('.pi')).toBeNull()

    // The list is open already: pick from it (Select picks on mousedown).
    option('Food').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
    const picked = input('tag-default-category')
    expect(picked.textContent?.trim()).toBe('Food')
    expect(picked.querySelector('.pi-gift')).not.toBeNull()
  })

  it('keeps a link to a merchant deleted since', async () => {
    const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
    const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
    await detailsRepo.setLocation(shop.id, {
      address: null,
      latitude: null,
      longitude: null,
      merchant_id: rewe.id,
    })
    await tagsRepo.softDelete(rewe.id)
    await open('location', shop)
    expect(text()).toContain('Rewe (deleted)')
    await type('tag-address', 'Weg 2')
    await save()
    expect(await detailsRepo.getLocation(shop.id)).toMatchObject({
      address: 'Weg 2',
      merchant_id: rewe.id,
    })
  })

  it("shows a journey's derived dates and resets a typed one", async () => {
    const lisbon = await tagsRepo.create({ kind: 'journey', name: 'Lisbon' })
    const sintra = await tagsRepo.create({ kind: 'journey', name: 'Sintra', parent_id: lisbon.id })
    await detailsRepo.setJourney(sintra.id, { start_date: '2026-07-01', end_date: '2026-07-03' })
    await detailsRepo.setJourney(lisbon.id, { start_date: '2026-06-30', end_date: null })
    await open('journey', lisbon)

    expect(input('tag-start-date').value).toBe('2026-06-30')
    // The end is derived from Sintra's typed end: shown fainter, with its source.
    expect(input('tag-end-date').value).toBe('2026-07-03')
    expect(input('tag-end-date').closest(`[title]`)!.className).toContain(DERIVED_CLASS)

    button('Use the start date from its transactions').click()
    await settle()
    expect(input('tag-start-date').value).toBe('2026-07-01')
    await save()
    expect(await detailsRepo.getJourney(lisbon.id)).toMatchObject({
      start_date: null,
      end_date: null,
    })
  })

  describe('journey currency', () => {
    const dates = { start_date: null, end_date: null }

    it('saves one typed on a new journey, upper-cased', async () => {
      await open('journey', null)
      await type('tag-name', 'Georgia')
      expect(input('tag-currency').value).toBe('')
      await type('tag-currency', 'gel')
      await save('Add journey')
      const georgia = await tagsRepo.findByName('journey', 'Georgia')
      expect((await detailsRepo.getJourney(georgia!.id))!.currency).toBe('GEL')
    })

    it('shows an inherited one as derived, and resets a typed one to it', async () => {
      const caucasus = await tagsRepo.create({ kind: 'journey', name: 'Caucasus' })
      await detailsRepo.setJourney(caucasus.id, { ...dates, currency: 'EUR' })
      const tbilisi = await tagsRepo.create({
        kind: 'journey',
        name: 'Tbilisi',
        parent_id: caucasus.id,
      })
      await open('journey', tbilisi)
      expect(input('tag-currency').value).toBe('EUR')
      const wrapperOf = () => input('tag-currency').closest('[title]')
      expect(wrapperOf()!.getAttribute('title')).toBe('Inherited: from Caucasus')
      expect(wrapperOf()!.className).toContain(DERIVED_CLASS)
      expect(text()).toContain('Inherited: from Caucasus')

      await type('tag-currency', 'GEL')
      expect(wrapperOf()).toBeNull()
      await save()
      expect((await detailsRepo.getJourney(tbilisi.id))!.currency).toBe('GEL')
      wrapper!.unmount()
      document.body.innerHTML = ''

      await open('journey', (await tagsRepo.findById(tbilisi.id))!)
      expect(input('tag-currency').value).toBe('GEL')
      button('Use the currency from Caucasus').click()
      await settle()
      expect(input('tag-currency').value).toBe('EUR')
      await save()
      expect((await detailsRepo.getJourney(tbilisi.id))!.currency).toBeNull()
    })

    it('follows the parent chosen in the dialog', async () => {
      const caucasus = await tagsRepo.create({ kind: 'journey', name: 'Caucasus' })
      await detailsRepo.setJourney(caucasus.id, { ...dates, currency: 'EUR' })
      await open('journey', null)
      expect(input('tag-currency').value).toBe('')
      await choose('tag-parent', 'Caucasus')
      expect(input('tag-currency').value).toBe('EUR')
    })

    it('refuses a code with a space', async () => {
      await open('journey', null)
      await type('tag-name', 'Georgia')
      await type('tag-currency', 'G EL')
      await save('Add journey')
      expect(text()).toContain('A currency code has no spaces.')
      expect(await tagsRepo.findByName('journey', 'Georgia')).toBeNull()
    })

    it('is only on journeys', async () => {
      await open('location', null)
      expect(input('tag-currency')).toBeNull()
    })
  })

  describe('continue journey', () => {
    it('starts today next to the journey under way, and saving ends that one', async () => {
      const caucasus = await tagsRepo.create({
        kind: 'journey',
        name: 'Caucasus',
        colour: '#ef4444',
      })
      const georgia = await tagsRepo.create({
        kind: 'journey',
        name: 'Georgia',
        parent_id: caucasus.id,
        details: { ...noDetails(), start_date: '2026-10-01' },
      })
      const w = await open('journey', null, caucasus.id, georgia)
      expect(input('tag-start-date').value).toBe(todayLocal())
      expect(text()).toContain('Inherited: from Caucasus')
      await type('tag-name', 'Armenia')
      await save('Add journey')
      expect(w.emitted('update:visible')).toEqual([[false]])
      const armenia = (await tagsRepo.findByName('journey', 'Armenia'))!
      expect(armenia.parent_id).toBe(caucasus.id)
      expect(await detailsRepo.getJourney(armenia.id)).toMatchObject({ start_date: todayLocal() })
      expect((await detailsRepo.getJourney(georgia.id))!.end_date).toBe(todayLocal())
    })

    it('Continue journey turns the switch on', async () => {
      const georgia = await tagsRepo.create({
        kind: 'journey',
        name: 'Georgia',
        details: { ...noDetails(), start_date: '2026-10-01' },
      })
      // A journey added the ordinary way leaves the device's switch as it is.
      await open('journey', null)
      await type('tag-name', 'Someday')
      await save('Add journey')
      expect(useLayoutStore().onJourney).toBe(false)
      wrapper!.unmount()

      await open('journey', null, null, georgia)
      await type('tag-name', 'Armenia')
      await save('Add journey')
      expect(useLayoutStore().onJourney).toBe(true)
      expect(await settingsRepo.get(LayoutKeys.onJourney)).toBe(true)
    })

    it('TAGS-12.13 Continue journey closes the dialog only after the switch has been written', async () => {
      let written!: () => void
      const realSet = settingsRepo.set.bind(settingsRepo)
      vi.spyOn(settingsRepo, 'set').mockImplementation(
        (key, value) =>
          new Promise<void>((resolve) => {
            written = () => void realSet(key, value).then(resolve)
          }),
      )
      const georgia = await tagsRepo.create({
        kind: 'journey',
        name: 'Georgia',
        details: { ...noDetails(), start_date: '2026-10-01' },
      })
      const w = await open('journey', null, null, georgia)
      await type('tag-name', 'Armenia')
      await save('Add journey')
      // The journey is saved, the write of the switch is still pending: the dialog stays open.
      expect(await tagsRepo.findByName('journey', 'Armenia')).not.toBeNull()
      expect(w.emitted('update:visible')).toBeUndefined()
      written()
      await settle()
      expect(w.emitted('update:visible')).toEqual([[false]])
      expect(await settingsRepo.get(LayoutKeys.onJourney)).toBe(true)
    })

    it('a switch that could not be turned on still closes the dialog', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(settingsRepo, 'set').mockRejectedValue(new Error('disk full'))
      const georgia = await tagsRepo.create({
        kind: 'journey',
        name: 'Georgia',
        details: { ...noDetails(), start_date: '2026-10-01' },
      })
      const w = await open('journey', null, null, georgia)
      await type('tag-name', 'Armenia')
      await save('Add journey')
      // The journey is continued: the dialog closes; the switch beside it shows it is off.
      expect(w.emitted('update:visible')).toEqual([[false]])
      expect(await tagsRepo.findByName('journey', 'Armenia')).not.toBeNull()
      expect(useLayoutStore().onJourney).toBe(false)
      expect(warn).toHaveBeenCalledWith(
        'Could not turn On this journey on for this device.',
        expect.any(Error),
      )
    })

    it("shows the repository's refusal, keeps the dialog open and changes nothing", async () => {
      const georgia = await tagsRepo.create({
        kind: 'journey',
        name: 'Georgia',
        details: { ...noDetails(), start_date: '2026-10-01' },
      })
      const w = await open('journey', null, null, georgia)
      await type('tag-name', 'GEORGIA')
      await save('Add journey')
      expect(text()).toContain('Another journey at this level is already called “GEORGIA”')
      expect(w.emitted('update:visible')).toBeUndefined()
      expect(await tagsRepo.list('journey')).toHaveLength(1)
      expect((await detailsRepo.getJourney(georgia.id))!.end_date).toBeNull()
      expect(useLayoutStore().onJourney).toBe(false)
    })
  })

  describe('other names typed without Enter', () => {
    const chips = () =>
      [...document.querySelectorAll('.p-autocomplete-chip-item')].map((c) => c.textContent?.trim())

    it('are kept when Save is pressed', async () => {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe', synonyms: ['Billa'] })
      await open('merchant', rewe)
      await type('tag-other-names', 'REWE Markt')
      await save()
      expect((await tagsRepo.findById(rewe.id))!.synonyms).toEqual(['Billa', 'REWE Markt'])
    })

    it('are kept on a new tag too', async () => {
      await open('merchant', null)
      await type('tag-name', 'Edeka')
      await type('tag-other-names', 'EDEKA Center')
      await save('Add merchant')
      expect((await tagsRepo.findByName('merchant', 'Edeka'))!.synonyms).toEqual(['EDEKA Center'])
    })

    it('become a chip when the field loses focus', async () => {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      await open('merchant', rewe)
      await type('tag-other-names', ' REWE Markt ')
      input('tag-other-names').dispatchEvent(new Event('blur'))
      await settle()
      expect(chips()).toEqual(['REWE Markt'])
      expect(input('tag-other-names').value).toBe('')
    })
  })

  it('removes a merged name so it stops finding the tag', async () => {
    const job = await tagsRepo.create({ kind: 'tag', name: 'job' })
    const work = await tagsRepo.create({ kind: 'tag', name: 'work' })
    await tagsRepo.merge(job.id, work.id)
    await open('tag', (await tagsRepo.findById(work.id))!)
    expect(text()).toContain('job came from tags merged into this one')
    const chip = [...document.querySelectorAll('.p-autocomplete-chip-item')].find((c) =>
      c.textContent?.includes('job'),
    )!
    chip
      .querySelector('.p-chip-remove-icon')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    await save()
    expect(await tagsRepo.findByName('tag', 'job')).toBeNull()
  })

  // Another tab (or a sync) changes the tag while the dialog is open; the
  // dialog's store does not hear of it.
  describe('other names changed elsewhere while it is open', () => {
    async function removeChip(name: string) {
      const chip = [...document.querySelectorAll('.p-autocomplete-chip-item')].find(
        (c) => c.textContent?.trim() === name,
      )!
      chip
        .querySelector('.p-chip-remove-icon')!
        .dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await settle()
    }

    it('keeps a name merged in meanwhile, and an unchanged Save stamps nothing', async () => {
      const work = await tagsRepo.create({ kind: 'tag', name: 'work', synonyms: ['wb'] })
      const job = await tagsRepo.create({ kind: 'tag', name: 'job' })
      await open('tag', work)
      await tagsRepo.merge(job.id, work.id)
      const merged = (await tagsRepo.findById(work.id))!
      expect(merged.synonyms).toEqual(['wb', 'job'])

      vi.useFakeTimers({ toFake: ['Date'] })
      try {
        vi.setSystemTime(new Date(Date.UTC(2030, 0, 1)))
        await save()
      } finally {
        vi.useRealTimers()
      }
      expect(await tagsRepo.findById(work.id)).toEqual(merged)
      expect((await tagsRepo.findByName('tag', 'job'))?.id).toBe(work.id)
    })

    it('applies what the user removed and typed, and keeps a name merged in meanwhile', async () => {
      const work = await tagsRepo.create({ kind: 'tag', name: 'work', synonyms: ['wb', 'gig'] })
      const job = await tagsRepo.create({ kind: 'tag', name: 'job' })
      await open('tag', work)
      await tagsRepo.merge(job.id, work.id)
      await removeChip('wb')
      await type('tag-other-names', 'occupation') // left typed: Save keeps it
      await save()
      expect(await tagsRepo.findById(work.id)).toMatchObject({
        synonyms: ['gig', 'job', 'occupation'],
        retired_names: [],
      })
      expect((await tagsRepo.findByName('tag', 'job'))?.id).toBe(work.id)
      expect(await tagsRepo.findByName('tag', 'wb')).toBeNull()
    })

    it('keeps a name merged in meanwhile on a rename that keeps the old name', async () => {
      const tinkoff = await tagsRepo.create({ kind: 'merchant', name: 'Tinkoff' })
      const tcs = await tagsRepo.create({ kind: 'merchant', name: 'TCS' })
      await open('merchant', tinkoff)
      await tagsRepo.merge(tcs.id, tinkoff.id)
      await type('tag-name', 'T-Bank')
      await save()
      expect(await tagsRepo.findById(tinkoff.id)).toMatchObject({
        name: 'T-Bank',
        synonyms: ['TCS', 'Tinkoff'],
      })
    })
  })

  describe('rename', () => {
    const keepBox = () => input('tag-keep-old-name')

    it('offers to keep the old name, ticked by default, and keeps it', async () => {
      const tinkoff = await tagsRepo.create({
        kind: 'merchant',
        name: 'Tinkoff',
        synonyms: ['TCS'],
      })
      await open('merchant', tinkoff)
      expect(keepBox()).toBeNull()
      await type('tag-name', 'T-Bank')
      expect(text()).toContain('Keep “Tinkoff” as another name')
      expect(keepBox().checked).toBe(true)
      await save()
      expect(await tagsRepo.findById(tinkoff.id)).toMatchObject({
        name: 'T-Bank',
        synonyms: ['TCS', 'Tinkoff'],
      })
      expect((await tagsRepo.findByName('merchant', 'tinkoff'))!.id).toBe(tinkoff.id)
    })

    it('leaves it off for what looks like a typo fix', async () => {
      const reve = await tagsRepo.create({ kind: 'merchant', name: 'Reve' })
      await open('merchant', reve)
      await type('tag-name', 'Rewe')
      expect(keepBox().checked).toBe(false)
      expect(text()).toContain('Off: the new name looks like a typo fix.')
      await save()
      expect(await tagsRepo.findById(reve.id)).toMatchObject({ name: 'Rewe', synonyms: [] })
    })

    it('keeps a typo when ticked', async () => {
      const edka = await tagsRepo.create({ kind: 'merchant', name: 'Edka' })
      await open('merchant', edka)
      await type('tag-name', 'Edeka')
      keepBox().click()
      await settle()
      expect(text()).not.toContain('looks like a typo fix')
      await save()
      expect(await tagsRepo.findById(edka.id)).toMatchObject({ name: 'Edeka', synonyms: ['Edka'] })
    })

    it('follows the name as it is typed until the box is touched', async () => {
      const tinkoff = await tagsRepo.create({ kind: 'merchant', name: 'Tinkoff' })
      await open('merchant', tinkoff)
      await type('tag-name', 'Tinkof')
      expect(keepBox().checked).toBe(false)
      await type('tag-name', 'T-Bank')
      expect(keepBox().checked).toBe(true)
      keepBox().click()
      await settle()
      await type('tag-name', 'T-Banking')
      expect(keepBox().checked).toBe(false)
      await save()
      expect(await tagsRepo.findById(tinkoff.id)).toMatchObject({
        name: 'T-Banking',
        synonyms: [],
      })
    })

    it('offers nothing for a change of case, or for a new tag', async () => {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'rewe' })
      await open('merchant', rewe)
      await type('tag-name', 'REWE')
      expect(keepBox()).toBeNull()
      await save()
      expect(await tagsRepo.findById(rewe.id)).toMatchObject({ name: 'REWE', synonyms: [] })
      wrapper!.unmount()
      document.body.innerHTML = ''

      await open('merchant', null)
      await type('tag-name', 'Edeka')
      expect(keepBox()).toBeNull()
    })

    it('renamed back, keeps each name once', async () => {
      const tbank = await tagsRepo.create({ kind: 'merchant', name: 'T-Bank' })
      await open('merchant', tbank)
      await type('tag-name', 'Tinkoff')
      await save()
      wrapper!.unmount()
      document.body.innerHTML = ''

      await open('merchant', (await tagsRepo.findById(tbank.id))!)
      await type('tag-name', 'T-Bank')
      expect(keepBox().checked).toBe(true)
      await save()
      expect(await tagsRepo.findById(tbank.id)).toMatchObject({
        name: 'T-Bank',
        synonyms: ['Tinkoff'],
      })
    })
  })

  it("shows the repository's refusal and keeps the dialog open", async () => {
    await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
    const edeka = await tagsRepo.create({ kind: 'merchant', name: 'Edeka' })
    const w = await open('merchant', edeka)
    await type('tag-name', 'rewe')
    await save()
    expect(text()).toContain('Another merchant at this level is already called “rewe”')
    expect(w.emitted('update:visible')).toBeUndefined()
    expect(await tagsRepo.findById(edeka.id)).toMatchObject({ name: 'Edeka' })
  })

  it('deletes after confirming with the use count', async () => {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    const mia = await tagsRepo.create({ kind: 'tag', name: 'mia' })
    await tagsRepo.create({ kind: 'tag', name: 'gifts', parent_id: mia.id })
    await spend(db, await addAccount(db, [mia.id]), food.id, [mia.id])
    await open('tag', mia)
    button('Delete mia').click()
    await settle()
    expect(text()).toContain('Used by 2 transactions or accounts')
    expect(text()).toContain('Its sub-tags move up one level.')
    await save('Delete tag')
    expect(await tagsRepo.findById(mia.id)).toBeNull()
  })

  it('names the sub-categories that move up in the plural', async () => {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    await tagsRepo.create({ kind: 'category', name: 'Groceries', parent_id: food.id })
    await open('category', food)
    button('Delete Food').click()
    await settle()
    expect(text()).toContain('Its sub-categories move up one level.')
  })

  describe('archive', () => {
    it('archives from the footer and closes, with no confirmation', async () => {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      const w = await open('merchant', rewe)
      expect(document.querySelector('[data-archived-note]')).toBeNull()
      expect(() => button('Unarchive Rewe')).toThrow()
      const archive = button('Archive Rewe')
      expect(archive.textContent?.trim()).toBe('Archive')
      expect(archive.querySelector('.pi-inbox')).not.toBeNull()
      // The label hides on narrow screens, like the other footer buttons.
      expect(archive.querySelector('.p-button-label')!.className).toContain('hidden md:inline')
      archive.click()
      await settle()
      expect((await tagsRepo.findById(rewe.id))!.archived_at_utc).not.toBeNull()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('says when an archived tag was archived, and unarchives it', async () => {
      const rewe = await tagsRepo.create({ kind: 'merchant', name: 'Rewe' })
      await tagsRepo.archive(rewe.id)
      const archived = (await tagsRepo.findById(rewe.id))!
      const w = await open('merchant', archived)
      const day = formatDay(todayLocal(archived.archived_at_utc!))
      expect(document.querySelector('[data-archived-note]')!.textContent).toContain(
        `Archived on ${day}: no longer offered in pickers.`,
      )
      expect(() => button('Archive Rewe')).toThrow()
      button('Unarchive Rewe').click()
      await settle()
      expect((await tagsRepo.findById(rewe.id))!.archived_at_utc).toBeNull()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('has no archive button for a new tag', async () => {
      await open('merchant', null)
      expect(pageText()).not.toContain('Archive')
    })

    it('does not offer archived tags as a parent or a link', async () => {
      await tagsRepo.create({ kind: 'category', name: 'Food' })
      const old = await tagsRepo.create({ kind: 'category', name: 'Baby food' })
      await tagsRepo.archive(old.id)
      await tagsRepo.create({ kind: 'merchant', name: 'Edeka' })
      const closed = await tagsRepo.create({ kind: 'merchant', name: "Kaiser's" })
      await tagsRepo.archive(closed.id)

      await open('category', null)
      expect((await optionsOf('tag-parent')).map((o) => o.textContent?.trim())).toEqual([
        'None (top level)',
        'Food',
      ])
      wrapper!.unmount()
      document.body.innerHTML = ''

      await open('merchant', null)
      expect((await optionsOf('tag-default-category')).map((o) => o.textContent?.trim())).toEqual([
        'None',
        'Food',
      ])
      wrapper!.unmount()
      document.body.innerHTML = ''

      await open('location', null)
      expect((await optionsOf('tag-merchant')).map((o) => o.textContent?.trim())).toEqual([
        'None',
        'Edeka',
      ])
    })

    it('keeps a link to an archived tag, labelled so, and saves it', async () => {
      const closed = await tagsRepo.create({ kind: 'merchant', name: "Kaiser's" })
      const shop = await tagsRepo.create({ kind: 'location', name: 'Shop' })
      await detailsRepo.setLocation(shop.id, {
        address: null,
        latitude: null,
        longitude: null,
        merchant_id: closed.id,
      })
      await tagsRepo.archive(closed.id)
      await open('location', shop)
      expect(text()).toContain("Kaiser's (archived)")
      await type('tag-address', 'Weg 2')
      await save()
      expect(await detailsRepo.getLocation(shop.id)).toMatchObject({
        address: 'Weg 2',
        merchant_id: closed.id,
      })
    })

    it('keeps an archived parent, labelled so, for a child and a new child', async () => {
      const summer = await tagsRepo.create({ kind: 'journey', name: 'Summer' })
      const lisbon = await tagsRepo.create({
        kind: 'journey',
        name: 'Lisbon',
        parent_id: summer.id,
      })
      await tagsRepo.archive(summer.id)

      await open('journey', lisbon)
      const parent = input('tag-parent').closest('.p-select')!
      expect(parent.textContent?.trim()).toBe('Summer (archived)')
      await type('tag-name', 'Lisboa')
      await save()
      expect(await tagsRepo.findById(lisbon.id)).toMatchObject({
        name: 'Lisboa',
        parent_id: summer.id,
      })
      wrapper!.unmount()
      document.body.innerHTML = ''

      await open('journey', null, summer.id)
      await type('tag-name', 'Porto')
      await save('Add journey')
      expect((await tagsRepo.findByName('journey', 'Porto'))!.parent_id).toBe(summer.id)
    })
  })

  it('GAUGE-02.7 a flag change on a category with no budgets at all saves at once', async () => {
    const gifts = await tagsRepo.create({ kind: 'category', name: 'Gifts' })
    await spend(db, await addAccount(db), gifts.id)
    const w = await open('category', gifts)
    input('tag-is-income').click()
    await settle()
    await save()
    expect(
      [...document.querySelectorAll('[role=dialog]')].find((d) =>
        d.textContent?.includes("This changes budgets' past"),
      ),
    ).toBeUndefined()
    expect((await tagsRepo.findById(gifts.id))!.is_income).toBe(true)
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('TAGS-07.4 offers only a merge for a category a live expense or income uses, beside a transfer, naming those uses', async () => {
    const food = await tagsRepo.create({ kind: 'category', name: 'Food' })
    const cash = await addAccount(db)
    await spend(db, cash, food.id)
    await transfer(db, cash, await addAccount(db), food.id)
    const w = await open('category', food)
    button('Delete Food').click()
    await settle()
    expect(text()).toContain(
      'An expense or an income needs a category, so a category one uses can only be merged into another one. “Food” is used by 1 expense or income.',
    )
    expect(() => button('Delete category')).toThrow()
    ;[...document.querySelectorAll('[role=alert] button')]
      .find((b) => b.textContent?.trim() === 'Merge into…')!
      .dispatchEvent(new Event('click'))
    await settle()
    expect(w.emitted('merge')![0]).toEqual([food])
  })

  it('TAGS-07.4 TAGS-07.1 deletes a category only transfers and corrections use after the confirmation, counting them', async () => {
    const savings = await tagsRepo.create({ kind: 'category', name: 'Savings' })
    const cash = await addAccount(db)
    await transfer(db, cash, await addAccount(db), savings.id)
    await correct(db, cash, savings.id)
    await open('category', savings)
    button('Delete Savings').click()
    await settle()
    expect(text()).toContain(
      'Delete “Savings”? Used by 2 transactions or accounts: they keep it, hidden, and get it back if you restore it.',
    )
    expect(text()).not.toContain('needs a category')
    await save('Delete category')
    expect(await tagsRepo.findById(savings.id)).toBeNull()
  })

  it('TAGS-07.4 says a category must be merged when an expense took it after the confirmation was asked', async () => {
    const savings = await tagsRepo.create({ kind: 'category', name: 'Savings' })
    const cash = await addAccount(db)
    await transfer(db, cash, await addAccount(db), savings.id)
    await open('category', savings)
    button('Delete Savings').click()
    await settle()
    await spend(db, cash, savings.id)
    await save('Delete category')
    expect(text()).toContain(
      'An expense or an income needs a category, so a category one uses can only be merged into another one.',
    )
    expect(await tagsRepo.findById(savings.id)).not.toBeNull()
  })

  describe("budgets' past (design §7.2)", () => {
    let food: Tag
    let coffee: Tag
    let leisure: Tag
    let month: ShortId

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 10, 14, 12, 0, 0)) // today: 14 Nov 2026
      const repos = getBudgetRepositories()
      food = await tagsRepo.create({ kind: 'category', name: 'Food' })
      coffee = await tagsRepo.create({
        kind: 'category',
        name: 'Coffee',
        parent_id: food.id,
        description: 'Beans',
      })
      leisure = await tagsRepo.create({ kind: 'category', name: 'Leisure' })
      await spend(db, await addAccount(db), coffee.id) // 5 € on 1 Jul 2026
      month = (await repos.periods.create('Calendar month', '2020-01-01', CALENDAR_MONTH)).id
      await repos.budgets.create(
        { name: 'Food', colour: null, icon: null },
        '2026-01-01',
        settings({ rule: tagRule(food.id), period_id: month }),
      )
    })

    afterEach(async () => {
      const budgets = useBudgetsStore()
      for (const s of [budgets, useTransactionsStore(), useAccountsStore()]) s.$dispose()
      await new Promise((resolve) => setTimeout(resolve, 10))
      await budgets.whenCountsWritten()
      vi.useRealTimers()
    })

    const historyDialog = () =>
      [...document.querySelectorAll('[role=dialog]')].find((d) =>
        d.textContent?.includes("This changes budgets' past"),
      )

    async function moveCoffeeUnderLeisure() {
      const w = await open('category', coffee)
      await choose('tag-parent', 'Leisure')
      await save()
      return w
    }

    it("a move that changes a budget's past asks first", async () => {
      const w = await moveCoffeeUnderLeisure()
      expect(historyDialog()).toBeDefined()
      expect(historyDialog()!.querySelector('[data-budget]')!.textContent).toContain('Food')
      expect((await tagsRepo.findById(coffee.id))!.parent_id).toBe(food.id)
      // Cancel leaves the tag where it is and the edit open.
      button('Cancel').click()
      await settle()
      expect(historyDialog()).toBeUndefined()
      expect((await tagsRepo.findById(coffee.id))!.parent_id).toBe(food.id)
      expect(w.emitted('update:visible')).toBeUndefined()
    })

    it('rewrites history once asked to, typed', async () => {
      const w = await moveCoffeeUnderLeisure()
      await type('tag-history-confirm', 'rewrite history')
      button('Rewrite history').click()
      await settle()
      expect((await tagsRepo.findById(coffee.id))!.parent_id).toBe(leisure.id)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('keeps history: the tag stays, archived with a note, and a copy goes under the new parent', async () => {
      const w = await open('category', coffee)
      await type('tag-name', 'Café')
      await choose('tag-parent', 'Leisure')
      await save()
      button('Keep history').click()
      await settle()
      const old = await tagsRepo.findById(coffee.id)
      // The rename shows everywhere, on the archived tag too (keep the old name: on by default).
      expect(old).toMatchObject({
        name: 'Café',
        parent_id: food.id,
        description: 'Beans\n\nReplaced by Café under Leisure on 14 Nov 2026',
      })
      expect(old!.archived_at_utc).not.toBeNull()
      const copy = (await tagsRepo.list('category')).find(
        (t) => t.name === 'Café' && t.id !== coffee.id,
      )
      expect(copy).toMatchObject({ parent_id: leisure.id, synonyms: ['Coffee'] })
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('a move that changes nothing saves at once', async () => {
      // Leisure has no transactions: under Food it changes no total.
      const w = await open('category', leisure)
      await choose('tag-parent', 'Food')
      await save()
      expect(historyDialog()).toBeUndefined()
      expect((await tagsRepo.findById(leisure.id))!.parent_id).toBe(food.id)
      expect(w.emitted('update:visible')).toEqual([[false]])
      expect(useBudgetsStore().loaded).toBe(true) // it looked
    })

    // A category's income flag turns its incomes (and those of the sub-categories
    // that inherit it) from refunds into earnings, or back, past periods included.
    describe('GAUGE-02.7 the income flag', () => {
      let gifts: Tag
      let account: ShortId
      let joint: ShortId
      const switchEl = () => input('tag-is-income')
      const historyDialogs = () =>
        [...document.querySelectorAll('[role=dialog]')].filter((d) =>
          d.textContent?.includes("This changes budgets' past"),
        )
      const listed = () =>
        [...historyDialog()!.querySelectorAll('[data-budget]')].map(
          (li) => li.textContent!.split(':')[0]!,
        )

      /** A refund of `cents` into the account on `day` at noon, in `categoryId`. */
      async function refund(categoryId: ShortId, cents: number, day: string) {
        const amount = moneyAmount(cents, 2, 'EUR')
        await new TransactionsRepository(db).create({
          account_id__from: null,
          account_id__to: account,
          amount__from: amount,
          amount__to: amount,
          categories: [{ category_id: categoryId, amount__from: amount, amount__to: amount }],
          location_id: null,
          location_lat: null,
          location_lon: null,
          tags: [],
          transaction_at: localMoment(`${day}T12:00:00.000+02:00`, 'Europe/Berlin'),
          date_override: null,
        })
      }

      /** October of "Joint card", as the budgets store shows it now. */
      const jointOctober = () =>
        useBudgetsStore()
          .view(joint)!
          .history.find((p) => p.period.start === '2026-10-01')!.by_end.value

      beforeEach(async () => {
        // Gifts (not income) holds a 12.50 € refund on 10 Oct, which "Joint
        // card" (all spending, calendar months) subtracts.
        gifts = await tagsRepo.create({ kind: 'category', name: 'Gifts' })
        account = await addAccount(db)
        await refund(gifts.id, 1250, '2026-10-10')
        joint = (
          await getBudgetRepositories().budgets.create(
            { name: 'Joint card', colour: null, icon: null },
            '2026-01-01',
            settings({ period_id: month }),
          )
        ).id
      })

      it('GAUGE-02.7 saving a changed income flag lists the budgets whose closed periods change', async () => {
        const w = await open('category', gifts)
        switchEl().click() // not income -> income
        await settle()
        await save()
        expect(historyDialog()).toBeDefined()
        expect(pageText()).toContain('Marking “Gifts” as an income category changes')
        expect(listed()).toEqual(['Joint card'])
        expect((await tagsRepo.findById(gifts.id))!.is_income).toBeNull() // not saved yet
        expect(jointOctober()).toBe(-12.5)

        // Rewrite history stays disabled until the words are typed, as for a move.
        expect(input('tag-history-confirm')).not.toBeNull()
        expect(button('Rewrite history').disabled).toBe(true)
        expect(() => button('Keep history')).toThrow()
        await type('tag-history-confirm', 'rewrite history')
        button('Rewrite history').click()
        await settle()
        const saved = await tagsRepo.findById(gifts.id)
        expect(saved).toMatchObject({ is_income: true, archived_at_utc: null, description: null })
        // No copy: still one Gifts.
        expect((await tagsRepo.list('category')).filter((t) => t.name === 'Gifts')).toHaveLength(1)
        // Its past counts by the new flag: the refund is earnings, not counted.
        expect(jointOctober()).toBe(0)
        expect(w.emitted('update:visible')).toEqual([[false]])
      })

      it('GAUGE-02.7 a flag change that alters no closed period saves at once', async () => {
        // Leisure has no transactions: as income it changes no total.
        const w = await open('category', leisure)
        switchEl().click()
        await settle()
        await save()
        expect(historyDialog()).toBeUndefined()
        expect((await tagsRepo.findById(leisure.id))!.is_income).toBe(true)
        expect(w.emitted('update:visible')).toEqual([[false]])
        expect(useBudgetsStore().loaded).toBe(true) // it looked
      })

      it('GAUGE-02.7 a flag change whose only affected period is still open saves at once', async () => {
        // A 4 € refund on 5 Nov (today is 14 Nov): November is open, so no closed
        // period changes and nothing is asked, though Joint card's November does.
        const open1 = await tagsRepo.create({ kind: 'category', name: 'Vouchers' })
        await refund(open1.id, 400, '2026-11-05')
        const w = await open('category', open1)
        switchEl().click()
        await settle()
        await save()
        expect(historyDialog()).toBeUndefined()
        expect((await tagsRepo.findById(open1.id))!.is_income).toBe(true)
        expect(w.emitted('update:visible')).toEqual([[false]])
      })

      it('GAUGE-02.7 cancelling the list saves nothing', async () => {
        const w = await open('category', gifts)
        await type('tag-name', 'Presents')
        switchEl().click()
        await settle()
        await save()
        expect(historyDialog()).toBeDefined()
        expect(input('tag-history-confirm')).not.toBeNull()
        await type('tag-history-confirm', 'rewrite history') // typed, then cancelled
        button('Cancel').click()
        await settle()
        expect(historyDialog()).toBeUndefined()
        expect(await tagsRepo.findById(gifts.id)).toMatchObject({ name: 'Gifts', is_income: null })
        expect(w.emitted('update:visible')).toBeUndefined() // the edit stays open
      })

      it('GAUGE-02.7 parent and flag changed together show one list', async () => {
        // A 3 € coffee refund in October: moving Coffee changes Food's July and
        // October; marking it income changes Joint card's October, which the
        // move alone does not. The flag would change Food's and Joint card's
        // October where Coffee is too, so Keep history (which keeps the flag
        // there) is not offered: Rewrite history, typed, or Cancel.
        await refund(coffee.id, 300, '2026-10-12')
        const w = await open('category', coffee)
        await choose('tag-parent', 'Leisure')
        switchEl().click()
        await settle()
        await save()
        expect(historyDialogs()).toHaveLength(1)
        expect(pageText()).toContain(
          'Moving “Coffee” under “Leisure” and marking it as an income category changes',
        )
        expect(listed().sort()).toEqual(['Food', 'Joint card'])
        expect(() => button('Keep history')).toThrow()
        expect(pageText()).toContain(
          'To keep the history of the move, change the parent and the income flag in two saves.',
        )
        expect(button('Rewrite history').disabled).toBe(true)
        button('Cancel').click()
        await settle()
        expect(await tagsRepo.findById(coffee.id)).toMatchObject({
          parent_id: food.id,
          is_income: null,
          archived_at_utc: null,
        })
        expect(w.emitted('update:visible')).toBeUndefined()
      })

      it('GAUGE-02.7 parent and flag changed together, Keep history: the archived tag takes the new flag, and so does the copy', async () => {
        // Coffee holds only July's 5 € expense: as income where it is, it changes
        // no closed period, so Keep history stays on offer for the move.
        await open('category', coffee)
        await choose('tag-parent', 'Leisure')
        switchEl().click()
        await settle()
        await save()
        expect(listed()).toEqual(['Food'])
        expect(pageText()).toContain(
          'The archived “Coffee” takes the new income flag too, which changes no period that has ended.',
        )
        expect(pageText()).not.toContain(
          'To keep the history of the move, change the parent and the income flag in two saves.',
        )
        button('Keep history').click()
        await settle()
        // As built (ruled 2026-12-10): the other changes, the flag among them,
        // go to the tag where it is, and the copy takes them along.
        const old = await tagsRepo.findById(coffee.id)
        expect(old).toMatchObject({ parent_id: food.id, is_income: true })
        expect(old!.archived_at_utc).not.toBeNull()
        const copy = (await tagsRepo.list('category')).find(
          (t) => t.name === 'Coffee' && t.id !== coffee.id,
        )
        expect(copy).toMatchObject({ parent_id: leisure.id, is_income: true })
      })

      it('GAUGE-02.7 a Keep refused on a name clash leaves the flag as it was', async () => {
        // As above, but Leisure already holds a "Coffee": the copy cannot be made, so
        // Keep history is refused and nothing is written, the flag included.
        await tagsRepo.create({ kind: 'category', name: 'coffee', parent_id: leisure.id })
        const w = await open('category', coffee)
        await choose('tag-parent', 'Leisure')
        switchEl().click()
        await settle()
        await save()
        button('Keep history').click()
        await settle()
        expect(pageText()).toContain('is already called')
        expect(await tagsRepo.findById(coffee.id)).toMatchObject({
          parent_id: food.id,
          is_income: null,
          archived_at_utc: null,
        })
        expect((await tagsRepo.list('category')).filter((t) => t.name.toLowerCase() === 'coffee')).toHaveLength(2)
        expect(w.emitted('update:visible')).toBeUndefined()
      })

      describe('GAUGE-02.7 the refused Keep judges names as the repository does', () => {
        /** Moves Coffee to Leisure with the flag on, and presses Keep history. */
        async function keepToLeisure() {
          const w = await open('category', coffee)
          await choose('tag-parent', 'Leisure')
          switchEl().click()
          await settle()
          await save()
          button('Keep history').click()
          await settle()
          return w
        }
        const refusedAndUntouched = async (w: VueWrapper) => {
          expect(pageText()).toContain('is already called')
          expect(await tagsRepo.findById(coffee.id)).toMatchObject({
            parent_id: food.id,
            is_income: null,
            archived_at_utc: null,
          })
          expect(w.emitted('update:visible')).toBeUndefined()
        }
        const saved = async (w: VueWrapper) => {
          expect(pageText()).not.toContain('is already called')
          expect(w.emitted('update:visible')).toEqual([[false]])
          expect(
            (await tagsRepo.list('category')).find((t) => t.name === 'Coffee' && t.id !== coffee.id),
          ).toMatchObject({ parent_id: leisure.id, is_income: true })
        }

        it('GAUGE-02.7 a clash that arrived after the dialog opened (a sync) still refuses Keep before the flag is written', async () => {
          const w = await open('category', coffee)
          await choose('tag-parent', 'Leisure')
          switchEl().click()
          await settle()
          await save()
          // The store, which the dialog read when it opened, does not know this row yet.
          await tagsRepo.create({ kind: 'category', name: 'coffee', parent_id: leisure.id })
          button('Keep history').click()
          await settle()
          await refusedAndUntouched(w)
          expect(pageText()).toContain('is already called')
        })

        it('GAUGE-02.7 a sibling at the new parent with the name as a synonym refuses Keep, and nothing is saved', async () => {
          await tagsRepo.create({
            kind: 'category',
            name: 'Drinks',
            parent_id: leisure.id,
            synonyms: ['COFFEE'],
          })
          const w = await keepToLeisure()
          await refusedAndUntouched(w)
          expect(w.emitted('update:visible')).toBeUndefined()
        })

        it("GAUGE-02.7 a sibling at the new parent called as the tag's synonym refuses Keep, and nothing is saved", async () => {
          await tagsRepo.update(coffee.id, { synonyms: ['Espresso'] })
          await tagsRepo.create({ kind: 'category', name: 'espresso', parent_id: leisure.id })
          const w = await keepToLeisure()
          await refusedAndUntouched(w)
          expect(w.emitted('update:visible')).toBeUndefined()
        })

        it('GAUGE-02.7 a deleted sibling of that name at the new parent does not refuse Keep', async () => {
          const gone = await tagsRepo.create({ kind: 'category', name: 'Coffee', parent_id: leisure.id })
          await db.run('UPDATE tags SET deleted_at_utc = ? WHERE id = ?', [
            '2026-11-01T00:00:00.000Z',
            gone.id,
          ])
          const w = await keepToLeisure()
          await saved(w)
          expect(w.emitted('update:visible')).toEqual([[false]])
        })

        it('GAUGE-02.7 a name taken only under the old parent does not refuse Keep', async () => {
          // Created first: the repository refuses the clash under one parent, and so would the move.
          await tagsRepo.create({ kind: 'category', name: 'Espresso', parent_id: food.id })
          await db.run('UPDATE tags SET synonyms = ? WHERE id = ?', [JSON.stringify(['espresso']), coffee.id])
          const w = await keepToLeisure()
          await saved(w)
          expect(w.emitted('update:visible')).toEqual([[false]])
        })

        it("GAUGE-02.7 a sibling's retired name does not refuse Keep, as the repository does not count it", async () => {
          const other = await tagsRepo.create({ kind: 'category', name: 'Drinks', parent_id: leisure.id })
          await db.run('UPDATE tags SET retired_names = ? WHERE id = ?', [
            JSON.stringify(['Coffee']),
            other.id,
          ])
          const w = await keepToLeisure()
          await saved(w)
          expect(w.emitted('update:visible')).toEqual([[false]])
        })
      })

      it('GAUGE-02.7 parent and flag changed together, changing no closed period, save at once', async () => {
        // Leisure has no transactions: under Food, and as income, it changes no total.
        const w = await open('category', leisure)
        await choose('tag-parent', 'Food')
        switchEl().click()
        await settle()
        await save()
        expect(historyDialogs()).toHaveLength(0)
        expect(await tagsRepo.findById(leisure.id)).toMatchObject({
          parent_id: food.id,
          is_income: true,
          archived_at_utc: null,
        })
        expect(w.emitted('update:visible')).toEqual([[false]])
      })

      it('GAUGE-02.7 parent and flag changed together, the move changing no past: a warning only', async () => {
        // Moving Gifts under Leisure changes no budget (none counts Leisure);
        // marking it income changes Joint card's October.
        const w = await open('category', gifts)
        await choose('tag-parent', 'Leisure')
        switchEl().click()
        await settle()
        await save()
        expect(historyDialogs()).toHaveLength(1)
        expect(pageText()).toContain(
          'Moving “Gifts” under “Leisure” and marking it as an income category changes',
        )
        expect(listed()).toEqual(['Joint card'])
        expect(() => button('Keep history')).toThrow()
        expect(input('tag-history-confirm')).not.toBeNull()
        expect(button('Rewrite history').disabled).toBe(true)
        await type('tag-history-confirm', 'rewrite history')
        button('Rewrite history').click()
        await settle()
        const saved = await tagsRepo.findById(gifts.id)
        expect(saved).toMatchObject({
          parent_id: leisure.id,
          is_income: true,
          archived_at_utc: null,
        })
        expect(w.emitted('update:visible')).toEqual([[false]])
      })

      it('GAUGE-02.7 parent and flag changed together, the flag changing the past where the tag is: no Keep history, two saves suggested', async () => {
        // Bonus says "not income" under Earnings (income) and holds a 20 € refund
        // in October. Moved under Food and set to inherit: Rewrite counts it in
        // Food (it inherits "not income" there). Keep history would leave it
        // under Earnings, inheriting "income", which changes Joint card's
        // October untyped: so only Rewrite history, typed, or Cancel.
        const earnings = await tagsRepo.create({
          kind: 'category',
          name: 'Earnings',
          is_income: true,
        })
        const bonus = await tagsRepo.create({
          kind: 'category',
          name: 'Bonus',
          parent_id: earnings.id,
          is_income: false,
        })
        await refund(bonus.id, 2000, '2026-10-14')
        const w = await open('category', bonus)
        await choose('tag-parent', 'Food')
        button('Inherit the income flag').click()
        await settle()
        await save()
        expect(historyDialogs()).toHaveLength(1)
        expect(listed()).toEqual(['Food'])
        expect(() => button('Keep history')).toThrow()
        expect(pageText()).toContain(
          'To keep the history of the move, change the parent and the income flag in two saves.',
        )
        await type('tag-history-confirm', 'rewrite history')
        button('Rewrite history').click()
        await settle()
        expect(await tagsRepo.findById(bonus.id)).toMatchObject({
          parent_id: food.id,
          is_income: null,
          archived_at_utc: null,
        })
        expect(w.emitted('update:visible')).toEqual([[false]])
      })
    })

    it("a delete that changes a budget's past asks first; keeping history archives instead", async () => {
      const w = await open('category', food)
      button('Delete Food').click()
      await settle()
      await save('Delete category')
      expect(historyDialog()).toBeDefined()
      expect(await tagsRepo.findById(food.id)).not.toBeNull()
      button('Keep history').click()
      await settle()
      const kept = await tagsRepo.findById(food.id)
      expect(kept).toMatchObject({ description: 'Archived instead of deleted on 14 Nov 2026' })
      expect(kept!.archived_at_utc).not.toBeNull()
      expect((await tagsRepo.findById(coffee.id))!.parent_id).toBe(food.id)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })
  })
})
