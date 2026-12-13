import { describe, it, expect, vi } from 'vitest'
import { localMoment, momentFromWall, wallOf } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { Account, CategoryPart, TagDetailValues, Transaction } from '@/db/types'
import { noDetails } from '@/db/repositories/TagDetailsRepository'
import { COLOUR_PRESETS } from '@/format/colours'
import { formatShortDate } from '@/format/date'
import { KIND_ICONS } from '@/tags/look'
import { ACCOUNTS, account, id, txn } from '@/components/transactions/__tests__/fixtures'
import { byId, tag } from '@/tags/__tests__/fixtures'
import {
  createTag,
  draftFromInput,
  hasChanges,
  newDraft,
  resetAmount,
  resetPriceCurrency,
  resolveDraft,
  sameDraft,
  setAccount,
  setDateOnly,
  setDescription,
  setOverride,
  setPosition,
  setPriceCurrency,
  setRefund,
  setTag,
  setTags,
  setWhen,
  setZone,
  switchKind,
  toCreate,
  toKeptEdit,
  toPatch,
  typeAmount,
  type DraftContext,
  type TransactionDraft,
} from '../draft'
import { undoLastEdit } from '../draftSplit'

const AT = new Date('2026-10-26T00:00:00.000Z')
const BERLIN = 'Europe/Berlin'
const TODAY = '2026-11-01'
/** The dialog opened at 14:32:41.250 on 1 Nov in Berlin. */
const OPENED = localMoment('2026-11-01T14:32:41.250+01:00', BERLIN)

const money = (value: number, scale: number, currency: string) =>
  moneyAmount(value, scale, currency)
const eur = (cents: number) => money(cents, 2, 'EUR')
const amd = (value: number) => money(value, 0, 'AMD')
const rateOf = (day: string) => `rate of ${formatShortDate(day, TODAY)}`

const GEL_CARD = account('TBC', 'GEL')
const OLD_CARD: Account = { ...account('Old card', 'EUR'), archived_at_utc: AT }
const accountsById = new Map([...ACCOUNTS, GEL_CARD, OLD_CARD].map((a) => [a.id, a]))

const groceries = tag('Groceries')
const drugstore = tag('Drugstore')
const pizza = tag('Pizza')
const gifts = tag('Gifts')
const savings = tag('Savings')
const salary = tag('Salary', { is_income: true })
const oldCategory = tag('Old category', { archived_at_utc: AT })
const rewe = tag('Rewe', { kind: 'merchant' })
const dm = tag('dm', { kind: 'merchant' })
const tashir = tag('Tashir Pizza', { kind: 'merchant' })
const kiosk = tag('Kiosk', { kind: 'merchant' })
const goneShop = tag('Gone Shop', { kind: 'merchant', archived_at_utc: AT })
const reweAlex = tag('Rewe Alexanderplatz', { kind: 'location' })
const dmAlexa = tag('dm Alexa', { kind: 'location' })
const corner = tag('Corner', { kind: 'location' })
const lisbon = tag('Lisbon', { kind: 'journey' })
const weekly = tag('weekly', { kind: 'tag' })

const tagsById = byId(
  groceries,
  drugstore,
  pizza,
  gifts,
  savings,
  salary,
  oldCategory,
  rewe,
  dm,
  tashir,
  kiosk,
  goneShop,
  reweAlex,
  dmAlexa,
  corner,
  lisbon,
  weekly,
)

const details = new Map<ShortId, TagDetailValues>([
  [reweAlex.id, { ...noDetails(), merchant_id: rewe.id }],
  [dmAlexa.id, { ...noDetails(), merchant_id: dm.id }],
  [corner.id, { ...noDetails(), merchant_id: goneShop.id }],
  [rewe.id, { ...noDetails(), default_category_id: groceries.id }],
  [dm.id, { ...noDetails(), default_category_id: drugstore.id }],
  [tashir.id, { ...noDetails(), default_category_id: pizza.id }],
  [kiosk.id, { ...noDetails(), default_category_id: oldCategory.id }],
  [goneShop.id, { ...noDetails(), default_category_id: gifts.id }],
  [lisbon.id, { ...noDetails(), currency: 'AMD' }],
])

function ctx(over: Partial<DraftContext> = {}): DraftContext {
  return {
    accountsById,
    tagsById,
    details,
    listAccountId: null,
    lastAccounts: { from: null, to: null },
    openedAt: OPENED,
    today: TODAY,
    baseCurrency: 'EUR',
    matchedPlace: null,
    journey: null,
    rate: () => null,
    ...over,
  }
}

/** 1 € = 430.1 AMD, applied on 1 Nov. */
function rate430(_day: string, from: string, to: string) {
  return from === 'EUR' && to === 'AMD' ? { rate: 430.1, date: TODAY } : null
}

/** A new expense from Revolut (EUR) paying 800 AMD. */
function payingAmd(): TransactionDraft {
  let d = newDraft('expense', OPENED)
  d = setAccount(d, 'from', id('Revolut'))
  d = setPriceCurrency(d, 'AMD')
  return typeAmount(d, 'to', amd(800))
}

function categoryPart(category: ShortId, from: MoneyAmount, to: MoneyAmount): CategoryPart {
  return { category_id: category, amount__from: from, amount__to: to }
}

/** A saved expense of 12.505 € from Revolut, at 09:15:42 on 26 Oct in Berlin. */
function threeDecimalRow(): Transaction {
  const amount = money(12505, 3, 'EUR')
  return txn({
    id: asUuid('three-decimals'),
    account_id__from: id('Revolut'),
    amount__from: amount,
    amount__to: amount,
    transaction_at: localMoment('2026-10-26T09:15:42.120+01:00', BERLIN),
    categories: [categoryPart(groceries.id, amount, amount)],
  })
}

/** Kaspi paying 65.00 GEL (12,500 ₸) in Tbilisi, split over two categories at 6 decimals. */
function splitRow(): Transaction {
  return txn({
    id: asUuid('split'),
    categories: [
      categoryPart(groceries.id, money(7812345678, 6, 'KZT'), money(40625000, 6, 'GEL')),
      categoryPart(gifts.id, money(4687654322, 6, 'KZT'), money(24375000, 6, 'GEL')),
    ],
  })
}

/** 0.00420000 BTC from the Ledger to Revolut as 250.00 €. */
function btcTransferRow(): Transaction {
  const btc = money(420000, 8, 'BTC')
  return txn({
    id: asUuid('btc'),
    account_id__from: id('Ledger'),
    account_id__to: id('Revolut'),
    amount__from: btc,
    amount__to: eur(25000),
    categories: [categoryPart(savings.id, btc, eur(25000))],
  })
}

/** Kaspi paying 65.00 GEL at 14:30:17.250 in Tbilisi, with every tag field and a position. */
function tbilisiRow(): Transaction {
  const kzt = money(1250000, 2, 'KZT')
  const gel = money(6500, 2, 'GEL')
  return txn({
    id: asUuid('tbilisi'),
    transaction_at: localMoment('2026-10-26T14:30:17.250+04:00', 'Asia/Tbilisi'),
    categories: [categoryPart(groceries.id, kzt, gel)],
    merchant_id: rewe.id,
    location_id: reweAlex.id,
    journey_id: lisbon.id,
    tags: [weekly.id],
    description__user: 'Khachapuri',
    location_lat: 41.693083,
    location_lon: 44.801561,
  })
}

/** 100.00 € from Revolut arriving as 99.50 € in Cash: one currency, a fee between the sides. */
function feeRow(): Transaction {
  return txn({
    id: asUuid('fee'),
    account_id__from: id('Revolut'),
    account_id__to: id('Cash'),
    amount__from: eur(10000),
    amount__to: eur(9950),
    categories: [categoryPart(savings.id, eur(10000), eur(9950))],
  })
}

/**
 * 100.00 € in Groceries, its one part at six decimals: what a Tags-page merge or sync's tag repair
 * leaves when it joins two parts of one category (`redirectParts` sums at the larger scale).
 */
function mergedPartRow(): Transaction {
  const part = money(100000000, 6, 'EUR')
  return txn({
    id: asUuid('merged-part'),
    account_id__from: id('Revolut'),
    amount__from: eur(10000),
    amount__to: eur(10000),
    categories: [categoryPart(groceries.id, part, part)],
  })
}

/** The BTC transfer, saved with a journey (made elsewhere: the dialog saves none on a transfer). */
function journeyTransferRow(): Transaction {
  return { ...btcTransferRow(), id: asUuid('btc-journey'), journey_id: lisbon.id }
}

/** The demo rent: 850.00 € paid on 28 Oct, accounted for 1 Nov at 00:00. */
function rentRow(): Transaction {
  return txn({
    id: asUuid('rent'),
    account_id__from: id('Revolut'),
    amount__from: eur(85000),
    amount__to: eur(85000),
    transaction_at: localMoment('2026-10-28T09:15:00.000+01:00', BERLIN),
    date_override: momentFromWall('2026-11-01', '00:00', BERLIN),
    categories: [categoryPart(groceries.id, eur(85000), eur(85000))],
  })
}

