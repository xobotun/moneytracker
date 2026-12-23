import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { button, stubBrowser } from '@/components/tags/__tests__/dom'
import { encodeSharedSetup } from '@/sync/shareApp'
import type { SyncProviderKind } from '@/sync/localState'
import { consoleText as textOf } from '@/test-utils/consoleText'

const scan = vi.hoisted(() => ({
  onText: null as null | ((t: string) => void),
  stop: vi.fn(),
  starts: 0,
  failStart: false,
  picture: null as string | null,
}))
vi.mock('../../sync/qrScan', () => ({
  startCameraScan: (_video: HTMLVideoElement, onText: (t: string) => void) => {
    scan.starts++
    scan.onText = onText
    return {
      stop: scan.stop,
      started: scan.failStart ? Promise.reject(new Error('camera-unavailable')) : Promise.resolve(),
    }
  },
  readCodeFromPicture: async () => scan.picture,
}))

import ScanSetupDialog from '../ScanSetupDialog.vue'
import ConfirmActionDialog from '../ConfirmActionDialog.vue'
import { nextTick } from 'vue'

const TOKEN = 'github_pat_FAKE0123456789'
const SETUP = { repo: 'acme-co/budget-data', branch: 'main', token: TOKEN }
const CODE = encodeSharedSetup(SETUP)
const EMPTY = { repo: '', branch: 'main', token: '' }
const STORED = { repo: 'other-co/other-data', branch: 'dev', token: 'github_pat_OLD' }

type Host = ReturnType<typeof mountIt>

function mountIt(github = EMPTY, active: SyncProviderKind = 'none') {
  const w = mount(ScanSetupDialog, {
    attachTo: document.body,
    global: { plugins: [PrimeVue] },
    props: {
      visible: true,
      github,
      active,
      'onUpdate:visible': (v: boolean) => w.setProps({ visible: v }),
    },
  })
  return w
}

async function open(github = EMPTY, active: SyncProviderKind = 'none'): Promise<Host> {
  const w = mountIt(github, active)
  await flushPromises()
  await nextTick()
  await vi.waitFor(() => expect(scan.starts).toBe(1))
  await flushPromises()
  return w
}

const text = () => document.body.textContent ?? ''

