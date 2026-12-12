import { describe, it, expect, beforeEach, beforeAll, afterEach, afterAll, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Popover from 'primevue/popover'
import Aura from '@primevue/themes/aura'
import { button, input, pageText, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import type { Database } from '@/db/Database'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import type { BudgetMoveInput } from '@/budgets/repository'
import { SqliteBudgetMovesRepository } from '@/db/repositories/budgets/moves'
import { newShortId, type ShortId } from '@/db/shortId'
import { newId, type UUID } from '@/db/uuid'
import { primeIcon } from '@/icons/sets'
import { addDays, todayLocal } from '@/money/dates'
import { useLayoutStore } from '@/stores/layout'
import { useTransactionsStore } from '@/stores/transactions'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { DialogTarget } from '../useTransactionDialog'
import TransactionDialog from '@/components/transactions/dialog/TransactionDialog.vue'
import TransactionsView from '../TransactionsView.vue'

// The dialog's URL on the Transactions page (design §4): real stores and repositories over an
// in-memory database, a real (memory-history) router.
let transactionsRepo: TransactionsRepository
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
let appliedRepo: AppliedRatesRepository
const rateService = { ensure: vi.fn(() => new Promise<number>(() => {})) }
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

class FakeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// jsdom has no layout: a scroll that brings a day to the top is checked by the call it makes.
const scrolls: Element[] = []
/** A full row's height in `placeRows`' play. */
const ROW = 80
const today = todayLocal()

describe('TransactionsView: the dialog in the URL', () => {
  let db: Database
  let pinia: Pinia
  let router: Router
  let wrapper: VueWrapper | null = null
  let revolut: ShortId

  beforeAll(() => {
    stubBrowser()
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolls.push(this)
    } as Element['scrollIntoView']
  })
  afterAll(() => {
    vi.unstubAllGlobals()
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  beforeEach(async () => {
    scrolls.length = 0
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
    await tagsRepo.create({ kind: 'category', name: 'Groceries' })
    useLayoutStore().lastAccounts = { from: revolut, to: null }
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/transactions', component: TransactionsView },
        { path: '/accounts', component: { template: '<div />' } },
        { path: '/settings', component: { template: '<div />' } },
      ],
    })
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    await db.close()
  })

  async function mountView(query = '', attachTo: Element = document.body) {
    await router.push(`/transactions${query}`)
    await router.isReady()
    // Under a RouterView, as in the app: the route guards belong to the routed component.
    wrapper = mount(defineComponent({ render: () => h(RouterView) }), {
      attachTo,
      global: { plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
    await settle()
  }
  /** What the page's openers do (Task 12): push the dialog's URL. */
  async function openDialog(target: DialogTarget) {
    const page = wrapper!.findComponent(TransactionsView).vm as unknown as {
      openDialog(t: DialogTarget): Promise<void>
    }
    await page.openDialog(target)
    await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
    await settle()
  }
  const query = () => router.currentRoute.value.query
  const dialogEl = () => document.querySelector('[role=dialog]')
  const title = () => document.querySelector('[role=dialog] h2')?.textContent?.trim()
  /** The PC's Add, in the toolbar, and the phone's floating button: both named "New expense". */
  const pcAdd = () => document.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="N"]')!
  const floatingAdd = () =>
    document.querySelector<HTMLButtonElement>('[data-add-corner] button[aria-label="New expense"]')!

  async function typeInto(id: string, text: string) {
    const field = input(id)
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  async function pickCategory() {
    input('transaction-category').focus()
    await settle()
    await typeInto('transaction-category', 'gro')
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        bubbles: true,
        cancelable: true,
      }),
    )
    await settle()
  }
  /** The phone's Back. */
  async function back() {
    router.back()
    await settle()
    await settle()
  }
  /** A saved expense in Groceries at noon UTC on `day`, for the edit tests. */
  async function savedExpense(
    day = '2026-10-01',
    over: Partial<TransactionCreateInput> = {},
  ): Promise<UUID> {
    const groceries = (await tagsRepo.list()).find((t) => t.name === 'Groceries')!.id
    const amount = moneyAmount(1250, 2, 'EUR')
    return (
      await transactionsRepo.create({
        account_id__from: revolut,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        transaction_at: localMoment(`${day}T12:00:00.000+00:00`, 'UTC'),
        date_override: null,
        tags: [],
        categories: [{ category_id: groceries, amount__from: amount, amount__to: amount }],
        location_lat: null,
        location_lon: null,
        location_id: null,
        ...over,
      })
    ).id
  }

  it('?new=income opens a new income', async () => {
    await mountView('?new=income')
    expect(dialogEl()).not.toBeNull()
    expect(title()).toBe('New income')
  })

  it('a reload with ?edit=<id> opens it', async () => {
    const id = await savedExpense()
    await mountView(`?edit=${id}`)
    await vi.waitFor(() => expect(title()).toBe('Edit expense'))
    expect(input('transaction-amount').value).toContain('12')
  })

  it('an unknown id says so and closes', async () => {
    await mountView(`?edit=${newId()}`)
    await vi.waitFor(() => expect(pageText()).toContain('This transaction is not there any more.'))
    button('Close').click()
    await settle()
    expect(query().edit).toBeUndefined()
    expect(dialogEl()).toBeNull()
  })

  it('opening keeps the list parameters, and ✕ takes the entry back', async () => {
    await mountView('?account=' + revolut)
    await openDialog({ mode: 'new', kind: 'expense' })
    expect(query()).toEqual({ account: revolut, new: 'expense' })
    button('Close').click()
    await settle()
    await settle()
    expect(query()).toEqual({ account: revolut })
    expect(dialogEl()).toBeNull()
    // Back again would leave the page: the entry was taken back, not stacked.
    expect(router.currentRoute.value.path).toBe('/transactions')
  })

  it('a deep link closes by replacing, never leaving the app', async () => {
    await router.push('/accounts')
    await mountView(`?account=${revolut}&new=expense`)
    button('Close').click()
    await settle()
    await settle()
    expect(router.currentRoute.value.path).toBe('/transactions')
    expect(query()).toEqual({ account: revolut })
    expect(dialogEl()).toBeNull()
  })

  it('Back with nothing typed closes', async () => {
    await mountView()
    await openDialog({ mode: 'new', kind: 'expense' })
    await back()
    expect(query().new).toBeUndefined()
    expect(dialogEl()).toBeNull()
  })

  it('Back with a typed amount asks first and stays', async () => {
    await mountView()
    await openDialog({ mode: 'new', kind: 'expense' })
    await typeInto('transaction-amount', '12,50')
    await back()
    expect(pageText()).toContain('Discard your changes?')
    expect(query().new).toBe('expense')
    expect(dialogEl()).not.toBeNull()
    // Keep editing keeps the dialog and what was typed.
    button('Keep editing').click()
    await settle()
    expect(input('transaction-amount').value).toBe('12,50')
    expect(query().new).toBe('expense')
  })

  it('Discard closes and stays closed', async () => {
    await mountView()
    await openDialog({ mode: 'new', kind: 'expense' })
    await typeInto('transaction-amount', '12,50')
    await back()
    button('Discard').click()
    await settle()
    await settle()
    expect(query().new).toBeUndefined()
    expect(dialogEl()).toBeNull()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(router.currentRoute.value.path).toBe('/transactions')
  })

  it('Save closes without asking', async () => {
    await mountView('?new=expense')
    await typeInto('transaction-amount', '12,50')
    await pickCategory()
    button('Save').click()
    await vi.waitFor(() => expect(query().new).toBeUndefined())
    await settle()
    expect(pageText()).not.toContain('Discard your changes?')
    expect(dialogEl()).toBeNull()
    expect(await transactionsRepo.list()).toHaveLength(1)
  })

  it('a kind switch rewrites ?new without a history entry', async () => {
    await mountView()
    await openDialog({ mode: 'new', kind: 'expense' })
    button('Income').click()
    await settle()
    await settle()
    expect(query().new).toBe('income')
    expect(title()).toBe('New income')
    // One Back leaves the dialog: the switch stacked nothing.
    await back()
    expect(query().new).toBeUndefined()
    expect(dialogEl()).toBeNull()
  })

  it('a kind switch keeps what was typed', async () => {
    await mountView('?new=expense')
    await typeInto('transaction-amount', '12,50')
    button('Income').click()
    await settle()
    await settle()
    expect(query().new).toBe('income')
    expect(input('transaction-amount').value).toBe('12,50')
  })

  it('a kind switch in a saved transaction never turns it into a new one', async () => {
    const id = await savedExpense()
    await mountView(`?edit=${id}`)
    await vi.waitFor(() => expect(title()).toBe('Edit expense'))
    button('Income').click()
    await settle()
    await settle()
    expect(query().edit).toBe(id)
    expect(query().new).toBeUndefined()
  })

  // --- Opening from the list (Task 12) ---

  /** The row of transaction `id`, and its own Button. */
  const rowOf = (id: UUID) => document.querySelector<HTMLElement>(`li[data-id="${id}"]`)!
  const rowButton = (id: UUID) => rowOf(id).querySelector<HTMLButtonElement>('[data-row-button]')!
  const rowIds = () =>
    [...document.querySelectorAll<HTMLElement>('li[data-id]')].map((li) => li.dataset.id!)
  /** Closes the dialog with ✕ and waits for it to go. */
  async function closeWithX() {
    button('Close').click()
    await settle()
    await settle()
    expect(dialogEl()).toBeNull()
  }
  function pressN(target: EventTarget = document.body, init: KeyboardEventInit = {}) {
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'n',
        code: 'KeyN',
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    )
  }
  /** The layout's scroller, which the page finds as its closest <main>. */
  function scroller(): HTMLElement {
    const main = document.createElement('main')
    main.tabIndex = -1
    document.body.append(main)
    return main
  }
  /**
   * jsdom has no layout: plays the boxes. `main` spans the viewport's top 800 px, the pinned
   * area its top 60; the rows, ROW px each, stack from there and move up as `main` scrolls. A
   * day starts where its first row does (its header takes no room here).
   */
  function placeRows(main: HTMLElement, heightOf: (row: Element) => number = () => ROW) {
    const own = Element.prototype.getBoundingClientRect
    const rowBox = (row: Element) => {
      const rows = [...document.querySelectorAll('li[data-id]')]
      let top = 60
      for (const above of rows.slice(0, rows.indexOf(row))) top += heightOf(above)
      return { top: top - main.scrollTop, bottom: top + heightOf(row) - main.scrollTop } as DOMRect
    }
    return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this === main) return { top: 0, bottom: 800 } as DOMRect
      if (this.hasAttribute('data-pinned')) return { top: 0, bottom: 60 } as DOMRect
      if (this.matches('li[data-id]')) return rowBox(this)
      const first = this.matches('section[data-day]') ? this.querySelector('li[data-id]') : null
      if (first) return rowBox(first)
      return own.call(this)
    })
  }
  const rowTop = (id: string) =>
    document.querySelector(`li[data-id="${id}"]`)!.getBoundingClientRect().top

  it('Add opens a new expense', async () => {
    await mountView()
    const add = pcAdd()
    // It reads "Add N", and is named for what it opens, as the floating button is.
    expect(add.querySelector('.p-button-label')?.textContent).toBe('Add')
    expect(add.getAttribute('aria-label')).toBe('New expense')
    expect(add.querySelector('kbd')?.textContent).toBe('N')
    add.click()
    await vi.waitFor(() => expect(title()).toBe('New expense'))
    expect(query()).toEqual({ new: 'expense' })
    // On an entry of its own: Back closes it.
    await back()
    expect(dialogEl()).toBeNull()
    expect(router.currentRoute.value.path).toBe('/transactions')
  })

  it('N opens a new expense, not while typing', async () => {
    await mountView()
    // Typing in the search box, or N with a modifier: nothing.
    const search = document.querySelector<HTMLInputElement>('input[type=search]')!
    search.focus()
    pressN(search)
    search.blur()
    for (const modifier of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) {
      pressN(document.body, { [modifier]: true })
    }
    // Nor while the Filter panel is open.
    const panel = wrapper!.findComponent(Popover)
    panel.vm.$emit('show')
    pressN()
    panel.vm.$emit('hide')
    await settle()
    expect(query().new).toBeUndefined()
    expect(dialogEl()).toBeNull()

    pressN()
    await vi.waitFor(() => expect(title()).toBe('New expense'))
    expect(query()).toEqual({ new: 'expense' })
    // In the open dialog N is a letter, never a second dialog: one Back leaves it.
    pressN()
    await settle()
    await back()
    expect(query().new).toBeUndefined()
    expect(dialogEl()).toBeNull()

    // A Latin layout goes by the letter (Dvorak's B sits where N is); another by the key's place.
    pressN(document.body, { key: 'b' })
    await settle()
    expect(query().new).toBeUndefined()
    pressN(document.body, { key: 'т' })
    await vi.waitFor(() => expect(query()).toEqual({ new: 'expense' }))
  })

  it('a row opens its edit dialog by click and by Enter', async () => {
    const id = await savedExpense()
    await mountView()
    // A click anywhere on the row, its content included.
    rowOf(id).querySelector<HTMLElement>('[data-title]')!.click()
    await vi.waitFor(() => expect(title()).toBe('Edit expense'))
    expect(query()).toEqual({ edit: id })
    await closeWithX()

    // Its own Button, which the keyboard reaches: a native button, so Enter presses it
    // (jsdom does not turn the key into a click; the browser check covers the key).
    const own = rowButton(id)
    expect(own.tagName).toBe('BUTTON')
    expect(own.tabIndex).toBe(0)
    expect(own.getAttribute('aria-label')).toMatch(/^Edit Groceries, /)
    own.focus()
    own.click()
    await vi.waitFor(() => expect(query()).toEqual({ edit: id }))
  })

  it('after a save the row in view stays where it was', async () => {
    const { main, boxes, tops } = await readingThirtyDays()
    try {
      const held = rowIds()[10]!
      expect(rowTop(held)).toBe(60)
      const scrolled = scrolls.length

      // A new expense, today: a row above the one read.
      pcAdd().click()
      await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
      await settle()
      await typeInto('transaction-amount', '12,50')
      await pickCategory()
      button('Save').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(31))
      await settle()

      expect(rowOf(rowIds()[0] as UUID).closest('section')!.dataset.day).toBe(today)
      expect(rowTop(held)).toBe(60)
      expect(main.scrollTop).toBe(11 * ROW)
      // No scroll back to today.
      expect(scrolls).toHaveLength(scrolled)
      expect(tops).not.toContain(0)
    } finally {
      boxes.mockRestore()
    }
  })

  /**
   * Thirty days of rows from yesterday back (`over` on each), the page under `query` in a
   * scroller, scrolled `at` px down: by default read from the 11th row on, its top right under
   * the pinned area. `tops` records each scroll from then on: a jump to today (0) shows there even
   * when a row hold puts the list back afterwards. Like a browser's, the scroller stops at 0.
   */
  async function readingThirtyDays(
    query = '',
    over: Partial<TransactionCreateInput> = {},
    at = 10 * ROW,
    heightOf?: (row: Element) => number,
  ) {
    for (let i = 1; i <= 30; i++) await savedExpense(addDays(today, -i), over)
    const main = scroller()
    await mountView(query, main)
    const boxes = placeRows(main, heightOf)
    let top = at
    const tops: number[] = []
    Object.defineProperty(main, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, value)
        tops.push(top)
      },
    })
    return { main, boxes, tops }
  }

  // At today's position (7N's: the list's top area, or today or a later day on screen) a write
  // keeps the list there, as it opens: a row saved or brought back for today shows.

  it("a save at today's position shows the new row", async () => {
    // At the till: the list as it opened, the newest day right under the pinned area.
    const { main, boxes } = await readingThirtyDays('', {}, 0)
    try {
      const first = rowIds()[0]!
      expect(rowTop(first)).toBe(60)
      pcAdd().click()
      await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
      await settle()
      await typeInto('transaction-amount', '12,50')
      await pickCategory()
      button('Save').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(31))
      await settle()

      const added = rowIds()[0]!
      expect(rowOf(added as UUID).closest('section')!.dataset.day).toBe(today)
      expect(rowTop(added)).toBe(60)
      expect(rowTop(first)).toBe(60 + ROW)
      expect(main.scrollTop).toBe(0)
    } finally {
      boxes.mockRestore()
    }
  })

  it("with the later rows unfolded, a save at today's position puts today under the toolbar", async () => {
    await savedExpense(addDays(today, 3))
    useLayoutStore(pinia).transactionsLaterOpen = true
    // As it opened: the later row above, the first day up to today right under the pinned area.
    const { boxes } = await readingThirtyDays('', {}, ROW)
    try {
      expect(rowTop(rowIds()[1]!)).toBe(60)
      pcAdd().click()
      await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
      await settle()
      await typeInto('transaction-amount', '12,50')
      await pickCategory()
      const scrolled = scrolls.length
      button('Save').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(32))
      await settle()

      // Today's day, with the new row, brought right under the toolbar, as the list opens.
      const section = rowOf(rowIds()[1] as UUID).closest('section')!
      expect(section.dataset.day).toBe(today)
      expect(scrolls.slice(scrolled)).toEqual([section])
    } finally {
      boxes.mockRestore()
    }
  })

  it('Undo at the top brings the row back into view', async () => {
    const { main, boxes } = await readingThirtyDays('', {}, 0)
    try {
      const [gone, next] = [rowIds()[0] as UUID, rowIds()[1]!]
      rowButton(gone).click()
      await vi.waitFor(() => expect(title()).toBe('Edit expense'))
      await settle()
      await deleteInDialog()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(29))
      await settle()
      expect(rowTop(next)).toBe(60)
      expect(main.scrollTop).toBe(0)

      button('Undo').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(30))
      await settle()

      expect(rowIds()[0]).toBe(gone)
      expect(rowTop(gone)).toBe(60)
      expect(rowTop(next)).toBe(60 + ROW)
      expect(main.scrollTop).toBe(0)
    } finally {
      boxes.mockRestore()
    }
  })

  // Today's position for a write is where the list opens, not all of 7N's "today on screen".

  /** Opens the row `id`, adds to its note and saves; resolves once the list has read it again. */
  async function editNote(id: UUID) {
    rowButton(id).click()
    await vi.waitFor(() => expect(title()).toBe('Edit expense'))
    await settle()
    await typeInto('transaction-note', 'receipt checked')
    button('Save').click()
    await vi.waitFor(() => expect(query().edit).toBeUndefined())
    await settle()
    await settle()
  }

  it('scrolled within today, a save holds the row read first', async () => {
    // Twelve rows today, read from the fourth: today on screen, but not where the list opens.
    for (let i = 0; i < 12; i++) await savedExpense(today)
    const { main, boxes, tops } = await readingThirtyDays('', {}, 3 * ROW)
    try {
      const held = rowIds()[3]!
      expect(rowTop(held)).toBe(60)
      await editNote(rowIds()[6] as UUID)

      expect(rowTop(held)).toBe(60)
      expect(main.scrollTop).toBe(3 * ROW)
      expect(tops).not.toContain(0)
    } finally {
      boxes.mockRestore()
    }
  })

  it('TXLIST-17.7 the row read first, edited so it grows, stays under the pinned area where it was', async () => {
    // The edited row shows its note once saved: twice as tall, so the rows below it move down.
    const grows = (row: Element) => (row.textContent?.includes('receipt checked') ? 2 * ROW : ROW)
    const { main, boxes, tops } = await readingThirtyDays('', {}, 10 * ROW, grows)
    try {
      const [edited, next] = [rowIds()[10] as UUID, rowIds()[11]!]
      expect(rowTop(edited)).toBe(60)
      await editNote(edited)

      expect(rowOf(edited).textContent).toContain('receipt checked')
      // Held by itself, not by the next row, which would carry it up under the pinned area.
      expect(rowTop(edited)).toBe(60)
      expect(rowTop(next)).toBe(60 + 2 * ROW)
      expect(main.scrollTop).toBe(10 * ROW)
      expect(tops).not.toContain(0)
    } finally {
      boxes.mockRestore()
    }
  })

  it('TXLIST-17.8 near today but not at it, a row saved for today shows, not under the pinned area', async () => {
    // Half a row down: yesterday's first row is still partly in view, and today has no row yet.
    const { main, boxes } = await readingThirtyDays('', {}, ROW / 2)
    try {
      const first = rowIds()[0]!
      pcAdd().click()
      await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
      await settle()
      await typeInto('transaction-amount', '12,50')
      await pickCategory()
      button('Save').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(31))
      await settle()

      const added = rowIds()[0]!
      expect(rowOf(added as UUID).closest('section')!.dataset.day).toBe(today)
      expect(added).not.toBe(first)
      expect(rowTop(added)).toBeGreaterThanOrEqual(60)
      expect(main.scrollTop).toBe(0)
    } finally {
      boxes.mockRestore()
    }
  })

  it('reading the later rows unfolded, a save of one leaves them where they are', async () => {
    const later = [await savedExpense(addDays(today, 2)), await savedExpense(addDays(today, 3))]
    useLayoutStore(pinia).transactionsLaterOpen = true
    // The page's top: the later rows on screen, today's position further down.
    const { main, boxes } = await readingThirtyDays('', {}, 0)
    try {
      expect(rowIds().slice(0, 2)).toEqual([later[1], later[0]])
      const held = rowIds()[0]!
      const scrolled = scrolls.length
      await editNote(later[0]!)

      expect(scrolls.slice(scrolled)).toEqual([])
      expect(main.scrollTop).toBe(0)
      expect(rowTop(held)).toBe(60)
    } finally {
      boxes.mockRestore()
    }
  })

  it("after the day's first save at the top, a search scrolled to yesterday opens at yesterday", async () => {
    // Every morning: no row today yet, the list opened at yesterday's.
    const { main, boxes } = await readingThirtyDays('', {}, 0)
    try {
      const yesterday = addDays(today, -1)
      const first = rowIds()[0]!
      expect(rowOf(first as UUID).closest('section')!.dataset.day).toBe(yesterday)
      pcAdd().click()
      await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
      await settle()
      await typeInto('transaction-amount', '12,50')
      await pickCategory()
      button('Save').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(31))
      await settle()
      expect(rowTop(rowIds()[0]!)).toBe(60)

      // The reader scrolls on to yesterday's first row (7N: no longer today's position).
      main.scrollTop = ROW
      expect(rowTop(first)).toBe(60)
      const search = document.querySelector<HTMLInputElement>('input[type=search]')!
      search.value = 'groceries'
      search.dispatchEvent(new Event('input'))
      await new Promise((r) => setTimeout(r, 300))
      await settle()

      expect(query().q).toBe('groceries')
      expect(query().at).toBe(yesterday)
    } finally {
      boxes.mockRestore()
    }
  })

  it('after a jump scrolled back up to today, each save there shows its row, and a search drops the jump', async () => {
    for (let i = 1; i <= 30; i++) await savedExpense(addDays(today, -i))
    const main = scroller()
    // Placed from the start, so the list opens at the jump as a browser has it.
    const boxes = placeRows(main)
    let top = 0
    Object.defineProperty(main, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, value)
      },
    })
    // A day brought right under the pinned area as a browser does: its first row at 60 px.
    const stub = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolls.push(this)
      const first = this.querySelector('li[data-id]')
      if (first) top = [...document.querySelectorAll('li[data-id]')].indexOf(first) * ROW
    } as Element['scrollIntoView']
    try {
      const jump = addDays(today, -10)
      await mountView(`?at=${jump}`, main)
      const opened = rowIds().find((id) => rowTop(id) === 60)!
      expect(rowOf(opened as UUID).closest('section')!.dataset.day).toBe(jump)

      // The reader scrolls back up to the top, today's position, and records two expenses.
      main.scrollTop = 0
      for (const [amount, count] of [
        ['1,11', 31],
        ['2,22', 32],
      ] as const) {
        pcAdd().click()
        await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
        await settle()
        await typeInto('transaction-amount', amount)
        await pickCategory()
        button('Save').click()
        await vi.waitFor(() => expect(rowIds()).toHaveLength(count))
        await settle()

        const newest = rowIds()[0]!
        expect(rowOf(newest as UUID).closest('section')!.dataset.day).toBe(today)
        expect(rowTop(newest)).toBe(60)
        expect(main.scrollTop).toBe(0)
      }
      expect(query().at).toBe(jump)

      // A search typed here opens where the reader is, at today: the jump goes.
      const search = document.querySelector<HTMLInputElement>('input[type=search]')!
      search.value = 'groceries'
      search.dispatchEvent(new Event('input'))
      await new Promise((r) => setTimeout(r, 300))
      await settle()
      expect(query().q).toBe('groceries')
      expect(query().at).toBeUndefined()
    } finally {
      Element.prototype.scrollIntoView = stub
      boxes.mockRestore()
    }
  })

  it('after the row read first is edited into a day above, the next row stays where it was', async () => {
    const { main, boxes, tops } = await readingThirtyDays()
    try {
      const [moved, next] = [rowIds()[10] as UUID, rowIds()[11]!]
      expect(rowTop(moved)).toBe(60)
      expect(rowTop(next)).toBe(60 + ROW)
      const scrolled = scrolls.length
      rowButton(moved).click()
      await vi.waitFor(() => expect(title()).toBe('Edit expense'))
      // Moved to today, as Save will write it once the day can be typed (Task 16).
      await useTransactionsStore(pinia).update(moved, {
        transaction_at: localMoment(`${today}T12:00:00.000+00:00`, 'UTC'),
      })
      await settle()
      await closeWithX()

      expect(rowIds()[0]).toBe(moved)
      expect(rowTop(next)).toBe(60 + ROW)
      expect(main.scrollTop).toBe(10 * ROW)
      expect(scrolls).toHaveLength(scrolled)
      expect(tops).not.toContain(0)
    } finally {
      boxes.mockRestore()
    }
  })

  it('under a search, a new row that matches by its description shows in place', async () => {
    const { main, boxes, tops } = await readingThirtyDays('?q=lolli', {
      description__user: 'lollipop',
    })
    try {
      expect(rowIds()).toHaveLength(30)
      const held = rowIds()[10]!
      const scrolled = scrolls.length
      pcAdd().click()
      await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
      await settle()
      await typeInto('transaction-amount', '2,50')
      await pickCategory()
      await typeInto('transaction-note', 'lollipops for Ann')
      button('Save').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(31))
      await settle()

      expect(rowOf(rowIds()[0] as UUID).closest('section')!.dataset.day).toBe(today)
      expect(rowTop(held)).toBe(60)
      expect(main.scrollTop).toBe(11 * ROW)
      expect(scrolls).toHaveLength(scrolled)
      expect(tops).not.toContain(0)
    } finally {
      boxes.mockRestore()
    }
  })

  it('under a search, an edited row that no longer matches goes, in place', async () => {
    const { main, boxes, tops } = await readingThirtyDays('?q=lolli', {
      description__user: 'lollipop',
    })
    try {
      const [gone, held] = [rowIds()[3] as UUID, rowIds()[10]!]
      const scrolled = scrolls.length
      rowButton(gone).click()
      await vi.waitFor(() => expect(title()).toBe('Edit expense'))
      await settle()
      await typeInto('transaction-note', 'candy')
      button('Save').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(29))
      await settle()

      expect(rowIds()).not.toContain(gone)
      expect(rowTop(held)).toBe(60)
      expect(main.scrollTop).toBe(9 * ROW)
      expect(scrolls).toHaveLength(scrolled)
      expect(tops).not.toContain(0)
    } finally {
      boxes.mockRestore()
    }
  })

  /** A new expense of 2.50 € in Groceries, typed into the dialog and saved. */
  async function saveNewExpense() {
    await openDialog({ mode: 'new', kind: 'expense' })
    await typeInto('transaction-amount', '2,50')
    await pickCategory()
    button('Save').click()
    await vi.waitFor(() => expect(dialogEl()).toBeNull())
    await settle()
  }

  it('after the search is cleared, a save reads no descriptions; the next search does', async () => {
    const reads = vi.spyOn(transactionsRepo, 'descriptions')
    await mountView('?q=lolli')
    expect(reads).toHaveBeenCalledTimes(1)
    await router.replace('/transactions')
    await settle()

    await saveNewExpense()
    expect(reads).toHaveBeenCalledTimes(1)

    await router.replace('/transactions?q=lolli')
    await settle()
    expect(reads).toHaveBeenCalledTimes(2)
  })

  it('a failed re-read of the descriptions says so until a later one works', async () => {
    await mountView('?q=lolli')
    const read = transactionsRepo.descriptions.bind(transactionsRepo)
    transactionsRepo.descriptions = () => Promise.reject(new Error('disk I/O error'))

    await saveNewExpense()
    expect(pageText()).toContain('Could not load the transactions. disk I/O error')

    transactionsRepo.descriptions = read
    await saveNewExpense()
    expect(pageText()).not.toContain('Could not load the transactions')
  })

  it('a save that makes a sub-category of a filtered category keeps the list in place', async () => {
    const groceries = (await tagsRepo.list()).find((t) => t.name === 'Groceries')!.id
    const { main, boxes, tops } = await readingThirtyDays(`?category=${groceries}`)
    try {
      expect(rowIds()).toHaveLength(30)
      const held = rowIds()[10]!
      const scrolled = scrolls.length
      // A row today in Snacks, a new sub-category of Groceries made with it, as the dialog's
      // Save writes a category created in it.
      const snacks = newShortId()
      const amount = moneyAmount(300, 2, 'EUR')
      await useTransactionsStore(pinia).create(
        {
          account_id__from: revolut,
          account_id__to: null,
          amount__from: amount,
          amount__to: amount,
          transaction_at: localMoment(`${today}T12:00:00.000+00:00`, 'UTC'),
          date_override: null,
          tags: [],
          categories: [{ category_id: snacks, amount__from: amount, amount__to: amount }],
          location_lat: null,
          location_lon: null,
          location_id: null,
        },
        [{ id: snacks, input: { kind: 'category', name: 'Snacks', parent_id: groceries } }],
      )
      await vi.waitFor(() => expect(rowIds()).toHaveLength(31))
      await settle()

      expect(rowTop(held)).toBe(60)
      expect(main.scrollTop).toBe(11 * ROW)
      expect(scrolls).toHaveLength(scrolled)
      expect(tops).not.toContain(0)
    } finally {
      boxes.mockRestore()
    }
  })

  it('the floating button is for phones only', async () => {
    await mountView()
    const fab = floatingAdd()
    expect([...fab.parentElement!.classList]).toContain('md:hidden')
    // Its row shows on the PC too: the Undo toast sits in it (Task 18).
    const corner = fab.closest('[data-add-corner]')!
    expect([...corner.classList]).toEqual(expect.arrayContaining(['sticky', 'bottom-4', 'mt-auto']))
    expect([...corner.classList]).not.toContain('md:hidden')
    // The page fills the scroller, so the corner is the screen's even on a short list.
    expect([...fab.closest('.p-card')!.classList]).toEqual(
      expect.arrayContaining(['min-h-full', 'flex', 'flex-col']),
    )
    // The PC's Add is in the toolbar, from md up.
    const pc = pcAdd().parentElement!
    expect([...pc.classList]).toEqual(expect.arrayContaining(['hidden', 'md:flex']))
    expect(pc.closest('[data-pinned]')).not.toBeNull()

    fab.click()
    await vi.waitFor(() => expect(title()).toBe('New expense'))
    expect(query()).toEqual({ new: 'expense' })
  })

  // --- Delete and Undo (§9, UX19) ---

  /** The Undo toast, in the floating button's row; null while none shows. */
  const toast = () => document.querySelector<HTMLElement>('[data-add-corner] [role=status]')
  const secondsLeft = () => toast()?.querySelector('[data-seconds-left]')?.textContent?.trim()
  /** Delete, then Delete again in the question that replaces the footer. */
  async function deleteInDialog() {
    button('Delete this transaction').click()
    await settle()
    button('Delete').click()
  }

  it('Delete removes the row and offers Undo for 10 seconds', async () => {
    const id = await savedExpense('2026-10-02')
    const other = await savedExpense('2026-10-01')
    await mountView()
    rowButton(id).click()
    await vi.waitFor(() => expect(title()).toBe('Edit expense'))
    await settle()
    // Only the countdown's: settle() and the database keep the real timers.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      await deleteInDialog()
      await settle()
      await settle()

      expect(query().edit).toBeUndefined()
      expect(dialogEl()).toBeNull()
      expect(rowIds()).toEqual([other])
      expect(await transactionsRepo.findById(id)).toBeNull()

      // In the floating button's row, at its left, taking taps the row lets through.
      const shown = toast()!
      expect(shown.textContent).toContain('Transaction deleted')
      expect(shown.classList).toContain('pointer-events-auto')
      const fab = floatingAdd()
      expect(shown.compareDocumentPosition(fab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(button('Undo')).toBeTruthy()
      expect(secondsLeft()).toBe('10 s')

      vi.advanceTimersByTime(1000)
      await settle()
      expect(secondsLeft()).toBe('9 s')
      vi.advanceTimersByTime(9000)
      await settle()
      expect(toast()).toBeNull()
      // Gone for good: the row stays deleted.
      expect(rowIds()).toEqual([other])
    } finally {
      vi.useRealTimers()
    }
  })

  it('Delete after an edit closes without asking', async () => {
    const id = await savedExpense()
    await mountView()
    await openDialog({ mode: 'edit', id })
    await typeInto('transaction-amount', '20')

    await deleteInDialog()
    await vi.waitFor(() => expect(query().edit).toBeUndefined())
    await settle()

    expect(pageText()).not.toContain('Discard your changes?')
    expect(dialogEl()).toBeNull()
    expect(router.currentRoute.value.path).toBe('/transactions')
    expect(await transactionsRepo.findById(id)).toBeNull()
    expect(toast()?.textContent).toContain('Transaction deleted')
  })

  it('Undo brings the row back in place', async () => {
    const { main, boxes, tops } = await readingThirtyDays()
    try {
      // A row above the one read first (scrolled past, opened again by its link, say).
      const [gone, held] = [rowIds()[3] as UUID, rowIds()[10]!]
      const scrolled = scrolls.length
      rowButton(gone).click()
      await vi.waitFor(() => expect(title()).toBe('Edit expense'))
      await settle()
      await deleteInDialog()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(29))
      await settle()
      expect(rowTop(held)).toBe(60)
      expect(main.scrollTop).toBe(9 * ROW)

      // Tabbed to, then pressed.
      button('Undo').focus()
      button('Undo').click()
      await vi.waitFor(() => expect(rowIds()).toHaveLength(30))
      await settle()

      expect(rowIds()[3]).toBe(gone)
      expect(rowTop(held)).toBe(60)
      expect(main.scrollTop).toBe(10 * ROW)
      expect(scrolls).toHaveLength(scrolled)
      expect(tops).not.toContain(0)
      expect(toast()).toBeNull()
      // Undo takes its own Button away: the page's scroller takes the focus.
      expect(document.activeElement).toBe(main)
      expect(await transactionsRepo.findById(gone)).not.toBeNull()
    } finally {
      boxes.mockRestore()
    }
  })

  /** Two rows, the newer one deleted in its dialog: its id, once the Undo toast shows. */
  async function deletedWithToast(): Promise<UUID> {
    const id = await savedExpense('2026-10-02')
    await savedExpense('2026-10-01')
    await mountView()
    rowButton(id).click()
    await vi.waitFor(() => expect(title()).toBe('Edit expense'))
    await settle()
    await deleteInDialog()
    await vi.waitFor(() => expect(toast()).not.toBeNull())
    return id
  }

  it('an Undo that fails says so in the toast, which offers it again', async () => {
    const id = await deletedWithToast()
    vi.spyOn(transactionsRepo, 'restore').mockRejectedValueOnce(new Error('disk full'))

    button('Undo').focus()
    button('Undo').click()
    await settle()

    expect(toast()?.textContent).toContain('Could not undo. disk full')
    expect(document.activeElement).toBe(button('Undo'))
    expect(rowIds()).not.toContain(id)
    expect(await transactionsRepo.findById(id)).toBeNull()

    // Again, and it holds.
    button('Undo').click()
    await vi.waitFor(() => expect(rowIds()).toContain(id))
    await settle()
    expect(toast()).toBeNull()
    expect(await transactionsRepo.findById(id)).not.toBeNull()
  })

  it('an Undo still running when the time runs out says how it ended', async () => {
    const id = await savedExpense('2026-10-02')
    await savedExpense('2026-10-01')
    await mountView()
    rowButton(id).click()
    await vi.waitFor(() => expect(title()).toBe('Edit expense'))
    await settle()
    // Only the countdown's: settle() and the database keep the real timers.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      await deleteInDialog()
      await settle()
      await settle()
      let fail: (e: Error) => void = () => {}
      vi.spyOn(transactionsRepo, 'restore').mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            fail = reject
          }),
      )

      // Undo in the last second; the time runs out while it runs.
      vi.advanceTimersByTime(9000)
      await settle()
      button('Undo').click()
      await settle()
      vi.advanceTimersByTime(1000)
      await settle()
      expect(toast()).not.toBeNull()

      fail(new Error('disk full'))
      await settle()
      expect(toast()?.textContent).toContain('Could not undo. disk full')
      expect(secondsLeft()).toBe('10 s')
      vi.advanceTimersByTime(1000)
      await settle()
      expect(secondsLeft()).toBe('9 s')
      expect(rowIds()).not.toContain(id)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Ctrl+Z undoes while the toast shows, not in a text field or under a dialog', async () => {
    const id = await deletedWithToast()
    const ctrlZ = (at: EventTarget) =>
      at.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          code: 'KeyZ',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )

    // In a text field the key is the field's own undo.
    const search = document.querySelector<HTMLInputElement>('input[type=search]')!
    search.focus()
    ctrlZ(search)
    await settle()
    search.blur()
    // With a dialog open, it is the dialog's.
    pcAdd().click()
    await vi.waitFor(() => expect(dialogEl()).not.toBeNull())
    await settle()
    ctrlZ(document.body)
    await settle()
    await closeWithX()
    expect(rowIds()).not.toContain(id)
    expect(toast()).not.toBeNull()

    ctrlZ(document.body)
    await vi.waitFor(() => expect(rowIds()).toContain(id))
    await settle()
    expect(toast()).toBeNull()
  })

  // --- Two deletes: each keeps its own Undo (stories-build design §4.3) ---

  describe('two deletes', () => {
    // Only the countdowns' timers are fake: settle() and the database keep the real ones. Nothing
    // here waits with vi.waitFor, which moves fake timers on at each try.
    afterEach(() => {
      vi.useRealTimers()
    })

    /** Every Undo toast, oldest first. */
    const toasts = () => [
      ...document.querySelectorAll<HTMLElement>('[data-add-corner] [role=status]'),
    ]
    const secondsOf = (t: HTMLElement) =>
      t.querySelector('[data-seconds-left]')?.textContent?.trim()
    const undoIn = (t: HTMLElement) =>
      t.querySelector<HTMLButtonElement>('button[aria-label=Undo]')!
    const ctrlZ = (at: EventTarget) =>
      at.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'z',
          code: 'KeyZ',
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    /** The faked countdowns `ms` on. */
    async function pass(ms: number) {
      vi.advanceTimersByTime(ms)
      await settle()
    }
    /** settle() until `done` holds, or a few rounds went by. */
    async function settleUntil(done: () => boolean) {
      for (let i = 0; i < 10 && !done(); i++) await settle()
    }
    /** Opens row `id` in its dialog and deletes it there. */
    async function deleteRow(id: UUID) {
      rowButton(id).click()
      await settleUntil(() => title() === 'Edit expense')
      expect(title()).toBe('Edit expense')
      await deleteInDialog()
      await settleUntil(() => !rowIds().includes(id) && dialogEl() === null)
      expect(rowIds()).not.toContain(id)
    }
    const deleted = async (id: UUID) => (await transactionsRepo.findById(id)) === null

    /**
     * A (the older delete), B and a row that stays, on the page with its countdowns faked. With
     * `twice`, A is deleted, then B 6 s later: A's toast has 4 s left, B's 10.
     */
    async function threeRows(twice = false, attachTo: Element = document.body) {
      const a = await savedExpense('2026-10-03')
      const b = await savedExpense('2026-10-02')
      const stays = await savedExpense('2026-10-01')
      await mountView('', attachTo)
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      if (twice) {
        await deleteRow(a)
        await pass(6000)
        await deleteRow(b)
        expect(toasts()).toHaveLength(2)
      }
      return { a, b, stays }
    }

    it('TXN-13.8 one delete shows its own toast for 10 seconds', async () => {
      const { a } = await threeRows()
      await deleteRow(a)

      expect(toasts()).toHaveLength(1)
      expect(toasts()[0]!.textContent).toContain('Transaction deleted')
      expect(secondsOf(toasts()[0]!)).toBe('10 s')
      await pass(9000)
      expect(secondsOf(toasts()[0]!)).toBe('1 s')
      await pass(1000)
      expect(toasts()).toHaveLength(0)
      expect(await deleted(a)).toBe(true)
    })

    it("TXN-13.8 a second delete 6 s later keeps the first toast, 4 s left, beside the second's 10 s", async () => {
      const { a, b, stays } = await threeRows(true)

      const [first, second] = toasts()
      expect(first!.textContent).toContain('Transaction deleted')
      expect(secondsOf(first!)).toBe('4 s')
      expect(second!.textContent).toContain('Transaction deleted')
      expect(secondsOf(second!)).toBe('10 s')
      expect(rowIds()).toEqual([stays])
      expect(await deleted(a)).toBe(true)
      expect(await deleted(b)).toBe(true)
    })

    it("TXN-13.8 Undo on the first toast brings the first row back and leaves the second's toast", async () => {
      const { a, b, stays } = await threeRows(true)

      undoIn(toasts()[0]!).click()
      await settleUntil(() => rowIds().includes(a))

      expect(rowIds()).toEqual([a, stays])
      expect(await deleted(a)).toBe(false)
      expect(await deleted(b)).toBe(true)
      expect(toasts()).toHaveLength(1)
      expect(secondsOf(toasts()[0]!)).toBe('10 s')
      // The toast left is B's: its Undo brings B back.
      undoIn(toasts()[0]!).click()
      await settleUntil(() => rowIds().includes(b))
      expect(rowIds()).toEqual([a, b, stays])
      expect(toasts()).toHaveLength(0)
    })

    it('TXN-13.8 Ctrl/⌘+Z with two toasts open restores the newest', async () => {
      const main = scroller()
      const { a, b, stays } = await threeRows(true, main)
      // Only the newest toast names the key.
      const [first, second] = toasts()
      expect(undoIn(first!).getAttribute('aria-keyshortcuts')).toBeNull()
      expect(undoIn(second!).getAttribute('aria-keyshortcuts')).toBe('Control+Z')

      // Pressed with the focus on A's Undo: A's toast stays, and so does the focus.
      undoIn(first!).focus()
      ctrlZ(document.activeElement!)
      await settleUntil(() => rowIds().includes(b))

      expect(rowIds()).toEqual([b, stays])
      expect(await deleted(b)).toBe(false)
      expect(await deleted(a)).toBe(true)
      expect(toasts()).toEqual([first])
      expect(secondsOf(first!)).toBe('4 s')
      expect(document.activeElement).toBe(undoIn(first!))

      // A's toast is the newest now: the key is its.
      expect(undoIn(first!).getAttribute('aria-keyshortcuts')).toBe('Control+Z')
      ctrlZ(document.activeElement!)
      await settleUntil(() => rowIds().includes(a))
      expect(rowIds()).toEqual([a, b, stays])
      expect(toasts()).toHaveLength(0)
      // Its Button went with it: the page's scroller takes the focus.
      expect(document.activeElement).toBe(main)
    })

    it("TXN-13.8 the first toast goes when its time runs out, and the second's stays", async () => {
      const { a, b } = await threeRows(true)

      await pass(3000)
      expect(toasts().map(secondsOf)).toEqual(['1 s', '7 s'])
      await pass(1000)
      expect(toasts().map(secondsOf)).toEqual(['6 s'])
      expect(await deleted(a)).toBe(true)

      // The toast left is B's.
      undoIn(toasts()[0]!).click()
      await settleUntil(() => rowIds().includes(b))
      expect(await deleted(b)).toBe(false)
      expect(await deleted(a)).toBe(true)
      expect(toasts()).toHaveLength(0)
    })

    it("TXN-13.8 a failed Undo of the first says why in its own toast, which gets 10 s again; the second's is untouched", async () => {
      const { a, b } = await threeRows(true)
      await pass(2000)
      vi.spyOn(transactionsRepo, 'restore').mockRejectedValueOnce(new Error('disk full'))

      undoIn(toasts()[0]!).click()
      await settle()

      const [first, second] = toasts()
      expect(toasts()).toHaveLength(2)
      expect(first!.textContent).toContain('Could not undo. disk full')
      expect(secondsOf(first!)).toBe('10 s')
      expect(second!.textContent).toContain('Transaction deleted')
      expect(second!.textContent).not.toContain('Could not undo')
      expect(secondsOf(second!)).toBe('8 s')
      await pass(1000)
      expect(toasts().map(secondsOf)).toEqual(['9 s', '7 s'])
      expect(await deleted(a)).toBe(true)
      expect(await deleted(b)).toBe(true)

      // Again, and it holds: A comes back, B's toast stays.
      undoIn(first!).click()
      await settleUntil(() => rowIds().includes(a))
      expect(await deleted(a)).toBe(false)
      expect(toasts()).toEqual([second])
    })

    it("TXN-13.8 the second toast's Undo works while the first's still runs", async () => {
      const { a, b, stays } = await threeRows(true)
      const restore = transactionsRepo.restore.bind(transactionsRepo)
      let go: () => void = () => {}
      const held = new Promise<void>((resolve) => {
        go = resolve
      })
      vi.spyOn(transactionsRepo, 'restore').mockImplementationOnce(async (id) => {
        await held
        await restore(id)
      })

      undoIn(toasts()[0]!).click()
      await settle()
      undoIn(toasts()[1]!).click()
      await settleUntil(() => rowIds().includes(b))
      expect(rowIds()).toEqual([b, stays])
      expect(toasts().map(secondsOf)).toEqual(['4 s'])

      go()
      await settleUntil(() => rowIds().includes(a))
      expect(rowIds()).toEqual([a, b, stays])
      expect(toasts()).toHaveLength(0)
    })

    it('PILE-08.9 TXN-13.8 two spread purchases deleted in the dialog: each Undo brings back only its own spread', async () => {
      const a = await savedExpense('2026-10-03')
      const b = await savedExpense('2026-10-02')
      await savedExpense('2026-10-01')
      await db.run(
        'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
        ['bgt000000001', 'Home', '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z'],
      )
      const moves = new SqliteBudgetMovesRepository(db, () => new Date())
      const spreadOf = (spread_of: UUID): BudgetMoveInput => ({
        made_on: '2026-10-03',
        from_budget_id: 'bgt000000001' as ShortId,
        from_date: '2026-11-03',
        to_budget_id: 'bgt000000001' as ShortId,
        to_date: '2026-10-03',
        amount: moneyAmount(500, 2, 'EUR'),
        note: 'Spread: groceries',
        spread_of,
      })
      const forA = await moves.create([spreadOf(a), spreadOf(a)])
      const forB = await moves.create([spreadOf(b)])
      const live = async () => (await moves.list()).map((m) => m.id).sort()
      await mountView()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await deleteRow(a)
      await pass(6000)
      await deleteRow(b)
      expect(toasts()).toHaveLength(2)
      expect(await live()).toEqual([])

      undoIn(toasts()[0]!).click()
      await settleUntil(() => rowIds().includes(a))
      expect(await live()).toEqual(forA.map((m) => m.id).sort())

      undoIn(toasts()[0]!).click()
      await settleUntil(() => rowIds().includes(b))
      expect(await live()).toEqual([...forA, ...forB].map((m) => m.id).sort())
    })

    it('TXN-13.8 a transaction deleted, then a correction: each Undo restores its own kind', async () => {
      const t = await savedExpense('2026-10-02')
      const c = await correctionsRepo.create({
        account_id: revolut,
        balance: moneyAmount(5000, 2, 'EUR'),
        corrected_at: localMoment('2026-10-01T15:00:00.000+00:00', 'UTC'),
      })
      await mountView()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await deleteRow(t)
      rowButton(c.id).click()
      await settleUntil(() => dialogEl()?.textContent?.includes('Edit balance correction') ?? false)
      button('Delete the correction').click()
      await settle()
      button('Delete correction').click()
      await settleUntil(() => !rowIds().includes(c.id))

      expect(toasts()).toHaveLength(2)
      const [first, second] = toasts()
      expect(first!.textContent).toContain('Transaction deleted')
      expect(second!.textContent).toContain('Correction deleted')
      expect(await correctionsRepo.findById(c.id)).toBeNull()

      // The transaction's Undo brings the transaction back, and leaves the correction deleted.
      undoIn(first!).click()
      await settleUntil(() => rowIds().includes(t))
      expect(await deleted(t)).toBe(false)
      expect(await correctionsRepo.findById(c.id)).toBeNull()
      expect(toasts()).toEqual([second])

      // The correction's brings the correction back.
      undoIn(second!).click()
      await settleUntil(() => rowIds().includes(c.id))
      expect(await correctionsRepo.findById(c.id)).not.toBeNull()
      expect(rowIds()).toEqual([t, c.id])
      expect(toasts()).toHaveLength(0)
    })

    it('TXN-13.8 after the first toast expires, the second still offers Undo and takes Ctrl/⌘+Z', async () => {
      const { a, b, stays } = await threeRows(true)

      await pass(4000)
      expect(toasts().map(secondsOf)).toEqual(['6 s'])
      const left = toasts()[0]!
      expect(undoIn(left).getAttribute('aria-keyshortcuts')).toBe('Control+Z')

      ctrlZ(document.body)
      await settleUntil(() => rowIds().includes(b))
      expect(rowIds()).toEqual([b, stays])
      expect(await deleted(b)).toBe(false)
      expect(await deleted(a)).toBe(true)
      expect(toasts()).toHaveLength(0)
    })

    it('TXN-13.8 deleting a row again while its toast shows drops the old toast and adds the new one at the end', async () => {
      const { a, b } = await threeRows(true)
      // The dialog tells the page that A was deleted again (as after an Undo another tab undid, then
      // a new delete): A's toast (4 s left) goes and a new one with 10 s comes after B's.
      const dialog = wrapper!.findComponent(TransactionDialog)
      dialog.vm.$emit('deleted', a)
      await settle()

      const shown = toasts()
      expect(shown).toHaveLength(2)
      expect(shown.map((t) => t.closest('[data-undo]')!.getAttribute('data-undo'))).toEqual([b, a])
      expect(shown.map(secondsOf)).toEqual(['10 s', '10 s'])
      // A's 4 s run out on the old toast's clock only: after 6 s B's toast has 4 s left, A's 4 s.
      await pass(6000)
      expect(shown.map(secondsOf)).toEqual(['4 s', '4 s'])
      // The newest, A's, takes the key.
      expect(undoIn(shown[1]!).getAttribute('aria-keyshortcuts')).toBe('Control+Z')
      expect(undoIn(shown[0]!).getAttribute('aria-keyshortcuts')).toBeNull()
    })

    it('TXN-13.8 delete, Undo, delete the same row again: the new toast counts from 10 s, and one toast shows', async () => {
      const a = await savedExpense('2026-10-03')
      await savedExpense('2026-10-01')
      await mountView('')
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await deleteRow(a)
      await pass(6000)
      expect(secondsOf(toasts()[0]!)).toBe('4 s')
      undoIn(toasts()[0]!).click()
      await settleUntil(() => rowIds().includes(a))
      expect(toasts()).toHaveLength(0)

      await deleteRow(a)
      const shown = toasts()
      expect(shown).toHaveLength(1)
      expect(secondsOf(shown[0]!)).toBe('10 s')
      expect(document.querySelectorAll(`[data-undo="${a}"]`)).toHaveLength(1)
      // The old toast's clock is not the new one's: 9 s on, 1 s are left, and it still shows.
      await pass(9000)
      expect(secondsOf(toasts()[0]!)).toBe('1 s')
    })

    it('TXN-13.8 the same row deleted twice in a row never shows two toasts for its id', async () => {
      const { a, b } = await threeRows(true)
      const dialog = wrapper!.findComponent(TransactionDialog)
      dialog.vm.$emit('deleted', a)
      dialog.vm.$emit('deleted', a)
      await settle()
      expect(document.querySelectorAll(`[data-undo="${a}"]`)).toHaveLength(1)
      expect(toasts().map((t) => t.closest('[data-undo]')!.getAttribute('data-undo'))).toEqual([
        b,
        a,
      ])
    })

    it('TXN-13.8 a toast stays while its own Undo runs, though a re-read of the list arrives meanwhile', async () => {
      const { a, b } = await threeRows(true)
      const store = useTransactionsStore(pinia)
      const real = store.restore.bind(store)
      let release!: () => void
      const gate = new Promise<void>((resolve) => (release = resolve))
      const spy = vi.spyOn(store, 'restore').mockImplementation(async (id) => {
        // The row is live again in the database, and the Undo has not returned yet.
        await real(id)
        store.markChanged()
        await gate
      })
      undoIn(toasts()[0]!).click()
      await settleUntil(() => rowIds().includes(a))
      await settle()
      await settle()
      // The re-read found the row live: its toast stays, since its own Undo is still running.
      expect(toasts().map((t) => t.closest('[data-undo]')!.getAttribute('data-undo'))).toEqual([
        a,
        b,
      ])
      release()
      await settleUntil(() => toasts().length === 1)
      spy.mockRestore()
      expect(toasts().map((t) => t.closest('[data-undo]')!.getAttribute('data-undo'))).toEqual([b])
    })

    it('TXN-13.8 stacked toasts stretch to one width, the key hint of the newest included', async () => {
      await threeRows(true)
      const stack = toasts()[0]!.closest('[data-undo]')!.parentElement!
      expect(stack.classList.contains('items-stretch')).toBe(true)
      expect(stack.classList.contains('items-start')).toBe(false)
      expect(toasts().every((t) => t.classList.contains('w-full'))).toBe(true)
    })

    it('TXN-13.8 a row another tab brought back loses its toast on the re-read, and the other toasts stay', async () => {
      const { a, b, stays } = await threeRows(true)
      // Another tab's merge restores A: the list re-reads (`markChanged`), and Undo would do nothing.
      await transactionsRepo.restore(a)
      useTransactionsStore(pinia).markChanged()
      await settleUntil(() => toasts().length === 1)

      expect(rowIds()).toEqual([a, stays])
      const left = toasts()
      expect(left).toHaveLength(1)
      expect(left[0]!.closest('[data-undo]')!.getAttribute('data-undo')).toBe(b)
      expect(await deleted(b)).toBe(true)
    })

    it('TXN-13.8 three deletes in a row keep three toasts; Ctrl/⌘+Z restores the newest first, each time', async () => {
      const ids = [
        await savedExpense('2026-10-04'),
        await savedExpense('2026-10-03'),
        await savedExpense('2026-10-02'),
        await savedExpense('2026-10-01'),
      ]
      await mountView()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await deleteRow(ids[0]!)
      await pass(1000)
      await deleteRow(ids[1]!)
      await pass(1000)
      await deleteRow(ids[2]!)

      const shown = toasts()
      expect(shown).toHaveLength(3)
      expect(shown.map((t) => undoIn(t).getAttribute('aria-keyshortcuts'))).toEqual([
        null,
        null,
        'Control+Z',
      ])
      ctrlZ(document.body)
      await settleUntil(() => toasts().length === 2)
      expect(toasts().map((t) => undoIn(t).getAttribute('aria-keyshortcuts'))).toEqual([
        null,
        'Control+Z',
      ])
      ctrlZ(document.body)
      await settleUntil(() => toasts().length === 1)
      ctrlZ(document.body)
      await settleUntil(() => toasts().length === 0)
      expect(rowIds()).toEqual(ids)
      for (const id of ids) expect(await deleted(id)).toBe(false)
    })

    it('TXN-13.8 a transaction deleted, then a correction: Ctrl/⌘+Z restores the correction, then the transaction', async () => {
      const t = await savedExpense('2026-10-02')
      const c = await correctionsRepo.create({
        account_id: revolut,
        balance: moneyAmount(5000, 2, 'EUR'),
        corrected_at: localMoment('2026-10-01T15:00:00.000+00:00', 'UTC'),
      })
      await mountView()
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      await deleteRow(t)
      rowButton(c.id).click()
      await settleUntil(() => dialogEl()?.textContent?.includes('Edit balance correction') ?? false)
      button('Delete the correction').click()
      await settle()
      button('Delete correction').click()
      await settleUntil(() => !rowIds().includes(c.id))
      expect(toasts()).toHaveLength(2)

      ctrlZ(document.body)
      await settleUntil(() => rowIds().includes(c.id))
      expect(await correctionsRepo.findById(c.id)).not.toBeNull()
      expect(await deleted(t)).toBe(true)
      expect(toasts()).toHaveLength(1)

      ctrlZ(document.body)
      await settleUntil(() => rowIds().includes(t))
      expect(await deleted(t)).toBe(false)
      expect(toasts()).toHaveLength(0)
    })

    it("TXN-13.8 a failed Ctrl/⌘+Z Undo of the newest is retried with the key while the first's toast stays live", async () => {
      const { a, b, stays } = await threeRows(true)
      vi.spyOn(transactionsRepo, 'restore').mockRejectedValueOnce(new Error('disk full'))

      ctrlZ(document.body)
      await settle()
      const [first, second] = toasts()
      expect(toasts()).toHaveLength(2)
      expect(second!.textContent).toContain('Could not undo. disk full')
      expect(secondsOf(second!)).toBe('10 s')
      expect(first!.textContent).not.toContain('Could not undo')
      expect(secondsOf(first!)).toBe('4 s')

      // The key still belongs to the newest toast: pressed again, B comes back.
      ctrlZ(document.body)
      await settleUntil(() => rowIds().includes(b))
      expect(rowIds()).toEqual([b, stays])
      expect(await deleted(a)).toBe(true)
      expect(toasts()).toEqual([first])
    })

    it('TXN-13.8 leaving the page takes every toast away', async () => {
      const { a, b, stays } = await threeRows(true)

      await router.push('/accounts')
      await settle()
      expect(toasts()).toHaveLength(0)
      await router.push('/transactions')
      await settleUntil(() => rowIds().length > 0)
      expect(rowIds()).toEqual([stays])
      expect(toasts()).toHaveLength(0)
      // No Undo is left to take the key either.
      ctrlZ(document.body)
      await settle()
      expect(await deleted(a)).toBe(true)
      expect(await deleted(b)).toBe(true)
    })
  })

  it('closing gives the focus back to what opened it', async () => {
    const id = await savedExpense()
    await mountView()
    const add = pcAdd()
    add.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(input('transaction-amount')))
    await closeWithX()
    expect(document.activeElement).toBe(add)

    // A row opened by a click on its content: the focus goes to the row's Button.
    rowOf(id).querySelector<HTMLElement>('[data-title]')!.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(input('transaction-amount')))
    await closeWithX()
    expect(document.activeElement).toBe(rowButton(id))

    // The floating button, too.
    const fab = floatingAdd()
    fab.click()
    await vi.waitFor(() => expect(document.activeElement).toBe(input('transaction-amount')))
    await closeWithX()
    expect(document.activeElement).toBe(fab)
  })
})
