import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { button, stubBrowser } from '@/components/tags/__tests__/dom'
import { decodeSharedSetup } from '@/sync/shareApp'

const lean = vi.hoisted(() => ({
  generate: vi.fn(),
  toCanvas: vi.fn(),
  failWith: null as Error | null,
}))
vi.mock('lean-qr', () => ({
  generate: (text: string) => {
    if (lean.failWith) throw lean.failWith
    return lean.generate(text) ?? { toCanvas: lean.toCanvas }
  },
}))

import ShareAppSetting from '../ShareAppSetting.vue'

const TOKEN = 'github_pat_FAKE0123456789'
const GITHUB = { repo: 'acme-co/budget-data', branch: 'main', token: TOKEN }

function mountIt(props: Record<string, unknown> = {}) {
  return mount(ShareAppSetting, {
    attachTo: document.body,
    global: { plugins: [PrimeVue] },
    props: { active: 'github', github: GITHUB, ...props },
  })
}

async function tick(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
  await flushPromises()
}

const canvasInDialog = () => document.body.querySelector('canvas')
const text = () => document.body.textContent ?? ''

describe('ShareAppSetting, Share QR code', () => {
  let logs: ReturnType<typeof vi.spyOn>[]

  // The first dynamic import of a module takes real time: load it before the clock is faked.
  beforeAll(async () => {
    await import('lean-qr')
  })

  beforeEach(() => {
    stubBrowser()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    lean.generate.mockReset()
    lean.toCanvas.mockReset()
    lean.failWith = null
    logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    )
  })

  afterEach(() => {
    document.body.innerHTML = ''
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function consoleText(): string {
    return JSON.stringify(logs.flatMap((l) => l.mock.calls))
  }

  it('SYNC-14.1 Share QR code is disabled, with a reason beside it, without GitHub sync set up', async () => {
    for (const props of [
      { active: 'none' },
      { active: 'supabase' },
      { active: 's3' },
      { active: 'github', github: { ...GITHUB, token: '' } },
      { active: 'github', github: { ...GITHUB, repo: ' ' } },
    ]) {
      const w = mountIt(props)
      const share = w.findAll('button').find((b) => b.text() === 'Share QR code')!
      expect(share.attributes('disabled')).toBeDefined()
      expect(w.text()).toMatch(/GitHub/)
      w.unmount()
    }
    const ok = mountIt()
    const share = ok.findAll('button').find((b) => b.text() === 'Share QR code')!
    expect(share.attributes('disabled')).toBeUndefined()
  })

  it('SYNC-14.1 the code is drawn only after the warning is confirmed, which says anyone seeing it can read and change the data', async () => {
    mountIt()
    button('Share QR code').click()
    await tick()
    expect(text()).toContain('Anyone who sees or photographs it can read and change all your data')
    expect(lean.toCanvas).not.toHaveBeenCalled()
    expect(canvasInDialog()).toBeNull()
    button('Cancel').click()
    await tick()
    expect(lean.toCanvas).not.toHaveBeenCalled()
    expect(canvasInDialog()).toBeNull()
  })

  it('SYNC-14.1 the code made after the confirm holds the stored repository, branch and token', async () => {
    mountIt()
    button('Share QR code').click()
    await tick()
    button('Show the code').click()
    await tick()
    expect(lean.toCanvas).toHaveBeenCalledTimes(1)
    expect(canvasInDialog()).not.toBeNull()
    const drawn = lean.generate.mock.calls[0]![0] as string
    expect(decodeSharedSetup(drawn)).toEqual({ ok: true, setup: GITHUB })
  })

  it('SYNC-14.1 the code hides after 60 seconds, and its picture is cleared', async () => {
    mountIt()
    button('Share QR code').click()
    await tick()
    button('Show the code').click()
    await tick()
    const canvas = canvasInDialog()!
    expect(lean.toCanvas).toHaveBeenCalledTimes(1)
    canvas.width = 50
    await tick(59_000)
    expect(canvasInDialog()).not.toBeNull()
    await tick(1_100)
    expect(canvas.width).toBe(0)
    expect(canvasInDialog()).toBeNull()
  })

  it('SYNC-14.1 hiding it by hand clears the picture and stops the 60-second timer', async () => {
    const w = mountIt()
    button('Share QR code').click()
    await tick()
    button('Show the code').click()
    await tick()
    const canvas = canvasInDialog()!
    canvas.width = 50
    button('Hide the code').click()
    await tick()
    expect(canvas.width).toBe(0)
    expect(canvasInDialog()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    w.unmount()
  })

  it('SYNC-14.1 leaving the page clears the picture and the timer', async () => {
    const w = mountIt()
    button('Share QR code').click()
    await tick()
    button('Show the code').click()
    await tick()
    const canvas = canvasInDialog()!
    canvas.width = 50
    w.unmount()
    expect(canvas.width).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('SYNC-14.1 a failing encoder shows a plain message with no token, and nothing reaches the console', async () => {
    lean.failWith = new Error(`cannot encode ${TOKEN}`)
    mountIt()
    button('Share QR code').click()
    await tick()
    button('Show the code').click()
    await tick()
    expect(text()).toContain('The code could not be made.')
    expect(text()).not.toContain(TOKEN)
    expect(consoleText()).not.toContain(TOKEN)
  })

  it('SYNC-14.1 nothing reaches the console while sharing', async () => {
    const w = mountIt()
    button('Share QR code').click()
    await tick()
    button('Show the code').click()
    await tick(61_000)
    w.unmount()
    expect(consoleText()).not.toContain(TOKEN)
    expect(consoleText()).not.toContain('moneytracker-setup')
  })
})
