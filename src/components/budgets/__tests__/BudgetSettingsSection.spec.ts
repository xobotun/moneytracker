import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useLayoutStore } from '@/stores/layout'
import { LayoutKeys } from '@/stores/layout-types'
import { choose, input, pageText, settle } from '@/components/tags/__tests__/dom'
import BudgetSettingsSection from '../BudgetSettingsSection.vue'
import { held } from './dbInitMock'
import { setupHarness, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

/** Types `text` into the thresholds field and leaves it (a change event). */
async function typeThresholds(text: string) {
  const field = input('budget-thresholds')
  field.value = text
  field.dispatchEvent(new Event('input'))
  field.dispatchEvent(new Event('change'))
  await settle()
}

describe('BudgetSettingsSection', () => {
  it('saves the gauge looks and thresholds on this device', async () => {
    await h.mount(BudgetSettingsSection)
    const layout = useLayoutStore()
    expect(input('budget-thresholds').value).toBe('80, 100')

    await choose('budget-list-gauge', 'Dials')
    expect(layout.budgetListGauge).toBe('dial')
    expect(await held.settings!.get(LayoutKeys.budgetListGauge)).toBe('dial')

    await choose('budget-page-gauge', 'Bar')
    expect(layout.budgetPageGauge).toBe('bar')
    expect(await held.settings!.get(LayoutKeys.budgetPageGauge)).toBe('bar')

    await typeThresholds('50, 90')
    expect(layout.budgetThresholds).toEqual([0.5, 0.9])
    expect(await held.settings!.get(LayoutKeys.budgetThresholds)).toEqual([0.5, 0.9])
    expect(input('budget-thresholds').value).toBe('50, 90')
  })

  it('APP-08.6 names a gauge select by its visible label, not by its value', async () => {
    await h.mount(BudgetSettingsSection)
    const selects: [string, string][] = [
      ['budget-list-gauge', 'Gauges in lists'],
      ['budget-page-gauge', "Gauge on a budget's page"],
    ]
    for (const [id, label] of selects) {
      const combobox = document.getElementById(id)!
      expect(combobox.getAttribute('role')).toBe('combobox')
      const named = combobox.getAttribute('aria-labelledby')
      expect(named, id).not.toBeNull()
      expect(document.getElementById(named ?? '')?.textContent).toBe(label)
    }
  })

  it('refuses thresholds out of order and keeps the stored ones', async () => {
    await h.mount(BudgetSettingsSection)
    await typeThresholds('100, 80')
    expect(pageText()).toContain('List them smallest first, each above the one before: 80, 100.')
    expect(input('budget-thresholds').getAttribute('aria-invalid')).toBe('true')
    expect(useLayoutStore().budgetThresholds).toEqual([0.8, 1])
    expect(await held.settings!.get(LayoutKeys.budgetThresholds)).toBeNull()

    // A good value clears the message.
    await typeThresholds('70, 100')
    expect(pageText()).not.toContain('each above the one before')
    expect(useLayoutStore().budgetThresholds).toEqual([0.7, 1])
  })

  it('says when a save failed and shows the setting as it was', async () => {
    await h.mount(BudgetSettingsSection)
    vi.spyOn(held.settings!, 'set').mockRejectedValue(new Error('disk full'))
    await choose('budget-list-gauge', 'Dials')
    expect(useLayoutStore().budgetListGauge).toBe('bar')
    expect(pageText()).toContain('Could not save the setting (disk full); it was changed back.')

    await typeThresholds('50, 90')
    expect(useLayoutStore().budgetThresholds).toEqual([0.8, 1])
    expect(input('budget-thresholds').value).toBe('80, 100')
  })
})
