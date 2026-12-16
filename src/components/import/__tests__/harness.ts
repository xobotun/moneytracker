import { vi } from 'vitest'
import type { Component } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { Database } from '@/db/Database'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney } from '@/db/MoneyAmount'
import { STAGING_MIGRATIONS } from '@/db/migrations/staging'
import { runMigrations } from '@/db/migrations'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { CurrencyFormatsRepository } from '@/db/repositories/CurrencyFormatsRepository'
import { ExchangeRatesRepository } from '@/db/repositories/ExchangeRatesRepository'
import { ImagesRepository } from '@/db/repositories/ImagesRepository'
import { ImportLinesRepository } from '@/db/repositories/ImportLinesRepository'
import {
  ImportRulesRepository,
  type ImportRuleInput,
} from '@/db/repositories/ImportRulesRepository'
import { ImportStagingRepository } from '@/db/repositories/ImportStagingRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository, type TagCreateInput } from '@/db/repositories/TagsRepository'
import {
  TransactionsRepository,
  type TransactionCreateInput,
} from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { TagDetailValues, Transaction } from '@/db/types'
import { setDateTimeDisplay } from '@/format/date'
import { primeIcon } from '@/icons/sets'
import { csv, row } from '@/import/__tests__/csvFixtures'
import { setYieldForTests } from '@/import/yieldToMain'
import type { KeptEdit, ReviewLine } from '@/import/types'
import { routes } from '@/router'
import { useAccountsStore } from '@/stores/accounts'
import { useImportStore, type StagedFileView } from '@/stores/importReview'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { held } from '@/components/budgets/__tests__/dbInitMock'

// The component-test harness of the Import page (page plan, "Component-test recipe"): the real
// import store and engine over a migrated in-memory app database and an in-memory staging
// database, behind `@/db/init`, with a small household seeded. The device is in Berlin whatever
// the machine's zone (a file's `zone_note` and today's date do not vary by machine), dates show
// day first ("1 Nov"), times on a 24-hour clock, whatever the machine's locale. Every statement
// line is made up. Each spec starts with:
//
//   vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)
//   let h: ImportHarness
//   beforeEach(async () => { h = await setupImportHarness() })
//   afterEach(() => teardownImportHarness(h))

/** Today in every Import harness test: 28 Nov 2026, 12:00 in Berlin (11:00 UTC). */
export const IMPORT_HARNESS_NOW = new Date('2026-11-28T11:00:00.000Z')
export const BERLIN = 'Europe/Berlin'
/** The parts of a Revolut CSV the month names. */
export const CURRENT_PART = 'revolut-csv|Current|EUR|'
export const RAINY_PART = 'revolut-csv|Deposit|EUR|Rainy day'

export interface ImportHarnessIds {
  revolut: ShortId // account Revolut EUR
  rainy: ShortId // account Rainy day (a Revolut pocket)
  holiday: ShortId // account Holiday (a Revolut pocket)
  joint: ShortId // account Joint EUR
  cash: ShortId // account Cash EUR, a cash account
  idbank: ShortId // account idbank AMD
  food: ShortId // category Food
  groceries: ShortId // category Groceries, under Food
  household: ShortId // category Household
  fees: ShortId // category Bank fees: the answer for fees
  taxes: ShortId // category Taxes: the answer for withheld tax
  interest: ShortId // category Interest, an income one
  cashWithdrawal: ShortId // category Cash withdrawal
  savings: ShortId // category Savings
  rewe: ShortId // merchant Rewe, synonym REWE.de, default category Groceries
}

