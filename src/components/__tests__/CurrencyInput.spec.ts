import { describe, it, expect, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import CurrencyInput from '../CurrencyInput.vue'

describe('CurrencyInput', () => {
  let wrapper: VueWrapper | null = null

  beforeAll(() => {
    // PrimeVue overlays query matchMedia; jsdom has none.
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
  })
  afterAll(() => {
    vi.unstubAllGlobals()
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  it('names its dropdown Button', () => {
    wrapper = mount(CurrencyInput, {
      attachTo: document.body,
      props: { modelValue: 'EUR', inputId: 'c', ariaLabel: 'Currency' },
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
    const dropdown = document.querySelector('#c')!.closest('.p-autocomplete')!
    const button = dropdown.querySelector('.p-autocomplete-dropdown')!
    expect(button.getAttribute('aria-label')).toBe('Show currencies')
  })
})
