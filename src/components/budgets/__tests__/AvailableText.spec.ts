import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import AvailableText from '../AvailableText.vue'

let pinia: Pinia
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
})

function show(props: { missing: string[]; withNote?: boolean }) {
  return mount(AvailableText, {
    props: { value: 430, currency: 'EUR', ...props },
    global: { plugins: [pinia, PrimeVue] },
  })
}

const text = (w: ReturnType<typeof show>) => w.text().replace(/\s+/g, ' ')

describe('AvailableText', () => {
  it('shows about and the note for a currency it lacks a rate for', () => {
    expect(text(show({ missing: ['KZT'] }))).toBe('≈ 430.00€ no KZT → EUR rate')
  })

  it('keeps the about but drops the note when told', () => {
    expect(text(show({ missing: ['KZT'], withNote: false }))).toBe('≈ 430.00€')
  })

  it('is exact with nothing missing', () => {
    expect(text(show({ missing: [] }))).toBe('430.00€')
  })
})
