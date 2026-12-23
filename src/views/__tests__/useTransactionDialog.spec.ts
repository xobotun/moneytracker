import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { asShortId } from '@/db/shortId'
import { primeIcon } from '@/icons/sets'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { AccountGroupingsRepository } from '@/db/repositories/AccountGroupingsRepository'
import { AppliedRatesRepository } from '@/db/repositories/AppliedRatesRepository'
import { SettingsRepository } from '@/db/repositories/SettingsRepository'
import { TagDetailsRepository, noDetails } from '@/db/repositories/TagDetailsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, zeroMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { TagDetailValues, TagKind } from '@/db/types'
import { newId, type UUID } from '@/db/uuid'
import { todayLocal } from '@/money/dates'
import { LayoutKeys } from '@/stores/layout-types'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { useTransactionsStore } from '@/stores/transactions'
import {
  setAccount,
  setDescription,
  setPriceCurrency,
  setTag,
  setWhen,
  setZone,
  typeAmount,
  type TransactionDraft,
} from '@/transactions/draft'
import { REMEMBER_MS, rememberDay, rememberedDay } from '@/transactions/lastDay'
import {
  useTransactionDialog,
  type DialogTarget,
  type ImportDialogLine,
} from '../useTransactionDialog'

// Real stores and repositories over an in-memory database; the network (the
// rate service) and the device (geolocation) are fakes the tests answer.
let transactionsRepo: TransactionsRepository
let accountsRepo: AccountsRepository
let groupingsRepo: AccountGroupingsRepository
let tagsRepo: TagsRepository
let detailsRepo: TagDetailsRepository
let settingsRepo: SettingsRepository
let appliedRepo: AppliedRatesRepository

interface Deferred<T> {
  promise: Promise<T>
  resolve: (v: T) => void
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}
/** Every `ensure` call, answered only when a test resolves it. */
const ensureCalls: {
  day: string
  pairs: readonly (readonly [string, string])[]
  d: Deferred<number>
}[] = []
const rateService = {
  ensure: vi.fn((day: string, pairs: readonly (readonly [string, string])[]) => {
    const d = deferred<number>()
    ensureCalls.push({ day, pairs, d })
    return d.promise
  }),
  lastAskFailed: () => false,
}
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

