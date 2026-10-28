import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import AppMenubar from '../AppMenubar.vue'

describe('AppMenubar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  function mountBar(props: { opensUp?: boolean } = {}) {
    return mount(AppMenubar, {
      props,
      global: {
        plugins: [createPinia(), [PrimeVue, { theme: { preset: Aura } }]],
        stubs: {
          Menubar: {
            name: 'Menubar',
            template: '<div><slot name="start" /><slot name="end" /></div>',
            props: ['model', 'pt'],
          },
          Button: {
            template: '<button><slot /></button>',
            props: ['icon', 'severity', 'text', 'rounded'],
          },
        },
      },
    })
  }

  it('renders the app title', () => {
    expect(mountBar().text()).toContain('MoneyTracker')
  })

  it('opens its narrow-screen menu above the bar when it sits at the bottom', () => {
    const pt = (wrapper: ReturnType<typeof mountBar>) =>
      wrapper.findComponent({ name: 'Menubar' }).props('pt')
    expect(pt(mountBar())).toBeUndefined()
    expect(pt(mountBar({ opensUp: true }))).toEqual({
      rootList: { class: 'top-auto! bottom-full!' },
    })
  })
})
