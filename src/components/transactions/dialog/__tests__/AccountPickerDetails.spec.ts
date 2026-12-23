import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { moneyAmount } from '@/db/MoneyAmount'
import { useAccountsStore } from '@/stores/accounts'
import { ACCOUNTS, id, seedStores } from '../../__tests__/fixtures'
import AccountPicker from '../AccountPicker.vue'

describe('AccountPicker: icon and balance', () => {
  let wrapper: VueWrapper | null = null
  beforeEach(() => stubBrowser())
  afterEach(() => {
    vi.restoreAllMocks()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  async function mountOpen(picked: string | null = null) {
    const pinia = createPinia()
    seedStores(pinia)
    const store = useAccountsStore(pinia)
    store.accounts = ACCOUNTS.map((a) =>
      a.id === id('Revolut') ? { ...a, balance: moneyAmount(12345, 2, 'EUR') } : a,
    )
    vi.spyOn(store, 'shownBalance').mockImplementation((a) =>
      a.id === id('Cash') ? moneyAmount(777, 2, 'EUR') : a.balance,
    )
    wrapper = mount(AccountPicker, {
      attachTo: document.body,
      props: {
        variant: 'field',
        modelValue: picked === null ? null : id(picked),
        inputId: 'a',
      },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    document.getElementById('a')!.focus()
    for (const code of ['ArrowDown', 'ArrowDown']) {
      document
        .getElementById('a')!
        .dispatchEvent(
          new KeyboardEvent('keydown', { key: code, code, bubbles: true, cancelable: true }),
        )
      await settle()
    }
    return [...document.querySelectorAll('.p-select-overlay [role=option]')]
  }
  const row = (rows: Element[], name: string) =>
    rows.find((r) => r.querySelector('[data-option-name]')?.textContent === name)!

  it('TXN-03.26 each account option shows its icon and its balance as the Accounts page counts it', async () => {
    const rows = await mountOpen()
    const revolut = row(rows, 'Revolut')
    expect(revolut.querySelector('[data-option-balance]')!.textContent).toMatch(/123[.,]45/)
    // The balance is `shownBalance`, not the raw cached balance.
    expect(row(rows, 'Cash').querySelector('[data-option-balance]')!.textContent).toMatch(/7[.,]77/)
    for (const r of rows.filter((r) => r.querySelector('[data-option-name]'))) {
      expect(r.querySelector('[data-option-icon]')).not.toBeNull()
      expect(r.querySelector('[data-option-balance]')).not.toBeNull()
    }
  })

  it('TXN-03.27 the picked account shows its icon in the field', async () => {
    await mountOpen('Revolut')
    expect(document.querySelector('[data-account-icon]')).not.toBeNull()
  })

  it('TXN-03.28 the balance is secondary text, and the account name stays the option name', async () => {
    const rows = await mountOpen()
    const revolut = row(rows, 'Revolut')
    expect(revolut.querySelector('[data-option-balance]')!.className).toContain('text-gray-600')
    expect(revolut.getAttribute('aria-label')).toBe('Revolut')
  })
})
