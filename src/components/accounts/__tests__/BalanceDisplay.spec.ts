import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { useLayoutStore } from '@/stores/layout'
import type { BoundStyle } from '@/format/bound'
import type { BalanceView, Relation } from '@/money/totals'
import BalanceDisplay from '../BalanceDisplay.vue'

describe('BalanceDisplay', () => {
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

  function textFor(relation: Relation, style: BoundStyle): string {
    useLayoutStore(pinia).boundStyle = style
    const view: BalanceView = {
      native: null,
      base: { value: -100, currency: 'EUR' },
      relation,
      missingRates: ['KZT'],
    }
    wrapper?.unmount()
    wrapper = mount(BalanceDisplay, {
      props: { view, baseCurrency: 'EUR' },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    return wrapper.text()
  }

  it('ACCT-01.5 shows a partly-known total by the chosen style, in both directions', () => {
    // A left-out negative balance: the true total is below the shown one.
    const expected: [BoundStyle, string, string][] = [
      ['at-least', '≥ −100.00€', '≤ −100.00€'],
      ['value', '≤ −100.00€', '≥ −100.00€'],
      ['after-sign', '−≥100.00€', '−≤100.00€'],
    ]
    for (const [style, negative, positive] of expected) {
      const left = textFor('≤', style)
      expect(left, style).toContain(negative)
      expect(left).toContain('no KZT → EUR rate')
      // A left-out positive balance.
      const right = textFor('≥', style)
      expect(right, style).toContain(positive)
      expect(right).toContain('no KZT → EUR rate')
    }
  })
})
