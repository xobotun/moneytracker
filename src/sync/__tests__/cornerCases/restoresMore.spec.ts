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
  settle,
  start,
  type Device,
  type World,
} from '../devices'
import { openAccount, part, usd } from './fixtures'

// More of the restores of ACCT-11.6 and TAGS-07.7 (ruling B2), across two
// devices: a rename racing a delete, every kind in both sync orders, an
// account only a correction uses, a restore deleted again by the device that
// restored it, and the same on devices with no sync base (the cutoff).

type Kind = 'account' | 'merchant' | 'place' | 'journey'
const TAG_KIND = { merchant: 'merchant', place: 'location', journey: 'journey' } as const

const justAfter = (iso: string) => new Date(Date.parse(iso) + 1).toISOString()

interface Shared {
  thing: ShortId
  wallet: ShortId
  misc: ShortId
}

async function seedShared(d: Device, kind: Kind, n = ''): Promise<Shared> {
  const misc = (await d.tags.create({ kind: 'category', name: `Misc${n}` })).id
  const wallet = await openAccount(d, `Wallet${n}`)
  const thing =
    kind === 'account'
      ? await openAccount(d, `Cash AMD${n}`)
      : (await d.tags.create({ kind: TAG_KIND[kind], name: `Thing${n}` })).id
  return { thing, wallet, misc }
}

/** A row that uses the thing: an expense from it (account) or on the wallet with it. */
async function useThing(d: Device, kind: Kind, s: Shared): Promise<UUID> {
  const amount = usd(500)
  const created = await d.transactions.create({
    account_id__from: kind === 'account' ? s.thing : s.wallet,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: localMoment('2026-05-01T09:00:00.000+00:00', 'UTC'),
    date_override: null,
    tags: [],
    categories: [part(s.misc, 500)],
    merchant_id: kind === 'merchant' ? s.thing : null,
    location_lat: null,
    location_lon: null,
    location_id: kind === 'place' ? s.thing : null,
    journey_id: kind === 'journey' ? s.thing : null,
  })
  return created.id
}

const deleteThing = (d: Device, kind: Kind, s: Shared) =>
  kind === 'account' ? d.accounts.softDelete(s.thing) : d.tags.softDelete(s.thing)

const renameThing = (d: Device, kind: Kind, s: Shared, name: string) =>
  kind === 'account' ? d.accounts.update(s.thing, { name }) : d.tags.update(s.thing, { name })

const table = (kind: Kind) => (kind === 'account' ? 'accounts' : 'tags')

const row = async (d: Device, tableName: string, id: string) =>
  (await d.db.exec(`SELECT * FROM ${tableName} WHERE id = ?`, [id]))[0]!

const notes = (o: SyncOutcome, resolution: string) =>
  o.conflicts.filter((c) => c.resolution === resolution).map((c) => [c.table, c.primaryKey])

/** Both devices lose their sync base, as after an update from a version without it. */
async function dropBases(...devices: Device[]) {
  for (const d of devices) {
    await d.db.run('DELETE FROM sync_base')
    await d.db.run('DELETE FROM sync_base_info')
  }
}

