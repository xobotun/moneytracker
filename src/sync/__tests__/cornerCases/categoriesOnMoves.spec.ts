import { describe, it, expect, afterEach } from 'vitest'
import type { ShortId } from '../../../db/shortId'
import type { UUID } from '../../../db/uuid'
import type { SyncOutcome } from '../../types'
import { localMoment } from '../../../db/LocalMoment'
import { BalanceCorrectionsRepository } from '../../../db/repositories/BalanceCorrectionsRepository'
import {
  at,
  expectConverged,
  minute,
  openPair,
  start,
  type BackendKind,
  type Device,
  type World,
} from '../devices'
import {
  expectTagInvariants,
  expectTransactionInvariants,
  openAccount,
  part,
  partsOf,
  record,
  tagRow,
  usd,
} from './fixtures'

/** The tag and transaction invariants (`expectSound` less the balances, which a correction sets). */
async function expectSound(devices: Device[]): Promise<void> {
  for (const device of devices) {
    await expectTagInvariants(device)
    await expectTransactionInvariants(device)
  }
}

// SYNC-07.10 (MTKR-291, category-optional design §7): a category that only
// transfers or corrections use may be deleted, and they keep it, hidden
// (TAGS-07.4). After a sync it stays deleted when the deleting device had
// those uses in view, and comes back for a use another device made, offline,
// unseen by it — as a merchant does (TAGS-07.7, ruling B2). A category a live
// expense or income uses comes back whatever the deleting device saw
// (SYNC-07.3): an expense or an income needs one.

/** One millisecond after `iso`: the stamp of a restore of a row deleted at `iso`. */
const justAfter = (iso: string) => new Date(Date.parse(iso) + 1).toISOString()

/** The `delete-undone` conflicts of a sync, as [table, key, winner]. */
const restoresIn = (outcome: SyncOutcome) =>
  outcome.conflicts
    .filter((c) => c.resolution === 'delete-undone')
    .map((c) => [c.table, c.primaryKey, c.winner])

/** A correction of `account` to 123.79 $ labelled `category`. */
async function correct(device: Device, account: ShortId, category: ShortId): Promise<UUID> {
  const made = await new BalanceCorrectionsRepository(device.db).create({
    account_id: account,
    balance: usd(12379),
    corrected_at: localMoment('2026-05-02T09:00:00.000+00:00', 'UTC'),
    category_id: category,
  })
  return made.id
}

const correctionCategory = async (device: Device, id: UUID) =>
  (await new BalanceCorrectionsRepository(device.db).findById(id))!.category_id

