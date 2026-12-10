import { describe, it, expect, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { mount } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { routes } from '../index'

// The routes load their views lazily, and a navigation resolves the view, so each push would transform
// and evaluate the real page and its whole component tree (about 5 s for Transactions on a busy machine,
// right at the test timeout). These tests are about the route table, not the pages: stub every view.
vi.mock('../../views/TransactionsView.vue', () => ({ default: {} }))
vi.mock('../../views/BudgetsView.vue', () => ({ default: {} }))
vi.mock('../../views/BudgetView.vue', () => ({ default: {} }))
vi.mock('../../views/ImportView.vue', () => ({ default: {} }))
vi.mock('../../views/AccountsView.vue', () => ({ default: {} }))
vi.mock('../../views/TagsView.vue', () => ({ default: {} }))
vi.mock('../../views/PageTwo.vue', () => ({ default: {} }))
vi.mock('../../views/AboutView.vue', () => ({ default: {} }))
vi.mock('../../views/SettingsView.vue', () => ({ default: {} }))
vi.mock('../../views/NotFoundView.vue', () => ({ default: {} }))

describe('router', () => {
  it('leads / to /transactions, keeping the query (the manifest shortcut)', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push('/?new=expense')
    expect(router.currentRoute.value.path).toBe('/transactions')
    expect(router.currentRoute.value.query).toEqual({ new: 'expense' })
  })

  it("has the Budgets page and a budget's page", async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push('/budgets')
    expect(router.currentRoute.value.name).toBe('budgets')
    expect(router.currentRoute.value.meta.title).toBe('Budgets')
    await router.push('/budgets/abc')
    expect(router.currentRoute.value.name).toBe('budget')
    expect(router.currentRoute.value.params.id).toBe('abc')
    expect(router.currentRoute.value.meta.title).toBe('Budget')
  })

  it('has the Import page', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push('/import')
    expect(router.currentRoute.value.name).toBe('import')
    expect(router.currentRoute.value.meta.title).toBe('Import')
  })

  it('APP-02.2 an unknown address shows Page not found with a way to Transactions', async () => {
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push('/no/such/page')
    expect(router.currentRoute.value.name).toBe('not-found')
    expect(router.currentRoute.value.meta.title).toBe('Page not found')
    // Known pages are not caught by it.
    await router.push('/accounts')
    expect(router.currentRoute.value.name).toBe('accounts')

    const { default: NotFoundView } = await vi.importActual<{ default: object }>(
      '../../views/NotFoundView.vue',
    )
    const shown = mount(NotFoundView, {
      global: { plugins: [router, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    expect(shown.text()).toContain('Page not found')
    expect(shown.text()).toContain('There is no page at this address.')
    const way = shown.find('a[href="/transactions"]')
    expect(way.exists()).toBe(true)
    expect(way.text()).toContain('Go to Transactions')
  })

  it('has no Home page any more', () => {
    expect(routes.some((r) => r.name === 'home')).toBe(false)
  })
})
