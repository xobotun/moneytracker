import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '@/db/Database'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { AccountsRepository } from '@/db/repositories/AccountsRepository'
import { BalanceCorrectionsRepository } from '@/db/repositories/BalanceCorrectionsRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { BalanceCorrection } from '@/db/types'
import { primeIcon } from '@/icons/sets'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import {
  correctionDifference,
  isCorrectionRow,
  showsCorrection,
  withCorrections,
  type CorrectionListRow,
  type ListEntry,
} from '../correctionRows'

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

describe('correction rows in the Transactions list', () => {
  let db: Database
  let repo: TransactionsRepository
  let corrections: BalanceCorrectionsRepository
  let cash: ShortId
  let misc: ShortId

  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new TransactionsRepository(db)
    corrections = new BalanceCorrectionsRepository(db)
    cash = (
      await new AccountsRepository(db).create({
        name: 'Cash',
        balance: eur(0),
        tags: [],
        colour: '#336699',
        icon: primeIcon('wallet'),
        grouping_id: null,
      })
    ).id
    misc = (await new TagsRepository(db).create({ kind: 'category', name: 'Misc' })).id
  })
  afterEach(async () => {
    await db.close()
  })

  function spend(local: string, zone = 'Europe/Berlin', overrideDay: string | null = null) {
    const amount = eur(100)
    return repo.create({
      account_id__from: cash,
      account_id__to: null,
      amount__from: amount,
      amount__to: amount,
      transaction_at: localMoment(local, zone),
      date_override:
        overrideDay === null ? null : localMoment(`${overrideDay}T12:00:00.000+01:00`, zone),
      tags: [],
      categories: [{ category_id: misc, amount__from: amount, amount__to: amount }],
      location_lat: null,
      location_lon: null,
      location_id: null,
    })
  }
  const correct = (local: string, cents = 5000, zone = 'Europe/Berlin') =>
    corrections.create({
      account_id: cash,
      balance: eur(cents),
      corrected_at: localMoment(local, zone),
    })
  const row = (c: BalanceCorrection, before: MoneyAmount | null = null): CorrectionListRow => ({
    correction: c,
    day: c.corrected_at.local.slice(0, 10),
    before,
  })
  const idOf = (e: ListEntry) => (isCorrectionRow(e) ? e.correction.id : e.transaction.id)

  it("TZ-10.2 merges them in the statement's order: the account's history turned round", async () => {
    await spend('2026-11-10T09:00:00.000+01:00')
    await correct('2026-11-10T12:00:00.000+01:00')
    await spend('2026-11-10T12:00:00.000+01:00') // the same moment: below the correction
    await correct('2026-11-26T23:00:00.000+01:00')
    await spend('2026-11-27T01:00:00.000+04:00', 'Asia/Tbilisi') // an earlier instant, a later day
    await correct('2026-11-28T08:00:00.000+01:00')
    await correct('2026-11-28T08:00:00.000+01:00') // the same moment: the newer id above
    await spend('2026-11-29T09:00:00.000+01:00')

    const rows = await repo.listPage({
      filter: { accountIds: [cash] },
      order: 'transaction_at',
      limit: 50,
    })
    const merged = withCorrections(
      rows,
      (await corrections.list([cash])).map((c) => row(c)),
      { from: null, to: '2026-12-31' },
      'transaction_at',
    )
    const legs = await repo.accountLegs(cash)
    expect(merged.map(idOf)).toEqual(legs.map((l) => l.id).reverse())
  })

  it('places a correction by its own moment among rows under their date override', async () => {
    const early = await spend('2026-11-01T09:00:00.000+01:00', 'Europe/Berlin', '2026-11-20')
    const plain = await spend('2026-11-15T09:00:00.000+01:00')
    const c = await correct('2026-11-10T09:00:00.000+01:00')
    const rows = await repo.listPage({ filter: {}, order: 'effective', limit: 50 })
    const merged = withCorrections(rows, [row(c)], { from: null, to: '2026-12-31' }, 'effective')
    expect(merged.map(idOf)).toEqual([early.id, plain.id, c.id])
  })

  it('keeps to the span of days given, both ends included', async () => {
    const a = await correct('2026-11-01T09:00:00.000+01:00')
    const b = await correct('2026-11-05T09:00:00.000+01:00')
    const c = await correct('2026-11-09T09:00:00.000+01:00')
    const all = [row(a), row(b), row(c)]
    const span = (from: string | null, to: string) =>
      withCorrections([], all, { from, to }, 'transaction_at').map(idOf)
    expect(span('2026-11-05', '2026-11-09')).toEqual([c.id, b.id])
    expect(span(null, '2026-11-05')).toEqual([b.id, a.id])
    expect(span('2026-11-06', '2026-11-08')).toEqual([])
  })

  it('shows a correction under no category or tag filter, and under a search its note matched', async () => {
    const c = await correct('2026-11-10T12:00:00.000+01:00')
    expect(showsCorrection({}, c)).toBe(true)
    expect(showsCorrection({ accountIds: [cash] }, c)).toBe(true)
    expect(showsCorrection({ tags: { category: [misc] } }, c)).toBe(false)
    expect(showsCorrection({ search: { ids: [], tags: [] } }, c)).toBe(false)
    expect(showsCorrection({ search: { ids: [c.id], tags: [] } }, c)).toBe(true)
    expect(
      showsCorrection({ tags: { category: [misc] }, search: { ids: [c.id], tags: [] } }, c),
    ).toBe(false)
  })

  it('TXLIST-13.10 shows a correction with a category under a filter on only categories that holds it, and under a search on its note or its category', async () => {
    const diffs = (await new TagsRepository(db).create({ kind: 'category', name: 'Cash differences' }))
      .id
    const lisbon = 'lisbon000001' as ShortId
    const c = { ...(await correct('2026-11-10T12:00:00.000+01:00')), category_id: diffs }
    const none = await correct('2026-11-11T12:00:00.000+01:00')

    expect(showsCorrection({ tags: { category: [misc, diffs] } }, c)).toBe(true)
    expect(showsCorrection({ tags: { category: [misc] } }, c)).toBe(false)
    expect(showsCorrection({ tags: { category: [diffs] } }, none)).toBe(false)
    // Any other kind picked hides it, as does the import chip.
    expect(showsCorrection({ tags: { category: [diffs], journey: [lisbon] } }, c)).toBe(false)
    expect(showsCorrection({ tags: { journey: [lisbon] } }, c)).toBe(false)
    expect(showsCorrection({ importedAt: '2026-11-12T10:00:00.000Z' }, c)).toBe(false)
    // A search finds it by its category's name (a category match) or by its note.
    const byName = { ids: [], tags: [{ kind: 'category' as const, ids: [diffs] }] }
    expect(showsCorrection({ search: byName }, c)).toBe(true)
    expect(showsCorrection({ search: byName }, none)).toBe(false)
    expect(
      showsCorrection({ search: { ids: [], tags: [{ kind: 'merchant', ids: [diffs] }] } }, c),
    ).toBe(false)
    expect(showsCorrection({ tags: { category: [diffs] }, search: byName }, c)).toBe(true)
    expect(
      showsCorrection({ tags: { category: [diffs] }, search: { ids: [], tags: [] } }, c),
    ).toBe(false)
  })

  it('ACCT-09.2 works out the difference from the balance before it', async () => {
    const c = await correct('2026-11-10T12:00:00.000+01:00', 12379)
    expect(correctionDifference(row(c, eur(15000)))).toEqual(eur(-2621))
    expect(correctionDifference(row(c, moneyAmount(1, 3, 'EUR')))).toEqual(
      moneyAmount(123789, 3, 'EUR'),
    )
    expect(correctionDifference(row(c, null))).toBeNull()
    expect(correctionDifference(row(c, moneyAmount(100, 2, 'USD')))).toBeNull()
  })
})
