import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { payday, settings } from '@/budgets/__tests__/fixtures'
import { button, pageText, settle } from '@/components/tags/__tests__/dom'
import { formatShortDate } from '@/format/date'
import { useLayoutStore } from '@/stores/layout'
import BudgetsView from '@/views/BudgetsView.vue'
import { monthTitle, toneColours, toneText } from '../calendarModel'
import type { GaugeTone } from '../gaugeModel'
import { allOf, setupHarness, tagCondition, teardownHarness, type Harness } from './harness'

// The route loads the budget's page lazily; a cold import can outlast a waitFor, and these tests
// are about the calendar, not that page.
vi.mock('@/views/BudgetView.vue', () => ({ default: {} }))
vi.mock('@/db/init', async () => (await import('./dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
  useLayoutStore().budgetsPageView = 'calendar'
})
afterEach(() => teardownHarness(h))

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

async function click(el: HTMLElement | null) {
  el!.click()
  await settle()
}

const calendar = () => document.querySelector<HTMLElement>('[data-calendar]')
const weeks = () =>
  [...document.querySelectorAll<HTMLElement>('[data-week]')].map((w) => w.getAttribute('data-week'))
const week = (monday: string) => document.querySelector<HTMLElement>(`[data-week="${monday}"]`)!

/** The lane names of a week, in the order drawn. */
const laneNames = (monday: string) =>
  [...week(monday).querySelectorAll('[data-lane-name]')].map((n) => text(n))

/** The pieces of the budget `id` in the week from `monday`, in the order drawn. */
const piecesOf = (monday: string, id: string) => [
  ...week(monday).querySelectorAll<HTMLElement>(`[data-piece][data-budget-id="${id}"]`),
]
const partsOf = (monday: string, id: string) =>
  piecesOf(monday, id).map((p) => p.getAttribute('data-part'))

/** The view switch's option labelled `label`. */
const viewOption = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[aria-label^="Show budgets as"] button')].find(
    (b) => text(b) === label,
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

describe('BudgetsCalendar', () => {
  it('shows the month of the date shown, week by week', async () => {
    await h.mount(BudgetsView)
    expect(weeks()).toEqual([
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
      '2026-11-30',
    ])
    expect(text(document.querySelector('[data-month]'))).toBe(monthTitle('2026-11-14'))
    expect(calendar()!.getAttribute('aria-label')).toBe(`Budgets in ${monthTitle('2026-11-14')}`)
    expect(week('2026-11-09').getAttribute('aria-label')).toBe(
      `Week of ${formatShortDate('2026-11-09', '2026-11-14')}`,
    )
    expect(h.store.showsMonth).toBe(true)
    // The month bar stands in for the date row; the list's tools leave the header.
    expect(document.querySelector('[role=group][aria-label="Month shown"]')).not.toBeNull()
    expect(document.querySelector('[role=group][aria-label="Date shown"]')).toBeNull()
    expect(() => button('Sort by fullness')).toThrow()
    expect(() => button('Reorder')).toThrow()
    expect(document.querySelector('[data-budget-list]')).toBeNull()
  })

  it('marks today in its week', async () => {
    await h.mount(BudgetsView)
    const current = [...document.querySelectorAll('[aria-current="date"]')]
    expect(current).toHaveLength(1)
    expect(current[0]!.closest('[data-week]')!.getAttribute('data-week')).toBe('2026-11-09')
    expect(text(current[0])).toContain('14')
  })

  it('each budget is a lane in its group, in page order', async () => {
    await h.mount(BudgetsView)
    expect(laneNames('2026-10-26')).toEqual(['Work money', 'Food', 'Eating out'])
    const cells = [...week('2026-10-26').querySelectorAll<HTMLElement>('[data-group-cell]')]
    expect(cells.map((c) => text(c))).toEqual(['Personal', 'Household'])
    expect(cells[1]!.getAttribute('style')).toContain('span 2')
  })

  it("Food's lane: October ended, November running, December to come", async () => {
    await h.mount(BudgetsView)
    const food = h.ids.foodBudget
    expect(partsOf('2026-10-26', food)).toEqual(['ended', 'so-far'])
    expect(partsOf('2026-11-09', food)).toEqual(['so-far', 'to-come'])
    expect(partsOf('2026-11-30', food)).toEqual(['to-come', 'to-come'])
    // Each so-far piece's label (null: none), week by week: only where the part ends.
    const soFarLabels = weeks().map((monday) =>
      piecesOf(monday!, food)
        .filter((p) => p.getAttribute('data-part') === 'so-far')
        .map((p) => {
          const label = p.querySelector('[data-piece-label]')
          return label === null ? null : text(label)
        }),
    )
    expect(soFarLabels).toEqual([
      [null],
      [null],
      [expect.stringContaining('61 % so far')],
      [],
      [],
      [],
    ])
    // A label is written in its tone's readable shade, not its bar's colour.
    const running = piecesOf('2026-11-09', food)[0]!
    const tone = running.getAttribute('data-tone') as GaugeTone
    const labelClasses = running.querySelector('[data-piece-label]')!.className
    for (const c of toneText(tone).split(' ')) expect(labelClasses).toContain(c)
    expect(labelClasses).not.toContain(toneColours(tone).strong.split(' ')[0])
    // On PC it hides while its piece is narrower than a long label (a container query, which jsdom
    // cannot lay out: the width was looked at in a browser at 768 px).
    expect(labelClasses).toContain('md:@max-[5.5rem]:hidden')
    const ended = piecesOf('2026-10-26', food)[0]!
    expect(ended.getAttribute('title')).toMatch(/^Food · /)
    expect(ended.getAttribute('aria-label')).toBe(ended.getAttribute('title'))
  })

  it("a period opens on its budget's page", async () => {
    await h.mount(BudgetsView)
    const route = () => h.router!.currentRoute.value
    await click(piecesOf('2026-10-26', h.ids.foodBudget)[0]!)
    await vi.waitFor(() => expect(route().name).toBe('budget'))
    expect(route().path).toBe(`/budgets/${h.ids.foodBudget}`)
    expect(route().query.date).toBe('2026-10-01')

    await h.router!.push('/budgets')
    await settle()
    await click(piecesOf('2026-11-09', h.ids.foodBudget)[0]!)
    await vi.waitFor(() => expect(route().name).toBe('budget'))
    expect(route().path).toBe(`/budgets/${h.ids.foodBudget}`)
    expect(route().query.date).toBeUndefined()
  })

  it('a monthly budget has one Tab stop on its name and one on each period', async () => {
    await h.mount(BudgetsView)
    const food = h.ids.foodBudget
    const tabbable = (el: Element) => el.getAttribute('tabindex') !== '-1'
    const names = weeks().flatMap((monday) =>
      [...week(monday!).querySelectorAll('[data-lane-name]')].filter((n) => text(n) === 'Food'),
    )
    expect(names).toHaveLength(6)
    expect(names.filter(tabbable)).toHaveLength(1)
    expect(tabbable(names[0]!)).toBe(true)
    const pieces = weeks().flatMap((monday) => piecesOf(monday!, food))
    expect(pieces.length).toBeGreaterThan(3)
    // October, November and December: three periods, however many weeks they run over.
    const stops = pieces.filter(tabbable)
    expect(stops).toHaveLength(3)
    // The links left out of the Tab order name the same period as one that is in it.
    const stopTitles = stops.map((p) => p.getAttribute('aria-label'))
    for (const p of pieces.filter((p) => !tabbable(p))) {
      expect(stopTitles).toContain(p.getAttribute('aria-label'))
    }
  })

  it("a lane's name opens its budget's page, from a Tab stop", async () => {
    await h.mount(BudgetsView)
    const route = () => h.router!.currentRoute.value
    // The first week's name is the lane's Tab stop (the others stay clickable).
    const name = [
      ...week('2026-10-26').querySelectorAll<HTMLAnchorElement>('[data-lane-name]'),
    ].find((n) => text(n) === 'Food')!
    expect(name.tagName).toBe('A')
    expect(name.getAttribute('tabindex')).not.toBe('-1')
    expect(name.getAttribute('aria-label')).toBe('Food')
    expect(name.getAttribute('title')).toBe('Food')
    await click(name)
    await vi.waitFor(() => expect(route().name).toBe('budget'))
    expect(route().path).toBe(`/budgets/${h.ids.foodBudget}`)
    expect(route().query.date).toBeUndefined()
  })

  it('month navigation and Today move the date shown', async () => {
    await h.mount(BudgetsView)
    const route = () => h.router!.currentRoute.value
    expect(button('Today').disabled).toBe(true)
    await click(button(`Show ${monthTitle('2026-10-14')}`))
    await vi.waitFor(() => expect(route().query.date).toBe('2026-10-14'))
    expect(document.querySelector('[data-date-banner]')).not.toBeNull()
    expect(weeks()[0]).toBe('2026-09-28')
    expect(text(document.querySelector('[data-month]'))).toBe(monthTitle('2026-10-14'))

    await click(button('Today'))
    await vi.waitFor(() => expect(route().query.date).toBeUndefined())
    expect(text(document.querySelector('[data-month]'))).toBe(monthTitle('2026-11-14'))
    expect(weeks()[0]).toBe('2026-10-26')
    expect(document.querySelector('[data-date-banner]')).toBeNull()
    expect(button('Today').disabled).toBe(true)

    await click(button(`Show ${monthTitle('2026-12-14')}`))
    await vi.waitFor(() => expect(route().query.date).toBe('2026-12-14'))
    expect(button('Today').disabled).toBe(false)
  })

  it('envelopes and budgets with no period are dials below, not lanes', async () => {
    const fund = await envelope('Holiday fund')
    await h.mount(BudgetsView)
    expect(laneNames('2026-10-26')).toEqual(['Work money', 'Food', 'Eating out'])
    const piles = calendar()!.querySelector<HTMLElement>('[data-piles]')!
    expect(text(piles.querySelector('h2'))).toBe('Budgets with no period')
    const tiles = [...piles.querySelectorAll<HTMLElement>('[data-budget-tile]')]
    expect(tiles.map((t) => t.getAttribute('data-budget-id'))).toEqual([fund.id])
    expect(text(tiles[0]!.querySelector('[data-budget-name]'))).toBe('Holiday fund')
  })

  it('has no dials below when every budget is a lane', async () => {
    await h.mount(BudgetsView)
    expect(calendar()!.querySelector('[data-piles]')).toBeNull()
  })

  it('GAUGE-14.15 budgets with no period in the month and not counting on the date shown are counted in the lines below, not drawn', async () => {
    await h.mount(BudgetsView, { path: '/budgets?date=2026-09-15' })
    expect(calendar()).not.toBeNull()
    expect(weeks()[0]).toBe('2026-08-31')
    expect(document.querySelectorAll('[data-lane-name]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-piece]')).toHaveLength(0)
    expect(pageText()).toContain(
      `3 budgets start after ${formatShortDate('2026-09-15', '2026-11-14')}`,
    )
  })

  it('GAUGE-14.15 a budget not counting on the date shown but with a period in the month gets a lane, not a line below', async () => {
    const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    h.tick()
    // Starts on the 20th: on 15 Sep it does not count yet, but its first period lies in September.
    const gym = await h.store.createBudget(
      { name: 'Gym', colour: null, icon: null },
      { ...food },
      '2026-09-20',
    )
    await h.mount(BudgetsView, { path: '/budgets?date=2026-09-15' })
    expect(calendar()).not.toBeNull()
    const names = [...document.querySelectorAll('[data-lane-name]')].map((n) => text(n))
    expect(new Set(names)).toEqual(new Set(['Gym']))
    expect(
      document.querySelectorAll(`[data-piece][data-budget-id="${gym.id}"]`).length,
    ).toBeGreaterThan(0)
    // Drawn once: the lines below count only the three that have no period in September.
    expect(pageText()).toContain(
      `3 budgets start after ${formatShortDate('2026-09-15', '2026-11-14')}`,
    )
  })

  it('GAUGE-14.15 the lane sits in the budget\'s group as on the date shown: under "No group" when not grouped yet then', async () => {
    const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    h.tick()
    const gym = await h.store.createBudget(
      { name: 'Gym', colour: null, icon: null },
      { ...food },
      '2026-09-20',
    )
    h.tick()
    // Gym joins Household on 25 Sep only; on 15 Sep it has no group yet.
    await h.repos.groups.replaceArrangements([
      {
        from: '2026-09-25',
        value: {
          groups: [
            {
              group_id: h.ids.household,
              inside: 'shared',
              below: { kind: 'shared' },
              budget_ids: [gym.id],
            },
          ],
          ungrouped: [],
        },
      },
    ])
    await h.store.load()
    await h.mount(BudgetsView, { path: '/budgets?date=2026-09-15' })
    const cells = () =>
      new Set([...document.querySelectorAll('[data-group-cell]')].map((c) => text(c)))
    const lanes = () =>
      new Set([...document.querySelectorAll('[data-lane-name]')].map((n) => text(n)))
    expect(lanes()).toEqual(new Set(['Gym']))
    expect(cells()).toEqual(new Set(['No group']))
    await h.mount(BudgetsView, { path: '/budgets?date=2026-09-26' })
    expect(cells()).toEqual(new Set(['Household']))
  })

  it('GAUGE-14.15 an archived budget gets no lane, even with a period in the month shown', async () => {
    const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    h.tick()
    const gym = await h.store.createBudget(
      { name: 'Gym', colour: null, icon: null },
      { ...food },
      '2026-09-20',
    )
    h.tick()
    await h.store.archive(gym.id, 'stop_today', null)
    await h.mount(BudgetsView, { path: '/budgets?date=2026-09-15' })
    expect(calendar()).not.toBeNull()
    expect(document.querySelectorAll('[data-lane-name]')).toHaveLength(0)
  })

  it('a period on an expected payday looks derived', async () => {
    h.tick()
    const paydays = await h.store.createPeriod(
      'Payday',
      payday(allOf(tagCondition(h.ids.salary))),
      '2020-01-01',
    )
    h.tick()
    const made = await h.store.createBudget(
      { name: 'Payday food', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), period_id: paydays.id }),
      '2026-10-01',
    )
    await h.mount(BudgetsView)
    const estimated = [
      ...document.querySelectorAll<HTMLElement>(`[data-piece][data-budget-id="${made.id}"]`),
    ].filter((p) => p.querySelector('[data-estimated]'))
    expect(estimated.length).toBeGreaterThan(0)
    for (const piece of estimated) {
      const bar = piece.querySelector<HTMLElement>('[data-estimated]')!
      expect(bar.className).toContain('opacity-80')
      expect(piece.className).not.toContain('opacity-80')
      for (const label of piece.querySelectorAll<HTMLElement>('[data-piece-label]'))
        expect(label.closest('.opacity-80')).toBeNull()
      expect(piece.getAttribute('title')).toContain(
        '(expected payday; moves when the salary arrives)',
      )
    }
    const food = document.querySelectorAll<HTMLElement>(
      `[data-piece][data-budget-id="${h.ids.foodBudget}"]`,
    )
    expect(food.length).toBeGreaterThan(0)
    for (const piece of food) {
      expect(piece.querySelector('[data-estimated]')).toBeNull()
      expect(piece.querySelector('.opacity-80')).toBeNull()
    }
  })

  it('Hide amounts leaves no amount in the calendar', async () => {
    await envelope('Holiday fund')
    useLayoutStore().hideAmounts = true
    await h.mount(BudgetsView)
    const root = calendar()!
    expect(root.textContent).not.toContain('€')
    expect(root.querySelector('[data-piles] [data-budget-tile]')).not.toBeNull()
    const titled = [...root.querySelectorAll('[data-piece]')].filter(
      (p) => (p.getAttribute('title') ?? '') !== '',
    )
    expect(titled.length).toBeGreaterThan(0)
    for (const el of root.querySelectorAll('[title], [aria-label]')) {
      expect(el.getAttribute('title') ?? '').not.toContain('€')
      expect(el.getAttribute('aria-label') ?? '').not.toContain('€')
    }
    useLayoutStore().hideAmounts = false
  })

  it("leaving Calendar stops the month's work", async () => {
    const wrapper = await h.mount(BudgetsView)
    expect(h.store.showsMonth).toBe(true)
    await click(viewOption('List'))
    expect(h.store.showsMonth).toBe(false)
    expect(document.querySelector('[data-budget-list]')).not.toBeNull()
    expect(calendar()).toBeNull()

    await click(viewOption('Calendar'))
    expect(h.store.showsMonth).toBe(true)
    expect(calendar()).not.toBeNull()
    wrapper.unmount()
    expect(h.store.showsMonth).toBe(false)
  })
})
