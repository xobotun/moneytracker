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

  /** The picker with `ranked` accounts, its list open. */
  async function mountRanked(picked: ShortId | null) {
    const pinia = createPinia()
    seedStores(pinia)
    wrapper = mount(AccountPicker, {
      attachTo: document.body,
      props: {
        variant: 'field',
        modelValue: picked,
        inputId: 'a',
        ranked: [
          { account_id: id('Revolut'), reasons: ['the balance continues'] },
          { account_id: id('Cash'), reasons: ['the same'] },
        ],
      },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    document.getElementById('a')!.focus()
    await press('ArrowDown')
    await press('ArrowDown')
    return [...document.querySelectorAll('.p-select-overlay [role=option]')]
  }

  it.each([null, id('Kaspi')])(
    'STMT-03.21 lists the suggested accounts first with their reasons and no "Most likely" heading (picked %s)',
    async (picked) => {
      const rows = await mountRanked(picked)
      // Each account option also shows its balance: the test reads its name and reasons parts.
      const texts = rows.map((o) =>
        o.querySelector('[data-option-name]')
          ? o.querySelector('[data-option-name]')!.textContent! +
            (o.querySelector('[data-option-reasons]')?.textContent ?? '')
          : o.textContent!.trim(),
      )
      expect(texts.some((t) => t.includes('Most likely'))).toBe(false)
      expect(texts[0]).toBe('')
      expect(texts[1]).toBe('Revolutthe balance continues')
      expect(texts[2]).toBe('Cashthe same')
      expect(texts[3]).toBe('Other accounts')
      // The empty heading row is hidden, so it takes no room and leaves the accessibility tree.
      expect(rows[0]!.className).toContain('has-[>span:empty]:hidden')
    },
  )

  it('STMT-03.21 a suggested option is named with its reasons for a screen reader', async () => {
    const rows = await mountRanked(null)
    expect(rows[1]!.getAttribute('aria-label')).toBe('Revolut, the balance continues')
    expect(rows[2]!.getAttribute('aria-label')).toBe('Cash, the same')
    expect(rows[4]!.getAttribute('aria-label')).toBe('Kaspi')
  })
})
