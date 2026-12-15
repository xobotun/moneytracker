import { describe, it, expect } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { CategoryPart, Transaction } from '@/db/types'
import { ACCOUNTS, id, txn } from '@/components/transactions/__tests__/fixtures'
import { byId, merged, tag } from '@/tags/__tests__/fixtures'
import {
  draftFromInput,
  hasChanges,
  newDraft,
  resolveDraft,
  setAccount,
  setTag,
  switchKind,
  toCreate,
  toPatch,
  typeAmount,
  type DraftContext,
  type TransactionDraft,
} from '../draft'
import {
  addPart,
  clearPartCategory,
  NO_CATEGORY_KEY,
  removePart,
  setPartCategory,
  startSplit,
  typePartAmount,
  undoLastEdit,
} from '../draftSplit'

// A transfer's category is optional (MTKR-291, category-optional design §3, §9): the dialog saves
// one with none as one part with no category; an expense or an income must have one.

const TODAY = '2026-12-14'
const OPENED = localMoment('2026-12-14T14:32:41.250+01:00', 'Europe/Berlin')
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const PICK = { field: 'category', side: null, reason: 'Pick a category to save' }

const savings = tag('Savings')
const fees = tag('Bank fees')
const oldSavings = tag('Old savings', { deleted_at_utc: new Date('2026-12-01T00:00:00.000Z') })
const tagsById = byId(savings, fees, oldSavings)

const ctx: DraftContext = {
  accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
  tagsById,
  details: new Map(),
  listAccountId: null,
  lastAccounts: { from: null, to: null },
  openedAt: OPENED,
  today: TODAY,
  baseCurrency: 'EUR',
  matchedPlace: null,
  journey: null,
  rate: () => null,
}
const resolve = (d: TransactionDraft) => resolveDraft(d, ctx)

const none = (from: MoneyAmount, to: MoneyAmount = from): CategoryPart => ({
  category_id: null,
  amount__from: from,
  amount__to: to,
})
const inCategory = (category: ShortId, from: MoneyAmount, to: MoneyAmount = from) => ({
  category_id: category,
  amount__from: from,
  amount__to: to,
})

/** A new transfer of 200.00 € from Revolut to Cash, nothing else typed. */
function newTransfer(): TransactionDraft {
  const d = setAccount(
    setAccount(newDraft('transfer', OPENED), 'from', id('Revolut')),
    'to',
    id('Cash'),
  )
  return typeAmount(d, 'from', eur(20000))
}

/** A saved transfer from Revolut to Cash with `categories`, 200.00 € unless the parts say more. */
function savedTransfer(
  categories: CategoryPart[],
  from = eur(20000),
  to = eur(20000),
): Transaction {
  return txn({
    id: asUuid('move'),
    account_id__from: id('Revolut'),
    account_id__to: id('Cash'),
    amount__from: from,
    amount__to: to,
    transaction_at: localMoment('2026-12-14T10:00:00.000+01:00', 'Europe/Berlin'),
    categories,
  })
}

/** An ATM withdrawal: 102.00 € paid, 100.00 € arrived with no category, 2.00 € of Bank fees. */
const ATM = savedTransfer(
  [none(eur(10000)), inCategory(fees.id, eur(200), eur(0))],
  eur(10200),
  eur(10000),
)

