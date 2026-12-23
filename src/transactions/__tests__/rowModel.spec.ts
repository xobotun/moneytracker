import { describe, it, expect } from 'vitest'
import { asShortId } from '@/db/shortId'
import { moneyAmount } from '@/db/MoneyAmount'
import { localMoment } from '@/db/LocalMoment'
import type { Account, CategoryPart, Transaction } from '@/db/types'
import type { UUID } from '@/db/uuid'
import { byId, merged, tag } from '@/tags/__tests__/fixtures'
import { rowChips } from '@/components/transactions/rowShared'
import { accountDayFlow } from '../dayTotals'
import {
  amountCells,
  categorySummary,
  compactText,
  compactWideText,
  continuationLooks,
  descriptionSlot,
  groupsNeighbours,
  isContinuation,
  notYetHappened,
  overrideMarker,
  rowLook,
  rowText,
  transactionKind,
  type RowContext,
} from '../rowModel'

const id = asShortId
const AT = new Date('2026-10-26T00:00:00.000Z')

const account = (name: string, currency: string): Account => ({
  id: id(name),
  name,
  balance: moneyAmount(0, 2, currency),
  is_cash: false,
  tags: [],
  colour: '#000000',
  icon: { kind: 'set', set: 'prime', name: 'wallet' },
  grouping_id: null,
  sort_order: 0,
  archived_at_utc: null,
  created_at_utc: AT,
  updated_at_utc: AT,
  deleted_at_utc: null,
})

const part = (category: string, from: number, to = from, cur = 'EUR'): CategoryPart => ({
  category_id: id(category),
  amount__from: moneyAmount(from, 2, cur),
  amount__to: moneyAmount(to, 2, cur),
})

/** An expense from `Kaspi` (KZT) by default; `over` replaces any field. */
function txn(over: Partial<Transaction> = {}): Transaction {
  return {
    id: 'tx' as UUID,
    account_id__from: id('Kaspi'),
    account_id__to: null,
    amount__from: moneyAmount(1250000, 2, 'KZT'),
    amount__to: moneyAmount(6500, 2, 'GEL'),
    transaction_at: localMoment('2026-10-28T14:30:00.000+04:00', 'Asia/Tbilisi'),
    transaction_at_source: null,
    date_override: null,
    tags: [],
    categories: [part('Groceries', 1250000, 6500, 'KZT')],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: AT,
    updated_at_utc: AT,
    deleted_at_utc: null,
    ...over,
  }
}

const accounts = new Map([
  [id('Kaspi'), account('Kaspi', 'KZT')],
  [id('Revolut'), account('Revolut', 'EUR')],
  [id('Cash'), account('Cash', 'EUR')],
])

function ctx(tags = byId(), viewAccountId: string | null = null): RowContext {
  return {
    tagsById: tags,
    accountsById: accounts,
    viewAccountId: viewAccountId === null ? null : id(viewAccountId),
  }
}

const cells = (t: Transaction, view: string | null = null) =>
  amountCells(t, 'EUR', view === null ? null : id(view)).map((c) => [
    c.sign,
    c.amount.currency,
    c.amount.value,
    c.inBase,
  ])

