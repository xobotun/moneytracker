import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShortId } from '@/db/shortId'
import { CALENDAR_WEEK, settings } from '@/budgets/__tests__/fixtures'
import { placeInGroup } from '@/budgets/groupsPolicy'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import ArchiveChoiceDialog from '../ArchiveChoiceDialog.vue'
import { allOf, setupHarness, tagCondition, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

function open(id: ShortId, mode: 'archive' | 'unarchive') {
  const budget = h.store.budgets.find((b) => b.id === id)!
  // The dialog reads no route. The default start, '/budgets', would load the whole Budgets page
  // (lazy chunks and all) inside the first test, and under load that alone took over 5 s; an
  // address no page owns starts on the small not-found page.
  return h.mount(ArchiveChoiceDialog, { props: { visible: true, budget, mode }, path: '/no-page' })
}

const choice = (value: string) => input(`archive-choice-${value}`)
const versions = (id: ShortId) =>
  h.store
    .versionsOf(id)
    .map((v) => ({ from: v.from, settings: v.settings === null ? null : 'set' }))

const lastVersion = (id: ShortId) => {
  const all = versions(id)
  return all[all.length - 1]
}

/** A new budget on Food from `from`, with `over` settings. */
async function another(from: string, over: Parameters<typeof settings>[0] = {}) {
  h.tick()
  const s = settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month, ...over })
  return (await h.store.createBudget({ name: 'Snacks', colour: null, icon: null }, s, from)).id
}