describe('a transfer with no category in the dialog', () => {
  it('TXN-03.18 a new transfer starts with no category, is not held back for one, and saves one part with no category', () => {
    const d = newTransfer()
    const r = resolve(d)
    expect(r.category).toEqual({ value: null, typed: false, source: null })
    expect(r.blocked).toBeNull()
    expect(toCreate(d, r).input.categories).toEqual([none(eur(20000))])
  })

  it('TXN-03.18 a new transfer with Savings picked saves in Savings', () => {
    const d = setTag(newTransfer(), 'category', savings.id)
    expect(toCreate(d, resolve(d)).input.categories).toEqual([inCategory(savings.id, eur(20000))])
  })

  it('TXN-03.18 a saved transfer with no category opens with none, has no changes, and an edit keeps it', () => {
    const stored = savedTransfer([none(eur(20000))])
    const d = draftFromInput(stored)
    const r = resolve(d)
    expect([d.split, r.category.value, r.blocked]).toEqual([false, null, null])
    expect(hasChanges(d, r, stored)).toBe(false)
    expect(toPatch(d, r, stored).patch).toEqual({})
    // Picking a category writes it over both totals; clearing it again writes none.
    const picked = setTag(d, 'category', savings.id)
    expect(toPatch(picked, resolve(picked), stored).patch.categories).toEqual([
      inCategory(savings.id, eur(20000)),
    ])
    const inSavings = savedTransfer([inCategory(savings.id, eur(20000))])
    const cleared = setTag(draftFromInput(inSavings), 'category', null)
    expect(toPatch(cleared, resolve(cleared), inSavings).patch.categories).toEqual([
      none(eur(20000)),
    ])
  })
})

describe('a kind switch invents no category', () => {
  it.each(['expense', 'income'] as const)(
    'TXN-03.19 a new transfer with no category switched to %s shows none and asks for one',
    (kind) => {
      const d = switchKind(newTransfer(), kind, ctx)
      const r = resolve(d)
      expect(r.category.value).toBeNull()
      expect(r.blocked).toEqual(PICK)
      expect(() => toCreate(d, r)).toThrow('Pick a category to save')
    },
  )

  it('TXN-03.19 a transfer in Savings switched to an expense keeps Savings', () => {
    const d = switchKind(setTag(newTransfer(), 'category', savings.id), 'expense', ctx)
    const r = resolve(d)
    expect([r.category.value, r.blocked]).toEqual([savings.id, null])
  })

  it('TXN-03.19 a saved transfer in a deleted category shows it, switched to an income shows none and asks, and switched back shows it again', () => {
    const stored = savedTransfer([inCategory(oldSavings.id, eur(20000))])
    const d = draftFromInput(stored)
    expect([resolve(d).category.value, resolve(d).blocked]).toEqual([oldSavings.id, null])
    const income = switchKind(d, 'income', ctx)
    expect(resolve(income).category.value).toBeNull()
    expect(resolve(income).blocked).toEqual(PICK)
    // Back on a transfer it shows again; only the account the switch dropped is asked for.
    const back = switchKind(income, 'transfer', ctx)
    expect([resolve(back).category.value, resolve(back).blocked?.field]).toEqual([
      oldSavings.id,
      'account',
    ])
  })
})

describe('a deleted category on an expense', () => {
  /** A saved expense from Revolut of 200.00 € with `categories`. */
  const savedExpense = (categories: CategoryPart[]) =>
    txn({
      id: asUuid('spent'),
      account_id__from: id('Revolut'),
      account_id__to: null,
      amount__from: eur(20000),
      amount__to: eur(20000),
      categories,
    })

  it('TXN-03.19 an expense that already held a category deleted since keeps it (an Undo brought it back), and an income it becomes too', () => {
    const stored = savedExpense([inCategory(oldSavings.id, eur(20000))])
    const d = draftFromInput(stored)
    expect([resolve(d).category.value, resolve(d).blocked]).toEqual([oldSavings.id, null])
    expect(toPatch(d, resolve(d), stored).patch).toEqual({})
    const income = switchKind(d, 'income', ctx)
    expect(resolve(income).category.value).toBe(oldSavings.id)
    // Its split part in that category is no missing category either.
    const split = savedExpense([
      inCategory(savings.id, eur(15000)),
      inCategory(oldSavings.id, eur(5000)),
    ])
    expect(resolve(draftFromInput(split)).blocked).toBeNull()
  })

  it('TXN-03.19 a split transfer whose part\'s category was deleted, switched to an expense, asks for a category', () => {
    const stored = savedTransfer([
      inCategory(savings.id, eur(15000)),
      inCategory(oldSavings.id, eur(5000)),
    ])
    const d = draftFromInput(stored)
    expect(resolve(d).blocked).toBeNull()
    const expense = switchKind(d, 'expense', ctx)
    expect(resolve(expense).blocked).toEqual(PICK)
  })
})

