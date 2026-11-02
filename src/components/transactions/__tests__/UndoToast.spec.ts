import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import UndoToast from '../UndoToast.vue'

describe('UndoToast', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    vi.useFakeTimers()
    wrapper = mount(UndoToast, {
      props: { text: 'Transaction deleted', seconds: 10 },
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.useRealTimers()
  })

  const seconds = () => wrapper!.get('[data-seconds-left]').text()
  async function wait(ms: number) {
    vi.advanceTimersByTime(ms)
    await nextTick()
  }

  it('says what happened, offers Undo and counts the seconds left down', async () => {
    expect(wrapper!.text()).toContain('Transaction deleted')
    expect(wrapper!.get('button').text()).toBe('Undo')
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
    await wrapper!.get('button').trigger('click')
    expect(wrapper!.emitted('undo')).toHaveLength(1)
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
})