describe('ArchiveChoiceDialog', () => {
  it('archives with the chosen ending', async () => {
    const w = await open(h.ids.foodBudget, 'archive')
    expect(pageText()).toContain('Archive Food')
    expect(choice('stop_next').checked).toBe(true)
    button('Archive').click()
    await settle()
    expect(versions(h.ids.foodBudget)).toEqual([
      { from: '2026-10-01', settings: 'set' },
      { from: '2026-12-01', settings: null },
    ])
    expect(h.store.budgets.find((b) => b.id === h.ids.foodBudget)?.archived_at_utc).not.toBeNull()
    expect(w.emitted('done')).toEqual([[expect.objectContaining({ budgetId: h.ids.foodBudget })]])
    expect(w.emitted('update:visible')).toEqual([[false]])
  })

  it('stops today when asked', async () => {
    await open(h.ids.foodBudget, 'archive')
    choice('stop_today').click()
    await settle()
    button('Archive').click()
    await settle()
    expect(lastVersion(h.ids.foodBudget)).toEqual({ from: '2026-11-15', settings: null })
  })

  it("works on today's period while the page shows another", async () => {
    h.store.shownDate = '2026-12-14'
    await settle()
    await open(h.ids.foodBudget, 'archive')
    // The next period after today's, not after the one shown.
    expect(pageText()).toContain('It stops when the next period starts, 1 Dec.')
    button('Archive').click()
    await settle()
    expect(lastVersion(h.ids.foodBudget)).toEqual({ from: '2026-12-01', settings: null })
  })

  it('does not offer dropping the first period', async () => {
    const late = await another('2026-11-05')
    await open(late, 'archive')
    expect(choice('drop_current').disabled).toBe(true)
    expect(choice('stop_today').disabled).toBe(false)
    expect(pageText()).toContain("This is the budget's first period")
  })

  it('offers dropping a later period', async () => {
    await open(h.ids.foodBudget, 'archive')
    expect(choice('drop_current').disabled).toBe(false)
    choice('drop_current').click()
    await settle()
    button('Archive').click()
    await settle()
    expect(lastVersion(h.ids.foodBudget)).toEqual({ from: '2026-11-01', settings: null })
    expect(h.store.view(h.ids.foodBudget)?.shown).toBeNull()
  })

  it('disables stopping at the next for a budget with no period', async () => {
    const endless = await another('2026-10-01', { period_id: null })
    await open(endless, 'archive')
    expect(choice('stop_next').disabled).toBe(true)
    expect(choice('stop_today').checked).toBe(true)
    expect(pageText()).toContain('This period has no end, so there is no next period to stop at.')
  })

  // Z1 fix, item 1: a budget that does not count today offers no period to end; Archive stops it
  // from today on.
  describe('a budget that does not count today', () => {
    const choices = () => document.querySelectorAll('input[name="archive-choice"]')

    /** A budget on a one-off period, `range`, from `from`. */
    async function oneOff(range: { start: string; end: string }, from: string) {
      h.tick()
      const period = await h.store.createPeriod('Trip', { kind: 'range', ...range }, '2020-01-01')
      return another(from, { period_id: period.id })
    }

    it('archives a finished date range from today on, and its past stays', async () => {
      const finished = await oneOff({ start: '2026-09-14', end: '2026-09-30' }, '2026-09-14')
      const past = h.store.periodsOf(finished, '2026-01-01', '2026-12-31')
      const w = await open(finished, 'archive')
      expect(choices()).toHaveLength(0)
      expect(pageText()).toContain('It counts nothing from 15 Nov on; what it counted stays.')
      expect(button('Archive').disabled).toBe(false)
      button('Archive').click()
      await settle()
      expect(versions(finished)).toEqual([
        { from: '2026-09-14', settings: 'set' },
        { from: '2026-11-15', settings: null },
      ])
      expect(h.store.budgets.find((b) => b.id === finished)?.archived_at_utc).not.toBeNull()
      expect(h.store.periodsOf(finished, '2026-01-01', '2026-12-31')).toEqual(past)
      expect(w.emitted('done')).toEqual([[expect.objectContaining({ budgetId: finished })]])
    })

    it('archives one whose trip has not started, which then never counts', async () => {
      const upcoming = await oneOff({ start: '2026-12-01', end: '2026-12-10' }, '2026-10-01')
      expect(h.store.periodsOf(upcoming, '2026-12-05', '2026-12-05')).toHaveLength(1)
      await open(upcoming, 'archive')
      expect(choices()).toHaveLength(0)
      button('Archive').click()
      await settle()
      expect(h.store.periodsOf(upcoming, '2026-11-14', '2027-12-31')).toEqual([])
    })

    it('unarchives it from today, the way it was archived', async () => {
      const finished = await oneOff({ start: '2026-09-14', end: '2026-09-30' }, '2026-09-14')
      await h.store.archive(finished, 'stop_today', null)
      await open(finished, 'unarchive')
      expect(choices()).toHaveLength(0)
      expect(pageText()).toContain(
        'It counts again from 14 Nov; the days it was archived stay uncounted.',
      )
      button('Unarchive').click()
      await settle()
      expect(versions(finished)).toEqual([{ from: '2026-09-14', settings: 'set' }])
      expect(h.store.budgets.find((b) => b.id === finished)?.archived_at_utc).toBeNull()
    })

    it('has nothing to stop before its start, and says so', async () => {
      const later = await another('2026-12-01')
      await open(later, 'archive')
      expect(choices()).toHaveLength(0)
      expect(pageText()).toContain('It starts on 1 Dec: there is nothing to stop yet.')
      expect(button('Archive').disabled).toBe(true)
    })
  })

  it('unarchives from the start of the current period', async () => {
    const today = h.store.today
    const shown = h.store.periodsOf(h.ids.foodBudget, today, today)[0]!
    await h.store.archive(h.ids.foodBudget, 'drop_current', shown)
    expect(h.store.view(h.ids.foodBudget)?.shown).toBeNull()

    const w = await open(h.ids.foodBudget, 'unarchive')
    expect(pageText()).toContain('Unarchive Food')
    expect(choice('current_start').checked).toBe(true)
    button('Unarchive').click()
    await settle()
    expect(h.store.view(h.ids.foodBudget)?.shown?.period.start).toBe('2026-11-01')
    expect(h.store.budgets.find((b) => b.id === h.ids.foodBudget)?.archived_at_utc).toBeNull()
    expect(w.emitted('done')).toEqual([[expect.objectContaining({ budgetId: h.ids.foodBudget })]])
  })

  // Z1 fix, item 5: "From today" was the one choice with no hint.
  it('says what each unarchive choice does, From today too', async () => {
    const today = h.store.periodsOf(h.ids.foodBudget, '2026-11-14', '2026-11-14')[0]!
    await h.store.archive(h.ids.foodBudget, 'drop_current', today)
    await open(h.ids.foodBudget, 'unarchive')
    const hint = (value: string) =>
      document.getElementById(`archive-choice-${value}-note`)?.textContent?.trim()
    expect(hint('current_start')).toBe('It counts from 1 Nov.')
    expect(hint('today')).toBe(
      'It counts again from today; the days it was archived stay uncounted.',
    )
    expect(hint('next_start')).toBe('It counts from 1 Dec.')
  })

  it('unarchives a budget with no period only from today', async () => {
    const endless = await another('2026-10-01', { period_id: null })
    await h.store.archive(
      endless,
      'stop_today',
      h.store.periodsOf(endless, '2026-11-14', '2026-11-14')[0]!,
    )
    await open(endless, 'unarchive')
    expect(choice('next_start').disabled).toBe(true)
    expect(pageText()).toContain('This period has no end, so there is no next period to start at.')
  })

  it("shows the store's refusal and stays open", async () => {
    vi.spyOn(h.repos.budgets, 'setArchived').mockRejectedValue(new Error('disk full'))
    const w = await open(h.ids.foodBudget, 'archive')
    button('Archive').click()
    await settle()
    expect(pageText()).toContain('disk full')
    expect(document.querySelector('[role=dialog]')).not.toBeNull()
    expect(w.emitted('done')).toBeUndefined()
    expect(w.emitted('update:visible')).toBeUndefined()
  })

  // A1's table (BUDGET-05.9): "Weekly food" (calendar weeks, Category Food) in Household counts
  // the harness's 300.00 € in its closed week 2–8 Nov unless Groceries (Category Food, monthly
  // from 1 Oct) in Personal, which keeps out every group below, takes it.
  describe('BUDGET-05.9 an archive that would change a closed period below', () => {
    let weekly: ShortId
    let groceries: ShortId
    const weeklyWeek = () =>
      h.store.view(weekly)!.history.find((p) => p.period.start === '2026-11-02')!.by_end.value
    const listed = () =>
      [...document.querySelectorAll('[aria-label="Budgets whose past changes"] [data-budget]')].map(
        (li) => li.textContent!.replace(/\s+/g, ' '),
      )
    const nov = () => h.store.namedPeriodAt(h.ids.month, '2026-11-14')!

    beforeEach(async () => {
      h.tick()
      const week = (await h.store.createPeriod('Calendar week', CALENDAR_WEEK, '2020-01-01')).id
      h.tick()
      weekly = (
        await h.store.createBudget(
          { name: 'Weekly food', colour: null, icon: null },
          settings({ rule: allOf(tagCondition(h.ids.food)), period_id: week }),
          '2026-10-05',
        )
      ).id
      h.tick()
      await h.store.arrange(
        (a) => placeInGroup(a, weekly, h.ids.household),
        'all_history',
        nov(),
        h.ids.month,
      )
      h.tick()
      groceries = (
        await h.store.createBudget(
          { name: 'Groceries', colour: null, icon: null },
          settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
          '2026-10-01',
        )
      ).id
      h.tick()
      await h.store.arrange(
        (a) => placeInGroup(a, groceries, h.ids.personal),
        'from_this',
        nov(),
        h.ids.month,
      )
    })

    it('BUDGET-05.10 the archive question says why rewrite history is needed', async () => {
      await open(groceries, 'archive')
      choice('drop_current').click()
      await settle()
      const why = document.querySelector('[data-rewrite-why]')
      expect(why?.textContent).toContain('Why you type it')
      expect(why?.textContent).toContain('recounted for periods that have already ended')
      expect(why?.id).toBe('archive-rewrite-history-why')
      expect(document.getElementById('archive-rewrite-history')?.getAttribute('aria-describedby')).toBe('archive-rewrite-history-why')
    })

    it('BUDGET-05.9 "drop this period" lists the closed week and archives only once rewrite history is typed; Cancel archives nothing (rows 14, 13)', async () => {
      expect(weeklyWeek()).toBe(0) // kept out by Groceries
      const w = await open(groceries, 'archive')
      choice('drop_current').click()
      await settle()
      expect(listed()).toEqual([expect.stringContaining('Weekly food')])
      expect(button('Archive').disabled).toBe(true)
      // The one style of a button that waits for the typed words (review M4).
      expect(button('Archive').classList).toContain('p-button-danger')
      button('Cancel').click()
      await settle()
      expect(w.emitted('done')).toBeUndefined()
      expect(h.store.budgets.find((b) => b.id === groceries)?.archived_at_utc).toBeNull()
      expect(weeklyWeek()).toBe(0)

      await open(groceries, 'archive')
      choice('drop_current').click()
      await settle()
      await type('archive-rewrite-history', 'rewrite history')
      button('Archive').click()
      await settle()
      expect(h.store.budgets.find((b) => b.id === groceries)?.archived_at_utc).not.toBeNull()
      expect(weeklyWeek()).toBe(300)
    })

    it.each(['Rewrite history', 'rewrite history ', ' rewrite history', 'rewrite'])(
      'BUDGET-05.9 "drop this period" accepts only "rewrite history" exactly, not %j (row 14)',
      async (near) => {
        await open(groceries, 'archive')
        choice('drop_current').click()
        await settle()
        await type('archive-rewrite-history', near)
        expect(button('Archive').disabled).toBe(true)
        button('Archive').click()
        await settle()
        expect(h.store.budgets.find((b) => b.id === groceries)?.archived_at_utc).toBeNull()
        expect(weeklyWeek()).toBe(0)
      },
    )

    it('BUDGET-05.9 "stop today" or "stop at the next period" archives with no question (row 15)', async () => {
      await open(groceries, 'archive')
      for (const ending of ['stop_today', 'stop_next']) {
        choice(ending).click()
        await settle()
        expect(listed(), ending).toEqual([])
        expect(button('Archive').disabled).toBe(false)
      }
      button('Archive').click()
      await settle()
      expect(h.store.budgets.find((b) => b.id === groceries)?.archived_at_utc).not.toBeNull()
      expect(weeklyWeek()).toBe(0)
    })

    it('BUDGET-05.9 unarchiving from the start of the period lists the closed week it keeps out again; from the next period asks nothing (row 17)', async () => {
      await h.store.archive(
        groceries,
        'drop_current',
        h.store.periodsOf(groceries, '2026-11-14', '2026-11-14')[0]!,
      )
      expect(weeklyWeek()).toBe(300)
      await open(groceries, 'unarchive')
      choice('next_start').click()
      await settle()
      expect(listed()).toEqual([])
      choice('current_start').click()
      await settle()
      expect(listed()).toEqual([expect.stringContaining('Weekly food')])
      expect(button('Unarchive').disabled).toBe(true)
      await type('archive-rewrite-history', 'rewrite history')
      button('Unarchive').click()
      await settle()
      expect(weeklyWeek()).toBe(0)
    })
  })
})
