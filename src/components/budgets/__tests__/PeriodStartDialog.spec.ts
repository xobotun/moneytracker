import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config, type VueWrapper } from '@vue/test-utils'
import type { Budget } from '@/budgets/types'
import { EUR } from '@/budgets/__tests__/fixtures'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import { formatMoney } from '@/format/currency'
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

const previews = () =>
  [...document.querySelectorAll('[data-preview]')].map((e) =>
    (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
  )

/** Work money: 250 for November only (its own start on 18 Nov is the date used below). */
async function workMoney(): Promise<void> {
  const nov = h.store.periodsOf(h.ids.workMoney, '2026-11-14', '2026-11-14')[0]!
  await h.store.changeSettings(
    h.ids.workMoney,
    (s) => ({ ...s, limit: EUR(250) }),
    'this_only',
    nov,
  )
}
const openWork = (): Promise<VueWrapper> =>
  h.mount(PeriodStartDialog, {
    props: {
      visible: true,
      budget: h.store.budgets.find((b) => b.id === h.ids.workMoney)!,
      periodId: h.ids.month,
    },
  })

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
    // The whole month's floor is 1 Nov: 5 Nov is not before it (it asks for another reason,
    // BUDGET-05.9 row 16, below).
    expect(pageText()).not.toContain('before this period')
    input('period-start-one').click()
    await settle()
    expect(pageText()).toContain('before this period')
    expect(input('period-start-rewrite')).not.toBeNull()
  })

  it('BUDGET-05.10 the start question says why rewrite history is needed', async () => {
    await h.store.startPeriod(h.ids.month, h.ids.foodBudget, '2026-11-10')
    await open()
    await onDate('2026-11-05', 'all')
    input('period-start-one').click()
    await settle()
    const why = document.querySelector('[data-rewrite-why]')
    expect(why?.textContent).toContain('Why you type it')
    expect(why?.textContent).toContain('cuts into periods that have already closed')
    expect(why?.id).toBe('period-start-rewrite-why')
    expect(document.getElementById('period-start-rewrite')?.getAttribute('aria-describedby')).toBe('period-start-rewrite-why')
  })

  // A1's table, row 16 (BUDGET-05.9): Food's own start on 10 Nov made its closed period 1–9 Nov,
  // which counts the harness's 100.00 € (2 Nov) and 200.00 € (5 Nov). Starting the whole month
  // again on 5 Nov, inside the month holding today, cuts that closed period at 5 Nov.
  it("BUDGET-05.9 a start inside the current period that re-cuts another budget's closed period lists it and needs rewrite history (row 16)", async () => {
    await h.store.startPeriod(h.ids.month, h.ids.foodBudget, '2026-11-10')
    const w = await h.mount(PeriodStartDialog, {
      props: {
        visible: true,
        budget: h.store.budgets.find((b) => b.id === h.ids.eatingOut)!,
        periodId: h.ids.month,
      },
    })
    await onDate('2026-11-05', 'all')
    const listed = [
      ...document.querySelectorAll('[aria-label="Budgets whose past changes"] [data-budget]'),
    ].map((li) => (li.textContent ?? '').replace(/\s+/g, ' '))
    expect(listed).toEqual([
      expect.stringContaining(`${formatMoney(EUR(300))} → ${formatMoney(EUR(100))}`),
    ])
    expect(listed[0]).toContain('Food')
    expect(pageText()).not.toContain('before this period')
    expect(button('Start').disabled).toBe(true)
    expect(button('Start').classList).toContain('p-button-danger')
    await type('period-start-rewrite', 'rewrite history')
    button('Start').click()
    await settle()
    expect(starts()).toContainEqual([null, '2026-11-05'])
    expect(starts()).toHaveLength(2)
    expect(w.emitted('done')).toHaveLength(1)
  })

  // Row 16 again: only "rewrite history" exactly lets the start go, and Cancel writes nothing.
  it.each(['Rewrite history', 'rewrite history ', 'rewrite  history', 'rewrite histor'])(
    'BUDGET-05.9 a start that re-cuts a closed period accepts only "rewrite history" exactly, not %j; Cancel starts nothing (row 16)',
    async (near) => {
      await h.store.startPeriod(h.ids.month, h.ids.foodBudget, '2026-11-10')
      const w = await h.mount(PeriodStartDialog, {
        props: {
          visible: true,
          budget: h.store.budgets.find((b) => b.id === h.ids.eatingOut)!,
          periodId: h.ids.month,
        },
      })
      await onDate('2026-11-05', 'all')
      await type('period-start-rewrite', near)
      expect(button('Start').disabled).toBe(true)
      button('Start').click()
      await settle()
      expect(starts()).toEqual([[h.ids.foodBudget, '2026-11-10']])
      expect(w.emitted('done')).toBeUndefined()
      button('Cancel').click()
      await settle()
      expect(starts()).toEqual([[h.ids.foodBudget, '2026-11-10']])
      expect(w.emitted('done')).toBeUndefined()
    },
  )

  // Z1 fix, item 2: on a day no period of the budget holds, Start reported success and did nothing.
  it('refuses at once a day no period of the budget holds, and Start stays refused', async () => {
    h.tick()
    const range = await h.store.createPeriod(
      'Trip',
      { kind: 'range', start: '2026-12-01', end: '2026-12-10' },
      '2020-01-01',
    )
    const settings = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    h.tick()
    const trip = await h.store.createBudget(
      { name: 'Trip', colour: null, icon: null },
      { ...settings, period_id: range.id },
      '2026-10-01',
    )
    await h.mount(PeriodStartDialog, {
      props: { visible: true, budget: trip, periodId: range.id },
    })
    const refusal = () => document.querySelector('[data-refusal]')?.textContent?.trim() ?? null
    // Now: today, 14 Nov, before the trip.
    expect(refusal()).toBe('No period of this budget holds 14 Nov.')
    expect(document.querySelector('fieldset[aria-invalid="true"] #period-start-now')).not.toBeNull()
    input('period-start-one').click()
    await settle()
    expect(button('Start').disabled).toBe(true)
    await onDate('2026-12-20', 'one')
    expect(refusal()).toBe('No period of this budget holds 20 Dec.')
    expect(input('period-start-date').getAttribute('aria-invalid')).toBe('true')
    expect(button('Start').disabled).toBe(true)
    // A day of the trip is taken.
    await onDate('2026-12-05', 'one')
    expect(refusal()).toBeNull()
    expect(input('period-start-date').getAttribute('aria-invalid')).toBeNull()
    expect(button('Start').disabled).toBe(false)
    expect(starts()).toEqual([])
  })

  describe('what it will do, before Start', () => {
    it('shows the resulting periods and limits before it starts', async () => {
      await workMoney()
      await openWork()
      await onDate('2026-11-18', 'one')
      expect(previews()).toEqual(['1 Nov – 17 Nov: 141.67€', '18 Nov – 30 Nov: 108.33€'])
      expect(document.querySelector('[data-preview] [title]')).not.toBeNull()
      input('period-start-runs-one-period').click()
      await settle()
      expect(previews().slice(0, 2)).toEqual([
        '1 Nov – 17 Nov: 141.67€',
        '18 Nov – 17 Dec: 250.00€',
      ])
      expect(previews()[2]).toMatch(/^18 Dec – 31 Dec: /)
      expect(starts()).toEqual([])
    })

    it('says where each choice ends and reaches the store with the choice', async () => {
      await workMoney()
      await openWork()
      await onDate('2026-11-18', 'one')
      expect(pageText()).toContain('Until this period would have ended (30 Nov)')
      expect(pageText()).toContain('One full period (until 17 Dec)')
      expect(input('period-start-runs-to-period-end').checked).toBe(true)
      const spy = vi.spyOn(h.store, 'startPeriod')
      input('period-start-runs-one-period').click()
      await settle()
      button('Start').click()
      await settle()
      expect(spy).toHaveBeenCalledWith(
        h.ids.month,
        h.ids.workMoney,
        '2026-11-18',
        false,
        'one_period',
      )
    })

    // Final review (Logic, cross-area 1): a one-off period has its own dates; the page offers no
    // Start there, and the store refuses one that reaches it.
    it("on a one-off period, Start shows the store's refusal and writes nothing", async () => {
      h.tick()
      const range = await h.store.createPeriod(
        'Trip',
        { kind: 'range', start: '2026-11-01', end: '2026-11-30' },
        '2026-10-01',
      )
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const trip = await h.store.createBudget(
        { name: 'Trip', colour: null, icon: null },
        { ...food, period_id: range.id },
        '2026-11-01',
      )
      await h.mount(PeriodStartDialog, {
        props: { visible: true, budget: trip, periodId: range.id },
      })
      input('period-start-one').click()
      await settle()
      button('Start').click()
      await settle()
      expect(document.querySelector('[data-refusal]')?.textContent).toContain(
        'A one-off period has its own dates: change them in the period instead.',
      )
      expect(starts()).toEqual([])
    })

    it('shows the store refusal beside the buttons', async () => {
      await workMoney()
      await openWork()
      await onDate('2026-10-10', 'one')
      await type('period-start-rewrite', 'rewrite history')
      vi.spyOn(h.store, 'startPeriod').mockRejectedValue(new Error('Nope.'))
      button('Start').click()
      await settle()
      expect(document.querySelector('[data-refusal]')?.textContent).toContain('Nope.')
    })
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
