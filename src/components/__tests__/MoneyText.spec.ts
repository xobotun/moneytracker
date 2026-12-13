import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { moneyAmount } from '@/db/MoneyAmount'
import { formatApprox, formatMoney } from '@/format/currency'
import { useLayoutStore } from '@/stores/layout'
import type { BalanceView } from '@/money/totals'
import { BOUND_STYLES } from '@/format/bound'
import MoneyText from '../MoneyText.vue'
import BalanceDisplay from '../accounts/BalanceDisplay.vue'

const HIDDEN = 'button[aria-label="Amount hidden, show it"]'

describe('MoneyText', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  function mountWith<P extends object>(component: object, props: P) {
    wrapper = mount(component, {
      props,
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    return wrapper
  }

  it('shows an exact amount in full and a converted one rounded, after its prefix', () => {
    const exact = moneyAmount(-123456, 3, 'EUR')
    expect(mountWith(MoneyText, { amount: exact }).text()).toBe(formatMoney(exact))
    wrapper!.unmount()
    const converted = { value: 12.3456, currency: 'USD' }
    expect(mountWith(MoneyText, { amount: converted, prefix: '≈' }).text()).toBe(
      `≈ ${formatApprox(converted)}`,
    )
  })

  it('places the comparison sign by the chosen style', () => {
    const amount = moneyAmount(-1000, 2, 'EUR')
    const texts = (prefix: string) =>
      BOUND_STYLES.map((style) => {
        useLayoutStore(pinia).boundStyle = style
        const w = mountWith(MoneyText, { amount, prefix })
        const text = w.text()
        w.unmount()
        return text
      })
    expect(texts('≤')).toEqual(['≥ −10.00€', '≤ −10.00€', '−≥10.00€'])
    const approx = { value: -23.4, currency: 'EUR' }
    const approxTexts = BOUND_STYLES.map((style) => {
      useLayoutStore(pinia).boundStyle = style
      const w = mountWith(MoneyText, { amount: approx, prefix: '≈' })
      const text = w.text()
      w.unmount()
      return text
    })
    expect(approxTexts).toEqual(['≈ −23.40€', '≈ −23.40€', '−≈23.40€'])
    useLayoutStore(pinia).boundStyle = 'at-least'
    expect(mountWith(MoneyText, { amount: moneyAmount(1000, 2, 'EUR'), plus: true }).text()).toBe(
      '+10.00€',
    )
  })

  it('keeps the space after a lone relation in the after-sign style', () => {
    useLayoutStore(pinia).boundStyle = 'after-sign'
    expect(
      mountWith(MoneyText, { amount: { value: 23.4, currency: 'EUR' }, prefix: '≈' }).text(),
    ).toBe('≈ 23.40€')
  })

  it('writes units with prefixes and keeps them when revealed', async () => {
    // BTC's row puts a no-break space between the digits and the unit.
    const amount = { value: 0.0012, currency: 'BTC' }
    expect(mountWith(MoneyText, { amount, prefix: '≈' }).text()).toBe('≈ 1.2\u00a0mBTC')
    wrapper!.unmount()
    // An exact negative bound: the unit is picked on the magnitude, after the sign and relation.
    expect(
      mountWith(MoneyText, { amount: moneyAmount(-100000, 8, 'BTC'), prefix: '≤' }).text(),
    ).toBe('≥ −1\u00a0mBTC')
    wrapper!.unmount()

    useLayoutStore(pinia).hideAmounts = true
    const w = mountWith(MoneyText, { amount, prefix: '≈' })
    expect(w.text()).toBe('≈ •••')
    expect(w.html()).not.toContain('mBTC')
    await w.find(HIDDEN).trigger('click')
    expect(w.text()).toBe('≈ 1.2\u00a0mBTC')
  })

  it('renders an amount without prefix, plus or keepSign exactly as formatted', () => {
    const amount = moneyAmount(-1000, 2, 'EUR')
    expect(mountWith(MoneyText, { amount }).text()).toBe(formatMoney(amount))
  })

  it('RATES-02.13 draws an approximation that rounds to zero in the neutral colour', () => {
    const red = 'text-red-600'
    for (const amount of [
      { value: -0.002, currency: 'EUR' },
      { value: -1e-10, currency: 'BTC' },
    ]) {
      const w = mountWith(MoneyText, { amount, signed: true })
      expect(w.text()).not.toContain('−')
      expect(w.classes()).not.toContain(red)
      w.unmount()
    }
    // One that still shows a nonzero digit stays red; so does an exact amount.
    const shown = { value: -0.006, currency: 'EUR' }
    expect(mountWith(MoneyText, { amount: shown, signed: true }).classes()).toContain(red)
    wrapper!.unmount()
    const exact = moneyAmount(-1, 3, 'EUR')
    expect(mountWith(MoneyText, { amount: exact, signed: true }).classes()).toContain(red)
  })

  it('RATES-02.13 writes a bound that rounds to zero without a minus', () => {
    const text = (value: number, style: (typeof BOUND_STYLES)[number]) => {
      useLayoutStore().boundStyle = style
      const w = mountWith(MoneyText, {
        amount: { value, currency: 'EUR' },
        prefix: '≤',
        signed: true,
      })
      const out = w.text().replace(/\s/g, '')
      expect(w.classes()).not.toContain(value === -0.002 ? 'text-red-600' : 'nope')
      w.unmount()
      return out
    }
    for (const style of BOUND_STYLES) {
      expect(text(-0.002, style)).toBe('≤0.00€')
    }
    expect(text(-0.006, 'value')).toBe('≤−0.01€')
  })

  it('is red when negative only if asked to', () => {
    const negative = moneyAmount(-500, 2, 'EUR')
    expect(mountWith(MoneyText, { amount: negative }).classes()).not.toContain('text-red-600')
    wrapper!.unmount()
    expect(mountWith(MoneyText, { amount: negative, signed: true }).classes()).toContain(
      'text-red-600',
    )
  })

  describe('with amounts hidden', () => {
    beforeEach(() => {
      useLayoutStore(pinia).hideAmounts = true
    })

    it('renders a placeholder button and nothing of the value, not even its sign', () => {
      const amount = moneyAmount(-123456, 2, 'EUR')
      const w = mountWith(MoneyText, { amount, prefix: '≈', signed: true })
      const html = w.html()
      expect(html).not.toContain(formatMoney(amount))
      expect(html).not.toMatch(/1,?234/)
      expect(html).not.toContain('€')
      expect(html).not.toContain('text-red')
      expect(w.text()).toBe('≈ •••')
      expect(w.find(HIDDEN).exists()).toBe(true)
      expect(w.find(HIDDEN).attributes('type')).toBe('button') // never submits a form around it
    })

    it('keeps the sign hidden or shown under Hide amounts as asked', () => {
      const amount = moneyAmount(-1000, 2, 'EUR')
      const text = (props: object) => {
        const w = mountWith(MoneyText, { amount, prefix: '≤', ...props })
        const t = w.text()
        expect(w.find(HIDDEN).exists()).toBe(true)
        expect(w.html()).not.toContain('€')
        w.unmount()
        return t
      }
      expect(text({ keepSign: true })).toBe('≥ −•••')
      expect(text({})).toBe('•••')
      useLayoutStore(pinia).boundStyle = 'after-sign'
      expect(text({ keepSign: true })).toBe('−≥•••')
      expect(text({})).not.toContain('−')
    })

    it('APP-06.7 a hidden bound is the same mask whatever the sign or the relation', () => {
      const html = (value: number, prefix: '≥' | '≤', style: (typeof BOUND_STYLES)[number]) => {
        useLayoutStore(pinia).boundStyle = style
        const w = mountWith(MoneyText, {
          amount: { value, currency: 'EUR' },
          prefix,
          signed: true,
        })
        const out = w.html()
        w.unmount()
        return out
      }
      for (const style of BOUND_STYLES) {
        const masks = new Set(
          [50, -50, 123456].flatMap((v) => (['≥', '≤'] as const).map((p) => html(v, p, style))),
        )
        expect(masks.size).toBe(1)
      }
    })

    it('shows the amount once the placeholder is pressed', async () => {
      const amount = moneyAmount(1250, 2, 'EUR')
      const w = mountWith(MoneyText, { amount })
      await w.find(HIDDEN).trigger('click')
      expect(w.text()).toBe(formatMoney(amount))
      expect(w.find(HIDDEN).exists()).toBe(false)
    })

    it('shows a balance and its ≈ base amount together', async () => {
      const view: BalanceView = {
        native: moneyAmount(1000, 2, 'USD'),
        base: { value: 5, currency: 'EUR' },
        relation: '≈',
        missingRates: [],
      }
      const w = mountWith(BalanceDisplay, { view, baseCurrency: 'EUR' })
      expect(w.findAll(HIDDEN)).toHaveLength(2)
      expect(w.html()).not.toContain(formatMoney(view.native!))

      await w.findAll(HIDDEN)[1]!.trigger('click')

      expect(w.findAll(HIDDEN)).toHaveLength(0)
      expect(w.text()).toContain(formatMoney(view.native!))
      expect(w.text()).toContain(`≈ ${formatApprox(view.base!)}`)
    })

    it('keeps the note about a missing rate, which holds no amount', () => {
      const view: BalanceView = {
        native: moneyAmount(1000, 2, 'AED'),
        base: null,
        relation: '≈',
        missingRates: ['AED'],
      }
      const w = mountWith(BalanceDisplay, { view, baseCurrency: 'EUR' })
      expect(w.text()).toContain('no AED → EUR rate')
      expect(w.findAll(HIDDEN)).toHaveLength(1)
    })
  })
})
