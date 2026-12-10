import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { SyncedSettingsRepository } from '../../../db/repositories/SyncedSettingsRepository'
import { HOME_ZONE } from '../../../db/SyncedSettingKey'
import { EPOCH_UTC } from '../../types'
import { seedTag } from '../helpers'
import {
  at,
  expectConverged,
  minute,
  openPair,
  start,
  T0,
  type Device,
  type World,
} from '../devices'

// The home zone is one row both devices write (its id is name-based), merged like
// any row: of two picks the later `updated_at_utc` wins; a seed (the epoch) loses
// to any pick. A set row is never cleared, so no delete-wins case exists here.

describe('synced settings between two devices', () => {
  let world: World
  let a: Device
  let b: Device
  let settingsA: SyncedSettingsRepository
  let settingsB: SyncedSettingsRepository

  beforeEach(async () => {
    ;[a, b] = (world = await openPair()).devices
    settingsA = new SyncedSettingsRepository(a.db)
    settingsB = new SyncedSettingsRepository(b.db)
  })

  afterEach(async () => {
    await world.close()
  })

  /** Something to share, so the devices' first syncs have rows to carry. */
  const shared = (d: Device) =>
    seedTag(d.db, { id: 'shared', name: 'Shared', kind: 'tag', created: T0, updated: T0 })

  const zoneRows = (d: Device) =>
    d.db.exec<Record<string, unknown>>('SELECT * FROM synced_settings')

  it.each([
    ['A syncs first', 0],
    ['B syncs first', 1],
  ])(
    'TZ-16.1 row 3: of two picks made offline, the later one is held by both (%s)',
    async (_order, first) => {
      await start(world, shared)
      at(minute(1))
      await settingsA.set(HOME_ZONE, 'Asia/Tbilisi')
      at(minute(2))
      await settingsB.set(HOME_ZONE, 'America/New_York')
      const order = first === 0 ? [a, b] : [b, a]
      at(minute(3))
      await order[0]!.sync()
      at(minute(4))
      await order[1]!.sync()
      at(minute(5))
      await order[0]!.sync()

      for (const d of [a, b]) {
        expect(await new SyncedSettingsRepository(d.db).get(HOME_ZONE)).toEqual({
          value: 'America/New_York',
          seeded: false,
        })
      }
      await expectConverged([a, b], minute(6))
    },
  )

  it('TZ-16.1 row 10: both set the same zone offline: both hold it with the later stamps, as for any row both changed', async () => {
    await start(world, shared)
    at(minute(1))
    await settingsA.set(HOME_ZONE, 'Asia/Tbilisi')
    at(minute(2))
    await settingsB.set(HOME_ZONE, 'Asia/Tbilisi')
    at(minute(3))
    await a.sync()
    at(minute(4))
    const onB = await b.sync()
    at(minute(5))
    await a.sync()

    // Both changed the row (A's stamp 01, B's 02): a conflict like any other, latest wins.
    expect(onB.conflicts.map((c) => c.resolution)).toEqual(['latest-update-wins'])
    for (const d of [a, b]) {
      expect(await zoneRows(d)).toMatchObject([
        { value: '"Asia/Tbilisi"', updated_at_utc: minute(2), deleted_at_utc: null },
      ])
    }
    await expectConverged([a, b], minute(6))
  })

  it('TZ-16.5 row 18: a pick made offline before a first sync wins over a seed another device wrote later', async () => {
    at('2026-12-10T09:00:00.000Z')
    // B picks at 10:00, before it ever syncs; A's first sync seeded Europe/Berlin at 10:05.
    at('2026-12-10T10:00:00.000Z')
    await settingsB.set(HOME_ZONE, 'Asia/Tbilisi')
    at('2026-12-10T10:05:00.000Z')
    expect(await settingsA.seed(HOME_ZONE, 'Europe/Berlin')).toBe(true)
    expect((await zoneRows(a))[0]).toMatchObject({ updated_at_utc: EPOCH_UTC })
    expect((await a.sync()).decision).toBe('first-sync-upload')
    at('2026-12-10T10:10:00.000Z')
    await b.sync()
    at('2026-12-10T10:15:00.000Z')
    await a.sync()

    for (const d of [a, b]) {
      expect(await new SyncedSettingsRepository(d.db).get(HOME_ZONE)).toEqual({
        value: 'Asia/Tbilisi',
        seeded: false,
      })
    }
    await expectConverged([a, b], '2026-12-10T10:20:00.000Z')
  })
})
