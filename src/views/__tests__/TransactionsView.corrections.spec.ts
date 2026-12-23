import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { config, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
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
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { primeIcon } from '@/icons/sets'
import { formatMoney } from '@/format/currency'
import { addDays, todayLocal } from '@/money/dates'
import { RateService } from '@/money/rateService'
import { useAccountsStore } from '@/stores/accounts'
import { button, choose, input, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { deviceZone } from '@/db/SyncedSettingKey'
import { zoneName } from '@/format/zoneName'
import { timeInputText, zoneNote } from '@/transactions/entryInput'
import { otherZone } from '@/test-utils/zones'
import TransactionsView from '../TransactionsView.vue'

// Balance corrections on the Transactions page
// (docs/plans/2026-11-29-balance-corrections-design.md §4, §5): real stores and repositories over
// an in-memory database, a real (memory-history) router.
let transactionsRepo: TransactionsRepository
let correctionsRepo: BalanceCorrectionsRepository
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
let appliedRepo: AppliedRatesRepository
let rateService: RateService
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

const today = todayLocal()
const yesterday = addDays(today, -1)
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

describe('TransactionsView: balance corrections', () => {
  let db: Database
  let pinia: Pinia
  let router: Router
  let wrapper: VueWrapper | null = null
  let cash: ShortId
  let food: ShortId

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
    correctionsRepo = new BalanceCorrectionsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    settingsRepo = new SettingsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)
    rateService = new RateService({
      exchangeRates: new ExchangeRatesRepository(db),
      appliedRates: appliedRepo,
      providers: [],
      today: () => today,
    })
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/transactions', component: TransactionsView }],
    })
    cash = (
      await accountsRepo.create({
        name: 'Cash',
        balance: eur(0),
        tags: [],
        colour: '#336699',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
    food = (await tagsRepo.create({ kind: 'category', name: 'Food' })).id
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
    wrapper = mount(TransactionsView, {
      attachTo: document.body,
      global: { plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
    await settle()
  }

  /** An income or an expense of `cents` on Cash at `time` on `day` (Berlin). */
  function add(day: string, time: string, cents: number, income = false) {
    const amount = eur(cents)
    return transactionsRepo.create({
      account_id__from: income ? null : cash,
      account_id__to: income ? cash : null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment(`${day}T${time}:00.000+01:00`, 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: food, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
  }
  const correct = (day: string, time: string, cents: number) =>
    correctionsRepo.create({
      account_id: cash,
      balance: eur(cents),
      corrected_at: localMoment(`${day}T${time}:00.000+01:00`, 'Europe/Berlin'),
    })

  const correctionRows = () => [...document.querySelectorAll<HTMLElement>('li[data-correction]')]
  const dialog = () => document.querySelector('[role=dialog]')
  async function typeInto(id: string, text: string) {
    const field = input(id)
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }

  it('ACCT-07.16 ACCT-07.5 ACCT-07.8 corrects Cash from the statement: 150 € in the app, 123.79 € found', async () => {
    await add(yesterday, '09:00', 15000, true)
    await mountView(`?account=${cash}`)

    const correct = document.querySelector<HTMLButtonElement>(
      '[data-statement-header] [data-correct-balance]',
    )!
    expect(correct.querySelector('.pi-check-circle')).not.toBeNull()
    expect(
      document.querySelector('[data-account-balance] [data-correct-balance] .pi-check-circle'),
    ).not.toBeNull()
    correct.click()
    await settle()
    // The new-transaction dialog, Correction chosen, on the statement's account (MTKR-313).
    expect(router.currentRoute.value.query.new).toBe('correction')
    expect(button('Correction').getAttribute('aria-pressed')).toBe('true')
    expect(input('correction-account').closest('[data-correction-account]')?.textContent).toContain(
      'Cash',
    )
    // What the app has now, before anything is typed; Save is refused until an amount is.
    expect(document.querySelector('[data-before]')?.textContent).toContain(formatMoney(eur(15000)))
    button('Save').click()
    await settle()
    expect(dialog()?.textContent).toContain('Type how much the account holds.')

    await typeInto('correction-amount', '123.79')
    input('correction-amount').dispatchEvent(new Event('blur'))
    await settle()
    expect(document.querySelector('[data-before] [data-difference]')?.textContent).toContain(
      formatMoney(eur(2621)),
    )
    button('Save').click()
    await settle()
    await settle()

    expect(dialog()).toBeNull()
    const [row] = correctionRows()
    expect(row).toBeDefined()
    expect(row!.querySelector('[data-title]')!.textContent).toContain('Balance correction')
    // The amount typed in the Balance column, the difference faint beside it.
    expect(row!.querySelector('[data-balance]')!.textContent).toContain(formatMoney(eur(12379)))
    expect(row!.querySelector('[data-difference]')!.textContent).toContain(formatMoney(eur(2621)))
    expect(row!.querySelector('[data-difference] .opacity-80')).not.toBeNull()
    expect(useAccountsStore(pinia).byId.get(cash)!.balance).toEqual(eur(12379))
    const head = document.querySelector('[data-statement-header]')!
    expect(head.textContent).toContain(formatMoney(eur(12379)))
    // The day's end is the amount typed; a correction is not money out.
    const day = row!.closest('section')!
    expect(day.querySelector('[data-end]')!.textContent).toContain(formatMoney(eur(12379)))
    expect(day.querySelector('[data-flow-out]')).toBeNull()
  })

  it('ACCT-07.6 takes a balance below zero (an overdraft), typed with a minus or by Change the sign', async () => {
    await add(yesterday, '09:00', 15000, true)
    await mountView(`?account=${cash}`)
    const open = async () => {
      document
        .querySelector<HTMLButtonElement>('[data-statement-header] [data-correct-balance]')!
        .click()
      await settle()
    }

    await open()
    await typeInto('correction-amount', '-250')
    button('Save').click()
    await settle()
    await settle()
    expect(dialog()).toBeNull()
    expect(useAccountsStore(pinia).byId.get(cash)!.balance).toEqual(moneyAmount(-250, 0, 'EUR'))
    const row = correctionRows()[0]!
    // The difference stays derived: −250 counted, 150 before it.
    expect(row.querySelector('[data-difference]')!.textContent).toContain(
      formatMoney(moneyAmount(40000, 2, 'EUR')),
    )
    expect(row.querySelector('[data-balance]')!.textContent).toContain('−')

    // Typed without a sign, then turned below zero by the button (a phone's number pad has no minus).
    await open()
    await typeInto('correction-amount', '80')
    button('Change the sign').click()
    await settle()
    expect(input('correction-amount').value).toBe('-80')
    button('Save').click()
    await settle()
    await settle()
    expect(useAccountsStore(pinia).byId.get(cash)!.balance).toEqual(moneyAmount(-80, 0, 'EUR'))
  })

  it('sits among the rows by its moment, and the rows after it count from it', async () => {
    await add(yesterday, '09:00', 15000, true)
    const before = await add(today, '08:00', 1000)
    const c = await correct(today, '09:00', 10000)
    const after = await add(today, '10:00', 500)
    await mountView(`?account=${cash}`)

    const ids = [
      ...document.querySelectorAll<HTMLElement>(`section[data-day="${today}"] li[data-id]`),
    ].map((li) => li.dataset.id)
    expect(ids).toEqual([after.id, c.id, before.id])
    const balanceOf = (id: string) =>
      document.querySelector(`li[data-id="${id}"] [data-balance]`)!.textContent
    expect(balanceOf(before.id)).toContain(formatMoney(eur(14000)))
    expect(balanceOf(c.id)).toContain(formatMoney(eur(10000)))
    expect(balanceOf(after.id)).toContain(formatMoney(eur(9500)))
  })

  it('ACCT-07.11 shows "set to" in the all-accounts list, counts in no day total, and hides under a category filter', async () => {
    await add(yesterday, '09:00', 15000, true)
    await correct(today, '09:00', 12379)
    await mountView()

    const [row] = correctionRows()
    expect(row!.textContent).toContain('Cash')
    expect(row!.textContent).toContain(`set to ${formatMoney(eur(12379))}`)
    // Today holds only the correction: nothing spent or earned.
    expect(document.querySelector(`section[data-day="${today}"] [data-totals]`)).toBeNull()

    wrapper!.unmount()
    wrapper = null
    await mountView(`?category=${food}`)
    expect(correctionRows()).toEqual([])
  })

  describe("a correction's category (MTKR-291)", () => {
    /** Moves the focus as Tab would. */
    async function focus(id: string) {
      input(id).focus()
      await settle()
    }
    /** Presses a key in the focused element. */
    async function press(key: string) {
      ;(document.activeElement ?? document.body).dispatchEvent(
        new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
      )
      await settle()
    }
    const options = () =>
      [...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]')].map(
        (o) => o.textContent?.trim(),
      )
    const labelled = (categoryId: ShortId, note: string | null = null) =>
      correctionsRepo.create({
        account_id: cash,
        balance: eur(12379),
        corrected_at: localMoment(`${today}T09:00:00.000+01:00`, 'Europe/Berlin'),
        note,
        category_id: categoryId,
      })
    const openStatementCorrection = async () => {
      document
        .querySelector<HTMLButtonElement>('[data-statement-header] [data-correct-balance]')!
        .click()
      await settle()
    }

    it('TXN-11.15 every Enter in a correction note is left to the browser as a newline: none saves or confirms', async () => {
      await add(yesterday, '09:00', 15000, true)
      await mountView(`?account=${cash}`)
      await openStatementCorrection()
      await typeInto('correction-amount', '123.79')
      input('correction-amount').dispatchEvent(new Event('blur'))
      await typeInto('correction-note', 'counted twice')
      await focus('correction-note')
      expect(input('correction-note').tagName).toBe('TEXTAREA')

      for (const modifiers of [{}, { shiftKey: true }, { ctrlKey: true }, { metaKey: true }]) {
        const event = new KeyboardEvent('keydown', {
          key: 'Enter',
          code: 'Enter',
          bubbles: true,
          cancelable: true,
          ...modifiers,
        })
        document.activeElement!.dispatchEvent(event)
        await settle()
        expect(event.defaultPrevented).toBe(false)
      }
      expect(dialog()).not.toBeNull()
      expect(await correctionsRepo.list([cash])).toEqual([])
    })

    it('ACCT-07.15 offers the live, active categories, income ones too; the one picked is saved, and picking alone asks "Discard your changes?"', async () => {
      const diffs = (await tagsRepo.create({ kind: 'category', name: 'Cash differences' })).id
      await tagsRepo.create({ kind: 'category', name: 'Salary', is_income: true })
      const old = await tagsRepo.create({ kind: 'category', name: 'Old diffs' })
      await tagsRepo.archive(old.id)
      const gone = await tagsRepo.create({ kind: 'category', name: 'Gone' })
      await tagsRepo.softDelete(gone.id)
      await add(yesterday, '09:00', 15000, true)
      await mountView(`?account=${cash}`)
      await openStatementCorrection()

      await focus('correction-category')
      expect(options()).toEqual(['Cash differences', 'Food', 'Salary'])
      await typeInto('correction-category', 'cash')
      await press('Enter')
      expect(input('correction-category').value).toBe('Cash differences')
      // Picking a category is a change: closing asks first.
      button('Cancel').click()
      await settle()
      expect(dialog()?.textContent).toContain('Discard your changes?')
      button('Keep editing').click()
      await settle()

      await typeInto('correction-amount', '123.79')
      input('correction-amount').dispatchEvent(new Event('blur'))
      await settle()
      button('Save').click()
      await settle()
      await settle()
      expect(dialog()).toBeNull()
      expect((await correctionsRepo.list([cash]))[0]).toMatchObject({
        balance: eur(12379),
        category_id: diffs,
      })
    })

    it('ACCT-07.15 an edit shows the category it holds, marked "(deleted)" or "(archived)", keeps it on Save, and clears it when emptied', async () => {
      const old = (await tagsRepo.create({ kind: 'category', name: 'Old diffs' })).id
      const kept = (await tagsRepo.create({ kind: 'category', name: 'Kept diffs' })).id
      const c = await labelled(old)
      const d = await correctionsRepo.create({
        account_id: cash,
        balance: eur(10000),
        corrected_at: localMoment(`${yesterday}T09:00:00.000+01:00`, 'Europe/Berlin'),
        category_id: kept,
      })
      await tagsRepo.softDelete(old) // only a correction uses it: allowed (TAGS-07.4)
      await tagsRepo.archive(kept)
      await mountView(`?account=${cash}`)
      const openRow = async (id: string) => {
        document
          .querySelector<HTMLButtonElement>(`li[data-id="${id}"] [data-row-button]`)!
          .click()
        await settle()
      }

      await openRow(c.id)
      expect(input('correction-category').value).toBe('Old diffs (deleted)')
      await typeInto('correction-amount', '120')
      button('Save').click()
      await settle()
      await settle()
      expect(await correctionsRepo.findById(c.id)).toMatchObject({
        balance: moneyAmount(120, 0, 'EUR'),
        category_id: old,
      })

      await openRow(d.id)
      expect(input('correction-category').value).toBe('Kept diffs (archived)')
      await focus('correction-category')
      await typeInto('correction-category', '')
      button('Save').click()
      await settle()
      await settle()
      expect((await correctionsRepo.findById(d.id))!.category_id).toBeNull()
    })

    it('TXLIST-13.10 shows its category as a chip, a deleted one not', async () => {
      const cashParent = (await tagsRepo.create({ kind: 'category', name: 'Cash' })).id
      const diffs = (
        await tagsRepo.create({ kind: 'category', name: 'Cash differences', parent_id: cashParent })
      ).id
      const gone = (await tagsRepo.create({ kind: 'category', name: 'Gone' })).id
      const c = await labelled(diffs)
      const d = await correct(yesterday, '09:00', 5000)
      await correctionsRepo.update(d.id, { category_id: gone })
      await tagsRepo.softDelete(gone)
      await mountView()

      const chips = (id: string) =>
        [...document.querySelectorAll(`li[data-id="${id}"] [data-tag-chip]`)].map((e) =>
          e.textContent?.replace(/\s+/g, ' ').trim(),
        )
      expect(chips(c.id)).toEqual([expect.stringContaining('Cash differences')])
      expect(chips(d.id)).toEqual([])
    })

    it('TXLIST-13.10 shows under a filter on its category or one above it and under a search for its name; another kind or category picked hides it', async () => {
      const cashParent = (await tagsRepo.create({ kind: 'category', name: 'Cash' })).id
      const diffs = (
        await tagsRepo.create({ kind: 'category', name: 'Cash differences', parent_id: cashParent })
      ).id
      const lisbon = (await tagsRepo.create({ kind: 'journey', name: 'Lisbon' })).id
      await add(yesterday, '09:00', 15000, true)
      const c = await labelled(diffs, 'Counted')
      const shown = async (query: string) => {
        wrapper?.unmount()
        wrapper = null
        document.body.innerHTML = ''
        await mountView(query)
        await settle()
        return correctionRows().map((r) => r.dataset.id)
      }

      expect(await shown(`?category=${diffs}`)).toEqual([c.id])
      expect(await shown(`?category=${cashParent}`)).toEqual([c.id])
      expect(await shown('?q=differences')).toEqual([c.id])
      expect(await shown(`?category=${food}`)).toEqual([])
      expect(await shown(`?category=${diffs}&journey=${lisbon}`)).toEqual([])
    })
  })

  describe('a new correction in the new-transaction dialog (MTKR-313)', () => {
    /** The kinds the open dialog's switch offers, in order. */
    const kinds = () =>
      [...document.querySelectorAll('[role=dialog] .p-dialog-header .p-togglebutton')].map((b) =>
        b.textContent?.trim(),
      )
    /** The correction's account field, with its source when derived. */
    const accountField = () => document.querySelector<HTMLElement>('[data-correction-account]')!
    const addNew = async () => {
      button('New expense').click()
      await settle()
    }
    const pickKind = async (label: string) => {
      button(label).click()
      await settle()
      await settle()
    }
    const card = () =>
      accountsRepo.create({
        name: 'Card',
        balance: eur(0),
        tags: [],
        colour: '#663399',
        icon: primeIcon('credit-card'),
        grouping_id: null,
      })
    const transactionCount = async () =>
      (
        await db.exec<{ n: number }>(
          'SELECT COUNT(*) AS n FROM transactions WHERE deleted_at_utc IS NULL',
        )
      )[0]!.n

    it('ACCT-07.23 TXN-03.20 Add offers Correction as the fourth kind; Save writes a correction, never a transaction; an edit offers three kinds', async () => {
      await add(yesterday, '09:00', 15000, true)
      await mountView()
      await addNew()
      expect(kinds()).toEqual(['Expense', 'Income', 'Transfer', 'Correction'])

      await pickKind('Correction')
      expect(router.currentRoute.value.query.new).toBe('correction')
      expect(button('Correction').getAttribute('aria-pressed')).toBe('true')
      // Cash, the only account, filled in as a new transaction's would be: faint, its source named.
      expect(accountField().textContent).toContain('Cash')
      expect(accountField().textContent).toContain('your only account')
      expect(document.querySelector('[data-before]')?.textContent).toContain(formatMoney(eur(15000)))
      await typeInto('correction-amount', '80')
      input('correction-amount').dispatchEvent(new Event('blur'))
      await settle()
      button('Save').click()
      await settle()
      await settle()

      expect(dialog()).toBeNull()
      expect(router.currentRoute.value.query.new).toBeUndefined()
      expect((await correctionsRepo.list([cash])).map((c) => c.balance)).toEqual([
        moneyAmount(80, 0, 'EUR'),
      ])
      expect(await transactionCount()).toBe(1) // the income only
      expect(useAccountsStore(pinia).byId.get(cash)!.balance).toEqual(moneyAmount(80, 0, 'EUR'))

      // An edit of a transaction has a transaction's three kinds.
      const [income] = await db.exec<{ id: string }>('SELECT id FROM transactions')
      wrapper?.unmount()
      wrapper = null
      await mountView(`?edit=${income!.id}`)
      await vi.waitFor(() => expect(kinds()).toEqual(['Expense', 'Income', 'Transfer']))
    })

    /** A phone-wide window for the next mount (the dialog reads it as it is set up). */
    const onPhone = () =>
      vi.stubGlobal(
        'matchMedia',
        (query: string) =>
          ({
            matches: query === '(max-width: 767.98px)',
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
          }) as unknown as MediaQueryList,
      )
    afterEach(() => stubBrowser())
    const fieldsRoot = () => document.querySelector<HTMLElement>('[data-correction-fields]')!
    const labelTexts = () =>
      [...fieldsRoot().querySelectorAll<HTMLElement>('label, [id$="-label"]')].map((l) =>
        l.textContent?.trim(),
      )

    it('ACCT-07.20 on a PC Correction lays out like Expense: the labelled grid, I have first, then Account, Category, When, Note', async () => {
      await mountView('?new=correction')
      expect(fieldsRoot().className).toContain('grid-cols-[6rem_minmax(0,1fr)]')
      expect(labelTexts()).toEqual(['I have', 'Account', 'Category', 'When', 'Note'])
      expect(fieldsRoot().querySelector('[data-chips]')).toBeNull()
      // The account's picker is the field variant, beside its label, not above the amount.
      const order = [
        'correction-amount',
        'correction-account',
        'correction-category',
        'correction-date',
        'correction-note',
      ].map((id) => document.getElementById(id)!)
      const follows = (a: HTMLElement, b: HTMLElement) =>
        Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      expect(order.slice(1).map((el, i) => follows(order[i]!, el))).toEqual([
        true,
        true,
        true,
        true,
      ])
    })

    it('ACCT-07.21 on a phone Correction lays out like Expense: the amount, the account and category as lines, When and Note behind chips that open their field', async () => {
      onPhone()
      await mountView('?new=correction')
      const chips = () => [...fieldsRoot().querySelectorAll<HTMLElement>('[data-chips] button')]
      // No labelled form: no 6rem label column, no date field, the chips ask for them.
      expect(fieldsRoot().className).not.toContain('6rem')
      expect(document.getElementById('correction-date')).toBeNull()
      expect(document.getElementById('correction-note')).toBeNull()
      expect(chips().map((c) => c.getAttribute('aria-label'))).toEqual([
        expect.stringMatching(/^When: Now, \d\d:\d\d( [AP]M)?$/),
        'Add a note',
      ])
      expect(document.getElementById('correction-amount')).not.toBeNull()
      expect(input('correction-amount').getAttribute('aria-label')).toBe('I have')
      // The account is a line (no field box): its picker is the line variant.
      expect(
        fieldsRoot().querySelector('[data-correction-account] .p-select')?.className,
      ).toContain('border-0!')

      chips()[0]!.click()
      await settle()
      expect(document.activeElement?.id).toBe('correction-date')
      expect(document.getElementById('correction-time')).not.toBeNull()
      expect(chips().map((c) => c.getAttribute('aria-label'))).toEqual(['Add a note'])
      chips()[0]!.click()
      await settle()
      expect(document.activeElement?.id).toBe('correction-note')
      expect(chips()).toEqual([])
      // The amount typed is still saved as a correction.
      await typeInto('correction-amount', '80')
      input('correction-amount').dispatchEvent(new Event('blur'))
      await settle()
      expect(document.querySelector('[data-before]')).not.toBeNull()
    })

    it("ACCT-07.22 the statement's archived account is the correction's, faint; with no account picked, Save is refused", async () => {
      await add(yesterday, '09:00', 15000, true)
      await card()
      await accountsRepo.archive(cash)
      await mountView(`?account=${cash}`)
      document
        .querySelector<HTMLButtonElement>('[data-statement-header] [data-correct-balance]')!
        .click()
      await settle()
      await settle()
      expect(accountField().textContent).toContain('Cash (archived)')
      expect(accountField().textContent).toContain('from the statement')
      expect(document.querySelector('[data-before]')?.textContent).toContain(formatMoney(eur(15000)))

      // All accounts, two to pick from and none used yet on this device: no account is filled in.
      wrapper?.unmount()
      wrapper = null
      await accountsRepo.unarchive(cash)
      await mountView()
      await addNew()
      await pickKind('Correction')
      await typeInto('correction-amount', '80')
      input('correction-amount').dispatchEvent(new Event('blur'))
      await settle()
      button('Save').click()
      await settle()
      expect(document.getElementById('correction-account-error')?.textContent).toBe(
        'Pick the account to correct.',
      )
      expect(document.getElementById('transaction-save-reason')?.textContent?.trim()).toBe(
        'Pick the account to correct.',
      )
      expect(dialog()).not.toBeNull()
      expect(await correctionsRepo.list([cash])).toEqual([])
    })

    it('TXN-03.21 switching between an expense and Correction keeps the account, the time typed and the note; the amount and "I have" each wait for their own kind', async () => {
      await card()
      await mountView()
      await addNew()
      await choose('transaction-account', 'Card')
      await typeInto('transaction-amount', '12.50')
      input('transaction-amount').dispatchEvent(new Event('blur'))
      await typeInto('transaction-time', timeInputText('13:30'))
      input('transaction-time').dispatchEvent(new Event('blur'))
      await typeInto('transaction-note', 'wallet count')
      await settle()

      await pickKind('Correction')
      expect(accountField().textContent).toContain('Card')
      expect(accountField().textContent).not.toContain('last used')
      expect(input('correction-time').value).toBe(timeInputText('13:30'))
      expect(input('correction-note').value).toBe('wallet count')
      expect(input('correction-amount').value).toBe('')
      await typeInto('correction-amount', '80')
      input('correction-amount').dispatchEvent(new Event('blur'))
      await choose('correction-account', 'Cash')

      await pickKind('Expense')
      expect(input('transaction-amount').value).toContain('12')
      expect(input('transaction-time').value).toBe(timeInputText('13:30'))
      expect(input('transaction-note').value).toBe('wallet count')
      expect(
        document.getElementById('transaction-account')?.closest('.p-select')?.textContent,
      ).toContain('Cash')

      await pickKind('Correction')
      expect(input('correction-amount').value).toBe('80')
      expect(accountField().textContent).toContain('Cash')
    })

    it('TXN-03.21 "I have" typed for a EUR account and kept through an expense on a USD account is saved in USD, the account it lands on', async () => {
      const dollar = await accountsRepo.create({
        name: 'Dollar',
        balance: moneyAmount(0, 2, 'USD'),
        tags: [],
        colour: '#226644',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
      await mountView()
      await addNew()
      await pickKind('Correction')
      await choose('correction-account', 'Cash')
      await typeInto('correction-amount', '80')
      input('correction-amount').dispatchEvent(new Event('blur'))
      await settle()

      await pickKind('Expense')
      await choose('transaction-account', 'Dollar')
      await pickKind('Correction')
      expect(accountField().textContent).toContain('Dollar')
      button('Save').click()
      await settle()
      await settle()

      expect(dialog()).toBeNull()
      expect((await correctionsRepo.list([dollar.id])).map((c) => c.balance)).toEqual([
        moneyAmount(80, 0, 'USD'),
      ])
    })
  })

  describe('with real transitions (a Dialog listens for Escape once it has entered)', () => {
    const stubs = config.global.stubs
    beforeEach(() => {
      config.global.stubs = { ...stubs, transition: false }
    })
    afterEach(() => {
      config.global.stubs = stubs
    })

    it("Escape in the date's calendar closes the calendar, not the dialog", async () => {
      await add(yesterday, '09:00', 15000, true)
      await mountView(`?account=${cash}`)
      document
        .querySelector<HTMLButtonElement>('[data-statement-header] [data-correct-balance]')!
        .click()
      await settle()
      const pick = button('Pick a date')
      pick.click()
      await settle()
      expect(pick.getAttribute('aria-expanded')).toBe('true')
      // As a browser sends it: one event, from a key on the day shown inside the calendar (drawn
      // outside the dialog), heard on its way by the popover and by every listener on the document.
      const key = { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }
      document
        .querySelector<HTMLElement>('.p-popover [aria-selected=true]')!
        .dispatchEvent(new KeyboardEvent('keydown', key))
      await settle()
      expect(pick.getAttribute('aria-expanded')).toBe('false')
      // The new-transaction dialog, Correction chosen, is still open (MTKR-313): in the address.
      expect(router.currentRoute.value.query.new).toBe('correction')
      expect(dialog()?.textContent).toContain('I have')
      // With the calendar closed, Escape closes the dialog (nothing was typed).
      document.body.dispatchEvent(new KeyboardEvent('keydown', key))
      await settle()
      await settle()
      expect(router.currentRoute.value.query.new).toBeUndefined()
    })
  })

  describe("the category's list, with real transitions", () => {
    const stubs = config.global.stubs
    beforeEach(() => {
      config.global.stubs = { ...stubs, transition: false }
    })
    afterEach(() => {
      config.global.stubs = stubs
    })

    it('ACCT-07.15 Escape in the open category list closes the list, not the dialog', async () => {
      await add(yesterday, '09:00', 15000, true)
      await mountView(`?account=${cash}`)
      document
        .querySelector<HTMLButtonElement>('[data-statement-header] [data-correct-balance]')!
        .click()
      await settle()
      // The dialog has entered and placed its own focus before the field takes it, as a user's
      // tap comes after the dialog opened: the Escape below is pressed in the focused field.
      await vi.waitFor(() => expect(dialog()!.contains(document.activeElement)).toBe(true))
      await settle()
      const field = input('correction-category')
      field.focus()
      await vi.waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('true'))
      expect(document.activeElement).toBe(field)
      // As a browser sends it: one event, heard by the input's own handler and on its way by
      // every listener on the document.
      const key = { code: 'Escape', key: 'Escape', bubbles: true, cancelable: true }
      field.dispatchEvent(new KeyboardEvent('keydown', key))
      await settle()
      // The new-transaction dialog, Correction chosen, stays open (MTKR-313): in the address.
      expect(router.currentRoute.value.query.new).toBe('correction')
      expect(dialog()?.textContent).toContain('I have')
      await vi.waitFor(() => expect(field.getAttribute('aria-expanded')).toBe('false'))
    })
  })

  it('finds a correction by its note', async () => {
    await add(yesterday, '09:00', 15000, true)
    const c = await correctionsRepo.create({
      account_id: cash,
      balance: eur(12379),
      corrected_at: localMoment(`${today}T09:00:00.000+01:00`, 'Europe/Berlin'),
      note: 'Counted my pockets',
    })
    await correct(today, '10:00', 12000) // no note: not found
    await mountView('?q=pockets')
    await settle()
    expect(correctionRows().map((r) => r.dataset.id)).toEqual([c.id])
  })

  it('ACCT-08.4 edits a correction from its row, and deletes it with Undo', async () => {
    await add(yesterday, '09:00', 15000, true)
    const c = await correct(today, '09:00', 12379)
    await mountView(`?account=${cash}`)

    correctionRows()[0]!.querySelector<HTMLButtonElement>('[data-row-button]')!.click()
    await settle()
    expect(dialog()?.textContent).toContain('Edit balance correction')
    expect(input('correction-amount').value).toBe('123.79')
    await typeInto('correction-amount', '120')
    button('Save').click()
    await settle()
    await settle()
    // Kept as typed: 120, the currency's decimals added only when shown.
    const typed = moneyAmount(120, 0, 'EUR')
    expect((await correctionsRepo.findById(c.id))!.balance).toEqual(typed)
    expect(useAccountsStore(pinia).byId.get(cash)!.balance).toEqual(typed)

    correctionRows()[0]!.querySelector<HTMLButtonElement>('[data-row-button]')!.click()
    await settle()
    button('Delete the correction').click()
    await settle()
    button('Delete correction').click()
    await settle()
    await settle()
    expect(correctionRows()).toEqual([])
    expect(useAccountsStore(pinia).byId.get(cash)!.balance).toEqual(eur(15000))
    expect(document.querySelector('[data-add-corner]')!.textContent).toContain('Correction deleted')

    button('Undo').click()
    await settle()
    await settle()
    expect(correctionRows()).toHaveLength(1)
    expect(useAccountsStore(pinia).byId.get(cash)!.balance).toEqual(typed)
  })

  it("TZ-10.1 a new correction's zone is the device's, faint; another picked keeps now's instant there", async () => {
    await add(yesterday, '09:00', 15000, true)
    await mountView(`?account=${cash}`)
    document
      .querySelector<HTMLButtonElement>('[data-statement-header] [data-correct-balance]')!
      .click()
    await settle()
    const shown = () => document.querySelector('[role=dialog] [data-zone-shown]')!
    expect(shown().textContent).toContain(zoneName(deviceZone()!))
    expect(shown().classList.contains(DERIVED_CLASS)).toBe(true)
    expect(shown().closest('[title]')?.getAttribute('title')).toBe("This device's zone")

    const before = Date.now()
    // A zone other than this device's: "Tbilisi time (UTC+4)" is the option "Tbilisi (UTC+4)".
    const other = otherZone(new Date())
    await choose('correction-zone', other.words.replace(' time (', ' ('))
    expect(shown().textContent?.trim()).toBe(other.words)
    expect(shown().classList.contains(DERIVED_CLASS)).toBe(false)
    await typeInto('correction-amount', '120')
    input('correction-amount').dispatchEvent(new Event('blur'))
    await settle()
    button('Save').click()
    await settle()
    await settle()

    const [saved] = await correctionsRepo.list([cash])
    expect(saved!.corrected_at.zone).toBe(other.zone)
    expect(zoneNote(saved!.corrected_at)).toBe(other.words)
    // The moment the dialog opened, to the second: now's instant, told in Tbilisi.
    const at = new Date(saved!.corrected_at.local).getTime()
    expect(at).toBeLessThanOrEqual(Date.now())
    expect(before - at).toBeLessThan(60_000)
  })

  it('TZ-10.1 an edit that only picks another zone keeps the wall clock, and is saved', async () => {
    await add(yesterday, '09:00', 15000, true)
    const c = await correct(yesterday, '18:00', 12379)
    await mountView(`?account=${cash}`)

    correctionRows()[0]!.querySelector<HTMLButtonElement>('[data-row-button]')!.click()
    await settle()
    const shown = () => document.querySelector('[role=dialog] [data-zone-shown]')!
    expect(shown().textContent?.trim()).toBe('Berlin time (UTC+1)')
    expect(shown().classList.contains(DERIVED_CLASS)).toBe(false)
    await choose('correction-zone', 'Tbilisi (UTC+4)')
    expect(input('correction-time').value).toBe(timeInputText('18:00'))
    button('Save').click()
    await settle()
    await settle()

    expect(dialog()).toBeNull()
    expect((await correctionsRepo.findById(c.id))!.corrected_at).toEqual(
      localMoment(`${yesterday}T18:00:00.000+04:00`, 'Asia/Tbilisi'),
    )
  })
})
