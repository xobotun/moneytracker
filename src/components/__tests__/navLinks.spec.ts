import { describe, it, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import AppSidebar from '../AppSidebar.vue'
import AppMenubar from '../AppMenubar.vue'
import { useLayoutStore } from '@/stores/layout'

// Real PrimeVue components + a real router (no stubs): these tests check the
// rendered links and accessible names the user actually gets.

const Empty = { template: '<div />' }

async function makeRouter(path: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      '/transactions',
      '/import',
      '/budgets',
      '/budgets/:id',
      '/accounts',
      '/tags',
      '/settings',
    ].map((p) => ({
      path: p,
      component: Empty,
    })),
  })
  await router.push(path)
  await router.isReady()
  return router
}

function mountWith(component: object, pinia: Pinia, router: Router) {
  return mount(component, {
    global: { plugins: [pinia, router, [PrimeVue, { theme: { preset: Aura } }]] },
  })
}

describe('navigation links and accessible names', () => {
  let pinia: Pinia

  beforeAll(() => {
    // PrimeVue's Menubar queries matchMedia for its mobile breakpoint; jsdom has none.
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
  })

  afterAll(() => {
    vi.unstubAllGlobals()
  })

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
  })

  describe('AppSidebar', () => {
    it('renders nav items as real links and marks the current page', async () => {
      useLayoutStore().collapseMode = 'always-expanded'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/tags'))

      expect(wrapper.find('a[href="/transactions"]').exists()).toBe(true)
      expect(wrapper.find('a[href="/tags"]').attributes('aria-current')).toBe('page')
      expect(wrapper.find('a[href="/accounts"]').attributes('aria-current')).toBeUndefined()
    })

    it('APP-01.15 lists exactly Transactions, Import, Budgets, Accounts, Tags and the Settings cog', async () => {
      useLayoutStore().collapseMode = 'always-expanded'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/transactions'))

      const hrefs = wrapper.findAll('nav a').map((a) => a.attributes('href'))

      expect(hrefs).toEqual([
        '/transactions',
        '/import',
        '/budgets',
        '/accounts',
        '/tags',
        '/settings',
      ])
    })

    it('lists Transactions first, the page used most', async () => {
      useLayoutStore().collapseMode = 'always-expanded'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/transactions'))

      const links = wrapper.findAll('nav a')
      expect(links[0]?.attributes('href')).toBe('/transactions')
      expect(links[0]?.text()).toContain('Transactions')
      expect(links[0]?.attributes('aria-current')).toBe('page')
      expect(useLayoutStore().navItems[0]).toEqual({
        label: 'Transactions',
        icon: 'pi pi-list',
        route: '/transactions',
      })
    })

    it('lists Import right after Transactions', async () => {
      useLayoutStore().collapseMode = 'always-expanded'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/import'))

      const links = wrapper.findAll('nav a')
      expect(links[1]?.attributes('href')).toBe('/import')
      expect(links[1]?.text()).toContain('Import')
      expect(links[1]?.attributes('aria-current')).toBe('page')
      expect(useLayoutStore().navItems[1]).toEqual({
        label: 'Import',
        icon: 'pi pi-download',
        route: '/import',
      })
    })

    it('lists Budgets right after Import', async () => {
      useLayoutStore().collapseMode = 'always-expanded'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/budgets'))

      const links = wrapper.findAll('nav a')
      expect(links[2]?.attributes('href')).toBe('/budgets')
      expect(links[2]?.text()).toContain('Budgets')
      expect(links[2]?.attributes('aria-current')).toBe('page')
      expect(useLayoutStore().navItems[2]).toEqual({
        label: 'Budgets',
        icon: 'pi pi-chart-pie',
        route: '/budgets',
      })
    })

    it("marks Budgets on a budget's page too", async () => {
      useLayoutStore().collapseMode = 'always-expanded'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/budgets/food'))

      expect(wrapper.find('a[href="/budgets"]').attributes('aria-current')).toBe('page')
      expect(wrapper.find('a[href="/budgets"]').classes()).toContain('font-semibold')
      expect(wrapper.find('a[href="/transactions"]').attributes('aria-current')).toBeUndefined()
    })

    it("APP-01.11 the collapsed sidebar marks the current page's item", async () => {
      useLayoutStore().collapseMode = 'always-collapsed'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/accounts'))

      const current = wrapper.find('a[href="/accounts"]')
      expect(current.text()).toBe('') // icons only
      expect(current.classes()).toContain('bg-gray-200')
      expect(current.find('span').classes()).toContain('text-sky-700')
      for (const other of ['/transactions', '/import', '/budgets', '/tags']) {
        const link = wrapper.find(`a[href="${other}"]`)
        expect(link.classes()).not.toContain('bg-gray-200')
        expect(link.find('span').classes()).not.toContain('text-sky-700')
      }
    })

    it('has no Home: the app opens on Transactions', async () => {
      useLayoutStore().collapseMode = 'always-expanded'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/transactions'))
      expect(wrapper.find('a[href="/"]').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('Home')
    })

    it('links to Settings', async () => {
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/transactions'))
      expect(wrapper.find('a[href="/settings"]').exists()).toBe(true)
    })

    it('gives the collapsed, icon-only controls accessible names', async () => {
      useLayoutStore().collapseMode = 'always-collapsed'
      const wrapper = mountWith(AppSidebar, pinia, await makeRouter('/transactions'))

      expect(wrapper.find('nav').attributes('aria-label')).toBeTruthy()
      expect(wrapper.find('a[href="/transactions"]').attributes('aria-label')).toBe('Transactions')
      expect(wrapper.find('a[href="/settings"]').attributes('aria-label')).toBe('Settings')
      const toggle = wrapper
        .findAll('button')
        .find((b) => b.attributes('aria-label')?.includes('sidebar'))
      expect(toggle?.attributes('aria-label')).toBe('Expand sidebar')
    })
  })

  describe('AppMenubar', () => {
    it('renders nav items as real links and marks the current page', async () => {
      const wrapper = mountWith(AppMenubar, pinia, await makeRouter('/accounts'))

      expect(wrapper.find('a[href="/accounts"]').attributes('aria-current')).toBe('page')
      expect(wrapper.find('a[href="/tags"]').attributes('aria-current')).toBeUndefined()
    })

    it("marks Budgets on a budget's page too", async () => {
      const wrapper = mountWith(AppMenubar, pinia, await makeRouter('/budgets/food'))

      expect(wrapper.find('a[href="/budgets"]').attributes('aria-current')).toBe('page')
      expect(wrapper.find('a[href="/budgets"]').classes()).toContain('font-semibold')
    })

    it('links to Settings with an accessible name', async () => {
      const wrapper = mountWith(AppMenubar, pinia, await makeRouter('/transactions'))
      expect(wrapper.find('a[href="/settings"]').attributes('aria-label')).toBe('Settings')
    })
  })
})
