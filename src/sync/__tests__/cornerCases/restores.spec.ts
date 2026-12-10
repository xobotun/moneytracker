import { describe, it, expect, afterEach } from 'vitest'
import type { ShortId } from '../../../db/shortId'
import type { UUID } from '../../../db/uuid'
import type { TagKind } from '../../../db/types'
import type { SyncOutcome } from '../../types'
import { localMoment } from '../../../db/LocalMoment'
import { primeIcon } from '@/icons/sets'
import { at, expectConverged, minute, openPair, start, type Device, type World } from '../devices'
import { openAccount, part, usd } from './fixtures'

// "Something deleted on one device but used offline on another" (ACCT-11.6,
// TAGS-07.7, ruling B2): an account, merchant, place or journey comes back
// when the other device used it unseen by the deleting one. A delete made
// with its uses in view stands (TAGS-07.1): the rows keep it, hidden.

/** One millisecond after `iso`: the stamp of a restore of a row deleted at `iso`. */
const justAfter = (iso: string) => new Date(Date.parse(iso) + 1).toISOString()

interface Spend {
  from: ShortId
  category: ShortId
  cents: number
  merchant?: ShortId
  location?: ShortId
  journey?: ShortId
}

/** A USD expense of `cents` from `from`, with the merchant, place or journey given. */
async function spend(device: Device, input: Spend): Promise<UUID> {
  const amount = usd(input.cents)
  const created = await device.transactions.create({
    account_id__from: input.from,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: localMoment('2026-05-01T09:00:00.000+00:00', 'UTC'),
    date_override: null,
    tags: [],
    categories: [part(input.category, input.cents)],
    merchant_id: input.merchant ?? null,
    location_lat: null,
    location_lon: null,
    location_id: input.location ?? null,
    journey_id: input.journey ?? null,
  })
  return created.id
}

/** The `delete-undone` conflicts of a sync, as [table, key, winner]. */
const restoresIn = (outcome: SyncOutcome) =>
  outcome.conflicts
    .filter((c) => c.resolution === 'delete-undone')
    .map((c) => [c.table, c.primaryKey, c.winner])

const row = async (device: Device, table: string, id: string) =>
  (await device.db.exec(`SELECT * FROM ${table} WHERE id = ?`, [id]))[0]!

/** Which transaction column holds a tag of each kind. */
const COLUMN = { merchant: 'merchant', location: 'location', journey: 'journey' } as const
type UsedKind = keyof typeof COLUMN

