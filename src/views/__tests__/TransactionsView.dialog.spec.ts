import { describe, it, expect, beforeEach, beforeAll, afterEach, afterAll, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { RouterView, createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { button, input, pageText, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import type { Database } from '@/db/Database'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import { newId, type UUID } from '@/db/uuid'
import { primeIcon } from '@/icons/sets'
import { useLayoutStore } from '@/stores/layout'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { DialogTarget } from '../useTransactionDialog'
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

class FakeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

describe('TransactionsView: the dialog in the URL', () => {
  let db: Database
  let pinia: Pinia
  let router: Router
  let wrapper: VueWrapper | null = null
  let revolut: ShortId

  beforeAll(() => {
    stubBrowser()
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    Element.prototype.scrollIntoView = function () {} as Element['scrollIntoView']
  })
  afterAll(() => {
    vi.unstubAllGlobals()
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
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

  async function mountView(query = '') {
    await router.push(`/transactions${query}`)
    await router.isReady()
    // Under a RouterView, as in the app: the route guards belong to the routed component.
    wrapper = mount(defineComponent({ render: () => h(RouterView) }), {
      attachTo: document.body,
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
  /** A saved expense, for the edit tests. */
  async function savedExpense(): Promise<UUID> {
    const groceries = (await tagsRepo.list()).find((t) => t.name === 'Groceries')!.id
    const amount = moneyAmount(1250, 2, 'EUR')
    return (
      await transactionsRepo.create({
        account_id__from: revolut,
        account_id__to: null,
        amount__from: amount,
        amount__to: amount,
        transaction_at: localMoment('2026-10-01T12:00:00.000+00:00', 'UTC'),
        date_override: null,
        tags: [],
        categories: [{ category_id: groceries, amount__from: amount, amount__to: amount }],
        location_lat: null,
        location_lon: null,
        location_id: null,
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
    expect(pageText()).toContain('Discard changes?')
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
    expect(pageText()).not.toContain('Discard changes?')
    expect(router.currentRoute.value.path).toBe('/transactions')
  })

  it('Save closes without asking', async () => {
    await mountView('?new=expense')
    await typeInto('transaction-amount', '12,50')
    await pickCategory()
    button('Save').click()
    await vi.waitFor(() => expect(query().new).toBeUndefined())
    await settle()
    expect(pageText()).not.toContain('Discard changes?')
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
})