describe('amountCells', () => {
  it('shows two cells, neither in base, for KZT paying GEL', () => {
    expect(cells(txn())).toEqual([
      ['−', 'KZT', 1250000, false],
      ['', 'GEL', 6500, false],
    ])
  })

  it('marks the first cell in base for EUR paying GEL', () => {
    const t = txn({
      amount__from: moneyAmount(2340, 2, 'EUR'),
      amount__to: moneyAmount(6500, 2, 'GEL'),
    })
    expect(cells(t)).toEqual([
      ['−', 'EUR', 2340, true],
      ['', 'GEL', 6500, false],
    ])
  })

  it('shows one cell when both currencies are the same', () => {
    const t = txn({ amount__to: moneyAmount(1250000, 2, 'KZT') })
    expect(cells(t)).toEqual([['−', 'KZT', 1250000, false]])
  })

  it('puts the amount into the account first for an income', () => {
    const t = txn({
      account_id__from: null,
      account_id__to: id('Kaspi'),
      amount__from: moneyAmount(100, 2, 'USD'),
      amount__to: moneyAmount(9000, 2, 'KZT'),
    })
    expect(cells(t)).toEqual([
      ['+', 'KZT', 9000, false],
      ['', 'USD', 100, false],
    ])
  })

  it('shows a transfer in both currencies without signs', () => {
    const t = txn({
      account_id__from: id('Revolut'),
      account_id__to: id('Kaspi'),
      amount__from: moneyAmount(1000, 2, 'EUR'),
      amount__to: moneyAmount(500000, 2, 'KZT'),
    })
    expect(transactionKind(t)).toBe('transfer')
    expect(cells(t)).toEqual([
      ['', 'EUR', 1000, true],
      ['', 'KZT', 500000, false],
    ])
  })

  it('sees a transfer from the viewed account', () => {
    const t = txn({
      account_id__from: id('Revolut'),
      account_id__to: id('Kaspi'),
      amount__from: moneyAmount(1000, 2, 'EUR'),
      amount__to: moneyAmount(500000, 2, 'KZT'),
    })
    expect(cells(t, 'Revolut')).toEqual([
      ['−', 'EUR', 1000, true],
      ['', 'KZT', 500000, false],
    ])
    expect(cells(t, 'Kaspi')).toEqual([
      ['+', 'KZT', 500000, false],
      ['', 'EUR', 1000, true],
    ])
  })
})

describe('rowText and rowLook', () => {
  const merchant = tag('rewe', { kind: 'merchant', name: 'Rewe Mitte' })
  const location = tag('mitte', { kind: 'location', name: 'Mitte' })
  const groceries = tag('Groceries')

  it('titles a row with merchant and location', () => {
    const t = txn({
      merchant_id: id('rewe'),
      location_id: id('mitte'),
      description__user: 'weekly shop',
    })
    expect(rowText(t, ctx(byId(merchant, location, groceries)))).toEqual({
      title: 'Rewe Mitte · Mitte',
      description: 'weekly shop',
      account: 'Kaspi',
    })
  })

  it('TXN-11.17 a note with newlines is one line in a row: each newline and the blanks round it become one space', () => {
    const t = txn({ merchant_id: id('rewe'), description__user: 'weekly shop \r\n\n  with Anna\n' })
    expect(rowText(t, ctx(byId(merchant, groceries))).description).toBe('weekly shop with Anna ')
  })

  it('leaves the account out when the list shows only that account', () => {
    expect(rowText(txn(), ctx(byId(groceries), 'Kaspi')).account).toBeNull()
  })

  it('names both accounts of a transfer and has no account line', () => {
    const t = txn({ account_id__from: id('Revolut'), account_id__to: id('Cash') })
    expect(rowText(t, ctx())).toEqual({
      title: 'Revolut → Cash',
      description: null,
      account: null,
    })
    expect(rowLook(t, ctx())).toBe('transfer')
  })

  it('moves the description up, else the category', () => {
    expect(rowText(txn({ description__user: 'milk' }), ctx(byId(groceries)))).toMatchObject({
      title: 'milk',
      description: null,
    })
    expect(rowText(txn(), ctx(byId(groceries))).title).toBe('Groceries')
  })

  it('falls back when the merchant is deleted', () => {
    const gone = tag('rewe', { kind: 'merchant', name: 'Rewe Mitte', deleted_at_utc: AT })
    const t = txn({ merchant_id: id('rewe'), location_id: id('mitte') })
    const c = ctx(byId(gone, location, groceries))
    expect(rowText(t, c).title).toBe('Mitte')
    const noPlace = txn({ merchant_id: id('rewe') })
    expect(rowText(noPlace, c).title).toBe('Groceries')
    expect(rowLook(noPlace, c)).toEqual(
      rowLook(txn(), ctx(byId(groceries))), // the category's look
    )
  })

  it('shows the tag a merged merchant went into', () => {
    const old = merged('old', 'rewe', { kind: 'merchant', name: 'Rewe Old' })
    const t = txn({ merchant_id: id('old') })
    const c = ctx(byId(old, merchant, groceries))
    expect(rowText(t, c).title).toBe('Rewe Mitte')
  })

  it('takes the look from merchant, then location, then the largest category', () => {
    const m = tag('rewe', { kind: 'merchant', colour: '#111111' })
    const l = tag('mitte', { kind: 'location', colour: '#222222' })
    const c = tag('Groceries', { colour: '#333333' })
    const all = ctx(byId(m, l, c))
    const look = (t: Transaction) => (rowLook(t, all) as { colour: string }).colour
    expect(look(txn({ merchant_id: id('rewe'), location_id: id('mitte') }))).toBe('#111111')
    expect(look(txn({ location_id: id('mitte') }))).toBe('#222222')
    expect(look(txn())).toBe('#333333')
  })
})

