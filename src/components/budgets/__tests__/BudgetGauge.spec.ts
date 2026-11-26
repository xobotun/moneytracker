import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import type { BudgetPeriodView } from '@/budgets/engine'
import { EUR, periodView } from '@/budgets/__tests__/fixtures'
import { formatApprox, formatMoney } from '@/format/currency'
import { useLayoutStore } from '@/stores/layout'
import type { BudgetGaugeLook } from '@/stores/layout-types'
import BudgetGauge from '../BudgetGauge.vue'
import { setupHarness, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

/** Food's shown period as the store works it out now. */
const food = (): BudgetPeriodView => h.store.view(h.ids.foodBudget)!.shown!

async function draw(view: BudgetPeriodView, look: BudgetGaugeLook = 'bar') {
  const wrapper = await h.mount(BudgetGauge, { props: { view, look, today: h.store.today } })
  return wrapper.get('[role=img]')
}

const parts = (root: { findAll(s: string): { attributes(n: string): string | undefined }[] }) =>
  root
    .findAll('[data-part]')
    .map((p) => p.attributes('data-part'))
    .sort()

describe('BudgetGauge', () => {
  it('draws spent, booked and the pace tick', async () => {
    await h.expense(50, h.ids.food, '2026-11-20') // booked for later
    const gauge = await draw(food())
    expect(gauge.get('[data-part=spent]').attributes('style')).toContain('width: 61.43%')
    expect(gauge.get('[data-part=booked]').attributes('style')).toContain('width: 7.14%')
    expect(gauge.get('[data-part=pace]').attributes('style')).toContain('left: 46.67%')
    expect(gauge.find('[data-part=limit]').exists()).toBe(true)
    expect(gauge.find('[data-part=over-spent]').exists()).toBe(false)
    expect(gauge.attributes('data-tone')).toBe('neutral')
  })

  it('turns amber past the first threshold and red past the limit', async () => {
    await h.expense(170, h.ids.food, '2026-11-12') // 600 of 700
    expect((await draw(food())).attributes('data-tone')).toBe('warning')
    await h.expense(150, h.ids.food, '2026-11-20') // 750 by the end
    const over = await draw(food())
    expect(over.attributes('data-tone')).toBe('over')
    expect(over.find('[data-part=over-booked]').exists()).toBe(true)
    expect(over.find('[data-part=over-spent]').exists()).toBe(false)
    expect(over.attributes('aria-label')).toContain('over the limit')
  })

  it('follows the thresholds set on this device', async () => {
    useLayoutStore().budgetThresholds = [0.5, 1]
    expect((await draw(food())).attributes('data-tone')).toBe('warning')
  })

  it('an at least budget shows no warning colour mid-period', async () => {
    const view = periodView({ settings: { limit_kind: 'at_least' }, spent: 665 })
    const gauge = await draw(view)
    expect(gauge.attributes('data-tone')).toBe('neutral')
    expect(gauge.attributes('aria-label')).toBe(
      `95 % of the target, still running: ${formatMoney(EUR(665))} of ${formatApprox({ value: 700, currency: 'EUR' })} allotted`,
    )
  })

  it('names no amount while amounts are hidden', async () => {
    useLayoutStore().hideAmounts = true
    const gauge = await draw(food())
    const label = gauge.attributes('aria-label')!
    expect(label).toBe('61 % of the limit, within')
    // Everything a reader or a hover could show; class names (text-gray-700) are not amounts.
    for (const html of [label, gauge.html().replace(/class="[^"]*"/g, '')]) {
      expect(html).not.toContain('430')
      expect(html).not.toContain('700')
    }
    useLayoutStore().hideAmounts = false
    await new Promise((r) => setTimeout(r, 0))
    expect(gauge.attributes('aria-label')).toContain(formatMoney(EUR(430)))
  })

  it('says at least and names the currency without a rate', async () => {
    await h.expense(moneyAmount(500000, 2, 'KZT'), h.ids.food, '2026-11-12')
    const view = food()
    expect(view.by_end).toMatchObject({ value: 430, relation: '≥', missing_rates: ['KZT'] })
    const label = (await draw(view)).attributes('aria-label')!
    expect(label).toMatch(/^at least 61 % of the limit, within/)
    expect(label).toContain('no KZT → EUR rate')
  })

  it('words the amount as allotted, never as available', async () => {
    const label = (await draw(food())).attributes('aria-label')!
    expect(label).toMatch(/of .+ allotted$/)
    expect(label).not.toContain('available')
  })

  it("titles the dial's pace and limit ticks for hover", async () => {
    const gauge = await draw(food(), 'dial')
    const title = (part: string) => gauge.get(`[data-part=${part}] title`).text()
    expect(title('pace')).toBe('Pace')
    expect(title('limit')).toBe('Limit')
  })

  it('a row-size dial carries no verdict and no hint: the page adds those beside it', async () => {
    const wrapper = await h.mount(BudgetGauge, {
      props: { view: food(), look: 'dial', today: h.store.today, size: 'row' },
    })
    expect(wrapper.find('[data-verdict]').exists()).toBe(false)
    expect(wrapper.find('[data-info-hint]').exists()).toBe(false)
  })

  it('the dial draws the same parts', async () => {
    for (const view of [
      periodView({ spent: 430, booked: 50 }),
      periodView({ spent: 750, booked: 50 }),
      periodView({ spent: 650, booked: 100 }),
    ]) {
      const bar = parts(await draw(view, 'bar'))
      const dial = parts(await draw(view, 'dial'))
      expect(dial).toEqual(bar)
      expect(bar.length).toBeGreaterThan(3)
    }
  })

  it('draws no fill for an envelope or a total with no number', async () => {
    const envelope = await draw(periodView({ settings: { flow: 'nothing', limit: null } }))
    expect(parts(envelope)).toEqual([])
    const noNumber = { value: null, exact: null, relation: '≈' as const, missing_rates: ['KZT'] }
    const unknown = await draw(
      periodView({ totals: { spent: noNumber, by_end: noNumber } }),
      'dial',
    )
    expect(parts(unknown)).toEqual([])
    expect(unknown.attributes('aria-label')).toMatch(
      /^No number by the end, .+ allotted; no KZT → EUR rate$/,
    )
  })
})
