import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { stubBrowser } from '@/components/tags/__tests__/dom'
import { ACCOUNTS, id, seedStores } from '../../__tests__/fixtures'
import AccountPicker from '../AccountPicker.vue'

// jsdom has no layout: the fit is checked through the classes that give each part its width.
describe('AccountPicker', () => {
  let wrapper: VueWrapper | null = null
  beforeEach(() => stubBrowser())
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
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