type Ok = (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void
/** Every position request, answered only when a test gives a fix. */
const positionCalls: { ok: Ok; fail: () => void }[] = []

const today = todayLocal()
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const gel = (tetri: number) => moneyAmount(tetri, 2, 'GEL')

/** Rewe Alexanderplatz: a 50 m circle. */
const REWE_ALEX = { latitude: 52.5219, longitude: 13.4132 }
/** About 7 m from the centre of Rewe Alexanderplatz. */
const AT_REWE = { lat: 52.52195, lon: 13.41325 }
/** A street in Tbilisi with no place saved. */
const TBILISI = { lat: 41.709, lon: 44.802 }

describe('useTransactionDialog', () => {
  let db: Database
  let scope: EffectScope
  let dialog: ReturnType<typeof useTransactionDialog>
  const target = ref<DialogTarget | null>(null)
  const listAccountId = ref<ShortId | null>(null)
  let revolut: ShortId
  let tbc: ShortId
  let groceries: ShortId
  let drugstore: ShortId
  let rewe: ShortId
  let dm: ShortId
  let reweAlex: ShortId

  const tag = async (kind: TagKind, name: string, details?: Partial<TagDetailValues>) =>
    (
      await tagsRepo.create({
        kind,
        name,
        details: details && { ...noDetails(), ...details },
      })
    ).id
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
  const count = async (table: 'tags' | 'transactions') =>
    (await db.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0]!.n

  beforeEach(async () => {
    setActivePinia(createPinia())
    db = await newMigratedDb()
    transactionsRepo = new TransactionsRepository(db)
    accountsRepo = new AccountsRepository(db)
    groupingsRepo = new AccountGroupingsRepository(db)
    tagsRepo = new TagsRepository(db)
    detailsRepo = new TagDetailsRepository(db)
    settingsRepo = new SettingsRepository(db)
    appliedRepo = new AppliedRatesRepository(db)
    ensureCalls.length = 0
    positionCalls.length = 0
    vi.clearAllMocks()
    vi.stubGlobal('navigator', {
      ...navigator,
      geolocation: {
        getCurrentPosition: (ok: Ok, fail: () => void) => positionCalls.push({ ok, fail }),
      },
    })

    revolut = await account('Revolut', 'EUR')
    tbc = await account('TBC', 'GEL')
    groceries = await tag('category', 'Groceries')
    drugstore = await tag('category', 'Drugstore')
    rewe = await tag('merchant', 'Rewe', { default_category_id: groceries })
    dm = await tag('merchant', 'dm', { default_category_id: drugstore })
    reweAlex = await tag('location', 'Rewe Alexanderplatz', {
      position: REWE_ALEX,
      merchant_id: rewe,
      radius_metres: 50,
    })
    useLayoutStore().lastAccounts = { from: revolut, to: null }

    target.value = null
    listAccountId.value = null
    scope = effectScope()
    dialog = scope.run(() => useTransactionDialog(target, listAccountId))!
  })

  afterEach(async () => {
    scope.stop()
    vi.unstubAllGlobals()
    await db.close()
  })

  /** Opens `next` and waits for its draft. */
  async function open(next: DialogTarget): Promise<TransactionDraft> {
    target.value = next
    await vi.waitFor(() =>
      expect(dialog.draft.value).toMatchObject(
        next.mode === 'new' ? { mode: 'new', kind: next.kind } : { mode: 'edit' },
      ),
    )
    return dialog.draft.value!
  }
  const openNew = (kind: 'expense' | 'income' | 'transfer' = 'expense') =>
    open({ mode: 'new', kind })
  /** The device answers the last position request. */
  function fixAt(at: { lat: number; lon: number }, accuracy = 8) {
    positionCalls[positionCalls.length - 1]!.ok({
      coords: { latitude: at.lat, longitude: at.lon, accuracy },
    })
  }
  const resolved = () => dialog.resolved.value!
  const typePrice = (amount: MoneyAmount) =>
    dialog.change((d) => typeAmount(d, d.kind === 'income' ? 'from' : 'to', amount))

  it('the till: a known place, an amount and Save make the row', async () => {
    await openNew()
    expect(positionCalls).toHaveLength(1)
    expect(dialog.position.status.value).toBe('locating')

    fixAt(AT_REWE)
    await vi.waitFor(() => expect(resolved().place.value).toBe(reweAlex))
    expect(resolved().place.typed).toBe(false)
    expect(resolved().merchant).toMatchObject({ value: rewe, typed: false })
    expect(resolved().category).toMatchObject({ value: groceries, typed: false })
    expect(resolved().account.from).toMatchObject({ value: revolut, typed: false })

    typePrice(eur(1250))
    const id = await dialog.save()

    const row = (await transactionsRepo.findById(id))!
    expect(row.account_id__from).toBe(revolut)
    expect(row.amount__from).toEqual(eur(1250))
    expect(row.location_id).toBe(reweAlex)
    expect(row.merchant_id).toBe(rewe)
    expect(row.categories.map((p) => p.category_id)).toEqual([groceries])
    expect([row.location_lat, row.location_lon]).toEqual([AT_REWE.lat, AT_REWE.lon])
    expect(useTransactionsStore().revision).toBe(1)
  })

  it('the position reads as locating until the places around it are looked up', async () => {
    await openNew()
    fixAt(AT_REWE)

    // The fix is in, the places are not: nothing may say "No saved place here" yet.
    expect(dialog.position.fix.value).not.toBeNull()
    expect(dialog.position.status.value).toBe('locating')
    expect(resolved().place.value).toBeNull()

    await vi.waitFor(() => expect(dialog.position.status.value).toBe('fixed'))
    expect(resolved().place.value).toBe(reweAlex)
  })

  it('a failed look for the places says so, and offers none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(detailsRepo, 'nearestLocations').mockRejectedValue(new Error('disk I/O error'))
    await openNew()
    expect(dialog.position.lookupFailed.value).toBe(false)
    fixAt(TBILISI)

    await vi.waitFor(() => expect(dialog.position.status.value).toBe('fixed'))
    expect(dialog.position.lookupFailed.value).toBe(true)
    expect(dialog.position.nearby.value).toEqual([])
    expect(warn).toHaveBeenCalledWith(
      'Could not look for the places near the position.',
      expect.any(Error),
    )
    // The fix itself is kept: a place made now still gets it.
    expect(dialog.draft.value!.position).toEqual(TBILISI)
  })

  it('offers five places nearby besides the one it fills in', async () => {
    // Five more places, 20 to 100 m east of Rewe Alexanderplatz's circle.
    const others: ShortId[] = []
    for (const [i, name] of ['Lidl', 'dm Alexa', 'Spar', 'Kiosk', 'Bakery'].entries()) {
      const longitude = REWE_ALEX.longitude + 0.0012 + i * 0.0003
      others.push(await tag('location', name, { position: { ...REWE_ALEX, longitude } }))
    }
    await openNew()
    fixAt(AT_REWE)
    await vi.waitFor(() => expect(resolved().place.value).toBe(reweAlex))
    expect(dialog.position.nearby.value.map((n) => n.id)).toEqual(others)
    expect(dialog.position.nearby.value[0]).toMatchObject({ name: 'Lidl' })

    // An income fills no place in: the one around the position is offered first.
    target.value = { mode: 'new', kind: 'income' }
    expect(resolved().place.value).toBeNull()
    expect(dialog.position.nearby.value.map((n) => n.id)).toEqual([reweAlex, ...others.slice(0, 4)])
  })

  it('an edit keeps its saved position', async () => {
    const saved = await transactionsRepo.create({
      account_id__from: revolut,
      account_id__to: null,
      amount__from: eur(500),
      amount__to: eur(500),
      transaction_at: localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin'),
      date_override: null,
      tags: [],
      categories: [{ category_id: groceries, amount__from: eur(500), amount__to: eur(500) }],
      location_lat: TBILISI.lat,
      location_lon: TBILISI.lon,
      location_id: null,
    })
    await open({ mode: 'edit', id: saved.id })
    dialog.position.request()
    fixAt(AT_REWE)
    await vi.waitFor(() =>
      expect(dialog.position.nearby.value.map((n) => n.id)).toEqual([reweAlex]),
    )
    expect(dialog.draft.value!.position).toEqual(TBILISI)
    expect(resolved().place.value).toBeNull()
    expect(dialog.hasChanges.value).toBe(false)
  })

  it('a late fix leaves a typed merchant alone', async () => {
    await openNew()
    dialog.change((d) => setTag(d, 'merchant', dm))
    expect(resolved().category).toMatchObject({ value: drugstore, typed: false })

    fixAt(AT_REWE)
    await vi.waitFor(() => expect(resolved().place.value).toBe(reweAlex))
    expect(resolved().merchant).toMatchObject({ value: dm, typed: true })
    expect(resolved().category).toMatchObject({ value: drugstore, typed: false })
  })

  it('a late rate fills only a derived amount', async () => {
    useLayoutStore().lastAccounts = { from: tbc, to: null }

    // A price in EUR on a GEL card: the GEL amount waits for the rate.
    await openNew()
    dialog.change((d) => setPriceCurrency(d, 'EUR'))
    typePrice(eur(1000))
    await vi.waitFor(() => expect(ensureCalls).toHaveLength(1))
    expect(ensureCalls[0]!.day).toBe(today)
    expect(ensureCalls[0]!.pairs).toEqual([['GEL', 'EUR']])
    expect(resolved().amount.from.value).toBeNull()

    await appliedRepo.setManual(today, 'EUR', 'GEL', 2)
    ensureCalls[0]!.d.resolve(1)
    await vi.waitFor(() => expect(resolved().amount.from.value).toEqual(gel(2000)))
    expect(resolved().amount.from.typed).toBe(false)
    expect(resolved().amount.to).toMatchObject({ value: eur(1000), typed: true })

    // A price in USD with the bank's charge typed first: the rate leaves it alone.
    target.value = null
    await openNew()
    dialog.change((d) => setPriceCurrency(d, 'USD'))
    typePrice(moneyAmount(1000, 2, 'USD'))
    dialog.change((d) => typeAmount(d, 'from', gel(2700)))
    await vi.waitFor(() => expect(ensureCalls).toHaveLength(2))
    expect(ensureCalls[1]!.pairs).toEqual([['GEL', 'USD']])

    await appliedRepo.setManual(today, 'USD', 'GEL', 2.5)
    ensureCalls[1]!.d.resolve(1)
    await vi.waitFor(() => expect(resolved().rate.dayAmount).toEqual(gel(2500)))
    expect(resolved().amount.from).toMatchObject({ value: gel(2700), typed: true })
  })

  it('a rate stored since the last opening fills in the next one', async () => {
    useLayoutStore().lastAccounts = { from: tbc, to: null }
    const payEuros = async () => {
      await openNew()
      dialog.change((d) => setPriceCurrency(d, 'EUR'))
      typePrice(eur(1000))
    }

    // Offline: the service never answers, and nothing is stored.
    await payEuros()
    await vi.waitFor(() => expect(ensureCalls).toHaveLength(1))
    expect(resolved().amount.from.value).toBeNull()
    target.value = null

    // Online later; the list (or a sync) stored the rate.
    await appliedRepo.setManual(today, 'EUR', 'GEL', 2)
    await payEuros()
    await vi.waitFor(() => expect(resolved().amount.from.value).toEqual(gel(2000)))
    expect(ensureCalls).toHaveLength(2)
    expect(ensureCalls[1]!.pairs).toEqual([['GEL', 'EUR']])
  })

  it('saving does not wait for the network', async () => {
    await appliedRepo.setManual(today, 'EUR', 'GEL', 2)
    useLayoutStore().lastAccounts = { from: tbc, to: null }
    await openNew()
    dialog.change((d) => setPriceCurrency(d, 'EUR'))
    dialog.change((d) => setTag(d, 'category', groceries))
    typePrice(eur(1000))
    // The stored rate shows at once; the service and the position never answer.
    await vi.waitFor(() => expect(resolved().amount.from.value).toEqual(gel(2000)))
    expect(ensureCalls).toHaveLength(1)
    expect(dialog.position.status.value).toBe('locating')

    const id = await dialog.save()
    const row = (await transactionsRepo.findById(id))!
    expect(row.amount__from).toEqual(gel(2000))
    expect(row.amount__to).toEqual(eur(1000))
    expect(row.location_lat).toBeNull()
  })

  it('Cancel creates nothing', async () => {
    const tagsBefore = await count('tags')
    await openNew()
    const lolita = dialog.createTag('merchant', 'Lolita')
    dialog.change((d) => setTag(d, 'merchant', lolita))
    typePrice(eur(450))
    expect(resolved().merchant.value).toBe(lolita)

    target.value = null
    await vi.waitFor(() => expect(dialog.draft.value).toBeNull())
    expect(await count('tags')).toBe(tagsBefore)
    expect(await count('transactions')).toBe(0)
  })

  it("TXN-03.25 TXN-03.17 a list filtered to one merchant or one category offers it in a new expense, derived", async () => {
    const listTags = ref<{ merchant: ShortId | null; category: ShortId | null }>({
      merchant: dm,
      category: null,
    })
    // A dialog of its own, over the list's tags.
    scope.stop()
    scope = effectScope()
    dialog = scope.run(() => useTransactionDialog(target, listAccountId, listTags))!

    await openNew()
    expect(resolved().merchant).toMatchObject({ value: dm, typed: false, source: "the list's merchant" })
    expect(resolved().category).toMatchObject({ value: drugstore, typed: false })

    // The list's category wins over the merchant's default; both stay derived.
    listTags.value = { merchant: dm, category: groceries }
    expect(resolved().merchant.value).toBe(dm)
    expect(resolved().category).toMatchObject({
      value: groceries,
      typed: false,
      source: "the list's category",
    })

    // A new income gets no merchant, and an expense category does not fit it.
    await openNew('income')
    expect(resolved().merchant.value).toBeNull()
    expect(resolved().category.value).toBeNull()
  })

  it('remembers the accounts used', async () => {
    const layout = useLayoutStore()
    layout.lastAccounts = { from: null, to: null }

    await openNew()
    dialog.change((d) => setAccount(d, 'from', revolut))
    dialog.change((d) => setTag(d, 'category', groceries))
    typePrice(eur(1250))
    await dialog.save()
    expect(layout.lastAccounts).toEqual({ from: revolut, to: null })

    target.value = null
    await openNew('income')
    dialog.change((d) => setAccount(d, 'to', tbc))
    dialog.change((d) => setTag(d, 'category', groceries))
    typePrice(gel(9000))
    await dialog.save()
    expect(layout.lastAccounts).toEqual({ from: revolut, to: tbc })
    expect(await settingsRepo.get(LayoutKeys.lastAccounts)).toEqual({ from: revolut, to: tbc })
  })

  it('a kind change of the target keeps the draft', async () => {
    await openNew()
    typePrice(eur(1250))

    target.value = { mode: 'new', kind: 'income' }
    await vi.waitFor(() => expect(dialog.draft.value?.kind).toBe('income'))
    expect(dialog.draft.value!.amount).toEqual({ from: eur(1250), to: null })
    expect(resolved().amount.to).toMatchObject({ value: eur(1250), typed: true })

    // The same target again, as a new object: nothing changes.
    const before = dialog.draft.value
    target.value = { mode: 'new', kind: 'income' }
    await Promise.resolve()
    expect(dialog.draft.value).toBe(before)
    expect(positionCalls).toHaveLength(1)
  })

  it('offers the journey under way until it has been offered on this device', async () => {
    const layout = useLayoutStore()
    const lisbon = await tag('journey', 'Lisbon', { start_date: today })

    await openNew()
    expect(dialog.journeyOffer.value?.id).toBe(lisbon)
    await layout.markJourneyOffered(lisbon)
    expect(dialog.journeyOffer.value?.id).toBe(lisbon)

    // Never on a transfer; an income again.
    target.value = { mode: 'new', kind: 'transfer' }
    await vi.waitFor(() => expect(dialog.draft.value?.kind).toBe('transfer'))
    expect(dialog.journeyOffer.value).toBeNull()
    target.value = { mode: 'new', kind: 'income' }
    await vi.waitFor(() => expect(dialog.draft.value?.kind).toBe('income'))
    expect(dialog.journeyOffer.value?.id).toBe(lisbon)

    // The switch on: the journey fills in, nothing to offer.
    await layout.setOnJourney(true)
    expect(dialog.journeyOffer.value).toBeNull()
    expect(resolved().journey).toMatchObject({ value: lisbon, typed: false })
    await layout.setOnJourney(false)
    expect(dialog.journeyOffer.value?.id).toBe(lisbon)

    // The next new draft: offered already.
    target.value = null
    await openNew()
    expect(dialog.journeyOffer.value).toBeNull()
  })

  describe('an imported line', () => {
    const line = (over: Partial<ImportDialogLine> = {}): ImportDialogLine => ({
      ref: 'file:1',
      input: {
        account_id__from: revolut,
        account_id__to: null,
        amount__from: eur(1199),
        amount__to: eur(1199),
        transaction_at: localMoment('2026-11-05T12:00:07.000+01:00', 'Europe/Berlin'),
        transaction_at_source: 'bank',
        date_override: null,
        tags: [],
        categories: [{ category_id: groceries, amount__from: eur(1199), amount__to: eur(1199) }],
        location_lat: null,
        location_lon: null,
        location_id: null,
      },
      newTags: [],
      stagedTags: [],
      hints: {},
      raw: 'nahkauf',
      textLabel: 'nahkauf',
      accountLabel: 'Revolut',
      newMerchant: null,
      ...over,
    })
    const openLine = async (l = line()) => {
      target.value = { mode: 'import', line: l }
      await vi.waitFor(() => expect(dialog.draft.value).not.toBeNull())
    }

    it('opens as an edit draft, asks for no position and offers no journey', async () => {
      await openLine()
      expect(dialog.draft.value).toMatchObject({ mode: 'edit', kind: 'expense' })
      expect(positionCalls).toHaveLength(0)
      expect(dialog.journeyOffer.value).toBeNull()
      expect(dialog.stored.value).toBeNull()
      expect(dialog.hasChanges.value).toBe(false)
    })

    it('keep() gives the edit and writes nothing; Save and Delete refuse', async () => {
      await openLine()
      const edit = await dialog.keep()
      expect(edit.input).toMatchObject(line().input)
      await expect(dialog.save()).rejects.toThrow('kept for the import')
      await expect(dialog.remove()).rejects.toThrow('Only a saved transaction')
      await expect(transactionsRepo.list()).resolves.toEqual([])
    })

    it('STAGE-04.19 STAGE-04.20 offers the merchants other lines make; picking one makes it with this edit, an unpicked one is not kept', async () => {
      const flix = asShortId('newMerchFlix')
      const staged = asShortId('newMerchStag')
      await openLine(
        line({
          stagedTags: [{ id: staged, kind: 'merchant', name: 'FlixBus' }],
          offeredTags: [{ id: flix, kind: 'merchant', name: 'Flix Se' }],
        }),
      )
      expect(dialog.draft.value!.newTags.map((t) => t.name)).toEqual(['FlixBus', 'Flix Se'])
      expect((await dialog.keep()).newTags).toEqual([])
      dialog.change((d) => setTag(d, 'merchant', flix))
      const edit = await dialog.keep()
      expect(edit.input.merchant_id).toBe(flix)
      expect(edit.newTags.map((t) => t.input.name)).toEqual(['Flix Se'])
      // A staged merchant is the commit's: named, never put into the edit.
      dialog.change((d) => setTag(d, 'merchant', staged))
      const named = await dialog.keep()
      expect(named.input.merchant_id).toBe(staged)
      expect(named.newTags).toEqual([])
    })

    it('hasChanges compares with the draft it opened with, and markKept takes the baseline', async () => {
      await openLine()
      dialog.change((d) => setDescription(d, 'bread'))
      expect(dialog.hasChanges.value).toBe(true)
      dialog.change((d) => setDescription(d, ''))
      expect(dialog.hasChanges.value).toBe(false)
      dialog.change((d) => setDescription(d, 'bread'))
      dialog.markKept()
      expect(dialog.hasChanges.value).toBe(false)
      dialog.change((d) => setDescription(d, 'bread and milk'))
      expect(dialog.hasChanges.value).toBe(true)
    })

    it('draws a guess as derived while it stands, and as typed once it differs', async () => {
      await openLine(
        line({
          hints: { category: { text: 'from 3 earlier lines', guessed: true, value: groceries } },
        }),
      )
      expect(resolved().category).toMatchObject({
        value: groceries,
        typed: false,
        source: 'from 3 earlier lines',
      })
      dialog.change((d) => setTag(d, 'category', drugstore))
      expect(resolved().category).toMatchObject({ value: drugstore, typed: true, source: null })
      // A hint that guessed nothing never draws anything derived.
      dialog.change((d) => setTag(d, 'category', groceries))
      await openLine(
        line({ hints: { category: { text: 'nothing found', guessed: false, value: null } } }),
      )
      expect(resolved().category.source).toBeNull()
    })

    it('blocks a transfer between currencies until its far side is typed', async () => {
      const gel = await accountsRepo.create({
        name: 'TBC',
        balance: zeroMoney('GEL'),
        tags: [],
        colour: '#000000',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
      const l = line()
      l.input = {
        ...l.input,
        account_id__to: gel.id,
        amount__to: moneyAmount(0, 2, 'GEL'),
        categories: [
          { category_id: groceries, amount__from: eur(1199), amount__to: moneyAmount(0, 2, 'GEL') },
        ],
      }
      await openLine(l)
      expect(resolved().blocked).toMatchObject({ field: 'amount', side: 'to' })
      await expect(dialog.keep()).rejects.toThrow('Type the amount in GEL that arrived')
    })
  })

  describe('the per-device writes', () => {
    /** Every settings write, held until the test lets it land. */
    let writes: { key: string; land: () => void }[]

    beforeEach(() => {
      writes = []
      const set = settingsRepo.set.bind(settingsRepo)
      vi.spyOn(settingsRepo, 'set').mockImplementation(async (key, value) => {
        const landed = deferred<void>()
        writes.push({ key: key.key, land: () => landed.resolve() })
        await landed.promise
        await set(key, value)
      })
    })
    /** The keys written so far, landed or held, in the order asked. */
    const keysAsked = () => writes.map((w) => w.key)

    it('marks the journey offered as the offer shows, one write at a time', async () => {
      const lisbon = await tag('journey', 'Lisbon', { start_date: today })
      await openNew()
      // The composable marks nothing by itself: the page says when the line shows.
      await new Promise((r) => setTimeout(r, 0))
      expect(writes).toHaveLength(0)
      dialog.noteOfferShown(lisbon)
      await vi.waitFor(() => expect(keysAsked()).toEqual(['transactions.offeredJourneys']))
      expect(dialog.journeyOffer.value?.id).toBe(lisbon)

      // Porto, inside Lisbon, gets under way while Lisbon's mark is still being written: its
      // mark waits until that one has landed, or one would revert over the other.
      const porto = (
        await tagsRepo.create({
          kind: 'journey',
          name: 'Porto',
          parent_id: lisbon,
          details: { ...noDetails(), start_date: today },
        })
      ).id
      await useTagsStore().load()
      expect(dialog.journeyOffer.value?.id).toBe(porto)
      dialog.noteOfferShown(porto)
      await new Promise((r) => setTimeout(r, 0))
      expect(writes).toHaveLength(1)

      writes[0]!.land()
      await vi.waitFor(() => expect(writes).toHaveLength(2))
      writes[1]!.land()
      await vi.waitFor(async () =>
        expect(await settingsRepo.get(LayoutKeys.offeredJourneys)).toEqual([lisbon, porto]),
      )
      expect(useLayoutStore().offeredJourneys).toEqual([lisbon, porto])
      // Marked, still offered in this draft.
      expect(dialog.journeyOffer.value?.id).toBe(porto)
    })

    it("the accounts a Save remembers wait for the offered journey's write", async () => {
      const lisbon = await tag('journey', 'Lisbon', { start_date: today })
      await openNew()
      dialog.noteOfferShown(lisbon)
      await vi.waitFor(() => expect(keysAsked()).toEqual(['transactions.offeredJourneys']))
      dialog.change((d) => setTag(d, 'category', groceries))
      typePrice(eur(1250))

      const saved = dialog.save()
      await vi.waitFor(async () => expect(await count('transactions')).toBe(1))
      await new Promise((r) => setTimeout(r, 0))
      expect(keysAsked()).toEqual(['transactions.offeredJourneys'])

      writes[0]!.land()
      await vi.waitFor(() =>
        expect(keysAsked()).toEqual(['transactions.offeredJourneys', 'transactions.lastAccounts']),
      )
      writes[1]!.land()
      await saved
      expect(await settingsRepo.get(LayoutKeys.lastAccounts)).toEqual({ from: revolut, to: null })
    })

    it('a failed mark is said in the console, and the offer stays', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(settingsRepo, 'set').mockRejectedValue(new Error('disk full'))
      const lisbon = await tag('journey', 'Lisbon', { start_date: today })
      await openNew()
      dialog.noteOfferShown(lisbon)
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          'Could not note on this device that the journey was offered.',
          expect.any(Error),
        ),
      )
      expect(useLayoutStore().offeredJourneys).toEqual([])
      expect(dialog.journeyOffer.value?.id).toBe(lisbon)
    })
  })

  it('a place created at the till fills in the next visit', async () => {
    await openNew()
    fixAt(TBILISI)
    await vi.waitFor(() => expect(dialog.position.status.value).toBe('fixed'))
    await vi.waitFor(() => expect(dialog.draft.value!.position).toEqual(TBILISI))
    expect(resolved().place.value).toBeNull()

    const merchant = dialog.createTag('merchant', 'Lolita')
    dialog.change((d) => setTag(d, 'merchant', merchant))
    const category = dialog.createTag('category', 'Restaurants')
    dialog.change((d) => setTag(d, 'category', category))
    const place = dialog.createTag('location', 'Lolita')
    dialog.change((d) => setTag(d, 'place', place))
    typePrice(eur(2400))
    await dialog.save()
    expect(useTagsStore().byId.get(place)?.name).toBe('Lolita')

    target.value = null
    await openNew()
    // About 3 m north of where the place was made.
    fixAt({ lat: TBILISI.lat + 0.000027, lon: TBILISI.lon })
    await vi.waitFor(() => expect(resolved().place.value).toBe(place))
    expect(resolved().merchant).toMatchObject({ value: merchant, typed: false })
    expect(resolved().category).toMatchObject({ value: category, typed: false })
  })

  it('opens an edited row exactly as saved, and an unchanged save writes nothing', async () => {
    // A row on a card in another currency than the base, archived since.
    const oldCard = await account('Old card', 'USD')
    const usd = (mills: number) => moneyAmount(mills, 3, 'USD')
    const saved = await transactionsRepo.create({
      account_id__from: oldCard,
      account_id__to: null,
      amount__from: usd(12345),
      amount__to: usd(12345),
      transaction_at: localMoment('2026-10-30T09:12:41.250+04:00', 'Asia/Tbilisi'),
      date_override: null,
      tags: [],
      categories: [{ category_id: groceries, amount__from: usd(12345), amount__to: usd(12345) }],
      merchant_id: rewe,
      location_lat: 52.5,
      location_lon: 13.4,
      location_id: reweAlex,
    })
    await accountsRepo.archive(oldCard)

    const d = await open({ mode: 'edit', id: saved.id })
    expect(d.mode).toBe('edit')
    expect(dialog.stored.value?.id).toBe(saved.id)
    expect(positionCalls).toHaveLength(0)
    const r = resolved()
    expect(r.account.from).toMatchObject({ value: oldCard, typed: true })
    expect(r.currency).toEqual({ from: 'USD', to: 'USD' })
    expect(r.amount.from).toMatchObject({ value: usd(12345), typed: true })
    expect(r.category.value).toBe(groceries)
    expect(r.merchant.value).toBe(rewe)
    expect(r.place.value).toBe(reweAlex)
    expect(r.when.value).toEqual({ day: '2026-10-30', time: '09:12' })
    expect(r.blocked).toBeNull()
    expect(dialog.hasChanges.value).toBe(false)

    expect(await dialog.save()).toBe(saved.id)
    const after = (await transactionsRepo.findById(saved.id))!
    expect(after.updated_at_utc).toEqual(saved.updated_at_utc)
    expect(after.transaction_at).toEqual(saved.transaction_at)
    expect(useTransactionsStore().revision).toBe(0)
    expect(useLayoutStore().lastAccounts).toEqual({ from: revolut, to: null })
  })

  it('an opening overtaken by the next one drops its late answer', async () => {
    const row = (description: string) =>
      transactionsRepo.create({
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
        description__user: description,
      })
    const first = await row('first')
    const second = await row('second')
    // The first row's read answers only when the test lets it.
    const late = deferred<void>()
    const find = transactionsRepo.findById.bind(transactionsRepo)
    vi.spyOn(transactionsRepo, 'findById').mockImplementation(async (id) => {
      if (id === first.id) await late.promise
      return find(id)
    })

    target.value = { mode: 'edit', id: first.id }
    await vi.waitFor(() => expect(transactionsRepo.findById).toHaveBeenCalledWith(first.id))
    const d = await open({ mode: 'edit', id: second.id })
    expect(d.description).toBe('second')

    late.resolve()
    await vi.waitFor(() => expect(transactionsRepo.findById).toHaveBeenCalledTimes(2))
    await new Promise((r) => setTimeout(r, 0))
    expect(dialog.stored.value?.id).toBe(second.id)
    expect(dialog.draft.value?.description).toBe('second')
  })

  it('says when the row is gone', async () => {
    target.value = { mode: 'edit', id: newId() }
    await vi.waitFor(() =>
      expect(dialog.loadError.value).toBe('This transaction is not there any more.'),
    )
    expect(dialog.draft.value).toBeNull()
  })

  it('refuses to save while something is missing, writing nothing', async () => {
    await openNew()
    await expect(dialog.save()).rejects.toThrow('Type the amount to save')
    expect(dialog.saveError.value).toBeNull()
    expect(await count('transactions')).toBe(0)
  })

  it('a refused write says why and reloads the tags', async () => {
    await openNew()
    const lolita = dialog.createTag('merchant', 'Lolita')
    dialog.change((d) => setTag(d, 'merchant', lolita))
    dialog.change((d) => setTag(d, 'category', groceries))
    typePrice(eur(450))
    // Meanwhile another tab makes a merchant of that name.
    const taken = await tag('merchant', 'Lolita')

    await expect(dialog.save()).rejects.toThrow()
    expect(dialog.saveError.value).toMatch(/^Could not save\. /)
    expect(dialog.saving.value).toBe(false)
    expect(useTagsStore().byId.get(taken)?.name).toBe('Lolita')
    expect(dialog.draft.value?.newTags.map((t) => t.name)).toEqual(['Lolita'])
    expect(await count('transactions')).toBe(0)

    // The reason was about the expense: another kind starts without it.
    target.value = { mode: 'new', kind: 'income' }
    expect(dialog.draft.value?.kind).toBe('income')
    expect(dialog.saveError.value).toBeNull()
  })

  it('a second press while saving saves once', async () => {
    await openNew()
    dialog.change((d) => setTag(d, 'category', groceries))
    typePrice(eur(1250))
    const [a, b] = await Promise.all([dialog.save(), dialog.save()])
    expect(b).toBe(a)
    expect(await count('transactions')).toBe(1)
  })

  it('deletes a saved row, and only a saved one', async () => {
    await openNew()
    await expect(dialog.remove()).rejects.toThrow('Only a saved transaction can be deleted.')
    dialog.change((d) => setTag(d, 'category', groceries))
    typePrice(eur(1250))
    const id = await dialog.save()

    target.value = { mode: 'edit', id }
    await vi.waitFor(() => expect(dialog.stored.value?.id).toBe(id))
    // A second press while deleting deletes once.
    expect(await Promise.all([dialog.remove(), dialog.remove()])).toEqual([id, id])
    expect(await transactionsRepo.findById(id)).toBeNull()
    expect(useTransactionsStore().revision).toBe(2)
  })

  it('TXN-13.9 a failed delete says why, keeps the row and the draft, and a second press tries again', async () => {
    await openNew()
    dialog.change((d) => setTag(d, 'category', groceries))
    typePrice(eur(1250))
    const id = await dialog.save()
    target.value = { mode: 'edit', id }
    await vi.waitFor(() => expect(dialog.stored.value?.id).toBe(id))
    vi.spyOn(transactionsRepo, 'softDelete').mockRejectedValueOnce(new Error('disk full'))

    await expect(dialog.remove()).rejects.toThrow('disk full')
    expect(dialog.saveError.value).toBe('Could not delete. disk full')
    expect(await transactionsRepo.findById(id)).not.toBeNull()
    expect(dialog.draft.value?.mode).toBe('edit')

    // The failed press is over: the next one deletes, and the reason goes.
    expect(await dialog.remove()).toBe(id)
    expect(dialog.saveError.value).toBeNull()
    expect(await transactionsRepo.findById(id)).toBeNull()
  })

  describe('a sync while an edit is open', () => {
    const BERLIN_0912 = localMoment('2026-10-30T09:12:00.000+01:00', 'Europe/Berlin')
    /** Lunch, 12.50 € on Revolut in Groceries at 09:12 (a bank time), as this device opens it. */
    const lunch = () =>
      transactionsRepo.create({
        account_id__from: revolut,
        account_id__to: null,
        amount__from: eur(1250),
        amount__to: eur(1250),
        transaction_at: BERLIN_0912,
        transaction_at_source: 'bank',
        date_override: null,
        tags: [],
        categories: [{ category_id: groceries, amount__from: eur(1250), amount__to: eur(1250) }],
        location_lat: null,
        location_lon: null,
        location_id: null,
        description__user: 'lunch',
      })
    /** What the laptop's import added to the row: the dialog has no field for it, nor for the position. */
    const LAPTOP_AUTO = { text: 'REWE SAGT DANKE' }
    /** Another device's edit of `id`, a moment later, as a sync merges it in. */
    async function laptopEdits(id: UUID): Promise<void> {
      await new Promise((r) => setTimeout(r, 5)) // its own stamp, later than the opened row's
      await transactionsRepo.update(id, {
        amount__from: eur(1500),
        amount__to: eur(1500),
        categories: [{ category_id: drugstore, amount__from: eur(1500), amount__to: eur(1500) }],
        transaction_at: localMoment('2026-10-30T10:30:00.000+01:00', 'Europe/Berlin'),
        transaction_at_source: 'typed',
        description__user: 'from the laptop',
        description__auto: LAPTOP_AUTO,
        location_lat: AT_REWE.lat,
        location_lon: AT_REWE.lon,
      })
    }
    /** The row as the database holds it, its tombstone too. */
    const rawRow = async (id: UUID) =>
      (
        await db.exec<{
          description__user: string | null
          deleted_at_utc: string | null
          updated_at_utc: string
        }>('SELECT description__user, deleted_at_utc, updated_at_utc FROM transactions WHERE id = ?', [
          id,
        ])
      )[0]!
    /** Lets the dialog's re-read after a merge land. */
    const settled = () => new Promise((r) => setTimeout(r, 20))

    it('TXN-12.8 a merge that changed the open row shows it changed elsewhere; one that left it as opened shows nothing', async () => {
      const saved = await lunch()
      await open({ mode: 'edit', id: saved.id })
      const transactions = useTransactionsStore()

      transactions.markChanged() // a sync merged nothing into this row
      await settled()
      expect(dialog.elsewhere.value).toBeNull()

      await laptopEdits(saved.id)
      await settled()
      expect(dialog.elsewhere.value).toBeNull() // not watched between syncs: the merge tells

      transactions.markChanged()
      await vi.waitFor(() => expect(dialog.elsewhere.value).toBe('changed'))
      // The dialog still shows the row as it opened, and nothing was typed.
      expect(dialog.draft.value?.description).toBe('lunch')
      expect(dialog.stored.value?.description__user).toBe('lunch')
      expect(dialog.hasChanges.value).toBe(false)

      // The next opening starts without it.
      target.value = null
      await open({ mode: 'edit', id: saved.id })
      expect(dialog.elsewhere.value).toBeNull()
    })

    it('TXN-12.8 a save of its own is no change elsewhere', async () => {
      const saved = await lunch()
      await open({ mode: 'edit', id: saved.id })
      dialog.change((d) => setDescription(d, 'lunch with Anna'))
      await dialog.save()
      await settled()
      expect(useTransactionsStore().revision).toBe(1)
      expect(dialog.elsewhere.value).toBeNull()
    })

    it('TXN-12.9 Save after a change elsewhere makes the row what the dialog shows, the fields not touched here too', async () => {
      const saved = await lunch()
      await open({ mode: 'edit', id: saved.id })
      await laptopEdits(saved.id)
      useTransactionsStore().markChanged()
      await vi.waitFor(() => expect(dialog.elsewhere.value).toBe('changed'))

      dialog.change((d) => setDescription(d, 'lunch with Anna'))
      expect(await dialog.save()).toBe(saved.id)

      const after = (await transactionsRepo.findById(saved.id))!
      expect(after.description__user).toBe('lunch with Anna')
      expect(after.amount__from).toEqual(eur(1250))
      expect(after.amount__to).toEqual(eur(1250))
      expect(after.categories).toEqual([
        { category_id: groceries, amount__from: eur(1250), amount__to: eur(1250) },
      ])
      expect(after.transaction_at).toEqual(BERLIN_0912)
      expect(after.transaction_at_source).toBe('bank')
      // What the dialog has no field for stays as the laptop left it (TXN-12.4).
      expect(after.description__auto).toEqual(LAPTOP_AUTO)
      expect([after.location_lat, after.location_lon]).toEqual([AT_REWE.lat, AT_REWE.lon])
      expect(dialog.saveError.value).toBeNull()
    })

    it('TXN-12.9 Save reads the row again: a change merged but not yet announced is written over too', async () => {
      const saved = await lunch()
      await open({ mode: 'edit', id: saved.id })
      await laptopEdits(saved.id) // merged; the tab has not been told yet

      dialog.change((d) => setTag(d, 'merchant', rewe))
      await dialog.save()

      const after = (await transactionsRepo.findById(saved.id))!
      expect(after.merchant_id).toBe(rewe)
      expect(after.description__user).toBe('lunch')
      expect(after.amount__from).toEqual(eur(1250))
      expect(after.categories.map((p) => p.category_id)).toEqual([groceries])
      expect(after.transaction_at).toEqual(BERLIN_0912)
    })

    it('TXN-12.9 tags the open row uses, merged into others elsewhere, stay merged: a Save of the note keeps the tags they went into', async () => {
      const saved = await lunch()
      await transactionsRepo.update(saved.id, { merchant_id: rewe })
      await open({ mode: 'edit', id: saved.id })
      await new Promise((r) => setTimeout(r, 5))
      // The laptop merges them (each merge stamps the row); this tab has not read the tags again.
      await tagsRepo.merge(groceries, drugstore)
      await tagsRepo.merge(rewe, dm)

      dialog.change((d) => setDescription(d, 'lunch with Anna'))
      expect(await dialog.save()).toBe(saved.id)

      expect(dialog.saveError.value).toBeNull()
      const after = (await transactionsRepo.findById(saved.id))!
      expect(after.description__user).toBe('lunch with Anna')
      expect(after.categories).toEqual([
        { category_id: drugstore, amount__from: eur(1250), amount__to: eur(1250) },
      ])
      expect(after.merchant_id).toBe(dm)
    })

    it('TXN-12.9 a category merged elsewhere keeps the amounts as the row holds them, which its parts add up to', async () => {
      const saved = await lunch()
      await open({ mode: 'edit', id: saved.id })
      await new Promise((r) => setTimeout(r, 5))
      await tagsRepo.merge(groceries, drugstore)
      await transactionsRepo.update(saved.id, {
        amount__from: eur(1500),
        amount__to: eur(1500),
        categories: [{ category_id: drugstore, amount__from: eur(1500), amount__to: eur(1500) }],
      })
      useTransactionsStore().markChanged()
      await vi.waitFor(() => expect(dialog.elsewhere.value).toBe('changed'))

      dialog.change((d) => setDescription(d, 'lunch with Anna'))
      await dialog.save()

      const after = (await transactionsRepo.findById(saved.id))!
      expect(after.description__user).toBe('lunch with Anna')
      expect(after.amount__from).toEqual(eur(1500))
      expect(after.categories).toEqual([
        { category_id: drugstore, amount__from: eur(1500), amount__to: eur(1500) },
      ])
    })

    it('TXN-12.9 a transfer keeps the journey the row holds now: the dialog shows none for it', async () => {
      const trip = await tag('journey', 'Tbilisi trip')
      const transfer = await transactionsRepo.create({
        account_id__from: revolut,
        account_id__to: tbc,
        amount__from: eur(10000),
        amount__to: gel(30000),
        transaction_at: BERLIN_0912,
        date_override: null,
        tags: [],
        categories: [{ category_id: groceries, amount__from: eur(10000), amount__to: gel(30000) }],
        location_lat: null,
        location_lon: null,
        location_id: null,
        description__user: 'to the GEL card',
      })
      await open({ mode: 'edit', id: transfer.id })
      await new Promise((r) => setTimeout(r, 5))
      await transactionsRepo.update(transfer.id, { journey_id: trip }) // the laptop's

      dialog.change((d) => setDescription(d, 'to the GEL card, for rent'))
      await dialog.save()

      const after = (await transactionsRepo.findById(transfer.id))!
      expect(after.description__user).toBe('to the GEL card, for rent')
      expect(after.journey_id).toBe(trip)
    })

    it('TXN-12.9 Save with nothing changed in the dialog writes nothing: the change elsewhere stays', async () => {
      const saved = await lunch()
      await open({ mode: 'edit', id: saved.id })
      await laptopEdits(saved.id)
      useTransactionsStore().markChanged()
      await vi.waitFor(() => expect(dialog.elsewhere.value).toBe('changed'))
      const merged = await rawRow(saved.id)

      expect(await dialog.save()).toBe(saved.id)

      expect(await rawRow(saved.id)).toEqual(merged)
      expect((await transactionsRepo.findById(saved.id))!.amount__from).toEqual(eur(1500))
    })

    it('TXN-12.10 a row deleted elsewhere: the open edit says so, and Save and Delete refuse, writing nothing', async () => {
      const saved = await lunch()
      await open({ mode: 'edit', id: saved.id })
      await new Promise((r) => setTimeout(r, 5))
      await transactionsRepo.softDelete(saved.id) // the laptop's delete, merged in
      useTransactionsStore().markChanged()
      await vi.waitFor(() => expect(dialog.elsewhere.value).toBe('deleted'))
      const tombstone = await rawRow(saved.id)
      expect(tombstone.deleted_at_utc).not.toBeNull()
      const revision = useTransactionsStore().revision

      // With nothing typed there is nothing to lose: Save writes nothing and the page closes.
      expect(await dialog.save()).toBe(saved.id)
      expect(await rawRow(saved.id)).toEqual(tombstone)

      dialog.change((d) => setDescription(d, 'lunch with Anna'))
      await expect(dialog.save()).rejects.toThrow('deleted on another device')
      expect(dialog.saveError.value).toBe(
        'Could not save. This transaction was deleted on another device after you opened it.',
      )
      expect(await rawRow(saved.id)).toEqual(tombstone)
      // What was typed is still there, so closing asks first.
      expect(dialog.draft.value?.description).toBe('lunch with Anna')
      expect(dialog.hasChanges.value).toBe(true)

      await expect(dialog.remove()).rejects.toThrow('deleted on another device')
      expect(dialog.saveError.value).toBe(
        'Could not delete. This transaction was deleted on another device after you opened it.',
      )
      expect(await rawRow(saved.id)).toEqual(tombstone)
      expect(useTransactionsStore().revision).toBe(revision) // nothing written
    })

    it('TXN-12.10 a delete merged but not yet announced is found at Save', async () => {
      const saved = await lunch()
      await open({ mode: 'edit', id: saved.id })
      await transactionsRepo.softDelete(saved.id)
      const tombstone = await rawRow(saved.id)

      dialog.change((d) => setDescription(d, 'lunch with Anna'))
      await expect(dialog.save()).rejects.toThrow('deleted on another device')
      expect(dialog.elsewhere.value).toBe('deleted')
      expect(await rawRow(saved.id)).toEqual(tombstone)
    })
  })
  describe('the remembered day (MTKR-375)', () => {
    const PICKED = '2020-03-17'
    beforeEach(() => rememberDay(null))
    afterEach(() => rememberDay(null))

    /** Saves a new expense of 12.50 dated `day` (typed over the derived day), or on the dialog's own day. */
    async function saveNew(day: string | null): Promise<UUID> {
      await openNew()
      dialog.change((d) => setAccount(d, 'from', revolut))
      dialog.change((d) => setTag(d, 'category', groceries))
      typePrice(eur(1250))
      if (day !== null)
        dialog.change((d) => setWhen(d, { day, time: resolved().when.value.time }))
      const id = await dialog.save()
      target.value = null
      return id
    }

    it('TXN-10.16 a new transaction opens on the day of the last one saved with a picked day, derived, and saves it as typed', async () => {
      await saveNew(PICKED)
      const draft = await openNew()
      expect(draft.when).toBeNull()
      expect(resolved().when).toMatchObject({
        typed: false,
        source: 'the day of your last new transaction',
      })
      expect(resolved().when.value.day).toBe(PICKED)
      // The time is the moment the dialog opened.
      expect(resolved().when.value.time).toBe(
        dialog.openedAt.value.local.slice(11, 16),
      )

      typePrice(eur(300))
      dialog.change((d) => setAccount(d, 'from', revolut))
      dialog.change((d) => setTag(d, 'category', groceries))
      const row = (await transactionsRepo.findById(await dialog.save()))!
      expect(row.transaction_at.local.slice(0, 10)).toBe(PICKED)
      expect(row.transaction_at_source).toBe('typed')
      // The day is remembered again from this save.
      expect(rememberedDay()).toBe(PICKED)
    })

    it('TXN-10.17 the day is forgotten an hour after the last save, and a day that is today clears it', async () => {
      rememberDay(PICKED, Date.now() - REMEMBER_MS - 1000)
      await openNew()
      expect(resolved().when.typed).toBe(false)
      expect(resolved().when.source).toBe('now')
      expect(resolved().when.value.day).toBe(todayLocal())
      target.value = null

      rememberDay(PICKED)
      await saveNew(todayLocal())
      expect(rememberedDay()).toBeNull()
      await openNew()
      expect(resolved().when.source).toBe('now')
    })

    it('TXN-10.18 an edit neither sets nor uses the remembered day', async () => {
      const id = await saveNew(null)
      rememberDay(PICKED)
      const edit = await open({ mode: 'edit', id })
      expect(edit.when?.value.day).toBe(todayLocal())
      expect(resolved().when.source).toBeNull()
      dialog.change((d) => setWhen(d, { day: '2020-05-02', time: '10:00' }))
      await dialog.save()
      expect(rememberedDay()).toBe(PICKED)
      expect((await transactionsRepo.findById(id))!.transaction_at.local.slice(0, 10)).toBe(
        '2020-05-02',
      )
    })
    it('TXN-10.16 picking another zone keeps the remembered day\'s wall clock, as a picked day does, and saves it typed', async () => {
      rememberDay(PICKED)
      await openNew()
      const time = resolved().when.value.time
      dialog.change((d) => setAccount(d, 'from', revolut))
      dialog.change((d) => setTag(d, 'category', groceries))
      typePrice(eur(100))
      dialog.change((d) => setZone(d, 'Asia/Tokyo'))
      expect(resolved().when.value).toEqual({ day: PICKED, time })
      const row = (await transactionsRepo.findById(await dialog.save()))!
      expect(row.transaction_at.zone).toBe('Asia/Tokyo')
      expect(row.transaction_at.local.slice(0, 16)).toBe(`${PICKED}T${time}`)
      expect(row.transaction_at_source).toBe('typed')
    })

    describe('the hour', () => {
      beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
      afterEach(() => vi.useRealTimers())

      it('TXN-10.17 a new transaction saved untouched on the remembered day starts the hour again', async () => {
        rememberDay(PICKED)
        vi.setSystemTime(Date.now() + 59 * 60 * 1000)
        await openNew()
        expect(resolved().when.value.day).toBe(PICKED)
        dialog.change((d) => setAccount(d, 'from', revolut))
        dialog.change((d) => setTag(d, 'category', groceries))
        typePrice(eur(100))
        await dialog.save()
        target.value = null
        // 61 minutes after the first save, 2 after the second: still there.
        vi.setSystemTime(Date.now() + 2 * 60 * 1000)
        expect(rememberedDay()).toBe(PICKED)
        vi.setSystemTime(Date.now() + REMEMBER_MS)
        expect(rememberedDay()).toBeNull()
      })

      it('TXN-10.17 the day holds to the last millisecond before the hour and is gone at it', () => {
        rememberDay(PICKED)
        vi.setSystemTime(Date.now() + REMEMBER_MS - 1)
        expect(rememberedDay()).toBe(PICKED)
        vi.setSystemTime(Date.now() + 1)
        expect(rememberedDay()).toBeNull()
      })
    })
  })
})
