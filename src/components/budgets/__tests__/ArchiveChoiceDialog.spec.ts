import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShortId } from '@/db/shortId'
import { settings } from '@/budgets/__tests__/fixtures'
import { button, input, pageText, settle } from '@/components/tags/__tests__/dom'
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
  return h.mount(ArchiveChoiceDialog, { props: { visible: true, budget, mode } })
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
    expect(w.emitted('done')).toEqual([[]])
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

  it('disables every choice for a budget that does not count today', async () => {
    const later = await another('2026-12-01')
    await open(later, 'archive')
    for (const value of ['drop_current', 'stop_today', 'stop_next']) {
      expect(choice(value).disabled, value).toBe(true)
    }
    expect(pageText()).toContain('The budget does not count today.')
    expect(button('Archive').disabled).toBe(true)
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
    expect(w.emitted('done')).toEqual([[]])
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
    vi.spyOn(h.repos.budgets, 'replaceVersions').mockRejectedValue(new Error('disk full'))
    const w = await open(h.ids.foodBudget, 'archive')
    button('Archive').click()
    await settle()
    expect(pageText()).toContain('disk full')
    expect(document.querySelector('[role=dialog]')).not.toBeNull()
    expect(w.emitted('done')).toBeUndefined()
    expect(w.emitted('update:visible')).toBeUndefined()
  })
})
