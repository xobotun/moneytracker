import { describe, it, expect } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { routes } from '../index'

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

  it('has no Home page any more', () => {
    expect(routes.some((r) => r.name === 'home')).toBe(false)
  })
})
