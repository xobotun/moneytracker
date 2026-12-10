import { describe, it, expect, afterEach, vi } from 'vitest'
import type { UUID } from '../../../db/uuid'
import {
  at,
  C,
  expectConverged,
  minute,
  openWorld,
  T0,
  type BackendKind,
  type Device,
  type World,
} from '../devices'
import { openAccount, part, record } from './fixtures'
import type { RemoteState } from '../../types'
import { runSync } from '../../syncOrchestrator'
import { FakeSyncBackend } from '../fakes'
import { newMigratedDb } from '../helpers'
import { TagsRepository } from '../../../db/repositories/TagsRepository'

// Two devices that share one name (SYNC-02.4). The remote carries only the
// name of its last uploader, so a device cannot see a duplicate name up
// front. It uploads over the remote only when the remote is the upload it
// saved itself; any other upload under its name is merged, and the sync says
// so (the name clash).

const KINDS: BackendKind[] = ['memory', 'github']

describe('two devices with one name', () => {
  let world: World

  afterEach(async () => {
    await world.close()
  })

  async function liveIds(device: Device): Promise<UUID[]> {
    return (await device.transactions.list()).map((t) => t.id).sort()
  }

  it.each(KINDS)(
    'SYNC-02.4 two devices with one name merge instead of uploading over each other (%s)',
    async (kind) => {
      world = await openWorld(['Office laptop', 'Office laptop'], kind)
      const [laptop, phone] = world.devices as [Device, Device]

      // The laptop fills the remote.
      at(T0)
      const food = (await laptop.tags.create({ kind: 'category', name: 'Food' })).id
      const cash = await openAccount(laptop, 'Cash')
      const groceries = await record(laptop, { from: cash, to: null, parts: [part(food, 4250)] })
      at(C)
      expect((await laptop.sync()).decision).toBe('first-sync-upload')

      // The phone, given the laptop's name, holds a smaller database of its own.
      at(minute(1))
      const drinks = (await phone.tags.create({ kind: 'category', name: 'Drinks' })).id
      const wallet = await openAccount(phone, 'Wallet')
      const coffee = await record(phone, { from: wallet, to: null, parts: [part(drinks, 350)] })
      at(minute(2))
      expect(await phone.sync()).toMatchObject({ decision: 'merge', nameClash: true })
      expect(await liveIds(phone)).toEqual([groceries, coffee].sort())

      // The laptop records a newer purchase, then syncs over the phone's upload.
      at(minute(3))
      const lunch = await record(laptop, { from: cash, to: null, parts: [part(food, 1200)] })
      at(minute(4))
      expect(await laptop.sync()).toMatchObject({ decision: 'merge', nameClash: true })

      // The laptop's newer rows survive the phone's next sync.
      at(minute(5))
      expect(await phone.sync()).toMatchObject({ decision: 'merge', nameClash: true })
      const all = [groceries, coffee, lunch].sort()
      expect(await liveIds(phone)).toEqual(all)
      expect(await liveIds(laptop)).toEqual(all)
      await expectConverged([laptop, phone], minute(6))
    },
  )

  it.each(KINDS)(
    'SYNC-02.4 SYNC-03.4 a device whose own upload is last uploads again, with no name clash (%s)',
    async (kind) => {
      // The metadata this device saved after its upload reads back unchanged
      // through the backend, so its own upload is never taken for another's.
      world = await openWorld(['Office laptop'], kind)
      const [laptop] = world.devices as [Device]
      at(T0)
      const food = (await laptop.tags.create({ kind: 'category', name: 'Food' })).id
      const cash = await openAccount(laptop, 'Cash')
      await record(laptop, { from: cash, to: null, parts: [part(food, 4250)] })
      at(C)
      expect((await laptop.sync()).decision).toBe('first-sync-upload')

      at(minute(1))
      await record(laptop, { from: cash, to: null, parts: [part(food, 1200)] })
      at(minute(2))
      const outcome = await laptop.sync()

      expect(outcome.decision).toBe('upload-local')
      expect(outcome.nameClash).toBeUndefined()
    },
  )
})

