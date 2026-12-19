import { describe, it, expect } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount } from '@/db/MoneyAmount'
import { ACCOUNTS, id } from '@/components/transactions/__tests__/fixtures'
import { byId, tag } from '@/tags/__tests__/fixtures'
import {
  newDraft,
  resolveDraft,
  setAccount,
  typeAmount,
  type DraftContext,
  type TransactionDraft,
} from '@/transactions/draft'
import { NO_CATEGORY_KEY, addPart, startSplit, typePartAmount } from '@/transactions/draftSplit'
import { INPUT_IDS, blockedInputId, firstInOrder, partInputId, partPickerId } from '../inputIds'

describe('firstInOrder', () => {
  it('takes the field that comes first in the form, whatever order they were reported in', () => {
    expect(firstInOrder([INPUT_IDS.note, INPUT_IDS.currency, INPUT_IDS.secondAmount])).toBe(
      INPUT_IDS.currency,
    )
    expect(firstInOrder(new Set([INPUT_IDS.secondAmount, INPUT_IDS.amount]))).toBe(INPUT_IDS.amount)
  })

  it('puts an id it does not know last, and has nothing for none', () => {
    expect(firstInOrder(['transaction-later-field', INPUT_IDS.tags])).toBe(INPUT_IDS.tags)
    expect(firstInOrder(['transaction-later-field'])).toBe('transaction-later-field')
    expect(firstInOrder([])).toBeUndefined()
  })

  it("puts a split part's amounts where the category is, in the order reported", () => {
    const office = partInputId('Office')
    const clothing = partInputId('Clothing', true)
    expect(firstInOrder([INPUT_IDS.place, office, INPUT_IDS.secondAmount])).toBe(
      INPUT_IDS.secondAmount,
    )
    expect(firstInOrder([INPUT_IDS.place, office])).toBe(office)
    expect(firstInOrder([clothing, office])).toBe(clothing)
  })
})

describe('blockedInputId', () => {
  const OPENED = localMoment('2026-11-01T14:32:00.000+01:00', 'Europe/Berlin')
  const clothing = tag('Clothing')
  const office = tag('Office')
  const ctx: DraftContext = {
    accountsById: new Map(ACCOUNTS.map((a) => [a.id, a])),
    tagsById: byId(clothing, office),
    details: new Map(),
    listAccountId: null,
    lastAccounts: { from: null, to: null },
    openedAt: OPENED,
    today: '2026-11-01',
    baseCurrency: 'EUR',
    matchedPlace: null,
    journey: null,
    rate: () => null,
  }
  const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
  const blockOf = (d: TransactionDraft) => {
    const r = resolveDraft(d, ctx)
    return blockedInputId(d.kind, r.blocked!, r.split)
  }

  /** Amazon from Revolut, 140.00 € split over Clothing and Office. */
  function amazon(): TransactionDraft {
    let d = typeAmount(
      setAccount(newDraft('expense', OPENED), 'from', id('Revolut')),
      'to',
      eur(14000),
    )
    d = startSplit(d, resolveDraft(d, ctx))
    return addPart(addPart(d, clothing.id), office.id)
  }

  it('a gap goes to the amount of the part edited last', () => {
    let d = typePartAmount(amazon(), office.id, 'to', eur(7800))
    d = typePartAmount(d, clothing.id, 'to', eur(6000))
    expect(blockOf(d)).toBe(partInputId(clothing.id))
    expect(blockOf(typePartAmount(d, office.id, 'to', eur(7900)))).toBe(partInputId(office.id))
  })

  it('a gap after a total changed goes to the first part', () => {
    let d = typePartAmount(amazon(), office.id, 'to', eur(8000))
    d = typePartAmount(d, clothing.id, 'to', eur(6000))
    d = typeAmount(d, 'to', eur(14500))
    expect(blockOf(d)).toBe(partInputId(clothing.id))
  })

  it("a split with no category goes to Add a category, at the category's place", () => {
    const d = startSplit(
      newDraft('expense', OPENED),
      resolveDraft(newDraft('expense', OPENED), ctx),
    )
    const empty = typeAmount(setAccount(d, 'from', id('Revolut')), 'to', eur(1250))
    expect(blockOf(empty)).toBe(INPUT_IDS.category)
  })

  it("TXN-06.20 a split part with no category is asked for at that part's own picker", () => {
    const d = amazon()
    const bare: TransactionDraft = {
      ...d,
      parts: d.parts.map((p) =>
        p.categoryId === office.id ? { ...p, key: NO_CATEGORY_KEY, categoryId: null } : p,
      ),
    }
    expect(resolveDraft(bare, ctx).blocked?.field).toBe('category')
    expect(blockOf(bare)).toBe(partPickerId(NO_CATEGORY_KEY))
  })
})
