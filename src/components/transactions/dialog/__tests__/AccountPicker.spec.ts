import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import type { ShortId } from '@/db/shortId'
import { ACCOUNTS, id, seedStores } from '../../__tests__/fixtures'
import AccountPicker from '../AccountPicker.vue'

// jsdom has no layout: the fit is checked through the classes that give each part its width.
describe('AccountPicker', () => {
  let wrapper: VueWrapper | null = null
  beforeEach(() => stubBrowser())
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  /** Presses a key on the picker as a browser would; for Tab, its default moves the focus on. */
  async function press(code: string, shift = false) {
    const target = document.getElementById('a')!
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: code,
        code,
        shiftKey: shift,
        bubbles: true,
        cancelable: true,
      }),
    )
    if (code === 'Tab') document.getElementById('next')!.focus()
    await settle()
  }
  async function mountOpen() {
    const pinia = createPinia()
    seedStores(pinia)
    const model = ref<ShortId | null>(null)
    const Host = defineComponent({
      setup: () => () => [
        h(AccountPicker, {
          variant: 'field',
          modelValue: model.value,
          'onUpdate:modelValue': (v: ShortId | null) => (model.value = v),
          inputId: 'a',
        }),
        h('input', { id: 'next' }),
      ],
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    document.getElementById('a')!.focus()
    await press('ArrowDown')
    await press('ArrowDown')
    expect(document.querySelector('[role=listbox]')).not.toBeNull()
    return model
  }

  it('TXN-07.13 Tab in the open account list picks the highlighted account and the focus stays on the next field', async () => {
    const model = await mountOpen()
    await press('Tab')
    expect(model.value).not.toBeNull()
    expect(document.activeElement?.id).toBe('next')
  })

  it('TXN-07.13 Shift+Tab in the open account list picks nothing', async () => {
    const model = await mountOpen()
    await press('Tab', true)
    expect(model.value).toBeNull()
  })

  it('TXN-14.12 a long account name is cut before its derived source: the source never gives way', () => {
    const pinia = createPinia()
    seedStores(pinia)
    wrapper = mount(AccountPicker, {
      props: {
        variant: 'line',
        prefix: 'from',
        modelValue: id('Revolut'),
        source: 'last used',
        inputId: 'a',
      },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    const name = wrapper.get('[data-account-name]')
    const source = wrapper.get('[data-account-source]')
    expect(name.text()).toBe(ACCOUNTS.find((a) => a.id === id('Revolut'))!.name)
    expect(name.classes()).toEqual(expect.arrayContaining(['truncate', 'min-w-0']))
    expect(source.text()).toBe('· last used')
    expect(source.classes()).toContain('shrink-0')
    expect(source.classes()).not.toContain('truncate')
  })
})
