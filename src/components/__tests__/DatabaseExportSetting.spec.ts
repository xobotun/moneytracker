import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import type { Database } from '@/db/Database'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { openDatabaseFromBlob } from '@/sync/sqliteBlobCodec'
import DatabaseExportSetting from '../DatabaseExportSetting.vue'

let db: Database | null = null
vi.mock('@/db/init', () => ({
  getDatabase: () => db,
}))

describe('DatabaseExportSetting', () => {
  let blobs: Blob[]
  let names: string[]

  beforeEach(async () => {
    db = await newMigratedDb()
    blobs = []
    names = []
    URL.createObjectURL = (b: Blob | MediaSource) => {
      blobs.push(b as Blob)
      return 'blob:test'
    }
    URL.revokeObjectURL = () => {}
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      names.push(this.download)
    })
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    await db?.close()
  })

  function mountIt() {
    return mount(DatabaseExportSetting, { global: { plugins: [PrimeVue] } })
  }

  async function bytesOfFirstBlob(): Promise<Uint8Array> {
    const reader = new FileReader()
    const done = new Promise<ArrayBuffer>((resolve) => {
      reader.onload = () => resolve(reader.result as ArrayBuffer)
    })
    reader.readAsArrayBuffer(blobs[0]!)
    return new Uint8Array(await done)
  }

  it('CONF-09.1 downloads the app database as a .sqlite file named with the date', async () => {
    await db!.run(
      `INSERT INTO settings (key, value, updated_at_utc) VALUES ('export-probe', 'here', '2026-12-12T00:00:00.000Z')`,
    )
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 12, 12, 0, 0))
    const wrapper = mountIt()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(names).toEqual(['moneytracker-2026-12-12.sqlite'])
    expect(blobs).toHaveLength(1)
    const bytes = await bytesOfFirstBlob()
    expect(new TextDecoder().decode(bytes.slice(0, 15))).toBe('SQLite format 3')
    const copy = await openDatabaseFromBlob(bytes)
    const rows = await copy.exec<{ value: string }>(
      `SELECT value FROM settings WHERE key = 'export-probe'`,
    )
    expect(rows).toEqual([{ value: 'here' }])
    await copy.close()
    wrapper.unmount()
  })

  it('CONF-09.2 changes no row of the database and has no staging tables in the file', async () => {
    const before = db!.mutationCounter
    const wrapper = mountIt()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(db!.mutationCounter).toBe(before)
    const copy = await openDatabaseFromBlob(await bytesOfFirstBlob())
    const tables = await copy.exec<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'staging%'`,
    )
    expect(tables).toEqual([])
    await copy.close()
    wrapper.unmount()
  })

  it('CONF-09.3 shows the reason beside the button and downloads nothing when the export fails', async () => {
    const real = db!
    db = {
      registerVfs: real.registerVfs.bind(real),
      run: async () => {
        throw new Error('disk gone')
      },
    } as unknown as Database
    const wrapper = mountIt()
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Could not export the database: disk gone',
    )
    expect(blobs).toEqual([])
    expect(names).toEqual([])
    db = real
    wrapper.unmount()
  })
})
