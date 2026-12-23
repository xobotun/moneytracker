import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import { input, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { setDateTimeDisplay } from '@/format/date'
import TimeInput from '../TimeInput.vue'

describe('TimeInput', () => {
  let wrapper: VueWrapper | null = null
  const model = ref<string | null>(null)

  beforeEach(() => stubBrowser())
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    setDateTimeDisplay({ time: 'system', date: 'system' })
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  async function mountInput(start: string | null, clock: '12h' | '24h') {
    setDateTimeDisplay({ time: clock, date: 'system' })
    model.value = start
    const Host = defineComponent({
      setup: () => () =>
        h(TimeInput, {
          inputId: 'time',
          modelValue: model.value,
          'onUpdate:modelValue': (time: string | null) => {
            model.value = time
          },
        }),
    })
    wrapper = mount(Host, { attachTo: document.body, global: { plugins: [PrimeVue] } })
    await settle()
  }
  async function press(key: string, caret: number) {
    const field = input('time')
    field.focus()
    field.setSelectionRange(caret, caret)
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    field.dispatchEvent(event)
    await settle()
    return event
  }

  it('TXN-10.20 Up and Down step the hours or minutes under the caret on a 24-hour clock', async () => {
    await mountInput('14:32', '24h')
    const event = await press('ArrowUp', 1)
    expect(event.defaultPrevented).toBe(true)
    expect(model.value).toBe('15:32')
    expect(input('time').value).toBe('15:32')
    expect([input('time').selectionStart, input('time').selectionEnd]).toEqual([0, 2])
    await press('ArrowDown', 4)
    expect(model.value).toBe('15:31')
    model.value = '23:59'
    await settle()
    await press('ArrowUp', 5)
    expect(model.value).toBe('23:00')
  })

  it('TXN-10.20 on a 12-hour clock the AM/PM swaps and the hours keep it', async () => {
    await mountInput('14:32', '12h')
    expect(input('time').value).toBe('02:32 PM')
    await press('ArrowUp', 7)
    expect(model.value).toBe('02:32')
    expect(input('time').value).toBe('02:32 AM')
    await press('ArrowDown', 1)
    expect(model.value).toBe('01:32')
  })
})
