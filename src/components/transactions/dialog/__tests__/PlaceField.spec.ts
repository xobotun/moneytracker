import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, shallowRef } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { button, input, pageText, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import type { Database } from '@/db/Database'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository, noDetails } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { TagDetailValues, TagKind } from '@/db/types'
import { formatMetres } from '@/format/distance'
import { primeIcon } from '@/icons/sets'
import { useLayoutStore } from '@/stores/layout'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { byId, tag as tagFixture } from '@/tags/__tests__/fixtures'
import {
  createTag,
  newDraft,
  resolveDraft,
  setTag,
  type DraftContext,
  type TransactionDraft,
} from '@/transactions/draft'
import type { UrlDialogTarget } from '@/transactions/dialogUrl'
import type { DialogTarget } from '@/views/useTransactionDialog'
import { ACCOUNTS, seedStores } from '../../__tests__/fixtures'
import DialogFieldsPc from '../DialogFieldsPc.vue'
import DialogFieldsPhone from '../DialogFieldsPhone.vue'
import TransactionDialog from '../TransactionDialog.vue'
import { NO_POSITION, type FieldsPosition } from '../useDialogFields'

// The Place field (2b; UX9–10, §6.7) in both layouts: the place from the position, its status,
// the places nearby and "New place here". The layouts are mounted over a draft the host resolves
// again on every change, as the dialog does; the position is what the dialog hands them.
let transactionsRepo: TransactionsRepository
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
let appliedRepo: AppliedRatesRepository
const rateService = { ensure: vi.fn(() => new Promise<number>(() => {})) }
vi.mock('@/db/init', () => ({
  getTransactionsRepository: () => transactionsRepo,
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
  getSettingsRepository: () => settingsRepo,
  getAppliedRatesRepository: () => appliedRepo,
  getRateService: () => rateService,
}))

const OPENED = localMoment('2026-11-01T14:32:00.000+01:00', 'Europe/Berlin')
const REVOLUT = ACCOUNTS[1]!.id

const rewe = tagFixture('Rewe', { kind: 'merchant' })
const reweAlex = tagFixture('Rewe Alexanderplatz', { kind: 'location' })
const stamba = tagFixture('Stamba', { kind: 'merchant' })
const stambaCafe = tagFixture('Stamba Café', { kind: 'location' })
const fabrika = tagFixture('Fabrika', { kind: 'location' })
const bazaar = tagFixture('Dezerter Bazaar', { kind: 'location' })
const groceries = tagFixture('Groceries')
const TAGS = [rewe, reweAlex, stamba, stambaCafe, fabrika, bazaar, groceries]

function context(over: Partial<DraftContext> = {}): DraftContext {
  return {
    accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
    tagsById: byId(...TAGS),
    details: new Map<ShortId, TagDetailValues>([
      [reweAlex.id, { ...noDetails(), merchant_id: rewe.id }],
      [stambaCafe.id, { ...noDetails(), merchant_id: stamba.id }],
      [rewe.id, { ...noDetails(), default_category_id: groceries.id }],
    ]),
    listAccountId: null,
    lastAccounts: { from: REVOLUT, to: null },
    openedAt: OPENED,
    today: '2026-11-01',
    baseCurrency: 'EUR',
    matchedPlace: null,
    journey: null,
    rate: () => null,
    ...over,
  }
}

/** Abroad, at a place the app does not know: a fix to 12 m, three places nearby (2b). */
const ABROAD: FieldsPosition = {
  status: 'fixed',
  accuracy: 12,
  nearby: [
    { id: stambaCafe.id, name: stambaCafe.name, metres: 40 },
    { id: fabrika.id, name: fabrika.name, metres: 120 },
    { id: bazaar.id, name: bazaar.name, metres: 310 },
  ],
  lookupFailed: false,
}
const LOCATING: FieldsPosition = { ...NO_POSITION, status: 'locating' }
const UNAVAILABLE: FieldsPosition = { ...NO_POSITION, status: 'unavailable' }
/** A fix with no saved place within reach: only "New place here" is offered. */
const NOWHERE: FieldsPosition = { ...ABROAD, nearby: [] }

/** "No saved place here · position ±12 m", the distance as the app writes it. */
const noPlaceHere = (accuracy: number) =>
  `No saved place here · position ±${formatMetres(accuracy)}`
