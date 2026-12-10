import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import UndoToast from '../UndoToast.vue'

describe('UndoToast', () => {
  let wrapper: VueWrapper | null = null

  function mountToast(props: { keys?: boolean } = {}) {
    wrapper?.unmount()
    wrapper = mount(UndoToast, {
      props: { text: 'Transaction deleted', seconds: 10, ...props },
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    mountToast()
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  const seconds = () => wrapper!.get('[data-seconds-left]').text()
  const undo = () => wrapper!.get('button')
  async function wait(ms: number) {
    vi.advanceTimersByTime(ms)
    await nextTick()
  }
  /** Z pressed with `modifiers` in `at`. */
  function pressZ(at: EventTarget, modifiers: KeyboardEventInit, key = 'z') {
    at.dispatchEvent(
      new KeyboardEvent('keydown', {
        key,
        code: 'KeyZ',
        bubbles: true,
        cancelable: true,
        ...modifiers,
      }),
    )
  }

  it('says what happened, offers Undo and counts the seconds left down', async () => {
    expect(wrapper!.text()).toContain('Transaction deleted')
    expect(undo().attributes('aria-label')).toBe('Undo')
    expect(seconds()).toBe('10 s')

    await wait(1000)
    expect(seconds()).toBe('9 s')
    await wait(8000)
    expect(seconds()).toBe('1 s')
    expect(wrapper!.emitted('expire')).toBeUndefined()

    await wait(1000)
    expect(wrapper!.emitted('expire')).toHaveLength(1)
    // Once: nothing counts on below zero.
    await wait(5000)
    expect(wrapper!.emitted('expire')).toHaveLength(1)
  })

  it('Undo asks for it', async () => {
    await undo().trigger('click')
    expect(wrapper!.emitted('undo')).toHaveLength(1)
  })

  it('each attempt gets the whole time again (a failed Undo to try again)', async () => {
    await wait(7000)
    expect(seconds()).toBe('3 s')
    await wrapper!.setProps({ text: 'Could not undo. disk full', attempt: 1 })
    expect(wrapper!.text()).toContain('Could not undo. disk full')
    expect(seconds()).toBe('10 s')
    await wait(4000)
    expect(seconds()).toBe('6 s')
    // Failed again, for the same reason.
    await wrapper!.setProps({ attempt: 2 })
    expect(seconds()).toBe('10 s')
    await wait(9000)
    expect(wrapper!.emitted('expire')).toBeUndefined()

    // Even once the time ran out: it counts again.
    await wait(1000)
    expect(wrapper!.emitted('expire')).toHaveLength(1)
    await wrapper!.setProps({ attempt: 3 })
    expect(seconds()).toBe('10 s')
    await wait(1000)
    expect(seconds()).toBe('9 s')
  })

  it('is a polite status, which never reads the countdown out', () => {
    expect(wrapper!.find('[role=alert]').exists()).toBe(false)
    const status = wrapper!.get('[role=status]')
    expect(status.attributes('aria-live')).toBe('polite')
    expect(status.text()).toContain('Transaction deleted')
    expect(wrapper!.get('[data-seconds-left]').attributes('aria-hidden')).toBe('true')
  })

  it('stops counting once gone', async () => {
    const cleared = vi.spyOn(globalThis, 'clearInterval')
    wrapper!.unmount()
    wrapper = null
    expect(cleared).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('names its key on the PC: Ctrl+Z, or ⌘Z on an Apple device', () => {
    const kbd = undo().get('kbd')
    expect(kbd.text()).toBe('Ctrl+Z')
    expect(kbd.classes()).toEqual(expect.arrayContaining(['hidden', 'md:inline']))
    expect(kbd.attributes('aria-hidden')).toBe('true')
    expect(undo().attributes('aria-keyshortcuts')).toBe('Control+Z')

    Object.defineProperty(navigator, 'platform', { configurable: true, get: () => 'MacIntel' })
    try {
      mountToast()
      expect(undo().get('kbd').text()).toBe('⌘Z')
      expect(undo().attributes('aria-keyshortcuts')).toBe('Meta+Z')
    } finally {
      delete (navigator as { platform?: string }).platform
    }
  })

  it('Ctrl+Z or ⌘Z asks for Undo', () => {
    pressZ(document.body, { ctrlKey: true })
    pressZ(document.body, { metaKey: true }, 'Z')
    // Another layout: the key where Z is.
    pressZ(document.body, { ctrlKey: true }, 'я')
    expect(wrapper!.emitted('undo')).toHaveLength(3)
  })

  it('leaves the key alone with Shift or Alt, in a text field and under a dialog', () => {
    pressZ(document.body, { ctrlKey: true, shiftKey: true })
    pressZ(document.body, { ctrlKey: true, altKey: true })
    pressZ(document.body, {})
    const field = document.createElement('input')
    document.body.append(field)
    pressZ(field, { ctrlKey: true })
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    pressZ(document.body, { ctrlKey: true })
    expect(wrapper!.emitted('undo')).toBeUndefined()
  })

  // Several toasts at once (the Transactions page after two deletes): only the newest takes the key.

  it('TXN-13.8 a toast with keys off leaves Ctrl/⌘+Z alone', async () => {
    mountToast({ keys: false })
    pressZ(document.body, { ctrlKey: true })
    pressZ(document.body, { metaKey: true })
    expect(wrapper!.emitted('undo')).toBeUndefined()
    // Nor does it name a key that would undo another toast's row.
    expect(undo().find('kbd').exists()).toBe(false)
    expect(undo().attributes('aria-keyshortcuts')).toBeUndefined()
    // Its Button still undoes.
    await undo().trigger('click')
    expect(wrapper!.emitted('undo')).toHaveLength(1)

    // The newest toast went: this one takes the key from now on.
    await wrapper!.setProps({ keys: true })
    pressZ(document.body, { ctrlKey: true })
    expect(wrapper!.emitted('undo')).toHaveLength(2)
    expect(undo().get('kbd').text()).toBe('Ctrl+Z')
    expect(undo().attributes('aria-keyshortcuts')).toBe('Control+Z')
  })

  it('TXN-13.8 by default a toast still answers Ctrl/⌘+Z', () => {
    // Mounted with no `keys`, as the Budget and Import pages do.
    const event = new KeyboardEvent('keydown', {
      key: 'z',
      code: 'KeyZ',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    document.body.dispatchEvent(event)
    expect(wrapper!.emitted('undo')).toHaveLength(1)
    expect(event.defaultPrevented).toBe(true)
    expect(undo().attributes('aria-keyshortcuts')).toBe('Control+Z')
  })

  it('listens no more once gone', () => {
    wrapper!.unmount()
    const gone = wrapper!
    wrapper = null
    pressZ(document.body, { ctrlKey: true })
    expect(gone.emitted('undo')).toBeUndefined()
  })

  it('TXN-13.8 fills the slot it is given, so stacked toasts share the width of the widest', () => {
    // The newest toast names the key and is the wider one; the others take its width, not their own.
    expect(wrapper!.get('[role=status]').classes()).toContain('w-full')
  })
})