const liveCats = byId(...['Clothing', 'Office', 'Bank fees', 'Taxes', 'Groceries', 'Cafe', 'Fun'].map((n) => tag(n)))

describe('categorySummary', () => {
  const split = txn({
    amount__from: moneyAmount(14000, 2, 'EUR'),
    amount__to: moneyAmount(14000, 2, 'EUR'),
    categories: [part('Clothing', 6000), part('Office', 8000)],
  })

  it('leads with the largest part and counts the others', () => {
    expect(categorySummary(split, null, liveCats)).toEqual({
      categoryId: 'Office',
      extra: 1,
      part: null,
    })
  })

  it('leads with the focused category and its part', () => {
    expect(categorySummary(split, new Set([id('Clothing')]), liveCats)).toEqual({
      categoryId: 'Clothing',
      extra: 1,
      part: moneyAmount(6000, 2, 'EUR'),
    })
  })
})

describe('TXLIST-02.5 a part with no category in the chip', () => {
  /** A part of a transfer with no category (MTKR-291). */
  const none = (from: number, to = from): CategoryPart => ({ ...part('x', from, to), category_id: null })
  /** An ATM withdrawal from Revolut to Cash: no category 100.00 € and Bank fees 2.00 € on the paying side. */
  const atm = txn({
    account_id__from: id('Revolut'),
    account_id__to: id('Cash'),
    amount__from: moneyAmount(10200, 2, 'EUR'),
    amount__to: moneyAmount(10000, 2, 'EUR'),
    categories: [none(10000), part('Bank fees', 200, 0)],
  })

  it('TXLIST-02.5 a split leads with its largest part that has a category, and +N counts only the others that have one', () => {
    expect(categorySummary(atm, null, liveCats)).toEqual({
      categoryId: 'Bank fees',
      extra: 0,
      part: null,
    })
    const three = txn({
      ...atm,
      amount__from: moneyAmount(10700, 2, 'EUR'),
      amount__to: moneyAmount(10000, 2, 'EUR'),
      categories: [none(10000), part('Bank fees', 200, 0), part('Taxes', 500, 0)],
    })
    expect(categorySummary(three, null, liveCats)).toEqual({ categoryId: 'Taxes', extra: 1, part: null })
    expect(categorySummary(three, new Set([id('Bank fees')]), liveCats)).toEqual({
      categoryId: 'Bank fees',
      extra: 1,
      part: moneyAmount(200, 2, 'EUR'),
    })
  })


  it('TXLIST-02.5 a deleted category is skipped: the largest live part leads and +N counts only live ones', () => {
    const withdrawals = tag('Withdrawals', { deleted_at_utc: AT })
    const tags = byId(withdrawals, ...liveCats.values())
    // The ATM withdrawal: Withdrawals 100.00 (deleted) and Bank fees 2.00 (live).
    const deleted = txn({ ...atm, categories: [part('Withdrawals', 10000, 10000), part('Bank fees', 200, 0)] })
    expect(categorySummary(deleted, null, tags)).toEqual({ categoryId: 'Bank fees', extra: 0, part: null })
    const chips = rowChips(deleted, null, tags)
    expect(chips.map((c) => c.label)).toEqual(['Bank fees'])
    expect(chips[0]!.extra).toBe(0)
    // Three parts: the largest and the smallest live, the middle one deleted.
    const three = txn({
      ...atm,
      amount__from: moneyAmount(10700, 2, 'EUR'),
      categories: [part('Withdrawals', 10000, 10000), part('Bank fees', 200, 0), part('Taxes', 500, 0)],
    })
    expect(categorySummary(three, null, tags)).toEqual({ categoryId: 'Taxes', extra: 1, part: null })
    // Every part deleted: no chip.
    expect(categorySummary(txn({ ...atm, categories: [part('Withdrawals', 10200, 10000)] }), null, tags)).toBeNull()
    // A merged category stands for its live target.
    const viaMerge = byId(tag('Fees'), merged('Bank fees', 'Fees'), withdrawals)
    expect(categorySummary(deleted, null, viaMerge)?.categoryId).toBe('Fees')
  })

  it('TXLIST-02.5 a transfer with no category shows no category chip, and its title stays the accounts', () => {
    const plain = txn({ ...atm, amount__from: atm.amount__to, categories: [none(10000)] })
    expect(categorySummary(plain, null, liveCats)).toBeNull()
    const tags = byId(tag('Bank fees'))
    expect(rowText(plain, ctx(tags)).title).toBe('Revolut → Cash')
    expect(rowLook(plain, ctx(tags))).toBe('transfer')
  })
})

