import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EUR, settings } from '@/budgets/__tests__/fixtures'
import { formatShortDate } from '@/format/date'
import { useLayoutStore } from '@/stores/layout'
import BudgetsView from '@/views/BudgetsView.vue'
import { toneText } from '../calendarModel'
import { GAUGE_COLOURS } from '../gaugeModel'
import { allOf, setupHarness, tagCondition, teardownHarness, type Harness } from './harness'

// The route loads the budget's page lazily; a cold import can outlast a waitFor, and these tests
// are about the dials, not that page.
vi.mock('@/views/BudgetView.vue', () => ({ default: {} }))
vi.mock('@/db/init', async () => (await import('./dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
  useLayoutStore().budgetsPageView = 'dials'
})
afterEach(() => teardownHarness(h))

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

/** The dials' sections as "label: budgets", in the order drawn. */
const sections = () =>
  [...document.querySelectorAll<HTMLElement>('[data-dials-group]')].map(
    (s) =>
      `${s.getAttribute('aria-label')}: ${[...s.querySelectorAll('[data-budget-tile]')]
        .map((r) => text(r.querySelector('[data-budget-name]')))
        .join(', ')}`,
  )

const tileOf = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-budget-tile]')].find(
    (t) => text(t.querySelector('[data-budget-name]')) === name,
  )!

/** An envelope in Household: no limit, no period. */
async function envelope(name: string) {
  const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
  h.tick()
  const made = await h.store.createBudget(
    { name, colour: null, icon: null },
    { ...food, flow: 'nothing', limit: null, period_id: null, pace: 'off' },
    '2026-10-01',
  )
  h.tick()
  await h.store.arrange(
    (a) => ({
      groups: a.groups.map((g) =>
        g.group_id === h.ids.household ? { ...g, budget_ids: [...g.budget_ids, made.id] } : g,
      ),
      ungrouped: a.ungrouped,
    }),
    'all_history',
    h.store.view(h.ids.foodBudget)!.shown!.period,
  )
  return made
}

describe('BudgetsDials', () => {
  it('every listed budget is a dial in its group, in the order List shows them', async () => {
    await h.mount(BudgetsView)
    expect(document.querySelector('[data-budget-list]')).toBeNull()
    expect(sections()).toEqual(['Personal: Work money', 'Household: Food, Eating out'])
  })

  it("a dial opens its budget's page on the date shown", async () => {
    await h.mount(BudgetsView, { path: '/budgets?date=2026-10-15' })
    tileOf('Food').click()
    await h.router!.isReady()
    await vi.waitFor(() => expect(h.router!.currentRoute.value.name).toBe('budget'))
    const route = h.router!.currentRoute.value
    expect(route.path).toBe(`/budgets/${h.ids.foodBudget}`)
    expect(route.query.date).toBe('2026-10-15')
  })

  it('an envelope sits in its group as a dial that says what it holds', async () => {
    const fund = await envelope('Holiday fund')
    await h.mount(BudgetsView)
    const tile = tileOf('Holiday fund')
    expect(tile.getAttribute('data-budget-id')).toBe(fund.id)
    expect(tile.closest('[data-dials-group]')!.getAttribute('aria-label')).toBe('Household')
    expect(tile.querySelector('[role="img"]')!.getAttribute('data-kind')).toBe('envelope')
    expect(text(tile.querySelector('[data-verdict]'))).toMatch(/^holds/)
  })

  it("a verdict is in its tone's readable shade, not the gauge's bar colour", async () => {
    h.tick()
    await h.store.createBudget(
      { name: 'Tight food', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), limit: EUR(500), period_id: h.ids.month }),
      '2026-10-01',
    )
    await h.mount(BudgetsView)
    const verdict = tileOf('Tight food').querySelector('[data-verdict]')!
    // 427 of 500 is past the 80 % threshold: amber.
    for (const c of toneText('warning').split(' ')) expect(verdict.className).toContain(c)
    expect(verdict.className).not.toContain(GAUGE_COLOURS.spent.warning.split(' ')[0])
  })

  it('a budget that starts later says so', async () => {
    h.tick()
    await h.store.createBudget(
      { name: 'Gifts', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
      '2026-12-01',
    )
    await h.mount(BudgetsView)
    const tile = tileOf('Gifts')
    expect(text(tile.querySelector('[data-verdict]'))).toBe(
      `Starts ${formatShortDate('2026-12-01', '2026-11-14')}`,
    )
    expect(tile.querySelector('[role="img"]')).toBeNull()
  })

  it('Hide amounts leaves no amount in the dials', async () => {
    await envelope('Holiday fund')
    useLayoutStore().hideAmounts = true
    await h.mount(BudgetsView)
    const dials = document.querySelector<HTMLElement>('[data-dials]')!
    expect(dials.textContent).not.toContain('€')
    expect(text(tileOf('Holiday fund').querySelector('[data-verdict]'))).toMatch(/^holds/)
    for (const el of dials.querySelectorAll('[title], [aria-label]')) {
      expect(el.getAttribute('title') ?? '').not.toContain('€')
      expect(el.getAttribute('aria-label') ?? '').not.toContain('€')
    }
    useLayoutStore().hideAmounts = false
  })

  it('uses two columns by default', async () => {
    await h.mount(BudgetsView)
    expect(tileOf('Food').parentElement!.className).toContain('grid-cols-2')
  })
})
