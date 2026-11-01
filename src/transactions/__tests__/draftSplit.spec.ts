import { describe, it, expect } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { CategoryPart, TagDetailValues, Transaction } from '@/db/types'
import { noDetails } from '@/db/repositories/TagDetailsRepository'
import { formatMoney } from '@/format/currency'
import { displayAmount } from '@/money/split'
import { ACCOUNTS, id, txn } from '@/components/transactions/__tests__/fixtures'
import { byId, tag } from '@/tags/__tests__/fixtures'
import {
  draftFromTransaction,
  hasChanges,
  newDraft,
  resetAmount,
  resolveDraft,
  setAccount,
  setDescription,
  setPriceCurrency,
  setTag,
  switchKind,
  toCreate,
  toPatch,
  typeAmount,
  type DraftContext,
  type ResolvedDraft,
  type Shown,
  type TransactionDraft,
} from '../draft'
import {
  addPart,
  applyGapFix,
  removePart,
  resetPartAmount,
  startSplit,
  typePartAmount,
  undoLastEdit,
} from '../draftSplit'

const TODAY = '2026-11-01'
const OPENED = localMoment('2026-11-01T14:32:41.250+01:00', 'Europe/Berlin')

const money = (value: number, scale: number, currency: string) =>
  moneyAmount(value, scale, currency)
const eur = (cents: number) => money(cents, 2, 'EUR')
const amd = (value: number) => money(value, 0, 'AMD')
const gel = (tetri: number) => money(tetri, 2, 'GEL')
const fmt = formatMoney

const groceries = tag('Groceries')
const drugstore = tag('Drugstore')
const gifts = tag('Gifts')
const clothing = tag('Clothing')
const office = tag('Office')
const tradeIn = tag('Trade-in')
const rewe = tag('Rewe', { kind: 'merchant' })
const dm = tag('dm', { kind: 'merchant' })
const reweAlex = tag('Rewe Alexanderplatz', { kind: 'location' })
const tagsById = byId(groceries, drugstore, gifts, clothing, office, tradeIn, rewe, dm, reweAlex)
const details = new Map<ShortId, TagDetailValues>([
  [reweAlex.id, { ...noDetails(), merchant_id: rewe.id }],
  [rewe.id, { ...noDetails(), default_category_id: groceries.id }],
  [dm.id, { ...noDetails(), default_category_id: drugstore.id }],
])

