import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config, type VueWrapper } from '@vue/test-utils'
import type { Budget } from '@/budgets/types'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import PeriodStartDialog from '../PeriodStartDialog.vue'
import { escapeInPopover, setupHarness, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

const food = (): Budget => h.store.budgets.find((b) => b.id === h.ids.foodBudget)!
const open = (): Promise<VueWrapper> =>
  h.mount(PeriodStartDialog, {
    props: { visible: true, budget: food(), periodId: h.ids.month },
  })
const starts = () => h.store.periodStarts.map((s) => [s.budget_id, s.date])

async function onDate(day: string, scope: 'all' | 'one') {
  input('period-start-on-date').click()
  await settle()
  await type('period-start-date', day)
  // Leaving the field commits the day typed.
  input('period-start-date').dispatchEvent(new Event('blur'))
  await settle()
  input(`period-start-${scope}`).click()
  await settle()
}

// Final review P2: a start by hand never re-cuts a closed period unasked.
describe('PeriodStartDialog', () => {
  it('starts on a day of the period holding today without asking more', async () => {
    const w = await open()
    await onDate('2026-11-10', 'all')
    expect(input('period-start-rewrite')).toBeNull()
    button('Start').click()
    await settle()
    expect(starts()).toEqual([[null, '2026-11-10']])
    const done = w.emitted('done') as [{ id: string; date: string }][]
    expect(done[0]![0]).toMatchObject({ date: '2026-11-10' })
  })

  it('asks for rewrite history before a day in a closed period', async () => {
    const w = await open()
    await onDate('2026-10-10', 'all')
    expect(pageText()).toContain('before this period')
    expect(button('Start').disabled).toBe(true)
    await type('period-start-rewrite', 'rewrite')
    expect(button('Start').disabled).toBe(true)
    await type('period-start-rewrite', 'rewrite history')
    button('Start').click()
    await settle()
    expect(starts()).toEqual([[null, '2026-10-10']])
    expect(w.emitted('done')).toHaveLength(1)
  })

  it("counts one budget's floor from its own period", async () => {
    await h.store.startPeriod(h.ids.month, h.ids.foodBudget, '2026-11-10')
    await open()
    await onDate('2026-11-05', 'all')
    expect(input('period-start-rewrite')).toBeNull()
    input('period-start-one').click()
    await settle()
    expect(input('period-start-rewrite')).not.toBeNull()
  })

  describe('with real transitions (a Dialog listens for Escape once it has entered)', () => {
    const stubs = config.global.stubs
    beforeEach(() => {
      config.global.stubs = { ...stubs, transition: false }
    })
    afterEach(() => {
      config.global.stubs = stubs
    })

    it('Escape in its calendar closes the calendar, not the dialog', async () => {
      const w = await open()
      input('period-start-on-date').click()
      await settle()
      const pick = button('Pick a date')
      pick.click()
      await settle()
      expect(pick.getAttribute('aria-expanded')).toBe('true')
      await escapeInPopover()
      await settle()
      expect(pick.getAttribute('aria-expanded')).toBe('false')
      expect(w.emitted('update:visible')).toBeUndefined()
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))
      await settle()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })
  })
})