describe('a merged category is no deleted one', () => {
  it('TXN-03.19 an expense whose category was merged into a live one (a sync while the dialog is open) still saves', () => {
    const food = tag('Food')
    const oldFood = merged('Old food', 'Food')
    const c: DraftContext = { ...ctx, tagsById: byId(savings, fees, oldSavings, food, oldFood) }
    const stored = txn({
      id: asUuid('meal'),
      account_id__from: id('Revolut'),
      amount__from: eur(1200),
      amount__to: eur(1200),
      categories: [inCategory(oldFood.id, eur(1200))],
    })
    const r = resolveDraft(draftFromInput(stored), c)
    expect([r.category.value, r.blocked]).toEqual([oldFood.id, null])
  })
})

describe('the "No category" part of a transfer\'s split', () => {
  it('TXN-06.16 an imported ATM withdrawal opens as a split of "No category" and Bank fees, and saves unchanged', () => {
    const d = draftFromInput(ATM)
    expect(d.split).toBe(true)
    expect(d.parts.map((p) => [p.key, p.categoryId])).toEqual([
      [NO_CATEGORY_KEY, null],
      [fees.id, fees.id],
    ])
    const r = resolve(d)
    expect(r.blocked).toBeNull()
    expect(hasChanges(d, r, ATM)).toBe(false)
    expect(toPatch(d, r, ATM).patch).toEqual({})
  })

  it('TXN-06.16 switched to an expense, the split with its "No category" part asks for a category', () => {
    const d = switchKind(draftFromInput(ATM), 'expense', ctx)
    const r = resolve(d)
    expect(r.blocked).toEqual(PICK)
    expect(() => toPatch(d, r, ATM)).toThrow('Pick a category to save')
  })

  it('TXN-06.16 splitting a transfer with no category makes "No category" the first part, which takes what is left', () => {
    let d = newTransfer()
    d = startSplit(d, resolve(d))
    expect(d.parts.map((p) => p.categoryId)).toEqual([null])
    d = typePartAmount(addPart(d, savings.id), savings.id, 'from', eur(5000))
    const r = resolve(d)
    expect(r.blocked).toBeNull()
    expect(toCreate(d, r).input.categories).toEqual([
      none(moneyAmount(150000000, 6, 'EUR')),
      inCategory(savings.id, eur(5000)),
    ])
  })

  it('TXN-06.16 an expense with no category splits into no part, as before', () => {
    let d = switchKind(newTransfer(), 'expense', ctx)
    d = startSplit(d, resolve(d))
    expect([d.split, d.parts]).toEqual([true, []])
    expect(resolve(d).blocked).toEqual(PICK)
  })

  it('TXN-06.16 clearing a part\'s category makes it "No category"; a second one cleared is added to it', () => {
    const stored = savedTransfer([
      inCategory(savings.id, eur(15000)),
      inCategory(fees.id, eur(5000)),
    ])
    let d = clearPartCategory(draftFromInput(stored), savings.id)
    expect(d.parts.map((p) => [p.key, p.categoryId, p.amount.from])).toEqual([
      [NO_CATEGORY_KEY, null, eur(15000)],
      [fees.id, fees.id, eur(5000)],
    ])
    expect(toPatch(d, resolve(d), stored).patch.categories).toEqual([
      none(eur(15000)),
      inCategory(fees.id, eur(5000)),
    ])
    // The second one cleared joins it, side by side: one part with no category, over both totals.
    d = clearPartCategory(d, fees.id)
    expect(d.parts.map((p) => [p.key, p.categoryId, p.amount.from])).toEqual([
      [NO_CATEGORY_KEY, null, eur(20000)],
    ])
    expect(toPatch(d, resolve(d), stored).patch.categories).toEqual([none(eur(20000))])
  })

  it('TXN-06.16 a cleared part joins a derived "No category" part as derived in a new transfer', () => {
    let d = newTransfer()
    d = startSplit(d, resolve(d))
    d = typePartAmount(addPart(d, savings.id), savings.id, 'from', eur(5000))
    d = typePartAmount(addPart(d, fees.id), fees.id, 'from', eur(200))
    d = clearPartCategory(d, savings.id)
    expect(d.parts.map((p) => [p.categoryId, p.amount.from])).toEqual([
      [null, null],
      [fees.id, eur(200)],
    ])
    expect(toCreate(d, resolve(d)).input.categories).toEqual([
      none(moneyAmount(198000000, 6, 'EUR')),
      inCategory(fees.id, eur(200)),
    ])
  })

  it("TXN-06.16 an expense's part keeps its category: clearing does nothing there", () => {
    const d = switchKind(
      draftFromInput(
        savedTransfer([inCategory(savings.id, eur(15000)), inCategory(fees.id, eur(5000))]),
      ),
      'expense',
      ctx,
    )
    expect(clearPartCategory(d, savings.id)).toBe(d)
  })

  it('TXN-06.16 a split left with the "No category" part alone, or with no part, saves with no category', () => {
    const alone = removePart(draftFromInput(ATM), fees.id)
    expect([alone.split, alone.category]).toEqual([false, { value: null }])
    const r = resolve(alone)
    expect(r.blocked).toBeNull()
    expect(toPatch(alone, r, ATM).patch.categories).toEqual([none(eur(10200), eur(10000))])

    let empty = newTransfer()
    empty = removePart(startSplit(empty, resolve(empty)), NO_CATEGORY_KEY)
    expect([empty.split, empty.parts]).toEqual([true, []])
    expect(toCreate(empty, resolve(empty)).input.categories).toEqual([none(eur(20000))])
  })
})

