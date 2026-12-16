import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { button, input, settle, stubBrowser } from '@/components/tags/__tests__/dom'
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
import { decimalSeparator } from '@/format/currency'
import { primeIcon } from '@/icons/sets'
import { todayLocal } from '@/money/dates'
import { useLayoutStore } from '@/stores/layout'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { byId, tag as tagFixture } from '@/tags/__tests__/fixtures'
import {
  newDraft,
  resolveDraft,
  setAccount,
  setTag,
  setWhen,
  type DraftContext,
  type TransactionDraft,
} from '@/transactions/draft'
// The kind the dialog reports: a transaction's, or Correction (MTKR-313).
import type { DialogKind as TransactionKind, UrlDialogTarget } from '@/transactions/dialogUrl'
import type { DialogTarget } from '@/views/useTransactionDialog'
import { ACCOUNTS, mountWith, seedStores } from '../../__tests__/fixtures'
import DialogFieldsPc from '../DialogFieldsPc.vue'
import DialogFieldsPhone from '../DialogFieldsPhone.vue'
import TransactionDialog from '../TransactionDialog.vue'
import { chipId } from '../EntryChips.vue'

// The phone layout (2a, UX1–6) over real stores and repositories, as the PC spec has them.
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

const PHONE_QUERY = '(max-width: 767.98px)'
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

/**
 * A phone-wide window: only the phone query matches. `rotate(false)` turns it wide (a phone in
 * landscape crosses `md`), telling the query's listeners as a browser does.
 */
function stubPhone() {
  const listeners = new Set<(e: { matches: boolean }) => void>()
  let phone = true
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        get matches() {
          return query === PHONE_QUERY && phone
        },
        media: query,
        addEventListener: (_: string, l: (e: { matches: boolean }) => void) => {
          if (query === PHONE_QUERY) listeners.add(l)
        },
        removeEventListener: (_: string, l: (e: { matches: boolean }) => void) =>
          listeners.delete(l),
      }) as unknown as MediaQueryList,
  )
  return {
    rotate(matches: boolean) {
      phone = matches
      for (const l of listeners) l({ matches })
    },
  }
}

/** A visualViewport `height` tall, as a phone reports it with its keyboard open. */
function stubViewport(height: number) {
  const listeners = new Set<() => void>()
  const viewport = {
    height,
    offsetTop: 0,
    addEventListener: (type: string, l: () => void) => type === 'resize' && listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
  }
  vi.stubGlobal('visualViewport', viewport)
  return {
    resize(next: number) {
      viewport.height = next
      for (const l of listeners) l()
    },
  }
}

