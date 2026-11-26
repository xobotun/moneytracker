import { describe, expect, it, vi } from 'vitest'
import BudgetSettingsSection from '../BudgetSettingsSection.vue'
import { setupHarness, teardownHarness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The harness is test code; this checks what the specs that remount rely on.
describe('the budgets test harness', () => {
  it('teardown skips a wrapper the test already unmounted', async () => {
    const h = await setupHarness()
    const left = await h.mount(BudgetSettingsSection)
    left.unmount() // a page left, then entered again
    const entered = await h.mount(BudgetSettingsSection)
    const unmountLeft = vi.spyOn(left, 'unmount')
    const unmountEntered = vi.spyOn(entered, 'unmount')
    await teardownHarness(h)
    expect(unmountLeft).not.toHaveBeenCalled()
    expect(unmountEntered).toHaveBeenCalledOnce()
    expect(document.body.innerHTML).toBe('')
  })
})