describe('TXLIST-07.8 a split row under a category filter', () => {
  const food = txn({
    account_id__from: id('Cash'),
    amount__from: moneyAmount(2500, 2, 'EUR'),
    amount__to: moneyAmount(2500, 2, 'EUR'),
    categories: [part('Groceries', 1200), part('Cafe', 800), part('Fun', 500)],
  })

  it('TXLIST-07.8 a split\'s chip shows the sum of its parts in the picked category', () => {
    // Filter Food: Groceries and Cafe are in it, Fun is not.
    const summary = categorySummary(food, new Set([id('Groceries'), id('Cafe')]), liveCats)
    expect(summary).toEqual({
      categoryId: id('Groceries'),
      extra: 2,
      part: moneyAmount(2000, 2, 'EUR'),
    })
  })

  it('TXLIST-07.8 the chip and the day header count the same parts', () => {
    const focus = new Set([id('Groceries'), id('Cafe')])
    const chip = categorySummary(food, focus, liveCats)!.part!
    const header = accountDayFlow([food], food.account_id__from!, 'EUR', focus).outgoing
    expect(chip).toEqual(header)
  })
})

describe('overrideMarker', () => {
  const t = txn({
    transaction_at: localMoment('2026-10-28T09:00:00.000+01:00', 'Europe/Berlin'),
    date_override: localMoment('2026-11-01T00:00:00.000+01:00', 'Europe/Berlin'),
  })
  const day = (d: string) => d

  it('TZ-06.2 TZ-06.3 marks an override in both orders', () => {
    const title = 'Date override: accounted for 2026-11-01, paid on 2026-10-28'
    expect(overrideMarker(t, 'transaction_at', day)).toEqual({
      text: 'accounted for 2026-11-01',
      title,
    })
    expect(overrideMarker(t, 'effective', day)).toEqual({ text: 'paid 2026-10-28', title })
  })

  it('has no marker without an override', () => {
    expect(overrideMarker(txn(), 'effective', day)).toBeNull()
  })
})

describe('notYetHappened', () => {
  it('TZ-04.3 fades only rows that have not happened', () => {
    const now = new Date('2026-10-28T10:30:00.000Z') // 14:30 at +04:00
    expect(notYetHappened(txn(), now)).toBe(false)
    expect(notYetHappened(txn(), new Date('2026-10-28T10:29:59.000Z'))).toBe(true)
    const counted = txn({
      date_override: localMoment('2026-12-01T00:00:00.000+04:00', 'Asia/Tbilisi'),
    })
    expect(notYetHappened(counted, now)).toBe(false)
  })

  it('TZ-04.4 a row with a date only has happened all its day, and not yet only on a later day', () => {
    const dated = txn({
      transaction_at: localMoment('2026-10-28T12:00:00.000+04:00', 'Asia/Tbilisi'),
      transaction_at_source: 'date',
    })
    // 09:00 in Tbilisi on its day, before its noon: happened.
    expect(notYetHappened(dated, new Date('2026-10-28T05:00:00.000Z'))).toBe(false)
    // 23:00 in Tbilisi the day before: not yet.
    expect(notYetHappened(dated, new Date('2026-10-27T19:00:00.000Z'))).toBe(true)
  })
})