describe('a category picked for a split part with no category', () => {
  it('TXN-06.17 the "No category" part of a transfer takes the category, its amounts and its place kept', () => {
    const d = setPartCategory(draftFromInput(ATM), NO_CATEGORY_KEY, savings.id)
    expect(d.parts.map((p) => [p.key, p.categoryId, p.amount.from])).toEqual([
      [savings.id, savings.id, eur(10000)],
      [fees.id, fees.id, eur(200)],
    ])
    expect(toPatch(d, resolve(d), ATM).patch.categories).toEqual([
      inCategory(savings.id, eur(10000)),
      inCategory(fees.id, eur(200), eur(0)),
    ])
  })

  it('TXN-06.17 on an expense, the part that lacks a category takes it, and Save is no longer refused', () => {
    const d = switchKind(draftFromInput(ATM), 'expense', ctx)
    expect(resolve(d).blocked).toEqual(PICK)
    const picked = setPartCategory(d, NO_CATEGORY_KEY, savings.id)
    expect(picked.parts.map((p) => p.categoryId)).toEqual([savings.id, fees.id])
    expect(resolve(picked).blocked).toBeNull()
  })

  it('TXN-06.17 a category another part has is not taken twice, and nothing changes outside a split', () => {
    const d = draftFromInput(ATM)
    expect(setPartCategory(d, NO_CATEGORY_KEY, fees.id)).toBe(d)
    const single = draftFromInput(savedTransfer([none(eur(20000))]))
    expect(setPartCategory(single, NO_CATEGORY_KEY, savings.id)).toBe(single)
  })

  it('TXN-06.17 the last amount edit can no longer be undone once its part has a category', () => {
    let d = newTransfer()
    d = startSplit(d, resolve(d))
    d = typePartAmount(addPart(d, fees.id), fees.id, 'from', eur(200))
    d = typePartAmount(d, NO_CATEGORY_KEY, 'from', eur(19000))
    expect(d.undo).not.toBeNull()
    d = setPartCategory(d, NO_CATEGORY_KEY, savings.id)
    expect([d.lastEdit, d.undo]).toEqual([null, null])
    expect(undoLastEdit(d)).toBe(d)
    expect(d.parts.map((p) => [p.categoryId, p.amount.from])).toEqual([
      [savings.id, eur(19000)],
      [fees.id, eur(200)],
    ])
  })
})
