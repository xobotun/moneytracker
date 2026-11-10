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

  it('has no Home page any more', () => {
    expect(routes.some((r) => r.name === 'home')).toBe(false)
  })
})
