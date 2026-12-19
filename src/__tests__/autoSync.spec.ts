import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installAutoSync, syncAtAppOpen } from '../autoSync'
import { saveLastSyncOutcome } from '../sync/localState'
import { autoSyncBusy, lastSyncedAt, readLastSyncedAgain } from '../sync/syncStatus'

// The app's automatic sync as `startAppWide` installs it (SYNC-13): over the app's database and the
// registered provider. The rules themselves are the scheduler's (autoSyncScheduler.spec.ts).

const app = vi.hoisted(() => {
  const stopWrites = vi.fn()
  return {
    stopWrites,
    db: { onWrite: vi.fn(() => stopWrites) },
    backend: null as unknown,
  }
})
vi.mock('../db/init', () => ({
  getDatabase: () => app.db,
  getSyncBackend: () => app.backend,
}))

describe('installAutoSync', () => {
  let stop: (() => void) | null = null

  beforeEach(() => {
    localStorage.clear()
    readLastSyncedAgain()
    app.db.onWrite.mockClear()
    app.stopWrites.mockClear()
  })

  afterEach(() => {
    stop?.()
    stop = null
  })

  it("SYNC-13.9 hears the app database's writes, and its stop stops hearing them", () => {
    stop = installAutoSync()
    expect(app.db.onWrite).toHaveBeenCalledOnce()
    stop()
    stop = null
    expect(app.stopWrites).toHaveBeenCalledOnce()
  })

  it("SYNC-13.12 another tab's sync, told by its storage write, brings the last sync time up to date", () => {
    stop = installAutoSync()
    expect(lastSyncedAt.value).toBeNull()
    saveLastSyncOutcome({
      atUtc: '2026-12-19T09:00:00.000Z',
      decision: 'upload-local',
      conflicts: 0,
      uploaded: true,
      nameClash: false,
    })

    window.dispatchEvent(new StorageEvent('storage', { key: 'moneytracker.sync.lastSyncOutcome' }))

    expect(lastSyncedAt.value).toBe('2026-12-19T09:00:00.000Z')
  })

  it('SYNC-13.6 with no provider, the sync at the app open runs nothing and leaves the chip free to show', async () => {
    stop = installAutoSync()
    expect(autoSyncBusy.value).toBe(true) // until the sync at the start has had its turn
    syncAtAppOpen()
    await vi.waitFor(() => expect(autoSyncBusy.value).toBe(false))
  })
})
