import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import AppMenubar from '../AppMenubar.vue'
import { PAGE_BAR } from '../pageBar'

describe('AppMenubar', () => {
  let router: Router

  beforeEach(async () => {
    setActivePinia(createPinia())
    const page = { template: '<div />' }
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/transactions', component: page, meta: { title: 'Transactions' } }],
    })
    await router.push('/transactions')
  })

  function mountBar(props: { opensUp?: boolean } = {}, bar = { inBar: false, titleHidden: false }) {
    const pageBar = { inBar: ref(bar.inBar), titleHidden: ref(bar.titleHidden) }
    const wrapper = mount(AppMenubar, {
      props,
      global: {
        plugins: [createPinia(), router, [PrimeVue, { theme: { preset: Aura } }]],
        provide: { [PAGE_BAR as symbol]: pageBar },
        stubs: {
          Menubar: {
            name: 'Menubar',
            template: '<div><slot name="start" /><slot name="end" /></div>',
            props: ['model', 'pt'],
          },
          Button: {
            template: '<button aria-label="Settings"><slot /></button>',
            props: ['icon', 'severity', 'text', 'rounded'],
          },
        },
      },
    })
    return Object.assign(wrapper, { pageBar })
  }

  const pt = (wrapper: ReturnType<typeof mountBar>) =>
    wrapper.findComponent({ name: 'Menubar' }).props('pt')

  it('renders the app title', () => {
    expect(mountBar().text()).toContain('MoneyTracker')
  })

  it('opens its narrow-screen menu above the bar when it sits at the bottom', () => {
    expect(pt(mountBar())).toBeUndefined()
    expect(pt(mountBar({ opensUp: true }))).toEqual({
      rootList: { class: 'top-auto! bottom-full!' },
    })
  })

  it("shows the page's title and an actions target in bar mode", () => {
    const wrapper = mountBar({}, { inBar: true, titleHidden: false })
    expect(wrapper.text()).toContain('Transactions')
    expect(wrapper.text()).not.toContain('MoneyTracker')
    const actions = wrapper.find('#page-actions').element
    const settings = wrapper.find('button[aria-label="Settings"]').element
    expect(
      actions.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(pt(wrapper)).toEqual({
      button: { class: 'order-first' },
      end: { class: 'flex-1 min-w-0' },
    })
  })

  it('hides the title while the page asks', async () => {
    const wrapper = mountBar({}, { inBar: true, titleHidden: false })
    wrapper.pageBar.titleHidden.value = true
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).not.toContain('Transactions')
  })
})