describe('compactText', () => {
  const groceries = tag('Groceries')
  const home = tag('home', { kind: 'tag', name: 'home' })
  const cafe = tag('Cafe', { name: 'Café' })
  const bonanza = tag('bonanza', { kind: 'merchant', name: 'Bonanza' })
  const c = ctx(byId(groceries, home, cafe, bonanza))

  const shop = txn({ description__user: 'weekly shop', tags: [id('home')] })

  it('adds categories and tags after a description', () => {
    expect(compactText(shop, null, c)).toBe('weekly shop · Groceries · #home')
  })

  it('shows the description alone under a neighbour with the same categories and tags', () => {
    const above = txn({ description__user: 'other', tags: [id('home')] })
    expect(compactText(shop, above, c)).toBe('weekly shop')
    expect(compactText(shop, txn({ description__user: 'x' }), c)).toBe(
      'weekly shop · Groceries · #home',
    )
  })

  it('shows merchant, category and tags without a description', () => {
    const t = txn({
      merchant_id: id('bonanza'),
      categories: [part('Cafe', 450, 450, 'KZT')],
      tags: [id('home')],
    })
    expect(compactText(t, null, c)).toBe('Bonanza · Café · #home')
  })
})

describe('isContinuation and compactWideText', () => {
  const groceries = tag('Groceries')
  const home = tag('home', { kind: 'tag', name: 'home' })
  const spar = tag('spar', { kind: 'merchant', name: 'Spar' })
  const vake = tag('vake', { kind: 'location', name: 'Vake' })
  const c = ctx(byId(groceries, home, spar, vake))
  const shop = txn({ description__user: 'weekly shop', tags: [id('home')] })

  it('tells a continuation by the row above', () => {
    const above = txn({ description__user: 'other', tags: [id('home')] })
    expect(isContinuation(shop, above, c)).toBe(true)
    expect(isContinuation(shop, txn({ description__user: 'x' }), c)).toBe(false)
    expect(isContinuation(txn({ tags: [id('home')] }), above, c)).toBe(false)
    expect(isContinuation(shop, null, c)).toBe(false)
  })

  it('groups only rows with the same merchant, location and journey too: they are tags as well', () => {
    const trip = tag('trip', { kind: 'journey', name: 'Tbilisi' })
    const old = merged('oldspar', 'spar', { kind: 'merchant', name: 'Spar Old' })
    const cc = ctx(byId(groceries, home, spar, vake, trip, old))
    const at = (over: Partial<Transaction>) =>
      txn({ description__user: 'weekly shop', tags: [id('home')], ...over })
    const above = (over: Partial<Transaction>) =>
      txn({ description__user: 'other', tags: [id('home')], ...over })
    // Each kind told apart: one differs, no group.
    expect(isContinuation(at({ merchant_id: id('spar') }), above({}), cc)).toBe(false)
    expect(isContinuation(at({}), above({ location_id: id('vake') }), cc)).toBe(false)
    expect(isContinuation(at({ journey_id: id('trip') }), above({}), cc)).toBe(false)
    // All the same: a group — a merged merchant counts as the one it went into.
    const all = { merchant_id: id('spar'), location_id: id('vake'), journey_id: id('trip') }
    expect(isContinuation(at(all), above(all), cc)).toBe(true)
    expect(isContinuation(at(all), above({ ...all, merchant_id: id('oldspar') }), cc)).toBe(true)
    // Compact rows follow the same rule: another merchant's row keeps its categories.
    expect(compactText(at({ merchant_id: id('spar') }), above({}), cc)).toBe(
      'weekly shop · Groceries · #home',
    )
  })

  it('gives a PC compact row its title and description, or the description alone', () => {
    const t = txn({
      merchant_id: id('spar'),
      location_id: id('vake'),
      description__user: 'Mixed basket',
    })
    expect(compactWideText(t, null, c)).toEqual({
      title: 'Spar · Vake',
      description: 'Mixed basket',
      continuation: false,
    })
    const above = txn({ merchant_id: id('spar'), location_id: id('vake') })
    expect(compactWideText(t, above, c)).toEqual({
      title: 'Mixed basket',
      description: null,
      continuation: true,
    })
    const transfer = txn({
      account_id__from: id('Revolut'),
      account_id__to: id('Cash'),
      description__user: 'cash out',
    })
    expect(compactWideText(transfer, null, c)).toEqual({
      title: 'Revolut → Cash',
      description: 'cash out',
      continuation: false,
    })
  })
})

describe('groupsNeighbours', () => {
  it('says for each density whether the setting groups neighbouring rows', () => {
    expect(
      (['always', 'compact', 'full', 'never'] as const).map((setting) => [
        groupsNeighbours(setting, 'full'),
        groupsNeighbours(setting, 'compact'),
      ]),
    ).toEqual([
      [true, true],
      [false, true],
      [true, false],
      [false, false],
    ])
  })
})

