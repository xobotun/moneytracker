import { describe, it, expect, afterEach } from 'vitest'
import type { ShortId } from '../../../db/shortId'
import type { UUID } from '../../../db/uuid'
import type { SyncOutcome } from '../../types'
import { imageIcon } from '../../../icons/types'
import {
  at,
  expectConverged,
  minute,
  openPair,
  openTrio,
  settle,
  start,
  type BackendKind,
  type Device,
  type World,
} from '../devices'
import { openAccount, part, record } from './fixtures'

// A picture nothing uses may be deleted (MTKR-296). Pavel, 2026-12-15:
// "Device B should verify if there are truly no entities use that deleted
// image – and if there are some that use it, then do not apply the deletion.
// Device A will see that the image is still being used, and restore the
// deleted image." and "no prompts about image deletions on the user's side".
// So after every merge a deleted picture that a live owner names comes back
// (`repairImages`), and no picture's delete or restore is counted as a conflict.

const LOGO = {
  mediaType: 'image/webp' as const,
  content: 'UklGRhIAAABXRUJQVlA4TAYAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
  width: 2,
  height: 1,
}

const justAfter = (iso: string) => new Date(Date.parse(iso) + 1).toISOString()

const imageRow = async (d: Device, id: UUID) =>
  (await d.db.exec<{ deleted_at_utc: string | null; updated_at_utc: string }>(
    'SELECT deleted_at_utc, updated_at_utc FROM images WHERE id = ?',
    [id],
  ))[0]!

const accountIcon = async (d: Device, id: ShortId) =>
  (await d.accounts.findById(id))!.icon

/** The conflicts the syncs counted on pictures: there must be none (no prompts). */
const pictureNotes = (outcomes: SyncOutcome[]) =>
  outcomes.flatMap((o) => o.conflicts.filter((c) => c.table === 'images'))

/** Both devices lose their sync base, as after an update from a version without it. */
async function dropBases(...devices: Device[]) {
  for (const d of devices) {
    await d.db.run('DELETE FROM sync_base')
    await d.db.run('DELETE FROM sync_base_info')
  }
}

