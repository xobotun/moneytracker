import { vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import App from '@/App.vue'
import { setBudgetRepositories } from '@/budgets/init'
import { Database } from '@/db/Database'
import { zeroMoney } from '@/db/MoneyAmount'
import { runMigrations } from '@/db/migrations'
import { STAGING_MIGRATIONS } from '@/db/migrations/staging'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import {
  BalanceCorrectionsRepository,
  type BalanceCorrectionInput,
} from '@/db/repositories/BalanceCorrectionsRepository'
import { CurrencyFormatsRepository } from '@/db/repositories/CurrencyFormatsRepository'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import { ImagesRepository } from '@/db/repositories/ImagesRepository'
import { ImportLinesRepository } from '@/db/repositories/ImportLinesRepository'
import { ImportRulesRepository } from '@/db/repositories/ImportRulesRepository'
import { ImportStagingRepository } from '@/db/repositories/ImportStagingRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import type { Account, BalanceCorrection, Transaction } from '@/db/types'
import { setDateTimeDisplay } from '@/format/date'
import { primeIcon } from '@/icons/sets'
import { routes } from '@/router'
import { startAppWide } from '@/startupWork'
import { useAccountsStore } from '@/stores/accounts'
import { useCurrencyFormatsStore } from '@/stores/currencyFormats'
import { useLayoutStore } from '@/stores/layout'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { useTagsStore } from '@/stores/tags'
import { useTimeSettingsStore } from '@/stores/timeSettings'
import { useTransactionsStore } from '@/stores/transactions'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  button,
  choose as chooseIn,
  pageText,
  settle,
  stubBrowser,
} from '@/components/tags/__tests__/dom'

// The journey helper: a page tested the way a person uses it. It mounts the real
// `App.vue` (the shell, the router with the app's `routes`, the real stores) over
// a migrated in-memory database, and is driven by what the page shows: a Button's
// label, a field's label, the page's text. Design: docs/plans/2026-12-10-stories-build-design.md §3.5.
//
// A journey spec starts with the `@/db/init` stand-in (a `vi.mock` must sit in the
// spec itself, so the helper cannot do it for it):
//
//   vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)
//
// and each test goes `const j = await startJourney()` ... `await j.unmount()`
// (in `afterEach`). Every journey starts from an empty database, a fresh Pinia and
// its own app-wide listeners, and `unmount` leaves none of them behind.
//
// Conventions that keep a journey honest:
//  - Seed before the first `goTo` (or start on a `path` away from the page under test): a page
//    reads its data when it mounts. `goTo` to the address the journey is on leaves and re-enters it.
//    `goTo` to the same page with another path or query (`/accounts` then `/accounts?view=1`) reuses
//    the page, so a store that a seed changed meanwhile stays stale: pass `{ remount: true }` to leave
//    and re-enter the page whatever the address.
//  - Every `notSee` comes after a positive `see` of the same render or a database check, so a page
//    that has not read yet cannot pass it.
//  - Dates read day first on a 24-hour clock whatever the machine's locale (the weekday and month
//    names still follow it).
//
// Only Date is faked (`toFake: ['Date']`): the async SQLite build and `settle()`
// need real timers. A rate is never fetched (`fetch` fails) unless a test seeds
// applied rates through `held.appliedRates`.