describe('TransactionDialog on the phone', () => {
  let db: Database
  let pinia: Pinia
  let wrapper: VueWrapper | null = null
  const target = ref<DialogTarget | UrlDialogTarget | null>(null)
  const dialog = ref<{ hasChanges: boolean; askDiscard(): void } | null>(null)
  const events = { close: 0 }
  let revolut: ShortId
  let cash: ShortId
  let groceries: ShortId
  let viewport: ReturnType<typeof stubViewport>
  let media: ReturnType<typeof stubPhone>

  const tag = async (kind: TagKind, name: string, details?: Partial<TagDetailValues>) =>
    (await tagsRepo.create({ kind, name, details: details && { ...noDetails(), ...details } })).id
  const account = async (name: string, currency: string) =>
    (
      await accountsRepo.create({
        name,
        balance: zeroMoney(currency),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    stubBrowser()
    media = stubPhone()
    // The number pad is open: 500 px of the window show above it.
    viewport = stubViewport(500)
    db = await newMigratedDb()
    transactionsRepo = new TransactionsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    settingsRepo = new SettingsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)

    revolut = await account('Revolut', 'EUR')
    cash = await account('Cash', 'EUR')
    groceries = await tag('category', 'Groceries')
    await tag('merchant', 'Rewe', { default_category_id: groceries })
    useLayoutStore().lastAccounts = { from: revolut, to: null }

    target.value = null
    events.close = 0
    const Host = defineComponent({
      setup: () => () =>
        h(TransactionDialog, {
          ref: dialog,
          target: target.value,
          listAccountId: null,
          onClose: () => events.close++,
          onKind: (kind: TransactionKind) => {
            target.value = { mode: 'new', kind }
          },
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
  })

  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    await db.close()
  })

  async function open(next: DialogTarget | UrlDialogTarget) {
    target.value = next
    await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
    await settle()
  }
  const openNew = (kind: TransactionKind = 'expense') => open({ mode: 'new', kind })
  const dialogEl = () => document.querySelector<HTMLElement>('[role=dialog]')!
  const activeId = () => document.activeElement?.id
  /** The faint − or + before the amount; null for none. */
  const sign = () =>
    input('transaction-amount').parentElement!.querySelector('[data-amount-sign]')?.textContent ??
    null
  const reasonLine = () => document.getElementById('transaction-save-reason')
  /** Types into the field `id`, as keystrokes do: an input event, no blur. */
  async function typeInto(id: string, text: string) {
    const field = input(id)
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  /** Moves the focus as a tap would: the field left behind gets its blur. */
  async function focusOn(id: string) {
    input(id).focus()
    await settle()
  }
  /** Presses a key in the focused element. */
  async function press(key: string) {
    const at = document.activeElement ?? document.body
    at.dispatchEvent(
      new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
    )
    await settle()
  }

  it('turning the phone wide keeps an amount typed and not committed yet', async () => {
    await openNew()
    await typeInto('transaction-amount', '12,50')

    // Landscape crosses md: the PC's fields replace the phone's, with no blur on the way out.
    media.rotate(false)
    await settle()

    expect(dialogEl().querySelector('[data-chips]')).toBeNull()
    expect(input('transaction-amount').value).toBe('12.50')
    await focusOn('transaction-category')
    await typeInto('transaction-category', 'gro')
    await press('Enter')
    button('Save').click()
    await settle()
    const [row] = await transactionsRepo.list()
    expect(row!.amount__from).toEqual(eur(1250))
  })

  it('TXN-14.13 the category field shows the leaf alone on the phone, the full path from md up', async () => {
    const food = await tag('category', 'Food')
    await tagsRepo.create({ kind: 'category', name: 'Restaurants', parent_id: food })
    await openNew()
    await focusOn('transaction-category')
    await typeInto('transaction-category', 'restau')
    await press('Enter')
    expect(input('transaction-category').value).toBe('Restaurants')

    media.rotate(false)
    await settle()
    expect(input('transaction-category').value).toBe('Food › Restaurants')
  })

  it('the amount takes the focus as the dialog opens, not as the phone turns', async () => {
    await openNew()
    expect(activeId()).toBe('transaction-amount')
    await focusOn('transaction-category')

    media.rotate(false)
    await settle()
    expect(activeId()).not.toBe('transaction-amount')

    // Turned back: no field takes the focus, so no keyboard comes up uninvited.
    await focusOn('transaction-category')
    media.rotate(true)
    await settle()
    expect(activeId()).not.toBe('transaction-amount')
  })

  it('the Place and Journey chips give one row a place and a journey', async () => {
    await tag('location', 'Rewe Alexanderplatz')
    const lisbon = await tag('journey', 'Lisbon')
    await openNew()
    await typeInto('transaction-amount', '12,50')

    // A tapped chip opens its picker, focused; it stays open with the pick, as the value. (jsdom
    // has no geolocation: the chip says the position is not available.)
    button('Place: Position not available').click()
    await settle()
    expect(activeId()).toBe('transaction-place')
    await typeInto('transaction-place', 'rewe a')
    await press('Enter')
    expect(input('transaction-place').value).toBe('Rewe Alexanderplatz')

    button('Add a journey').click()
    await settle()
    expect(activeId()).toBe('transaction-journey')
    await typeInto('transaction-journey', 'lis')
    await press('Enter')
    expect(input('transaction-journey').value).toBe('Lisbon')

    await focusOn('transaction-category')
    await typeInto('transaction-category', 'gro')
    await press('Enter')
    button('Save').click()
    await settle()

    const [row] = await transactionsRepo.list()
    expect(row!.location_id).not.toBeNull()
    expect(row!.journey_id).toBe(lisbon)
    // One row, not "from now on": the device's journey switch stays off.
    expect(useLayoutStore().onJourney).toBe(false)
  })

  it('the Journey chip gives one expense a journey and leaves the switch off', async () => {
    const lisbon = await tag('journey', 'Lisbon', { start_date: todayLocal() })
    await openNew()
    // The offer stands right above Save on the phone too.
    const offer = () => document.querySelector('[data-journey-offer]')
    expect(offer()?.textContent).toContain('Lisbon is under way. Join it on this device?')
    expect(offer()!.compareDocumentPosition(button('Save'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    await typeInto('transaction-amount', '12,50')

    // One row: the chip, not the offer.
    button('Add a journey').click()
    await settle()
    await typeInto('transaction-journey', 'lis')
    await press('Enter')
    expect(input('transaction-journey').value).toBe('Lisbon')
    await focusOn('transaction-category')
    await typeInto('transaction-category', 'gro')
    await press('Enter')
    button('Save').click()
    await settle()

    const [row] = await transactionsRepo.list()
    expect(row!.journey_id).toBe(lisbon)
    expect(useLayoutStore().onJourney).toBe(false)
    // The next expense starts with no journey, and Lisbon has been offered already.
    target.value = null
    await settle()
    await openNew()
    expect(button('Add a journey')).toBeDefined()
    expect(offer()).toBeNull()
  })

  it('puts Save above the keyboard', async () => {
    await openNew()

    const root = dialogEl()
    expect(root.style.getPropertyValue('--vv-height')).toBe('500px')
    expect(root.style.getPropertyValue('--vv-top')).toBe('0px')
    // An important height would beat the variable: the dialog is as tall as the viewport.
    expect(root.className).not.toContain('h-dvh!')
    expect(root.className).toContain('max-md:h-[var(--vv-height,100dvh)]!')

    viewport.resize(320)
    await settle()
    expect(root.style.getPropertyValue('--vv-height')).toBe('320px')

    // Save alone in the footer, full width; ✕ is the way out.
    expect(button('Save').classList).toContain('w-full')
    expect(() => button('Cancel')).toThrow()
  })

  it('the number pad by default, the full keyboard by the setting', async () => {
    await openNew()
    expect(input('transaction-amount').getAttribute('inputmode')).toBe('decimal')

    useLayoutStore().amountKeyboard = 'full'
    await settle()

    expect(input('transaction-amount').getAttribute('inputmode')).toBe('text')
  })

  it('the amount has the focus and the sign of the kind', async () => {
    await openNew()
    expect(activeId()).toBe('transaction-amount')
    // The largest text on screen, named by its currency, its faint guide in the same size.
    expect(input('transaction-amount').className).toContain('text-4xl')
    expect(input('transaction-amount').getAttribute('aria-label')).toBe('Amount in EUR')
    const guide = input('transaction-amount').parentElement!.querySelector('[data-amount-guide]')!
    // The sign leads the guide: on the digits' line, in their size, so it follows a shrunk font.
    expect(guide.textContent).toBe(`−000${decimalSeparator()}00€`)
    expect(guide.querySelector('[data-amount-sign]')?.textContent).toBe('−')
    expect(guide.className).toContain('text-4xl')
    expect(sign()).toBe('−')

    button('Income').click()
    await settle()
    expect(sign()).toBe('+')

    button('Transfer').click()
    await settle()
    expect(sign()).toBeNull()
  })

  it('the kind switch stands in for the title, which stays for screen readers', async () => {
    await openNew()

    const title = dialogEl().querySelector('h2')!
    expect(title.textContent?.trim()).toBe('New expense')
    expect(title.classList).toContain('sr-only')
    expect(dialogEl().getAttribute('aria-labelledby')).toBe(title.id)
    // ✕ at the top left, then the switch (a new one's fourth kind: a balance correction, MTKR-313).
    const header = dialogEl().querySelector('.p-dialog-header')!
    expect([...header.querySelectorAll('button')].map((b) => b.textContent?.trim())).toEqual([
      'Close',
      'Expense',
      'Income',
      'Transfer',
      'Correction',
    ])
  })

  it('the fields in the order of 2a: amount, account, merchant, category, chips', async () => {
    await openNew()

    const at = (el: Element) => [...dialogEl().querySelectorAll('*')].indexOf(el)
    const chipRow = dialogEl().querySelector('[data-chips]')!
    const order = [
      input('transaction-amount'),
      input('transaction-currency'),
      dialogEl().querySelector('#transaction-account')!,
      input('transaction-merchant'),
      input('transaction-category'),
      chipRow,
    ].map(at)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    // The account as a line: "from Revolut · last used".
    expect(dialogEl().querySelector('#transaction-account')!.textContent).toMatch(
      /from\s*Revolut\s*· last used/,
    )
  })

  it('a tapped chip opens its field, focused, and leaves the row', async () => {
    await openNew()
    expect(input('transaction-tags')).toBeNull()

    button('Tags').click()
    await settle()

    expect(activeId()).toBe('transaction-tags')
    expect(() => button('Tags')).toThrow()
    // Above the chip row.
    const chipRow = dialogEl().querySelector('[data-chips]')!
    expect(
      input('transaction-tags').compareDocumentPosition(chipRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()

    // It stays open while another opens.
    button('Note').click()
    await settle()
    expect(activeId()).toBe('transaction-note')
    expect(input('transaction-tags')).not.toBeNull()
  })

  it('a refused Save focuses the field and says why right above Save', async () => {
    await openNew()
    await vi.waitFor(() => expect(activeId()).toBe('transaction-amount'))
    const amount = input('transaction-amount')
    amount.value = '12,50'
    amount.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    button('Save').click()
    await settle()

    expect(await transactionsRepo.list()).toEqual([])
    expect(activeId()).toBe('transaction-category')
    expect(reasonLine()?.textContent?.trim()).toBe('Pick a category to save')
    // The reason line sits right above Save.
    expect(reasonLine()!.compareDocumentPosition(button('Save'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('an income: Merchant behind a Button, the account "to"', async () => {
    await openNew('income')
    expect(input('transaction-merchant')).toBeNull()
    // No account used for incomes yet: the line still says which side it is.
    expect(dialogEl().querySelector('#transaction-account')!.textContent?.trim()).toBe(
      'To which account?',
    )
    useLayoutStore().lastAccounts = { from: revolut, to: cash }
    await settle()
    expect(dialogEl().querySelector('#transaction-account')!.textContent).toMatch(
      /^\s*to\s*Cash\s*· last used/,
    )

    button('Merchant').click()
    await settle()

    expect(activeId()).toBe('transaction-merchant')
  })

  it('a transfer: from and to, no currency, no Journey chip', async () => {
    await openNew('transfer')

    expect(dialogEl().querySelector('#transaction-account-from')!.textContent).toMatch(
      /^\s*from\s*Revolut/,
    )
    expect(dialogEl().querySelector('#transaction-account-to')!.textContent?.trim()).toBe(
      'To which account?',
    )
    expect(input('transaction-currency')).toBeNull()
    const chips = [...dialogEl().querySelectorAll('[data-chips] button')].map((b) =>
      b.textContent?.trim(),
    )
    expect(chips).not.toContain('Journey')
    expect(chips).toContain('Tags')
  })

  it('TXN-03.23 TXN-14.15 on the phone a transfer\'s Merchant, Category and Place wait under "More fields" under To, and its chips have no Place', async () => {
    await openNew('transfer')
    const chips = () =>
      [...dialogEl().querySelectorAll('[data-chips] button')].map((b) => b.textContent?.trim())
    expect(input('transaction-merchant')).toBeNull()
    expect(input('transaction-category')).toBeNull()
    expect(input('transaction-place')).toBeNull()
    expect(() => button('Add a merchant')).toThrow()
    expect(document.getElementById(chipId('place'))).toBeNull()
    expect(chips()).toEqual(expect.arrayContaining(['Tags', 'Note']))

    button('More fields: merchant, category and place').click()
    await settle()
    expect(() => button('More fields: merchant, category and place')).toThrow()
    const at = (id: string) => [...dialogEl().querySelectorAll('*')].indexOf(input(id))
    // Under To, together, before the chip row; no focus goes in (a phone's list and keyboard stay shut).
    expect(at('transaction-account-to')).toBeLessThan(at('transaction-merchant'))
    expect(at('transaction-merchant')).toBeLessThan(at('transaction-category'))
    expect(at('transaction-category')).toBeLessThan(at('transaction-place'))
    expect(at('transaction-place')).toBeLessThan(
      [...dialogEl().querySelectorAll('*')].indexOf(dialogEl().querySelector('[data-chips]')!),
    )
    expect(document.activeElement?.id).not.toBe('transaction-merchant')
    expect(input('transaction-merchant').getAttribute('aria-expanded')).not.toBe('true')
    expect(document.querySelectorAll('.p-autocomplete-overlay')).toHaveLength(0)
    expect(document.getElementById(chipId('place'))).toBeNull()

    // An expense keeps its Category and Merchant in view, and its Place chip.
    button('Expense').click()
    await settle()
    expect(input('transaction-category')).not.toBeNull()
    expect(document.getElementById(chipId('place'))).not.toBeNull()
  })

  it('TXN-11.9 a refused save opens and focuses the second amount', async () => {
    // A KZT card paying GEL, with no rate known: the account amount must be typed.
    useLayoutStore().lastAccounts = { from: await account('Kaspi', 'KZT'), to: null }
    await openNew()
    await typeInto('transaction-amount', '18')
    await focusOn('transaction-currency')
    await typeInto('transaction-currency', 'GEL')
    await focusOn('transaction-category')
    await typeInto('transaction-category', 'gro')
    await press('Enter')
    // Not typed: the dashed Button stands for it.
    expect(input('transaction-second-amount')).toBeNull()
    expect(dialogEl().querySelector('button[data-amount-button]')?.textContent).toContain(
      'no rate · type it',
    )

    button('Save').click()
    await settle()

    const reason = 'Type the amount in KZT to save'
    expect(reasonLine()?.textContent?.trim()).toBe(reason)
    expect(activeId()).toBe('transaction-second-amount')
    expect(input('transaction-second-amount').getAttribute('aria-invalid')).toBe('true')
    expect(dialogEl().querySelector('button[data-amount-button]')).toBeNull()
    expect(await transactionsRepo.list()).toEqual([])

    // Left empty, it is the Button again, still marked; the next Save opens it again.
    await focusOn('transaction-category')
    expect(input('transaction-second-amount')).toBeNull()
    const dashed = dialogEl().querySelector('button[data-amount-button]')!
    expect(dashed.getAttribute('aria-invalid')).toBe('true')
    expect(dashed.classList).toContain('border-red-500!') // the red border itself
    button('Save').click()
    await settle()
    expect(activeId()).toBe('transaction-second-amount')
  })

  it('a fee in one currency shows both amounts, so it reopens as saved', async () => {
    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: cash,
      amount__from: eur(10000),
      amount__to: eur(9950),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: groceries, amount__from: eur(10000), amount__to: eur(9950) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
    await open({ mode: 'edit', id: saved.id })

    expect(input('transaction-amount').value).toBe('100.00')
    expect(input('transaction-second-amount').value).toBe('99.50')
    expect(dialog.value!.hasChanges).toBe(false)
  })

  it('an edited row with an auto note shows it read-only after the chips; a new one never', async () => {
    const auto = { source: 'bank statement', text: 'POS 4021 REWE MARKT GMBH BERLIN' }
    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: null,
      amount__from: eur(1250),
      amount__to: eur(1250),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: groceries, amount__from: eur(1250), amount__to: eur(1250) }],
      location_lat: null,
      location_lon: null,
      location_id: null,
      description__auto: auto,
    })
    await open({ mode: 'edit', id: saved.id })

    const note = document.getElementById('transaction-auto-note') as HTMLTextAreaElement
    expect(note.readOnly).toBe(true)
    expect(note.value).toBe('POS 4021 REWE MARKT GMBH BERLIN\nStatement: bank statement')
    expect(document.querySelector('label[for="transaction-auto-note"]')?.textContent?.trim()).toBe(
      'Auto note',
    )
    // After the row of chips, not behind one.
    const chips = dialogEl().querySelector('[data-chips]')!
    expect(chips.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(dialog.value!.hasChanges).toBe(false)

    target.value = null
    await settle()
    await openNew()
    expect(document.getElementById('transaction-auto-note')).toBeNull()
  })

  /** The chip whose accessible name starts with `name`. */
  const chip = (name: string) =>
    [...dialogEl().querySelectorAll<HTMLButtonElement>('[data-chips] button')].find((b) =>
      b.getAttribute('aria-label')?.startsWith(name),
    )

  it('the When and Accounted-for chips open their fields', async () => {
    await openNew()
    expect(input('transaction-date')).toBeNull()

    chip('When:')!.click()
    await settle()
    expect(activeId()).toBe('transaction-date')
    expect(input('transaction-time')).not.toBeNull()
    expect(chip('When:')).toBeUndefined()

    chip('Accounted for another day')!.click()
    await settle()
    expect(activeId()).toBe('transaction-override')
    await typeInto('transaction-override', '2026-11-03')
    await focusOn('transaction-date')
    expect(input('transaction-override').value).toBe('2026-11-03')

    // Remove: the field goes, its chip comes back, focused (a Button: no keyboard comes up).
    button('Not accounted for another day').click()
    await settle()
    expect(input('transaction-override')).toBeNull()
    expect(document.activeElement).toBe(chip('Accounted for another day'))
  })

  it('a refused Save on a bad date focuses it, its text selected', async () => {
    await openNew()
    await typeInto('transaction-amount', '12,50')
    await focusOn('transaction-category')
    await typeInto('transaction-category', 'gro')
    await press('Enter')
    chip('When:')!.click()
    await settle()
    await typeInto('transaction-date', '2026-02-30')

    button('Save').click()
    await settle()

    const reason = 'Not a date: type it as 2026-10-24'
    expect(await transactionsRepo.list()).toEqual([])
    expect(reasonLine()?.textContent?.trim()).toBe(reason)
    expect(activeId()).toBe('transaction-date')
    const date = input('transaction-date')
    expect([date.selectionStart, date.selectionEnd]).toEqual([0, '2026-02-30'.length])
  })

  it('a bad time typed on the PC opens its chip when the phone turns narrow, and refuses Save', async () => {
    media.rotate(false)
    await openNew()
    await typeInto('transaction-amount', '12,50')
    await focusOn('transaction-time')
    await typeInto('transaction-time', '25:00')

    // Back to portrait: the phone's fields replace the PC's, the When chip open with the time.
    media.rotate(true)
    await settle()

    expect(dialogEl().querySelector('[data-chips]')).not.toBeNull()
    expect(input('transaction-time').value).toBe('25:00')
    expect(document.getElementById('transaction-time-error')?.textContent?.trim()).toBe(
      'Not a time: type it as 14:32',
    )
    button('Save').click()
    await settle()
    expect(reasonLine()?.textContent?.trim()).toBe('Not a time: type it as 14:32')
    expect(activeId()).toBe('transaction-time')
    expect(await transactionsRepo.list()).toEqual([])
  })

  it('a currency that is not a code survives turning the phone wide, and refuses Save there', async () => {
    await openNew()
    await typeInto('transaction-amount', '12,50')
    await focusOn('transaction-currency')
    await typeInto('transaction-currency', 'E U')
    await focusOn('transaction-category')

    media.rotate(false)
    await settle()

    const reason = 'A currency code has no spaces.'
    expect(dialogEl().querySelector('[data-chips]')).toBeNull()
    expect(input('transaction-currency').value).toBe('E U')
    expect(document.getElementById('transaction-currency-error')?.textContent?.trim()).toBe(reason)
    button('Save').click()
    await settle()
    expect(reasonLine()?.textContent?.trim()).toBe(reason)
    expect(activeId()).toBe('transaction-currency')
    expect(await transactionsRepo.list()).toEqual([])
  })

  it('a bad date survives turning the phone wide, and refuses Save there', async () => {
    await openNew()
    await typeInto('transaction-amount', '12,50')
    await focusOn('transaction-category')
    await typeInto('transaction-category', 'gro')
    await press('Enter')
    chip('When:')!.click()
    await settle()
    await typeInto('transaction-date', '2026-02-30')

    media.rotate(false)
    await settle()

    expect(dialogEl().querySelector('[data-chips]')).toBeNull()
    expect(input('transaction-date').value).toBe('2026-02-30')
    button('Save').click()
    await settle()
    expect(reasonLine()?.textContent?.trim()).toBe('Not a date: type it as 2026-10-24')
    expect(activeId()).toBe('transaction-date')
    expect(await transactionsRepo.list()).toEqual([])
  })

  describe('unparsed text in the second amount', () => {
    /** A KZT card paying 18 lari, at a stored rate: the KZT amount is derived (3,600 ₸). */
    async function payLari() {
      useLayoutStore().lastAccounts = { from: await account('Kaspi', 'KZT'), to: null }
      await appliedRepo.setManual(todayLocal(), 'GEL', 'KZT', 200)
      await openNew()
      await typeInto('transaction-amount', '18')
      await focusOn('transaction-currency')
      await typeInto('transaction-currency', 'GEL')
      await focusOn('transaction-category')
      await typeInto('transaction-category', 'gro')
      await press('Enter')
    }
    /** The dashed Button standing for the derived amount: tapped, it is the field. */
    async function tapSecondAmount() {
      const dashed = [...dialogEl().querySelectorAll('button')].find((b) =>
        b.textContent?.includes('tap to type'),
      )
      expect(dashed?.textContent).toContain('3,600.00')
      dashed!.click()
      await settle()
    }

    it.each([
      ['not committed yet', false],
      ['committed', true],
    ])('survives turning the phone wide (%s), and refuses Save', async (_, committed) => {
      await payLari()
      await tapSecondAmount()
      await typeInto('transaction-second-amount', '12a')
      if (committed) await focusOn('transaction-category')

      media.rotate(false)
      await settle()

      // The PC's field shows the text and why, not the derived amount.
      expect(dialogEl().querySelector('[data-chips]')).toBeNull()
      expect(input('transaction-second-amount').value).toBe('12a')
      expect(document.getElementById('transaction-second-amount-error')?.textContent?.trim()).toBe(
        'Not an amount',
      )
      button('Save').click()
      await settle()
      expect(reasonLine()?.textContent?.trim()).toBe('Not an amount')
      expect(activeId()).toBe('transaction-second-amount')
      expect(await transactionsRepo.list()).toEqual([])
    })

    it('typed on the PC, stays a field when the phone turns narrow', async () => {
      media.rotate(false)
      await payLari()
      await focusOn('transaction-second-amount')
      await typeInto('transaction-second-amount', '12a')
      await focusOn('transaction-category')

      media.rotate(true)
      await settle()

      // Not the dashed Button with the derived amount: the field, with the text and why.
      expect(input('transaction-second-amount').value).toBe('12a')
      button('Save').click()
      await settle()
      expect(reasonLine()?.textContent?.trim()).toBe('Not an amount')
      expect(activeId()).toBe('transaction-second-amount')
      expect(await transactionsRepo.list()).toEqual([])
    })
  })
})

describe('DialogFieldsPhone', () => {
  const OPENED = localMoment('2026-11-01T14:32:00.000+01:00', 'Europe/Berlin')
  const rewe = tagFixture('Rewe', { kind: 'merchant' })
  const reweAlex = tagFixture('Rewe Alexanderplatz', { kind: 'location' })
  const groceries = tagFixture('Groceries')
  const lisbon = tagFixture('Lisbon', { kind: 'journey' })
  const TAGS = [rewe, reweAlex, groceries, lisbon]
  /** At Rewe Alexanderplatz: the place from the position, Rewe from the place, its category. */
  const atRewe: DraftContext = {
    accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
    tagsById: byId(...TAGS),
    details: new Map<ShortId, TagDetailValues>([
      [reweAlex.id, { ...noDetails(), merchant_id: rewe.id }],
      [rewe.id, { ...noDetails(), default_category_id: groceries.id }],
    ]),
    listAccountId: null,
    lastAccounts: { from: null, to: null },
    openedAt: OPENED,
    today: '2026-11-01',
    baseCurrency: 'EUR',
    matchedPlace: reweAlex.id,
    journey: null,
    rate: () => null,
  }
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    stubBrowser()
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  function mountFields(component: object, draft: TransactionDraft, ctx: DraftContext = atRewe) {
    const pinia = createPinia()
    seedStores(pinia, TAGS)
    wrapper = mountWith(
      component,
      { draft, resolved: resolveDraft(draft, ctx), stored: null, block: null },
      pinia,
    )
    return wrapper
  }
  /** The source line under the input `id`, as the input's description names it. */
  const sourceOf = (id: string) => {
    const described = wrapper!.find(`#${id}`).attributes('aria-describedby')
    return described === undefined ? null : wrapper!.find(`#${described}`).text()
  }

  it('a refusal at a field behind a chip opens it first', async () => {
    mountFields(DialogFieldsPhone, newDraft('expense', OPENED))
    expect(wrapper!.find('#transaction-note').exists()).toBe(false)

    await (wrapper!.vm as unknown as { reveal(id: string): Promise<void> }).reveal(
      'transaction-note',
    )

    expect(wrapper!.find('#transaction-note').exists()).toBe(true)
    expect(wrapper!.findAll('[data-chips] button').map((b) => b.text())).not.toContain('Note')
  })

  it('a refusal at the time or the accounted-for day opens its chip first', async () => {
    mountFields(DialogFieldsPhone, newDraft('expense', OPENED))
    const fields = wrapper!.vm as unknown as { reveal(id: string): Promise<void> }
    expect(wrapper!.find('#transaction-time').exists()).toBe(false)

    // The When chip holds two inputs: the time opens it too.
    await fields.reveal('transaction-time')
    expect(wrapper!.find('#transaction-time').exists()).toBe(true)
    expect(wrapper!.find('#transaction-date').exists()).toBe(true)

    await fields.reveal('transaction-override')
    expect(wrapper!.find('#transaction-override').exists()).toBe(true)
  })

  it('a derived merchant and category say their source in a line under them', () => {
    mountFields(DialogFieldsPhone, newDraft('expense', OPENED))

    expect((wrapper!.find('#transaction-merchant').element as HTMLInputElement).value).toBe('Rewe')
    expect(sourceOf('transaction-merchant')).toBe('from the place Rewe Alexanderplatz')
    expect((wrapper!.find('#transaction-category').element as HTMLInputElement).value).toBe(
      'Groceries',
    )
    expect(sourceOf('transaction-category')).toBe("Rewe's default")
    // Faint, like the account line's "· last used"; the title stays for a mouse.
    expect(wrapper!.find('#transaction-category-source').classes()).toContain('text-gray-500')
    expect(wrapper!.find('[title="from the place Rewe Alexanderplatz"]').exists()).toBe(true)
  })

  it('no reset Buttons over values typed where derived ones were (Pavel, 2026-11-03)', async () => {
    let d = newDraft('expense', OPENED)
    d = setAccount(d, 'from', ACCOUNTS[2]!.id)
    d = setTag(setTag(setTag(d, 'place', null), 'merchant', rewe.id), 'category', null)
    d = setTag(d, 'journey', null)
    d = setWhen(d, { day: '2026-10-31', time: '09:05' })
    mountFields(DialogFieldsPhone, d, {
      ...atRewe,
      journey: lisbon.id,
      lastAccounts: { from: ACCOUNTS[1]!.id, to: null },
    })
    const fields = wrapper!.vm as unknown as { reveal(id: string): Promise<void> }
    for (const id of ['transaction-date', 'transaction-place', 'transaction-journey']) {
      await fields.reveal(id)
    }
    await settle()

    expect(wrapper!.find('#transaction-place').exists()).toBe(true)
    expect(wrapper!.find('#transaction-journey').exists()).toBe(true)
    const resets = wrapper!
      .findAll('button')
      .filter((b) => (b.attributes('aria-label') ?? b.text()).startsWith('Reset'))
    expect(resets).toEqual([])
  })

  it('a typed merchant has no source line; the category it gives still has', () => {
    mountFields(DialogFieldsPhone, setTag(newDraft('expense', OPENED), 'merchant', rewe.id))

    expect(sourceOf('transaction-merchant')).toBeNull()
    expect(wrapper!.find('#transaction-merchant-source').exists()).toBe(false)
    expect(sourceOf('transaction-category')).toBe("Rewe's default")
  })

  it('the PC names the source in the title only', () => {
    mountFields(DialogFieldsPc, newDraft('expense', OPENED))

    expect(wrapper!.find('[title="from the place Rewe Alexanderplatz"]').exists()).toBe(true)
    expect(wrapper!.find('#transaction-merchant-source').exists()).toBe(false)
    expect(wrapper!.text()).not.toContain("Rewe's default")
  })

  it('a journey under way, opened from its chip, says its source in a line under it', async () => {
    mountFields(DialogFieldsPhone, newDraft('expense', OPENED), { ...atRewe, journey: lisbon.id })
    await (wrapper!.vm as unknown as { reveal(id: string): Promise<void> }).reveal(
      'transaction-journey',
    )

    expect((wrapper!.find('#transaction-journey').element as HTMLInputElement).value).toBe('Lisbon')
    expect(sourceOf('transaction-journey')).toBe('under way')
  })

  it('the PC has a Journey field, but not on a transfer', () => {
    mountFields(DialogFieldsPc, newDraft('expense', OPENED), { ...atRewe, journey: lisbon.id })
    const journey = wrapper!.find('#transaction-journey')
    expect((journey.element as HTMLInputElement).value).toBe('Lisbon')
    expect(wrapper!.find('label[for="transaction-journey"]').text()).toBe('Journey')
    expect(wrapper!.find('[title="under way"]').exists()).toBe(true)
    wrapper!.unmount()

    mountFields(DialogFieldsPc, newDraft('transfer', OPENED), { ...atRewe, journey: lisbon.id })
    expect(wrapper!.find('#transaction-journey').exists()).toBe(false)
  })
})