describe('a picture deleted on one device', () => {
  let world: World
  afterEach(async () => {
    await world.close()
  })

  async function usedOffline(kind: BackendKind, first: 'A' | 'B') {
    const [a, b] = (world = await openPair(kind)).devices
    let logo!: UUID
    let wallet!: ShortId
    await start(world, async (d) => {
      logo = await d.images.put(LOGO)
      wallet = await openAccount(d, 'Wallet')
    })
    at(minute(1))
    // Nothing uses the logo on A, so A may delete it.
    expect(await a.images.deleteUnused(logo)).toBe(true)
    at(minute(2))
    // Meanwhile B, offline, gives it to the wallet: B writes only the account.
    await b.accounts.update(wallet, { icon: imageIcon(logo) })
    const [x, y] = first === 'A' ? [a, b] : [b, a]
    const outcomes: SyncOutcome[] = []
    at(minute(3))
    outcomes.push(await x.sync())
    at(minute(4))
    outcomes.push(await y.sync())
    at(minute(5))
    outcomes.push(await x.sync())

    await expectConverged([a, b], minute(6))
    expect(outcomes.flatMap((o) => o.conflicts)).toEqual([])
    for (const d of [a, b]) {
      expect(await d.images.get(logo), `the logo on ${d.name}`).not.toBeNull()
      expect(await accountIcon(d, wallet)).toEqual(imageIcon(logo))
    }
    // The device whose merge met the delete and the use undid the delete,
    // stamped from the row: a millisecond after the delete.
    const restorer = first === 'A' ? b : a
    expect(await imageRow(restorer, logo)).toEqual({
      deleted_at_utc: null,
      updated_at_utc: justAfter(minute(1)),
    })
  }

  describe.each<BackendKind>(['memory', 'github'])('through the %s backend', (kind) => {
    it.each(['A', 'B'] as const)(
      'TAGS-04.17 comes back on both devices when another device gave it to an account offline, and %s syncs first; no conflict is counted',
      (first) => usedOffline(kind, first),
    )
  })

  it('TAGS-04.17 stays deleted on both devices when nothing uses it, with no conflict', async () => {
    const [a, b] = (world = await openPair()).devices
    let logo!: UUID
    await start(world, async (d) => {
      logo = await d.images.put(LOGO)
    })
    at(minute(1))
    expect(await a.images.deleteUnused(logo)).toBe(true)
    at(minute(2))
    const onA = await a.sync()
    at(minute(3))
    const onB = await b.sync()

    await expectConverged([a, b], minute(4))
    expect([...onA.conflicts, ...onB.conflicts]).toEqual([])
    for (const d of [a, b]) {
      expect(await d.images.get(logo)).toBeNull()
      expect((await imageRow(d, logo)).deleted_at_utc).toBe(minute(1))
    }
  })

  it('TAGS-04.17 deleted on both devices at different times stays deleted, and no conflict is counted', async () => {
    const [a, b] = (world = await openPair()).devices
    let logo!: UUID
    await start(world, async (d) => {
      logo = await d.images.put(LOGO)
    })
    at(minute(1))
    expect(await a.images.deleteUnused(logo)).toBe(true)
    at(minute(2))
    expect(await b.images.deleteUnused(logo)).toBe(true)
    const outcomes: SyncOutcome[] = []
    at(minute(3))
    outcomes.push(await a.sync())
    at(minute(4))
    outcomes.push(await b.sync())
    at(minute(5))
    outcomes.push(await a.sync())

    await expectConverged([a, b], minute(6))
    expect(outcomes.flatMap((o) => o.conflicts)).toEqual([])
    for (const d of [a, b]) expect(await d.images.get(logo)).toBeNull()
  })

  it.each(['A', 'B'] as const)(
    'TAGS-04.17 comes back with a merchant the sync brings back, when %s syncs first: the merchant was deleted with it on A and used on B',
    async (first) => {
      const [a, b] = (world = await openPair()).devices
      let logo!: UUID
      let shop!: ShortId
      let misc!: ShortId
      let wallet!: ShortId
      await start(world, async (d) => {
        logo = await d.images.put(LOGO)
        shop = (await d.tags.create({ kind: 'merchant', name: 'Shop', icon: imageIcon(logo) })).id
        misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
        wallet = await openAccount(d, 'Wallet')
      })
      at(minute(1))
      // A deletes the shop; then nothing live uses its logo, so A deletes that too.
      await a.tags.softDelete(shop)
      expect(await a.images.deleteUnused(logo)).toBe(true)
      at(minute(2))
      // B, offline, buys at the shop: the sync brings the shop back (TAGS-07.7).
      await record(b, { from: wallet, to: null, parts: [part(misc, 500)], merchant: shop })
      const [x, y] = first === 'A' ? [a, b] : [b, a]
      const outcomes: SyncOutcome[] = []
      at(minute(3))
      outcomes.push(await x.sync())
      at(minute(4))
      outcomes.push(await y.sync())
      at(minute(5))
      outcomes.push(await x.sync())

      await expectConverged([a, b], minute(6))
      expect(pictureNotes(outcomes)).toEqual([])
      for (const d of [a, b]) {
        expect((await d.tags.findById(shop))?.icon).toEqual(imageIcon(logo))
        expect(await d.images.get(logo), `the logo on ${d.name}`).not.toBeNull()
      }
    },
  )

  it.each(['A', 'B'] as const)(
    'TAGS-04.17 ACCT-11.6 comes back in the same merge that brings back its account, when %s syncs first: the account was deleted with it on A and used on B',
    async (first) => {
      const [a, b] = (world = await openPair()).devices
      let logo!: UUID
      let card!: ShortId
      let misc!: ShortId
      await start(world, async (d) => {
        logo = await d.images.put(LOGO)
        misc = (await d.tags.create({ kind: 'category', name: 'Misc' })).id
        card = await openAccount(d, 'Card')
        await d.accounts.update(card, { icon: imageIcon(logo) })
      })
      at(minute(1))
      // A deletes the card (it has no rows); then nothing live uses its logo, so A deletes that too.
      await a.accounts.softDelete(card)
      expect(await a.images.deleteUnused(logo)).toBe(true)
      at(minute(2))
      // B, offline, spends from the card: the sync brings the card back (ACCT-11.6).
      await record(b, { from: card, to: null, parts: [part(misc, 500)] })
      const [x, y] = first === 'A' ? [a, b] : [b, a]
      at(minute(3))
      await x.sync()
      at(minute(4))
      const onY = await y.sync()
      // The merge that brought the card back brought its logo back too, not a later one:
      // `repairImages` runs after `repairAccounts`.
      expect(onY.conflicts.map((c) => [c.table, c.resolution])).toEqual([
        ['accounts', 'delete-undone'],
      ])
      expect(await accountIcon(y, card)).toEqual(imageIcon(logo))
      expect(await y.images.get(logo), `the logo on ${y.name} after its merge`).not.toBeNull()
      at(minute(5))
      await x.sync()
      await expectConverged([a, b], minute(6))
      expect(await x.images.get(logo)).not.toBeNull()
    },
  )

  it('TAGS-04.17 comes back when a third device used it after the other two both held the delete', async () => {
    const [a, b, c] = (world = await openTrio()).devices
    let logo!: UUID
    let home!: ShortId
    await start(world, async (d) => {
      logo = await d.images.put(LOGO)
      home = (await d.tags.create({ kind: 'tag', name: 'home' })).id
    })
    at(minute(1))
    expect(await a.images.deleteUnused(logo)).toBe(true)
    at(minute(2))
    await a.sync()
    at(minute(3))
    await b.sync()
    expect(await b.images.get(logo)).toBeNull()
    at(minute(4))
    // C, offline all along, gives the logo to a tag.
    await c.tags.update(home, { icon: imageIcon(logo) })
    at(minute(5))
    const onC = await c.sync()
    await settle([a, b, c], 6)

    expect(onC.conflicts).toEqual([])
    for (const d of [a, b, c]) {
      expect(await d.images.get(logo), `the logo on ${d.name}`).not.toBeNull()
    }
  })

  it('TAGS-04.17 follows the same rule with no sync base on either device (the cutoff)', async () => {
    const [a, b] = (world = await openPair()).devices
    let logo!: UUID
    let wallet!: ShortId
    await start(world, async (d) => {
      logo = await d.images.put(LOGO)
      wallet = await openAccount(d, 'Wallet')
    })
    await dropBases(a, b)
    at(minute(1))
    expect(await a.images.deleteUnused(logo)).toBe(true)
    at(minute(2))
    await b.accounts.update(wallet, { icon: imageIcon(logo) })
    at(minute(3))
    const onA = await a.sync()
    at(minute(4))
    const onB = await b.sync()
    await settle([a, b], 5)

    expect([...onA.conflicts, ...onB.conflicts]).toEqual([])
    for (const d of [a, b]) {
      expect(await d.images.get(logo), `the logo on ${d.name}`).not.toBeNull()
    }
  })

  it('TAGS-04.15 added again after its delete synced, it comes back on the other device too', async () => {
    const [a, b] = (world = await openPair()).devices
    let logo!: UUID
    await start(world, async (d) => {
      logo = await d.images.put(LOGO)
    })
    at(minute(1))
    expect(await a.images.deleteUnused(logo)).toBe(true)
    at(minute(2))
    await a.sync()
    at(minute(3))
    await b.sync()
    expect(await b.images.get(logo)).toBeNull()
    at(minute(4))
    // B uploads the same logo again: the same id, its tombstone revived.
    expect(await b.images.put(LOGO)).toBe(logo)
    at(minute(5))
    const onB = await b.sync()
    at(minute(6))
    const onA = await a.sync()

    await expectConverged([a, b], minute(7))
    expect([...onB.conflicts, ...onA.conflicts]).toEqual([])
    for (const d of [a, b]) {
      expect(await imageRow(d, logo)).toEqual({ deleted_at_utc: null, updated_at_utc: minute(4) })
    }
  })
})