/** The refs of the month's staged lines and the ids of Pavel's typed rows `month()` made. */
export interface ImportHarnessMonth {
  file: StagedFileView
  refs: {
    rewe: string // REWE.de −31.20, 1 Nov 10:05:12: adds to the typed Rewe row
    lidl: string // Lidl −12.34, 3 Nov: new, its category known from an earlier line
    yerevan: string // Yerevan City −14.93 with a 0.15 fee, 4 Nov: new, known from an earlier line
    nahkauf: string // nahkauf −11.99, 5 Nov: waits, incomplete (known nowhere)
    pocketOut: string // To EUR Rainy day −200.00 from Current, 6 Nov: a pair with `pocketIn`
    pocketIn: string // To EUR Rainy day +200.00 into Rainy day
    uber: string // Uber −7.90, 7 Nov 18:30:20: waits, ambiguous between two typed rows
    lidlFar: string // Lidl −12.40, 9 Nov 09:12: waits, a typed row the same day at 19:40
    revPayment: string // RevPayment supporting withdrawal −24.99: waits, names no pocket, locked
    reverted: string // Kiosk −5.00, reverted: dropped
  }
  rows: {
    rewe: Transaction // −31.20, 1 Nov 10:05, Rewe, Groceries
    uberEarly: Transaction // −7.90, 7 Nov 18:30:00
    uberLate: Transaction // −7.90, 7 Nov 18:31:05
    lidl: Transaction // −12.40, 9 Nov 19:40
  }
}

export interface ImportHarnessMountOptions {
  props?: Record<string, unknown>
  /** The route the memory router starts on; '/import' by default. */
  path?: string
  /** Components stubbed by name, as Vue Test Utils' `global.stubs` takes them. */
  stubs?: Record<string, Component | boolean>
}

export interface ImportHarness {
  db: Database
  stagingDb: Database
  pinia: Pinia
  store: ReturnType<typeof useImportStore>
  ids: ImportHarnessIds
  /** The router of the last `mount`; null before one. */
  router: Router | null
  /**
   * Mounts `component` attached to document.body (dialogs teleport there) with PrimeVue (Aura),
   * the harness's Pinia and a memory router over the app's routes, started on `path`; waits for
   * it to settle.
   */
  mount(component: Component, options?: ImportHarnessMountOptions): Promise<VueWrapper>
  /** Stages a CSV (`csv(...)` of `csvFixtures.ts`) as a drop does; resolves the file as the store lists it. */
  drop(text: string, name?: string): Promise<StagedFileView>
  /**
   * Stages the made-up month of the recipe, its parts answered (Current → Revolut EUR, Rainy day
   * → Rainy day), after recording, first, the earlier lines that make Lidl and Yerevan City known
   * and typing Pavel's rows; its move between own accounts has no category (MTKR-291). See `ImportHarnessMonth` for what each line becomes.
   */
  month(): Promise<ImportHarnessMonth>
  /** Pavel's expense from `account` (Revolut EUR) at a Berlin wall clock, typed by him. */
  typed(
    cents: number,
    wall: string,
    category: ShortId,
    over?: Partial<TransactionCreateInput>,
  ): Promise<Transaction>
  /** The review line that holds `ref`. */
  lineOf(ref: string): ReviewLine
  /** The line's own create proposal with one category part: an edit as the dialog keeps it. */
  editOf(line: ReviewLine, category: ShortId, over?: Partial<TransactionCreateInput>): KeptEdit
  /**
   * Moves the frozen clock 1 ms on. Before each write a test makes for the order of a list:
   * rows written at one instant sort by their random ids.
   */
  tick(): void
  /**
   * A balance correction: `account` holds `balance` ('503.00', in its currency) at the Berlin wall
   * clock `wall` ('YYYY-MM-DD HH:MM:SS'). A CSV alone whose opening continues it is told by it (STMT-03.22).
   */
  holds(account: ShortId, balance: string, wall: string): Promise<void>
}

const NO_DETAILS: TagDetailValues = {
  address: null,
  position: null,
  merchant_id: null,
  radius_metres: null,
  auto_match: null,
  is_online: null,
  default_category_id: null,
  start_date: null,
  end_date: null,
  currency: null,
}

