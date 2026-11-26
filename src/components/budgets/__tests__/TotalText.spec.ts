import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import type { Total } from '@/aggregation/types'
import { EUR, eurTotal } from '@/budgets/__tests__/fixtures'
import { DERIVED_CLASS } from '@/components/derived'
import { formatApprox, formatMoney } from '@/format/currency'
import { useLayoutStore } from '@/stores/layout'
import TotalText from '../TotalText.vue'

let pinia: Pinia
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
})

function show(props: { total: Total; currency: string; derived?: string | null; withNote?: boolean }) {
  return mount(TotalText, { props, global: { plugins: [pinia, PrimeVue] } })
}

const text = (w: ReturnType<typeof show>) => w.text().replace(/\s+/g, ' ')

describe('TotalText', () => {
  it('shows an exact total in full', () => {
    const w = show({ total: eurTotal(430), currency: 'EUR' })
    expect(text(w)).toBe(formatMoney(EUR(430)))
  })

  it('shows a converted total as about', () => {
    const w = show({
      total: { value: 430.5, exact: null, relation: '≈', missing_rates: [] },
      currency: 'EUR',
    })
    expect(text(w)).toBe(`≈ ${formatApprox({ value: 430.5, currency: 'EUR' })}`)
  })

  it('shows a bound and names the currency', () => {
    const w = show({
      total: { value: 430, exact: null, relation: '≥', missing_rates: ['KZT'] },
      currency: 'EUR',
    })
    expect(text(w)).toContain(`≥ ${formatApprox({ value: 430, currency: 'EUR' })}`)
    expect(text(w)).toContain('no KZT → EUR rate')
  })

  it('leaves the missing-rate note out when told', () => {
    const w = show({
      total: { value: 430, exact: null, relation: '≥', missing_rates: ['KZT'] },
      currency: 'EUR',
      withNote: false,
    })
    expect(text(w)).toBe(`≥ ${formatApprox({ value: 430, currency: 'EUR' })}`)
  })

  it('shows no number but the currencies when nothing can be said', () => {
    const w = show({
      total: { value: null, exact: null, relation: '≈', missing_rates: ['GEL', 'KZT'] },
      currency: 'EUR',
    })
    expect(text(w)).toBe('no number no GEL, KZT → EUR rate')
  })

  it('looks derived with its source when told', () => {
    const plain = show({ total: eurTotal(430), currency: 'EUR' })
    expect(plain.classes()).not.toContain(DERIVED_CLASS)
    expect(plain.attributes('title')).toBeUndefined()
    const w = show({ total: eurTotal(430), currency: 'EUR', derived: 'Worked out from the rule' })
    expect(w.classes()).toContain(DERIVED_CLASS)
    expect(w.attributes('title')).toBe('Worked out from the rule')
  })

  it('hides the value under Hide amounts', () => {
    useLayoutStore().hideAmounts = true
    const w = show({
      total: { value: 430, exact: null, relation: '≥', missing_rates: ['KZT'] },
      currency: 'EUR',
    })
    expect(w.html()).not.toContain('430')
    expect(w.find('button[aria-label="Amount hidden, show it"]').exists()).toBe(true)
    expect(text(w)).toContain('no KZT → EUR rate')
  })
})