describe('restores after a sync', () => {
  let world: World

  afterEach(async () => {
    await world.close()
  })

  it('ACCT-11.6 SYNC-07.3 restores an account deleted on A that B, offline, recorded 2 expenses on, reported once, by B’s merge: A, which synced its delete first, sees no note', async () => {
    const [a, b] = (world = await openPair()).devices
    let cash!: ShortId, misc!: ShortId
    await start(world, async (d) => {
      misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
      await openAccount(d, 'Wallet')
      cash = await openAccount(d, 'Cash AMD')
    })
    at(minute(1))
    await a.accounts.softDelete(cash) // unused on A: the store's guard allows it
    at(minute(2))
    await spend(b, { from: cash, category: misc, cents: 1500 })
    await spend(b, { from: cash, category: misc, cents: 2500 })
    at(minute(3))
    const onA = await a.sync()
    at(minute(4))
    const onB = await b.sync()
    at(minute(5))
    const onA2 = await a.sync()

    await expectConverged([a, b], minute(6))
    expect(restoresIn(onA)).toEqual([])
    expect(restoresIn(onB)).toEqual([['accounts', cash, 'local']])
    expect(restoresIn(onA2)).toEqual([])
    for (const d of [a, b]) {
      expect(await row(d, 'accounts', cash)).toMatchObject({
        name: 'Cash AMD',
        deleted_at_utc: null,
        updated_at_utc: justAfter(minute(1)),
        // The two expenses count in its balance: −15.00 − 25.00.
        balance_value: -4000,
        balance_scale: 2,
      })
    }
  })

  it('TAGS-07.7 SYNC-07.3 restores a merchant deleted on A that B, offline, recorded a row with, as a merchant, reported once, by B’s merge', async () => {
    const [a, b] = (world = await openPair()).devices
    let wallet!: ShortId, misc!: ShortId, cafe!: ShortId
    await start(world, async (d) => {
      misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
      wallet = await openAccount(d, 'Wallet')
      cafe = (await d.tags.create({ kind: 'merchant', name: 'Corner Café' })).id
    })
    at(minute(1))
    await a.tags.softDelete(cafe)
    at(minute(2))
    const t = await spend(b, { from: wallet, category: misc, cents: 420, merchant: cafe })
    at(minute(3))
    const onA = await a.sync()
    at(minute(4))
    const onB = await b.sync()
    at(minute(5))
    const onA2 = await a.sync()

    await expectConverged([a, b], minute(6))
    expect(restoresIn(onA)).toEqual([])
    expect(restoresIn(onB)).toEqual([['tags', cafe, 'local']])
    expect(restoresIn(onA2)).toEqual([])
    for (const d of [a, b]) {
      expect(await row(d, 'tags', cafe)).toMatchObject({
        kind: 'merchant',
        name: 'Corner Café',
        deleted_at_utc: null,
        updated_at_utc: justAfter(minute(1)),
      })
      expect(await row(d, 'transactions', t)).toMatchObject({ merchant_id: cafe })
    }
  })

  it.each(['A', 'B'] as const)(
    'ACCT-11.6 TAGS-07.7 SYNC-07.3 gives both devices the same restored rows, with the same stamps, when %s syncs first, reported only by the device whose merge restores them',
    async (first) => {
      const [a, b] = (world = await openPair()).devices
      let cash!: ShortId, misc!: ShortId, cafe!: ShortId
      await start(world, async (d) => {
        misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
        cash = await openAccount(d, 'Cash AMD')
        cafe = (await d.tags.create({ kind: 'merchant', name: 'Corner Café' })).id
      })
      at(minute(1))
      await a.accounts.softDelete(cash)
      await a.tags.softDelete(cafe)
      at(minute(2))
      await spend(b, { from: cash, category: misc, cents: 700, merchant: cafe })
      const [x, y] = first === 'A' ? [a, b] : [b, a]
      at(minute(3))
      const onX = await x.sync()
      at(minute(4))
      const onY = await y.sync()
      at(minute(5))
      const onX2 = await x.sync()

      await expectConverged([a, b], minute(6))
      // The device whose merge met the tombstones and B's row restores them
      // and reports it; the other takes the restored rows without a report.
      // A merging B's upload restores from the remote; B merging A's, from its own rows.
      const winner = first === 'A' ? 'local' : 'remote'
      expect(restoresIn(onX)).toEqual([])
      expect(restoresIn(onY)).toEqual([
        ['tags', cafe, winner],
        ['accounts', cash, winner],
      ])
      expect(restoresIn(onX2)).toEqual([])
      for (const d of [a, b]) {
        expect(await row(d, 'accounts', cash)).toMatchObject({
          deleted_at_utc: null,
          updated_at_utc: justAfter(minute(1)),
        })
        expect(await row(d, 'tags', cafe)).toMatchObject({
          deleted_at_utc: null,
          updated_at_utc: justAfter(minute(1)),
        })
      }
    },
  )

  it.each(['A', 'B'] as const)(
    'ACCT-11.6 SYNC-07.2 restores an account under the tag the deleting device merged its plain tag into, when %s syncs first',
    async (first) => {
      const [a, b] = (world = await openPair()).devices
      let cash!: ShortId, misc!: ShortId, k!: ShortId, l!: ShortId
      await start(world, async (d) => {
        misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
        k = (await d.tags.create({ kind: 'tag', name: 'Pocket' })).id
        l = (await d.tags.create({ kind: 'tag', name: 'Cash' })).id
        cash = (
          await d.accounts.create({
            name: 'Cash AMD',
            balance: usd(0),
            tags: [k],
            colour: '#000000',
            icon: primeIcon('wallet'),
            grouping_id: null,
          })
        ).id
      })
      at(minute(1))
      await a.tags.merge(k, l) // A's Cash AMD now names Cash
      await a.accounts.softDelete(cash)
      at(minute(2))
      await spend(b, { from: cash, category: misc, cents: 700 })
      const [x, y] = first === 'A' ? [a, b] : [b, a]
      at(minute(3))
      await x.sync()
      at(minute(4))
      const onY = await y.sync()
      // The merge that restores it uploads the live tag, never the merged one.
      expect(restoresIn(onY)).toEqual([['accounts', cash, first === 'A' ? 'local' : 'remote']])
      expect(await row(y, 'accounts', cash)).toMatchObject({
        deleted_at_utc: null,
        tags: JSON.stringify([l]),
      })
      at(minute(5))
      await x.sync()

      await expectConverged([a, b], minute(6))
      for (const d of [a, b]) {
        expect(await row(d, 'accounts', cash)).toMatchObject({
          deleted_at_utc: null,
          tags: JSON.stringify([l]),
        })
      }
    },
  )

  it.each([
    ['merchant', 'merchant'],
    ['place', 'location'],
    ['journey', 'journey'],
  ] as const)(
    'TAGS-07.7 keeps a %s deleted on A with its 3 rows in view, on both devices, with no conflict',
    async (_name, kind: UsedKind & TagKind) => {
      const [a, b] = (world = await openPair()).devices
      let it!: ShortId
      const rows: UUID[] = []
      await start(world, async (d) => {
        const misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
        const wallet = await openAccount(d, 'Wallet')
        it = (await d.tags.create({ kind, name: 'Used' })).id
        for (const cents of [100, 200, 300]) {
          rows.push(await spend(d, { from: wallet, category: misc, cents, [COLUMN[kind]]: it }))
        }
      })
      at(minute(1))
      await a.tags.softDelete(it) // allowed while in use: the rows keep it, hidden
      at(minute(2))
      const onA = await a.sync()
      at(minute(3))
      const onB = await b.sync()

      await expectConverged([a, b], minute(4))
      expect(onA.conflicts).toEqual([])
      expect(onB.conflicts).toEqual([])
      const column = `${kind}_id`
      for (const d of [a, b]) {
        expect(await row(d, 'tags', it)).toMatchObject({ deleted_at_utc: minute(1) })
        for (const t of rows) expect((await row(d, 'transactions', t))[column]).toBe(it)
      }
    },
  )

  it('TAGS-07.7 SYNC-07.3 restores a merchant deleted on A with 3 rows in view when B, offline, adds a 4th, reported once, by B’s merge', async () => {
    const [a, b] = (world = await openPair()).devices
    let wallet!: ShortId, misc!: ShortId, cafe!: ShortId
    await start(world, async (d) => {
      misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
      wallet = await openAccount(d, 'Wallet')
      cafe = (await d.tags.create({ kind: 'merchant', name: 'Corner Café' })).id
      for (const cents of [100, 200, 300]) {
        await spend(d, { from: wallet, category: misc, cents, merchant: cafe })
      }
    })
    at(minute(1))
    await a.tags.softDelete(cafe)
    at(minute(2))
    await spend(b, { from: wallet, category: misc, cents: 400, merchant: cafe })
    at(minute(3))
    const onA = await a.sync()
    at(minute(4))
    const onB = await b.sync()
    at(minute(5))
    const onA2 = await a.sync()

    await expectConverged([a, b], minute(6))
    expect([...restoresIn(onA), ...restoresIn(onB), ...restoresIn(onA2)]).toEqual([
      ['tags', cafe, 'local'],
    ])
    for (const d of [a, b]) {
      expect(await row(d, 'tags', cafe)).toMatchObject({ deleted_at_utc: null })
    }
  })
})
