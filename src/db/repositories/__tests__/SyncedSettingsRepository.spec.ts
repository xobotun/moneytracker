import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { Database } from '../../Database'
import { ALL_MIGRATIONS, runMigrations } from '../../migrations'
import { SyncedSettingsRepository } from '../SyncedSettingsRepository'
import { HOME_ZONE, syncedSettingKey } from '../../SyncedSettingKey'
import { nameBasedId } from '../../uuid'
import { EPOCH_UTC } from '../../../sync/types'

describe('SyncedSettingsRepository', () => {
  let db: Database
  let repo: SyncedSettingsRepository

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    repo = new SyncedSettingsRepository(db)
  })

  afterEach(async () => {
    vi.useRealTimers()
    await db.close()
  })

  const rows = () => db.exec<Record<string, unknown>>('SELECT * FROM synced_settings')

  it('TZ-16.1 gives null while no row exists', async () => {
    expect(await repo.get(HOME_ZONE)).toBeNull()
  })

  it('TZ-16.1 TZ-16.2 writes one row under a name-based id, and a second set of the same zone writes nothing', async () => {
    await repo.set(HOME_ZONE, 'Asia/Tbilisi')
    const first = await rows()
    expect(first).toEqual([
      {
        id: nameBasedId('synced_settings', 'time.homeZone'),
        key: 'time.homeZone',
        value: '"Asia/Tbilisi"',
        created_at_utc: '2026-12-10T10:00:00.000Z',
        updated_at_utc: '2026-12-10T10:00:00.000Z',
        deleted_at_utc: null,
      },
    ])
    vi.setSystemTime(new Date('2026-12-10T11:00:00.000Z'))
    await repo.set(HOME_ZONE, 'Asia/Tbilisi')
    expect(await rows()).toEqual(first)
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Asia/Tbilisi', seeded: false })
  })

  it('TZ-16.1 changing the zone stamps the update and keeps the creation stamp', async () => {
    await repo.set(HOME_ZONE, 'Asia/Tbilisi')
    vi.setSystemTime(new Date('2026-12-10T11:00:00.000Z'))
    await repo.set(HOME_ZONE, 'America/New_York')
    expect(await rows()).toMatchObject([
      {
        value: '"America/New_York"',
        created_at_utc: '2026-12-10T10:00:00.000Z',
        updated_at_utc: '2026-12-10T11:00:00.000Z',
        deleted_at_utc: null,
      },
    ])
  })

  it('TZ-16.1 has no way to clear a set row', () => {
    const methods = Object.getOwnPropertyNames(SyncedSettingsRepository.prototype)
    expect(methods.sort()).toEqual(['constructor', 'get', 'seed', 'set'])
  })

  it('TZ-16.5 seed writes only when no row exists, stamped with the epoch, and get reports it', async () => {
    expect(await repo.seed(HOME_ZONE, 'Europe/Berlin')).toBe(true)
    expect(await rows()).toMatchObject([
      { value: '"Europe/Berlin"', created_at_utc: EPOCH_UTC, updated_at_utc: EPOCH_UTC },
    ])
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Europe/Berlin', seeded: true })
    expect(await repo.seed(HOME_ZONE, 'Asia/Tokyo')).toBe(false)
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Europe/Berlin', seeded: true })
  })

  it('TZ-16.5 seed leaves a picked zone alone', async () => {
    await repo.set(HOME_ZONE, 'Asia/Tbilisi')
    expect(await repo.seed(HOME_ZONE, 'Europe/Berlin')).toBe(false)
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Asia/Tbilisi', seeded: false })
  })

  it('TZ-16.5 picking the zone a seed holds writes it as a pick, with real stamps', async () => {
    await repo.seed(HOME_ZONE, 'Europe/Berlin')
    await repo.set(HOME_ZONE, 'Europe/Berlin')
    expect(await rows()).toMatchObject([
      {
        value: '"Europe/Berlin"',
        created_at_utc: '2026-12-10T10:00:00.000Z',
        updated_at_utc: '2026-12-10T10:00:00.000Z',
      },
    ])
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Europe/Berlin', seeded: false })
  })

  it('TZ-16.1 keeps one row per key', async () => {
    const other = syncedSettingKey<number>('test.other')
    await repo.set(HOME_ZONE, 'Asia/Tbilisi')
    await repo.set(other, 7)
    expect(await rows()).toHaveLength(2)
    expect(await repo.get(other)).toEqual({ value: 7, seeded: false })
  })
})