// Cases where no other device has this device's name, yet what the device
// recorded of its last sync does not describe the remote it syncs with. The
// sync merges (harmless) and shows the name-clash note, as design §4.2 row 5
// decides; the provider switch is a known limit of SYNC-02.4: the device keeps
// one last-known state for all remotes (manager's ruling, F5 fix round 1).
describe('SYNC-02.4 a device alone under its name, with a last-known state of another upload', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function lone() {
    let lastKnown: RemoteState | null = null
    return {
      sync: (db: Awaited<ReturnType<typeof newMigratedDb>>, backend: FakeSyncBackend) =>
        runSync(db, {
          backend,
          deviceName: 'Office laptop',
          now: () => new Date(),
          migrate: async () => {},
          loadLastKnown: () => lastKnown,
          saveLastKnown: (state) => {
            lastKnown = state
          },
          sleep: async () => {},
        }),
    }
  }

  it('SYNC-02.4 a provider switched away and back gives one name-clash note, on the first sync back (known limit)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    at(T0)
    const db = await newMigratedDb()
    const tags = new TagsRepository(db)
    const a = new FakeSyncBackend('a')
    const b = new FakeSyncBackend('b')
    const device = lone()
    try {
      await tags.create({ kind: 'category', name: 'Food' })
      at(C)
      expect((await device.sync(db, a)).decision).toBe('first-sync-upload')
      at(minute(1))
      expect((await device.sync(db, b)).decision).toBe('first-sync-upload')

      // Back to the first provider, whose last upload is this device's own.
      at(minute(2))
      await tags.create({ kind: 'category', name: 'Drinks' })
      at(minute(3))
      // What the device knows is its upload to b: a's upload looks foreign.
      expect(await device.sync(db, a)).toMatchObject({ decision: 'merge', nameClash: true })

      // That merge recorded a's upload: the next sync is the device's own again.
      at(minute(4))
      await tags.create({ kind: 'category', name: 'Rent' })
      at(minute(5))
      const next = await device.sync(db, a)
      expect(next.decision).toBe('upload-local')
      expect(next.nameClash).toBeUndefined()
    } finally {
      await db.close()
      await a.close()
      await b.close()
    }
  })

  it('SYNC-02.4 row 5: an upload that landed but whose last-known save failed is merged with the name-clash note', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    at(T0)
    const db = await newMigratedDb()
    const tags = new TagsRepository(db)
    const remote = new FakeSyncBackend()
    const device = lone()
    try {
      await tags.create({ kind: 'category', name: 'Food' })
      at(C)
      expect((await device.sync(db, remote)).decision).toBe('first-sync-upload')

      // The next upload lands, then storage refuses to record it (blocked storage).
      at(minute(1))
      await tags.create({ kind: 'category', name: 'Drinks' })
      at(minute(2))
      let slot: RemoteState | null = null
      const refusing = {
        backend: remote,
        deviceName: 'Office laptop',
        now: () => new Date(),
        migrate: async () => {},
        loadLastKnown: () => slot,
        saveLastKnown: () => {
          throw new DOMException('The operation is insecure.', 'SecurityError')
        },
        sleep: async () => {},
      }
      slot = (await remote.getMetadata()) as RemoteState
      await runSync(db, refusing).catch(() => {})

      // The device syncs once more, with its own upload on the remote.
      at(minute(3))
      await tags.create({ kind: 'category', name: 'Rent' })
      at(minute(4))
      const outcome = await device.sync(db, remote)

      // The remote is not the upload the device recorded: merged, never uploaded over.
      expect(outcome).toMatchObject({ decision: 'merge', uploaded: true, nameClash: true })
    } finally {
      await db.close()
      await remote.close()
    }
  })
})
