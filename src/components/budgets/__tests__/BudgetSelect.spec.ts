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

async function pick(props: Record<string, unknown> = {}) {
  return h.mount(BudgetSelect, { props: { inputId: 'budget', modelValue: null, ...props } })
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
  it('lists the live budgets with their look', async () => {
    await pick({ placeholder: 'Pick a budget' })
    expect(shown()).toBe('Pick a budget')
    const options = await optionsOf('budget')
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Food', 'Eating out', 'Work money'])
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
    expect(await labels()).toEqual(['Food', 'Work money'])
    await w.setProps({ modelValue: h.ids.eatingOut })
    expect(shown()).toBe('Eating out (archived)')
    expect(await labels()).toEqual(['Food', 'Eating out (archived)', 'Work money'])
  })

  it('a hidden budget still shows while it is the selected value', async () => {
    await archiveEatingOut(true)
    await pick({ modelValue: h.ids.eatingOut })
    expect(shown()).toBe('Eating out (archived)')
    expect(await labels()).toContain('Eating out (archived)')
  })

  it('offers Outside as null when asked', async () => {
    const w = await pick({ outside: true })
    expect(shown()).toBe('Outside')
    expect((await labels())[0]).toBe('Outside')
    await choose('budget', 'Food')
    await w.setProps({ modelValue: h.ids.foodBudget })
    expect(shown()).toBe('Food')
    await choose('budget', 'Outside')
    expect(w.emitted('update:modelValue')).toEqual([[h.ids.foodBudget], [null]])
  })

  it('leaves out the excluded ones', async () => {
    await pick({ exclude: [h.ids.foodBudget] satisfies ShortId[] })
    expect(await labels()).toEqual(['Eating out', 'Work money'])
  })
})
