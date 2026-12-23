import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { button, settle, stubBrowser, topmostDialog } from '@/components/tags/__tests__/dom'

// Database repair's panel (MTKR-388, APP-13), in Settings and on the repair screen.

const calls = vi.hoisted(() => ({
  exportRepairFile: vi.fn(async (_which: string) => {}),
  optionalRepairFiles: vi.fn(async () => ({ importFile: false, keptAtUtc: null as string | null })),
  requestLoadAgain: vi.fn(),
  requestStartEmpty: vi.fn(),
  restartApp: vi.fn(),
}))
vi.mock('@/recovery/exportFiles', () => ({
  exportRepairFile: calls.exportRepairFile,
  optionalRepairFiles: calls.optionalRepairFiles,
}))
vi.mock('@/recovery/requestLoadAgain', () => ({
  requestLoadAgain: calls.requestLoadAgain,
  requestStartEmpty: calls.requestStartEmpty,
}))
vi.mock('@/recovery/startMode', () => ({ restartApp: calls.restartApp }))

import DatabaseRepair from '../DatabaseRepair.vue'

let wrapper: VueWrapper | null = null

async function mountIt(props: { providerComplete: boolean; everSynced: boolean }) {
  wrapper = mount(DatabaseRepair, { attachTo: document.body, global: { plugins: [PrimeVue] }, props })
  await settle()
}

const text = () => (document.body.textContent ?? '').replace(/\s+/g, ' ')

beforeEach(() => {
  stubBrowser()
  for (const f of Object.values(calls)) f.mockClear()
  calls.optionalRepairFiles.mockResolvedValue({ importFile: false, keptAtUtc: null })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('Database repair (APP-13)', () => {
  it('APP-13.4 exports the database file, and offers the import\'s file and the kept copy only when this device has them', async () => {
    await mountIt({ providerComplete: true, everSynced: true })
    expect(text()).not.toContain("Export the import's database file")
    expect(text()).not.toContain('Export the kept copy')

    button('Export the database file').click()
    await flushPromises()
    expect(calls.exportRepairFile).toHaveBeenCalledWith('database')

    wrapper!.unmount()
    calls.optionalRepairFiles.mockResolvedValue({
      importFile: true,
      keptAtUtc: '2026-12-02T09:00:00.000Z',
    })
    await mountIt({ providerComplete: true, everSynced: true })
    button("Export the import's database file").click()
    button('Export the kept copy').click()
    await flushPromises()
    expect(calls.exportRepairFile.mock.calls.map((c) => c[0])).toEqual(['database', 'import', 'kept'])
  })

  it('APP-13.4 a failed export says why', async () => {
    calls.exportRepairFile.mockRejectedValueOnce(new Error('There is no database file on this device.'))
    await mountIt({ providerComplete: true, everSynced: true })
    button('Export the database file').click()
    await settle()
    expect(text()).toContain('Could not export the file: There is no database file on this device.')
  })

  it('APP-13.5 Load again asks first, saying unsynced changes will be lost and offering the export, and starts only once confirmed', async () => {
    await mountIt({ providerComplete: true, everSynced: true })

    button('Load again from the remote').click()
    await settle()
    const dialog = topmostDialog()
    expect(dialog?.textContent).toContain('Load your data again from the remote?')
    expect(dialog?.textContent).toContain('Changes made on this device that never synced will be lost.')
    expect(calls.requestLoadAgain).not.toHaveBeenCalled()

    button('Export the database file').click() // the one in the dialog
    await flushPromises()
    expect(calls.exportRepairFile).toHaveBeenCalledWith('database')
    expect(calls.requestLoadAgain).not.toHaveBeenCalled()

    button('Load again').click()
    await settle()
    expect(calls.requestLoadAgain).toHaveBeenCalledOnce()
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it("APP-13.5 the question also says this device's own settings go back to their defaults, and that an earlier kept copy is replaced", async () => {
    await mountIt({ providerComplete: true, everSynced: true })
    button('Load again from the remote').click()
    await settle()
    expect(topmostDialog()?.textContent).toContain('go back to their defaults')
    expect(topmostDialog()?.textContent).not.toContain('kept by an earlier repair')
    button('Cancel').click()
    wrapper!.unmount()

    calls.optionalRepairFiles.mockResolvedValue({
      importFile: false,
      keptAtUtc: '2026-12-02T09:00:00.000Z',
    })
    await mountIt({ providerComplete: true, everSynced: true })
    button('Load again from the remote').click()
    await settle()
    expect(topmostDialog()?.textContent).toContain(
      'the damaged copy kept by an earlier repair is replaced',
    )
  })

  it('APP-13.5 on a device that never synced, the question says everything entered on it will be lost; Cancel starts nothing', async () => {
    await mountIt({ providerComplete: true, everSynced: false })
    button('Load again from the remote').click()
    await settle()
    expect(topmostDialog()?.textContent).toContain(
      'This device has never synced: everything entered on it will be lost.',
    )
    button('Cancel').click()
    await settle()
    expect(calls.requestLoadAgain).not.toHaveBeenCalled()
    expect(calls.restartApp).not.toHaveBeenCalled()
  })

  it('APP-13.5 with no complete sync provider, Load again is not offered and one line says why', async () => {
    await mountIt({ providerComplete: false, everSynced: false })
    expect(() => button('Load again from the remote')).toThrow()
    expect(text()).toContain('Not available: no sync provider is set up on this device.')
  })

  it('APP-13.8 with no complete sync provider, Start with an empty database asks first, saying everything will be gone and offering the export, and starts only once confirmed', async () => {
    await mountIt({ providerComplete: false, everSynced: true })

    button('Start with an empty database').click()
    await settle()
    const dialog = topmostDialog()
    expect(dialog?.textContent).toContain('Start with an empty database?')
    expect(dialog?.textContent).toContain('Everything on this device will be gone')
    button('Export the database file').click() // the one in the dialog
    await flushPromises()
    expect(calls.exportRepairFile).toHaveBeenCalledWith('database')
    expect(calls.requestStartEmpty).not.toHaveBeenCalled()

    button('Start empty').click()
    await settle()
    expect(calls.requestStartEmpty).toHaveBeenCalledOnce()
    expect(calls.requestLoadAgain).not.toHaveBeenCalled()
    expect(calls.restartApp).toHaveBeenCalledOnce()
  })

  it('APP-13.8 with a complete sync provider, Start with an empty database is not offered: Load again is the way', async () => {
    await mountIt({ providerComplete: true, everSynced: true })
    expect(() => button('Start with an empty database')).toThrow()
    button('Load again from the remote')
  })

  it('APP-13.5 a browser that refuses to store the request starts nothing and says so', async () => {
    calls.requestLoadAgain.mockImplementationOnce(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
    })
    await mountIt({ providerComplete: true, everSynced: true })
    button('Load again from the remote').click()
    await settle()
    button('Load again').click()
    await settle()
    expect(calls.restartApp).not.toHaveBeenCalled()
    expect(text()).toContain('Nothing was changed.')
  })
})