/** The day after `wall`'s, same time ('YYYY-MM-DD HH:MM:SS'). */
function nextDay(wall: string): string {
  const d = new Date(`${wall.slice(0, 10)}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return `${d.toISOString().slice(0, 10)} ${wall.slice(11)}`
}

/** A completed card payment of Revolut's CSV started at the Berlin wall clock `started`, completed a day later. */
export function cardPayment(
  text: string,
  started: string,
  amount: string,
  over: Record<string, string> = {},
): string {
  return row({
    Description: text,
    'Started Date': started,
    'Completed Date': nextDay(started),
    Amount: amount,
    ...over,
  })
}

const wrappers: VueWrapper[] = []
/** The machine's own zone, put back at teardown; undefined while no harness is set up. */
let zoneBefore: { tz: string | undefined } | undefined

export async function setupImportHarness(): Promise<ImportHarness> {
  // The store's yields (MTKR-190) are macrotasks in the browser; settle()'s fixed waits would race them.
  setYieldForTests(() => Promise.resolve())
  // The device's zone (Date and Intl follow TZ when it changes): Berlin, as the clock's 12:00.
  zoneBefore ??= { tz: process.env.TZ }
  process.env.TZ = BERLIN
  // Only Date is faked: the async SQLite build and settle() need real timers.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(IMPORT_HARNESS_NOW)
  const tick = () => vi.setSystemTime(Date.now() + 1)
  stubBrowser()
  // Dates read "1 Nov" whatever the machine's locale orders them as.
  setDateTimeDisplay({ time: '24h', date: 'day-first' })

  const pinia = createPinia()
  setActivePinia(pinia)
  const db = await newMigratedDb()
  const stagingDb = new Database()
  await stagingDb.init()
  await runMigrations(stagingDb, STAGING_MIGRATIONS)

  held.db = db
  held.settings = new SettingsRepository(db)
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
  held.rateService = {
    ensure: async () => 0,
    ensureMany: vi.fn(async () => 0),
    lastAskFailed: () => false,
  }

  // The seed: each write one millisecond after the one before, so every list comes in seed order.
  const account = async (name: string, currency: string, isCash = false) => {
    tick()
    return (
      await held.accounts!.create({
        name,
        balance: zeroMoney(currency),
        tags: [],
        colour: '#3b82f6',
        icon: primeIcon('wallet'),
        grouping_id: null,
        is_cash: isCash,
      })
    ).id
  }
  const revolut = await account('Revolut EUR', 'EUR')
  const rainy = await account('Rainy day', 'EUR')
  const holiday = await account('Holiday', 'EUR')
  const joint = await account('Joint EUR', 'EUR')
  const cash = await account('Cash EUR', 'EUR', true)
  const idbank = await account('idbank AMD', 'AMD')

  const tag = async (input: TagCreateInput) => {
    tick()
    return (await held.tags!.create(input)).id
  }
  const food = await tag({ kind: 'category', name: 'Food' })
  const groceries = await tag({ kind: 'category', name: 'Groceries', parent_id: food })
  const household = await tag({ kind: 'category', name: 'Household' })
  const fees = await tag({ kind: 'category', name: 'Bank fees' })
  const taxes = await tag({ kind: 'category', name: 'Taxes' })
  const interest = await tag({ kind: 'category', name: 'Interest', is_income: true })
  const cashWithdrawal = await tag({ kind: 'category', name: 'Cash withdrawal' })
  const savings = await tag({ kind: 'category', name: 'Savings' })
  const rewe = await tag({
    kind: 'merchant',
    name: 'Rewe',
    synonyms: ['REWE.de'],
    details: { ...NO_DETAILS, default_category_id: groceries },
  })

  // The answers to the first-time questions for fees, withheld tax and cash in euros, live.
  const answer = (pattern: ImportRuleInput['pattern'], outcome: ImportRuleInput['outcome']) => ({
    source: null,
    account_id: null,
    pattern,
    outcome,
  })
  tick()
  const stamp = new Date().toISOString()
  await db.transaction((tx) =>
    held.importRules!.saveIn(
      tx,
      [
        answer({ type: 'fee' }, { category_id: fees }),
        answer({ type: 'tax' }, { category_id: taxes }),
        answer({ type: 'cash', currency: 'EUR' }, { account_id: cash }),
      ],
      stamp,
    ),
  )

  const store = useImportStore()
  await store.load()

  const ids: ImportHarnessIds = {
    revolut,
    rainy,
    holiday,
    joint,
    cash,
    idbank,
    food,
    groceries,
    household,
    fees,
    taxes,
    interest,
    cashWithdrawal,
    savings,
    rewe,
  }

  function lineOf(ref: string): ReviewLine {
    const line = store.review?.lines.find((l) => l.ref === ref || l.refs.includes(ref))
    if (!line) throw new Error(`no review line holds ${ref}`)
    return line
  }

  function editOf(
    line: ReviewLine,
    category: ShortId,
    over: Partial<TransactionCreateInput> = {},
  ): KeptEdit {
    const p = line.proposal
    if (p === null || (p.action !== 'create' && p.action !== 'revive'))
      throw new Error(`the line ${line.ref} proposes no new transaction`)
    const input = p.input
    return {
      input: {
        ...input,
        categories: [
          { category_id: category, amount__from: input.amount__from, amount__to: input.amount__to },
        ],
        ...over,
      },
      newTags: [],
      // As the dialog keeps it since MTKR-312: the fee slots it showed (a fee taken into the one
      // part is the user's choice).
      fee_slots: [...(p.fee_slots ?? [])],
    }
  }

  async function drop(text: string, name = 'account-statement.csv'): Promise<StagedFileView> {
    tick()
    await store.addFiles([new File([text], name, { type: 'text/csv' })])
    // The newest file of that name: a test may have dropped another of it before.
    const named = store.files.filter((f) => f.name === name)
    const file = named[named.length - 1]
    if (!file) throw new Error(`${name} is not in the review`)
    return file
  }

  async function holds(account: ShortId, balance: string, wall: string): Promise<void> {
    tick()
    const currency = (await held.accounts!.findById(account))!.balance.currency
    await held.balanceCorrections!.create({
      account_id: account,
      balance: moneyAmount(Math.round(Number(balance) * 100), 2, currency),
      corrected_at: momentFromWallSeconds(wall.slice(0, 10), wall.slice(11), BERLIN),
    })
  }

  async function typed(
    cents: number,
    wall: string,
    category: ShortId,
    over: Partial<TransactionCreateInput> = {},
  ): Promise<Transaction> {
    tick()
    const amount = moneyAmount(Math.abs(cents), 2, 'EUR')
    return held.transactions!.create({
      account_id__from: revolut,
      account_id__to: null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: momentFromWallSeconds(wall.slice(0, 10), wall.slice(11), BERLIN),
      transaction_at_source: 'typed',
      date_override: null,
      tags: [],
      categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
      ...over,
    })
  }

  const refOf = (file: { id: string }, position: number) => `${file.id}:${position}`

  async function month(): Promise<ImportHarnessMonth> {
    // Earlier lines, recorded first: an October statement whose Lidl and Yerevan City lines
    // Pavel saved in Groceries, so November's lines of those texts are known.
    const october = await drop(
      csv(
        cardPayment('Lidl', '2026-10-05 17:20:00', '-9.99', { Balance: '990.01' }),
        cardPayment('Yerevan City', '2026-10-12 11:00:00', '-20.00', { Balance: '970.01' }),
      ),
      'october.csv',
    )
    tick()
    await store.answerPart(october.id, CURRENT_PART, { account_id: revolut })
    for (const position of [0, 1]) {
      const ref = refOf(october, position)
      tick()
      await store.saveNow(ref, editOf(lineOf(ref), groceries), {
        always: false,
      })
    }

    // Pavel's rows, typed before the November statement came.
    const rows = {
      rewe: await typed(-3120, '2026-11-01 10:05:00', groceries, { merchant_id: rewe }),
      uberEarly: await typed(-790, '2026-11-07 18:30:00', household),
      uberLate: await typed(-790, '2026-11-07 18:31:05', household),
      lidl: await typed(-1240, '2026-11-09 19:40:00', groceries),
    }

    const pocketMove = (product: string, amount: string, balance: string) =>
      row({
        Type: 'Transfer',
        Product: product,
        Description: 'To EUR Rainy day',
        'Started Date': '2026-11-06 09:00:00',
        'Completed Date': '2026-11-06 09:00:00',
        Amount: amount,
        Balance: balance,
      })
    const file = await drop(
      csv(
        cardPayment('REWE.de', '2026-11-01 10:05:12', '-31.20', { Balance: '938.81' }),
        cardPayment('Lidl', '2026-11-03 18:41:07', '-12.34', { Balance: '926.47' }),
        cardPayment('Yerevan City', '2026-11-04 12:00:00', '-14.93', {
          Fee: '0.15',
          Balance: '911.39',
        }),
        cardPayment('nahkauf', '2026-11-05 12:00:00', '-11.99', { Balance: '899.40' }),
        pocketMove('Current', '-200.00', '699.40'),
        pocketMove('Deposit', '200.00', '200.00'),
        cardPayment('Uber', '2026-11-07 18:30:20', '-7.90', { Balance: '691.50' }),
        cardPayment('Lidl', '2026-11-09 09:12:00', '-12.40', { Balance: '679.10' }),
        row({
          Type: 'Transfer',
          Product: 'Deposit',
          Description: 'RevPayment supporting withdrawal',
          'Started Date': '2026-11-10 09:00:00',
          'Completed Date': '2026-11-10 09:00:00',
          Amount: '-24.99',
          Balance: '175.01',
        }),
        row({
          Description: 'Kiosk',
          'Started Date': '2026-11-11 14:00:00',
          'Completed Date': '',
          Amount: '-5.00',
          State: 'REVERTED',
          Balance: '',
        }),
      ),
    )
    tick()
    await store.answerPart(file.id, CURRENT_PART, { account_id: revolut })
    tick()
    await store.answerPart(file.id, RAINY_PART, { account_id: rainy })

    return {
      file: store.files.find((f) => f.id === file.id) ?? file,
      refs: {
        rewe: refOf(file, 0),
        lidl: refOf(file, 1),
        yerevan: refOf(file, 2),
        nahkauf: refOf(file, 3),
        pocketOut: refOf(file, 4),
        pocketIn: refOf(file, 5),
        uber: refOf(file, 6),
        lidlFar: refOf(file, 7),
        revPayment: refOf(file, 8),
        reverted: refOf(file, 9),
      },
      rows,
    }
  }

  const h: ImportHarness = {
    db,
    stagingDb,
    pinia,
    store,
    ids,
    router: null,
    async mount(component, { props = {}, path = '/import', stubs = {} } = {}) {
      const router = createRouter({ history: createMemoryHistory(), routes })
      await router.push(path)
      await router.isReady()
      h.router = router
      const wrapper = mount(component, {
        attachTo: document.body,
        props,
        global: { plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]], stubs },
      }) as VueWrapper
      wrappers.push(wrapper)
      await settle()
      return wrapper
    },
    drop,
    month,
    typed,
    lineOf,
    editOf,
    tick,
    holds,
  }
  return h
}

/** Unmounts what the test mounted and left mounted, and closes both databases the harness opened. */
export async function teardownImportHarness(h: ImportHarness | undefined): Promise<void> {
  setYieldForTests(null)
  // A test that left a page and entered it again has unmounted the first one itself.
  for (const wrapper of wrappers.splice(0)) if (!wrapper.vm.$.isUnmounted) wrapper.unmount()
  document.body.innerHTML = ''
  setDateTimeDisplay({ time: 'system', date: 'system' })
  if (zoneBefore !== undefined) {
    if (zoneBefore.tz === undefined) delete process.env.TZ
    else process.env.TZ = zoneBefore.tz
    zoneBefore = undefined
  }
  if (h === undefined) {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    return
  }
  // Stop this test's stores: their watchers would read through the next test's repositories.
  for (const s of [
    h.store,
    useTransactionsStore(h.pinia),
    useAccountsStore(h.pinia),
    useTagsStore(h.pinia),
  ])
    s.$dispose()
  // Let reads still running in the background finish before the databases close.
  await new Promise((resolve) => setTimeout(resolve, 10))
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const key of Object.keys(held) as (keyof typeof held)[]) held[key] = null
  await h.db.close()
  await h.stagingDb.close()
}
