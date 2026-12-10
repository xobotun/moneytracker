import { describe, it, expect, afterEach } from 'vitest'
import { Database } from '../../db/Database'
import { ALL_MIGRATIONS, runMigrations } from '../../db/migrations'
import { SyncedSettingsRepository } from '../../db/repositories/SyncedSettingsRepository'
import { HOME_ZONE, syncedSettingKey } from '../../db/SyncedSettingKey'
import { exportAllTables, importAllTables } from '../csvCodec'
import { hashDatabase, __resetHashCache } from '../hashDatabase'
import { seedTag } from './helpers'
import {
  at,
  expectConverged,
  minute,
  openPair,
  start,
  T0,
  type BackendKind,
  type Device,
  type World,
} from './devices'

// Review Focus 4 of the plan, "a synced setting on every sync path": the CSV codec
// with awkward values, the database hash, and two seeds racing on either backend.

async function migratedDb(): Promise<Database> {
  const db = new Database()
  await db.init()
  await runMigrations(db, ALL_MIGRATIONS)
  return db
}

describe('synced_settings on the sync paths', () => {
  let dbs: Database[] = []

  afterEach(async () => {
    for (const db of dbs) await db.close()
    dbs = []
    __resetHashCache()
  })

  it('TZ-16.1 a value with a comma, a quote and a newline survives the CSV round trip field for field', async () => {
    const src = await migratedDb()
    const dst = await migratedDb()
    dbs.push(src, dst)
    const awkward = 'He said "a, b"\nand left'
    await new SyncedSettingsRepository(src).set(syncedSettingKey<string>('test.awkward'), awkward)
    await new SyncedSettingsRepository(src).seed(HOME_ZONE, 'Europe/Berlin')

    await importAllTables(dst, await exportAllTables(src))

    const read = (d: Database) =>
      d.exec<Record<string, unknown>>('SELECT * FROM synced_settings ORDER BY id')
    expect((await read(dst)).length).toBe(2)
    expect(await read(dst)).toEqual(await read(src))
    expect(
      await new SyncedSettingsRepository(dst).get(syncedSettingKey<string>('test.awkward')),
    ).toEqual({ value: awkward, seeded: false })
    expect(await hashDatabase(dst)).toBe(await hashDatabase(src))
  })

  it('TZ-16.1 the database hash changes when the home zone changes, and when a seed becomes a pick of the same zone', async () => {
    const db = await migratedDb()
    dbs.push(db)
    const repo = new SyncedSettingsRepository(db)
    const empty = await hashDatabase(db)

    await repo.seed(HOME_ZONE, 'Europe/Berlin')
    const seeded = await hashDatabase(db)
    expect(seeded).not.toBe(empty)

    await repo.set(HOME_ZONE, 'Europe/Berlin') // the seed's zone, now a pick with real stamps
    const picked = await hashDatabase(db)
    expect(picked).not.toBe(seeded)

    await repo.set(HOME_ZONE, 'Asia/Tbilisi')
    const changed = await hashDatabase(db)
    expect(changed).not.toBe(picked)

    await repo.set(HOME_ZONE, 'Asia/Tbilisi') // writes nothing
    expect(await hashDatabase(db)).toBe(changed)
  })

  describe.each<BackendKind>(['memory', 'github'])(
    'two devices, each holding a seed (%s remote)',
    (kind) => {
      let world: World
      let a: Device
      let b: Device

      afterEach(async () => {
        await world.close()
      })

      it.each([
        ['A syncs first', 0],
        ['B syncs first', 1],
      ])(
        'TZ-16.5 two seeds made before the first sync end on one zone, the hashes matching (%s)',
        async (_o, first) => {
          ;[a, b] = (world = await openPair(kind)).devices
          await start(world, (d) =>
            seedTag(d.db, { id: 'shared', name: 'Shared', kind: 'tag', created: T0, updated: T0 }),
          )
          await new SyncedSettingsRepository(a.db).seed(HOME_ZONE, 'Europe/Berlin')
          await new SyncedSettingsRepository(b.db).seed(HOME_ZONE, 'Asia/Tbilisi')
          const order = first === 0 ? [a, b] : [b, a]
          at(minute(1))
          await order[0]!.sync()
          at(minute(2))
          await order[1]!.sync()
          at(minute(3))
          await order[0]!.sync()

          const zoneA = await new SyncedSettingsRepository(a.db).get(HOME_ZONE)
          const zoneB = await new SyncedSettingsRepository(b.db).get(HOME_ZONE)
          expect(zoneA).toEqual(zoneB)
          expect(zoneA!.seeded).toBe(true)
          expect(['Europe/Berlin', 'Asia/Tbilisi']).toContain(zoneA!.value)
          await expectConverged([a, b], minute(4))
        },
      )

      it('TZ-16.1 a pick on one device reaches the other through this remote', async () => {
        ;[a, b] = (world = await openPair(kind)).devices
        await start(world, (d) =>
          seedTag(d.db, { id: 'shared', name: 'Shared', kind: 'tag', created: T0, updated: T0 }),
        )
        at(minute(1))
        await new SyncedSettingsRepository(a.db).set(HOME_ZONE, 'Asia/Tbilisi')
        await a.sync()
        at(minute(2))
        await b.sync()

        expect(await new SyncedSettingsRepository(b.db).get(HOME_ZONE)).toEqual({
          value: 'Asia/Tbilisi',
          seeded: false,
        })
        await expectConverged([a, b], minute(3))
      })
    },
  )
})