function ctx(over: Partial<DraftContext> = {}): DraftContext {
  return {
    accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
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

/** 1 € = 398 AMD: the worked example of decisions §2.4 (800 AMD → 2.01 €). */
function rate398(_day: string, from: string, to: string) {
  return from === 'EUR' && to === 'AMD' ? { rate: 398, date: TODAY } : null
}

const resolve = (d: TransactionDraft, c: DraftContext = ctx()) => resolveDraft(d, c)

function categoryPart(category: ShortId, from: MoneyAmount, to: MoneyAmount): CategoryPart {
  return { category_id: category, amount__from: from, amount__to: to }
}

/** A new expense of `total` from Revolut (EUR), split over `categories`, no part amount typed. */
function splitExpense(total: MoneyAmount, ...categories: ShortId[]): TransactionDraft {
  let d = typeAmount(setAccount(newDraft('expense', OPENED), 'from', id('Revolut')), 'to', total)
  d = startSplit(d, resolve(d))
  for (const category of categories) d = addPart(d, category)
  return d
}

/** Amazon, 140.00 € = Clothing 60.00 € + Office 78.00 € (typed last): 2.00 € short. */
function amazonShort(): TransactionDraft {
  let d = splitExpense(eur(14000), clothing.id, office.id)
  d = typePartAmount(d, clothing.id, 'to', eur(6000))
  return typePartAmount(d, office.id, 'to', eur(7800))
}

/** A saved Amazon order from Revolut: 140.00 € = Clothing 60.00 € + Office 80.00 €. */
function amazonRow(): Transaction {
  return txn({
    id: asUuid('amazon'),
    account_id__from: id('Revolut'),
    amount__from: eur(14000),
    amount__to: eur(14000),
    categories: [
      categoryPart(clothing.id, eur(6000), eur(6000)),
      categoryPart(office.id, eur(8000), eur(8000)),
    ],
  })
}

/** A saved Rewe purchase from Revolut: 84.30 € of Groceries. */
function reweRow(): Transaction {
  return txn({
    id: asUuid('rewe'),
    account_id__from: id('Revolut'),
    amount__from: eur(8430),
    amount__to: eur(8430),
    categories: [categoryPart(groceries.id, eur(8430), eur(8430))],
  })
}

/** An amount as the decisions doc's table writes it: rounded for display, **bold** when typed. */
function cell(s: Shown<MoneyAmount | null>): string {
  const text = s.value === null ? '' : fmt(displayAmount(s.value))
  return s.typed ? `**${text}**` : text
}
const typed = (a: MoneyAmount) => `**${fmt(a)}**`
const derived = (a: MoneyAmount) => fmt(a)

/** The split's rows: [category, from, to]; the totals row first. */
function table(r: ResolvedDraft): string[][] {
  return [
    ['Total', cell(r.amount.from), cell(r.amount.to)],
    ...r.split!.parts.map((p) => [
      tagsById.get(p.categoryId)!.name,
      cell(p.amount.from),
      cell(p.amount.to),
    ]),
  ]
}

describe('splits in the transaction draft', () => {
  it('walks the worked example of decisions §2.4', () => {
    const c = ctx({ rate: rate398 })
    // 1. 800 AMD spent from the EUR account.
    let d = setPriceCurrency(setAccount(newDraft('expense', OPENED), 'from', id('Revolut')), 'AMD')
    d = typeAmount(d, 'to', amd(800))
    let r = resolveDraft(d, c)
    expect(cell(r.amount.from)).toBe(derived(eur(201)))

    // 2. Groceries and Gifts.
    d = addPart(addPart(startSplit(d, r), groceries.id), gifts.id)
    r = resolveDraft(d, c)
    expect(table(r)).toEqual([
      ['Total', derived(eur(201)), typed(amd(800))],
      ['Groceries', derived(eur(100)), derived(amd(400))],
      ['Gifts', derived(eur(100)), derived(amd(400))],
    ])

    // 3. 600 AMD for Gifts.
    d = typePartAmount(d, gifts.id, 'to', amd(600))
    r = resolveDraft(d, c)
    expect(table(r)).toEqual([
      ['Total', derived(eur(201)), typed(amd(800))],
      ['Groceries', derived(eur(50)), derived(amd(200))],
      ['Gifts', derived(eur(151)), typed(amd(600))],
    ])
    expect(r.split!.parts.map((p) => p.amount.from.source)).toEqual([
      'what is left',
      "at the transaction's rate",
    ])

    // 4. 2.21 € as the total (the push notification).
    d = typeAmount(d, 'from', eur(221))
    r = resolveDraft(d, c)
    expect(table(r)).toEqual([
      ['Total', typed(eur(221)), typed(amd(800))],
      ['Groceries', derived(eur(55)), derived(amd(200))],
      ['Gifts', derived(eur(166)), typed(amd(600))],
    ])
    expect(r.split!.notes).toEqual([])

    // 5. 0.60 € for Groceries: Gifts takes the rest of the euros, and the rates part.
    d = typePartAmount(d, groceries.id, 'from', eur(60))
    r = resolveDraft(d, c)
    expect(table(r)).toEqual([
      ['Total', typed(eur(221)), typed(amd(800))],
      ['Groceries', typed(eur(60)), derived(amd(200))],
      ['Gifts', derived(eur(161)), typed(amd(600))],
    ])
    expect(r.split!.notes).toEqual([{ kind: 'rates', text: 'Parts no longer share one rate' }])
    expect(r.split!.fixes).toEqual([])
    expect(r.blocked).toBeNull()
    // The sums win: Save writes parts that add up exactly, derived ones at their full precision.
    expect(toCreate(d, r).input.categories).toEqual([
      categoryPart(groceries.id, eur(60), money(200000000, 6, 'AMD')),
      categoryPart(gifts.id, money(1610000, 6, 'EUR'), amd(600)),
    ])
  })

  it('parts typed short block Save and offer the gap to the part edited last first', () => {
    const d = amazonShort()
    const r = resolve(d)
    // One currency: a part is one amount, on both sides.
    expect(r.split!.parts.map((p) => [p.amount.from.value, p.amount.to.value])).toEqual([
      [eur(6000), eur(6000)],
      [eur(7800), eur(7800)],
    ])
    expect(r.split!.parts[1]!.amount.to).toEqual({
      value: eur(7800),
      typed: true,
      source: null,
      resettable: true,
    })
    expect(r.split!.total).toEqual({ from: eur(14000), to: eur(14000) })
    // One note, though both sides are short.
    expect(r.split!.notes).toEqual([
      {
        kind: 'gap',
        side: 'to',
        difference: eur(200),
        text: `Parts are ${fmt(eur(200))} short of ${fmt(eur(14000))}`,
      },
    ])
    expect(r.split!.fixes).toEqual([
      { label: `Add ${fmt(eur(200))} to Office`, key: office.id, side: 'to' },
      { label: 'Add to Clothing', key: clothing.id, side: 'to' },
    ])
    expect(r.blocked).toEqual({
      field: 'parts',
      side: 'to',
      reason: `Parts must add up to ${fmt(eur(14000))}`,
    })
    expect(() => toCreate(d, r)).toThrow(`Parts must add up to ${fmt(eur(14000))}`)

    // Clothing edited last leads instead.
    const other = typePartAmount(d, clothing.id, 'to', eur(6100))
    expect(resolve(other).split!.fixes.map((f) => f.label)).toEqual([
      `Add ${fmt(eur(100))} to Clothing`,
      'Add to Office',
    ])

    // One currency: typing a part's price drops what was typed on its account side.
    const retyped = typePartAmount(
      typePartAmount(d, office.id, 'from', eur(1)),
      office.id,
      'to',
      eur(8000),
    )
    expect(retyped.parts[1]!.amount).toEqual({ from: null, to: eur(8000) })

    // No gap against a total still empty (no rate): the missing amount is what keeps Save back.
    let noRate = setPriceCurrency(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'AMD',
    )
    noRate = typeAmount(noRate, 'to', amd(800))
    noRate = addPart(addPart(startSplit(noRate, resolve(noRate)), clothing.id), office.id)
    noRate = typePartAmount(noRate, clothing.id, 'from', eur(100))
    noRate = typePartAmount(noRate, office.id, 'from', eur(100))
    const unknown = resolve(noRate)
    expect(unknown.split!.notes).toEqual([])
    expect(unknown.blocked).toEqual({
      field: 'amount',
      side: 'from',
      reason: 'Type the amount in EUR to save',
    })
    // Nor a part below zero there: an untyped one shares the empty total's zero with the typed.
    const third = resolve(addPart(noRate, gifts.id))
    expect(third.split!.parts[2]!.amount.from.value).toEqual(money(-2000000, 6, 'EUR'))
    expect(third.split!.notes).toEqual([])
  })

  it('types a part in an income and a transfer on their main side, From', () => {
    let income = setAccount(newDraft('income', OPENED), 'to', id('Revolut'))
    income = typeAmount(income, 'from', eur(14000))
    let transfer = setAccount(newDraft('transfer', OPENED), 'from', id('Revolut'))
    transfer = typeAmount(setAccount(transfer, 'to', id('Cash')), 'from', eur(14000))
    for (const d of [income, transfer]) {
      const split = addPart(addPart(startSplit(d, resolve(d)), clothing.id), office.id)
      // One currency: a copy typed on the account side, To, goes when From is typed.
      let typed = typePartAmount(split, clothing.id, 'to', eur(100))
      typed = typePartAmount(typed, clothing.id, 'from', eur(6000))
      expect(typed.parts[0]!.amount, d.kind).toEqual({ from: eur(6000), to: null })
      const r = resolve(typed)
      expect(
        r.split!.parts.map((p) => [p.amount.from.value, p.amount.to.value]),
        d.kind,
      ).toEqual([
        [eur(6000), eur(6000)],
        [money(80000000, 6, 'EUR'), money(80000000, 6, 'EUR')],
      ])
    }
  })

  it('an amount edit that changes nothing keeps the undo of the last real one', () => {
    const d = typePartAmount(
      splitExpense(eur(14000), clothing.id, office.id),
      clothing.id,
      'to',
      eur(6000),
    )
    expect(typeAmount(d, 'to', eur(14000))).toBe(d)
    expect(resetAmount(d, 'from')).toBe(d)
    expect(typePartAmount(d, clothing.id, 'to', eur(6000))).toBe(d)
    expect(resetPartAmount(d, office.id, 'to')).toBe(d)
    // So Undo still takes back Clothing's 60.00 €.
    expect(resolve(undoLastEdit(d)).split!.parts[0]!.amount.to.typed).toBe(false)
    // Another scale is another amount typed.
    expect(typeAmount(d, 'to', money(140000, 3, 'EUR'))).not.toBe(d)
  })

  it('a fix closes the gap', () => {
    let d = amazonShort()
    let r = resolve(d)
    d = applyGapFix(d, r, r.split!.fixes[0]!)
    r = resolve(d)
    expect(r.split!.notes).toEqual([])
    expect(r.split!.fixes).toEqual([])
    expect(r.blocked).toBeNull()
    expect(toCreate(d, r).input.categories).toEqual([
      categoryPart(clothing.id, eur(6000), eur(6000)),
      categoryPart(office.id, eur(8000), eur(8000)),
    ])

    // Over: Office typed 82.00 €; "Take from Clothing" takes the 2.00 € from Clothing.
    d = typePartAmount(d, office.id, 'to', eur(8200))
    r = resolve(d)
    expect(r.split!.notes).toEqual([
      {
        kind: 'gap',
        side: 'to',
        difference: eur(-200),
        text: `Parts are ${fmt(eur(200))} over ${fmt(eur(14000))}`,
      },
    ])
    expect(r.split!.fixes.map((f) => f.label)).toEqual([
      `Take ${fmt(eur(200))} from Office`,
      'Take from Clothing',
    ])
    d = applyGapFix(d, r, r.split!.fixes[1]!)
    r = resolve(d)
    expect(r.blocked).toBeNull()
    expect(toCreate(d, r).input.categories).toEqual([
      categoryPart(clothing.id, eur(5800), eur(5800)),
      categoryPart(office.id, eur(8200), eur(8200)),
    ])
    // A fix is an amount edit: Undo takes it back.
    expect(d.lastEdit).toEqual({ key: clothing.id, side: 'to' })
    expect(resolve(undoLastEdit(d)).split!.parts[0]!.amount.to.value).toEqual(eur(6000))
  })

  it('an edited total keeps the parts and shows the gap', () => {
    const stored = amazonRow()
    let d = typeAmount(draftFromTransaction(stored), 'to', eur(14500))
    let r = resolve(d)
    expect(r.split!.parts.map((p) => p.amount.to)).toEqual([
      { value: eur(6000), typed: true, source: null, resettable: false },
      { value: eur(8000), typed: true, source: null, resettable: false },
    ])
    expect(r.split!.notes).toEqual([
      {
        kind: 'gap',
        side: 'to',
        difference: eur(500),
        text: `Parts are ${fmt(eur(500))} short of ${fmt(eur(14500))}`,
      },
    ])
    // No part was edited last, so the first one leads.
    expect(r.split!.fixes).toEqual([
      { label: `Add ${fmt(eur(500))} to Clothing`, key: clothing.id, side: 'to' },
      { label: 'Add to Office', key: office.id, side: 'to' },
    ])
    const gap = {
      field: 'parts',
      side: 'to',
      reason: `Parts must add up to ${fmt(eur(14500))}`,
    }
    expect(r.blocked).toEqual(gap)
    expect(hasChanges(d, r, stored)).toBe(true)

    // A part added in an edit starts empty and counts as 0: it takes nothing, and the gap stays.
    const withGifts = addPart(d, gifts.id)
    const added = resolve(withGifts)
    const empty = { value: null, typed: true, source: null, resettable: false }
    expect(added.split!.parts[2]!.amount).toEqual({ from: empty, to: empty })
    expect(added.blocked).toEqual(gap)
    expect(added.split!.fixes.map((f) => f.label)).toEqual([
      `Add ${fmt(eur(500))} to Clothing`,
      'Add to Office',
      'Add to Gifts',
    ])
    // Its fix types the whole gap into it.
    const filled = applyGapFix(withGifts, added, added.split!.fixes[2]!)
    expect(toPatch(filled, resolve(filled), stored).patch.categories).toEqual([
      categoryPart(clothing.id, eur(6000), eur(6000)),
      categoryPart(office.id, eur(8000), eur(8000)),
      categoryPart(gifts.id, eur(500), eur(500)),
    ])

    d = applyGapFix(d, r, r.split!.fixes[1]!)
    r = resolve(d)
    expect(toPatch(d, r, stored).patch).toEqual({
      amount__from: eur(14500),
      amount__to: eur(14500),
      categories: [
        categoryPart(clothing.id, eur(6000), eur(6000)),
        categoryPart(office.id, eur(8500), eur(8500)),
      ],
    })
  })

  it("a fee between one currency's sides gives each side its own gap", () => {
    // A saved transfer: 100.00 € from Revolut arriving as 99.50 € in Cash, split.
    const fee = txn({
      id: asUuid('fee-split'),
      account_id__from: id('Revolut'),
      account_id__to: id('Cash'),
      amount__from: eur(10000),
      amount__to: eur(9950),
      categories: [
        categoryPart(clothing.id, eur(6000), eur(5970)),
        categoryPart(office.id, eur(4000), eur(3980)),
      ],
    })
    let d = typeAmount(draftFromTransaction(fee), 'from', eur(10100))
    d = typeAmount(d, 'to', eur(10000))
    expect(resolve(d).split!.notes.map((n) => n.text)).toEqual([
      `Parts are ${fmt(eur(100))} short of ${fmt(eur(10100))}`,
      `Parts are ${fmt(eur(50))} short of ${fmt(eur(10000))}`,
    ])
  })

  it("two currencies show only the edited side's gap, in the currency's decimals", () => {
    // Kaspi (KZT) paying 65.00 GEL, its parts saved at six decimals.
    const kaspi = txn({
      id: asUuid('kaspi-split'),
      categories: [
        categoryPart(groceries.id, money(7812345678, 6, 'KZT'), money(40625000, 6, 'GEL')),
        categoryPart(gifts.id, money(4687654322, 6, 'KZT'), money(24375000, 6, 'GEL')),
      ],
    })
    const d = typeAmount(draftFromTransaction(kaspi), 'to', gel(6700))
    expect(resolve(d).split!.notes).toEqual([
      {
        kind: 'gap',
        side: 'to',
        difference: gel(200),
        text: `Parts are ${fmt(gel(200))} short of ${fmt(gel(6700))}`,
      },
    ])
  })

  it('Split on a saved row keeps its amount, and a part typed over it offers to take it back', () => {
    const stored = reweRow()
    const opened = draftFromTransaction(stored)
    let d = startSplit(opened, resolve(opened))
    // The category holds the whole amount, typed, as saved; nothing derives in an edit.
    expect(d.parts).toEqual([
      { key: groceries.id, categoryId: groceries.id, amount: { from: null, to: eur(8430) } },
    ])
    d = addPart(d, drugstore.id)
    let r = resolve(d)
    expect(r.split!.parts.map((p) => p.amount.to)).toEqual([
      { value: eur(8430), typed: true, source: null, resettable: false },
      { value: null, typed: true, source: null, resettable: false },
    ])
    expect(r.split!.notes).toEqual([])

    d = typePartAmount(d, drugstore.id, 'to', eur(1000))
    r = resolve(d)
    expect(r.split!.parts[0]!.amount.to.value).toEqual(eur(8430))
    expect(r.split!.notes.map((n) => n.text)).toEqual([
      `Parts are ${fmt(eur(1000))} over ${fmt(eur(8430))}`,
    ])
    expect(r.split!.fixes.map((f) => f.label)).toEqual([
      `Take ${fmt(eur(1000))} from Drugstore`,
      'Take from Groceries',
    ])
    d = applyGapFix(d, r, r.split!.fixes[1]!)
    r = resolve(d)
    expect(toPatch(d, r, stored).patch).toEqual({
      categories: [
        categoryPart(groceries.id, eur(7430), eur(7430)),
        categoryPart(drugstore.id, eur(1000), eur(1000)),
      ],
    })
  })

  it('Split moves a derived category into the first part', () => {
    const atRewe = ctx({ matchedPlace: reweAlex.id })
    let d = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(1250),
    )
    let r = resolveDraft(d, atRewe)
    expect(r.category).toMatchObject({
      value: groceries.id,
      typed: false,
      source: "Rewe's default",
    })

    d = startSplit(d, r)
    r = resolveDraft(d, atRewe)
    expect(d.split).toBe(true)
    expect(r.category.value).toBeNull()
    const whole = {
      value: money(12500000, 6, 'EUR'),
      typed: false,
      source: 'what is left',
      resettable: false,
    }
    expect(r.split!.parts).toEqual([
      { key: groceries.id, categoryId: groceries.id, amount: { from: whole, to: whole } },
    ])
    expect(r.blocked).toBeNull()

    // The part is the user's now: another merchant's default does not replace it.
    d = setTag(d, 'merchant', dm.id)
    expect(resolveDraft(d, atRewe).split!.parts.map((p) => p.categoryId)).toEqual([groceries.id])
    // A category already in the split is not added twice.
    expect(addPart(d, groceries.id)).toBe(d)
  })

  it('a split with one part saves as its single category', () => {
    let d = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(1250),
    )
    d = setTag(d, 'category', groceries.id)
    d = startSplit(d, resolve(d))
    let r = resolve(d)
    expect(toCreate(d, r).input.categories).toEqual([
      categoryPart(groceries.id, eur(1250), eur(1250)),
    ])

    // Typed short, the one part shows the gap like any split; a second part takes the rest.
    d = typePartAmount(d, groceries.id, 'to', eur(1000))
    r = resolve(d)
    expect(r.split!.notes.map((n) => n.text)).toEqual([
      `Parts are ${fmt(eur(250))} short of ${fmt(eur(1250))}`,
    ])
    expect(r.split!.fixes.map((f) => f.label)).toEqual([`Add ${fmt(eur(250))} to Groceries`])
    expect(r.blocked).toMatchObject({ field: 'parts', side: 'to' })
    d = addPart(d, drugstore.id)
    r = resolve(d)
    expect(r.blocked).toBeNull()
    expect(toCreate(d, r).input.categories).toEqual([
      categoryPart(groceries.id, eur(1000), eur(1000)),
      categoryPart(drugstore.id, money(2500000, 6, 'EUR'), money(2500000, 6, 'EUR')),
    ])

    // Split on a saved single-category row changes nothing until a part does.
    const stored = reweRow()
    const opened = draftFromTransaction(stored)
    const e = startSplit(opened, resolve(opened))
    const s = resolve(e)
    expect(s.split!.parts.map((p) => p.categoryId)).toEqual([groceries.id])
    expect(hasChanges(e, s, stored)).toBe(false)
    expect(toPatch(e, s, stored)).toEqual({ patch: {}, newTags: [] })
    // Its part typed short is a change that cannot be saved yet, not the saved category.
    const short = typePartAmount(e, groceries.id, 'to', eur(8000))
    expect(hasChanges(short, resolve(short), stored)).toBe(true)
  })

  it('a split with no parts asks for a category', () => {
    let d = splitExpense(eur(14000))
    let r = resolve(d)
    expect(d.split).toBe(true)
    expect(r.split).toEqual({
      parts: [],
      total: { from: eur(14000), to: eur(14000) },
      notes: [],
      fixes: [],
    })
    const pick = { field: 'category', side: null, reason: 'Pick a category to save' }
    expect(r.blocked).toEqual(pick)
    expect(() => toCreate(d, r)).toThrow('Pick a category to save')

    // Removing the only part leaves an empty split, not a single category.
    d = removePart(addPart(d, clothing.id), clothing.id)
    r = resolve(d)
    expect([d.split, d.parts]).toEqual([true, []])
    expect(r.blocked).toEqual(pick)
  })

  it('removing down to one part goes back to a typed single category', () => {
    const atRewe = ctx({ matchedPlace: reweAlex.id })
    let d = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(14000),
    )
    d = startSplit(d, resolveDraft(d, atRewe))
    d = addPart(addPart(d, clothing.id), office.id)
    d = typePartAmount(d, office.id, 'to', eur(8000))
    d = removePart(d, groceries.id)
    expect(d.split).toBe(true)
    d = removePart(d, office.id)
    expect([d.split, d.parts]).toEqual([false, []])
    const r = resolveDraft(d, atRewe)
    expect(r.split).toBeNull()
    // Typed: Rewe's default no longer fills it, and a reset would bring that back.
    expect(r.category).toEqual({ value: clothing.id, typed: true, source: null, resettable: true })
    expect(toCreate(d, r).input.categories).toEqual([
      categoryPart(clothing.id, eur(14000), eur(14000)),
    ])
  })

  it('warns about a negative part and a rate split, one line each', () => {
    const c = ctx({ rate: rate398 })
    let d = setPriceCurrency(setAccount(newDraft('expense', OPENED), 'from', id('Revolut')), 'AMD')
    d = typeAmount(typeAmount(d, 'to', amd(800)), 'from', eur(221))
    d = addPart(addPart(startSplit(d, resolveDraft(d, c)), groceries.id), gifts.id)
    d = typePartAmount(d, gifts.id, 'to', amd(600))
    d = typePartAmount(d, groceries.id, 'from', eur(60))
    d = typePartAmount(addPart(d, tradeIn.id), tradeIn.id, 'to', amd(-100))
    const r = resolveDraft(d, c)
    expect(r.split!.notes).toEqual([
      { kind: 'negative', key: tradeIn.id, text: 'Trade-in is below zero' },
      { kind: 'rates', text: 'Parts no longer share one rate' },
    ])
    expect(r.split!.fixes).toEqual([])
    // Neither blocks Save.
    expect(r.blocked).toBeNull()
  })

  it('Undo last edit puts the amounts back', () => {
    let d = typePartAmount(
      splitExpense(eur(14000), clothing.id, office.id),
      clothing.id,
      'to',
      eur(6000),
    )
    const before = d
    d = typePartAmount(d, office.id, 'to', eur(7800))
    expect(d.lastEdit).toEqual({ key: office.id, side: 'to' })
    expect(d.undo).toEqual({ ...before, undo: null })
    expect(d.undo!.undo).toBeNull()

    // Only the amounts go back: what was typed since stays.
    d = setDescription(d, 'Amazon')
    const undone = undoLastEdit(d)
    expect(table(resolve(undone))).toEqual([
      ['Total', typed(eur(14000)), typed(eur(14000))],
      ['Clothing', typed(eur(6000)), typed(eur(6000))],
      ['Office', derived(eur(8000)), derived(eur(8000))],
    ])
    expect(undone.description).toBe('Amazon')
    expect(undone.lastEdit).toEqual({ key: clothing.id, side: 'to' })
    expect(undone.undo).toBeNull()
    expect(undoLastEdit(undone)).toBe(undone)

    // A total edit, and every reset, is an amount edit too.
    const total = typeAmount(undone, 'to', eur(15000))
    expect(total.lastEdit).toEqual({ key: null, side: 'to' })
    expect(resolve(undoLastEdit(total)).amount.to.value).toEqual(eur(14000))
    expect(resetAmount(total, 'to')).toMatchObject({
      lastEdit: { key: null, side: 'to' },
      undo: { ...total, undo: null },
    })
    expect(resetPartAmount(total, clothing.id, 'to')).toMatchObject({
      lastEdit: { key: clothing.id, side: 'to' },
      undo: { ...total, undo: null },
    })
    // A kind switch moves the amounts to other sides, so it drops the undo.
    expect(switchKind(total, 'income')).toMatchObject({ lastEdit: null, undo: null })

    // hasChanges and toPatch never look at lastEdit or undo.
    const stored = amazonRow()
    const opened = draftFromTransaction(stored)
    const edited = typeAmount(opened, 'to', eur(14500))
    const marked = { ...opened, lastEdit: edited.lastEdit, undo: edited.undo }
    const back = undoLastEdit(edited)
    for (const e of [marked, back]) {
      const r = resolve(e)
      expect(hasChanges(e, r, stored)).toBe(false)
      expect(toPatch(e, r, stored)).toEqual({ patch: {}, newTags: [] })
    }
  })
})