describe('rowText of a continuation', () => {
  const groceries = tag('Groceries')
  const rewe = tag('rewe', { kind: 'merchant', name: 'Rewe' })
  const c = ctx(byId(groceries, rewe))
  const t = txn({ merchant_id: id('rewe'), description__user: 'sugar' })

  it('shows the description where the group shows it: line 2 under no title, or the title', () => {
    expect(rowText(t, c, { description: 'line2', account: true })).toEqual({
      title: null,
      description: 'sugar',
      account: 'Kaspi',
    })
    expect(rowText(t, c, { description: 'title', account: true })).toEqual({
      title: 'sugar',
      description: null,
      account: 'Kaspi',
    })
    expect(rowText(t, c)).toEqual({ title: 'Rewe', description: 'sugar', account: 'Kaspi' })
  })

  it('leaves the account out when the whole group is on it', () => {
    expect(rowText(t, c, { description: 'line2', account: false }).account).toBeNull()
    expect(rowText(t, c, { description: 'title', account: false }).account).toBeNull()
  })
})

describe('descriptionSlot and continuationLooks', () => {
  const groceries = tag('Groceries')
  const market = tag('market', { kind: 'merchant', name: 'Demo Market' })
  const mitte = tag('mitte', { kind: 'location', name: 'Mitte' })
  const c = ctx(byId(groceries, market, mitte))
  // A group shares every tag, the merchant too.
  const sugar = txn({ merchant_id: id('market'), description__user: 'sugar' })
  const beans = txn({ merchant_id: id('market'), description__user: 'coffee beans' })

  it("puts the continuations' descriptions in line 2 when the first row's title is something else", () => {
    // A merchant, a place, a transfer's accounts, a category: the description is in line 2.
    expect(descriptionSlot(txn({ merchant_id: id('market') }), c)).toBe('line2')
    expect(descriptionSlot(txn({ merchant_id: id('market'), description__user: 'x' }), c)).toBe(
      'line2',
    )
    expect(descriptionSlot(txn({ location_id: id('mitte') }), c)).toBe('line2')
    const transfer = txn({
      account_id__from: id('Revolut'),
      account_id__to: id('Cash'),
      description__user: 'cash out',
    })
    expect(descriptionSlot(transfer, c)).toBe('line2')
    expect(descriptionSlot(txn(), c)).toBe('line2')
    // Its title is its description: so are theirs.
    expect(descriptionSlot(txn({ description__user: 'weekly shop' }), c)).toBe('title')
  })

  it('gives each continuation its group’s look, and none to the other rows', () => {
    const lead = txn({ merchant_id: id('market') })
    const other = txn({ description__user: 'bus', categories: [part('Transport', 100)] })
    const tram = txn({ description__user: 'tram', categories: [part('Transport', 100)] })
    expect(continuationLooks([lead, sugar, beans, other, tram], c)).toEqual([
      null,
      { description: 'line2', account: false },
      { description: 'line2', account: false },
      null,
      { description: 'title', account: false },
    ])
  })

  it('names the account on every continuation unless the whole group shares it', () => {
    const lead = txn({ merchant_id: id('market') })
    const fromCash = txn({
      merchant_id: id('market'),
      description__user: 'coffee beans',
      account_id__from: id('Cash'),
    })
    expect(continuationLooks([lead, sugar, fromCash], c)).toEqual([
      null,
      { description: 'line2', account: true },
      { description: 'line2', account: true },
    ])
    // The group's first row counts too: a run on one account led by another names it.
    const leadFromCash = txn({ merchant_id: id('market'), account_id__from: id('Cash') })
    expect(continuationLooks([leadFromCash, sugar, beans], c)).toEqual([
      null,
      { description: 'line2', account: true },
      { description: 'line2', account: true },
    ])
    // An income is on the account it went to.
    const pay = (to: string, description: string | null) =>
      txn({ account_id__from: null, account_id__to: id(to), description__user: description })
    expect(continuationLooks([pay('Cash', null), pay('Cash', 'tips')], c)[1]).toEqual({
      description: 'line2',
      account: false,
    })
  })
})
