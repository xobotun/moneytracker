import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShortId } from '@/db/shortId'
import { choose, input, optionsOf, settle } from '@/components/tags/__tests__/dom'
import BudgetSelect from '../BudgetSelect.vue'
import { setupHarness, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

/** Mounts the picker with nothing picked (`undefined`, as an unset draft side binds it), unless `props` say otherwise. */
async function pick(props: Record<string, unknown> = {}) {
  return h.mount(BudgetSelect, { props: { inputId: 'budget', labelledby: 'budget-label', modelValue: undefined, ...props } })
}

/** The option labels, opening the list and closing it again. */
async function labels(): Promise<(string | undefined)[]> {
  const list = (await optionsOf('budget')).map((o) => o.textContent?.trim())
  ;(input('budget').closest('.p-select') as HTMLElement).click()
  await settle()
  return list
}

/** What the Select shows as picked. */
const shown = () =>
  input('budget').closest('.p-select')?.querySelector('.p-select-label')?.textContent?.trim()

/** Archives Eating out (it stops today), hidden from the archived list too when asked. */
async function archiveEatingOut(hide: boolean) {
  const today = h.store.today
  const period = h.store.periodsOf(h.ids.eatingOut, today, today)[0]!
  await h.store.archive(h.ids.eatingOut, 'stop_today', period)
  if (hide) await h.store.hide(h.ids.eatingOut)
}

describe('BudgetSelect', () => {
  it('lists the live budgets with their look, in page order', async () => {
    await pick()
    expect(shown()).toBe('Choose a budget')
    const options = await optionsOf('budget')
    // Personal (Work money) above Household (Food, Eating out), not the order they were made in.
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Work money', 'Food', 'Eating out'])
    for (const option of options) expect(option.querySelector('[data-face]')).not.toBeNull()
  })

  it('shows the picked budget with its look, and emits its id', async () => {
    const w = await pick()
    await choose('budget', 'Eating out')
    expect(w.emitted('update:modelValue')).toEqual([[h.ids.eatingOut]])
    await w.setProps({ modelValue: h.ids.eatingOut })
    expect(shown()).toBe('Eating out')
    expect(input('budget').closest('.p-select')?.querySelector('[data-face]')).not.toBeNull()
  })

  it('shows an archived or hidden budget only while it is selected, labelled (archived)', async () => {
    await archiveEatingOut(false)
    const w = await pick()
    expect(await labels()).toEqual(['Work money', 'Food'])
    await w.setProps({ modelValue: h.ids.eatingOut })
    expect(shown()).toBe('Eating out (archived)')
    // Archived last.
    expect(await labels()).toEqual(['Work money', 'Food', 'Eating out (archived)'])
  })

  it('a hidden budget still shows while it is the selected value', async () => {
    await archiveEatingOut(true)
    await pick({ modelValue: h.ids.eatingOut })
    expect(shown()).toBe('Eating out (archived)')
    expect(await labels()).toContain('Eating out (archived)')
  })

  it('shows its own placeholder when given one', async () => {
    await pick({ placeholder: 'Pick a budget' })
    expect(shown()).toBe('Pick a budget')
  })

  it('an unpicked side reads as the placeholder, never as Outside', async () => {
    const warn = vi.spyOn(console, 'warn')
    const w = await pick({ outside: true })
    // undefined is a value the model takes, not a missing or wrong prop.
    expect(warn.mock.calls.flat().join(' ')).not.toContain('modelValue')
    expect(shown()).toBe('Choose a budget')
    await w.setProps({ modelValue: null })
    expect(shown()).toBe('Outside')
    await w.setProps({ modelValue: undefined })
    expect(shown()).toBe('Choose a budget')
  })

  it('offers Outside as null when asked', async () => {
    const w = await pick({ outside: true })
    expect((await labels())[0]).toBe('Outside')
    await choose('budget', 'Outside')
    await w.setProps({ modelValue: null })
    expect(shown()).toBe('Outside')
    await choose('budget', 'Food')
    await w.setProps({ modelValue: h.ids.foodBudget })
    expect(shown()).toBe('Food')
    expect(w.emitted('update:modelValue')).toEqual([[null], [h.ids.foodBudget]])
  })

  it('without Outside, null is nothing picked and Outside is not offered', async () => {
    await pick({ modelValue: null })
    expect(shown()).toBe('Choose a budget')
    expect(await labels()).toEqual(['Work money', 'Food', 'Eating out'])
  })

  it('leaves out the excluded ones', async () => {
    await pick({ exclude: [h.ids.foodBudget] satisfies ShortId[] })
    expect(await labels()).toEqual(['Work money', 'Eating out'])
  })

  it('follows the page order in effect today, whatever date the page shows', async () => {
    const today = h.store.arrangements[0]!.arrangement
    h.tick()
    await h.repos.groups.replaceArrangements([
      { from: '2026-10-01', value: today },
      {
        from: '2026-12-01',
        value: { groups: [], ungrouped: [h.ids.eatingOut, h.ids.foodBudget, h.ids.workMoney] },
      },
    ])
    await h.store.load()
    h.store.shownDate = '2026-12-14'
    await settle()
    await pick()
    expect(await labels()).toEqual(['Work money', 'Food', 'Eating out'])
  })
})
