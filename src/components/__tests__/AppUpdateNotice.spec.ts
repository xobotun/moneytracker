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
