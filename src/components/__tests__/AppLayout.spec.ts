import { h, inject } from 'vue'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { Pinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import AppLayout from '../AppLayout.vue'
import { useLayoutStore } from '@/stores/layout'
import { PAGE_BAR, type PageBar } from '../pageBar'

// Stands for the page: shows what the layout tells it.
const PageProbe = {
  setup() {
    const bar = inject(PAGE_BAR) as PageBar
    return () =>
      h('div', { class: 'stub-router-view' }, [
        h('input'),
        h('i', { class: 'probe' }, String(bar.inBar.value)),
      ])
  },
}

describe('AppLayout', () => {
  let pinia: Pinia
  let router: Router
  let wrapper: VueWrapper | null = null
  const originalWidth = window.innerWidth

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    const page = { template: '<div />' }
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: page },
        { path: '/transactions', component: page },
      ],
    })
    await router.push('/')
  })

  afterEach(() => {
    window.innerWidth = originalWidth
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  function getMountOptions() {
    return {
      attachTo: document.body,
      global: {
        plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]] as [
          Pinia,
          Router,
          [typeof PrimeVue, { theme: { preset: typeof Aura } }],
        ],
        stubs: {
          AppMenubar: { template: '<div class="stub-menubar" />' },
          AppSidebar: { template: '<div class="stub-sidebar" />' },
          RouterView: PageProbe,
        },
      },
    }
  }

  it('renders menubar for top position', () => {
    const store = useLayoutStore()
    store.navPosition = 'top'
    wrapper = mount(AppLayout, getMountOptions())
    expect(wrapper.find('.stub-menubar').exists()).toBe(true)
    expect(wrapper.find('.stub-sidebar').exists()).toBe(false)
  })

  it('renders sidebar for left position', () => {
    const store = useLayoutStore()
    store.navPosition = 'left'
    wrapper = mount(AppLayout, getMountOptions())
    expect(wrapper.find('.stub-sidebar').exists()).toBe(true)
    expect(wrapper.find('.stub-menubar').exists()).toBe(false)
  })

  it('tells the page whether its header goes in the top bar', () => {
    const probe = (position: 'top' | 'bottom', width: number) => {
      window.innerWidth = width
      useLayoutStore().navPosition = position
      wrapper = mount(AppLayout, getMountOptions())
      const text = wrapper.find('.probe').text()
      wrapper.unmount()
      wrapper = null
      return text
    }
    expect(probe('top', 390)).toBe('true')
    expect(probe('top', 1280)).toBe('false')
    expect(probe('bottom', 390)).toBe('false')
  })

  it('renders content area', () => {
    const store = useLayoutStore()
    store.navPosition = 'top'
    wrapper = mount(AppLayout, getMountOptions())
    expect(wrapper.find('.stub-router-view').exists()).toBe(true)
  })

  it('opens the menu of a bottom bar upwards', () => {
    const store = useLayoutStore()
    store.navPosition = 'bottom'
    wrapper = mount(AppLayout, getMountOptions())
    expect(wrapper.find('.stub-menubar').attributes('opens-up')).toBeDefined()
  })

  it('is exactly the viewport high, with <main> as the only scroller', () => {
    const store = useLayoutStore()
    for (const position of ['top', 'left'] as const) {
      store.navPosition = position
      wrapper = mount(AppLayout, getMountOptions())
      const shell = wrapper.element as HTMLElement
      expect(shell.classList).toContain('h-dvh')
      expect(shell.classList).toContain('overflow-hidden')
      expect(shell.classList).not.toContain('min-h-dvh')
      const main = wrapper.find('main').element
      // min-h-0: in the column of a top or bottom bar, a flex item would
      // otherwise grow with its content instead of scrolling.
      expect([...main.classList]).toEqual(
        expect.arrayContaining(['flex-1', 'min-h-0', 'min-w-0', 'overflow-auto', 'relative']),
      )
      wrapper.unmount()
      wrapper = null
    }
  })

  it('gives <main> the focus on opening and on a new page, never on a query change', async () => {
    useLayoutStore().navPosition = 'left'
    wrapper = mount(AppLayout, getMountOptions())
    const main = wrapper.find('main').element as HTMLElement
    expect(main.tabIndex).toBe(-1)
    expect(document.activeElement).toBe(main)

    // Focus inside the page stays where it is, also when the query changes.
    const input = wrapper.find('input').element as HTMLInputElement
    input.focus()
    await router.replace('/?q=milk')
    await new Promise((r) => setTimeout(r))
    expect(document.activeElement).toBe(input)

    // Focus outside the content (a link in the navigation) moves to <main> on a new page.
    const link = document.createElement('a')
    link.href = '#'
    document.body.append(link)
    link.focus()
    await router.push('/transactions')
    await new Promise((r) => setTimeout(r))
    expect(document.activeElement).toBe(main)
  })

  it('APP-09.1 opens a new page at the top of <main>, and keeps the offset on a query change', async () => {
    useLayoutStore().navPosition = 'left'
    wrapper = mount(AppLayout, getMountOptions())
    const main = wrapper.find('main').element as HTMLElement
    main.scrollTop = 300
    await router.replace('/?q=milk')
    await new Promise((r) => setTimeout(r))
    expect(main.scrollTop).toBe(300)

    await router.push('/transactions')
    await new Promise((r) => setTimeout(r))
    expect(main.scrollTop).toBe(0)
  })
})
