import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'

const needRefresh = ref(false)
const updateServiceWorker = vi.fn().mockResolvedValue(undefined)
let onRegisteredSW: ((url: string, reg: unknown) => void) | undefined
vi.mock('virtual:pwa-register/vue', () => ({
  useRegisterSW: (o: { onRegisteredSW?: typeof onRegisteredSW }) => {
    onRegisteredSW = o.onRegisteredSW
    return { needRefresh, updateServiceWorker }
  },
}))

import AppUpdateNotice from '../AppUpdateNotice.vue'
import { useDiscardGuard } from '../useDiscardGuard'

let wrapper: VueWrapper | null = null
beforeEach(() => {
  needRefresh.value = false
  updateServiceWorker.mockClear()
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

function mountNotice() {
  wrapper = mount(AppUpdateNotice, {
    attachTo: document.body,
    global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
  })
  return wrapper
}
const button = (w: VueWrapper, label: string) =>
  w.findAll('button').find((b) => b.text() === label)!

describe('AppUpdateNotice', () => {
  it('APP-05.3 says nothing until a new version waits, then offers Reload and Later', async () => {
    const w = mountNotice()
    expect(w.text()).toBe('')
    needRefresh.value = true
    await w.vm.$nextTick()
    expect(w.text()).toContain('A new version is ready')
    expect(w.findAll('button').map((b) => b.text())).toEqual(['Reload', 'Later'])
    expect(updateServiceWorker).not.toHaveBeenCalled()
  })

  it('APP-05.4 Reload takes the new version over and reloads, only when tapped', async () => {
    needRefresh.value = true
    const w = mountNotice()
    await button(w, 'Reload').trigger('click')
    expect(updateServiceWorker).toHaveBeenCalledWith(true)
  })

  it('APP-05.4 Reload changes nothing while an open form holds unsaved changes', async () => {
    needRefresh.value = true
    const form = document.createElement('div')
    form.setAttribute('role', 'dialog')
    document.body.append(form)
    let changed = true
    const scope = effectScope()
    scope.run(() => useDiscardGuard({ hasChanges: () => changed, close: () => {} }))

    const w = mountNotice()
    await button(w, 'Reload').trigger('click')
    expect(updateServiceWorker).not.toHaveBeenCalled()
    expect(w.text()).toContain('Save or close the open form first.')

    changed = false
    await button(w, 'Reload').trigger('click')
    expect(updateServiceWorker).toHaveBeenCalledWith(true)
    scope.stop()
  })

  it('APP-05.5 Later hides the notice for this page load', async () => {
    needRefresh.value = true
    const w = mountNotice()
    await button(w, 'Later').trigger('click')
    expect(w.text()).toBe('')
    expect(updateServiceWorker).not.toHaveBeenCalled()
    // A fresh page load mounts it again: the notice is back while the version still waits.
    w.unmount()
    expect(mountNotice().text()).toContain('A new version is ready')
  })

  it('APP-05.6 starts the checks once the service worker is registered', () => {
    const update = vi.fn().mockResolvedValue(undefined)
    mountNotice()
    onRegisteredSW?.('/sw.js', { update })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(update).toHaveBeenCalled()
  })
})

/** A service worker as the page sees it: its state, and the event that tells of a new one. */
class FakeWorker extends EventTarget {
  constructor(public state: string) {
    super()
  }
  become(state: string): void {
    this.state = state
    this.dispatchEvent(new Event('statechange'))
  }
}

/**
 * MTKR-301: Reload did nothing on a page no service worker controls (a first visit, or a hard
 * reload with Ctrl+F5). The plugin is mocked, so its own reload on `controllerchange` never
 * happens here; `location.reload` counts the page's own reloads.
 */
describe('AppUpdateNotice: Reload with and without a controlling service worker', () => {
  const reloadPage = vi.fn()
  let container: EventTarget & { controller: object | null }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    reloadPage.mockClear()
    vi.stubGlobal('location', { ...window.location, reload: reloadPage })
    container = Object.assign(new EventTarget(), { controller: null })
    Object.defineProperty(navigator, 'serviceWorker', { value: container, configurable: true })
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete (navigator as unknown as Record<string, unknown>).serviceWorker
  })

  /** Mounts the notice with a new version waiting and hands it the registration. */
  function noticeWith(waiting: FakeWorker | null) {
    needRefresh.value = true
    const w = mountNotice()
    const registration = { waiting, update: vi.fn().mockResolvedValue(undefined) }
    onRegisteredSW?.('/sw.js', registration)
    return { w, registration }
  }

  it('APP-05.4 on a page no worker controls, Reload tells the waiting worker to take over and reloads once it is active', async () => {
    const worker = new FakeWorker('installed')
    const { w, registration } = noticeWith(worker)

    await button(w, 'Reload').trigger('click')
    expect(updateServiceWorker).toHaveBeenCalledWith(true)
    expect(reloadPage).not.toHaveBeenCalled()

    registration.waiting = null
    worker.become('activating')
    expect(reloadPage).not.toHaveBeenCalled()
    worker.become('activated')
    expect(reloadPage).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(5000)
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('APP-05.4 on a page no worker controls, Reload reloads after about a second when the worker never reports back, once however often it is pressed', async () => {
    const { w } = noticeWith(new FakeWorker('installed'))

    await button(w, 'Reload').trigger('click')
    await button(w, 'Reload').trigger('click')
    expect(updateServiceWorker).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(999)
    expect(reloadPage).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(reloadPage).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000)
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('APP-05.4 on a page no worker controls, once the new worker took over by itself, Reload reloads at once', async () => {
    const { w } = noticeWith(null)

    await button(w, 'Reload').trigger('click')
    expect(reloadPage).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(5000)
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })

  it('APP-05.4 on a page no worker controls, Reload still waits for an open form with unsaved changes', async () => {
    const form = document.createElement('div')
    form.setAttribute('role', 'dialog')
    document.body.append(form)
    let changed = true
    const scope = effectScope()
    scope.run(() => useDiscardGuard({ hasChanges: () => changed, close: () => {} }))
    const { w } = noticeWith(null)

    await button(w, 'Reload').trigger('click')
    vi.advanceTimersByTime(5000)
    expect(reloadPage).not.toHaveBeenCalled()
    expect(w.text()).toContain('Save or close the open form first.')

    changed = false
    await button(w, 'Reload').trigger('click')
    expect(reloadPage).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('APP-05.4 on a page a worker controls, Reload leaves the reload to the worker taking over', async () => {
    container.controller = {}
    const worker = new FakeWorker('installed')
    const { w } = noticeWith(worker)

    await button(w, 'Reload').trigger('click')
    expect(updateServiceWorker).toHaveBeenCalledWith(true)
    worker.become('activated')
    container.dispatchEvent(new Event('controllerchange'))
    vi.advanceTimersByTime(5000)
    expect(reloadPage).not.toHaveBeenCalled()
  })

  it('APP-05.4 on a page a worker controls, Reload reloads after about a second when the new worker never takes over', async () => {
    container.controller = {}
    const { w } = noticeWith(new FakeWorker('installed'))

    await button(w, 'Reload').trigger('click')
    vi.advanceTimersByTime(999)
    expect(reloadPage).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(reloadPage).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(60_000)
    expect(reloadPage).toHaveBeenCalledTimes(1)
  })
})
