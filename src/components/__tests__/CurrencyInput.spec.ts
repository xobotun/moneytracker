import { describe, it, expect, afterEach, beforeAll, afterAll, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import CurrencyInput from '../CurrencyInput.vue'
import { setCurrencyFormats } from '@/format/currencyFormats'
import { CURRENCY_FORMAT_SEED } from '@/db/migrations/005_currency_formats'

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
    setCurrencyFormats(CURRENCY_FORMAT_SEED)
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

  it('TXN-14.16 with browse-on-focus the focus lists the codes, none highlighted, and the dropdown Button leaves the tab order', async () => {
    wrapper = mount(CurrencyInput, {
      attachTo: document.body,
      props: { modelValue: 'EUR', inputId: 'c', ariaLabel: 'Currency', browseOnFocus: true },
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
    const input = document.querySelector<HTMLInputElement>('#c')!
    const button = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Show currencies"]',
    )!
    expect(button.tabIndex).toBe(-1)
    input.focus()
    await vi.waitFor(() =>
      expect(document.querySelectorAll('[role=option]').length).toBeGreaterThan(5),
    )
    expect(document.querySelector('[role=option][data-p-focused=true]')).toBeNull()
  })

  it('without browse-on-focus the Button keeps its tab stop and the focus lists nothing', async () => {
    wrapper = mount(CurrencyInput, {
      attachTo: document.body,
      props: { modelValue: 'EUR', inputId: 'c', ariaLabel: 'Currency' },
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
    document.querySelector<HTMLInputElement>('#c')!.focus()
    await new Promise((r) => setTimeout(r, 20))
    expect(document.querySelectorAll('[role=option]').length).toBe(0)
    expect(
      document.querySelector<HTMLButtonElement>('button[aria-label="Show currencies"]')!.tabIndex,
    ).toBe(0)
  })

  it('RATES-02.11 lists a suggestion with the symbol of an edited currency format', async () => {
    setCurrencyFormats(
      CURRENCY_FORMAT_SEED.map((r) => (r.currency === 'EUR' ? { ...r, symbol: 'E!' } : r)),
    )
    wrapper = mount(CurrencyInput, {
      attachTo: document.body,
      props: { modelValue: '', inputId: 'c', ariaLabel: 'Currency' },
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
    const input = document.querySelector<HTMLInputElement>('#c')!
    input.value = 'EUR'
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(document.body.textContent).toContain('Euro'))
    expect(document.body.textContent).toContain('E!')
    expect(document.body.textContent).not.toContain('€')
  })
})