describe('the transaction draft', () => {
  it('a new expense pre-fills the last-used account, its currency and now', () => {
    const r = resolveDraft(
      newDraft('expense', OPENED),
      ctx({ lastAccounts: { from: id('Revolut'), to: id('Cash') } }),
    )
    expect(r.account.from).toEqual({
      value: id('Revolut'),
      typed: false,
      source: 'last used',
    })
    expect(r.account.to.value).toBeNull()
    expect(r.priceSide).toBe('to')
    expect(r.second).toBe('from')
    expect(r.currency).toEqual({ from: 'EUR', to: 'EUR' })
    expect(r.twoCurrencies).toBe(false)
    expect(r.priceCurrency).toEqual({
      value: 'EUR',
      typed: false,
      source: "the account's currency",
    })
    expect(r.when).toEqual({
      value: { day: '2026-11-01', time: '14:32' },
      typed: false,
      source: 'now',
    })
    expect(r.moment).toBe(OPENED)
    expect(r.blocked).toEqual({ field: 'amount', side: 'to', reason: 'Type the amount to save' })

    // The list's one account comes first; an archived or missing one is never filled in.
    const listed = resolveDraft(
      newDraft('expense', OPENED),
      ctx({ listAccountId: id('Kaspi'), lastAccounts: { from: id('Revolut'), to: null } }),
    )
    expect(listed.account.from).toMatchObject({ value: id('Kaspi'), source: 'from the statement' })
    const stale = resolveDraft(
      newDraft('expense', OPENED),
      ctx({ listAccountId: OLD_CARD.id, lastAccounts: { from: id('Closed'), to: null } }),
    )
    expect(stale.account.from.value).toBeNull()
    expect(stale.priceCurrency).toMatchObject({ value: 'EUR', source: 'the base currency' })
    expect(stale.blocked).toEqual({
      field: 'account',
      side: 'from',
      reason: 'Pick an account to save',
    })
  })

  it("TXN-03.6 the list's one account is named \"from the statement\"", () => {
    const listed = resolveDraft(
      newDraft('expense', OPENED),
      ctx({ listAccountId: id('Kaspi') }),
    )
    expect(listed.account.from.source).toBe('from the statement')
  })

  it('TXN-03.15 with exactly one active account and nothing else to go by, a new expense fills it in as derived', () => {
    const only = account('Wallet', 'EUR')
    const one = ctx({ accountsById: new Map([[only.id, only]]) })
    const r = resolveDraft(newDraft('expense', OPENED), one)
    expect(r.account.from).toEqual({ value: only.id, typed: false, source: 'your only account' })
    // An income takes it on its own (to) side.
    const income = resolveDraft(newDraft('income', OPENED), one)
    expect(income.account.to).toMatchObject({ value: only.id, source: 'your only account' })
    // Last used and the list's account come first.
    const listed = resolveDraft(newDraft('expense', OPENED), { ...one, listAccountId: only.id })
    expect(listed.account.from.source).toBe('from the statement')
    const last = resolveDraft(newDraft('expense', OPENED), {
      ...one,
      lastAccounts: { from: only.id, to: null },
    })
    expect(last.account.from.source).toBe('last used')
    // An archived second account does not count; two active ones do not offer either.
    const archived: Account = { ...account('Old', 'EUR'), archived_at_utc: AT }
    const withArchived = ctx({
      accountsById: new Map([only, archived].map((a) => [a.id, a] as const)),
    })
    expect(resolveDraft(newDraft('expense', OPENED), withArchived).account.from.value).toBe(only.id)
    const two = ctx({
      accountsById: new Map([only, account('Card', 'EUR')].map((a) => [a.id, a] as const)),
    })
    expect(resolveDraft(newDraft('expense', OPENED), two).account.from.value).toBeNull()
    // A transfer's two sides never get the same one.
    const transfer = resolveDraft(newDraft('transfer', OPENED), one)
    expect(transfer.account.from.value).toBe(only.id)
    expect(transfer.account.to.value).toBeNull()
  })

  it("TZ-01.4 a new draft's time left to now saves as now, a typed one as typed", () => {
    let d = newDraft('expense', OPENED)
    d = setAccount(d, 'from', id('Revolut'))
    d = typeAmount(d, 'to', money(1250, 2, 'EUR'))
    d = setTag(d, 'category', groceries.id)
    expect(toCreate(d, resolveDraft(d, ctx())).input.transaction_at_source).toBe('now')
    const typed = setWhen(d, { day: '2026-10-30', time: '09:15' })
    expect(toCreate(typed, resolveDraft(typed, ctx())).input.transaction_at_source).toBe('typed')
  })

  it('TZ-03.3 an edit that changes the time saves it as typed; one that does not leaves the source', () => {
    const stored = txn({ id: asUuid('src'), transaction_at_source: 'bank' })
    const same = draftFromInput(stored)
    expect(toPatch(same, resolveDraft(same, ctx()), stored).patch.transaction_at_source).toBe(
      undefined,
    )
    const noted = setDescription(same, 'a note')
    const { patch: kept } = toPatch(noted, resolveDraft(noted, ctx()), stored)
    expect(kept.description__user).toBe('a note')
    expect(kept).not.toHaveProperty('transaction_at_source')
    const moved = setWhen(same, { day: '2026-10-28', time: '18:00' })
    const { patch } = toPatch(moved, resolveDraft(moved, ctx()), stored)
    expect(patch.transaction_at).toBeDefined()
    expect(patch.transaction_at_source).toBe('typed')
  })

  describe('No exact time (a date only)', () => {
    const noon = (day: string, zone = 'Asia/Tbilisi') => momentFromWall(day, '12:00', zone)

    it('TZ-13.1 a new draft with a date only saves at noon of its day, source date', () => {
      let d = newDraft('expense', OPENED)
      d = setAccount(d, 'from', id('Revolut'))
      d = typeAmount(d, 'to', money(1250, 2, 'EUR'))
      d = setTag(d, 'category', groceries.id)
      const ticked = setDateOnly(d, true, wallOf(OPENED))
      expect(hasChanges(ticked, resolveDraft(ticked, ctx()), null)).toBe(true)
      const { input } = toCreate(ticked, resolveDraft(ticked, ctx()))
      expect(input.transaction_at).toEqual(momentFromWall('2026-11-01', '12:00', BERLIN))
      expect(input.transaction_at_source).toBe('date')
      // Another day typed while ticked: noon of that day.
      const moved = setWhen(ticked, { day: '2026-10-30', time: '14:32' })
      expect(toCreate(moved, resolveDraft(moved, ctx())).input.transaction_at).toEqual(
        momentFromWall('2026-10-30', '12:00', BERLIN),
      )
      // Unticked: the time shown is back, typed.
      const unticked = setDateOnly(ticked, false, wallOf(OPENED))
      const back = toCreate(unticked, resolveDraft(unticked, ctx())).input
      expect(wallOf(back.transaction_at)).toEqual({ day: '2026-11-01', time: '14:32' })
      expect(back.transaction_at_source).toBe('typed')
    })

    it('a saved row ticked saves at noon with source date, and opens ticked again', () => {
      const stored: Transaction = { ...tbilisiRow(), transaction_at_source: 'typed' }
      const ticked = setDateOnly(draftFromInput(stored), true, wallOf(stored.transaction_at))
      const r = resolveDraft(ticked, ctx())
      expect(hasChanges(ticked, r, stored)).toBe(true)
      const { patch } = toPatch(ticked, r, stored)
      expect(patch.transaction_at).toEqual(noon('2026-10-26'))
      expect(patch.transaction_at_source).toBe('date')
      // Saved and opened again: the box is ticked, and nothing has changed.
      const saved: Transaction = { ...stored, ...patch } as Transaction
      const reopened = draftFromInput(saved)
      expect(reopened.dateOnly).toBe(true)
      expect(hasChanges(reopened, resolveDraft(reopened, ctx()), saved)).toBe(false)
      expect(toPatch(reopened, resolveDraft(reopened, ctx()), saved).patch).toEqual({})
      // Unticked again before Save: nothing to save.
      const untick = setDateOnly(ticked, false, wallOf(stored.transaction_at))
      expect(toPatch(untick, resolveDraft(untick, ctx()), stored).patch).toEqual({})
    })

    it('a row with a date only: another day stays a date only; unticked at noon it is typed', () => {
      const stored: Transaction = {
        ...tbilisiRow(),
        transaction_at: noon('2026-10-26'),
        transaction_at_source: 'date',
      }
      const d = draftFromInput(stored)
      expect(d.dateOnly).toBe(true)
      const moved = setWhen(d, { day: '2026-10-24', time: '12:00' })
      const { patch: movedPatch } = toPatch(moved, resolveDraft(moved, ctx()), stored)
      expect(movedPatch.transaction_at).toEqual(noon('2026-10-24'))
      expect(movedPatch.transaction_at_source ?? 'date').toBe('date')
      // Unticked with the noon left as it is: the same moment, now typed.
      const untick = setDateOnly(d, false, wallOf(stored.transaction_at))
      const r = resolveDraft(untick, ctx())
      expect(hasChanges(untick, r, stored)).toBe(true)
      expect(toPatch(untick, r, stored).patch).toEqual({ transaction_at_source: 'typed' })
    })

    it('TZ-13.5 a date only at the bank’s booking time opens unchanged; another day is noon of it', () => {
      // A direct debit booked at 00:00 UTC, 04:00 in Tbilisi.
      const stored: Transaction = {
        ...tbilisiRow(),
        transaction_at: localMoment('2026-10-26T04:00:00.000+04:00', 'Asia/Tbilisi'),
        transaction_at_source: 'date',
      }
      const d = draftFromInput(stored)
      expect(hasChanges(d, resolveDraft(d, ctx()), stored)).toBe(false)
      expect(toPatch(d, resolveDraft(d, ctx()), stored).patch).toEqual({})
      const moved = setWhen(d, { day: '2026-10-25', time: '04:00' })
      expect(toPatch(moved, resolveDraft(moved, ctx()), stored).patch).toEqual({
        transaction_at: noon('2026-10-25'),
      })
      // An imported line like it, kept as it was: its own moment.
      const kept = toKeptEdit(d, resolveDraft(d, ctx()), stored).input
      expect(kept.transaction_at).toBe(stored.transaction_at)
      expect(kept.transaction_at_source).toBe('date')
    })

    it('an imported line: kept with its date only, ticked, or unticked', () => {
      const dated = {
        ...tbilisiRow(),
        transaction_at: noon('2026-10-26'),
        transaction_at_source: 'date' as const,
      }
      const d = draftFromInput(dated)
      expect(d.dateOnly).toBe(true)
      const kept = toKeptEdit(d, resolveDraft(d, ctx()), dated).input
      expect(kept.transaction_at).toBe(dated.transaction_at)
      expect(kept.transaction_at_source).toBe('date')
      const untick = setDateOnly(d, false, wallOf(dated.transaction_at))
      const typed = toKeptEdit(untick, resolveDraft(untick, ctx()), dated).input
      expect(wallOf(typed.transaction_at)).toEqual({ day: '2026-10-26', time: '12:00' })
      expect(typed.transaction_at_source).toBe('typed')
      // A timed line ticked: noon, a date only.
      const timed = { ...tbilisiRow(), transaction_at_source: 'bank' as const }
      const tick = setDateOnly(draftFromInput(timed), true, wallOf(timed.transaction_at))
      const madeDated = toKeptEdit(tick, resolveDraft(tick, ctx()), timed).input
      expect(madeDated.transaction_at).toEqual(noon('2026-10-26'))
      expect(madeDated.transaction_at_source).toBe('date')
    })
  })

  describe('a zone picked (stories-build design §8.2, ruling C4)', () => {
    const TBILISI = 'Asia/Tbilisi'
    /** A new expense ready to save: Revolut, 12.50 €, Groceries. */
    const ready = () => {
      let d = newDraft('expense', OPENED)
      d = setAccount(d, 'from', id('Revolut'))
      d = typeAmount(d, 'to', money(1250, 2, 'EUR'))
      return setTag(d, 'category', groceries.id)
    }
    /** A saved row (Tbilisi's, every field set) at `local` in `zone`, its time from `source`. */
    const saved = (local: string, zone: string, source: Transaction['transaction_at_source']) =>
      ({
        ...tbilisiRow(),
        transaction_at: localMoment(local, zone),
        transaction_at_source: source,
      }) as Transaction
    const patchOf = (d: TransactionDraft, stored: Transaction) =>
      toPatch(d, resolveDraft(d, ctx()), stored).patch

    it("TZ-01.3 TZ-01.4 a new draft's untouched time keeps the instant in the zone picked: the clock follows, the source stays now", () => {
      const d = setZone(ready(), TBILISI)
      const r = resolveDraft(d, ctx())
      // Opened at 14:32:41.250 in Berlin (13:32:41.250 UTC): 17:32 in Tbilisi.
      expect(r.when).toEqual({
        value: { day: '2026-11-01', time: '17:32' },
        typed: false,
        source: 'now',
      })
      expect(r.zone).toEqual({ value: TBILISI, typed: true, source: null })
      const { input } = toCreate(d, r)
      expect(input.transaction_at).toEqual(localMoment('2026-11-01T17:32:41.250+04:00', TBILISI))
      expect(input.transaction_at_source).toBe('now')
      // "This device's zone" picked again: derived, and the moment the dialog opened.
      const back = setZone(d, BERLIN)
      const rb = resolveDraft(back, ctx())
      expect(rb.zone).toEqual({ value: BERLIN, typed: false, source: "This device's zone" })
      expect(toCreate(back, rb).input.transaction_at).toEqual(OPENED)
      // A zone picked is something typed: closing asks; picked back, nothing is.
      const empty = newDraft('expense', OPENED)
      const picked = setZone(empty, TBILISI)
      expect(hasChanges(picked, resolveDraft(picked, ctx()), null)).toBe(true)
      const unpicked = setZone(picked, BERLIN)
      expect(hasChanges(unpicked, resolveDraft(unpicked, ctx()), null)).toBe(false)
    })

    it('TZ-01.5 a new draft with a typed time keeps the wall clock in the zone picked; the instant moves', () => {
      // Back home in Berlin, the Tbilisi sandwich typed as 15 Jan, 01:00, then Tbilisi picked.
      const typedFirst = setZone(setWhen(ready(), { day: '2026-01-15', time: '01:00' }), TBILISI)
      const pickedFirst = setWhen(setZone(ready(), TBILISI), { day: '2026-01-15', time: '01:00' })
      for (const d of [typedFirst, pickedFirst]) {
        const { input } = toCreate(d, resolveDraft(d, ctx()))
        expect(input.transaction_at).toEqual(localMoment('2026-01-15T01:00:00.000+04:00', TBILISI))
        expect(input.transaction_at_source).toBe('typed')
      }
    })

    it('TZ-03.2 TZ-03.3 an edit of a typed or unknown time keeps its wall clock, to the second, in the zone picked, and stamps typed', () => {
      for (const source of ['typed', null] as const) {
        const stored = saved('2026-10-26T14:30:17.000+01:00', BERLIN, source)
        const d = setZone(draftFromInput(stored), TBILISI)
        const r = resolveDraft(d, ctx())
        expect(r.when.value).toEqual({ day: '2026-10-26', time: '14:30' })
        expect(r.zone).toEqual({ value: TBILISI, typed: true, source: null })
        expect(hasChanges(d, r, stored)).toBe(true)
        expect(patchOf(d, stored)).toEqual({
          transaction_at: localMoment('2026-10-26T14:30:17.000+04:00', TBILISI),
          ...(source === 'typed' ? {} : { transaction_at_source: 'typed' }),
        })
        // Picked back: nothing to save.
        expect(patchOf(setZone(d, BERLIN), stored)).toEqual({})
      }
    })

    it('TZ-03.3 an edit of a now or receipt time keeps its instant and its source in the zone picked; the clock follows', () => {
      for (const source of ['now', 'receipt'] as const) {
        const stored = saved('2026-10-26T14:30:17.250+01:00', BERLIN, source)
        const d = setZone(draftFromInput(stored), TBILISI)
        expect(d.when).toEqual({ value: { day: '2026-10-26', time: '17:30' } })
        expect(resolveDraft(d, ctx()).when.value).toEqual({ day: '2026-10-26', time: '17:30' })
        expect(patchOf(d, stored)).toEqual({
          transaction_at: localMoment('2026-10-26T17:30:17.250+04:00', TBILISI),
        })
        // Picked back: the saved moment, nothing to save.
        const back = setZone(d, BERLIN)
        expect(back.when).toEqual({ value: { day: '2026-10-26', time: '14:30' } })
        expect(patchOf(back, stored)).toEqual({})
        // A time typed after the pick is typed: kept as a wall clock by the next pick.
        const typed = setWhen(d, { day: '2026-10-26', time: '18:00' })
        expect(patchOf(typed, stored)).toEqual({
          transaction_at: momentFromWall('2026-10-26', '18:00', TBILISI),
          transaction_at_source: 'typed',
        })
        expect(patchOf(setZone(typed, BERLIN), stored)).toEqual({
          transaction_at: momentFromWall('2026-10-26', '18:00', BERLIN),
          transaction_at_source: 'typed',
        })
      }
    })

    it("TZ-03.3 TZ-12.9 an edit of a bank time keeps the bank's instant and source; the day follows the zone", () => {
      // The bank's 22:30:05 on 26 Oct in Berlin is 01:30:05 on 27 Oct in Tbilisi.
      const stored = saved('2026-10-26T22:30:05.000+01:00', BERLIN, 'bank')
      const d = setZone(draftFromInput(stored), TBILISI)
      expect(resolveDraft(d, ctx()).when.value).toEqual({ day: '2026-10-27', time: '01:30' })
      const moved = localMoment('2026-10-27T01:30:05.000+04:00', TBILISI)
      expect(patchOf(d, stored)).toEqual({ transaction_at: moved })
      // The same rule for an imported line's kept edit.
      const kept = toKeptEdit(d, resolveDraft(d, ctx()), stored).input
      expect(kept.transaction_at).toEqual(moved)
      expect(kept.transaction_at_source).toBe('bank')
      // Picked back: the line's own moment and source.
      const back = setZone(d, BERLIN)
      expect(patchOf(back, stored)).toEqual({})
      const keptBack = toKeptEdit(back, resolveDraft(back, ctx()), stored).input
      expect(keptBack.transaction_at).toBe(stored.transaction_at)
      expect(keptBack.transaction_at_source).toBe('bank')
    })

    it('TZ-03.3 an imported typed line kept in another zone keeps its wall clock and is typed', () => {
      const line = saved('2026-10-26T14:30:17.000+01:00', BERLIN, null)
      const d = setZone(draftFromInput(line), TBILISI)
      const kept = toKeptEdit(d, resolveDraft(d, ctx()), line).input
      expect(kept.transaction_at).toEqual(localMoment('2026-10-26T14:30:17.000+04:00', TBILISI))
      expect(kept.transaction_at_source).toBe('typed')
    })

    it('TZ-03.3 TZ-13.5 a date only keeps its day in the zone picked, at noon there, and stays date', () => {
      // A direct debit booked at 00:00 UTC on 26 Oct: 01:00 in Berlin, 20:00 on 25 Oct in New York.
      const stored = saved('2026-10-26T01:00:00.000+01:00', BERLIN, 'date')
      const d = setZone(draftFromInput(stored), 'America/New_York')
      expect(d.dateOnly).toBe(true)
      const noonThere = momentFromWall('2026-10-26', '12:00', 'America/New_York')
      expect(patchOf(d, stored)).toEqual({ transaction_at: noonThere })
      const kept = toKeptEdit(d, resolveDraft(d, ctx()), stored).input
      expect(kept.transaction_at).toEqual(noonThere)
      expect(kept.transaction_at_source).toBe('date')
      // Picked back: the bank's booking moment stays.
      const back = setZone(d, BERLIN)
      expect(patchOf(back, stored)).toEqual({})
      expect(toKeptEdit(back, resolveDraft(back, ctx()), stored).input.transaction_at).toBe(
        stored.transaction_at,
      )
    })

    it('TZ-14.2 TZ-03.2 a kept wall clock that the zone picked skips (the spring gap) is read as a typed one is', () => {
      // 02:30 on 29 Mar 2026 exists in Tbilisi; in Berlin the clocks jump from 02:00 to 03:00.
      const stored = saved('2026-03-29T02:30:00.000+04:00', TBILISI, 'typed')
      const d = setZone(draftFromInput(stored), BERLIN)
      const patch = patchOf(d, stored)
      expect(patch.transaction_at).toEqual(localMoment('2026-03-29T02:30:00.000+01:00', BERLIN))
      expect(patch.transaction_at).toEqual(momentFromWall('2026-03-29', '02:30', BERLIN))
    })

    // Ruling C4's save rule for every source, in the three edits the picker allows: the zone alone,
    // the zone with a typed time (in either order), and the zone picked back.
    describe.each([
      {
        source: 'now' as const,
        local: '2026-10-26T14:30:17.250+01:00',
        zoneOnly: '2026-10-26T17:30:17.250+04:00',
        stamp: null,
      },
      {
        source: 'receipt' as const,
        local: '2026-10-26T14:30:17.250+01:00',
        zoneOnly: '2026-10-26T17:30:17.250+04:00',
        stamp: null,
      },
      {
        source: 'bank' as const,
        local: '2026-10-26T14:30:17.000+01:00',
        zoneOnly: '2026-10-26T17:30:17.000+04:00',
        stamp: null,
      },
      {
        source: 'typed' as const,
        local: '2026-10-26T14:30:17.000+01:00',
        zoneOnly: '2026-10-26T14:30:17.000+04:00',
        stamp: null,
      },
      {
        source: null,
        local: '2026-10-26T14:30:17.000+01:00',
        zoneOnly: '2026-10-26T14:30:17.000+04:00',
        stamp: 'typed' as const,
      },
    ])('a $source time (ruling C4)', ({ source, local, zoneOnly, stamp }) => {
      const stored = () => saved(local, BERLIN, source)
      const sourceOf = (s: Transaction['transaction_at_source']) =>
        s === 'now' || s === 'receipt' || s === 'bank' ? s : 'typed'

      it('TZ-03.3 a zone-only edit is saved with the source the rule gives', () => {
        const row = stored()
        const d = setZone(draftFromInput(row), TBILISI)
        expect(hasChanges(d, resolveDraft(d, ctx()), row)).toBe(true)
        const patch = patchOf(d, row)
        expect(patch.transaction_at).toEqual(localMoment(zoneOnly, TBILISI))
        expect(patch.transaction_at_source).toBe(stamp ?? undefined)
        const kept = toKeptEdit(d, resolveDraft(d, ctx()), row).input
        expect(kept.transaction_at).toEqual(localMoment(zoneOnly, TBILISI))
        expect(kept.transaction_at_source).toBe(sourceOf(source))
      })

      it('TZ-03.3 a zone and a time typed together are a typed time in the zone, whichever came first', () => {
        const row = stored()
        const zoneFirst = setWhen(setZone(draftFromInput(row), TBILISI), {
          day: '2026-10-27',
          time: '09:15',
        })
        const timeFirst = setZone(
          setWhen(draftFromInput(row), { day: '2026-10-27', time: '09:15' }),
          TBILISI,
        )
        for (const d of [zoneFirst, timeFirst]) {
          expect(patchOf(d, row)).toEqual({
            transaction_at: momentFromWall('2026-10-27', '09:15', TBILISI),
            ...(source === 'typed' ? {} : { transaction_at_source: 'typed' }),
          })
          const kept = toKeptEdit(d, resolveDraft(d, ctx()), row).input
          expect(kept.transaction_at).toEqual(momentFromWall('2026-10-27', '09:15', TBILISI))
          expect(kept.transaction_at_source).toBe('typed')
        }
      })

      it('TZ-03.3 TZ-03.2 a zone picked away and back writes nothing', () => {
        const row = stored()
        const d = setZone(setZone(draftFromInput(row), TBILISI), BERLIN)
        expect(patchOf(d, row)).toEqual({})
        expect(hasChanges(d, resolveDraft(d, ctx()), row)).toBe(false)
        const kept = toKeptEdit(d, resolveDraft(d, ctx()), row).input
        expect(kept.transaction_at).toBe(row.transaction_at)
        expect(kept.transaction_at_source).toBe(source)
      })
    })

    it('TZ-03.3 TZ-13.5 a date only: the zone alone, with a day typed, and picked back', () => {
      const row = saved('2026-10-26T01:00:00.000+01:00', BERLIN, 'date')
      const noonThere = (day: string) => momentFromWall(day, '12:00', TBILISI)
      const zoneOnly = setZone(draftFromInput(row), TBILISI)
      expect(patchOf(zoneOnly, row)).toEqual({ transaction_at: noonThere('2026-10-26') })
      const withDay = setWhen(zoneOnly, { day: '2026-10-28', time: '12:00' })
      expect(patchOf(withDay, row)).toEqual({ transaction_at: noonThere('2026-10-28') })
      expect(
        patchOf(
          setWhen(setZone(draftFromInput(row), BERLIN), { day: '2026-10-28', time: '12:00' }),
          row,
        ).transaction_at_source,
      ).toBeUndefined()
      expect(patchOf(setZone(zoneOnly, BERLIN), row)).toEqual({})
    })

    it('TZ-14.3 a row saved in the repeated hour, picked away and back, keeps its offset: nothing to save', () => {
      const stored = saved('2026-10-25T01:30:00.000+01:00', 'Europe/Lisbon', 'typed')
      const d = setZone(setZone(draftFromInput(stored), TBILISI), 'Europe/Lisbon')
      expect(patchOf(d, stored)).toEqual({})
      expect(hasChanges(d, resolveDraft(d, ctx()), stored)).toBe(false)
    })
  })

  it('one currency writes both sides exactly', () => {
    let d = newDraft('expense', OPENED)
    d = setAccount(d, 'from', id('Revolut'))
    d = typeAmount(d, 'to', money(12505, 3, 'EUR'))
    d = setTag(d, 'category', groceries.id)
    const r = resolveDraft(d, ctx({ rate: () => ({ rate: 2, date: TODAY }) }))
    expect(r.amount.to).toEqual({
      value: money(12505, 3, 'EUR'),
      typed: true,
      source: null,
    })
    expect(r.amount.from.value).toEqual(money(12505, 3, 'EUR'))
    expect(r.rate).toEqual({
      day: null,
      source: null,
      own: null,
      gapPercent: null,
      dayAmount: null,
    })
    expect(r.blocked).toBeNull()

    const { input } = toCreate(d, r)
    expect(input.amount__from).toEqual(money(12505, 3, 'EUR'))
    expect(input.amount__to).toEqual(money(12505, 3, 'EUR'))
    expect(input.categories).toEqual([
      categoryPart(groceries.id, money(12505, 3, 'EUR'), money(12505, 3, 'EUR')),
    ])
  })

  it("TZ-08.2 derives the account amount from the day's rate and names it", () => {
    const r = resolveDraft(payingAmd(), ctx({ rate: rate430 }))
    expect(r.twoCurrencies).toBe(true)
    expect(r.currency).toEqual({ from: 'EUR', to: 'AMD' })
    expect(r.priceCurrency).toMatchObject({ value: 'AMD', typed: true })
    expect(r.amount.to).toEqual({ value: amd(800), typed: true, source: null })
    expect(r.amount.from).toEqual({
      value: eur(186),
      typed: false,
      source: rateOf('2026-11-01'),
    })
    expect(r.rate.day).toEqual({ rate: 430.1, date: '2026-11-01' })
    expect(r.rate.source).toBe(rateOf('2026-11-01'))
    expect(r.rate.dayAmount).toEqual(eur(186))
    expect(r.rate.own).toBeNull()
    expect(r.rate.gapPercent).toBeNull()

    // A day after today asks for today's rate; the source names the rate's own date.
    const rate = vi.fn(() => ({ rate: 430.1, date: '2026-10-30' }))
    const later = resolveDraft(
      setWhen(payingAmd(), { day: '2026-11-05', time: '09:00' }),
      ctx({ rate }),
    )
    expect(rate).toHaveBeenCalledWith('2026-11-01', 'EUR', 'AMD')
    expect(later.amount.from.source).toBe(rateOf('2026-10-30'))
  })

  it('leaves the second amount empty without a rate and asks for it', () => {
    const r = resolveDraft(payingAmd(), ctx())
    expect(r.amount.from).toEqual({ value: null, typed: false, source: null })
    expect(r.rate).toEqual({
      day: null,
      source: null,
      own: null,
      gapPercent: null,
      dayAmount: null,
    })
    expect(r.blocked).toEqual({
      field: 'amount',
      side: 'from',
      reason: 'Type the amount in EUR to save',
    })
  })

  it('shows the own rate and its gap once both are typed', () => {
    const r = resolveDraft(typeAmount(payingAmd(), 'from', eur(189)), ctx({ rate: rate430 }))
    expect(r.amount.from).toEqual({ value: eur(189), typed: true, source: null })
    expect(r.amount.to).toEqual({ value: amd(800), typed: true, source: null })
    expect(r.rate.own).toBeCloseTo(423.28, 2)
    expect(r.rate.gapPercent).toBe(1.6)
    expect(r.rate.dayAmount).toEqual(eur(186))
    expect(r.blocked).toEqual({ field: 'category', side: null, reason: 'Pick a category to save' })
  })

  it('TZ-08.2 a late rate fills only a derived amount', () => {
    const before = resolveDraft(payingAmd(), ctx())
    expect(before.amount.from.value).toBeNull()
    const typed = typeAmount(payingAmd(), 'from', eur(189))
    expect(resolveDraft(typed, ctx({ rate: rate430 })).amount.from).toMatchObject({
      value: eur(189),
      typed: true,
    })
    expect(resolveDraft(payingAmd(), ctx({ rate: rate430 })).amount.from).toMatchObject({
      value: eur(186),
      typed: false,
    })
  })

  it('TXN-14.9 names the place and the tag a derived place and merchant come from', () => {
    const r = resolveDraft(newDraft('expense', OPENED), ctx({ matchedPlace: reweAlex.id }))
    expect(r.place.source).toBe('from your position at Rewe Alexanderplatz')
    expect(r.merchant.source).toBe('from the place Rewe Alexanderplatz')
  })

  it('follows the place to the merchant and the merchant to its category', () => {
    const d = newDraft('expense', OPENED)
    const r = resolveDraft(d, ctx({ matchedPlace: reweAlex.id }))
    expect(r.place).toEqual({
      value: reweAlex.id,
      typed: false,
      source: 'from your position at Rewe Alexanderplatz',
    })
    expect(r.merchant).toEqual({
      value: rewe.id,
      typed: false,
      source: 'from the place Rewe Alexanderplatz',
    })
    expect(r.category).toEqual({
      value: groceries.id,
      typed: false,
      source: "Rewe's default",
    })

    const picked = resolveDraft(setTag(d, 'place', dmAlexa.id), ctx({ matchedPlace: reweAlex.id }))
    expect(picked.place).toEqual({ value: dmAlexa.id, typed: true, source: null })
    expect(picked.merchant).toMatchObject({ value: dm.id, typed: false, source: 'from the place dm Alexa' })
    expect(picked.category).toMatchObject({ value: drugstore.id, source: "dm's default" })

    // Only a new expense takes the place from the position.
    const income = resolveDraft(newDraft('income', OPENED), ctx({ matchedPlace: reweAlex.id }))
    expect(income.place.value).toBeNull()
    expect(income.merchant.value).toBeNull()
  })

  it('a typed merchant brings its own category while the category is derived', () => {
    let d = setTag(newDraft('expense', OPENED), 'merchant', tashir.id)
    const busy = ctx({ matchedPlace: reweAlex.id })
    expect(resolveDraft(d, busy).merchant).toEqual({
      value: tashir.id,
      typed: true,
      source: null,
    })
    expect(resolveDraft(d, busy).category).toEqual({
      value: pizza.id,
      typed: false,
      source: "Tashir Pizza's default",
    })
    d = setTag(d, 'category', gifts.id)
    expect(resolveDraft(d, busy).category).toEqual({
      value: gifts.id,
      typed: true,
      source: null,
    })
  })

  it('skips an archived merchant', () => {
    const r = resolveDraft(newDraft('expense', OPENED), ctx({ matchedPlace: corner.id }))
    expect(r.place.value).toBe(corner.id)
    expect(r.merchant.value).toBeNull()
    expect(r.category.value).toBeNull()
    // An archived default category is skipped too.
    const kioskDraft = setTag(newDraft('expense', OPENED), 'merchant', kiosk.id)
    expect(resolveDraft(kioskDraft, ctx()).category.value).toBeNull()
  })

  it("TXN-03.16 a new expense takes the list's one merchant, and the merchant's default category", () => {
    const d = newDraft('expense', OPENED)
    const r = resolveDraft(d, ctx({ listMerchantId: rewe.id }))
    expect(r.merchant).toEqual({ value: rewe.id, typed: false, source: "the list's merchant" })
    expect(r.category).toEqual({ value: groceries.id, typed: false, source: "Rewe's default" })

    // It wins over the merchant of the place the position matches; the place still fills.
    const busy = resolveDraft(d, ctx({ listMerchantId: rewe.id, matchedPlace: dmAlexa.id }))
    expect(busy.place).toMatchObject({ value: dmAlexa.id, typed: false })
    expect(busy.merchant).toMatchObject({ value: rewe.id, source: "the list's merchant" })
    expect(busy.category.value).toBe(groceries.id)

    // Typing over it makes it typed; an archived merchant is not offered; a new income or
    // transfer is not given one.
    const typedOver = resolveDraft(setTag(d, 'merchant', dm.id), ctx({ listMerchantId: rewe.id }))
    expect(typedOver.merchant).toEqual({ value: dm.id, typed: true, source: null })
    expect(resolveDraft(d, ctx({ listMerchantId: goneShop.id })).merchant.value).toBeNull()
    const income = newDraft('income', OPENED)
    expect(resolveDraft(income, ctx({ listMerchantId: rewe.id })).merchant.value).toBeNull()
    const transfer = newDraft('transfer', OPENED)
    expect(resolveDraft(transfer, ctx({ listMerchantId: rewe.id })).merchant.value).toBeNull()
    // Switching the kind re-applies the rule.
    const back = switchKind(switchKind(d, 'income'), 'expense')
    expect(resolveDraft(back, ctx({ listMerchantId: rewe.id })).merchant.value).toBe(rewe.id)
    // An edit shows what was saved, not the list's merchant.
    const edit = draftFromInput(txn({ id: asUuid('src') }))
    expect(resolveDraft(edit, ctx({ listMerchantId: rewe.id })).merchant.value).toBeNull()
  })

  it("TXN-03.17 a new expense or income takes the list's one category when it fits the kind", () => {
    const expense = newDraft('expense', OPENED)
    const r = resolveDraft(expense, ctx({ listCategoryId: groceries.id }))
    expect(r.category).toEqual({ value: groceries.id, typed: false, source: "the list's category" })
    // An income category does not fit an expense, a plain one does not fit an income.
    expect(resolveDraft(expense, ctx({ listCategoryId: salary.id })).category.value).toBeNull()
    const income = newDraft('income', OPENED)
    expect(resolveDraft(income, ctx({ listCategoryId: salary.id })).category).toEqual({
      value: salary.id,
      typed: false,
      source: "the list's category",
    })
    expect(resolveDraft(income, ctx({ listCategoryId: groceries.id })).category.value).toBeNull()
    // Never on a transfer; an archived category is not offered.
    const transfer = newDraft('transfer', OPENED)
    expect(resolveDraft(transfer, ctx({ listCategoryId: savings.id })).category.value).toBeNull()
    expect(resolveDraft(expense, ctx({ listCategoryId: oldCategory.id })).category.value).toBeNull()
    // It wins over the merchant's default, and the merchant stays.
    const both = resolveDraft(expense, ctx({ listCategoryId: gifts.id, listMerchantId: rewe.id }))
    expect(both.merchant.value).toBe(rewe.id)
    expect(both.category).toMatchObject({ value: gifts.id, source: "the list's category" })
    // Switching the kind re-applies the rule; typing over it makes it typed.
    const there = switchKind(expense, 'income')
    expect(resolveDraft(there, ctx({ listCategoryId: groceries.id })).category.value).toBeNull()
    const back = resolveDraft(switchKind(there, 'expense'), ctx({ listCategoryId: groceries.id }))
    expect(back.category.value).toBe(groceries.id)
    const typedOver = setTag(expense, 'category', gifts.id)
    expect(resolveDraft(typedOver, ctx({ listCategoryId: groceries.id })).category).toEqual({
      value: gifts.id,
      typed: true,
      source: null,
    })
  })

  it('a late place leaves a typed category', () => {
    const d = setTag(newDraft('expense', OPENED), 'category', gifts.id)
    expect(resolveDraft(d, ctx()).category).toEqual({
      value: gifts.id,
      typed: true,
      source: null,
    })
    const late = resolveDraft(d, ctx({ matchedPlace: reweAlex.id }))
    expect(late.merchant).toMatchObject({ value: rewe.id, typed: false })
    expect(late.category).toEqual({ value: gifts.id, typed: true, source: null })
  })

  it('the ways back to a derived value: an amount erased, the offered currency picked', () => {
    const busy = ctx({
      matchedPlace: reweAlex.id,
      journey: lisbon.id,
      lastAccounts: { from: id('Revolut'), to: null },
      rate: rate430,
    })
    let d = newDraft('expense', OPENED)
    d = setAccount(d, 'from', id('Cash'))
    d = setTag(d, 'place', dmAlexa.id)
    d = setTag(d, 'merchant', tashir.id)
    d = setTag(d, 'category', gifts.id)
    d = setPriceCurrency(d, 'AMD')
    d = setWhen(d, { day: '2026-10-31', time: '20:15' })
    d = typeAmount(typeAmount(d, 'to', amd(800)), 'from', eur(189))
    const typed = resolveDraft(d, busy)
    for (const field of [typed.account.from, typed.place, typed.merchant, typed.category]) {
      expect(field).toMatchObject({ typed: true, source: null })
    }
    // The journey under way offers its currency, AMD, the one typed.
    expect(typed.priceCurrency).toEqual({ value: 'AMD', typed: true, source: null })
    expect(typed.priceCurrencyOffer).toBe('AMD')
    expect(typed.when).toMatchObject({ typed: true })
    expect(typed.amount.from).toMatchObject({ typed: true })
    // The bank charge typed over the day's rate: "Use the rate" offers that amount back.
    expect(typed.rate.dayAmount).toEqual(eur(186))

    // No reset Buttons (Pavel, 2026-11-03): an amount erased and the offered currency picked are
    // the ways back. Anything else stays as typed until another value is picked.
    d = resetPriceCurrency(resetAmount(d, 'from'))
    const r = resolveDraft(d, busy)
    expect(r.amount.from).toEqual({ value: eur(186), typed: false, source: rateOf('2026-11-01') })
    expect(r.priceCurrency).toEqual({ value: 'AMD', typed: false, source: 'from Lisbon' })
    expect(r.account.from).toMatchObject({ value: id('Cash'), typed: true })
    expect(r.place).toMatchObject({ value: dmAlexa.id, typed: true })
    expect(r.when).toMatchObject({ value: { day: '2026-10-31', time: '20:15' }, typed: true })
  })

  it('switching expense to income swaps the sides', () => {
    const d = setTag(typeAmount(payingAmd(), 'from', eur(189)), 'category', gifts.id)
    const income = switchKind(d, 'income')
    expect(income.kind).toBe('income')
    expect(income.account).toEqual({ from: null, to: { value: id('Revolut') } })
    expect(income.amount).toEqual({ from: amd(800), to: eur(189) })
    const r = resolveDraft(income, ctx())
    expect(r.priceSide).toBe('from')
    expect(r.second).toBe('to')
    expect(r.account.to).toMatchObject({ value: id('Revolut'), typed: true })
    expect(r.account.from.value).toBeNull()
    expect(r.amount.from).toMatchObject({ value: amd(800), typed: true })
    expect(r.amount.to).toMatchObject({ value: eur(189), typed: true })
    expect(r.category.value).toBe(gifts.id)
    // Back again: the same draft, but the last amount edit (on the old sides) is no longer undone.
    expect(switchKind(income, 'expense')).toEqual({ ...d, lastEdit: null, undo: null })

    // The parts' sides swap with the totals.
    const split = switchKind(draftFromInput(splitRow()), 'income')
    expect(split.parts.map((p) => p.amount)).toEqual([
      { from: money(40625000, 6, 'GEL'), to: money(7812345678, 6, 'KZT') },
      { from: money(24375000, 6, 'GEL'), to: money(4687654322, 6, 'KZT') },
    ])
  })

  it('transfer to expense keeps From and drops To', () => {
    let d = newDraft('transfer', OPENED)
    d = setAccount(d, 'from', id('Revolut'))
    d = setAccount(d, 'to', id('Cash'))
    d = typeAmount(d, 'from', eur(5000))
    const expense = switchKind(d, 'expense')
    expect(expense.account).toEqual({ from: { value: id('Revolut') }, to: null })
    const r = resolveDraft(expense, ctx({ lastAccounts: { from: null, to: id('Kaspi') } }))
    expect(r.account.from).toMatchObject({ value: id('Revolut'), typed: true })
    expect(r.account.to.value).toBeNull()
    expect(r.amount.to).toMatchObject({ value: eur(5000), typed: true })
    // To income: keeps To, drops From.
    expect(switchKind(d, 'income').account).toEqual({ from: null, to: { value: id('Cash') } })
  })

  it('switching to a transfer keeps a lone typed amount on the account that stays', () => {
    // 50.00 € typed in a new expense from Revolut; the transfer goes to the last-used Kaspi (KZT).
    const d = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(5000),
    )
    const transfer = switchKind(d, 'transfer')
    expect(transfer.amount).toEqual({ from: eur(5000), to: null })
    const toKzt = (_day: string, from: string, to: string) =>
      from === 'EUR' && to === 'KZT' ? { rate: 500, date: TODAY } : null
    const r = resolveDraft(
      transfer,
      ctx({ lastAccounts: { from: null, to: id('Kaspi') }, rate: toKzt }),
    )
    expect(r.account.to).toMatchObject({ value: id('Kaspi'), source: 'last used' })
    expect(r.amount.from).toMatchObject({ value: eur(5000), typed: true })
    expect(r.amount.to).toMatchObject({ value: money(2500000, 2, 'KZT'), typed: false })

    // To Cash first, Kaspi picked afterwards.
    const viaCash = setAccount(transfer, 'to', id('Cash'))
    expect(resolveDraft(viaCash, ctx()).amount.to.value).toEqual(eur(5000))
    const kaspi = resolveDraft(setAccount(viaCash, 'to', id('Kaspi')), ctx())
    expect(kaspi.amount.from).toMatchObject({ value: eur(5000), typed: true })
    expect(kaspi.blocked).toEqual({
      field: 'amount',
      side: 'to',
      reason: 'Type the amount in KZT to save',
    })

    // An income's amount goes onto To, its account.
    const income = typeAmount(
      setAccount(newDraft('income', OPENED), 'to', id('Revolut')),
      'from',
      eur(5000),
    )
    expect(switchKind(income, 'transfer').amount).toEqual({ from: null, to: eur(5000) })
    expect(
      resolveDraft(
        switchKind(income, 'transfer'),
        ctx({ lastAccounts: { from: id('Kaspi'), to: null } }),
      ).amount.to,
    ).toMatchObject({ value: eur(5000), typed: true })
  })

  it('switching from a transfer keeps each amount in its own currency', () => {
    let t = setAccount(
      setAccount(newDraft('transfer', OPENED), 'from', id('Revolut')),
      'to',
      id('Kaspi'),
    )
    t = typeAmount(typeAmount(t, 'from', eur(10000)), 'to', money(5000000, 2, 'KZT'))
    t = setTag(t, 'category', gifts.id)

    // To an expense, the To amount is the price, in tenge.
    const expense = switchKind(t, 'expense')
    expect(expense.priceCurrency).toEqual({ value: 'KZT' })
    const e = resolveDraft(expense, ctx())
    expect(e.twoCurrencies).toBe(true)
    expect(e.amount.from).toMatchObject({ value: eur(10000), typed: true })
    expect(e.amount.to).toMatchObject({ value: money(5000000, 2, 'KZT'), typed: true })
    const created = toCreate(expense, e).input
    expect([created.amount__from, created.amount__to]).toEqual([
      eur(10000),
      money(5000000, 2, 'KZT'),
    ])

    // To an income, the From amount is the price, in euros, and To keeps its tenge.
    const income = switchKind(t, 'income')
    expect(income.account).toEqual({ from: null, to: { value: id('Kaspi') } })
    expect(income.priceCurrency).toEqual({ value: 'EUR' })
    const i = resolveDraft(income, ctx())
    expect(i.amount.from).toMatchObject({ value: eur(10000), typed: true })
    expect(i.amount.to).toMatchObject({ value: money(5000000, 2, 'KZT'), typed: true })

    // A lone amount on the account that stays moves to the price, in its own currency.
    const lone = switchKind(typeAmount(t, 'to', null), 'expense')
    expect(lone.amount).toEqual({ from: null, to: eur(10000) })
    expect(lone.priceCurrency).toEqual({ value: 'EUR' })
    expect(switchKind(lone, 'transfer').amount).toEqual({ from: eur(10000), to: null })
    // Both typed: back to a transfer, the sides are as they were.
    expect(switchKind(expense, 'transfer').amount).toEqual(t.amount)
  })

  it('TXN-03.13 a kind switch from a one-currency transfer leaves the price currency derived', () => {
    let t = setAccount(
      setAccount(newDraft('transfer', OPENED), 'from', id('Revolut')),
      'to',
      id('Cash'),
    )
    t = typeAmount(t, 'from', eur(5000))
    const expense = switchKind(t, 'expense', ctx())
    expect(expense.priceCurrency).toBeNull()
    expect(expense.amount.to).toEqual(eur(5000))
    // A later account change still moves the price with the account.
    const later = resolveDraft(setAccount(expense, 'from', GEL_CARD.id), ctx())
    expect(later.priceCurrency).toMatchObject({ value: 'GEL', typed: false })
    expect(later.twoCurrencies).toBe(false)
    // Two currencies in the transfer: the price's differs from the account's, so it is typed.
    const kaspi = typeAmount(setAccount(t, 'to', id('Kaspi')), 'to', money(5000000, 2, 'KZT'))
    expect(switchKind(kaspi, 'income', ctx()).priceCurrency).toEqual({ value: 'EUR' })
    expect(switchKind(kaspi, 'expense', ctx()).priceCurrency).toEqual({ value: 'KZT' })
  })

  it('TXN-03.13 a lone price in another currency stays visible in a transfer', () => {
    // 50 USD paid from Revolut (EUR): it does not fit Revolut, so it stays on To.
    let d = setAccount(newDraft('expense', OPENED), 'from', id('Revolut'))
    d = setPriceCurrency(typeAmount(d, 'to', money(5000, 2, 'USD')), 'USD')
    const transfer = switchKind(d, 'transfer', ctx())
    expect(transfer.amount).toEqual({ from: null, to: money(5000, 2, 'USD') })
    const r = resolveDraft(transfer, ctx())
    expect(r.amount.to).toMatchObject({ value: money(5000, 2, 'USD'), typed: true })
    // In the account's own currency it moves onto the account, as before.
    const own = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(5000),
    )
    expect(switchKind(own, 'transfer', ctx()).amount).toEqual({ from: eur(5000), to: null })
  })

  it('TXN-03.13 a typed price currency survives a kind switch round trip', () => {
    // 50 typed on a EUR account pins EUR; expense -> transfer -> expense keeps it typed.
    const typed = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(5000),
    )
    expect(typed.priceCurrency).toEqual({ value: 'EUR' })
    const round = switchKind(switchKind(typed, 'transfer', ctx()), 'expense', ctx())
    expect(round.priceCurrency).toEqual({ value: 'EUR' })
    // A GEL card picked later leaves 50 EUR as typed, as without the round trip.
    const gelRate = (_day: string, from: string, to: string) =>
      from === 'GEL' && to === 'EUR' ? { rate: 0.34, date: TODAY } : null
    const gel = resolveDraft(setAccount(round, 'from', GEL_CARD.id), ctx({ rate: gelRate }))
    expect(gel.priceCurrency).toMatchObject({ value: 'EUR', typed: true })
    expect(gel.amount.to).toMatchObject({ value: eur(5000), typed: true })
    expect(gel.amount.from.value?.currency).toBe('GEL')
    expect(gel.twoCurrencies).toBe(true)
  })

  it('retyping the price drops a bank charge hidden under one currency', () => {
    const charged = typeAmount(payingAmd(), 'from', eur(189))
    const euros = setPriceCurrency(charged, 'EUR')
    expect(resolveDraft(euros, ctx()).amount.from.value).toEqual(money(800, 0, 'EUR'))
    // Untouched, the charge comes back with its price.
    expect(resolveDraft(setPriceCurrency(euros, 'AMD'), ctx()).amount.from).toMatchObject({
      value: eur(189),
      typed: true,
    })
    // Retyped, the price takes the charge with it.
    const retyped = setPriceCurrency(typeAmount(euros, 'to', eur(1200)), 'GEL')
    const r = resolveDraft(retyped, ctx())
    expect(r.amount.to).toMatchObject({ value: money(1200, 2, 'GEL'), typed: true })
    expect(r.amount.from).toEqual({ value: null, typed: false, source: null })
  })

  it('typing the price pins the currency it shows; an empty price still follows', () => {
    let d = setAccount(newDraft('expense', OPENED), 'from', id('Revolut'))
    // Empty, the price's currency follows the account.
    expect(resolveDraft(setAccount(d, 'from', GEL_CARD.id), ctx()).priceCurrency).toMatchObject({
      value: 'GEL',
      typed: false,
      source: "the account's currency",
    })

    // 12.50 typed under the account's EUR: EUR is typed with it, in the same edit.
    d = typeAmount(d, 'to', eur(1250))
    expect(d.priceCurrency).toEqual({ value: 'EUR' })

    // Then a GEL card: the price stays 12.50 EUR, two currencies, the GEL amount from the rate.
    const gelRate = (_day: string, from: string, to: string) =>
      from === 'GEL' && to === 'EUR' ? { rate: 0.34, date: TODAY } : null
    const gel = resolveDraft(setAccount(d, 'from', GEL_CARD.id), ctx({ rate: gelRate }))
    expect(gel.priceCurrency).toMatchObject({ value: 'EUR', typed: true, source: null })
    expect(gel.amount.to).toMatchObject({ value: eur(1250), typed: true })
    expect(gel.currency).toEqual({ from: 'GEL', to: 'EUR' })
    expect(gel.twoCurrencies).toBe(true)
    expect(gel.amount.from).toMatchObject({ typed: false, source: rateOf('2026-11-01') })
    expect(gel.amount.from.value?.currency).toBe('GEL')

    // Join on a journey in another currency (Lisbon's AMD) leaves the pinned EUR alone.
    const joined = resolveDraft(d, ctx({ journey: lisbon.id, rate: rate430 }))
    expect(joined.journey).toMatchObject({ value: lisbon.id, source: 'under way' })
    expect(joined.priceCurrency).toMatchObject({ value: 'EUR', typed: true })
    expect(joined.amount.to).toMatchObject({ value: eur(1250), typed: true })
    expect(joined.twoCurrencies).toBe(false)

    // Cleared, the price keeps its currency; the way back is the one it would follow.
    const cleared = typeAmount(d, 'to', null)
    expect(cleared.priceCurrency).toEqual({ value: 'EUR' })
    const back = resolveDraft(setAccount(resetPriceCurrency(cleared), 'from', GEL_CARD.id), ctx())
    expect(back.priceCurrency).toMatchObject({ value: 'GEL', typed: false })

    // The account amount typed (not the price) pins nothing; nor does a transfer, which has none.
    const charge = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'from',
      eur(500),
    )
    expect(charge.priceCurrency).toBeNull()
    const transfer = typeAmount(newDraft('transfer', OPENED), 'from', eur(500))
    expect(transfer.priceCurrency).toBeNull()

    // A typed price currency moves the digits the same way, the split parts' too.
    expect(resolveDraft(setPriceCurrency(d, 'GEL'), ctx()).amount.to.value).toEqual(
      money(1250, 2, 'GEL'),
    )
    const stored = splitRow()
    const split = setPriceCurrency(draftFromInput(stored), 'AMD')
    const { patch } = toPatch(split, resolveDraft(split, ctx()), stored)
    expect(patch.amount__to).toEqual(money(6500, 2, 'AMD'))
    expect(patch.categories?.map((p) => p.amount__to)).toEqual([
      money(40625000, 6, 'AMD'),
      money(24375000, 6, 'AMD'),
    ])
  })

  it('drops a typed account-side amount when its account moves to another currency', () => {
    let t = newDraft('transfer', OPENED)
    t = setAccount(t, 'from', id('Revolut'))
    t = setAccount(t, 'to', id('Kaspi'))
    t = typeAmount(t, 'from', eur(10000))
    t = typeAmount(t, 'to', money(5000000, 2, 'KZT'))
    const moved = resolveDraft(setAccount(t, 'to', GEL_CARD.id), ctx())
    expect(moved.amount.from).toMatchObject({ value: eur(10000), typed: true })
    expect(moved.amount.to).toEqual({ value: null, typed: false, source: null })
    // An account in the same currency keeps it.
    expect(resolveDraft(setAccount(t, 'from', id('Cash')), ctx()).amount.from).toMatchObject({
      value: eur(10000),
      typed: true,
    })

    // An expense's typed bank charge.
    const charged = resolveDraft(
      setAccount(typeAmount(payingAmd(), 'from', eur(189)), 'from', id('Kaspi')),
      ctx(),
    )
    expect(charged.amount.to).toMatchObject({ value: amd(800), typed: true })
    expect(charged.amount.from.value).toBeNull()
    expect(charged.blocked).toEqual({
      field: 'amount',
      side: 'from',
      reason: 'Type the amount in KZT to save',
    })

    // A saved one-currency amount's account-side copy, once the currencies part.
    const stored = threeDecimalRow()
    const parted = setPriceCurrency(draftFromInput(stored), 'GEL')
    const r = resolveDraft(parted, ctx({ rate: () => ({ rate: 2.9, date: TODAY }) }))
    expect(r.amount.to.value).toEqual(money(12505, 3, 'GEL'))
    expect(r.amount.from.value).toBeNull()
    expect(r.blocked).toEqual({
      field: 'amount',
      side: 'from',
      reason: 'Type the amount in EUR to save',
    })
  })

  it('asks for two different accounts', () => {
    let d = newDraft('transfer', OPENED)
    expect(resolveDraft(d, ctx()).blocked).toEqual({
      field: 'account',
      side: 'from',
      reason: 'Pick the account to transfer from',
    })
    d = setAccount(d, 'from', id('Revolut'))
    expect(
      resolveDraft(d, ctx({ lastAccounts: { from: null, to: id('Revolut') } })).blocked,
    ).toEqual({ field: 'account', side: 'to', reason: 'Pick the account to transfer to' })
    d = setAccount(d, 'to', id('Revolut'))
    expect(resolveDraft(d, ctx()).blocked).toEqual({
      field: 'account',
      side: 'to',
      reason: 'Pick two different accounts',
    })
  })

  it('names the side of a missing amount', () => {
    let t = newDraft('transfer', OPENED)
    t = setAccount(t, 'from', id('Revolut'))
    t = setAccount(t, 'to', id('Kaspi'))
    expect(resolveDraft(t, ctx()).blocked).toEqual({
      field: 'amount',
      side: 'from',
      reason: 'Type the amount to save',
    })
    t = typeAmount(t, 'from', eur(10000))
    expect(resolveDraft(t, ctx()).blocked).toEqual({
      field: 'amount',
      side: 'to',
      reason: 'Type the amount in KZT to save',
    })

    expect(resolveDraft(payingAmd(), ctx()).blocked).toMatchObject({
      field: 'amount',
      side: 'from',
    })

    // An income: the price is on From, the account amount on To.
    let income = setAccount(newDraft('income', OPENED), 'to', id('Revolut'))
    income = setPriceCurrency(income, 'USD')
    expect(resolveDraft(income, ctx()).blocked).toMatchObject({ field: 'amount', side: 'from' })
    income = typeAmount(income, 'from', money(2000, 2, 'USD'))
    expect(resolveDraft(income, ctx()).blocked).toEqual({
      field: 'amount',
      side: 'to',
      reason: 'Type the amount in EUR to save',
    })
  })

  it('a pinned currency rides along a kind switch, and a transfer round trip', () => {
    const d = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(1250),
    )
    expect(d.priceCurrency).toEqual({ value: 'EUR' })

    // Expense ↔ income: the price moves to the other side, its currency typed with it.
    const income = switchKind(d, 'income')
    expect(income.priceCurrency).toEqual({ value: 'EUR' })
    expect(resolveDraft(income, ctx()).priceCurrency).toMatchObject({ value: 'EUR', typed: true })
    expect(switchKind(income, 'expense').priceCurrency).toEqual({ value: 'EUR' })

    // A transfer has no price; back to an expense, the pin is there again.
    const transfer = switchKind(d, 'transfer')
    expect(resolveDraft(transfer, ctx()).priceSide).toBeNull()
    const again = switchKind(transfer, 'expense')
    expect(again.priceCurrency).toEqual({ value: 'EUR' })
    expect(resolveDraft(again, ctx()).priceCurrency).toMatchObject({ value: 'EUR', typed: true })
  })

  it('Undo last edit takes the typed price back but leaves its currency pinned', () => {
    const d = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(1250),
    )
    const undone = undoLastEdit(d)
    expect(undone.amount.to).toBeNull()
    expect(undone.priceCurrency).toEqual({ value: 'EUR' })
  })

  it('offers the currency the price would follow, typed or not; an edit offers none', () => {
    let d = setAccount(newDraft('expense', OPENED), 'from', id('Revolut'))
    expect(resolveDraft(d, ctx()).priceCurrencyOffer).toBe('EUR')
    d = setPriceCurrency(d, 'GEL')
    expect(resolveDraft(d, ctx()).priceCurrencyOffer).toBe('EUR')
    // Under way on a journey, its currency.
    expect(resolveDraft(d, ctx({ journey: lisbon.id })).priceCurrencyOffer).toBe('AMD')
    // In an edit nothing derives: there is nothing to follow.
    const edit = draftFromInput(txn({ id: asUuid('plain') }))
    expect(resolveDraft(edit, ctx({ journey: lisbon.id })).priceCurrencyOffer).toBeNull()
  })

  it('a create input opens as an edit draft with every field typed', () => {
    // The transaction an import line would make: no id, no stamps, the optional columns left out.
    const row = tbilisiRow()
    const input = {
      account_id__from: row.account_id__from,
      account_id__to: row.account_id__to,
      amount__from: row.amount__from,
      amount__to: row.amount__to,
      transaction_at: row.transaction_at,
      transaction_at_source: 'bank' as const,
      date_override: null,
      tags: [],
      categories: [categoryPart(groceries.id, row.amount__from, row.amount__to)],
      location_lat: null,
      location_lon: null,
      location_id: null,
    }
    const d = draftFromInput(input)
    expect(d.mode).toBe('edit')
    expect(d.kind).toBe('expense')
    expect(d.account.from).toEqual({ value: row.account_id__from })
    expect(d.amount.to).toEqual(row.amount__to)
    expect(d.category).toEqual({ value: groceries.id })
    expect(d.when).toEqual({ value: { day: '2026-10-26', time: expect.stringMatching(/^14:30/) } })
    // The columns a create input may leave out are typed as none.
    expect(d.merchant).toEqual({ value: null })
    expect(d.journey).toEqual({ value: null })
    expect(d.description).toBe('')
    const r = resolveDraft(d, ctx())
    expect(r.blocked).toBeNull()
    expect(r.merchant).toMatchObject({ value: null, typed: true, source: null })
    // Nothing derives: a place, a journey and a rate offered by the context are not taken.
    const busy = resolveDraft(d, ctx({ matchedPlace: reweAlex.id, journey: lisbon.id }))
    expect(busy.place.value).toBeNull()
    expect(busy.journey.value).toBeNull()
  })

  it('TZ-12.9 an imported line kept as it was gives its own clock, source and note back', () => {
    const row = tbilisiRow()
    const line = {
      ...row,
      transaction_at_source: 'bank' as const,
      description__auto: {
        source: 'bank statement',
        text: 'REWE',
        booked: null,
        reference: null,
      } as never,
    }
    const d = draftFromInput(line)
    const r = resolveDraft(d, ctx())
    const kept = toKeptEdit(d, r, line)
    // Seconds, the zone and where the time came from stay the line's own.
    expect(kept.input.transaction_at).toBe(line.transaction_at)
    expect(kept.input.transaction_at_source).toBe('bank')
    expect(kept.input.description__auto).toBe(line.description__auto)
    // A time typed over it is the user's.
    const later = setWhen(d, { day: '2026-10-26', time: '16:05' })
    const typed = toKeptEdit(later, resolveDraft(later, ctx()), line)
    expect(wallOf(typed.input.transaction_at)).toEqual({ day: '2026-10-26', time: '16:05' })
    expect(typed.input.transaction_at_source).toBe('typed')
  })

  it('sameDraft tells a change from one taken back, and ignores the undo trail', () => {
    const d = draftFromInput(threeDecimalRow())
    expect(sameDraft(d, draftFromInput(threeDecimalRow()))).toBe(true)
    const noted = setDescription(d, 'bread')
    expect(sameDraft(d, noted)).toBe(false)
    expect(sameDraft(d, setDescription(noted, ''))).toBe(true)
    expect(sameDraft(d, typeAmount(d, 'to', eur(1325)))).toBe(false)
    expect(sameDraft(d, { ...d, lastEdit: { key: null, side: 'to' }, undo: d })).toBe(true)
  })

  it('an edit draft derives nothing', () => {
    const stored = txn({ id: asUuid('plain') })
    let d = draftFromInput(stored)
    expect(d.mode).toBe('edit')
    expect(d.kind).toBe('expense')
    const busy = ctx({
      matchedPlace: reweAlex.id,
      journey: lisbon.id,
      listAccountId: id('Revolut'),
      lastAccounts: { from: id('Revolut'), to: id('Cash') },
      rate: () => ({ rate: 0.0052, date: TODAY }),
    })

    const r = resolveDraft(d, busy)
    expect(r.account.from).toEqual({
      value: id('Kaspi'),
      typed: true,
      source: null,
    })
    expect(r.place).toEqual({ value: null, typed: true, source: null })
    expect(r.merchant.value).toBeNull()
    expect(r.journey.value).toBeNull()
    expect(r.category).toEqual({
      value: id('Groceries'),
      typed: true,
      source: null,
    })
    expect(r.priceCurrency).toEqual({ value: 'GEL', typed: true, source: null })
    expect(r.when).toEqual({
      value: { day: '2026-10-26', time: '14:30' },
      typed: true,
      source: null,
    })
    // The own rate shows; no day's rate is looked up.
    expect(r.rate.own).toBeCloseTo(65 / 12500, 10)
    expect(r.rate.day).toBeNull()
    expect(r.rate.dayAmount).toBeNull()
    expect(r.rate.gapPercent).toBeNull()

    // A cleared amount stays empty, with a rate at hand.
    d = resetAmount(d, 'from')
    expect(resolveDraft(d, busy).amount.from).toEqual({
      value: null,
      typed: true,
      source: null,
    })
    // A transfer's To is not filled in either.
    expect(resolveDraft(switchKind(d, 'transfer'), busy).account.to.value).toBeNull()
  })

  it('TZ-03.3 round-trips a saved row to an empty patch', () => {
    const berlinDevice = ctx()
    for (const stored of [
      threeDecimalRow(),
      splitRow(),
      btcTransferRow(),
      tbilisiRow(),
      rentRow(),
      feeRow(),
      journeyTransferRow(),
      mergedPartRow(),
    ]) {
      const d = draftFromInput(stored)
      const r = resolveDraft(d, berlinDevice)
      expect(toPatch(d, r, stored), stored.id).toEqual({ patch: {}, newTags: [] })
      expect(hasChanges(d, r, stored), stored.id).toBe(false)
    }

    const stored = threeDecimalRow()
    const d = typeAmount(draftFromInput(stored), 'to', eur(1325))
    expect(toPatch(d, resolveDraft(d, berlinDevice), stored)).toEqual({
      patch: {
        amount__from: eur(1325),
        amount__to: eur(1325),
        categories: [categoryPart(groceries.id, eur(1325), eur(1325))],
      },
      newTags: [],
    })

    // A fee between one currency's sides opens as saved, and an edit of one side keeps the other.
    const fee = feeRow()
    const feeDraft = draftFromInput(fee)
    const feeShown = resolveDraft(feeDraft, berlinDevice)
    expect([feeShown.amount.from.value, feeShown.amount.to.value]).toEqual([eur(10000), eur(9950)])
    const moreFee = typeAmount(feeDraft, 'from', eur(10100))
    expect(toPatch(moreFee, resolveDraft(moreFee, berlinDevice), fee).patch).toEqual({
      amount__from: eur(10100),
      categories: [categoryPart(savings.id, eur(10100), eur(9950))],
    })

    // A saved transfer's journey is left alone unless the kind changes.
    const journeyed = journeyTransferRow()
    const asExpense = switchKind(draftFromInput(journeyed), 'expense')
    expect(toPatch(asExpense, resolveDraft(asExpense, berlinDevice), journeyed).patch).toEqual({
      account_id__to: null,
    })
    const plain = tbilisiRow()
    const asTransfer = setAccount(switchKind(draftFromInput(plain), 'transfer'), 'to', GEL_CARD.id)
    expect(
      toPatch(asTransfer, resolveDraft(asTransfer, berlinDevice), plain).patch.journey_id,
    ).toBeNull()
  })

  it('a single category holds the whole amount after an edit', () => {
    const stored = tbilisiRow()
    const d = typeAmount(draftFromInput(stored), 'from', money(1300000, 2, 'KZT'))
    expect(toPatch(d, resolveDraft(d, ctx()), stored).patch).toEqual({
      amount__from: money(1300000, 2, 'KZT'),
      categories: [categoryPart(groceries.id, money(1300000, 2, 'KZT'), money(6500, 2, 'GEL'))],
    })
  })

  it('TZ-01.1 TZ-01.2 TZ-03.2 TZ-06.1 writes the moment the dialog opened, or the typed wall time, and the override at that time', () => {
    let d = setTag(typeAmount(payingAmd(), 'from', eur(189)), 'category', gifts.id)
    expect(toCreate(d, resolveDraft(d, ctx())).input.transaction_at).toBe(OPENED)

    d = setWhen(d, { day: '2026-10-30', time: '19:05' })
    d = setOverride(d, '2026-11-01')
    const { input } = toCreate(d, resolveDraft(d, ctx()))
    expect(input.transaction_at).toEqual(momentFromWall('2026-10-30', '19:05', BERLIN))
    expect(input.date_override).toEqual(momentFromWall('2026-11-01', '19:05', BERLIN))

    // An edit keeps the stored zone; a new override day takes the row's wall time.
    const stored = rentRow()
    const moved = setOverride(draftFromInput(stored), '2026-11-02')
    expect(toPatch(moved, resolveDraft(moved, ctx()), stored).patch).toEqual({
      date_override: momentFromWall('2026-11-02', '09:15', BERLIN),
    })
    const cleared = setOverride(draftFromInput(stored), null)
    expect(toPatch(cleared, resolveDraft(cleared, ctx()), stored).patch).toEqual({
      date_override: null,
    })
    const tbilisi = tbilisiRow()
    const retimed = setWhen(draftFromInput(tbilisi), { day: '2026-10-26', time: '15:00' })
    expect(toPatch(retimed, resolveDraft(retimed, ctx()), tbilisi).patch).toEqual({
      transaction_at: momentFromWall('2026-10-26', '15:00', 'Asia/Tbilisi'),
      transaction_at_source: 'typed',
    })
  })

  it('hasChanges ignores pre-filled values', () => {
    const busy = ctx({
      matchedPlace: reweAlex.id,
      journey: lisbon.id,
      lastAccounts: { from: id('Revolut'), to: null },
    })
    const changed = (d: TransactionDraft, stored: Transaction | null = null) =>
      hasChanges(d, resolveDraft(d, busy), stored)
    const d = newDraft('expense', OPENED)
    expect(changed(d)).toBe(false)
    expect(changed(setPosition(d, { lat: 52.5, lon: 13.4 }))).toBe(false)
    expect(changed(switchKind(d, 'income'))).toBe(false)
    expect(changed(typeAmount(d, 'to', eur(0)))).toBe(true)
    expect(changed(setTag(d, 'merchant', null))).toBe(true)
    expect(changed(setTags(d, [weekly.id]))).toBe(true)
    expect(changed(setDescription(d, 'Lunch'))).toBe(true)
    expect(changed(setOverride(d, '2026-11-02'))).toBe(true)

    // Edit: whatever toPatch would write; something that keeps it from saving counts too.
    const stored = tbilisiRow()
    const e = draftFromInput(stored)
    expect(changed(e, stored)).toBe(false)
    expect(changed(setDescription(e, 'Lunch'), stored)).toBe(true)
    expect(changed(setDescription(setDescription(e, 'Lunch'), 'Khachapuri'), stored)).toBe(false)
    expect(changed(switchKind(switchKind(e, 'income'), 'expense'), stored)).toBe(false)
    expect(changed({ ...e, lastEdit: { key: null, side: 'from' }, undo: e }, stored)).toBe(false)
    expect(changed(setAccount(e, 'from', null), stored)).toBe(true)
    expect(changed(resetAmount(e, 'from'), stored)).toBe(true)
  })

  it("new tags carry the place's position and merchant and the merchant's category", () => {
    let d = setAccount(newDraft('expense', OPENED), 'from', id('Revolut'))
    d = typeAmount(d, 'to', eur(1250))
    // As the fix gives it (`useGeolocation`): six decimals, taken as they are.
    d = setPosition(d, { lat: 41.693083, lon: 44.801561 })
    const merchant = createTag(d, 'merchant', 'Lolita')
    d = setTag(merchant.draft, 'merchant', merchant.id)
    const category = createTag(d, 'category', 'Pizza night')
    d = setTag(category.draft, 'category', category.id)
    const place = createTag(d, 'location', 'Lolita')
    d = setTag(place.draft, 'place', place.id)
    expect(d.newTags).toEqual([
      { id: merchant.id, kind: 'merchant', name: 'Lolita' },
      { id: category.id, kind: 'category', name: 'Pizza night' },
      { id: place.id, kind: 'location', name: 'Lolita' },
    ])

    const { input, newTags } = toCreate(d, resolveDraft(d, ctx()))
    expect(input.merchant_id).toBe(merchant.id)
    expect(input.location_id).toBe(place.id)
    expect(input.categories.map((p) => p.category_id)).toEqual([category.id])
    expect(newTags.map((t) => [t.id, t.input.kind, t.input.name, t.input.parent_id])).toEqual([
      [merchant.id, 'merchant', 'Lolita', null],
      [category.id, 'category', 'Pizza night', null],
      [place.id, 'location', 'Lolita', null],
    ])
    for (const { input: tagInput } of newTags) {
      expect(tagInput.icon).toEqual(KIND_ICONS[tagInput.kind])
      expect(COLOUR_PRESETS).toContain(tagInput.colour)
    }
    expect(newTags[0]!.input.details).toEqual({
      ...noDetails(),
      default_category_id: category.id,
    })
    expect(newTags[1]!.input.details).toBeUndefined()
    expect(newTags[2]!.input.details).toEqual({
      ...noDetails(),
      position: { latitude: 41.693083, longitude: 44.801561 },
      merchant_id: merchant.id,
      radius_metres: 10,
    })

    // A merchant made while editing a split takes no category: there is not a single one.
    const stored = splitRow()
    const lolita = createTag(draftFromInput(stored), 'merchant', 'Lolita')
    const edited = setTag(lolita.draft, 'merchant', lolita.id)
    const patched = toPatch(edited, resolveDraft(edited, ctx()), stored)
    expect(patched.patch).toEqual({ merchant_id: lolita.id })
    expect(patched.newTags.map((t) => t.input.details?.default_category_id)).toEqual([null])
  })

  it('a category created on an income starts as an income category', () => {
    let d = setAccount(newDraft('income', OPENED), 'to', id('Revolut'))
    d = typeAmount(d, 'to', eur(250000))
    const category = createTag(d, 'category', 'Salary')
    d = setTag(category.draft, 'category', category.id)
    const { newTags } = toCreate(d, resolveDraft(d, ctx()))
    expect(newTags.map((t) => t.input.is_income)).toEqual([true])
  })

  it('one created on an expense does not', () => {
    let d = setAccount(newDraft('expense', OPENED), 'from', id('Revolut'))
    d = typeAmount(d, 'to', eur(1250))
    const category = createTag(d, 'category', 'Pizza night')
    d = setTag(category.draft, 'category', category.id)
    const { newTags } = toCreate(d, resolveDraft(d, ctx()))
    expect(newTags.map((t) => t.input.is_income)).toEqual([undefined])
  })

  it('a tag created and then replaced is not created', () => {
    let d = setAccount(newDraft('expense', OPENED), 'from', id('Revolut'))
    d = typeAmount(d, 'to', eur(1250))
    d = setTag(d, 'category', groceries.id)
    const merchant = createTag(d, 'merchant', 'Lolita')
    d = setTag(merchant.draft, 'merchant', merchant.id)
    d = setTag(d, 'merchant', rewe.id)
    expect(toCreate(d, resolveDraft(d, ctx())).newTags).toEqual([])

    // A journey on a transfer is not saved, so a new one is not created either.
    let t = setAccount(
      setAccount(newDraft('transfer', OPENED), 'from', id('Revolut')),
      'to',
      id('Cash'),
    )
    t = setTag(typeAmount(t, 'from', eur(5000)), 'category', savings.id)
    const journey = createTag(t, 'journey', 'Porto')
    t = setTag(journey.draft, 'journey', journey.id)
    const created = toCreate(t, resolveDraft(t, ctx()))
    expect(created.input.journey_id).toBeNull()
    expect(created.newTags).toEqual([])
  })

  it('stores the position for expenses only', () => {
    const at = { lat: 52.521981, lon: 13.413245 }
    let expense = setAccount(newDraft('expense', OPENED), 'from', id('Revolut'))
    expense = setPosition(
      setTag(typeAmount(expense, 'to', eur(1250)), 'category', groceries.id),
      at,
    )
    const spent = toCreate(expense, resolveDraft(expense, ctx())).input
    expect([spent.location_lat, spent.location_lon]).toEqual([52.521981, 13.413245])

    const income = switchKind(expense, 'income')
    const earned = toCreate(income, resolveDraft(income, ctx())).input
    expect([earned.location_lat, earned.location_lon]).toEqual([null, null])

    const transfer = setAccount(switchKind(expense, 'transfer'), 'to', id('Cash'))
    const moved = toCreate(transfer, resolveDraft(transfer, ctx())).input
    expect([moved.location_lat, moved.location_lon]).toEqual([null, null])
  })
})

