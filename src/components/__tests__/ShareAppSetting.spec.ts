import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Button from 'primevue/button'
import { button, stubBrowser } from '@/components/tags/__tests__/dom'
import { decodeSharedSetup } from '@/sync/shareApp'
import { loadProviderConfig, saveProviderConfig } from '@/sync/localState'
import { consoleText as textOf } from '@/test-utils/consoleText'

const lean = vi.hoisted(() => ({
  generate: vi.fn(),
  toCanvas: vi.fn(),
  failWith: null as Error | null,
}))
vi.mock('lean-qr', () => ({
  mode: { numeric: 'numeric', alphaNumeric: 'alphaNumeric', ascii: 'ascii', utf8: 'utf8' },
  generate: (text: string) => {
    if (lean.failWith) throw lean.failWith
    return lean.generate(text) ?? { toCanvas: lean.toCanvas }
  },
}))

import ShareAppSetting from '../ShareAppSetting.vue'

const TOKEN = 'github_pat_FAKE0123456789'
const GITHUB = { repo: 'acme-co/budget-data', branch: 'main', token: TOKEN }

/** What the app syncs with: the settings Share encodes. */
function store(active: string, github = GITHUB): void {
  saveProviderConfig({ ...loadProviderConfig(), active: active as 'github', github })
}

function mountIt(props: Record<string, unknown> = {}) {
  return mount(ShareAppSetting, {
    attachTo: document.body,
    global: { plugins: [PrimeVue] },
    props: { active: 'github', github: GITHUB, stored: loadProviderConfig(), ...props },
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
    localStorage.clear()
    store('github')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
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
    return textOf(logs)
  }

  it('SYNC-14.1 Share QR code is disabled, with a reason beside it, unless the stored settings are a GitHub setup', async () => {
    const cases: [string, typeof GITHUB][] = [
      ['none', GITHUB],
      ['supabase', GITHUB],
      ['s3', GITHUB],
      ['github', { ...GITHUB, token: '' }],
      ['github', { ...GITHUB, repo: ' ' }],
      ['github', { ...GITHUB, repo: 'https://github.com/acme-co/budget-data' }],
    ]
    for (const [active, github] of cases) {
      store(active, github)
      const w = mountIt()
      const share = w.findAll('button').find((b) => b.text() === 'Share QR code')!
      expect(share.attributes('disabled')).toBeDefined()
      expect(w.text()).toMatch(/GitHub/)
      w.unmount()
    }
    store('github')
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

  it('SYNC-14.1 the code holds the stored settings, never the form: an unsaved branch is not encoded, and the confirm says so', async () => {
    store('github')
    mountIt({ github: { ...GITHUB, branch: 'bad..name' } })
    button('Share QR code').click()
    await tick()
    expect(text()).toContain('changes that are not saved yet')
    button('Show the code').click()
    await tick()
    const drawn = lean.generate.mock.calls[0]![0] as string
    expect(decodeSharedSetup(drawn)).toEqual({ ok: true, setup: GITHUB })
  })

  it('SYNC-14.1 the confirm does not mention unsaved changes when the form is what is stored', async () => {
    mountIt()
    button('Share QR code').click()
    await tick()
    expect(text()).not.toContain('not saved yet')
  })

  async function showCode(): Promise<HTMLCanvasElement> {
    mountIt()
    button('Share QR code').click()
    await tick()
    button('Show the code').click()
    await tick()
    const canvas = canvasInDialog()!
    canvas.width = 50
    return canvas
  }

  function pageIs(hidden: boolean): void {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    document.dispatchEvent(new Event('visibilitychange'))
  }

  afterEach(() => {
    delete (document as unknown as { hidden?: boolean }).hidden
  })

  it('SYNC-14.1 the code hides at once when the page goes out of view', async () => {
    const canvas = await showCode()
    pageIs(true)
    await tick()
    expect(canvas.width).toBe(0)
    expect(canvasInDialog()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
    pageIs(false)
    await tick()
    expect(canvasInDialog()).toBeNull()
  })

  it('SYNC-14.1 coming back after the 60 seconds by the clock never shows the code, though its timer stood still', async () => {
    const canvas = await showCode()
    // The phone slept: the clock moved on, no timer ran, no "hidden" event came.
    vi.setSystemTime(Date.now() + 10 * 60 * 1000)
    pageIs(false)
    await tick()
    expect(canvas.width).toBe(0)
    expect(canvasInDialog()).toBeNull()
  })

  it('SYNC-14.1 a timer that fires early by the clock waits for the deadline instead of hiding early or late', async () => {
    const canvas = await showCode()
    await tick(30_000)
    expect(canvasInDialog()).not.toBeNull()
    vi.setSystemTime(Date.now() - 20_000)
    await tick(30_100)
    // 60 s on the timer, but only 40 s by the clock: still on screen, the timer set again.
    expect(canvas.width).toBe(50)
    await tick(20_100)
    expect(canvas.width).toBe(0)
  })

  it('SYNC-14.1 a page that is already out of view when the code is drawn never shows it', async () => {
    mountIt()
    button('Share QR code').click()
    await tick()
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    button('Show the code').click()
    await tick()
    expect(lean.toCanvas).toHaveBeenCalledTimes(1)
    expect(canvasInDialog()).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('SYNC-14.1 pressing Share while the stored settings are no GitHub setup asks nothing, even past the disabled button', async () => {
    store('github', { ...GITHUB, token: '' })
    const w = mountIt()
    const share = w.findAllComponents(Button).find((b) => b.text() === 'Share QR code')!
    share.vm.$emit('click')
    await tick()
    expect(text()).not.toContain('Show the QR code?')
  })
})