export interface Journey {
  /**
   * Opens `path`. `{ remount: true }` leaves the page and re-enters it, so it reads its stores again
   * (a seed written after the page mounted shows); without it the router reuses a page it is on, and
   * only the address the journey is already at is left and re-entered.
   */
  goTo(path: string, options?: { remount?: boolean }): Promise<void>
  /** The phone's Back: one step back in the router's history. */
  back(): Promise<void>
  /** The address the app is at now (path and query), what a reload would open again. */
  address(): string
  /** Clicks a Button by its label or `aria-label` (in the topmost open dialog when there is one). */
  click(name: string): Promise<void>
  /** Types `value` into the field named by the `<label>` that reads `label`, and leaves it. */
  fill(label: string, value: string): Promise<void>
  /**
   * Waits until a field labelled `label` is on the page (a page that reads before it draws, such as
   * the Import page after a drop), polling every 20 ms for up to `timeoutMs` of real time (10 s by default);
   * throws naming the label, with the page's text, when it never appears.
   */
  waitForField(label: string, timeoutMs?: number): Promise<void>
  /** Waits until an element matching `selector` is on the page; the same bounded wait as `waitForField`. */
  waitFor(selector: string, timeoutMs?: number): Promise<void>
  /** Waits until `text` is on the page (a page just entered may still show the one before). */
  waitForText(text: string, timeoutMs?: number): Promise<void>
  /** Picks `option` in the Select named by the `<label>` that reads `label`. */
  choose(label: string, option: string): Promise<void>
  /** Throws, with the page's text, when `text` is not on the page. */
  see(text: string): void
  notSee(text: string): void
  /**
   * The rows (their text) of the day section whose header reads `dayHeader`: in the topmost open dialog
   * when one is open, on the page otherwise.
   */
  rowsUnder(dayHeader: string): string[]
  seed: {
    account(input: { name: string; currency: string; is_cash?: boolean }): Promise<Account>
    transaction(input: TransactionCreateInput): Promise<Transaction>
    correction(input: BalanceCorrectionInput): Promise<BalanceCorrection>
  }
  /** Unmounts the app, runs `startAppWide`'s stop, closes both databases and resets the globals. */
  unmount(): Promise<void>
}

export interface JourneyOptions {
  /** An ISO instant: the clock of the journey. 2026-11-14T11:00:00Z (12:00 Berlin) by default. */
  now?: string
  /** The route the app starts on; '/' by default. */
  path?: string
}

/** A field's input id, from the `<label>` that reads `label`. */
function fieldId(label: string): string {
  const found = [...document.querySelectorAll('label')].find((l) => l.textContent?.trim() === label)
  const id = found?.getAttribute('for')
  if (!found || !id) throw new Error(`no field labelled "${label}"\n${pageText()}`)
  return id
}

/**
 * `settle()`, then until the page's text has stayed the same for 20 ms (an error after 1 s): a
 * dialog that a click closed leaves the page on an animation frame after the click's own
 * tasks (jsdom runs them every 16 ms, a loaded machine later).
 */