describe('the refund switch of an income', () => {
  const salary = tag('Salary', { is_income: true })
  const withSalary = () => ctx({ tagsById: byId(groceries, salary) })

  /** A new income of 30.00 € into Revolut in `category`. */
  function incomeIn(category: ShortId): TransactionDraft {
    let d = newDraft('income', OPENED)
    d = setAccount(d, 'to', id('Revolut'))
    d = typeAmount(d, 'from', eur(3000))
    return setTag(d, 'category', category)
  }

  it('TXN-03.11 shows what the category says until it is typed: earnings in an income category, a refund elsewhere', () => {
    const earnings = resolveDraft(incomeIn(salary.id), withSalary()).refund
    expect(earnings).toMatchObject({ value: false, typed: false, byCategory: false })
    expect(earnings.source).toBe('Salary is an income category')
    const back = resolveDraft(incomeIn(groceries.id), withSalary()).refund
    expect(back).toMatchObject({ value: true, typed: false, byCategory: true })
    expect(back.source).toBe('Groceries is not an income category')
    // No category yet: not an income category.
    expect(resolveDraft(newDraft('income', OPENED), withSalary()).refund.value).toBe(true)
  })

  it('TXN-03.12 saves nothing for a switch left alone, and the typed value when it was set against the category', () => {
    const untouched = incomeIn(salary.id)
    expect(toCreate(untouched, resolveDraft(untouched, withSalary())).input.is_refund).toBeNull()
    const refund = setRefund(untouched, true, false)
    expect(refund.refund).toBe(true)
    expect(resolveDraft(refund, withSalary()).refund).toMatchObject({ value: true, typed: true })
    expect(toCreate(refund, resolveDraft(refund, withSalary())).input.is_refund).toBe(true)
    const gift = setRefund(incomeIn(groceries.id), false, true)
    expect(toCreate(gift, resolveDraft(gift, withSalary())).input.is_refund).toBe(false)
  })

  it('TXN-03.11 picking what the category already says puts the switch back to derived', () => {
    const typed = setRefund(incomeIn(salary.id), true, false)
    const back = setRefund(typed, false, false)
    expect(back.refund).toBeNull()
    expect(resolveDraft(back, withSalary()).refund.typed).toBe(false)
  })

  it('TXN-03.12 an expense or a transfer saves no switch, but a kind switch keeps it for coming back', () => {
    const typed = setRefund(incomeIn(salary.id), true, false)
    const expense = switchKind(typed, 'expense')
    expect(toCreate(expense, resolveDraft(expense, withSalary())).input.is_refund).toBeNull()
    expect(switchKind(expense, 'income').refund).toBe(true)
  })

  it('TXN-03.11 TXN-03.12 a split whose parts disagree is mixed: neither pick is derived, so either one is stored', () => {
    const stored = txn({
      account_id__from: null,
      account_id__to: id('Revolut'),
      amount__from: eur(1020_00),
      amount__to: eur(1020_00),
      categories: [
        categoryPart(salary.id, eur(1000_00), eur(1000_00)),
        categoryPart(groceries.id, eur(20_00), eur(20_00)),
      ],
    })
    const d = draftFromInput(stored)
    const shown = resolveDraft(d, withSalary()).refund
    expect(shown).toMatchObject({ typed: false, byCategory: null })
    expect(shown.source).toBe('Mixed: Salary is earnings, Groceries a refund')
    const refund = setRefund(d, true, shown.byCategory)
    expect(refund.refund).toBe(true)
    expect(toPatch(refund, resolveDraft(refund, withSalary()), stored).patch).toEqual({
      is_refund: true,
    })
    const earnings = setRefund(refund, false, shown.byCategory)
    expect(toPatch(earnings, resolveDraft(earnings, withSalary()), stored).patch).toEqual({
      is_refund: false,
    })
  })

  it('TXN-03.12 a saved transfer that still carries a switch opens without changes', () => {
    const stored = txn({
      account_id__from: id('Cash'),
      account_id__to: id('Revolut'),
      amount__from: eur(3000),
      amount__to: eur(3000),
      categories: [categoryPart(savings.id, eur(3000), eur(3000))],
      is_refund: true,
    })
    const d = draftFromInput(stored)
    expect(hasChanges(d, resolveDraft(d, withSalary()), stored)).toBe(false)
  })

  it('TXN-03.12 an edit draft opens with the saved switch and writes only a change', () => {
    const stored = txn({
      account_id__from: null,
      account_id__to: id('Revolut'),
      amount__from: eur(3000),
      amount__to: eur(3000),
      categories: [categoryPart(salary.id, eur(3000), eur(3000))],
      is_refund: true,
    })
    const same = draftFromInput(stored)
    expect(same.refund).toBe(true)
    expect(toPatch(same, resolveDraft(same, withSalary()), stored).patch).toEqual({})
    expect(hasChanges(same, resolveDraft(same, withSalary()), stored)).toBe(false)
    const off = setRefund(same, false, false)
    expect(toPatch(off, resolveDraft(off, withSalary()), stored).patch).toEqual({ is_refund: null })
    const earnings = setRefund(draftFromInput({ ...stored, is_refund: null }), true, false)
    expect(
      toPatch(earnings, resolveDraft(earnings, withSalary()), { ...stored, is_refund: null }).patch,
    ).toEqual({ is_refund: true })
  })
})