describe('more restores after a sync', () => {
  let world: World
  afterEach(async () => {
    await world.close()
  })

  // The four scenarios run for each kind. Each test's title is a literal that
  // starts with its rule IDs, so the coverage report and the gate's behaviour
  // step read it.

  async function restoredInEitherOrder(kind: Kind, first: 'A' | 'B') {
    const [a, b] = (world = await openPair()).devices
    let s!: Shared
    await start(world, async (d) => {
      s = await seedShared(d, kind)
    })
    at(minute(1))
    await deleteThing(a, kind, s)
    at(minute(2))
    await useThing(b, kind, s)
    const [x, y] = first === 'A' ? [a, b] : [b, a]
    at(minute(3))
    const onX = await x.sync()
    at(minute(4))
    const onY = await y.sync()
    at(minute(5))
    const onX2 = await x.sync()

    await expectConverged([a, b], minute(6))
    expect(notes(onX, 'delete-undone')).toEqual([])
    expect(notes(onY, 'delete-undone')).toEqual([[table(kind), s.thing]])
    expect(notes(onX2, 'delete-undone')).toEqual([])
    const rowA = await row(a, table(kind), s.thing)
    expect(rowA).toMatchObject({ deleted_at_utc: null, updated_at_utc: justAfter(minute(1)) })
    expect(rowA).toEqual(await row(b, table(kind), s.thing))
  }

  async function renamedAndRestored(kind: Kind, first: 'A' | 'B') {
    const [a, b] = (world = await openPair()).devices
    let s!: Shared
    await start(world, async (d) => {
      s = await seedShared(d, kind)
    })
    at(minute(1))
    await deleteThing(a, kind, s)
    at(minute(2))
    await renameThing(b, kind, s, 'Renamed on B')
    await useThing(b, kind, s)
    const [x, y] = first === 'A' ? [a, b] : [b, a]
    at(minute(3))
    const onX = await x.sync()
    at(minute(4))
    const onY = await y.sync()
    at(minute(5))
    const onX2 = await x.sync()

    await expectConverged([a, b], minute(6))
    // Both sides changed the row, so the merge lets the delete win (SYNC-02.x),
    // and the repair brings it back, in the same merge of the device that syncs second.
    expect(notes(onX, 'delete-undone')).toEqual([])
    expect(notes(onY, 'delete-wins')).toEqual([[table(kind), s.thing]])
    expect(notes(onY, 'delete-undone')).toEqual([[table(kind), s.thing]])
    expect(notes(onX2, 'delete-undone')).toEqual([])
    for (const d of [a, b]) {
      expect(await row(d, table(kind), s.thing)).toMatchObject({
        name: 'Renamed on B',
        deleted_at_utc: null,
      })
    }
    expect(await row(a, table(kind), s.thing)).toEqual(await row(b, table(kind), s.thing))
  }

  async function deletedAgainInView(kind: Kind) {
    const [a, b] = (world = await openPair()).devices
    let s!: Shared
    await start(world, async (d) => {
      s = await seedShared(d, kind)
    })
    at(minute(1))
    await deleteThing(a, kind, s)
    at(minute(2))
    const used: UUID = await useThing(b, kind, s)
    at(minute(3))
    await a.sync()
    at(minute(4))
    const onB = await b.sync() // B restores it
    expect(notes(onB, 'delete-undone')).toEqual([[table(kind), s.thing]])
    at(minute(5))
    // B deletes it again; an account needs its row gone first (ACCT-11.2).
    if (kind === 'account') await b.transactions.softDelete(used)
    await deleteThing(b, kind, s)
    at(minute(6))
    const onB2 = await b.sync()
    at(minute(7))
    const onA = await a.sync()
    await settle([a, b], 8)

    expect(notes(onB2, 'delete-undone')).toEqual([])
    expect(notes(onA, 'delete-undone')).toEqual([])
    for (const d of [a, b]) {
      expect((await row(d, table(kind), s.thing)).deleted_at_utc).not.toBeNull()
    }
  }

  async function withoutBase(kind: Kind) {
    const [a, b] = (world = await openPair()).devices
    let s!: Shared
    let t!: Shared
    await start(world, async (d) => {
      s = await seedShared(d, kind)
      t = await seedShared(d, kind, ' 2')
      // t's use is in both devices' view.
      if (kind !== 'account') await useThing(d, kind, t)
    })
    await dropBases(a, b)
    at(minute(1))
    await deleteThing(a, kind, s)
    if (kind !== 'account') await deleteThing(a, kind, t) // in use, with the use in view (TAGS-07.1)
    at(minute(2))
    await useThing(b, kind, s)
    at(minute(3))
    await a.sync()
    at(minute(4))
    const onB = await b.sync()
    await settle([a, b], 5)

    expect(notes(onB, 'delete-undone')).toEqual([[table(kind), s.thing]])
    for (const d of [a, b]) {
      expect((await row(d, table(kind), s.thing)).deleted_at_utc).toBeNull()
      if (kind !== 'account') {
        expect((await row(d, table(kind), t.thing)).deleted_at_utc).not.toBeNull()
      }
    }
  }

  describe('an account', () => {
    it.each(['A', 'B'] as const)(
      'ACCT-11.6 SYNC-07.3 comes back with equal rows and hashes when %s syncs first, reported once, by the device that syncs second',
      (first) => restoredInEitherOrder('account', first),
    )
    it.each(['A', 'B'] as const)(
      'ACCT-11.6 SYNC-07.3 restores a renamed one under its new name when %s syncs first: the delete wins, then the delete is undone, on the same row',
      (first) => renamedAndRestored('account', first),
    )
    it('ACCT-11.6 stays deleted when the device that restored it deletes it again with its use in view, after the next syncs', () =>
      deletedAgainInView('account'))
    it('ACCT-11.6 follows the same rule with no sync base on either device (the cutoff): restored when used unseen', () =>
      withoutBase('account'))
  })

  describe.each(['merchant', 'place', 'journey'] as const)('a %s', (kind) => {
    it.each(['A', 'B'] as const)(
      'TAGS-07.7 SYNC-07.3 comes back with equal rows and hashes when %s syncs first, reported once, by the device that syncs second',
      (first) => restoredInEitherOrder(kind, first),
    )
    it.each(['A', 'B'] as const)(
      'TAGS-07.7 SYNC-07.3 restores a renamed one under its new name when %s syncs first: the delete wins, then the delete is undone, on the same row',
      (first) => renamedAndRestored(kind, first),
    )
    it('TAGS-07.7 stays deleted when the device that restored it deletes it again with its use in view, after the next syncs', () =>
      deletedAgainInView(kind))
    it('TAGS-07.7 follows the same rule with no sync base on either device (the cutoff): restored when used unseen, kept when every use was in view', () =>
      withoutBase(kind))
  })

  it('ACCT-11.6 restores an account that only a live balance correction on B uses, and rebuilds its cached balance', async () => {
    const [a, b] = (world = await openPair()).devices
    let cash!: ShortId
    await start(world, async (d) => {
      await openAccount(d, 'Wallet')
      cash = await openAccount(d, 'Cash AMD')
    })
    at(minute(1))
    await a.accounts.softDelete(cash)
    at(minute(2))
    await new BalanceCorrectionsRepository(b.db).create({
      account_id: cash,
      balance: usd(25000),
      corrected_at: localMoment('2026-05-02T09:00:00.000+00:00', 'UTC'),
    })
    at(minute(3))
    await a.sync()
    at(minute(4))
    const onB = await b.sync()
    await settle([a, b], 5)

    expect(notes(onB, 'delete-undone')).toEqual([['accounts', cash]])
    for (const d of [a, b]) {
      expect(await row(d, 'accounts', cash)).toMatchObject({
        deleted_at_utc: null,
        balance_value: 25000,
        balance_scale: 2,
      })
    }
  })
})
