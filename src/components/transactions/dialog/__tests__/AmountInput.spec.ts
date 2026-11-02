import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { useLayoutStore } from '@/stores/layout'
import AmountInput from '../AmountInput.vue'

const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')

describe('AmountInput', () => {
  let wrapper: VueWrapper | null = null
  const value = ref<MoneyAmount | null>(null)
  const source = ref<string | null>(null)
  const events = { updates: [] as (MoneyAmount | null)[], errors: [] as (string | null)[] }

  beforeEach(() => {
    setActivePinia(createPinia())
    stubBrowser()
    value.value = null
    source.value = null
    events.updates = []
    events.errors = []
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  async function mountInput(start: MoneyAmount | null, more: Record<string, unknown> = {}) {
    value.value = start
    const Host = defineComponent({
      setup: () => () =>
        h(AmountInput, {
          inputId: 'a',
          currency: 'EUR',
          sign: '−',
          source: source.value,
          modelValue: value.value,
          'onUpdate:modelValue': (next: MoneyAmount | null) => {
            events.updates.push(next)
            value.value = next
          },
          onError: (reason: string | null) => events.errors.push(reason),
          ...more,
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
    })
    await settle()
  }
  const field = () => document.getElementById('a') as HTMLInputElement
  async function typeText(text: string) {
    field().value = text
    field().dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }

  it('commits on blur and on Enter, not on every keystroke', async () => {
    await mountInput(null)
    await typeText('12,5')
    expect(events.updates).toEqual([])
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([moneyAmount(125, 1, 'EUR')])
    // The text stays as typed: "12,5" is the amount committed.
    expect(field().value).toBe('12,5')

    await typeText('7')
    field().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }),
    )
    await settle()
    expect(events.updates).toEqual([moneyAmount(125, 1, 'EUR'), moneyAmount(7, 0, 'EUR')])
  })

  it('holds null on text that does not parse, says why, and keeps the text', async () => {
    await mountInput(eur(1250))
    expect(field().value).toBe('12.50')
    await typeText('12a')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([null])
    expect(events.errors).toEqual(['Not an amount'])
    expect(document.getElementById('a-error')?.textContent?.trim()).toBe('Not an amount')
    expect(field().getAttribute('aria-invalid')).toBe('true')

    // A value arriving meanwhile (a rate filling a derived amount) leaves the text alone.
    value.value = eur(999)
    await settle()
    expect(field().value).toBe('12a')

    await typeText('')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.errors).toEqual(['Not an amount', null])
    expect(document.getElementById('a-error')).toBeNull()
  })

  it('shows a derived value faint, with its source, and follows it', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(421))
    expect(field().value).toBe('4.21')
    expect(field().className).toContain(DERIVED_CLASS)
    expect(field().closest('[title]')?.getAttribute('title')).toBe('rate of 1 Nov')
    value.value = eur(433)
    await settle()
    expect(field().value).toBe('4.33')
    // Focusing and leaving it does not make it typed.
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([])
  })

  it('says why Save is refused under the field, after its own parse error', async () => {
    await mountInput(null, { reason: 'Type the amount to save' })
    expect(document.getElementById('a-error')?.textContent?.trim()).toBe('Type the amount to save')
    expect(field().getAttribute('aria-describedby')).toBe('a-error')
    await typeText('12a')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(document.getElementById('a-error')?.textContent?.trim()).toBe('Not an amount')
  })

  it('rounded for display, it commits what differs from the value, not from what it shows', async () => {
    // A split part saved at six decimals: 33.333334 €, shown 33.33.
    await mountInput(moneyAmount(33333334, 6, 'EUR'), { round: true })
    expect(field().value).toBe('33.33')
    // Left untouched, it stays as saved.
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([])

    // "33,33" is what it shows, but not what it holds: it is typed.
    await typeText('33,33')
    field().dispatchEvent(new Event('blur'))
    await settle()
    expect(events.updates).toEqual([moneyAmount(3333, 2, 'EUR')])
    expect(field().value).toBe('33,33')
  })

  it('names what its reset Button brings back', async () => {
    source.value = 'rate of 1 Nov'
    await mountInput(eur(421), { resettable: true, targetName: 'account amount' })
    expect(document.querySelector('button[aria-label="Reset the account amount"]')).not.toBeNull()
  })

  it('the number pad by default, the full keyboard by the setting', async () => {
    await mountInput(null)
    expect(field().getAttribute('inputmode')).toBe('decimal')
    useLayoutStore().amountKeyboard = 'full'
    await settle()
    expect(field().getAttribute('inputmode')).toBe('text')
  })
})
