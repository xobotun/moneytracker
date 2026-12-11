import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { Database } from '@/db/Database'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { SyncedSettingsRepository } from '@/db/repositories/SyncedSettingsRepository'
import { HOME_ZONE } from '@/db/SyncedSettingKey'
import { nameBasedId } from '@/db/uuid'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { useTimeSettingsStore } from '../timeSettings'

vi.mock('@/db/init', async () => {
  const { dbInit } = await import('@/components/budgets/__tests__/dbInitMock')
  return dbInit
})

/** Runs `body` with the device set to `zone` (the way the import's harness does), then restores it. */
async function inDeviceZone(zone: string, body: () => Promise<void>): Promise<void> {
  const before = process.env.TZ
  process.env.TZ = zone
  try {
    await body()
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
}

describe('the time settings store', () => {
  let db: Database
  let repo: SyncedSettingsRepository

  beforeEach(async () => {
    db = new Database()
    await db.init()
    await runMigrations(db, ALL_MIGRATIONS)
    repo = new SyncedSettingsRepository(db)
    held.syncedSettings = repo
    setActivePinia(createPinia())
  })

  afterEach(async () => {
    held.syncedSettings = null
    vi.restoreAllMocks()
    await db.close()
  })

  it('TZ-16.2 uses the device zone while nothing is set, and writes nothing', async () => {
    await inDeviceZone('Asia/Tokyo', async () => {
      const store = useTimeSettingsStore()
      await store.hydrate()
      expect(store.homeZone).toBeNull()
      expect(store.effectiveHomeZone).toBe('Asia/Tokyo')
    })
    expect(await db.exec('SELECT * FROM synced_settings')).toEqual([])
  })

  it('TZ-16.2 TZ-11.1 the fallback follows a device zone that changes while no row exists, at the next read', async () => {
    const store = useTimeSettingsStore()
    await store.hydrate()
    await inDeviceZone('America/New_York', async () => {
      expect(store.effectiveHomeZone).toBe('America/New_York')
    })
    await inDeviceZone('Asia/Tokyo', async () => {
      expect(store.effectiveHomeZone).toBe('Asia/Tokyo')
    })
    expect(await db.exec('SELECT * FROM synced_settings')).toEqual([])
  })

  it('TZ-16.2 uses UTC when the device cannot tell its zone (none, or one Intl cannot use), and writes nothing', async () => {
    for (const reported of [undefined, 'Mars/Base']) {
      setActivePinia(createPinia())
      const spy = vi
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone: reported } as Intl.ResolvedDateTimeFormatOptions)
      const store = useTimeSettingsStore()
      await store.hydrate()
      expect(store.effectiveHomeZone).toBe('Etc/UTC')
      spy.mockRestore()
    }
    expect(await db.exec('SELECT * FROM synced_settings')).toEqual([])
  })

  it('TZ-16.1 reads the stored zone on hydrate, and reports a seed', async () => {
    await repo.seed(HOME_ZONE, 'Europe/Berlin')
    const store = useTimeSettingsStore()
    await store.hydrate()
    expect(store.homeZone).toBe('Europe/Berlin')
    expect(store.seeded).toBe(true)
    expect(store.effectiveHomeZone).toBe('Europe/Berlin')
  })

  it('TZ-16.1 TZ-16.5 setHomeZone writes through, then applies; a pick is not a seed', async () => {
    await repo.seed(HOME_ZONE, 'Europe/Berlin')
    const store = useTimeSettingsStore()
    await store.hydrate()
    await store.setHomeZone('Europe/Berlin')
    expect(store.seeded).toBe(false)
    await store.setHomeZone('Asia/Tbilisi')
    expect(store.homeZone).toBe('Asia/Tbilisi')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Asia/Tbilisi', seeded: false })
  })

  it('TZ-16.4 setHomeZone stores the canonical name, not the spelling it was given', async () => {
    const store = useTimeSettingsStore()
    await store.setHomeZone('asia/tokyo')
    expect(store.homeZone).toBe('Asia/Tokyo')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Asia/Tokyo', seeded: false })
    // "UTC+3" from the picker stays as IANA spells it.
    await store.setHomeZone('Etc/GMT-3')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Etc/GMT-3', seeded: false })
  })

  it('TZ-16.4 TXN-10.14 an offset zone is stored as its Etc/GMT name, and one off the hour is refused', async () => {
    const store = useTimeSettingsStore()
    await store.setHomeZone('+05:00')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Etc/GMT-5', seeded: false })
    expect(store.homeZone).toBe('Etc/GMT-5')
    await store.setHomeZone('-03:00')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Etc/GMT+3', seeded: false })
    await store.setHomeZone('+00:00')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'UTC', seeded: false })
    // No whole-hour zone stands for it: refused, nothing changes (a place's zone covers it).
    await expect(store.setHomeZone('+05:30')).rejects.toThrow()
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'UTC', seeded: false })
  })

  it('TZ-16.1 refuses a zone Intl cannot use and changes nothing', async () => {
    const store = useTimeSettingsStore()
    await store.setHomeZone('Asia/Tbilisi')
    await expect(store.setHomeZone('Mars/Base')).rejects.toThrow()
    expect(store.homeZone).toBe('Asia/Tbilisi')
    expect(await repo.get(HOME_ZONE)).toEqual({ value: 'Asia/Tbilisi', seeded: false })
  })

  it('TZ-16.1 takes no null: a set zone cannot be cleared', async () => {
    const store = useTimeSettingsStore()
    await store.setHomeZone('Asia/Tbilisi')
    // @ts-expect-error a zone only: there is no way to clear it
    await expect(store.setHomeZone(null)).rejects.toThrow()
    expect(store.homeZone).toBe('Asia/Tbilisi')
  })

  it('TZ-16.2 ignores a stored value Intl cannot use, with a warning, and leaves the row', async () => {
    for (const value of ['"Mars/Base"', '42']) {
      await db.run('DELETE FROM synced_settings')
      // Written raw, under the id the repository reads.
      await db.run(
        `INSERT INTO synced_settings (id, key, value, created_at_utc, updated_at_utc)
         VALUES (?, 'time.homeZone', ?, '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z')`,
        [nameBasedId('synced_settings', 'time.homeZone'), value],
      )
      const before = await db.exec('SELECT * FROM synced_settings')
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      setActivePinia(createPinia())
      const store = useTimeSettingsStore()
      await inDeviceZone('Asia/Tokyo', async () => {
        await store.hydrate()
        expect(store.homeZone).toBeNull()
        expect(store.effectiveHomeZone).toBe('Asia/Tokyo')
      })
      expect(warn).toHaveBeenCalled()
      expect(await db.exec('SELECT * FROM synced_settings')).toEqual(before)
      warn.mockRestore()
    }
  })
})
