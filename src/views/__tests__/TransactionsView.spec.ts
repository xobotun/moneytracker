import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import DatePicker from 'primevue/datepicker'
import Popover from 'primevue/popover'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { Database } from '@/db/Database'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { CURRENCY_FORMAT_SEED, DEFAULT_FORMAT_CURRENCY } from '@/db/migrations/005_currency_formats'
import type { ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import { newId } from '@/db/uuid'
import { primeIcon } from '@/icons/sets'
import { formatMoney } from '@/format/currency'
import { useAccountsStore } from '@/stores/accounts'
import { formatShortDate } from '@/format/date'
import { addDays, todayLocal } from '@/money/dates'
import { dayIn } from '@/test-utils/zones'
import { RateService } from '@/money/rateService'
import { PAGE_BAR } from '@/components/pageBar'
import { ref } from 'vue'
import { LayoutKeys } from '@/stores/layout-types'
import { useLayoutStore } from '@/stores/layout'
import { button, pageText, stubBrowser, tick } from '@/components/tags/__tests__/dom'
import { GRID_CLASS } from '@/components/transactions/columns'
import TransactionFilterChips from '@/components/transactions/TransactionFilterChips.vue'
import TransactionFilterPanel from '@/components/transactions/TransactionFilterPanel.vue'
import TransactionItem from '@/components/transactions/TransactionItem.vue'
import { FUTURE_HEADER_BG } from '@/components/transactions/rowShared'
import TransactionsView from '../TransactionsView.vue'
import { afterFirstPage } from '@/startupWork'
import { readAgainAfterSync } from '@/syncRefresh'

// Real stores and repositories over an in-memory database; only the
// module-level repository registry is replaced.
let transactionsRepo: TransactionsRepository
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
let appliedRepo: AppliedRatesRepository
let rateService: RateService
let correctionsRepo: BalanceCorrectionsRepository
vi.mock('@/db/init', () => ({
  getBalanceCorrectionsRepository: () => correctionsRepo,
  getTransactionsRepository: () => transactionsRepo,
  getAccountsRepository: () => accountsRepo,
  getAccountGroupingsRepository: () => groupingsRepo,
  getTagsRepository: () => tagsRepo,
  getTagDetailsRepository: () => detailsRepo,
  getSettingsRepository: () => settingsRepo,
  getAppliedRatesRepository: () => appliedRepo,
  getRateService: () => rateService,
}))

// jsdom has no layout: the opening scroll is checked by the call it makes.
const scrolls: { element: Element; options: unknown }[] = []
/** Plays where a scrollIntoView call moves the scroller, in a test that lays the list out (`layOutList`). */
let scrollPlay: ((element: Element) => void) | null = null
/** Undoes the layout a test played; run after each test. */
let undoLayout: (() => void) | null = null
// jsdom has no IntersectionObserver: `scrollToEnd` plays the browser telling
// every observer that its targets came into view.
const observers: FakeObserver[] = []
class FakeObserver {
  targets: Element[] = []
  constructor(
    private callback: IntersectionObserverCallback,
    public options?: IntersectionObserverInit,
  ) {
    observers.push(this)
  }
  observe(target: Element) {
    this.targets.push(target)
  }
  unobserve(target: Element) {
    this.targets = this.targets.filter((t) => t !== target)
  }
  disconnect() {
    this.targets = []
  }
  /** Plays the browser reporting the targets (or only `only`) in view. */
  fire(only?: Element) {
    const entries = this.targets
      .filter((target) => only === undefined || target === only)
      .map((target) => ({ target, isIntersecting: true }))
    if (entries.length > 0) {
      this.callback(entries as unknown as IntersectionObserverEntry[], this as never)
    }
  }
  /** Plays a report the browser queued for `target` before it was unwatched (it may be gone). */
  report(target: Element) {
    const entries = [{ target, isIntersecting: true }]
    this.callback(entries as unknown as IntersectionObserverEntry[], this as never)
  }
}

/**
 * The clock of the whole file, frozen: "today" is read from it once, here, and the app reads the
 * same day later. On the wall clock the two reads straddled midnight in a zone ahead of UTC
 * (Pacific/Kiritimati) and the run's rows landed a day off.
 */
const FILE_NOW = new Date('2026-11-14T12:00:00Z')
vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
vi.setSystemTime(FILE_NOW)
const today = todayLocal()

describe('TransactionsView', () => {
  let db: Database
  let pinia: Pinia
  let router: Router
  let wrapper: VueWrapper | null = null

  beforeAll(() => {
    stubBrowser()
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
      scrolls.push({ element: this, options })
      scrollPlay?.(this)
    } as Element['scrollIntoView']
  })

  afterAll(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  beforeEach(async () => {
    scrolls.length = 0
    observers.length = 0
    pinia = createPinia()
    setActivePinia(pinia)
    db = await newMigratedDb()
    transactionsRepo = new TransactionsRepository(db)
    correctionsRepo = new BalanceCorrectionsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    settingsRepo = new SettingsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)
    // No providers: nothing is downloaded, the stored rates are what there is.
    rateService = new RateService({
      exchangeRates: new ExchangeRatesRepository(db),
      appliedRates: appliedRepo,
      providers: [],
      today: () => today,
    })
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/transactions', component: TransactionsView },
        { path: '/settings', component: { template: '<div />' } },
      ],
    })
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    undoLayout?.()
    undoLayout = null
    document.body.innerHTML = ''
    await db.close()
  })

  // Several queries run one after another (stores, the list, the rest of a
  // day, the rates): give them time.
  async function settle() {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 0))
    }
  }

  async function mountView(
    query = '',
    attachTo: Element = document.body,
    provide: Record<symbol, unknown> = {},
  ) {
    await router.push(`/transactions${query}`)
    await router.isReady()
    wrapper = mount(TransactionsView, {
      attachTo,
      global: { plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]], provide },
    })
    await settle()
    return wrapper
  }

  const account = async (name: string, currency: string) =>
    (
      await accountsRepo.create({
        name,
        balance: moneyAmount(0, 2, currency),
        tags: [],
        colour: '#336699',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id

  const tag = async (name: string, kind: TagKind = 'category') =>
    (await tagsRepo.create({ kind, name })).id

  /** A transaction of `cents` in the account's currency at 12:00 UTC on `day`: an expense, or an income with `income`. */
  async function add(
    accountId: ShortId,
    currency: string,
    day: string,
    cents: number,
    category: ShortId,
    over: Partial<TransactionCreateInput> & { income?: boolean } = {},
  ) {
    const { income = false, ...rest } = over
    const amount = moneyAmount(cents, 2, currency)
    return transactionsRepo.create({
      account_id__from: income ? null : accountId,
      account_id__to: income ? accountId : null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment(`${day}T12:00:00.000+00:00`, 'UTC'),
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
      ...rest,
    })
  }

  const shownDays = () =>
    [...document.querySelectorAll<HTMLElement>('section[data-day]')].map((s) => s.dataset.day)
  const titles = () =>
    [...document.querySelectorAll('[data-title]')].map((n) => n.textContent?.trim())
  const query = () => router.currentRoute.value.query

  /** The layout's scroller, which the page finds as its closest <main>. */
  function scroller(): HTMLElement {
    const main = document.createElement('main')
    main.tabIndex = -1
    document.body.append(main)
    return main
  }

  // Final review I3: the budgets' startup load read every transaction ahead of the list's first
  // page. It now starts after the page the app opened on has shown its content.
  it("holds the startup's background work until its first rows are on screen", async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'today' })
    // The first page's read waits until the test lets it go.
    let open!: () => void
    const gate = new Promise<void>((resolve) => (open = resolve))
    const listPage = transactionsRepo.listPage.bind(transactionsRepo)
    vi.spyOn(transactionsRepo, 'listPage').mockImplementation(async (...args) => {
      await gate
      return listPage(...args)
    })
    let shownWhenStarted: (string | undefined)[] | null = null
    await router.push('/transactions')
    await router.isReady()
    wrapper = mount(TransactionsView, {
      attachTo: document.body,
      global: { plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    void afterFirstPage(router).then(() => (shownWhenStarted = titles()))
    await settle()
    expect(shownWhenStarted).toBeNull()
    open()
    await settle()
    expect(shownWhenStarted).toEqual(['today'])
  })

  it('TXLIST-17.4 an open Transactions page shows a row a sync merged in', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'before' })
    await mountView()
    expect(titles()).toEqual(['before'])

    // A sync merges a row into the database behind the open page.
    await add(eur, 'EUR', today, 300, food, { description__user: 'merged in' })
    await settle()
    expect(titles()).toEqual(['before'])
    await readAgainAfterSync()
    await settle()

    expect(titles()).toHaveLength(2)
    expect(titles()).toContain('merged in')
    warn.mockRestore()
  })

  it('TXLIST-17.4 TXLIST-09.10 a tag merged or deleted, or an account deleted, by a sync leaves the open filter put right: the live tag in the chip and the address, the rows shown', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const eur = await account('Revolut EUR', 'EUR')
    const kaspi = await account('Kaspi KZT', 'KZT')
    const food = await tag('Food')
    const groceries = await tag('Groceries')
    const shop = await tag('Shop', 'merchant')
    await add(eur, 'EUR', today, 200, food, { description__user: 'crisps' })
    await mountView(`?category=${food}&merchant=${shop}&account=${eur},${kaspi}`)
    expect(button('Remove filter Category: Food')).toBeTruthy()
    expect(button('Remove filter Merchant: Shop')).toBeTruthy()
    expect(button('Remove filter Account: Kaspi KZT')).toBeTruthy()

    // Another device merges Food into Groceries, deletes the merchant and the Kaspi account; a sync merges them here.
    await tagsRepo.merge(food, groceries)
    await tagsRepo.softDelete(shop)
    await accountsRepo.softDelete(kaspi)
    await readAgainAfterSync()
    await settle()

    expect(button('Remove filter Category: Groceries')).toBeTruthy()
    expect(document.querySelector('[aria-label="Remove filter Merchant: Shop"]')).toBeNull()
    expect(
      [...document.querySelectorAll('button[aria-label^="Remove filter"]')].map((b) =>
        b.getAttribute('aria-label'),
      ),
    ).toEqual(['Remove filter Account: Revolut EUR', 'Remove filter Category: Groceries'])
    expect(query()).toEqual({ account: eur, category: groceries })
    expect(titles()).toEqual(['crisps'])
    warn.mockRestore()
  })

  it('TXLIST-17.4 a merge announced while the page is not open shows on the next visit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'before' })
    // The page is not mounted: the merge lands, the stores read again.
    await add(eur, 'EUR', today, 300, food, { description__user: 'merged in' })
    await readAgainAfterSync()

    await mountView()

    expect(titles()).toHaveLength(2)
    expect(titles()).toContain('merged in')
    warn.mockRestore()
  })

  it('TXLIST-17.4 two merges in quick succession leave the last rows shown', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'before' })
    await mountView()

    await add(eur, 'EUR', today, 300, food, { description__user: 'first merge' })
    const firstRead = readAgainAfterSync()
    await add(eur, 'EUR', today, 400, food, { description__user: 'second merge' })
    const secondRead = readAgainAfterSync()
    await Promise.all([firstRead, secondRead])
    await settle()

    expect(titles()).toHaveLength(3)
    expect(titles()).toContain('second merge')
    warn.mockRestore()
  })

  it("opens with today's day at the top and future days above", async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, -1), 300, food, { description__user: 'yesterday' })
    await add(eur, 'EUR', today, 200, food, { description__user: 'today' })
    await add(eur, 'EUR', addDays(today, 2), 100, food, { description__user: 'ahead' })
    // jsdom has no layout: the pinned toolbar says how high it is.
    const height = vi
      .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
      .mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute('data-pinned') ? 101 : 0
      })
    // The Later rows left unfolded on this device (they start folded: see the Later bar tests).
    useLayoutStore(pinia).transactionsLaterOpen = true

    await mountView()
    height.mockRestore()

    expect(shownDays()).toEqual([addDays(today, 2), today, addDays(today, -1)])
    const todaySection = document.querySelector<HTMLElement>(`section[data-day="${today}"]`)
    expect(scrolls[scrolls.length - 1]).toEqual({
      element: todaySection,
      options: { block: 'start', behavior: 'instant' },
    })
    expect(scrolls.some((s) => JSON.stringify(s.options).includes('smooth'))).toBe(false)
    // The toolbar stays pinned over the list; today's header lands right under it.
    const toolbar = document.querySelector('input[type=search]')!.closest('[data-pinned]')!
    expect([...toolbar.classList]).toEqual(expect.arrayContaining(['sticky', 'top-0', 'z-10']))
    expect(toolbar.contains(button('Filter'))).toBe(true)
    expect(todaySection!.style.scrollMarginTop).toBe('101px')
    // Marked for main.css: what Tab reaches below it scrolls clear of it (usePinnedHeader).
    expect(toolbar.hasAttribute('data-pinned')).toBe(true)
  })

  it('renders its rows through the shared row', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, -1), 300, food)
    await add(eur, 'EUR', today, 200, food)
    await add(eur, 'EUR', today, 100, food)

    const page = await mountView()

    const rows = document.querySelectorAll('li[data-id]')
    expect(rows).toHaveLength(3)
    expect(page.findAllComponents(TransactionItem)).toHaveLength(rows.length)
  })

  it('renders the shared filter', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    await add(eur, 'EUR', today, 100, await tag('Food'))

    const page = await mountView(`?account=${eur}`)

    expect(page.findAllComponents(TransactionFilterPanel)).toHaveLength(1)
    expect(page.findAllComponents(TransactionFilterChips)).toHaveLength(1)
    expect(button('Filter, 1 active')).toBeDefined()
    expect(button('Remove filter Account: Revolut EUR')).toBeDefined()
  })

  it('pins the page title with the toolbar', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    await add(eur, 'EUR', today, 100, await tag('Food'))
    await mountView()

    const pinned = document.querySelector('[data-pinned]')!
    const h1 = pinned.querySelector('h1')!
    expect(h1.textContent).toBe('Transactions')
    expect(h1.classList).not.toContain('sr-only')
    expect(pinned.contains(document.querySelector('input[type=search]'))).toBe(true)
    expect(pinned.contains(button('Filter'))).toBe(true)
    expect(pinned.contains(button('Hide amounts'))).toBe(true)
  })

  it('pins the column labels and switches them with one account', async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    await add(kaspi, 'KZT', today, 100, await tag('Food'), { description__user: 'lunch' })
    const classesOf = (el: Element) => [...el.classList]
    await mountView()

    let labels = document.querySelector('[data-pinned] [data-column-labels]')!
    expect(labels.textContent).toContain('From account')
    expect(labels.textContent).toContain('Paid')
    expect(labels.textContent).not.toContain('Balance')
    for (const c of GRID_CLASS.full.split(' ')) expect(classesOf(labels)).toContain(c)
    expect(
      document.querySelector('[data-title]')!.closest('[data-row-content]')!.className,
    ).toContain(GRID_CLASS.full)
    expect(labels.className).toContain(GRID_CLASS.full)

    wrapper!.unmount()
    wrapper = null
    await mountView(`?account=${kaspi}`)
    labels = document.querySelector('[data-pinned] [data-column-labels]')!
    expect(labels.textContent).toContain('Balance')
    expect(labels.className).toContain(GRID_CLASS['full-balance'])
    expect(
      document.querySelector('[data-title]')!.closest('[data-row-content]')!.className,
    ).toContain(GRID_CLASS['full-balance'])
  })

  it("heads one account's statement on the PC", async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    await add(kaspi, 'KZT', today, 100, await tag('Food'), { description__user: 'lunch' })
    await mountView(`?account=${kaspi}`)
    const balance = useAccountsStore(pinia).accounts.find((a) => a.id === kaspi)!.balance
    const head = document.querySelector('[data-pinned] [data-statement-header]')!
    expect(head).not.toBeNull()
    expect(head.classList.contains('hidden')).toBe(true)
    expect(head.classList.contains('md:flex')).toBe(true)
    expect(head.querySelector('h2')!.textContent).toBe('Kaspi KZT')
    expect(head.textContent).toContain(
      'Statement · rows on the day they happened · balance after each row',
    )
    expect(head.textContent).toContain('balance now')
    expect(head.textContent).toContain(formatMoney(balance))

    wrapper!.unmount()
    wrapper = null
    await mountView()
    expect(document.querySelector('[data-statement-header]')).toBeNull()
  })

  it('puts the actions in the top bar on a phone with the nav at the top', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    await add(eur, 'EUR', today, 100, await tag('Food'))
    const target = document.createElement('span')
    target.id = 'page-actions'
    document.body.append(target)
    const inBar = ref(true)
    await mountView('', document.body, {
      [PAGE_BAR as symbol]: { inBar, titleHidden: ref(false) },
    })

    const search = document.querySelector('input[type=search]')!
    for (const el of [search, button('Filter'), button('Hide amounts')]) {
      expect(target.contains(el)).toBe(true)
    }
    expect(document.querySelector('h1')!.classList).toContain('sr-only')

    inBar.value = false
    await settle()
    const pinned = document.querySelector('[data-pinned]')!
    for (const el of [button('Filter'), button('Hide amounts')]) {
      expect(pinned.contains(el)).toBe(true)
    }
    expect(document.querySelector('input[type=search]')).toBe(search)
    expect(pinned.contains(search)).toBe(true)
  })

  it('flips Hide amounts from the page and keeps it on this device', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    await add(eur, 'EUR', today, 100, await tag('Food'))
    await mountView()
    const HIDDEN = 'button[aria-label="Amount hidden, show it"]'
    const toggle = button('Hide amounts')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(document.querySelector(HIDDEN)).toBeNull()

    toggle.focus()
    toggle.click()
    await settle()
    expect(button('Hide amounts')).toBe(toggle)
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector(HIDDEN)).not.toBeNull()
    expect(await settingsRepo.get(LayoutKeys.hideAmounts)).toBe(true)
    expect(document.activeElement).toBe(toggle)

    // A failed save puts it back and says so.
    vi.spyOn(settingsRepo, 'set').mockRejectedValueOnce(new Error('disk full'))
    toggle.click()
    await settle()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(pageText()).toContain('Could not change Hide amounts on this device.')
    expect(pageText()).toContain('disk full')
  })

  it('starts at the nearest earlier day when today has no transactions', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, -3), 300, food)
    await add(eur, 'EUR', addDays(today, 1), 100, food)
    useLayoutStore(pinia).transactionsLaterOpen = true

    await mountView()

    expect(shownDays()).toEqual([addDays(today, 1), addDays(today, -3)])
    expect(scrolls[scrolls.length - 1]?.element).toBe(
      document.querySelector(`section[data-day="${addDays(today, -3)}"]`),
    )
  })

  /** The Later bar: the one button that unfolds the rows after today. */
  const laterBar = () =>
    document.querySelector<HTMLButtonElement>('button[aria-controls="transactions-later"]')
  const barText = () => laterBar()?.textContent?.replace(/\s+/g, ' ').trim()
  /** The opening scrolls: a day brought to the top (the Selects scroll their options too). */
  const openingScrolls = () => scrolls.filter((s) => s.element.matches('section[data-day]'))
  const daySection = (day: string) => document.querySelector(`section[data-day="${day}"]`)

  /** How much an error message above the list pushes it down, in placeBar's play. */
  const MESSAGE_HEIGHT = 60
  /**
   * jsdom has no layout: plays the bar's box. It lies `shift` px further down the
   * page while the Later rows are unfolded (as the browser's own scroll
   * anchoring can make it), MESSAGE_HEIGHT px further while an error message
   * (role=alert) shows above the list, and moves up the screen as `main` scrolls down.
   */
  function placeBar(bar: HTMLElement, main: HTMLElement, top: number, shift: number) {
    main.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
    bar.getBoundingClientRect = () =>
      ({
        top:
          top +
          (document.getElementById('transactions-later') ? shift : 0) +
          (document.querySelector('[role=alert]') ? MESSAGE_HEIGHT : 0) -
          main.scrollTop,
      }) as DOMRect
  }

  it('TZ-04.2 folds the rows after today into a Later bar and opens at the top', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, -1), 300, food, { description__user: 'yesterday' })
    await add(eur, 'EUR', today, 200, food, { description__user: 'today' })
    await add(eur, 'EUR', addDays(today, 2), 100, food, { description__user: 'ahead' })
    // The scroller may still hold another page's offset.
    const main = scroller()
    main.scrollTop = 500

    await mountView('', main)

    expect(shownDays()).toEqual([today, addDays(today, -1)])
    expect(titles()).toEqual(['today', 'yesterday'])
    const bar = laterBar()!
    expect(barText()).toContain('Future transactions · 1')
    expect(barText()).not.toContain('entr')
    // One day: that day, not a range.
    expect(barText()).toContain(formatShortDate(addDays(today, 2), today))
    expect(barText()).not.toContain('–')
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById('transactions-later')).toBeNull()
    // Above the first day, with the bar and today right under the pinned area.
    expect(bar.compareDocumentPosition(daySection(today)!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(main.scrollTop).toBe(0)
    expect(openingScrolls()).toEqual([])
  })

  it("TZ-04.1 'today' is the device's date, not UTC's: its day is Today, the day after sits under Later", async () => {
    // Half past eleven in the evening in UTC: past midnight in the zones ahead of it (Berlin,
    // Tbilisi, Kiritimati), still the same evening in the zones behind (New York, Pago Pago). The
    // device's date comes from the run's own zone, whichever it is.
    const at = new Date('2026-11-14T23:30:00Z')
    const device = dayIn(undefined, at)
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(device, -1), 300, food)
    await add(eur, 'EUR', device, 200, food)
    await add(eur, 'EUR', addDays(device, 1), 100, food)
    try {
      vi.setSystemTime(at)
      await mountView('', scroller())
      expect(shownDays()).toEqual([device, addDays(device, -1)])
      expect(daySection(device)!.textContent).toContain('Today')
      expect(daySection(addDays(device, -1))!.textContent).toContain('Yesterday')
      expect(barText()).toContain('Future transactions · 1')
      expect(barText()).toContain(formatShortDate(addDays(device, 1), device))
    } finally {
      vi.setSystemTime(FILE_NOW)
    }
  })

  it('TZ-04.2 unfolds and folds the Later rows in place, keeping the focus', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, -1), 300, food)
    await add(eur, 'EUR', today, 200, food)
    await add(eur, 'EUR', addDays(today, 2), 100, food)
    await add(eur, 'EUR', addDays(today, 5), 100, food)
    const main = scroller()
    await mountView('', main)
    const bar = laterBar()!
    // The days the bar holds, first to last.
    expect(barText()).toContain('Future transactions · 2')
    expect(barText()).toContain(
      `${formatShortDate(addDays(today, 2), today)} – ${formatShortDate(addDays(today, 5), today)}`,
    )
    expect(barText()).not.toContain('after today')
    main.scrollTop = 30
    placeBar(bar, main, 150, 280)
    expect(bar.getBoundingClientRect().top).toBe(120)

    // jsdom's click() does not focus the button, as a real click would.
    bar.focus()
    bar.click()
    await settle()
    expect(shownDays()).toEqual([addDays(today, 5), addDays(today, 2), today, addDays(today, -1)])
    const later = document.getElementById('transactions-later')!
    expect(later.contains(daySection(addDays(today, 2)))).toBe(true)
    expect(later.contains(daySection(today))).toBe(false)
    expect(laterBar()).toBe(bar)
    expect(bar.getAttribute('aria-expanded')).toBe('true')
    expect(barText()).toContain('Future transactions · 2')
    expect(barText()).not.toContain('after today')
    expect(barText()).toContain('Fold')
    expect(await settingsRepo.get(LayoutKeys.transactionsLaterOpen)).toBe(true)
    expect(document.activeElement).toBe(bar)
    // The bar stays where it was on screen, the rows unfolded under it; no jump to today.
    expect(bar.getBoundingClientRect().top).toBe(120)
    expect(openingScrolls()).toEqual([])

    bar.click()
    await settle()
    expect(shownDays()).toEqual([today, addDays(today, -1)])
    expect(document.getElementById('transactions-later')).toBeNull()
    expect(laterBar()).toBe(bar)
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    expect(barText()).not.toContain('Fold')
    expect(await settingsRepo.get(LayoutKeys.transactionsLaterOpen)).toBe(false)
    expect(document.activeElement).toBe(bar)
    expect(bar.getBoundingClientRect().top).toBe(120)
    expect(main.scrollTop).toBe(30)
    expect(openingScrolls()).toEqual([])
  })

  it('puts the bar and the future days on one background, down to Today', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, -1), 300, food)
    await add(eur, 'EUR', today, 200, food)
    await add(eur, 'EUR', addDays(today, 2), 100, food)
    await add(eur, 'EUR', addDays(today, 5), 100, food)
    await mountView('', scroller())

    // Folded: only the bar sits on it.
    const block = () => document.querySelector<HTMLElement>('[data-future-block]')!
    expect(block().classList.contains('bg-(--p-button-outlined-secondary-hover-background)')).toBe(
      true,
    )
    expect(block().contains(laterBar())).toBe(true)
    expect(block().querySelector('section[data-day]')).toBeNull()
    expect(block().contains(daySection(today))).toBe(false)

    laterBar()!.click()
    await settle()
    // Unfolded: the bar and every future day, with its header, down to (not including) Today.
    expect(block().contains(laterBar())).toBe(true)
    for (const d of [addDays(today, 2), addDays(today, 5)]) {
      expect(block().contains(daySection(d))).toBe(true)
      expect(daySection(d)!.querySelector('[data-day-header]')!.className).toContain(
        FUTURE_HEADER_BG,
      )
    }
    for (const d of [today, addDays(today, -1)]) {
      expect(block().contains(daySection(d))).toBe(false)
      expect(daySection(d)!.querySelector('[data-day-header]')!.className).not.toContain(
        FUTURE_HEADER_BG,
      )
    }
    // Its hover stays visible on the block's own background.
    expect(laterBar()!.className).toContain('hover:border-gray-400!')
  })

  it('opens at today with the Later rows above when they were left open', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, -1), 300, food)
    await add(eur, 'EUR', today, 200, food)
    await add(eur, 'EUR', addDays(today, 2), 100, food)
    await settingsRepo.set(LayoutKeys.transactionsLaterOpen, true)
    await useLayoutStore(pinia).hydrate()

    await mountView('', scroller())

    expect(shownDays()).toEqual([addDays(today, 2), today, addDays(today, -1)])
    expect(laterBar()!.getAttribute('aria-expanded')).toBe('true')
    expect(
      document.getElementById('transactions-later')!.contains(daySection(addDays(today, 2))),
    ).toBe(true)
    expect(openingScrolls()).toEqual([
      { element: daySection(today), options: { block: 'start', behavior: 'instant' } },
    ])
  })

  it('shows no Later bar without rows after today, nor above a jump until the list reaches today', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food)
    await mountView()
    expect(shownDays()).toEqual([today])
    expect(laterBar()).toBeNull()

    // After a jump the days above it load a page at a time: the bar waits above them.
    await bulkRows(eur, [
      addDays(today, 2),
      ...Array.from({ length: 60 }, (_, i) => addDays(today, -1 - i)),
    ])
    await router.replace({ query: { at: addDays(today, -55) } })
    await settle()
    expect(shownDays()[0]).toBe(addDays(today, -5))
    expect(laterBar()).toBeNull()
    fireTop()
    await settle()
    expect(shownDays()[0]).toBe(today)
    expect(barText()).toContain('Future transactions · 1')

    button('Back to today').click()
    await settle()
    expect(query()).toEqual({})
    expect(barText()).toContain('Future transactions · 1')
  })

  it('keeps the bar as it was when the device cannot keep the choice', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food)
    await add(eur, 'EUR', addDays(today, 2), 100, food)
    const main = scroller()
    await mountView('', main)
    const bar = laterBar()!
    main.scrollTop = 30
    placeBar(bar, main, 150, 280)

    vi.spyOn(settingsRepo, 'set').mockRejectedValueOnce(new Error('disk full'))
    bar.focus()
    bar.click()
    await settle()
    expect(shownDays()).toEqual([today])
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    expect(useLayoutStore(pinia).transactionsLaterOpen).toBe(false)
    expect(pageText()).toContain(
      'Could not keep the future transactions open on this device. disk full',
    )
    expect(document.activeElement).toBe(bar)
    // Unfolded and folded again, the list is back where it was. The message above it
    // then pushes it down and stays in view: no scroll takes it under the pinned area.
    expect(main.scrollTop).toBe(30)
    expect(bar.getBoundingClientRect().top).toBe(120 + MESSAGE_HEIGHT)

    // The next try works, and the error goes.
    bar.click()
    await settle()
    expect(bar.getAttribute('aria-expanded')).toBe('true')
    expect(pageText()).not.toContain('Could not keep the future transactions')

    // Folding fails too: the rows stay unfolded, and the message says what could not be kept.
    vi.spyOn(settingsRepo, 'set').mockRejectedValueOnce(new Error('disk full'))
    bar.click()
    await settle()
    expect(bar.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById('transactions-later')).not.toBeNull()
    expect(useLayoutStore(pinia).transactionsLaterOpen).toBe(true)
    expect(pageText()).toContain(
      'Could not keep the future transactions folded on this device. disk full',
    )
    expect(document.activeElement).toBe(bar)
  })

  it('hands the focus to the page when the bar goes while it has it', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food)
    await add(eur, 'EUR', addDays(today, 1), 100, food)
    const main = scroller()
    await mountView('', main)
    const bar = laterBar()!
    bar.focus()

    // The next day comes with the page open (shown again, or past midnight): its row is
    // today's now, nothing lies after today, and the bar goes. Only the clock is played.
    try {
      vi.setSystemTime(new Date(`${addDays(today, 1)}T12:00:00`))
      document.dispatchEvent(new Event('visibilitychange'))
      await settle()
    } finally {
      vi.setSystemTime(FILE_NOW)
    }
    expect(shownDays()).toEqual([addDays(today, 1), today])
    expect(laterBar()).toBeNull()
    // Left to the browser the focus would drop to <body>.
    expect(document.activeElement).toBe(main)
  })

  it('keeps filters in the URL', async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    const revolut = await account('Revolut EUR', 'EUR')
    const groceries = await tag('Groceries')
    const rent = await tag('Rent')
    await add(kaspi, 'KZT', addDays(today, -1), 1250000, groceries, {
      description__user: 'weekly shop',
    })
    await add(kaspi, 'KZT', addDays(today, -2), 9000000, rent, { description__user: 'flat' })
    await add(revolut, 'EUR', today, 210, groceries, { description__user: 'milk' })

    await mountView(`?account=${kaspi}&category=${groceries}`)

    expect(titles()).toEqual(['weekly shop'])
    expect(button('Remove filter Account: Kaspi KZT')).toBeTruthy()
    expect(button('Remove filter Category: Groceries')).toBeTruthy()
    expect(button('Filter, 2 active')).toBeTruthy()

    button('Remove filter Account: Kaspi KZT').click()
    await settle()
    expect(query()).toEqual({ category: groceries })
    expect(titles()).toEqual(['milk', 'weekly shop'])

    // The search box writes `q` after a pause in typing.
    const search = document.querySelector<HTMLInputElement>('input[type=search]')!
    search.value = 'MILK'
    search.dispatchEvent(new Event('input'))
    await new Promise((r) => setTimeout(r, 300))
    await settle()
    expect(query()).toEqual({ category: groceries, q: 'MILK' })
    expect(titles()).toEqual(['milk'])

    // The Filter panel: an account.
    button('Filter, 1 active').click()
    await settle()
    await tick('transactions-filter-account', 'Revolut EUR')
    await settle()
    expect(query()).toEqual({ category: groceries, q: 'MILK', account: revolut })
    expect(titles()).toEqual(['milk'])
  })

  it('shows the import chip and clears it', async () => {
    const revolut = await account('Revolut EUR', 'EUR')
    const groceries = await tag('Groceries')
    const stamp = '2026-11-28T11:00:00.000Z'
    const imported = await add(revolut, 'EUR', addDays(today, -1), 1250, groceries, {
      description__user: 'from the bank',
    })
    await add(revolut, 'EUR', addDays(today, -2), 900, groceries, { description__user: 'typed' })
    await db.run(
      `INSERT INTO import_lines (id, source, account_id, line_key, occurrence, line_at_utc, state,
         transaction_id, text_match, kind, raw, created_at_utc, updated_at_utc)
       VALUES ('00000000-0000-7000-8000-000000000001', 'revolut-csv', ?, 'k', 1, ?, 'imported',
         ?, 'x', 'card_payment', '{}', ?, ?)`,
      [revolut, stamp, imported.id, stamp, stamp],
    )

    await mountView(`?imported=${stamp}`)
    expect(titles()).toEqual(['from the bank'])
    const chip = document.querySelector<HTMLButtonElement>(
      '[aria-label^="Remove filter From the import of"]',
    )
    expect(chip).toBeTruthy()
    expect(chip!.textContent).toContain('From the import of')

    chip!.click()
    await settle()
    expect(query()).toEqual({})
    expect(titles()).toEqual(['from the bank', 'typed'])
  })

  /** Types `text` into the search box and waits out the pause before it reaches the URL. */
  async function search(text: string) {
    const box = document.querySelector<HTMLInputElement>('input[type=search]')!
    box.value = text
    box.dispatchEvent(new Event('input'))
    await new Promise((r) => setTimeout(r, 300))
    await settle()
  }

  // jsdom has no layout: every row's box is at the top, so the day on screen is the
  // first row's, a day after today — today's position. Read from a past day, a
  // change opens at that day instead (7N, the tests below the jump's).
  it("opens again after every change of the filters made at today's position: at today, or at the top without later days (7N: from a past day it opens at that day)", async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const cash = await account('Cash EUR', 'EUR')
    const food = await tag('Food')
    const fun = await tag('Fun')
    await add(eur, 'EUR', addDays(today, 2), 100, food, { description__user: 'shop ahead' })
    await add(eur, 'EUR', today, 200, food, { description__user: 'shop today' })
    await add(cash, 'EUR', addDays(today, -1), 300, fun, { description__user: 'cinema' })
    await add(eur, 'EUR', addDays(today, -3), 400, food, { description__user: 'shop before' })
    useLayoutStore(pinia).transactionsLaterOpen = true
    const main = scroller()
    await mountView('', main)
    expect(scrolls).toHaveLength(1)
    const atToday = () => ({
      element: document.querySelector(`section[data-day="${today}"]`),
      options: { block: 'start', behavior: 'instant' },
    })

    // The search: one opening scroll for the list it ends with, and the box
    // being typed in keeps the focus (the toolbar it sits in is pinned).
    const box = document.querySelector<HTMLInputElement>('input[type=search]')!
    box.focus()
    main.scrollTop = 700
    await search('shop')
    expect(titles()).toEqual(['shop ahead', 'shop today', 'shop before'])
    expect(scrolls).toHaveLength(2)
    expect(scrolls[1]).toEqual(atToday())
    expect(document.activeElement).toBe(box)

    // The tag, then the account: one each.
    await router.replace({ query: { ...query(), category: food } })
    await settle()
    expect(scrolls).toHaveLength(3)
    await router.replace({ query: { ...query(), account: eur } })
    await settle()
    expect(titles()).toEqual(['shop ahead', 'shop today', 'shop before'])
    expect(scrolls).toHaveLength(4)
    expect(scrolls[3]).toEqual(atToday())
    expect(scrolls.some((s) => JSON.stringify(s.options).includes('smooth'))).toBe(false)

    // A jump to a date: the filters stay; the day it lands on (the nearest
    // earlier one) opens right under the toolbar, the newer days above it.
    main.scrollTop = 700
    await router.replace({ query: { ...query(), at: addDays(today, -1) } })
    await settle()
    expect(shownDays()).toEqual([addDays(today, 2), today, addDays(today, -3)])
    expect(scrolls).toHaveLength(5)
    expect(scrolls[4]).toEqual({
      element: document.querySelector(`section[data-day="${addDays(today, -3)}"]`),
      options: { block: 'start', behavior: 'instant' },
    })

    // Back to today: the list opens at today again.
    button('Back to today').click()
    await settle()
    expect(query()).toEqual({ q: 'shop', category: food, account: eur })
    expect(shownDays()).toEqual([addDays(today, 2), today, addDays(today, -3)])
    expect(scrolls).toHaveLength(6)
    expect(scrolls[5]).toEqual(atToday())

    // Only older matches, the scroller still at the last list's offset (today,
    // below the unfolded later rows): the newest one starts the list at the
    // top, not hidden above the view under the toolbar.
    box.focus()
    main.scrollTop = 700
    await search('before')
    expect(titles()).toEqual(['shop before'])
    expect(main.scrollTop).toBe(0)
    expect(scrolls).toHaveLength(6)
    expect(document.activeElement).toBe(box)
  })

  it('holds the list still while the Filter panel is open and opens it once the panel closes', async () => {
    // The opening scrolls only: the Select scrolls its own options into view too.
    const openings = () => scrolls.filter((s) => s.element.matches('section[data-day]'))
    const eur = await account('Revolut EUR', 'EUR')
    const cash = await account('Cash EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, 2), 100, food, { description__user: 'ahead' })
    await add(eur, 'EUR', today, 200, food, { description__user: 'today' })
    await add(cash, 'EUR', addDays(today, -1), 300, food, { description__user: 'cash' })
    useLayoutStore(pinia).transactionsLaterOpen = true
    const main = scroller()
    await mountView('', main)
    expect(openings()).toHaveLength(1)

    // jsdom runs no transitions (and sees no scroller for PrimeVue to watch):
    // the Popover's show and hide events are played here.
    button('Filter').click()
    await settle()
    const popover = wrapper!.findComponent(Popover)
    popover.vm.$emit('show')
    const accountField = document.getElementById('transactions-filter-account') as HTMLInputElement
    accountField.focus()

    // A pick reloads the list, which does not move — a scroll would close the
    // panel under the field — and neither does the browser (no scroll anchoring
    // when the row of chips appears).
    await tick('transactions-filter-account', 'Revolut EUR')
    await settle()
    expect(query()).toEqual({ account: eur })
    expect(titles()).toEqual(['ahead', 'today'])
    expect(openings()).toHaveLength(1)
    expect(document.querySelector('[role=dialog][aria-label=Filters]')).not.toBeNull()
    expect(main.style.overflowAnchor).toBe('none')

    // Closed with the focus still in it: the Filter button takes the focus,
    // and the list opens at its new position, once.
    // (The panel is still in the DOM here, so the button is found by its popup.)
    const filterButton = () => document.querySelector('button[aria-haspopup=dialog]')
    accountField.focus()
    popover.vm.$emit('hide')
    await settle()
    expect(document.activeElement).toBe(filterButton())
    expect(openings()).toHaveLength(2)
    expect(openings()[1]?.element).toBe(document.querySelector(`section[data-day="${today}"]`))
    expect(main.style.overflowAnchor).toBe('')

    // Opened and closed with no pick: nothing to open, and focus elsewhere stays there.
    popover.vm.$emit('show')
    main.focus()
    popover.vm.$emit('hide')
    await settle()
    expect(openings()).toHaveLength(2)
    expect(document.activeElement).toBe(main)

    // Escape in a field closes the panel (PrimeVue's selects keep Escape to
    // themselves), back to the Filter button. A field's own list, still open
    // after the pick (a multi-select stays open for more), closes first.
    popover.vm.$emit('show')
    accountField.focus()
    const escape = () =>
      accountField.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
      )
    expect(accountField.getAttribute('aria-expanded')).toBe('true')
    escape()
    await settle()
    expect(accountField.getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[role=dialog][aria-label=Filters]')).not.toBeNull()
    escape()
    await settle()
    expect(document.querySelector('[role=dialog][aria-label=Filters]')).toBeNull()
    expect(document.activeElement).toBe(filterButton())
    popover.vm.$emit('hide')

    // The panel gone before it says so, the focus already on <body>: the Filter button takes it.
    button('Filter, 1 active').click()
    await settle()
    popover.vm.$emit('show')
    ;(document.getElementById('transactions-filter-account') as HTMLInputElement).focus()
    ;(popover.vm as unknown as { hide(): void }).hide()
    await settle()
    expect(document.activeElement).toBe(document.body)
    popover.vm.$emit('hide')
    expect(document.activeElement).toBe(filterButton())
  })

  it('TXLIST-09.13 keeps the page as high as it was when the Filter panel opened, until the panel closes', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'today' })
    const main = scroller()
    await mountView('', main)
    const page = () => document.querySelector<HTMLElement>('[data-transactions-page]')!
    // jsdom has no layout: the page says how high it is.
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      return { height: this.hasAttribute('data-transactions-page') ? 4000 : 0 } as DOMRect
    })

    button('Filter').click()
    await settle()
    const popover = wrapper!.findComponent(Popover)
    popover.vm.$emit('show')
    await settle()
    // A pick may shorten the list; the browser would clamp the scroll and close the panel.
    expect(page().style.minHeight).toBe('4000px')
    rect.mockRestore()

    await closePanel()
    expect(page().style.minHeight).toBe('')
  })

  it('gives the scroll anchoring back to <main> when the page goes with the Filter panel open', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'today' })
    const main = scroller()
    await mountView('', main)

    button('Filter').click()
    await settle()
    wrapper!.findComponent(Popover).vm.$emit('show')
    expect(main.style.overflowAnchor).toBe('none')

    // Back, or a link: the panel never reports it closed, and <main> stays for the next page.
    wrapper!.unmount()
    wrapper = null
    expect(main.style.overflowAnchor).toBe('')
    expect(main.getAttribute('style') ?? '').not.toContain('overflow-anchor')
  })

  it('keeps typing and other filter changes made while the first search reads the descriptions', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    const fun = await tag('Fun')
    await add(eur, 'EUR', today, 200, food, { description__user: 'milk' })
    await add(eur, 'EUR', addDays(today, -1), 300, fun, { description__user: 'milkshake' })
    // The first read of the descriptions waits until the test lets it go.
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const descriptions = transactionsRepo.descriptions.bind(transactionsRepo)
    transactionsRepo.descriptions = async () => {
      await gate
      return descriptions()
    }

    await mountView(`?category=${food}`)
    expect(titles()).toEqual(['milk'])

    await search('mil')
    expect(query()).toEqual({ category: food, q: 'mil' })

    // Still reading: remove the tag and type on.
    button('Remove filter Category: Food').click()
    await settle()
    await search('milks')
    expect(query()).toEqual({ q: 'milks' })

    release()
    await settle()
    expect(query()).toEqual({ q: 'milks' })
    expect(document.querySelector<HTMLInputElement>('input[type=search]')!.value).toBe('milks')
    expect(titles()).toEqual(['milkshake'])
  })

  it('replaces a merged tag in the URL with the tag it went into, and drops a deleted or unknown one', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    const snacks = await tag('Snacks')
    await add(eur, 'EUR', today, 200, snacks, { description__user: 'crisps' })
    await tagsRepo.merge(snacks, food)

    // An old link (`tag` named a tag of any kind) to a merged category: its live
    // tag, under its own kind's parameter.
    await mountView(`?tag=${snacks}`)
    expect(query()).toEqual({ category: food })
    expect(button('Remove filter Category: Food')).toBeTruthy()
    expect(titles()).toEqual(['crisps'])

    // Id by id: the merged one leads to a tag already there (one is kept), the
    // unknown ones go, and so does a repeated account.
    wrapper!.unmount()
    wrapper = null
    await mountView(`?category=${food},${snacks},nosuchtag123&account=${eur},nosuchacct12,${eur}`)
    expect(query()).toEqual({ account: eur, category: food })
    expect(
      [...document.querySelectorAll('button[aria-label^="Remove filter"]')].map((b) =>
        b.getAttribute('aria-label'),
      ),
    ).toEqual(['Remove filter Account: Revolut EUR', 'Remove filter Category: Food'])

    wrapper!.unmount()
    wrapper = null
    const gone = await tag('Shop', 'merchant')
    await tagsRepo.softDelete(gone)
    await mountView(`?tag=${gone}&q=crisps`)
    expect(query()).toEqual({ q: 'crisps' })
    expect(document.querySelector('button[aria-label^="Remove filter"]')).toBeNull()

    // Ids no tag or account has: dropped too.
    wrapper!.unmount()
    wrapper = null
    await mountView('?tag=nosuchtag123&account=nosuchacct12')
    expect(query()).toEqual({})
    expect(titles()).toEqual(['crisps'])
  })

  /** A day ('YYYY-MM-DD') as the calendar's DatePicker gives it: a Date at local midnight. */
  const pickerDate = (day: string) => {
    const [y, m, d] = day.split('-').map(Number)
    return new Date(y!, m! - 1, d!)
  }
  /**
   * Picks `day` in Jump to a date's calendar (the `DateInput`'s Pick a date Button, then a day as
   * PrimeVue reports it), in the open Filter panel: the pick closes the panel and moves the list
   * at once.
   */
  const pickDay = async (day: string) => {
    document.querySelector<HTMLButtonElement>('#transactions-filter-date-pick')!.click()
    await settle()
    // jsdom plays no transition: the calendar Popover's show is played (the last Popover).
    wrapper!.findAllComponents(Popover).slice(-1)[0]!.vm.$emit('show')
    await settle()
    const calendars = wrapper!.findAllComponents(DatePicker)
    calendars[calendars.length - 1]!.vm.$emit('update:modelValue', pickerDate(day))
  }
  /** Closes the open Filter panel (jsdom runs no transitions: its hide event is played). */
  async function closePanel() {
    const popover = wrapper!.findComponent(Popover)
    ;(popover.vm as unknown as { hide(): void }).hide()
    popover.vm.$emit('hide')
    await settle()
  }
  /** Picks `day` in Jump to a date: opens the Filter panel, picks, closes it. */
  async function pickInPanel(day: string) {
    button('Filter').click()
    await settle()
    wrapper!.findComponent(Popover).vm.$emit('show')
    await pickDay(day)
    await settle()
    await closePanel()
  }
  /** What the page asks the browser to watch above the list after a jump. */
  const topSentinel = () => document.querySelector<HTMLElement>('[data-sentinel="newer"]')
  /** Plays the browser reporting the top of the list in view. */
  function fireTop() {
    const el = topSentinel()
    if (!el) throw new Error('no top sentinel')
    for (const o of observers) o.fire(el)
  }
  /** One row a day on each of `days`, at 12:00 UTC, straight into the table (checked writes are slow). */
  async function bulkRows(accountId: ShortId, days: string[]) {
    await db.run(
      `INSERT INTO transactions (id, account_id__from, account_id__to,
         amount_value__from, amount_scale__from, amount_currency__from,
         amount_value__to, amount_scale__to, amount_currency__to,
         transaction_at_local, transaction_at_zone, tags, categories,
         created_at_utc, updated_at_utc)
       SELECT json_extract(value, '$.id'), ?, NULL, 100, 2, 'EUR', 100, 2, 'EUR',
              json_extract(value, '$.at'), 'UTC', '[]', '[]',
              '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'
       FROM json_each(?)`,
      [
        accountId,
        JSON.stringify(days.map((day) => ({ id: newId(), at: `${day}T12:00:00.000+00:00` }))),
      ],
    )
  }

  /** The opening scroll that puts `day` right under the pinned area. */
  const openedAt = (day: string) => ({
    element: daySection(day),
    options: { block: 'start', behavior: 'instant' },
  })

  it('jumps to a date: the same list, moved there, with no chip and no filter badge', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const cash = await account('Cash EUR', 'EUR')
    const food = await tag('Food')
    for (const [from, day, description] of [
      [eur, addDays(today, 2), 'ahead'],
      [eur, today, 'today'],
      [eur, addDays(today, -5), 'five days ago'],
      [cash, addDays(today, -8), 'cash'],
      [eur, addDays(today, -10), 'ten days ago'],
    ] as const) {
      await add(from, 'EUR', day, 100, food, { description__user: description })
    }
    useLayoutStore(pinia).transactionsLaterOpen = true
    const main = scroller()
    await mountView(`?account=${eur}`, main)
    expect(openingScrolls()).toEqual([openedAt(today)])

    // Picked in the Filter panel: a jump is one move, not a filter, so the pick
    // closes the panel and the list goes straight to the day — one opening
    // scroll, there, and none to anywhere else first (the list is not put back
    // at the top, nor left at its old offset to wait for the panel to close).
    button('Filter, 1 active').click()
    await settle()
    const popover = wrapper!.findComponent(Popover)
    popover.vm.$emit('show')
    main.scrollTop = 300
    await pickDay(addDays(today, -6))
    await settle()
    expect(document.querySelector('[role=dialog][aria-label=Filters]')).toBeNull()
    expect(query()).toEqual({ account: eur, at: addDays(today, -6) })
    expect(main.scrollTop).toBe(300)
    expect(openingScrolls()).toEqual([openedAt(today), openedAt(addDays(today, -10))])
    // The focus goes where the panel's closing puts it, the Filter button; the
    // panel's own closing (played: jsdom runs no transitions) moves nothing again.
    const filterButton = document.querySelector('button[aria-haspopup=dialog]')
    expect(document.activeElement).toBe(filterButton)
    expect(main.style.overflowAnchor).toBe('')
    popover.vm.$emit('hide')
    await settle()
    expect(document.activeElement).toBe(filterButton)
    expect(openingScrolls()).toHaveLength(2)

    // The account's list, whole: nothing on the 6th, so its nearest earlier day
    // goes right under the pinned area, the newer days (here all of them, and
    // the future ones) above it.
    expect(shownDays()).toEqual([addDays(today, 2), today, addDays(today, -5), addDays(today, -10)])
    expect(titles()).toEqual(['ahead', 'today', 'five days ago', 'ten days ago'])
    expect(openingScrolls()).toEqual([openedAt(today), openedAt(addDays(today, -10))])
    expect(topSentinel()).toBeNull()
    // Not a filter: no chip, not counted; the way back is pinned.
    expect(document.querySelectorAll('button[aria-label^="Remove filter"]')).toHaveLength(1)
    expect(button('Remove filter Account: Revolut EUR')).toBeTruthy()
    expect(button('Filter, 1 active')).toBeTruthy()
    expect(button('Back to today').closest('[data-pinned]')).not.toBeNull()

    // Back to today: the list opens at today again, with the filters as they were.
    button('Back to today').click()
    await settle()
    expect(query()).toEqual({ account: eur })
    expect(openingScrolls()).toHaveLength(3)
    expect(openingScrolls()[2]).toEqual(openedAt(today))
    expect(document.querySelector('[data-chip-row]')!.textContent).not.toContain('Back to today')
  })

  it('moves once, to the day, when a date is picked after a filter pick in the same panel visit', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, 2), 100, food, { description__user: 'ahead' })
    await add(eur, 'EUR', today, 200, food, { description__user: 'today' })
    await add(eur, 'EUR', addDays(today, -5), 300, food, { description__user: 'before' })
    useLayoutStore(pinia).transactionsLaterOpen = true
    const main = scroller()
    await mountView('', main)
    expect(openingScrolls()).toEqual([openedAt(today)])

    // An account picked: the list reloads and waits, held still, for the panel to close.
    button('Filter').click()
    await settle()
    const popover = wrapper!.findComponent(Popover)
    popover.vm.$emit('show')
    await tick('transactions-filter-account', 'Revolut EUR')
    await settle()
    expect(query()).toEqual({ account: eur })
    expect(openingScrolls()).toHaveLength(1)

    // Then a day: the jump wins over the waiting opening — one move, to the day, none to today first.
    await pickDay(addDays(today, -3))
    await settle()
    expect(query()).toEqual({ account: eur, at: addDays(today, -3) })
    expect(openingScrolls()).toEqual([openedAt(today), openedAt(addDays(today, -5))])
    popover.vm.$emit('hide')
    await settle()
    expect(openingScrolls()).toHaveLength(2)
  })

  it('shows Back to today with the moved list, not before it: the pinned area and the rows change at once', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'today' })
    await add(eur, 'EUR', addDays(today, -10), 300, food, { description__user: 'before' })
    const main = scroller()
    await mountView('', main)

    // The list's reads wait, as a slow database's would: the URL has the day, the list not yet.
    let release!: () => void
    let held = new Promise<void>((resolve) => (release = resolve))
    const listPage = transactionsRepo.listPage.bind(transactionsRepo)
    transactionsRepo.listPage = async (q) => {
      await held
      return listPage(q)
    }
    button('Filter').click()
    await settle()
    wrapper!.findComponent(Popover).vm.$emit('show')
    await pickDay(addDays(today, -6))
    await settle()
    expect(query()).toEqual({ at: addDays(today, -6) })
    // The way back would grow the pinned area over the old list, a frame before the move.
    expect(document.querySelector('[data-chip-row]')).toBeNull()
    expect(openingScrolls()).toHaveLength(0)
    release()
    await settle()
    expect(button('Back to today')).toBeTruthy()
    expect(openingScrolls()).toEqual([openedAt(addDays(today, -10))])

    // Back again: the button stays until the list is back at today, then goes with the move.
    held = new Promise<void>((resolve) => (release = resolve))
    button('Back to today').click()
    await settle()
    expect(query()).toEqual({})
    expect(button('Back to today')).toBeTruthy()
    release()
    await settle()
    expect(document.querySelector('[data-chip-row]')).toBeNull()
    expect(main.scrollTop).toBe(0)
  })

  /**
   * 130 rows, one a day back from today, and one after today; the page opened
   * at a jump 120 days back: the page down from it (10 rows) and the page above
   * it (50 rows) are loaded, 70 newer rows are not yet.
   */
  async function jumpedFar() {
    const eur = await account('Revolut EUR', 'EUR')
    await bulkRows(eur, [
      addDays(today, 2),
      ...Array.from({ length: 130 }, (_, i) => addDays(today, -i)),
    ])
    const main = scroller()
    await mountView(`?at=${addDays(today, -120)}`, main)
    expect(shownDays()[0]).toBe(addDays(today, -70))
    expect(rowIds()).toHaveLength(60)
    expect(openingScrolls()).toEqual([openedAt(addDays(today, -120))])
    return main
  }

  it('TXLIST-11.8 shows a loading sign above the list while a page above a jump is read, and not after', async () => {
    await jumpedFar()
    const sign = () => document.querySelector('[data-loading-newer]')
    expect(sign()).toBeNull()

    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const listPage = transactionsRepo.listPage.bind(transactionsRepo)
    transactionsRepo.listPage = async (q) => {
      await held
      return listPage(q)
    }
    fireTop()
    await settle()
    expect(sign()?.textContent).toContain('Loading newer days')
    expect(sign()?.getAttribute('role')).toBe('status')

    release()
    await settle()
    expect(sign()).toBeNull()
    expect(shownDays()[0]).toBe(addDays(today, -20))
  })

  it('loads the newer days above a jump as its top comes into view, holding the row the reader sees first', async () => {
    const main = await jumpedFar()
    // Watched with the list's <main> as the root, a margin ahead.
    expect(observers.map((o) => o.options?.root)).toEqual([main])
    expect(observers[0]!.targets).toContain(topSentinel())
    const boxes = placeRows(main)
    try {
      // In this play row 0 lies under the pinned area: the reader sees row 1 first.
      const held = rowIds()[1]
      const height = rowTop(held)

      // A page up: 50 rows above, and the row stays where it was on screen.
      fireTop()
      await settle()
      expect(shownDays()[0]).toBe(addDays(today, -20))
      expect(rowIds()).toHaveLength(110)
      expect(main.scrollTop).toBe(50 * height)
      expect(rowTop(held)).toBe(height)
      expect(laterBar()).toBeNull()

      // Up to today, then the future bar above it; still no jump of the list.
      fireTop()
      await settle()
      expect(shownDays()[0]).toBe(today)
      expect(rowIds()).toHaveLength(130)
      expect(main.scrollTop).toBe(70 * height)
      expect(rowTop(held)).toBe(height)
      expect(barText()).toContain('Future transactions · 1')
      expect(topSentinel()).toBeNull()
      expect(openingScrolls()).toHaveLength(1)
    } finally {
      boxes.mockRestore()
    }
  })

  it('loads no newer days while the Filter panel is open, and puts a page that arrives then in place once it closes', async () => {
    const main = await jumpedFar()
    const boxes = placeRows(main)
    try {
      const held = rowIds()[1]
      const height = rowTop(held)
      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      popover.vm.$emit('show')
      fireTop()
      await settle()
      expect(rowIds()).toHaveLength(60)
      // Closed, the page looks at the top again (the browser then reports it in view).
      const top = topSentinel()!
      observers[0]!.targets = observers[0]!.targets.filter((t) => t !== top)
      await closePanel()
      expect(observers[0]!.targets).toContain(top)

      // A page asked for just before the panel opened lands while it is open: the
      // list holds still until it closes, then the row is put back in place.
      fireTop()
      popover.vm.$emit('show')
      await settle()
      expect(rowIds()).toHaveLength(110)
      expect(main.scrollTop).toBe(0)
      popover.vm.$emit('hide')
      await settle()
      expect(main.scrollTop).toBe(50 * height)
      expect(rowTop(held)).toBe(height)
    } finally {
      boxes.mockRestore()
    }
  })

  it('loads nothing on a late report from the top of the list once it is gone', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    await bulkRows(
      eur,
      Array.from({ length: 200 }, (_, i) => addDays(today, -i)),
    )
    await mountView(`?at=${addDays(today, -100)}`, scroller())
    const top = topSentinel()!
    // Up to today in two pages; the second finds nothing newer, and the top's watcher goes.
    fireTop()
    await settle()
    fireTop()
    await settle()
    expect(shownDays()[0]).toBe(today)
    expect(topSentinel()).toBeNull()

    // Older days are still to load below: a report for the top must not load them.
    const pages = vi.spyOn(transactionsRepo, 'listPage')
    for (const o of observers) o.report(top)
    await settle()
    expect(pages).not.toHaveBeenCalled()
  })

  /** A full row's height in `layOutList`'s play. */
  const ROW = 80
  /**
   * jsdom has no layout: plays the boxes of a list read from further down
   * (7N). `main`, the scroller, starts at the viewport's top and the pinned
   * area ends 60 px down; the rows, ROW px each (the day headers take no
   * room), stack from there and move up as `main` scrolls down. The opening's
   * scrollIntoView of a day puts the day's first row right under the pinned
   * area, as its scroll margin does in the browser. Undone after the test.
   */
  function layOutList(main: HTMLElement) {
    const own = Element.prototype.getBoundingClientRect
    const rows = () => [...document.querySelectorAll('li[data-id]')]
    const boxes = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this === main) return { top: 0, bottom: 800 } as DOMRect
      if (this.hasAttribute('data-pinned')) return { top: 0, bottom: 60 } as DOMRect
      if (this.matches('li[data-id]')) {
        const top = 60 + rows().indexOf(this) * ROW - main.scrollTop
        return { top, bottom: top + ROW } as DOMRect
      }
      return own.call(this)
    })
    scrollPlay = (element) => {
      const first = element.matches('section[data-day]')
        ? element.querySelector('li[data-id]')
        : null
      if (first) main.scrollTop = rows().indexOf(first) * ROW
    }
    undoLayout = () => {
      boxes.mockRestore()
      scrollPlay = null
    }
  }
  /**
   * Scrolls by hand (in `layOutList`'s play) so `day`'s first row is the first
   * to start under the pinned area, 30 px below it; the row above it shows its
   * lower part under the pinned area.
   */
  function readFrom(main: HTMLElement, day: string) {
    const first = daySection(day)!.querySelector('li[data-id]')!
    main.scrollTop = [...document.querySelectorAll('li[data-id]')].indexOf(first) * ROW - 30
  }
  /**
   * One row every ten days, from today back two months: "shop" ones in Food,
   * "cinema" ones (20 and 40 days back) in Fun; the list laid out in a scroller.
   */
  async function monthsOfRows() {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    const fun = await tag('Fun')
    for (const [days, category, description] of [
      [0, food, 'shop'],
      [-10, food, 'shop'],
      [-20, fun, 'cinema'],
      [-30, food, 'shop'],
      [-40, fun, 'cinema'],
      [-50, food, 'shop'],
      [-60, food, 'shop'],
    ] as const) {
      await add(eur, 'EUR', addDays(today, days), 100, category, { description__user: description })
    }
    const main = scroller()
    layOutList(main)
    return { eur, food, fun, main }
  }

  it('keeps the day jumped to through a filter change while the list shows where it landed, and the day on screen once scrolled on (7N: no longer reopens at today)', async () => {
    const { food, main } = await monthsOfRows()
    await mountView(`?category=${food}&at=${addDays(today, -25)}`, main)
    // Nothing on the 25th: the list landed on the nearest earlier day.
    expect(openingScrolls()).toEqual([openedAt(addDays(today, -30))])

    // Not scrolled since: the day jumped to stays the reader's place, not the day it landed on.
    await search('shop')
    expect(query()).toEqual({ category: food, q: 'shop', at: addDays(today, -25) })
    expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(addDays(today, -30)))

    // Scrolled on to an older day: the day on screen wins over the one in the URL.
    readFrom(main, addDays(today, -50))
    button('Remove filter Category: Food').click()
    await settle()
    expect(query()).toEqual({ q: 'shop', at: addDays(today, -50) })
    expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(addDays(today, -50)))
    expect(button('Back to today')).toBeTruthy()
  })

  it('keeps the jump when an empty search is opened and closed again', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    await add(eur, 'EUR', addDays(today, -10), 300, food, { description__user: 'eggs' })
    const main = scroller()
    await mountView(`?at=${addDays(today, -6)}`, main)
    const scrolls = openingScrolls().length

    button('Search transactions').click()
    await settle()
    button('Close search').click()
    await settle()
    expect(query()).toEqual({ at: addDays(today, -6) })
    expect(openingScrolls()).toHaveLength(scrolls)
  })

  it('keeps the jump through Clear filters: the empty list shows no day, so the day it was moved to stays (7N: Clear filters no longer ends it)', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    await add(eur, 'EUR', addDays(today, -10), 300, food, { description__user: 'eggs' })
    const main = scroller()
    await mountView(`?q=nowhere&at=${addDays(today, -6)}`, main)
    expect(pageText()).toContain('Nothing matches')
    expect(button('Back to today')).toBeTruthy()

    const clear = button('Clear filters')
    clear.focus()
    clear.click()
    await settle()
    // The list opens at the day (the nearest earlier one with rows), the way back still pinned.
    expect(query()).toEqual({ at: addDays(today, -6) })
    expect(titles()).toEqual(['bread', 'eggs'])
    expect(openingScrolls()).toEqual([openedAt(addDays(today, -10))])
    expect(button('Back to today')).toBeTruthy()
    expect(document.activeElement).toBe(main)
  })

  it('keeps the jump in the URL as `at`, moving there again when the day is picked again', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, 2), 100, food)
    await add(eur, 'EUR', today, 200, food)
    await add(eur, 'EUR', addDays(today, -5), 300, food)
    await add(eur, 'EUR', addDays(today, -10), 400, food)
    const main = scroller()
    await mountView(`?at=${addDays(today, -6)}`, main)
    expect(shownDays()).toEqual([today, addDays(today, -5), addDays(today, -10)])
    expect(openingScrolls()).toEqual([openedAt(addDays(today, -10))])

    // The same day picked again: the URL stays, the list moves back there.
    await pickInPanel(addDays(today, -6))
    expect(query()).toEqual({ at: addDays(today, -6) })
    expect(openingScrolls()).toEqual([openedAt(addDays(today, -10)), openedAt(addDays(today, -10))])

    // A day from today on is today's list: no jump, no way back to show.
    main.scrollTop = 300
    await pickInPanel(addDays(today, 1))
    expect(query()).toEqual({})
    expect(shownDays()).toEqual([today, addDays(today, -5), addDays(today, -10)])
    expect(main.scrollTop).toBe(0)
    expect(document.querySelector('[data-chip-row]')).toBeNull()

    // An old `date` link moves nothing and filters nothing, and leaves the URL.
    wrapper!.unmount()
    wrapper = null
    await mountView(`?date=${addDays(today, -6)}`, main)
    expect(query()).toEqual({})
    expect(shownDays()).toEqual([today, addDays(today, -5), addDays(today, -10)])
    expect(button('Filter')).toBeTruthy()
    expect(document.querySelector('[data-chip-row]')).toBeNull()
  })

  it('reopens at today when today or a later day is picked while the list is at today', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, 2), 100, food)
    await add(eur, 'EUR', today, 200, food)
    await add(eur, 'EUR', addDays(today, -5), 300, food)
    useLayoutStore(pinia).transactionsLaterOpen = true
    const main = scroller()
    await mountView('', main)
    expect(openingScrolls()).toEqual([openedAt(today)])

    // Scrolled far down, then today picked: the URL has nothing to change, the list still goes back.
    main.scrollTop = 900
    await pickInPanel(today)
    expect(query()).toEqual({})
    expect(openingScrolls()).toEqual([openedAt(today), openedAt(today)])

    // A later day, from a URL holding a day from today on (no jump): the same, and the URL is cleaned.
    await router.replace({ query: { at: addDays(today, 5) } })
    await settle()
    expect(document.querySelector('[data-chip-row]')).toBeNull()
    await pickInPanel(addDays(today, 1))
    expect(query()).toEqual({})
    expect(openingScrolls()).toEqual([openedAt(today), openedAt(today), openedAt(today)])
  })

  it('opens a jump at the top of the page when nothing lies above its day, whatever the last list was scrolled to', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', addDays(today, -5), 300, food, { description__user: 'before' })
    await add(eur, 'EUR', addDays(today, -8), 300, food, { description__user: 'older' })
    useLayoutStore(pinia).transactionsLaterOpen = true
    const main = scroller()
    await mountView('', main)

    // Scrolled down, then a jump: nothing newer than the day it lands on, so the
    // list starts at the top of the page.
    main.scrollTop = 500
    await router.replace({ query: { at: addDays(today, -1) } })
    await settle()
    expect(shownDays()).toEqual([addDays(today, -5), addDays(today, -8)])
    expect(main.scrollTop).toBe(0)
    expect(openingScrolls()).toEqual([])

    // Opening the page, the scroller may still hold another page's offset.
    wrapper!.unmount()
    wrapper = null
    main.scrollTop = 400
    await mountView(`?at=${addDays(today, -1)}`, main)
    expect(main.scrollTop).toBe(0)
  })

  describe('a filter change keeps the day on screen (7N)', () => {
    it('opens a list filtered in the Filter panel at the day on screen when the panel opened, or the nearest earlier day it has, once it closes', async () => {
      const { eur, food, main } = await monthsOfRows()
      await mountView('', main)
      readFrom(main, addDays(today, -40))

      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      popover.vm.$emit('show')
      // The day goes into the URL with the pick; the list holds still while the panel is open.
      await tick('transactions-filter-category', 'Food')
      expect(query()).toEqual({ category: food, at: addDays(today, -40) })
      expect(openingScrolls()).toEqual([])
      // The list behind the panel has changed, at the old offset: the day remembered
      // when the panel opened stays.
      await tick('transactions-filter-account', 'Revolut EUR')
      expect(query()).toEqual({ account: eur, category: food, at: addDays(today, -40) })
      expect(openingScrolls()).toEqual([])

      // Closed: no Food on the 40th, so the nearest earlier day it has goes right
      // under the pinned area, the newer days above it, with the way back.
      await closePanel()
      expect(shownDays()).toEqual([
        today,
        addDays(today, -10),
        addDays(today, -30),
        addDays(today, -50),
        addDays(today, -60),
      ])
      expect(openingScrolls()).toEqual([openedAt(addDays(today, -50))])
      expect(button('Back to today')).toBeTruthy()
    })

    it('TXLIST-12.3 TXLIST-12.7 keeps the day when a chip is removed after the Filter panel, though the browser clamps the scroll once the held height goes', async () => {
      const { food, main } = await monthsOfRows()
      await mountView('', main)
      readFrom(main, addDays(today, -40))

      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      // The page is tall as the panel opens: its held height (TXLIST-09.13).
      const page = document.querySelector<HTMLElement>('[data-transactions-page]')!
      Object.defineProperty(page, 'getBoundingClientRect', {
        value: () => ({ height: 4000 }) as DOMRect,
        configurable: true,
      })
      popover.vm.$emit('show')
      await settle()
      delete (page as { getBoundingClientRect?: unknown }).getBoundingClientRect
      await tick('transactions-filter-category', 'Food')
      expect(query()).toEqual({ category: food, at: addDays(today, -40) })

      // The browser's clamp: the list is shorter than the offset once the held height is released.
      const clamp = new MutationObserver(() => {
        if (page.style.minHeight === '') main.scrollTop = 0
      })
      clamp.observe(page, { attributes: true, attributeFilter: ['style'] })
      try {
        await closePanel()
        await settle()
        expect(main.scrollTop).toBe(0)
        expect(query()).toEqual({ category: food, at: addDays(today, -40) })

        button('Remove filter Category: Food').click()
        await settle()
        expect(query()).toEqual({ at: addDays(today, -40) })
      } finally {
        clamp.disconnect()
      }
    })

    it('keeps the day on screen through a search, a removed chip and Clear filters', async () => {
      const { food, main } = await monthsOfRows()
      await mountView(`?category=${food}`, main)

      // A chip removed: the whole list opens at the day read.
      readFrom(main, addDays(today, -50))
      const chip = button('Remove filter Category: Food')
      chip.focus()
      chip.click()
      await settle()
      expect(query()).toEqual({ at: addDays(today, -50) })
      expect(openingScrolls()).toEqual([openedAt(addDays(today, -50))])
      expect(document.activeElement).toBe(main)

      // A search, read from another day: what matches opens there, the newer matches above it.
      readFrom(main, addDays(today, -40))
      await search('cinema')
      expect(query()).toEqual({ q: 'cinema', at: addDays(today, -40) })
      expect(shownDays()).toEqual([addDays(today, -20), addDays(today, -40)])
      expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(addDays(today, -40)))

      // Nothing matches, then Clear filters: the list opens at that day again.
      await search('nowhere')
      expect(query()).toEqual({ q: 'nowhere', at: addDays(today, -40) })
      expect(pageText()).toContain('Nothing matches')
      const clear = button('Clear filters')
      clear.focus()
      clear.click()
      await settle()
      expect(query()).toEqual({ at: addDays(today, -40) })
      expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(addDays(today, -40)))
      expect(document.activeElement).toBe(main)
    })

    it('keeps the day a search started from while the text is typed on, until the list is scrolled', async () => {
      const { main } = await monthsOfRows()
      await mountView('', main)
      readFrom(main, addDays(today, -40))

      // No "s" on the 40th: the list lands on the 50th…
      await search('s')
      expect(query()).toEqual({ q: 's', at: addDays(today, -40) })
      expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(addDays(today, -50)))
      // … and typing on starts from the 40th again, not from where the last list landed.
      await search('sh')
      expect(query()).toEqual({ q: 'sh', at: addDays(today, -40) })
      await search('sho')
      expect(query()).toEqual({ q: 'sho', at: addDays(today, -40) })
      expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(addDays(today, -50)))

      // Scrolled by hand: the next change starts from the day on screen.
      readFrom(main, addDays(today, -60))
      await search('shop')
      expect(query()).toEqual({ q: 'shop', at: addDays(today, -60) })
      expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(addDays(today, -60)))
    })

    it('reopens at today with today on screen, its only row nudged partly under the pinned area too, or a day after it, as before', async () => {
      const { eur, food, main } = await monthsOfRows()
      await add(eur, 'EUR', addDays(today, 2), 100, food, { description__user: 'shop ahead' })
      // Moved to a day first: the list is no longer where the page put it, so the day on screen is read.
      await mountView(`?at=${addDays(today, -30)}`, main)
      expect(openingScrolls()).toEqual([openedAt(addDays(today, -30))])

      // Back up at today, nudged a little: today's only row shows its lower part under the
      // pinned area (on a phone, under the stuck Today header), and the first row to start
      // in view is the next day's, ten days back. Still today's position.
      main.scrollTop = 50
      const todayRow = daySection(today)!.querySelector('li[data-id]')!
      expect(todayRow.getBoundingClientRect()).toEqual({ top: 10, bottom: 90 })

      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      popover.vm.$emit('show')
      await tick('transactions-filter-category', 'Food')
      expect(query()).toEqual({ category: food })
      popover.vm.$emit('hide')
      await settle()
      expect(main.scrollTop).toBe(0)
      expect(document.querySelector('[data-chip-row]')!.textContent).not.toContain('Back to today')

      // The future rows unfolded and read: still today's position.
      laterBar()!.click()
      await settle()
      main.scrollTop = 0
      expect(
        daySection(addDays(today, 2))!.querySelector('li[data-id]')!.getBoundingClientRect().top,
      ).toBe(60)
      await search('shop')
      expect(query()).toEqual({ category: food, q: 'shop' })
      expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(today))
    })

    it("opens at the day a move still loading goes to, not at the old list's day on screen", async () => {
      const { eur, food, main } = await monthsOfRows()
      await mountView(`?account=${eur}&category=${food}&at=${addDays(today, -25)}`, main)
      readFrom(main, addDays(today, -50))
      // The list's reads wait, as a slow database's would: the old list stays on screen.
      let release!: () => void
      let held = new Promise<void>((resolve) => (release = resolve))
      const listPage = transactionsRepo.listPage.bind(transactionsRepo)
      transactionsRepo.listPage = async (q) => {
        await held
        return listPage(q)
      }

      // Back to today, then a chip removed before the list at today arrives: still at today.
      button('Back to today').click()
      await settle()
      expect(query()).toEqual({ account: eur, category: food })
      button('Remove filter Category: Food').click()
      await settle()
      expect(query()).toEqual({ account: eur })
      release()
      await settle()
      expect(main.scrollTop).toBe(0)

      // A day picked, then a chip removed before the moved list arrives: at the day picked.
      readFrom(main, addDays(today, -50))
      held = new Promise<void>((resolve) => (release = resolve))
      button('Filter, 1 active').click()
      await settle()
      wrapper!.findComponent(Popover).vm.$emit('show')
      await pickDay(addDays(today, -20))
      await settle()
      expect(query()).toEqual({ account: eur, at: addDays(today, -20) })
      button('Remove filter Account: Revolut EUR').click()
      await settle()
      expect(query()).toEqual({ at: addDays(today, -20) })
      release()
      await settle()
      expect(openingScrolls().slice(-1)[0]).toEqual(openedAt(addDays(today, -20)))
    })

    it('follows a scroll made with the Filter panel open, until a pick reloads the list under it', async () => {
      const { eur, food, main } = await monthsOfRows()
      await mountView('', main)
      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      popover.vm.$emit('show')

      // With the Filter button in a phone's top bar the panel stays open as the list scrolls:
      // the scroll is the reader's, and the place follows it.
      readFrom(main, addDays(today, -40))
      main.dispatchEvent(new Event('scroll'))
      await tick('transactions-filter-category', 'Food')
      expect(query()).toEqual({ category: food, at: addDays(today, -40) })

      // After a pick the rows under the panel are the new list's, at the old offset (and the
      // browser may clamp it to a shorter one): a scroll then is no new place.
      main.scrollTop = 0
      main.dispatchEvent(new Event('scroll'))
      await tick('transactions-filter-account', 'Revolut EUR')
      expect(query()).toEqual({ account: eur, category: food, at: addDays(today, -40) })
      await closePanel()
      expect(openingScrolls()).toEqual([openedAt(addDays(today, -50))])
    })

    it("reopens at today from the top of a list moved to a day once it is scrolled up to today's rows (the list's top area)", async () => {
      const eur = await account('Revolut EUR', 'EUR')
      const food = await tag('Food')
      // No row today: the newest day up to today heads the list.
      for (const days of [2, -10, -20, -30, -40]) {
        await add(eur, 'EUR', addDays(today, days), 100, food, { description__user: 'shop' })
      }
      const main = scroller()
      layOutList(main)
      await mountView(`?at=${addDays(today, -30)}`, main)
      expect(openingScrolls()).toEqual([openedAt(addDays(today, -30))])

      // Scrolled up to the top: the Future transactions bar and the newest day.
      main.scrollTop = 0
      await search('shop')
      expect(query()).toEqual({ q: 'shop' })
      expect(main.scrollTop).toBe(0)
      expect(document.querySelector('[data-chip-row]')).toBeNull()
    })
  })

  it('keeps the focus in the page when a button goes away with its filter', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    const main = scroller()
    await mountView(`?account=${eur}&at=${addDays(today, -1)}`, main)

    // Left to itself, the focus would drop to <body>: the keyboard would scroll nothing.
    const back = button('Back to today')
    back.focus()
    back.click()
    await settle()
    expect(query()).toEqual({ account: eur })
    expect(document.activeElement).toBe(main)

    const chip = button('Remove filter Account: Revolut EUR')
    chip.focus()
    chip.click()
    await settle()
    expect(query()).toEqual({})
    expect(document.activeElement).toBe(main)

    await router.replace({ query: { q: 'nowhere' } })
    await settle()
    const clear = button('Clear filters')
    clear.focus()
    clear.click()
    await settle()
    expect(query()).toEqual({})
    expect(document.activeElement).toBe(main)
  })

  it('shows the running balance with one account and orders by when it happened', async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    const revolut = await account('Revolut EUR', 'EUR')
    const salary = await tag('Salary')
    const housing = await tag('Housing')
    const food = await tag('Food')
    await add(kaspi, 'KZT', addDays(today, -3), 500000, salary, {
      income: true,
      description__user: 'salary',
    })
    // Paid two days ago, accounted for in three days.
    await add(kaspi, 'KZT', addDays(today, -2), 120000, housing, {
      description__user: 'rent',
      date_override: localMoment(`${addDays(today, 3)}T00:00:00.000+00:00`, 'UTC'),
    })
    await add(kaspi, 'KZT', addDays(today, -1), 30000, food, { description__user: 'lunch' })
    await add(revolut, 'EUR', today, 500, food, { description__user: 'coffee' })
    useLayoutStore(pinia).transactionsLaterOpen = true

    // Every account: the rent sits under the day it is accounted for, no balances.
    await mountView()
    expect(shownDays()).toEqual([addDays(today, 3), today, addDays(today, -1), addDays(today, -3)])
    expect(document.querySelector('[data-balance]')).toBeNull()

    wrapper!.unmount()
    wrapper = null
    await mountView(`?account=${kaspi}`)
    expect(shownDays()).toEqual([addDays(today, -1), addDays(today, -2), addDays(today, -3)])
    expect(titles()).toEqual(['lunch', 'rent', 'salary'])
    const balances = [...document.querySelectorAll('[data-balance]')].map((n) =>
      n.textContent?.replace(/\s+/g, ' ').trim(),
    )
    const tenge = (cents: number) => `balance ${formatMoney(moneyAmount(cents, 2, 'KZT'))}`
    expect(balances).toEqual([tenge(350000), tenge(380000), tenge(500000)])
    // The newest row agrees with the Accounts page.
    expect((await accountsRepo.findById(kaspi))!.balance).toEqual(moneyAmount(350000, 2, 'KZT'))
  })

  it('ACCT-02.6 shows the balance as of today, not the one with the rows still to come, as "balance now"', async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    const salary = await tag('Salary')
    const food = await tag('Food')
    await add(kaspi, 'KZT', addDays(today, -1), 500000, salary, { income: true })
    await add(kaspi, 'KZT', addDays(today, 2), 120000, food, { description__user: 'ahead' })
    await mountView(`?account=${kaspi}`)
    const cached = useAccountsStore(pinia).accounts.find((a) => a.id === kaspi)!.balance
    expect(cached).toEqual(moneyAmount(380000, 2, 'KZT'))
    const todays = formatMoney(moneyAmount(500000, 2, 'KZT'))
    for (const selector of ['[data-statement-header]', '[data-account-balance]']) {
      const text = document.querySelector(selector)!.textContent!
      expect(text).toContain('balance now')
      expect(text).toContain(todays)
      expect(text).not.toContain(formatMoney(cached))
    }
  })

  it('ACCT-02.6 shows the cached balance, rows still to come included, as "balance now" with "Including later rows"', async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    const salary = await tag('Salary')
    const food = await tag('Food')
    await add(kaspi, 'KZT', addDays(today, -1), 500000, salary, { income: true })
    await add(kaspi, 'KZT', addDays(today, 2), 120000, food, { description__user: 'ahead' })
    useLayoutStore(pinia).balanceRows = 'including-later'
    await mountView(`?account=${kaspi}`)
    const cached = useAccountsStore(pinia).accounts.find((a) => a.id === kaspi)!.balance
    expect(cached).toEqual(moneyAmount(380000, 2, 'KZT'))
    for (const selector of ['[data-statement-header]', '[data-account-balance]']) {
      const text = document.querySelector(selector)!.textContent!
      expect(text).toContain('balance now')
      expect(text).toContain(formatMoney(cached))
      expect(text).not.toContain(formatMoney(moneyAmount(500000, 2, 'KZT')))
    }

    // Back to "Up to today": the balance after today's last row again.
    useLayoutStore(pinia).balanceRows = 'up-to-today'
    await settle()
    const todays = formatMoney(moneyAmount(500000, 2, 'KZT'))
    expect(document.querySelector('[data-statement-header]')!.textContent).toContain(todays)
    expect(document.querySelector('[data-account-balance]')!.textContent).toContain(todays)
  })

  describe('"balance now" waits for its own account\'s balances', () => {
    const balanceTexts = () =>
      ['[data-statement-header]', '[data-account-balance]']
        .map((selector) => document.querySelector(selector)?.textContent ?? '')
        .filter((text) => text.includes('balance now'))

    /** Holds the legs read of `accountId` until `release` is called. */
    function holdLegsOf(accountId: ShortId) {
      const real = transactionsRepo.accountLegs.bind(transactionsRepo)
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      vi.spyOn(transactionsRepo, 'accountLegs').mockImplementation(async (id, ...rest) => {
        if (id === accountId) await gate
        return real(id, ...rest)
      })
      return release
    }

    it('shows nothing until the first load has finished', async () => {
      const kaspi = await account('Kaspi KZT', 'KZT')
      const salary = await tag('Salary')
      await add(kaspi, 'KZT', addDays(today, -1), 500000, salary, { income: true })
      const release = holdLegsOf(kaspi)
      await mountView(`?account=${kaspi}`)
      expect(balanceTexts()).toEqual([])
      expect(document.body.textContent).not.toContain('balance now')
      release()
      await settle()
      const todays = formatMoney(moneyAmount(500000, 2, 'KZT'))
      expect(balanceTexts().length).toBeGreaterThan(0)
      for (const text of balanceTexts()) expect(text).toContain(todays)
    })

    it('shows the statement header and the account chip at once; only their balance waits', async () => {
      const kaspi = await account('Kaspi KZT', 'KZT')
      const salary = await tag('Salary')
      await add(kaspi, 'KZT', addDays(today, -1), 500000, salary, { income: true })
      const release = holdLegsOf(kaspi)
      await mountView(`?account=${kaspi}`)

      const head = document.querySelector('[data-pinned] [data-statement-header]')!
      expect(head).not.toBeNull()
      expect(head.querySelector('h2')!.textContent).toBe('Kaspi KZT')
      expect(head.textContent).toContain(
        'Statement · rows on the day they happened · balance after each row',
      )
      expect(head.textContent).not.toContain('balance now')
      expect(button('Remove filter Account: Kaspi KZT')).toBeTruthy()
      expect(document.querySelector('[data-account-balance]')).toBeNull()

      release()
      await settle()
      // The same header, now with its balance.
      expect(document.querySelector('[data-statement-header]')).toBe(head)
      const todays = formatMoney(moneyAmount(500000, 2, 'KZT'))
      expect(head.textContent).toContain('balance now')
      expect(head.textContent).toContain(todays)
      expect(document.querySelector('[data-account-balance]')!.textContent).toContain(todays)
    })

    it("never shows the previous account's figure after switching accounts", async () => {
      const kaspi = await account('Kaspi KZT', 'KZT')
      const revolut = await account('Revolut EUR', 'EUR')
      const salary = await tag('Salary')
      await add(kaspi, 'KZT', addDays(today, -1), 500000, salary, { income: true })
      await add(revolut, 'EUR', addDays(today, -1), 700, salary, { income: true })
      await mountView(`?account=${kaspi}`)
      expect(balanceTexts().length).toBeGreaterThan(0)
      const release = holdLegsOf(revolut)
      await router.push(`/transactions?account=${revolut}`)
      await settle()
      expect(balanceTexts()).toEqual([])
      release()
      await settle()
      const euros = formatMoney(moneyAmount(700, 2, 'EUR'))
      expect(balanceTexts().length).toBeGreaterThan(0)
      for (const text of balanceTexts()) expect(text).toContain(euros)
    })

    it('shows nothing after a failed load', async () => {
      const kaspi = await account('Kaspi KZT', 'KZT')
      vi.spyOn(transactionsRepo, 'accountLegs').mockRejectedValue(new Error('disk gone'))
      await mountView(`?account=${kaspi}`)
      expect(balanceTexts()).toEqual([])
    })

    it('shows zero for an account with no row on or before today once loaded', async () => {
      const kaspi = await account('Kaspi KZT', 'KZT')
      const food = await tag('Food')
      await add(kaspi, 'KZT', addDays(today, 2), 120000, food, { description__user: 'ahead' })
      await mountView(`?account=${kaspi}`)
      const zero = formatMoney(moneyAmount(0, 2, 'KZT'))
      expect(balanceTexts().length).toBeGreaterThan(0)
      for (const text of balanceTexts()) expect(text).toContain(zero)
    })
  })

  it("ends each day at the account's true balance, also when a filter hides the day's newest row", async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    const salary = await tag('Salary')
    const food = await tag('Food')
    const fun = await tag('Fun')
    const yesterday = addDays(today, -1)
    const at = (hhmm: string) => localMoment(`${yesterday}T${hhmm}:00.000+00:00`, 'UTC')
    await add(kaspi, 'KZT', addDays(today, -2), 500000, salary, { income: true })
    await add(kaspi, 'KZT', yesterday, 30000, food, {
      transaction_at: at('12:00'),
      description__user: 'lunch',
    })
    await add(kaspi, 'KZT', yesterday, 5000, fun, {
      transaction_at: at('18:00'),
      description__user: 'coffee',
    })
    const tenge = (cents: number) => formatMoney(moneyAmount(cents, 2, 'KZT'))
    const text = (selector: string) =>
      [...document.querySelectorAll(selector)].map((n) =>
        n.textContent?.replace(/\s+/g, ' ').trim(),
      )
    const endOf = (day: string) =>
      document.querySelector(`section[data-day="${day}"] [data-end]`)?.textContent

    await mountView(`?account=${kaspi}&category=${food}`)
    expect(titles()).toEqual(['lunch'])
    // The row's balance is the one after lunch; the day ends after the hidden coffee,
    // the Accounts page's number.
    expect(text(`section[data-day="${yesterday}"] [data-balance]`)).toEqual([
      `balance ${tenge(470000)}`,
    ])
    expect(endOf(yesterday)?.replace(/\s+/g, ' ').trim()).toBe(`end ${tenge(465000)}`)
    expect((await accountsRepo.findById(kaspi))!.balance).toEqual(moneyAmount(465000, 2, 'KZT'))

    wrapper!.unmount()
    wrapper = null
    await mountView(`?account=${kaspi}`)
    expect(text('[data-balance]')).toEqual([
      `balance ${tenge(465000)}`,
      `balance ${tenge(470000)}`,
      `balance ${tenge(500000)}`,
    ])
    expect(endOf(yesterday)?.replace(/\s+/g, ' ').trim()).toBe(`end ${tenge(465000)}`)
  })

  describe('several accounts, and several tags of each kind', () => {
    const chipLabels = () =>
      [...document.querySelectorAll('button[aria-label^="Remove filter"]')].map((b) =>
        b.getAttribute('aria-label'),
      )

    it('shows two accounts in the usual all-accounts look, and one as its statement', async () => {
      const kaspi = await account('Kaspi KZT', 'KZT')
      const revolut = await account('Revolut EUR', 'EUR')
      const cash = await account('Cash EUR', 'EUR')
      const food = await tag('Food')
      const housing = await tag('Housing')
      const moves = await tag('Transfers')
      await add(kaspi, 'KZT', addDays(today, -1), 30000, food, { description__user: 'lunch' })
      // Paid two days ago, accounted for in three days.
      await add(revolut, 'EUR', addDays(today, -2), 90000, housing, {
        description__user: 'rent',
        date_override: localMoment(`${addDays(today, 3)}T00:00:00.000+00:00`, 'UTC'),
      })
      await add(cash, 'EUR', addDays(today, -1), 1200, food, { description__user: 'cinema' })
      // A transfer between the two selected accounts: one row.
      const sent = moneyAmount(500000, 2, 'KZT')
      const arrived = moneyAmount(900, 2, 'EUR')
      await transactionsRepo.create({
        account_id__from: kaspi,
        account_id__to: revolut,
        amount__from: sent,
        amount__to: arrived,
        transaction_at: localMoment(`${today}T12:00:00.000+00:00`, 'UTC'),
        date_override: null,
        tags: [],
        categories: [{ category_id: moves, amount__from: sent, amount__to: arrived }],
        location_lat: null,
        location_lon: null,
        location_id: null,
        description__user: 'to card',
      })
      useLayoutStore(pinia).transactionsLaterOpen = true

      await mountView(`?account=${kaspi},${revolut}`)
      // The effective order (the rent under the day it is accounted for), rows of both.
      expect(shownDays()).toEqual([addDays(today, 3), today, addDays(today, -1)])
      expect(titles()).toEqual(['rent', 'Kaspi KZT → Revolut EUR', 'lunch'])
      expect(chipLabels()).toEqual([
        'Remove filter Account: Kaspi KZT',
        'Remove filter Account: Revolut EUR',
      ])
      expect(button('Filter, 2 active')).toBeTruthy()
      // No statement: no balances, no header, no "end", no balance beside the chips.
      expect(document.querySelector('[data-balance]')).toBeNull()
      expect(document.querySelector('[data-statement-header]')).toBeNull()
      expect(document.querySelector('[data-end]')).toBeNull()
      expect(document.querySelector('[data-account-balance]')).toBeNull()
      expect(document.body.textContent).not.toContain('balance now')
      const labels = document.querySelector('[data-pinned] [data-column-labels]')!
      expect(labels.className).toContain(GRID_CLASS.full)
      expect(labels.textContent).not.toContain('Balance')
      // The ordinary day totals, not one account's flow.
      expect(document.querySelector('[data-flow-out], [data-flow-in]')).toBeNull()
      expect(
        document.querySelector(`section[data-day="${addDays(today, -1)}"] [data-spent]`),
      ).not.toBeNull()

      // One of the two chips removed: the statement of the one left.
      button('Remove filter Account: Revolut EUR').click()
      await settle()
      expect(query()).toEqual({ account: kaspi })
      expect(titles()).toEqual(['Kaspi KZT → Revolut EUR', 'lunch'])
      expect(document.querySelector('[data-statement-header] h2')!.textContent).toBe('Kaspi KZT')
      expect(document.querySelectorAll('[data-balance]')).toHaveLength(2)
      expect(document.querySelector('[data-end]')).not.toBeNull()
      expect(document.querySelector('[data-pinned] [data-column-labels]')!.className).toContain(
        GRID_CLASS['full-balance'],
      )
    })

    it('ORs the tags picked within a kind and ANDs the kinds, from the Filter panel', async () => {
      const eur = await account('Revolut EUR', 'EUR')
      const food = await tag('Food')
      const fun = await tag('Fun')
      const misc = await tag('Misc')
      const trip = await tag('Trip', 'journey')
      await add(eur, 'EUR', addDays(today, -1), 300, food, {
        description__user: 'groceries',
        journey_id: trip,
      })
      await add(eur, 'EUR', addDays(today, -2), 400, fun, { description__user: 'cinema' })
      await add(eur, 'EUR', addDays(today, -3), 500, fun, {
        description__user: 'museum',
        journey_id: trip,
      })
      await add(eur, 'EUR', addDays(today, -4), 600, misc, {
        description__user: 'taxi',
        journey_id: trip,
      })
      await mountView()

      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      popover.vm.$emit('show')
      await tick('transactions-filter-category', 'Food')
      await tick('transactions-filter-category', 'Fun')
      await tick('transactions-filter-journey', 'Trip')
      expect(query()).toEqual({ category: `${food},${fun}`, journey: trip })
      await closePanel()
      expect(titles()).toEqual(['groceries', 'museum'])
      expect(button('Filter, 3 active')).toBeTruthy()
      expect(chipLabels()).toEqual([
        'Remove filter Category: Food',
        'Remove filter Category: Fun',
        'Remove filter Journey: Trip',
      ])

      // One chip, one tag: Fun goes, Food and the trip stay.
      button('Remove filter Category: Fun').click()
      await settle()
      expect(query()).toEqual({ category: food, journey: trip })
      expect(titles()).toEqual(['groceries'])
    })

    it('adds up the parts of every picked category in the day header', async () => {
      const eur = await account('Revolut EUR', 'EUR')
      const food = await tag('Food')
      const fun = await tag('Fun')
      const misc = await tag('Misc')
      const euros = (cents: number) => moneyAmount(cents, 2, 'EUR')
      const part = (category_id: ShortId, cents: number) => ({
        category_id,
        amount__from: euros(cents),
        amount__to: euros(cents),
      })
      await add(eur, 'EUR', today, 1000, misc, {
        description__user: 'market',
        categories: [part(food, 300), part(fun, 200), part(misc, 500)],
      })
      const spent = () =>
        document
          .querySelector(`section[data-day="${today}"] [data-spent] [data-total]`)
          ?.textContent?.trim()

      await mountView(`?category=${food},${fun}`)
      expect(spent()).toBe(formatMoney(euros(-500)))
      await router.replace({ query: { category: food } })
      await settle()
      expect(spent()).toBe(formatMoney(euros(-300)))
      await router.replace({ query: {} })
      await settle()
      expect(spent()).toBe(formatMoney(euros(-1000)))
    })

    it('clears every account and tag with Clear filters', async () => {
      const kaspi = await account('Kaspi KZT', 'KZT')
      const revolut = await account('Revolut EUR', 'EUR')
      const food = await tag('Food')
      const fun = await tag('Fun')
      const trip = await tag('Trip', 'journey')
      await add(revolut, 'EUR', today, 200, food, { description__user: 'bread' })
      await mountView(`?account=${kaspi},${revolut}&category=${food},${fun}&journey=${trip}`)
      expect(pageText()).toContain('Nothing matches')
      button('Clear filters').click()
      await settle()
      expect(query()).toEqual({})
      expect(titles()).toEqual(['bread'])
    })
  })

  it('shows "No transactions yet" and "Nothing matches" with Clear filters', async () => {
    await mountView()
    expect(pageText()).toContain('No transactions yet')
    expect(pageText()).not.toContain('Nothing matches')

    wrapper!.unmount()
    wrapper = null
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    await mountView('?q=nowhere')
    expect(pageText()).toContain('Nothing matches')
    expect(pageText()).not.toContain('No transactions yet')

    button('Clear filters').click()
    await settle()
    expect(query()).toEqual({})
    expect(titles()).toEqual(['bread'])
  })

  it('TXLIST-01.11 with no account the empty state offers "Add your first account", before the demo-data hint, and it opens the account dialog', async () => {
    await mountView()
    const text = pageText()
    expect(text).toContain('Add your first account')
    expect(text.indexOf('Add your first account')).toBeLessThan(text.indexOf('Add demo transactions'))
    expect(pageText()).not.toContain('New account')
    button('Add your first account').click()
    await settle()
    expect(pageText()).toContain('New account')

    // With an account the button is gone.
    wrapper!.unmount()
    wrapper = null
    await account('Revolut EUR', 'EUR')
    await mountView()
    expect(pageText()).toContain('No transactions yet')
    expect(pageText()).not.toContain('Add your first account')
  })

  it('TXLIST-01.12 the column headers are hidden while the empty state shows, and back with the rows', async () => {
    await mountView()
    expect(pageText()).toContain('No transactions yet')
    expect(document.querySelector('[data-column-labels]')).toBeNull()

    wrapper!.unmount()
    wrapper = null
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    await mountView('?q=nowhere')
    expect(pageText()).toContain('Nothing matches')
    expect(document.querySelector('[data-column-labels]')).toBeNull()

    wrapper!.unmount()
    wrapper = null
    await mountView()
    expect(document.querySelector('[data-pinned] [data-column-labels]')).not.toBeNull()
  })

  it('keeps the loading line, not an empty state, until the list after Clear filters arrives', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    await mountView('?q=nowhere')
    expect(pageText()).toContain('Nothing matches')

    // Hold the next list back, as a slow database would.
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const listPage = transactionsRepo.listPage.bind(transactionsRepo)
    transactionsRepo.listPage = async (q) => {
      await held
      return listPage(q)
    }
    button('Clear filters').click()
    await settle()
    expect(query()).toEqual({})
    expect(pageText()).not.toContain('No transactions yet')
    expect(pageText()).not.toContain('Nothing matches')
    const loading = [...document.querySelectorAll('[role="status"]')].find((n) =>
      n.textContent?.includes('Loading transactions…'),
    )
    expect(loading).toBeDefined()

    release()
    await settle()
    expect(titles()).toEqual(['bread'])
    expect(pageText()).not.toContain('Loading transactions…')
  })

  it('TXLIST-01.9 keeps "Nothing matches" on screen while a search that matches nothing is typed on and its list loads', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    await mountView('?q=nowhere')
    expect(pageText()).toContain('Nothing matches')

    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const listPage = transactionsRepo.listPage.bind(transactionsRepo)
    transactionsRepo.listPage = async (q) => {
      await held
      return listPage(q)
    }
    const box = document.querySelector<HTMLInputElement>('input[type=search]')!
    box.value = 'nowhere2'
    box.dispatchEvent(new Event('input'))
    await new Promise((r) => setTimeout(r, 300))
    await settle()
    expect(query()).toEqual({ q: 'nowhere2' })
    expect(pageText()).toContain('Nothing matches')
    expect(pageText()).not.toContain('Loading transactions…')

    release()
    await settle()
    expect(pageText()).toContain('Nothing matches')
  })

  it('TXLIST-01.10 drops the descriptions read error when the search is cleared', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    transactionsRepo.descriptions = () => Promise.reject(new Error('disk I/O error'))
    await mountView()
    expect(titles()).toEqual(['bread'])

    await search('bre')
    expect(pageText()).toContain('Could not load the transactions. disk I/O error')

    await search('')
    expect(pageText()).not.toContain('Could not load the transactions')
    expect(titles()).toEqual(['bread'])
  })

  it('TXLIST-01.10 drops the descriptions read error that failed the mount when the search is cleared', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    transactionsRepo.descriptions = () => Promise.reject(new Error('disk I/O error'))
    await mountView('?q=bre')
    expect(pageText()).toContain('Could not load the transactions. disk I/O error')

    await search('')
    expect(pageText()).not.toContain('Could not load the transactions')
  })

  it('shows a load error without claiming there are no transactions', async () => {
    accountsRepo.list = () => Promise.reject(new Error('disk I/O error'))
    await mountView()
    expect(pageText()).toContain('Could not load the transactions. disk I/O error')
    expect(pageText()).not.toContain('No transactions yet')
    expect(pageText()).not.toContain('Loading transactions…')
  })

  it('switches density and remembers it', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    await add(eur, 'EUR', today, 200, food, { description__user: 'bread' })
    await mountView()
    expect(document.querySelector('[data-title]')).not.toBeNull()
    expect(
      document
        .querySelector('[aria-label="Rows: full or compact (kept on this device)"]')
        ?.textContent?.replace(/\s+/g, ''),
    ).toBe('FullCompact')

    const compact = [...document.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === 'Compact',
    )!
    compact.click()
    await settle()

    expect(document.querySelector('[data-title]')).toBeNull()
    expect(document.querySelector('[data-text]')?.textContent).toContain('bread')
    const labels = document.querySelector('[data-column-labels]')?.textContent ?? ''
    for (const label of ['Category · tags', 'Account', 'Amount', '≈ EUR']) {
      expect(labels).toContain(label)
    }
    expect(useLayoutStore().transactionRows).toBe('compact')
    expect(await settingsRepo.get(LayoutKeys.transactionRows)).toBe('compact')
  })

  /** The rows' transaction ids, top to bottom. */
  const rowIds = () =>
    [...document.querySelectorAll<HTMLElement>('li[data-id]')].map((li) => li.dataset.id)
  const rowTop = (id: string | undefined) =>
    document.querySelector(`li[data-id="${id}"]`)!.getBoundingClientRect().top
  /** Where the density tests start: row 4 is the first to start under the pinned area. */
  const ROW_4_TOP = 90
  /**
   * jsdom has no layout: plays the boxes of the density tests. `main`, the
   * scroller, starts at the viewport's top; the pinned area ends 60 px down;
   * the rows stack from the scroller's top, 80 px each in full (they hold a
   * title) and 44 px in compact, and move up as `main` scrolls down. With
   * `stuckHeader`, the day's header is stuck under the pinned area at that
   * box. Every other element (PrimeVue's overlays) keeps jsdom's own box. On
   * the prototype: a switch renders new rows.
   */
  function placeRows(main: HTMLElement, stuckHeader?: { top: number; bottom: number }) {
    const own = Element.prototype.getBoundingClientRect
    return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this === main) return { top: 0, bottom: 800 } as DOMRect
      if (this.hasAttribute('data-pinned')) return { top: 0, bottom: 60 } as DOMRect
      if (stuckHeader && this.hasAttribute('data-day-header')) return stuckHeader as DOMRect
      if (this.matches('li[data-id]')) {
        const index = [...document.querySelectorAll('li[data-id]')].indexOf(this)
        const height = this.querySelector('[data-title]') ? 80 : 44
        const top = index * height - main.scrollTop
        return { top, bottom: top + height } as DOMRect
      }
      return own.call(this)
    })
  }
  /**
   * Ten rows today (and with `later`, two after today, folded into the Later bar),
   * the list in a scroller, scrolled so row 4's top lies ROW_4_TOP px down.
   */
  async function tenRowsScrolled({ later = false } = {}) {
    const eur = await account('Revolut EUR', 'EUR')
    const food = await tag('Food')
    for (let i = 0; i < 10; i++) await add(eur, 'EUR', today, 100 + i, food)
    if (later) for (const days of [2, 5]) await add(eur, 'EUR', addDays(today, days), 100, food)
    const main = scroller()
    await mountView('', main)
    const ids = rowIds()
    expect(ids).toHaveLength(10)
    main.scrollTop = 4 * 80 - ROW_4_TOP
    return { main, ids }
  }
  /** The toolbar's Rows control (the PC's; a phone's lives in the Filter panel). */
  const toolbarDensity = (label: 'Full' | 'Compact') =>
    [...document.querySelectorAll('[data-pinned] button')].find(
      (b) => b.textContent?.trim() === label,
    ) as HTMLButtonElement

  it('keeps the top row in place when switching density', async () => {
    const { main, ids } = await tenRowsScrolled()
    const boxes = placeRows(main)
    try {
      expect(rowTop(ids[4])).toBe(ROW_4_TOP)
      // Row 3 shows its lower part under the pinned area: the reader sees row 4 first.
      expect(rowTop(ids[3])).toBeLessThan(60)

      // The switch stays the same element, with the focus (jsdom's click() does not focus).
      const compact = toolbarDensity('Compact')
      compact.focus()
      compact.click()
      await settle()
      expect(document.querySelector('[data-title]')).toBeNull()
      expect(rowIds()).toEqual(ids)
      expect(main.scrollTop).toBe(4 * 44 - ROW_4_TOP)
      expect(rowTop(ids[4])).toBe(ROW_4_TOP)
      expect(toolbarDensity('Compact')).toBe(compact)
      expect(document.activeElement).toBe(compact)

      const full = toolbarDensity('Full')
      full.focus()
      full.click()
      await settle()
      expect(document.querySelector('[data-title]')).not.toBeNull()
      expect(main.scrollTop).toBe(4 * 80 - ROW_4_TOP)
      expect(rowTop(ids[4])).toBe(ROW_4_TOP)
      expect(document.activeElement).toBe(full)

      // The device cannot keep the choice: the rows go back to full, the row again in place.
      vi.spyOn(settingsRepo, 'set').mockRejectedValueOnce(new Error('disk full'))
      toolbarDensity('Compact').click()
      await settle()
      expect(document.querySelector('[data-title]')).not.toBeNull()
      expect(pageText()).toContain('Could not keep the row style on this device. disk full')
      expect(main.scrollTop).toBe(4 * 80 - ROW_4_TOP)
      expect(rowTop(ids[4])).toBe(ROW_4_TOP)
    } finally {
      boxes.mockRestore()
    }
  })

  it('keeps the first row below the day header stuck under the pinned area in place', async () => {
    const { main, ids } = await tenRowsScrolled()
    // The day's header sticks under the pinned area while its rows scroll under it.
    const boxes = placeRows(main, { top: 60, bottom: 100 })
    try {
      // Row 4 starts behind the header: the reader sees row 5 first.
      expect(rowTop(ids[4])).toBe(ROW_4_TOP)
      expect(rowTop(ids[5])).toBe(170)

      toolbarDensity('Compact').click()
      await settle()
      expect(document.querySelector('[data-title]')).toBeNull()
      expect(main.scrollTop).toBe(5 * 44 - 170)
      expect(rowTop(ids[5])).toBe(170)
    } finally {
      boxes.mockRestore()
    }
  })

  it('keeps the top row in place after a switch made in the Filter panel, once the panel closes', async () => {
    const { main, ids } = await tenRowsScrolled()
    const boxes = placeRows(main)
    try {
      // jsdom runs no transitions: the Popover's show and hide events are played here.
      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      popover.vm.$emit('show')

      // The panel's Rows control (button() looks in the open panel). The list holds
      // still while the panel is open: a scroll would close it under the switch.
      const compact = button('Compact')
      compact.focus()
      compact.click()
      await settle()
      expect(document.querySelector('[data-title]')).toBeNull()
      expect(main.scrollTop).toBe(4 * 80 - ROW_4_TOP)
      expect(button('Compact')).toBe(compact)
      expect(document.activeElement).toBe(compact)
      popover.vm.$emit('hide')
      await settle()
      expect(main.scrollTop).toBe(4 * 44 - ROW_4_TOP)
      expect(rowTop(ids[4])).toBe(ROW_4_TOP)

      // Switched back and forth in one panel session: the row held is the one
      // the reader saw first before the first switch.
      popover.vm.$emit('show')
      for (const label of ['Full', 'Compact', 'Full'] as const) {
        button(label).click()
        await settle()
      }
      expect(document.querySelector('[data-title]')).not.toBeNull()
      expect(main.scrollTop).toBe(4 * 44 - ROW_4_TOP)
      popover.vm.$emit('hide')
      await settle()
      expect(main.scrollTop).toBe(4 * 80 - ROW_4_TOP)
      expect(rowTop(ids[4])).toBe(ROW_4_TOP)

      // A filter picked in the same panel session: the new list opens at its own
      // place once the panel closes (at the top, the Later rows folded), not at the row.
      popover.vm.$emit('show')
      button('Compact').click()
      await settle()
      await tick('transactions-filter-account', 'Revolut EUR')
      await settle()
      expect(main.scrollTop).toBe(4 * 80 - ROW_4_TOP)
      popover.vm.$emit('hide')
      await settle()
      expect(main.scrollTop).toBe(0)
    } finally {
      boxes.mockRestore()
    }
  })

  it('lets a date picked after a switch in the Filter panel move the list, not put the kept row back first', async () => {
    const { main } = await tenRowsScrolled()
    const boxes = placeRows(main)
    // Every offset the page gives the scroller, in order.
    const offsets: number[] = []
    const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!
    Object.defineProperty(main, 'scrollTop', {
      configurable: true,
      get: () => own.get!.call(main) as number,
      set: (value: number) => {
        offsets.push(value)
        own.set!.call(main, value)
      },
    })
    try {
      button('Filter').click()
      await settle()
      wrapper!.findComponent(Popover).vm.$emit('show')
      button('Compact').click()
      await settle()
      // Held still, the row kept for the panel's closing.
      expect(offsets).toEqual([])

      // A day picked: the jump's opening is the one move (nothing lies on or before the
      // day but today's rows, so the list opens at its top), with no stop at the kept row.
      await pickDay(addDays(today, -1))
      await settle()
      expect(query()).toEqual({ at: addDays(today, -1) })
      expect(offsets).toEqual([0])
    } finally {
      delete (main as { scrollTop?: number }).scrollTop
      boxes.mockRestore()
    }
  })

  it('holds the Later bar tapped with the Filter panel open, not the row the panel kept', async () => {
    const { main } = await tenRowsScrolled({ later: true })
    const boxes = placeRows(main)
    try {
      const bar = laterBar()!
      placeBar(bar, main, 300, 280)
      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      popover.vm.$emit('show')
      button('Compact').click()
      await settle()
      const barTop = bar.getBoundingClientRect().top

      // The tap outside the panel closes it in the same render as the bar's rows
      // unfold (jsdom runs no transitions: the hide is played right after the tap).
      bar.focus()
      bar.click()
      popover.vm.$emit('hide')
      await settle()
      expect(bar.getAttribute('aria-expanded')).toBe('true')
      expect(bar.getBoundingClientRect().top).toBe(barTop)
      expect(document.activeElement).toBe(bar)
    } finally {
      boxes.mockRestore()
    }
  })

  it('lets go of the row the Filter panel kept once the list is scrolled with the panel open', async () => {
    const { main, ids } = await tenRowsScrolled()
    const boxes = placeRows(main)
    try {
      button('Filter').click()
      await settle()
      const popover = wrapper!.findComponent(Popover)
      popover.vm.$emit('show')
      button('Compact').click()
      await settle()

      // Scrolled by hand (on the PC, or a phone with the nav at the bottom, that
      // scroll also closes the panel): the list stays where the reader took it.
      main.scrollTop = 200
      main.dispatchEvent(new Event('scroll'))
      popover.vm.$emit('hide')
      await settle()
      expect(main.scrollTop).toBe(200)

      // Closed, the panel no longer watches the list; the next session keeps its own row:
      // row 6, the first to start under the pinned area (6 × 44 − 200 = 64).
      main.dispatchEvent(new Event('scroll'))
      popover.vm.$emit('show')
      button('Full').click()
      await settle()
      popover.vm.$emit('hide')
      await settle()
      expect(main.scrollTop).toBe(6 * 80 - 64)
      expect(rowTop(ids[6])).toBe(64)
    } finally {
      boxes.mockRestore()
    }
  })

  it('loads older days at the end of the list', async () => {
    const eur = await account('Revolut EUR', 'EUR')
    // Sixty rows, one a day, straight into the table (60 checked writes are slow).
    await db.run(
      `INSERT INTO transactions (id, account_id__from, account_id__to,
         amount_value__from, amount_scale__from, amount_currency__from,
         amount_value__to, amount_scale__to, amount_currency__to,
         transaction_at_local, transaction_at_zone, tags, categories,
         description__user, created_at_utc, updated_at_utc)
       SELECT json_extract(value, '$.id'), ?, NULL, 100, 2, 'EUR', 100, 2, 'EUR',
              json_extract(value, '$.at'), 'UTC', '[]', '[]', json_extract(value, '$.d'),
              '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'
       FROM json_each(?)`,
      [
        eur,
        JSON.stringify(
          Array.from({ length: 60 }, (_, i) => ({
            id: newId(),
            at: `${addDays(today, -i)}T12:00:00.000+00:00`,
            d: `row ${i}`,
          })),
        ),
      ],
    )

    // Inside the layout, its <main> scrolls the page: the observer watches with it as root.
    const main = document.createElement('main')
    document.body.append(main)
    await mountView('', main)
    expect(titles()).toHaveLength(50)
    expect(observers.map((o) => o.options?.root)).toEqual([main])

    // Older days come in where the reader is: loading more never moves the list.
    const opened = scrolls.length
    main.scrollTop = 300
    for (const o of observers) o.fire()
    await settle()
    expect(titles()).toHaveLength(60)
    expect(titles().slice(-1)[0]).toBe('row 59')
    expect(main.scrollTop).toBe(300)
    expect(scrolls).toHaveLength(opened)
  })

  it('TZ-08.3 converts a row dated after today at today’s rates and never resolves a future day', async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    const food = await tag('Food')
    await appliedRepo.setManual(today, 'KZT', 'EUR', 23.4 / 12500)
    await add(kaspi, 'KZT', addDays(today, 2), 1250000, food)
    const ensured: string[] = []
    const ensure = rateService.ensure.bind(rateService)
    rateService.ensure = (date, pairs) => {
      ensured.push(date)
      return ensure(date, pairs)
    }
    useLayoutStore(pinia).transactionsLaterOpen = true

    await mountView()

    expect(ensured).toEqual([today])
    // applied_rates syncs: no row may be dated after today.
    const dates = await db.exec<{ date: string }>('SELECT date FROM applied_rates')
    expect(dates.filter((r) => r.date > today)).toEqual([])
    expect(document.querySelector('[data-approx]')?.textContent).toContain('23.40')
  })

  it('hides every amount of the refreshed list, keeping signs, prefixes and labels', async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    const cash = await account('Cash GEL', 'GEL')
    const salary = await tag('Salary')
    const food = await tag('Food')
    const yesterday = addDays(today, -1)
    const at = (hhmm: string) => localMoment(`${yesterday}T${hhmm}:00.000+00:00`, 'UTC')
    await appliedRepo.setManual(yesterday, 'KZT', 'EUR', 0.002)
    await appliedRepo.setManual(yesterday, 'GEL', 'EUR', 0.33)
    await add(kaspi, 'KZT', addDays(today, -2), 500000, salary, { income: true })
    // A KZT account paying GEL: the stored rate gives the second amount's pair.
    await add(kaspi, 'KZT', yesterday, 123456, food, {
      transaction_at: at('12:00'),
      description__user: 'tbilisi lunch',
      amount__to: moneyAmount(4321, 2, 'GEL'),
      categories: [
        {
          category_id: food,
          amount__from: moneyAmount(123456, 2, 'KZT'),
          amount__to: moneyAmount(4321, 2, 'GEL'),
        },
      ],
    })
    await add(kaspi, 'KZT', yesterday, 77700, food, {
      transaction_at: at('18:00'),
      description__user: 'taxi',
    })
    await transactionsRepo.create({
      account_id__from: kaspi,
      account_id__to: cash,
      amount__from: moneyAmount(250000, 2, 'KZT'),
      amount__to: moneyAmount(1500, 2, 'GEL'),
      transaction_at: at('20:00'),
      date_override: null,
      tags: [],
      categories: [
        {
          category_id: food,
          amount__from: moneyAmount(250000, 2, 'KZT'),
          amount__to: moneyAmount(1500, 2, 'GEL'),
        },
      ],
      location_lat: null,
      location_lon: null,
      location_id: null,
      description__user: 'to cash',
    })
    await mountView(`?account=${kaspi}`)

    // What the page shows with amounts visible: every formatted amount is collected from the
    // cells themselves, so the guard cannot drift from the formatting.
    const SHOWN = [
      '[data-cell]',
      '[data-approx]',
      '[data-base]',
      '[data-balance]',
      '[data-end]',
      '[data-flow-out]',
      '[data-flow-in]',
      '[data-account-balance]',
      '[data-statement-header]',
    ].join(',')
    // An amount as the page writes it: digits with two decimals, or a whole number beside a
    // currency symbol or unit any seeded row writes (¥5, 500 Ft, 5₸, 1 mBTC, 100 sat). A symbol
    // or unit counts only where no letter continues it, so "6:00 PM" or "2 entries" never do.
    const symbols = new Set(
      CURRENCY_FORMAT_SEED.flatMap((r) => [r.symbol, ...r.units.map((u) => u.symbol)]),
    )
    symbols.delete(DEFAULT_FORMAT_CURRENCY)
    const escaped = [...symbols].map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const SYMBOL = `(?:\\p{Sc}|${escaped.join('|')})`
    const WHOLE = '\\d(?:[\\d,.\\u00a0\\u202f ]*\\d)?'
    const MONEY = new RegExp(
      [
        '\\d[\\d,. \\u00a0\\u202f]*[.,]\\d\\d',
        `${WHOLE}[\\u00a0\\u202f ]?${SYMBOL}(?!\\p{L})`,
        `(?<!\\p{L})${SYMBOL}[\\u00a0\\u202f ]?${WHOLE}`,
      ].join('|'),
      'gu',
    )
    // The guard's own check: whole amounts count, dates, times and counts do not.
    expect('¥5 · 500\u00a0Ft · −5₸ · 1\u00a0mBTC · 100\u00a0sat · 12.30€'.match(MONEY)).toEqual([
      '¥5',
      '500\u00a0Ft',
      '5₸',
      '1\u00a0mBTC',
      '100\u00a0sat',
      '12.30',
    ])
    const dates = 'Thu, Oct 29, 2026 · 29 Oct 2026 · 10/29/2026 · 11:00\u202fPM · 6:00 AM · 18:00'
    expect(`${dates} · Future transactions · 2 · 1`.match(MONEY)).toBeNull()
    const shownAmounts = () => {
      const found = new Set<string>()
      for (const el of document.querySelectorAll(SHOWN)) {
        for (const m of el.textContent?.match(MONEY) ?? []) found.add(m.trim())
      }
      return found
    }
    // Attribute text (titles, aria-labels) is searched too, on top of the whole markup.
    const attributes = () =>
      [...document.querySelectorAll('[title], [aria-label]')]
        .map((el) => `${el.getAttribute('title')} ${el.getAttribute('aria-label')}`)
        .join(' | ')
    const tenge = (cents: number) => formatMoney(moneyAmount(cents, 2, 'KZT'))

    for (const mode of ['full', 'compact'] as const) {
      useLayoutStore(pinia).transactionRows = mode
      useLayoutStore(pinia).hideAmounts = false
      await settle()
      const visible = shownAmounts()
      // The guard has teeth only if the page really shows these.
      for (const cents of [123456, 77700, 250000, 500000]) {
        expect(document.body.textContent).toContain(tenge(cents))
      }
      expect(document.querySelector('[data-approx], [data-base]')?.textContent).toContain('≈')
      expect(visible.size).toBeGreaterThan(8)

      useLayoutStore(pinia).hideAmounts = true
      await settle()
      const html = document.body.innerHTML
      const attrs = attributes()
      for (const amount of visible) {
        expect(html, `${mode}: ${amount} reached the DOM`).not.toContain(amount)
        expect(attrs, `${mode}: ${amount} reached an attribute`).not.toContain(amount)
      }
      expect(
        `${document.body.textContent} ${attrs}`.match(MONEY) ?? [],
        `${mode}: an amount`,
      ).toEqual([])
      expect(
        document.querySelectorAll('button[aria-label="Amount hidden, show it"]').length,
      ).toBeGreaterThan(8)
      // No hidden-amount button sits inside another button.
      expect(document.querySelectorAll('button button')).toHaveLength(0)

      // Signs, prefixes and labels stay.
      const cells = [...document.querySelectorAll('[data-cell]')].map((c) =>
        c.textContent?.replace(/\s+/g, ' ').trim(),
      )
      expect(cells.some((c) => c?.startsWith('−'))).toBe(true)
      expect(cells.some((c) => c?.startsWith('+'))).toBe(true)
      // The day header keeps its sign before the •••; a bound would keep its comparison sign too
      // (TransactionDay's spec), the one account's flow here is exact.
      expect(
        document.querySelector('[data-flow-out]')?.textContent?.replace(/\s+/g, ' ').trim(),
        `${mode}: day flow`,
      ).toMatch(/−•••$/)
      const text = pageText()
      // Full rows say "paid" (and keep no "= " before a hidden balance, APP-06.7); a compact row has one amount and spells its balance out.
      const words = mode === 'full' ? ['paid'] : ['balance']
      expect(text.includes('= '), `${mode}: no = before a hidden balance`).toBe(false)
      for (const word of [...words, 'end', 'out', 'in', '≈']) {
        expect(text, `${mode}: ${word}`).toContain(word)
      }
      expect(document.querySelector('[data-end]')?.textContent).toContain('end')
      expect(
        document.querySelector('[data-account-balance], [data-statement-header]'),
      ).not.toBeNull()
      expect(button('Hide amounts').getAttribute('aria-pressed')).toBe('true')

      // One press shows that row's amounts and leaves the next row's hidden.
      const rows = [...document.querySelectorAll<HTMLElement>('li[data-id]')]
      const first = rows[0]!
      const second = rows[1]!
      first.querySelector<HTMLButtonElement>('button[aria-label="Amount hidden, show it"]')!.click()
      await settle()
      expect(first.querySelector('[data-cell]')?.textContent?.match(MONEY)).not.toBeNull()
      expect(first.textContent?.match(MONEY)?.length ?? 0).toBeGreaterThan(0)
      expect(second.textContent?.match(MONEY) ?? []).toEqual([])
      expect(second.querySelector('button[aria-label="Amount hidden, show it"]')).not.toBeNull()
    }

    // Every account: the day totals read "spent" and "earned", still without a value.
    wrapper!.unmount()
    wrapper = null
    await mountView()
    const all = pageText()
    expect(all).toContain('spent')
    expect(all).toContain('earned')
    expect(all).toContain('≈')
    expect(`${document.body.textContent} ${attributes()}`.match(MONEY) ?? []).toEqual([])
    expect(document.querySelectorAll('button button')).toHaveLength(0)
  })

  it('fills in the ≈ amounts from the stored rates', async () => {
    const kaspi = await account('Kaspi KZT', 'KZT')
    const food = await tag('Food')
    const yesterday = addDays(today, -1)
    await appliedRepo.setManual(yesterday, 'KZT', 'EUR', 23.4 / 12500)
    await add(kaspi, 'KZT', yesterday, 1250000, food)

    await mountView()
    const approx = document.querySelector('[data-approx]')
    expect(approx?.textContent).toContain('23.40')
  })
})