/** A nearby chip's text: the name, then how far its circle's edge is. */
const nearbyChip = (name: string, metres: number) => `${name} ${formatMetres(metres)}`

describe('PlaceField', () => {
  let wrapper: VueWrapper | null = null
  const draft = shallowRef<TransactionDraft | null>(null)
  const position = shallowRef<FieldsPosition>(LOCATING)
  let locates = 0

  beforeEach(() => {
    stubBrowser()
    locates = 0
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    draft.value = null
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  /** Mounts `layout` over `start` and `at`, resolving every change again, as the dialog does. */
  async function mountLayout(
    layout: object,
    start: TransactionDraft,
    ctx: DraftContext,
    at: FieldsPosition,
  ) {
    const pinia = createPinia()
    seedStores(pinia, TAGS)
    draft.value = start
    position.value = at
    const Host = defineComponent({
      setup: () => () =>
        h(layout, {
          draft: draft.value!,
          resolved: resolveDraft(draft.value!, ctx),
          stored: null,
          block: null,
          position: position.value,
          onChange: (edit: (d: TransactionDraft) => TransactionDraft) => {
            draft.value = edit(draft.value!)
          },
          onLocate: () => locates++,
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }
  const place = () => input('transaction-place') as HTMLInputElement | null
  const chipRow = () => document.querySelector('[data-chips]')
  const chipTexts = () =>
    [...document.querySelectorAll('[data-chips] button')].map((b) => b.textContent?.trim())
  const options = () =>
    [...document.querySelectorAll('.p-autocomplete-overlay [role=option]')].map((o) =>
      o.textContent?.replace(/\s+/g, ' ').trim(),
    )
  /** Focuses the Place picker, as a tap or Tab does. */
  async function focusPlace() {
    place()!.focus()
    place()!.dispatchEvent(new Event('focus'))
    await settle()
  }
  /** Types into the Place picker, as keystrokes do. */
  async function typeIn(text: string) {
    place()!.value = text
    place()!.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  /** How often `text` shows on the page (whose runs of white space, no-break ones too, are one space). */
  const count = (text: string) => pageText().split(text.replace(/\s+/g, ' ')).length - 1
  /** The line under the Place picker. */
  const placeLine = () => document.getElementById('transaction-place-line')?.textContent ?? null
  const expense = () => newDraft('expense', OPENED)

  it('shows the matched place faint, its source the position', async () => {
    const atRewe = context({ matchedPlace: reweAlex.id })
    await mountLayout(DialogFieldsPhone, expense(), atRewe, { ...ABROAD, nearby: [] })

    // A place matched: the field stays behind its chip, which names it.
    expect(place()).toBeNull()
    button('Place: Rewe Alexanderplatz').click()
    await settle()

    expect(place()!.value).toBe('Rewe Alexanderplatz')
    expect(place()!.closest(`.${DERIVED_CLASS}`)).not.toBeNull()
    expect(place()!.closest('[title]')!.getAttribute('title')).toBe('from your position at Rewe Alexanderplatz')
    // A phone has no hover: the source is a faint line under the field, which it describes.
    const described = place()!.getAttribute('aria-describedby')!
    expect(document.getElementById(described)!.textContent).toBe('from your position at Rewe Alexanderplatz')
    expect(count(noPlaceHere(12))).toBe(0)
    wrapper!.unmount()
    document.body.innerHTML = ''

    // The PC names it in the title only.
    await mountLayout(DialogFieldsPc, expense(), atRewe, { ...ABROAD, nearby: [] })
    expect(place()!.value).toBe('Rewe Alexanderplatz')
    expect(place()!.closest(`.${DERIVED_CLASS}`)).not.toBeNull()
    expect(place()!.closest('[title]')!.getAttribute('title')).toBe('from your position at Rewe Alexanderplatz')
    expect(count('from your position at Rewe Alexanderplatz')).toBe(0)
  })

  it('opens by itself with nearby chips when nothing matched', async () => {
    await mountLayout(DialogFieldsPhone, expense(), context(), LOCATING)
    // While locating, the Place chip says so; the field waits behind it.
    expect(place()).toBeNull()
    expect(chipTexts()).toContain('Locating…')
    input('transaction-amount').focus()

    // The fix lands at a place the app does not know, with places nearby.
    position.value = ABROAD
    await settle()

    expect(place()).not.toBeNull()
    expect(place()!.value).toBe('')
    expect(chipTexts()).not.toContain('Place')
    expect(placeLine()).toBe(noPlaceHere(12))
    for (const n of ABROAD.nearby) expect(button(nearbyChip(n.name, n.metres))).toBeTruthy()
    expect(button('New place here')).toBeTruthy()
    // Below Category and above the chip row: what the user types in does not move, and the
    // amount keeps the focus.
    const follows = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(follows(input('transaction-category'), place()!)).toBe(true)
    expect(follows(button('New place here'), chipRow()!)).toBe(true)
    expect(document.activeElement?.id).toBe('transaction-amount')
  })

  it('stays behind its chip without places nearby, or on an income', async () => {
    await mountLayout(DialogFieldsPhone, expense(), context(), { ...ABROAD, nearby: [] })
    expect(place()).toBeNull()
    expect(chipTexts()).toContain('Place')
    wrapper!.unmount()
    document.body.innerHTML = ''

    // An income fills no place in, so nothing was matched to open for.
    await mountLayout(DialogFieldsPhone, newDraft('income', OPENED), context(), ABROAD)
    expect(place()).toBeNull()
  })

  it('a nearby chip picks the place and its merchant follows', async () => {
    // Inside Fabrika's circle, whose automatic matching is off: it is offered, "here".
    const inFabrika: FieldsPosition = {
      ...ABROAD,
      nearby: [{ id: fabrika.id, name: fabrika.name, metres: 0 }, ...ABROAD.nearby.slice(0, 1)],
    }
    await mountLayout(DialogFieldsPc, expense(), context(), inFabrika)
    expect(button('Fabrika here')).toBeTruthy()
    // Someone stands in a saved place: it is not "No saved place here".
    expect(count('No saved place here')).toBe(0)

    button(nearbyChip('Stamba Café', 40)).click()
    await settle()

    expect(draft.value!.place).toEqual({ value: stambaCafe.id })
    expect(place()!.value).toBe('Stamba Café')
    expect(place()!.closest(`.${DERIVED_CLASS}`)).toBeNull()
    const merchant = input('transaction-merchant')
    expect(merchant.value).toBe('Stamba')
    expect(merchant.closest('[title]')!.getAttribute('title')).toBe('from the place Stamba Café')
  })

  it("New place here types the merchant's name into the Place picker and offers Create", async () => {
    // A merchant typed in and not saved yet: Lolita.
    const made = createTag(expense(), 'merchant', 'Lolita')
    const start = setTag(made.draft, 'merchant', made.id)
    await mountLayout(DialogFieldsPhone, start, context(), ABROAD)

    button('New place here').click()
    await settle()

    expect(document.activeElement).toBe(place())
    expect(place()!.value).toBe('Lolita')
    // The caret at the end, nothing selected: typing on makes "Lolita Rustaveli".
    expect(place()!.selectionStart).toBe('Lolita'.length)
    expect(place()!.selectionEnd).toBe('Lolita'.length)
    expect(options()).toEqual(['Create “Lolita” New place, saved with this transaction'])
    // Nothing is picked or made yet.
    expect(draft.value!.place).toBeNull()
    expect(draft.value!.newTags.map((t) => t.kind)).toEqual(['merchant'])

    // Enter makes it, for Save.
    place()!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
    await settle()
    const newPlace = draft.value!.newTags.find((t) => t.kind === 'location')!
    expect(newPlace.name).toBe('Lolita')
    expect(draft.value!.place).toEqual({ value: newPlace.id })
  })

  it('New place here without a merchant opens an empty Place picker', async () => {
    await mountLayout(DialogFieldsPc, expense(), context(), ABROAD)

    button('New place here').click()
    await settle()

    expect(document.activeElement).toBe(place())
    expect(place()!.value).toBe('')
    // Empty, for a name: no list over the nearby chips.
    expect(options()).toEqual([])
    expect(button(nearbyChip('Stamba Café', 40))).toBeTruthy()
    expect(draft.value!.place).toBeNull()

    await typeIn('Lolita')
    expect(options()).toEqual(['Create “Lolita” New place, saved with this transaction'])
  })

  it('the Place list stays shut on focus while nearby chips show', async () => {
    // The phone's field opened by itself: tapping into it keeps the chips in sight.
    await mountLayout(DialogFieldsPhone, expense(), context(), ABROAD)
    await focusPlace()
    expect(options()).toEqual([])
    expect(button(nearbyChip('Stamba Café', 40))).toBeTruthy()
    // Typing opens it.
    await typeIn('fab')
    expect(options()).toContain('Fabrika')
    wrapper!.unmount()
    document.body.innerHTML = ''

    // The PC, tabbed into: shut too; its dropdown Button lists every place.
    await mountLayout(DialogFieldsPc, expense(), context(), ABROAD)
    await focusPlace()
    expect(options()).toEqual([])
    button('Show places').click()
    await settle()
    expect(options()).toEqual(['Dezerter Bazaar', 'Fabrika', 'Rewe Alexanderplatz', 'Stamba Café'])
    wrapper!.unmount()
    document.body.innerHTML = ''

    // A fix with no place within reach: "New place here" alone is kept in sight too.
    await mountLayout(DialogFieldsPc, expense(), context(), NOWHERE)
    await focusPlace()
    expect(options()).toEqual([])
    expect(button('New place here')).toBeTruthy()
    wrapper!.unmount()
    document.body.innerHTML = ''

    // No chips to keep in sight: the focus lists the places, as every picker does.
    await mountLayout(DialogFieldsPc, expense(), context(), UNAVAILABLE)
    await focusPlace()
    expect(options()).toEqual(['Dezerter Bazaar', 'Fabrika', 'Rewe Alexanderplatz', 'Stamba Café'])
  })

  it('New place here at a saved place without a merchant empties the Place picker', async () => {
    // Inside Fabrika's circle (a mall, no merchant): a new shop in it.
    const inFabrika = context({ matchedPlace: fabrika.id })
    await mountLayout(DialogFieldsPc, expense(), inFabrika, {
      ...ABROAD,
      nearby: ABROAD.nearby.slice(0, 1),
    })
    expect(place()!.value).toBe('Fabrika')

    button('New place here').click()
    await settle()

    // Empty for a name; the place is typed empty, so Fabrika does not come back by itself.
    expect(document.activeElement).toBe(place())
    expect(place()!.value).toBe('')
    expect(draft.value!.place).toEqual({ value: null })
    expect(options()).toEqual([])

    await typeIn('Mall shop')
    place()!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
    await settle()
    const made = draft.value!.newTags.find((t) => t.kind === 'location')!
    expect(made.name).toBe('Mall shop')
    expect(draft.value!.place).toEqual({ value: made.id })
  })

  it('New place here at a matched place keeps the merchant the place gave', async () => {
    const atRewe = context({ matchedPlace: reweAlex.id })
    await mountLayout(DialogFieldsPc, expense(), atRewe, NOWHERE)
    expect(input('transaction-merchant').value).toBe('Rewe')

    button('New place here').click()
    await settle()

    // The place goes, the merchant it gave stays (typed now), and so does its category.
    expect(place()!.value).toBe('Rewe')
    expect(draft.value!.place).toEqual({ value: null })
    expect(draft.value!.merchant).toEqual({ value: rewe.id })
    expect(input('transaction-merchant').value).toBe('Rewe')
    expect(input('transaction-category').value).toBe('Groceries')
  })

  it('says nothing about saved places when looking for them failed', async () => {
    await mountLayout(DialogFieldsPc, expense(), context(), { ...NOWHERE, lookupFailed: true })
    expect(placeLine()).toBeNull()
    expect(count('No saved place here')).toBe(0)
    // The fix is still there to make a place from.
    expect(button('New place here')).toBeTruthy()
  })

  it('says Position not available once on the phone, nothing on the PC', async () => {
    await mountLayout(DialogFieldsPhone, expense(), context(), UNAVAILABLE)
    // Once, faint, in the Place chip; it still opens the field.
    expect(count('Position not available')).toBe(1)
    const chip = button('Place: Position not available')
    expect(chip.querySelector('.p-button-label')!.className).toContain(DERIVED_CLASS)

    chip.click()
    await settle()

    // Opened, the field says it under the picker instead: still once.
    expect(place()).not.toBeNull()
    expect(count('Position not available')).toBe(1)
    expect(document.getElementById(place()!.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Position not available',
    )
    // Asked once at the opening; opening the field does not ask again.
    expect(locates).toBe(0)
    wrapper!.unmount()
    document.body.innerHTML = ''

    await mountLayout(DialogFieldsPc, expense(), context(), UNAVAILABLE)
    expect(place()!.value).toBe('')
    expect(count('Position not available')).toBe(0)
    expect(count('Locating…')).toBe(0)
  })

  it('"New place here" only on a new expense with a fix', async () => {
    await mountLayout(DialogFieldsPc, newDraft('income', OPENED), context(), ABROAD)
    // An income only offers the places nearby.
    expect(button(nearbyChip('Stamba Café', 40))).toBeTruthy()
    expect(() => button('New place here')).toThrow()
    wrapper!.unmount()
    document.body.innerHTML = ''

    await mountLayout(DialogFieldsPc, expense(), context(), LOCATING)
    expect(pageText()).toContain('Locating…')
    expect(() => button('New place here')).toThrow()
  })
})

// --- through the dialog, with the device's position -----------------------------------------

type Ok = (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void

const PHONE_QUERY = '(max-width: 767.98px)'
/** Rewe Alexanderplatz: a 50 m circle. */
const REWE_ALEX = { latitude: 52.5219, longitude: 13.4132 }
/** About 7 m from the centre of Rewe Alexanderplatz. */
const AT_REWE = { lat: 52.52195, lon: 13.41325 }

describe('PlaceField in the dialog', () => {
  let db: Database
  let pinia: Pinia
  let wrapper: VueWrapper | null = null
  const target = shallowRef<DialogTarget | UrlDialogTarget | null>(null)
  /** Every position request, answered only when a test gives a fix. */
  const positionCalls: { ok: Ok; fail: () => void }[] = []
  let revolut: ShortId
  let groceries: ShortId

  const tag = async (kind: TagKind, name: string, details?: Partial<TagDetailValues>) =>
    (await tagsRepo.create({ kind, name, details: details && { ...noDetails(), ...details } })).id

  /** A phone-wide window when `phone`: only the phone query matches. */
  function stubWidth(phone: boolean) {
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: phone && query === PHONE_QUERY,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
  }

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    stubBrowser()
    positionCalls.length = 0
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (ok: Ok, fail: () => void) => positionCalls.push({ ok, fail }),
      },
    })
    db = await newMigratedDb()
    transactionsRepo = new TransactionsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    settingsRepo = new SettingsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)

    revolut = (
      await accountsRepo.create({
        name: 'Revolut',
        balance: zeroMoney('EUR'),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
    groceries = await tag('category', 'Groceries')
    const reweId = await tag('merchant', 'Rewe', { default_category_id: groceries })
    await tag('location', 'Rewe Alexanderplatz', {
      position: REWE_ALEX,
      merchant_id: reweId,
      radius_metres: 50,
    })
    useLayoutStore().lastAccounts = { from: revolut, to: revolut }
    target.value = null
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    delete (navigator as { geolocation?: unknown }).geolocation
    await db.close()
  })

  function mountDialog() {
    const Host = defineComponent({
      setup: () => () => h(TransactionDialog, { target: target.value, listAccountId: null }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
  }
  async function open(next: DialogTarget | UrlDialogTarget) {
    target.value = next
    await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
    await settle()
  }
  /** The device answers the last position request. */
  async function fixAt(at: { lat: number; lon: number }, accuracy = 8) {
    positionCalls[positionCalls.length - 1]!.ok({
      coords: { latitude: at.lat, longitude: at.lon, accuracy },
    })
    await settle()
  }
  async function typeInto(id: string, text: string) {
    const field = input(id)
    field.focus()
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  async function press(key: string) {
    ;(document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
    )
    await settle()
  }

  it('an income asks for the position only when Place opens', async () => {
    stubWidth(true)
    mountDialog()
    await open({ mode: 'new', kind: 'income' })
    expect(positionCalls).toHaveLength(0)

    button('Add a place').click()
    await settle()

    expect(positionCalls).toHaveLength(1)
    expect(pageText()).toContain('Locating…')
    // Its list stays shut while the position is taken: the chips are on their way.
    expect(input('transaction-place').getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelectorAll('.p-autocomplete-overlay [role=option]')).toHaveLength(0)

    // Inside Rewe Alexanderplatz: offered, "here", and not filled in; no new place.
    await fixAt(AT_REWE)
    expect(button('Rewe Alexanderplatz here')).toBeTruthy()
    expect(input('transaction-place').value).toBe('')
    expect(() => button('New place here')).toThrow()

    // Nothing is stored: the row keeps no position.
    await typeInto('transaction-amount', '50')
    await typeInto('transaction-category', 'gro')
    await press('Enter')
    button('Save').click()
    await settle()
    const [row] = await transactionsRepo.list()
    expect(row!.amount__to).toEqual(moneyAmount(50, 0, 'EUR'))
    expect([row!.location_lat, row!.location_lon, row!.location_id]).toEqual([null, null, null])
  })

  it('TXN-08.13 a new transfer asks for the position only when More fields opens, and only offers the nearby places', async () => {
    stubWidth(true)
    mountDialog()
    await open({ mode: 'new', kind: 'transfer' })
    expect(positionCalls).toHaveLength(0)

    // Pressed: the position is asked for, once.
    button('More fields: merchant, category and place').click()
    await settle()
    expect(positionCalls).toHaveLength(1)

    // Inside Rewe Alexanderplatz: offered as a chip, nothing filled in, no new place.
    await fixAt(AT_REWE)
    expect(button('Rewe Alexanderplatz here')).toBeTruthy()
    expect(input('transaction-place').value).toBe('')
    expect(() => button('New place here')).toThrow()

    // Switching to an expense in the same dialog does not ask a second time.
    target.value = { mode: 'new', kind: 'expense' }
    await settle()
    expect(positionCalls).toHaveLength(1)
  })

  it("TXN-08.13 an expense's request for the position is not repeated by a switch to a transfer", async () => {
    stubWidth(true)
    mountDialog()
    await open({ mode: 'new', kind: 'expense' })
    expect(positionCalls).toHaveLength(1)
    target.value = { mode: 'new', kind: 'transfer' }
    await settle()
    // Asked once for the expense; the transfer's closed fields ask for nothing more.
    expect(positionCalls).toHaveLength(1)
    expect(() => button('Rewe Alexanderplatz here')).toThrow()
  })

  it('TXN-08.14 an expense with a place from the position, switched to a transfer, leaves More fields closed and saves no place', async () => {
    stubWidth(false)
    mountDialog()
    await open({ mode: 'new', kind: 'expense' })
    await fixAt(AT_REWE)
    expect(input('transaction-place').value).toBe('Rewe Alexanderplatz')

    target.value = { mode: 'new', kind: 'transfer' }
    await settle()
    expect(input('transaction-place')).toBeNull()
    expect(button('More fields: merchant, category and place')).toBeTruthy()

    await typeInto('transaction-amount', '50')
    await settle()
    button('Save').click()
    await settle()
    const rows = await transactionsRepo.list()
    expect(rows.length === 0 || rows[0]!.location_id === null).toBe(true)
    expect(rows.every((r) => r.location_lat === null && r.location_lon === null)).toBe(true)
  })

  it('ACCT-07.17 a dialog opened on Correction asks for no position until Expense is chosen', async () => {
    stubWidth(true)
    mountDialog()
    target.value = { mode: 'new', kind: 'correction' }
    await vi.waitFor(() => expect(input('correction-amount')).not.toBeNull())
    await settle()
    expect(positionCalls).toHaveLength(0)

    target.value = { mode: 'new', kind: 'expense' }
    await settle()
    expect(positionCalls).toHaveLength(1)
  })

  it('TXN-08.11 an income still asks for the position only when Place gets the focus', async () => {
    stubWidth(false)
    mountDialog()
    await open({ mode: 'new', kind: 'income' })
    expect(positionCalls).toHaveLength(0)
    input('transaction-place').focus()
    await settle()
    expect(positionCalls).toHaveLength(1)
  })

  it('on the PC an income asks once the Place field takes the focus; an edit never asks', async () => {
    stubWidth(false)
    mountDialog()
    await open({ mode: 'new', kind: 'income' })
    expect(positionCalls).toHaveLength(0)

    input('transaction-place').focus()
    await settle()
    expect(positionCalls).toHaveLength(1)

    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: null,
      amount__from: moneyAmount(500, 2, 'EUR'),
      amount__to: moneyAmount(500, 2, 'EUR'),
      transaction_at: OPENED,
      date_override: null,
      tags: [],
      categories: [
        {
          category_id: groceries,
          amount__from: moneyAmount(500, 2, 'EUR'),
          amount__to: moneyAmount(500, 2, 'EUR'),
        },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    await open({ mode: 'edit', id: saved.id })
    input('transaction-place').focus()
    await settle()
    expect(positionCalls).toHaveLength(1)
  })
})