describe('a category only transfers or corrections use, deleted on one device (SYNC-07.10)', () => {
  let world: World

  afterEach(async () => {
    await world.close()
  })

  /** Wallet and Bank, the category Savings on 3 transfers and Cash differences on a correction, all synced. */
  async function seeded(kind: BackendKind = 'memory') {
    const [a, b] = (world = await openPair(kind)).devices
    let savings!: ShortId, diffs!: ShortId, wallet!: ShortId, bank!: ShortId
    const moves: UUID[] = []
    let counted!: UUID
    await start(world, async (d) => {
      savings = (await d.tags.create({ kind: 'category', name: 'Savings' })).id
      diffs = (await d.tags.create({ kind: 'category', name: 'Cash differences' })).id
      wallet = await openAccount(d, 'Wallet')
      bank = await openAccount(d, 'Bank')
      for (const cents of [1000, 2000, 3000]) {
        moves.push(await record(d, { from: wallet, to: bank, parts: [part(savings, cents)] }))
      }
      counted = await correct(d, wallet, diffs)
    })
    return { a, b, savings, diffs, wallet, bank, moves, counted }
  }

  it('SYNC-07.10 TAGS-07.4 keeps a category deleted with its transfers and its correction in view: deleted on both, hidden on them, no conflict', async () => {
    const { a, b, savings, diffs, moves, counted } = await seeded()
    at(minute(1))
    await a.tags.softDelete(savings)
    await a.tags.softDelete(diffs)
    at(minute(2))
    const onA = await a.sync()
    at(minute(3))
    const onB = await b.sync()
    at(minute(4))
    const onA2 = await a.sync()

    await expectConverged([a, b], minute(5))
    await expectSound([a, b])
    expect([...onA.conflicts, ...onB.conflicts, ...onA2.conflicts]).toEqual([])
    for (const d of [a, b]) {
      expect(await tagRow(d, savings)).toMatchObject({ deleted_at_utc: minute(1) })
      expect(await tagRow(d, diffs)).toMatchObject({ deleted_at_utc: minute(1) })
      for (const t of moves) expect((await partsOf(d, t))[0]![0]).toBe(savings)
      expect(await correctionCategory(d, counted)).toBe(diffs)
    }
  })

  it('SYNC-07.10 keeps it deleted when the other device edited a transfer the deleting one had in view', async () => {
    const { a, b, savings, moves } = await seeded()
    at(minute(1))
    await a.tags.softDelete(savings)
    at(minute(2))
    await b.transactions.update(moves[0]!, { description__user: 'Monthly savings' })
    at(minute(3))
    const onA = await a.sync()
    at(minute(4))
    const onB = await b.sync()
    at(minute(5))
    const onA2 = await a.sync()

    await expectConverged([a, b], minute(6))
    expect([...restoresIn(onA), ...restoresIn(onB), ...restoresIn(onA2)]).toEqual([])
    for (const d of [a, b]) {
      expect(await tagRow(d, savings)).toMatchObject({ deleted_at_utc: minute(1) })
      expect((await d.transactions.findById(moves[0]!))!.description__user).toBe('Monthly savings')
    }
  })

  it.each(['A', 'B'] as const)(
    'SYNC-07.10 restores a category deleted on A when B, offline, files a new transfer under it; %s syncs first; reported once, by the merge that restores it',
    async (first) => {
      const { a, b, savings, wallet, bank } = await seeded()
      at(minute(1))
      await a.tags.softDelete(savings)
      at(minute(2))
      const added = await record(b, { from: bank, to: wallet, parts: [part(savings, 500)] })
      const [one, two] = first === 'A' ? [a, b] : [b, a]
      at(minute(3))
      const onOne = await one.sync()
      at(minute(4))
      const onTwo = await two.sync()
      at(minute(5))
      const onOne2 = await one.sync()

      await expectConverged([a, b], minute(6))
      await expectSound([a, b])
      // The merge that brings the delete and the new transfer together reports it: B's when A
      // synced its delete first, else A's, whose own row is the tombstone ('remote' is live).
      expect(restoresIn(onOne)).toEqual([])
      expect(restoresIn(onTwo)).toEqual([['tags', savings, first === 'A' ? 'local' : 'remote']])
      expect(restoresIn(onOne2)).toEqual([])
      for (const d of [a, b]) {
        expect(await tagRow(d, savings)).toMatchObject({
          name: 'Savings',
          deleted_at_utc: null,
          updated_at_utc: justAfter(minute(1)),
        })
        expect(await partsOf(d, added)).toEqual([[savings, 500, 2]])
      }
    },
  )

  it.each(['memory', 'github'] as const)(
    'SYNC-07.10 restores a category deleted on A when B, offline, puts it on a new correction, reported once, by B’s merge (%s remote)',
    async (kind) => {
      const { a, b, diffs, bank } = await seeded(kind)
      at(minute(1))
      await a.tags.softDelete(diffs)
      at(minute(2))
      const recount = await correct(b, bank, diffs)
      at(minute(3))
      const onA = await a.sync()
      at(minute(4))
      const onB = await b.sync()
      at(minute(5))
      const onA2 = await a.sync()

      await expectConverged([a, b], minute(6))
      expect(restoresIn(onA)).toEqual([])
      expect(restoresIn(onB)).toEqual([['tags', diffs, 'local']])
      expect(restoresIn(onA2)).toEqual([])
      for (const d of [a, b]) {
        expect(await tagRow(d, diffs)).toMatchObject({
          deleted_at_utc: null,
          updated_at_utc: justAfter(minute(1)),
        })
        expect(await correctionCategory(d, recount)).toBe(diffs)
      }
    },
  )

  it('SYNC-07.10 restores a category when B, offline, moves onto it a transfer A had in view under another category', async () => {
    const { a, b, savings, wallet, bank } = await seeded()
    // A fourth transfer, under "Travel fund", synced to both.
    at(minute(1))
    const travel = (await a.tags.create({ kind: 'category', name: 'Travel fund' })).id
    const trip = await record(a, { from: wallet, to: bank, parts: [part(travel, 4000)] })
    at(minute(2))
    await a.sync()
    at(minute(3))
    await b.sync()
    // A deletes Savings with its 3 transfers in view; B files the trip's transfer under it.
    at(minute(4))
    await a.tags.softDelete(savings)
    at(minute(5))
    await b.transactions.update(trip, { categories: [part(savings, 4000)] })
    at(minute(6))
    const onA = await a.sync()
    at(minute(7))
    const onB = await b.sync()
    at(minute(8))
    const onA2 = await a.sync()

    await expectConverged([a, b], minute(9))
    await expectSound([a, b])
    expect([...restoresIn(onA), ...restoresIn(onB), ...restoresIn(onA2)]).toEqual([
      ['tags', savings, 'local'],
    ])
    for (const d of [a, b]) {
      expect(await tagRow(d, savings)).toMatchObject({
        deleted_at_utc: null,
        updated_at_utc: justAfter(minute(4)),
      })
      expect(await partsOf(d, trip)).toEqual([[savings, 4000, 2]])
    }
  })

  it('SYNC-07.3 SYNC-07.10 restores a category deleted with a transfer in view when the other device turns that transfer into an expense', async () => {
    const { a, b, savings, moves } = await seeded()
    at(minute(1))
    await a.tags.softDelete(savings)
    at(minute(2))
    // On B Savings is live, so the expense may keep it: an expense needs a category.
    await b.transactions.update(moves[0]!, { account_id__to: null })
    at(minute(3))
    const onA = await a.sync()
    at(minute(4))
    const onB = await b.sync()
    at(minute(5))
    const onA2 = await a.sync()

    await expectConverged([a, b], minute(6))
    await expectSound([a, b])
    expect([...restoresIn(onA), ...restoresIn(onB), ...restoresIn(onA2)]).toEqual([
      ['tags', savings, 'local'],
    ])
    for (const d of [a, b]) {
      expect(await tagRow(d, savings)).toMatchObject({ deleted_at_utc: null })
      expect((await d.transactions.findById(moves[0]!))!.account_id__to).toBeNull()
    }
  })
})

describe('a category merged on one device, on a correction of another (TAGS-06.14)', () => {
  let world: World

  afterEach(async () => {
    await world.close()
  })

  it('TAGS-06.14 SYNC-07.2 moves a correction B made offline on the merged category to the target, unstamped', async () => {
    const [a, b] = (world = await openPair()).devices
    let old!: ShortId, target!: ShortId, wallet!: ShortId
    await start(world, async (d) => {
      old = (await d.tags.create({ kind: 'category', name: 'Cash diff.' })).id
      target = (await d.tags.create({ kind: 'category', name: 'Cash differences' })).id
      wallet = await openAccount(d, 'Wallet')
    })
    at(minute(1))
    await a.tags.merge(old, target)
    at(minute(2))
    const counted = await correct(b, wallet, old)
    at(minute(3))
    await a.sync()
    at(minute(4))
    await b.sync()
    at(minute(5))
    await a.sync()

    await expectConverged([a, b], minute(6))
    await expectSound([a, b])
    for (const d of [a, b]) {
      expect(await new BalanceCorrectionsRepository(d.db).findById(counted)).toMatchObject({
        category_id: target,
        updated_at_utc: new Date(minute(2)),
      })
    }
  })
})