describe('ScanSetupDialog', () => {
  let logs: ReturnType<typeof vi.spyOn>[]

  beforeEach(() => {
    stubBrowser()
    scan.stop.mockReset()
    scan.starts = 0
    scan.onText = null
    scan.failStart = false
    scan.picture = null
    logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    )
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const consoleText = () => textOf(logs)

  it('SYNC-14.3 even with nothing stored, a scanned code is confirmed first, naming its repository and branch and never the token', async () => {
    const w = await open()
    expect(scan.starts).toBe(1)
    scan.onText!(CODE)
    await flushPromises()
    expect(text()).toContain('Connect to this repository?')
    expect(text()).toContain('acme-co/budget-data')
    expect(text()).not.toContain(TOKEN)
    expect(text()).not.toContain('already has GitHub settings')
    expect(w.emitted('apply')).toBeUndefined()
    expect(scan.stop).toHaveBeenCalled()
    button('Cancel').click()
    await flushPromises()
    expect(w.emitted('apply')).toBeUndefined()
  })

  it('SYNC-14.3 with Supabase or S3 active, the confirm says that connecting switches this phone to GitHub', async () => {
    for (const [active, name] of [
      ['supabase', 'Supabase'],
      ['s3', 'S3'],
    ] as const) {
      const w = await open(EMPTY, active)
      scan.starts = 0
      scan.onText!(CODE)
      await flushPromises()
      expect(text()).toContain(`This phone now syncs with ${name}. Connecting switches its sync to GitHub.`)
      w.unmount()
      document.body.innerHTML = ''
    }
    const w = await open(EMPTY, 'none')
    scan.onText!(CODE)
    await flushPromises()
    expect(text()).not.toContain('switches its sync')
    w.unmount()
  })

  it('SYNC-14.3 confirming a scanned code hands it over for saving', async () => {
    const w = await open()
    scan.onText!(CODE)
    await flushPromises()
    button('Connect').click()
    await flushPromises()
    expect(w.emitted('apply')).toEqual([[SETUP]])
    expect(scan.stop).toHaveBeenCalled()
    expect(w.props('visible')).toBe(false)
  })

  it('SYNC-14.2 a foreign code is refused in plain words, changes nothing and the camera keeps looking', async () => {
    const w = await open()
    scan.onText!('https://example.com/menu')
    await flushPromises()
    expect(text()).toContain('This is not a Moneytracker setup code. Nothing was changed.')
    expect(w.emitted('apply')).toBeUndefined()
    expect(scan.stop).not.toHaveBeenCalled()
    scan.onText!(encodeSharedSetup(SETUP).replace(':1:', ':9:'))
    await flushPromises()
    expect(text()).toContain('another version of the app')
    scan.onText!('moneytracker-setup:1:{"repo":"x"}')
    await flushPromises()
    expect(text()).toContain('incomplete or damaged')
    expect(w.emitted('apply')).toBeUndefined()
    expect(text()).not.toContain(TOKEN)
  })

  it('SYNC-14.3 with GitHub settings already stored, nothing is replaced until the user confirms', async () => {
    const w = await open(STORED)
    scan.onText!(CODE)
    await flushPromises()
    expect(text()).toContain('already has GitHub settings')
    expect(text()).not.toContain('github_pat_OLD')
    expect(w.emitted('apply')).toBeUndefined()
    button('Connect').click()
    await flushPromises()
    expect(w.emitted('apply')).toEqual([[SETUP]])
  })

  it('SYNC-14.3 declining the replacement changes nothing', async () => {
    const w = await open(STORED)
    scan.onText!(CODE)
    await flushPromises()
    button('Cancel').click()
    await flushPromises()
    expect(w.emitted('apply')).toBeUndefined()
    // A later confirm has nothing left to apply.
    expect(scan.stop).toHaveBeenCalled()
  })

  it('SYNC-14.3 Close stops the camera', async () => {
    await open()
    button('Close').click()
    await flushPromises()
    expect(scan.stop).toHaveBeenCalled()
  })

  it('SYNC-14.3 the camera stops when the dialog is closed from outside', async () => {
    const w = await open()
    await w.setProps({ visible: false })
    await flushPromises()
    expect(scan.stop).toHaveBeenCalled()
  })

  it('SYNC-14.3 the camera stops when the page is left', async () => {
    const w = await open()
    w.unmount()
    expect(scan.stop).toHaveBeenCalled()
  })

  it('SYNC-14.3 a refused camera says so and offers a picture, with no detail of the refusal', async () => {
    scan.failStart = true
    await open()
    expect(text()).toContain('The camera cannot be used here. Choose a picture of the code instead.')
    expect(button('Choose a picture')).toBeTruthy()
  })

  async function pick(w: Host): Promise<void> {
    const input = document.body.querySelector('input[type=file]') as HTMLInputElement
    Object.defineProperty(input, 'files', {
      configurable: true,
      value: [new File(['x'], 'code.png', { type: 'image/png' })],
    })
    input.dispatchEvent(new Event('change'))
    await flushPromises()
    await w.vm.$nextTick()
  }

  it('SYNC-14.3 a picture of a code is read like a scan', async () => {
    const w = await open()
    scan.picture = CODE
    await pick(w)
    button('Connect').click()
    await flushPromises()
    expect(w.emitted('apply')).toEqual([[SETUP]])
  })

  it('SYNC-14.3 a picture with no code, or another code, says so and changes nothing', async () => {
    const w = await open()
    await pick(w)
    expect(text()).toContain('No QR code was found in that picture.')
    scan.picture = 'WIFI:S:x;T:WPA;P:y;;'
    await pick(w)
    expect(text()).toContain('This is not a Moneytracker setup code.')
    expect(w.emitted('apply')).toBeUndefined()
  })

  it('SYNC-14.3 nothing reaches the console while scanning', async () => {
    const w = await open(STORED)
    scan.onText!(CODE)
    await flushPromises()
    button('Connect').click()
    await flushPromises()
    w.unmount()
    expect(consoleText()).not.toContain(TOKEN)
    expect(consoleText()).not.toContain('moneytracker-setup')
  })

  it('SYNC-14.3 after Cancel the scanned setup is gone: a confirm that arrives later applies nothing', async () => {
    const w = await open(STORED)
    scan.onText!(CODE)
    await flushPromises()
    button('Cancel').click()
    await flushPromises()
    w.findComponent(ConfirmActionDialog).vm.$emit('confirm')
    await flushPromises()
    expect(w.emitted('apply')).toBeUndefined()
  })
})