async function settleFrame(what: string): Promise<void> {
  await settle()
  let last = pageText()
  let still = 0
  for (let waited = 0; still < 2; waited += 20) {
    if (waited >= 1000) {
      throw new Error(`the page text kept changing for 1 s after ${what}:\n${pageText()}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
    const now = pageText()
    still = now === last ? still + 1 : 0
    last = now
  }
  await settle()
}

/**
 * Polls `check` every 20 ms until it holds; throws `what`, `after N ms` and the page's text once
 * `timeoutMs` of real time has passed (`performance.now()`: a journey fakes Date and may set it far away).
 */
async function pollUntil(check: () => boolean, what: string, timeoutMs: number): Promise<void> {
  const started = performance.now()
  for (;;) {
    if (check()) return
    if (performance.now() - started >= timeoutMs) {
      throw new Error(`${what} after ${timeoutMs} ms\n${pageText()}`)
    }
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

export async function startJourney(options: JourneyOptions = {}): Promise<Journey> {
  const { now = '2026-11-14T11:00:00Z', path = '/' } = options
  // Cleanup steps, in the order they ran; `teardown` runs them in reverse and does not stop at a
  // step that throws, so a failed start or unmount leaves nothing behind.
  const undo: (() => void | Promise<void>)[] = []
  const teardown = async (): Promise<void> => {
    let failure: unknown = null
    for (const step of undo.splice(0).reverse()) {
      try {
        await step()
      } catch (e) {
        failure ??= e
      }
    }
    if (failure !== null) throw failure
  }
  try {
    return await build(now, path, undo, teardown)
  } catch (e) {
    await teardown().catch(() => undefined)
    throw e
  }
}

/** The globals a journey stubs: only these are put back at the end, never the spec's own other stubs. */
const STUBBED_GLOBALS = ['matchMedia', 'ResizeObserver', 'IntersectionObserver', 'fetch'] as const

async function build(
  now: string,
  path: string,
  undo: (() => void | Promise<void>)[],
  unmount: () => Promise<void>,
): Promise<Journey> {
  const savedGlobals = STUBBED_GLOBALS.map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  )
  undo.push(() => {
    for (const [name, descriptor] of savedGlobals) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete (globalThis as Record<string, unknown>)[name]
    }
  })
  vi.useFakeTimers({ toFake: ['Date'] })
  undo.push(() => {
    vi.useRealTimers()
  })
  vi.setSystemTime(new Date(now))
  stubBrowser()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal('fetch', async () => {
    throw new TypeError('Failed to fetch')
  })
  Element.prototype.scrollIntoView = function () {} as Element['scrollIntoView']
  undo.push(() => {
    delete (Element.prototype as Partial<Element>).scrollIntoView
  })
  undo.push(() => setDateTimeDisplay({ time: 'system', date: 'system' }))
  // Per-device state (the sync's identity, credentials) lives in the browser's storage.
  const clearStorage = () => {
    for (const store of [() => window.localStorage, () => window.sessionStorage]) {
      try {
        store().clear()
      } catch {
        // storage blocked: nothing to clear
      }
    }
  }
  clearStorage()
  undo.push(clearStorage)

  // The budget repositories are built over the database on first use: never carry them over.
  setBudgetRepositories(null)
  undo.push(() => setBudgetRepositories(null))

  const pinia = createPinia()
  setActivePinia(pinia)
  const db = await newMigratedDb()
  undo.push(() => db.close())
  const stagingDb = new Database()
  undo.push(() => stagingDb.close())
  await stagingDb.init()
  await runMigrations(stagingDb, STAGING_MIGRATIONS)
  undo.push(() => {
    for (const key of Object.keys(held) as (keyof typeof held)[]) held[key] = null
  })
  held.db = db
  held.settings = new SettingsRepository(db)
  held.syncedSettings = new SyncedSettingsRepository(db)
  held.tags = new TagsRepository(db)
  held.tagDetails = new TagDetailsRepository(db)
  held.accounts = new AccountsRepository(db)
  held.accountGroupings = new AccountGroupingsRepository(db)
  held.transactions = new TransactionsRepository(db)
  held.balanceCorrections = new BalanceCorrectionsRepository(db)
  held.importLines = new ImportLinesRepository(db)
  held.importRules = new ImportRulesRepository(db)
  held.stagingDb = stagingDb
  held.staging = new ImportStagingRepository(stagingDb)
  held.appliedRates = new AppliedRatesRepository(db)
  held.exchangeRates = new ExchangeRatesRepository(db)
  held.currencyFormats = new CurrencyFormatsRepository(db)
  held.images = new ImagesRepository(db)
  held.rateService = { ensure: async () => 0, ensureMany: async () => 0 }

  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(path)
  await router.isReady()

  // What main.ts hydrates before it mounts.
  const layout = useLayoutStore(pinia)
  await Promise.all([
    layout.hydrate(),
    useMoneySettingsStore(pinia).hydrate(),
    useTimeSettingsStore(pinia).hydrate(),
    useCurrencyFormatsStore(pinia).load(),
  ])
  // Dates read "1 Nov" and times "09:00" whatever the machine's locale: the layout's own settings
  // (hydration writes them over anything set before it), the way a person picks them in Settings.
  await layout.setTimeFormat('24h')
  await layout.setDateFormat('day-first')

  // Stop this journey's stores: their watchers would read through the next one's repositories.
  undo.push(async () => {
    for (const s of [useTransactionsStore(pinia), useAccountsStore(pinia), useTagsStore(pinia)])
      s.$dispose()
    // Reads still running in the background finish before the databases close.
    await new Promise((resolve) => setTimeout(resolve, 10))
  })

  const host = document.createElement('div')
  document.body.appendChild(host)
  undo.push(() => {
    host.remove()
    document.body.innerHTML = ''
  })
  const wrapper: VueWrapper = mount(App, {
    attachTo: host,
    global: {
      plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]],
      stubs: { transition: false }, // a Dialog listens for Escape only once it has entered
    },
  })
  const stopAppWide = startAppWide()
  undo.push(() => {
    if (!wrapper.vm.$.isUnmounted) wrapper.unmount()
    stopAppWide()
  })
  await settle()

  /** Each seeded write one millisecond after the one before, so lists come in seed order. */
  const tick = () => vi.setSystemTime(Date.now() + 1)

  return {
    async goTo(to, options) {
      if (router.currentRoute.value.fullPath === to) {
        // The address the journey is on: leave it and come back, so the page reads again.
        // `replace` both ways: the history keeps its one entry for the address, and Back
        // reaches the page before.
        await router.replace('/journey-reload-detour')
        await router.replace(to)
      } else if (options?.remount) {
        // Another address of the page it is on would be reused: go through the detour, which leaves
        // no entry of its own (`push` then `replace`), so Back reaches the page before.
        await router.push('/journey-reload-detour')
        await router.replace(to)
      } else {
        await router.push(to)
      }
      await settleFrame(`going to ${to}`)
    },
    async back() {
      router.back()
      await settleFrame('Back')
    },
    address: () => router.currentRoute.value.fullPath,
    async click(name) {
      button(name).click()
      await settleFrame(`clicking "${name}"`)
    },
    async fill(label, value) {
      const field = document.getElementById(fieldId(label)) as HTMLInputElement
      field.value = value
      field.dispatchEvent(new Event('input'))
      // The person moves on to the next field: formatted amounts and dates take their value here.
      field.dispatchEvent(new Event('blur'))
      await settle()
    },
    async waitForField(label, timeoutMs = 10_000) {
      await pollUntil(
        () =>
          [...document.querySelectorAll('label')].some(
            (l) => l.textContent?.trim() === label && l.getAttribute('for'),
          ),
        `no field labelled "${label}"`,
        timeoutMs,
      )
    },
    async waitFor(selector, timeoutMs = 10_000) {
      await pollUntil(
        () => document.querySelector(selector) !== null,
        `nothing matches "${selector}"`,
        timeoutMs,
      )
    },
    async waitForText(text, timeoutMs = 10_000) {
      await pollUntil(() => pageText().includes(text), `"${text}" is not on the page`, timeoutMs)
    },
    async choose(label, option) {
      await chooseIn(fieldId(label), option)
    },
    see(text) {
      if (!pageText().includes(text))
        throw new Error(`"${text}" is not on the page:\n${pageText()}`)
    },
    notSee(text) {
      if (pageText().includes(text)) throw new Error(`"${text}" is on the page:\n${pageText()}`)
    },
    rowsUnder(dayHeader) {
      // The day's own date as the header writes it ("Thu, 1 Oct"), or its ISO day: the whole
      // text, never a part of it ("Thu, 1 Oct" is not "Thu, 15 Oct").
      // Every list by day has `[data-day-header]` on the `h3` (the Budget page's counted rows) or
      // around it (the Transactions list); the budget lists leave `data-day` empty.
      const headerOf = (day: Element) =>
        day.querySelector('h3[data-day-header], [data-day-header] h3')
      // With a dialog open the search stays in the topmost one (the page behind it has days of its own).
      const dialogs = document.querySelectorAll('[role="dialog"]')
      const scope: ParentNode = dialogs[dialogs.length - 1] ?? document
      const section = [...scope.querySelectorAll<HTMLElement>('section[data-day]')].find(
        (day) => {
          const header = headerOf(day)
          return (
            (day.dataset.day !== '' && day.dataset.day === dayHeader) ||
            [...(header?.children ?? [])].some((part) => part.textContent?.trim() === dayHeader) ||
            (header?.textContent ?? '').replace(/\s+/g, ' ').trim() === dayHeader
          )
        },
      )
      if (!section) throw new Error(`no day "${dayHeader}"\n${pageText()}`)
      return [...section.querySelectorAll('li')].map((li) =>
        (li.textContent ?? '').replace(/\s+/g, ' ').trim(),
      )
    },
    seed: {
      async account({ name, currency, is_cash = false }) {
        tick()
        return held.accounts!.create({
          name,
          balance: zeroMoney(currency),
          tags: [],
          colour: '#3b82f6',
          icon: primeIcon('wallet'),
          grouping_id: null,
          is_cash,
        })
      },
      async transaction(input) {
        tick()
        return held.transactions!.create(input)
      },
      async correction(input) {
        tick()
        return held.balanceCorrections!.create(input)
      },
    },
    unmount,
  }
}
