import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import HomeView from '../../views/HomeView.vue'
import { PAGE_BAR } from '../pageBar'
import { ref } from 'vue'

describe('HomeView', () => {
  it('renders welcome message', () => {
    const wrapper = mount(HomeView, {
      global: {
        plugins: [[PrimeVue, { theme: { preset: Aura } }]],
      },
    })

    expect(wrapper.text()).toContain('Welcome to Money Tracker')
  })

  it('shows its title once on a phone with the nav at the top', () => {
    const wrapper = mount(HomeView, {
      global: {
        plugins: [[PrimeVue, { theme: { preset: Aura } }]],
        provide: { [PAGE_BAR as symbol]: { inBar: ref(true), titleHidden: ref(false) } },
      },
    })
    const h1 = wrapper.find('h1')
    expect(h1.text()).toBe('Home')
    expect(h1.classes()).toContain('sr-only')
  })
})
