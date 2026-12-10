import { describe, it, expect, afterEach } from 'vitest'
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
