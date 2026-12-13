import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h as render, provide, ref } from 'vue'
import { RouterView } from 'vue-router'
import { localMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { CALENDAR_WEEK, EUR } from '@/budgets/__tests__/fixtures'
import { DERIVED_CLASS } from '@/components/derived'
import { GAUGE_COLOURS } from '@/components/budgets/gaugeModel'
import { PAGE_BAR } from '@/components/pageBar'
import MoveDialog from '@/components/budgets/MoveDialog.vue'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import {
  allOf,
  setupHarness,
  tagCondition,
  teardownHarness,
  type Harness,
} from '@/components/budgets/__tests__/harness'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The router loads the page by a lazy `import()`: the first test that opens it used to pay for
// transforming the view and everything under it inside its 5 s, and failed on a busy machine.
beforeAll(async () => {
  await import('@/views/BudgetView.vue')
}, 60_000)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

// Under a RouterView, as in the app: the dialog's route guards belong to the routed page.
const Host = defineComponent({ render: () => render(RouterView) })

async function open(id: ShortId, query = '') {
  const wrapper = await h.mount(Host, { path: `/budgets/${id}${query}` })
  await vi.waitFor(
    () => {
      if (!document.querySelector('[data-budget-page]')) throw new Error('not shown yet')
    },
    { timeout: 5000 },
  )
  await settle()
  return wrapper
}

const el = (selector: string) => document.querySelector<HTMLElement>(selector)
const text = (selector: string) => el(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null
const number = (name: string) => text(`[data-number="${name}"]`)
const query = () => h.router!.currentRoute.value.query
/** The row of `t` (its first listed part). */
const rowOf = (t: Transaction) => el(`li[data-id="${t.id}"]`)
const rowButton = (t: Transaction, name: string) => {
  const found = [...(rowOf(t)?.querySelectorAll('button') ?? [])].find(
    (b) => b.getAttribute('aria-label') === name,
  )
  if (!found) throw new Error(`no button "${name}" on the row`)
  return found
}

async function category(name: string, isIncome = false): Promise<ShortId> {
  h.tick()
  const id = (await useTagsStore().create({ kind: 'category', name, is_income: isIncome })).id
  return id
}

/** An income of `units` EUR into Wallet, in `cat`. */
function income(units: number, cat: ShortId, day: string, over: Record<string, unknown> = {}) {
  return h.expense(units, cat, day, {
    account_id__from: null,
    account_id__to: h.ids.wallet,
    ...over,
  })
}

/** A split of `parts` (EUR units per category) from Wallet. */
function split(day: string, parts: [ShortId, number][]) {
  const total = parts.reduce((sum, [, units]) => sum + units, 0)
  return h.expense(total, parts[0]![0], day, {
    categories: parts.map(([id, units]) => ({
      category_id: id,
      amount__from: EUR(units),
      amount__to: EUR(units),
    })),
  })
}

const seeded = (units: number) =>
  h.store.transactions.find((t) => t.amount__from.value === units * 100)!

describe('BudgetView', () => {
  it("names the budget on a phone too, where the top bar only says 'Budget'", async () => {
    // A narrow screen with the nav at the top: the bar shows the route's title.
    const PhoneHost = defineComponent({
      setup() {
        provide(PAGE_BAR, { inBar: ref(true), titleHidden: ref(false) })
        return () => render(RouterView)
      },
    })
    await h.mount(PhoneHost, { path: `/budgets/${h.ids.foodBudget}` })
    await vi.waitFor(
      () => {
        if (!document.querySelector('[data-budget-page]')) throw new Error('not shown yet')
      },
      { timeout: 5000 },
    )
    const heading = el('h1')!
    expect(heading.textContent?.trim()).toBe('Food')
    expect(heading.className).not.toContain('sr-only')
  })

  it("a budget's page links back to Budgets with its date", async () => {
    await open(h.ids.foodBudget, '?date=2026-10-15')
    const back = el('a[aria-label="Back to Budgets"]')
    expect(back).not.toBeNull()
    expect(back!.textContent).toContain('Budgets')
    expect(back!.getAttribute('href')).toBe('/budgets?date=2026-10-15')
  })

  it('the back link carries no date when the URL has none', async () => {
    await open(h.ids.foodBudget)
    expect(el('a[aria-label="Back to Budgets"]')!.getAttribute('href')).toBe('/budgets')
  })

  it("shows the shown period's numbers", async () => {
    await open(h.ids.foodBudget)
    expect(text('h1')).toBe('Food')
    expect(text('[data-period-label]')).toBe('1 Nov – 30 Nov')
    expect(number('spent')).toContain('430.00')
    expect(number('allotted')).toContain('700.00')
    expect(number('left-per-day')).toContain('15.88')
    expect(number('pace')).toContain('326.67')
    expect(number('fullness')).toContain('61 %')
    expect(el('[role=img]')?.getAttribute('aria-label')).toContain('of the limit')
    expect(el('[data-banner]')).toBeNull()
  })

  describe('the verdict', () => {
    /** Food (430 spent in the harness) goes to 941.96 by the end against 700: 730 spent so far, 211.96 booked for later. */
    async function overspentFood() {
      await h.expense(300, h.ids.food, '2026-11-12')
      await h.expense(211.96, h.ids.food, '2026-11-20')
    }
    // The history rows below also carry data-verdict: count the ones in this period's section.
    const verdicts = () => [
      ...document.querySelectorAll('[aria-label="This period"] [data-verdict]'),
    ]
    const squash = (e: Element | null | undefined) => e?.textContent?.replace(/\s+/g, ' ').trim()

    it('an overspent budget says so in the dial', async () => {
      useLayoutStore().budgetPageGauge = 'dial'
      await overspentFood()
      await open(h.ids.foodBudget)
      expect(text('[data-number="allotted"] dt')).toBe('Allotted')
      expect(verdicts()).toHaveLength(1)
      const verdict = verdicts()[0]!
      expect(squash(verdict)).toBe('Overspent 241.96€')
      expect(verdict.className).toContain(GAUGE_COLOURS.spent.over)
      expect(squash(el('[data-verdict-of]'))).toBe('941.96€ of 700.00€')
      // Over the gauge, but not inside it: its role=img would hide the verdict from a reader.
      expect(el('[role=img]')!.contains(verdict)).toBe(false)
      expect(el('[role=img]')!.contains(el('[data-info-hint]'))).toBe(false)
    })

    it('counts the allotted amount as limit, pile and moves, not the limit alone', async () => {
      useLayoutStore().budgetPageGauge = 'dial'
      await overspentFood()
      h.tick()
      await h.store.createMoves([
        {
          made_on: '2026-11-05',
          from_budget_id: null,
          from_date: null,
          to_budget_id: h.ids.foodBudget,
          to_date: '2026-11-05',
          amount: EUR(100),
          note: null,
          spread_of: null,
        },
      ])
      await open(h.ids.foodBudget)
      expect(squash(el('[data-verdict-of]'))).toBe('941.96€ of 800.00€')
      expect(squash(verdicts()[0])).toBe('Overspent 141.96€')
    })

    it('puts the verdict above the numbers with the bar look, once', async () => {
      useLayoutStore().budgetPageGauge = 'bar'
      await overspentFood()
      await open(h.ids.foodBudget)
      expect(verdicts()).toHaveLength(1)
      const verdict = verdicts()[0]!
      expect(squash(verdict)).toBe('Overspent 241.96€')
      const numbers = el('[data-number="spent"]')!
      expect(
        verdict.compareDocumentPosition(numbers) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('words an available budget by what is left, in the neutral tone', async () => {
      await open(h.ids.foodBudget)
      expect(squash(verdicts()[0])).toBe('Available 270.00€')
      expect(verdicts()[0]!.className).toContain(GAUGE_COLOURS.spent.neutral)
    })

    it('GAUGE-07.14 lists moves in, moves out and carried in in the Allotted breakdown even at zero', async () => {
      await open(h.ids.foodBudget)
      for (const part of ['moves-in', 'moves-out', 'carried-in']) {
        expect(number(part), part).not.toBeNull()
        expect(number(part), part).toContain('0.00€')
      }
    })

    it('explains the ticks beside the gauge', async () => {
      await open(h.ids.foodBudget)
      const hint = el('[data-info-hint]')!
      expect(hint.getAttribute('aria-label')).toBe('About the ticks')
    })
  })

  it('leaves nothing per day on an overspent period, never a negative amount', async () => {
    await h.expense(400, h.ids.food, '2026-11-12')
    await open(h.ids.foodBudget)
    expect(number('by-end')).toContain('830.00')
    expect(text('[data-number="left-per-day"] dd')).toBe('0.00€')
  })

  it('steps to the next period, whose pile looks projected', async () => {
    await open(h.ids.foodBudget)
    expect(el('[data-pile]')?.classList.contains(DERIVED_CLASS)).toBe(false)
    button('Next period').click()
    await settle()
    expect(h.store.shownDate).toBe('2026-12-01')
    expect(query().date).toBe('2026-12-01')
    expect(text('[data-period-label]')).toBe('1 Dec – 31 Dec')
    const pile = el('[data-pile]')!
    expect(pile.classList.contains(DERIVED_CLASS)).toBe(true)
    expect(pile.title).toBe('Projected: the periods before it end at their by-the-end amounts')
    button('Previous period').click()
    await settle()
    expect(h.store.shownDate).toBe('2026-11-30')
    expect(text('[data-period-label]')).toBe('1 Nov – 30 Nov')
  })

  it("a date before the budget's start says when it starts", async () => {
    await open(h.ids.foodBudget, '?date=2026-09-15')
    expect(h.store.shownDate).toBe('2026-09-15')
    expect(text('[data-no-period]')).toBe('Starts 1 Oct')
    expect(el('[role=img]')).toBeNull()
    expect(text('[data-banner]')).toContain('Back to today')
    // Next names the first period that counts; Previous has nothing before the start.
    expect(button('Next period: 1 Oct – 31 Oct').textContent).toContain('1 Oct – 31 Oct')
    expect(el('button[aria-label^="Previous period"]')?.hasAttribute('disabled')).toBe(true)
    button('Next period: 1 Oct – 31 Oct').click()
    await settle()
    expect(text('[data-period-label]')).toBe('1 Oct – 31 Oct')
  })

  it('a recurring budget archived since names the last period before the date on Previous', async () => {
    const today = h.store.periodsOf(h.ids.foodBudget, '2026-11-14', '2026-11-14')[0]!
    h.tick()
    await h.store.archive(h.ids.foodBudget, 'drop_current', today)
    await open(h.ids.foodBudget, '?date=2026-12-10')
    expect(text('[data-no-period]')).toBe('Not counting on 10 Dec')
    expect(button('Previous period: 1 Oct – 31 Oct').getAttribute('aria-label')).toContain('Oct')
    expect(el('button[aria-label^="Next period"]')?.hasAttribute('disabled')).toBe(true)
  })

  describe('a budget with only one period', () => {
    const arrows = () =>
      document.querySelectorAll(
        'button[aria-label^="Previous period"], button[aria-label^="Next period"]',
      )

    /** A trip budget on a September range: ended before today (14 Nov). */
    async function trip() {
      h.tick()
      const period = await h.store.createPeriod(
        'Trip',
        { kind: 'range', start: '2026-09-14', end: '2026-09-30' },
        '2026-09-14',
      )
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      return h.store.createBudget(
        { name: 'Trip', colour: null, icon: null },
        { ...food, period_id: period.id },
        '2026-09-14',
      )
    }

    it('a trip budget has no arrows and shows its one period from any date', async () => {
      const made = await trip()
      await open(made.id, '?date=2026-11-20')
      expect(arrows()).toHaveLength(0)
      expect(text('[data-period-label]')).toBe('14 Sep – 30 Sep')
      expect(text('[data-only]')).toBe('Counts only 14 Sep – 30 Sep')
      expect(text('[data-ended]')).toContain('This period ended on')
      expect(el('[data-number="spent"] dt')?.textContent?.trim()).toBe('Spent')
      expect(el('[data-banner]')).toBeNull()
      // The URL keeps the date asked for; the store shows the nearest day of the period.
      expect(query().date).toBe('2026-11-20')
      expect(h.store.shownDate).toBe('2026-09-30')
    })

    // Z1 fix, item 1: shown clamped into its period, today's page is still today's.
    it("a finished trip's page offers Archive today, which stops it from today on", async () => {
      const made = await trip()
      await open(made.id)
      expect(h.store.shownDate).toBe('2026-09-30')
      button('Archive Trip').click()
      await settle()
      expect(pageText()).toContain('It counts nothing from 15 Nov on; what it counted stays.')
      button('Archive').click()
      await settle()
      expect(text('[data-archived]')).toBe('Archived on 14 Nov')
      // Archived, it counts nowhere: the page shows today, as when opened archived.
      expect(text('[data-no-period]')).toBe('Not counting on 14 Nov')
      expect(text('[data-only]')).toBe('Counts only 14 Sep – 30 Sep')
      // It comes back from today the same way.
      expect(button('Unarchive Trip')).toBeTruthy()
    })

    // Z1 fix, item 2: Start on a day no period of the budget holds did nothing. Final review
    // (Logic, cross-area 1): a one-off period has its own dates, so it is never restarted.
    it('never offers Start a new period on a one-off budget', async () => {
      const lisbon = await useTagsStore().create({ kind: 'journey', name: 'Lisbon' })
      await held.tagDetails!.setJourney(lisbon.id, {
        start_date: '2026-09-14',
        end_date: '2026-09-30',
      })
      await useTagsStore().load()
      h.tick()
      const journey = await h.store.createPeriod(
        'Lisbon',
        { kind: 'journey', journey_id: lisbon.id },
        '2020-01-01',
      )
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      // Made after its journey: it never counts.
      const late = await h.store.createBudget(
        { name: 'Lisbon', colour: null, icon: null },
        { ...food, period_id: journey.id },
        '2026-10-01',
      )
      await open(late.id)
      expect(text('[data-no-period]')).toBe('Not counting on 14 Nov')
      expect(el('button[aria-label="Start a new period for Lisbon"]')).toBeNull()

      const made = await trip()
      await open(made.id)
      expect(text('[data-only]')).toBe('Counts only 14 Sep – 30 Sep')
      expect(el('button[aria-label="Start a new period for Trip"]')).toBeNull()
      // Inside its one period too.
      await open(made.id, '?date=2026-09-20')
      expect(text('[data-period-label]')).toBe('14 Sep – 30 Sep')
      expect(el('button[aria-label="Start a new period for Trip"]')).toBeNull()
    })

    it('a trip budget has no arrows on a day inside its period either', async () => {
      const made = await trip()
      await open(made.id, '?date=2026-09-20')
      expect(arrows()).toHaveLength(0)
      expect(el('[data-only]')).toBeNull()
      expect(el('[data-banner]')).toBeNull()
    })

    it('shows a trip that has not started with the running labels', async () => {
      h.tick()
      const period = await h.store.createPeriod(
        'Winter trip',
        { kind: 'range', start: '2026-12-20', end: '2026-12-31' },
        '2026-12-20',
      )
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const made = await h.store.createBudget(
        { name: 'Winter', colour: null, icon: null },
        { ...food, period_id: period.id },
        '2026-12-20',
      )
      await open(made.id)
      expect(arrows()).toHaveLength(0)
      expect(h.store.shownDate).toBe('2026-12-20')
      expect(text('[data-only]')).toBe('Counts only 20 Dec – 31 Dec')
      expect(el('[data-ended]')).toBeNull()
      expect(el('[data-number="spent"] dt')?.textContent?.trim()).toBe('Spent so far')
    })

    it('a budget that went from monthly to a trip has arrows before and none after the change', async () => {
      h.tick()
      const period = await h.store.createPeriod(
        'Winter trip',
        { kind: 'range', start: '2026-12-01', end: '2026-12-31' },
        '2026-12-01',
      )
      h.tick()
      await h.store.changeSettings(
        h.ids.foodBudget,
        (s) => ({ ...s, period_id: period.id }),
        'from_next',
        h.store.view(h.ids.foodBudget)!.shown!.period,
      )
      await open(h.ids.foodBudget, '?date=2026-11-10')
      expect(arrows().length).toBeGreaterThan(0)
      expect(text('[data-period-label]')).toBe('1 Nov – 30 Nov')
      expect(el('[data-only]')).toBeNull()
      await h.router!.push(`/budgets/${h.ids.foodBudget}?date=2027-03-05`)
      await settle()
      expect(arrows()).toHaveLength(0)
      expect(h.store.shownDate).toBe('2026-12-31')
      expect(text('[data-only]')).toBe('Counts only 1 Dec – 31 Dec')
    })

    it('a budget that went from a trip to monthly has no arrows on the trip and arrows after it', async () => {
      const made = await trip()
      h.tick()
      await h.store.changeSettings(
        made.id,
        (s) => ({ ...s, period_id: h.store.versionsOf(h.ids.foodBudget)[0]!.settings!.period_id }),
        'from_next',
        h.store.periodsOf(made.id, '2026-09-20', '2026-09-20')[0]!,
      )
      await open(made.id, '?date=2026-09-20')
      expect(arrows()).toHaveLength(0)
      await h.router!.push(`/budgets/${made.id}?date=2026-11-10`)
      await settle()
      expect(arrows().length).toBeGreaterThan(0)
      expect(h.store.shownDate).toBe('2026-11-10')
      expect(el('[data-only]')).toBeNull()
    })

    it('a period redefined from monthly to a range has arrows before the change day and none from it', async () => {
      const periodId = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!.period_id!
      h.tick()
      await h.store.changePeriod(
        periodId,
        () => ({ kind: 'range', start: '2026-12-01', end: '2026-12-31' }),
        'from_next',
        h.store.namedPeriodAt(periodId, '2026-11-14')!,
      )
      await open(h.ids.foodBudget, '?date=2026-11-10')
      expect(arrows().length).toBeGreaterThan(0)
      expect(el('[data-only]')).toBeNull()
      for (const day of ['2026-12-01', '2026-12-15']) {
        await h.router!.push(`/budgets/${h.ids.foodBudget}?date=${day}`)
        await settle()
        expect(arrows()).toHaveLength(0)
        expect(text('[data-period-label]')).toBe('1 Dec – 31 Dec')
        expect(h.store.shownDate).toBe(day)
        expect(el('[data-only]')).toBeNull()
      }
      await h.router!.push(`/budgets/${h.ids.foodBudget}?date=2027-03-05`)
      await settle()
      expect(arrows()).toHaveLength(0)
      expect(text('[data-only]')).toBe('Counts only 1 Dec – 31 Dec')
    })

    it('a period redefined from a range to monthly has no arrows on the range and arrows from the change day', async () => {
      const made = await trip()
      const monthly = h.store.periodVersions.find(
        (v) => v.period_id === h.store.versionsOf(h.ids.foodBudget)[0]!.settings!.period_id,
      )!.definition
      const periodId = h.store.versionsOf(made.id)[0]!.settings!.period_id!
      h.tick()
      await h.store.changePeriod(
        periodId,
        () => monthly,
        'from_next',
        h.store.namedPeriodAt(periodId, '2026-09-20')!,
      )
      await open(made.id, '?date=2026-09-20')
      expect(arrows()).toHaveLength(0)
      for (const day of ['2026-10-01', '2026-11-10']) {
        await h.router!.push(`/budgets/${made.id}?date=${day}`)
        await settle()
        expect(arrows().length).toBeGreaterThan(0)
        expect(h.store.shownDate).toBe(day)
        expect(el('[data-only]')).toBeNull()
      }
    })

    it('an envelope has no arrows', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const fund = await h.store.createBudget(
        { name: 'Holiday fund', colour: null, icon: null },
        { ...food, flow: 'nothing', limit: null, period_id: null, pace: 'off' },
        '2026-10-01',
      )
      await open(fund.id, '?date=2026-09-15')
      expect(arrows()).toHaveLength(0)
      expect(h.store.shownDate).toBe('2026-10-01')
      expect(text('[data-only]')).toBe('Counts only from 1 Oct')
      expect(el('[data-banner]')).toBeNull()
      expect(query().date).toBe('2026-09-15')
    })

    it('an envelope shown on a later date keeps its note and arrows away', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const fund = await h.store.createBudget(
        { name: 'Holiday fund', colour: null, icon: null },
        { ...food, flow: 'nothing', limit: null, period_id: null, pace: 'off' },
        '2026-10-01',
      )
      await open(fund.id)
      expect(arrows()).toHaveLength(0)
      expect(el('[data-only]')).toBeNull()
    })
  })

  it('lists counted rows with why', async () => {
    const office = await category('Office')
    const lunch = await h.expense(25, h.ids.restaurants, '2026-11-06', { tags: [h.ids.work] })
    const paper = await h.expense(15, office, '2026-11-07')
    await h.store.force(h.ids.eatingOut, paper.id, 'in')
    const rewe = await income(12, h.ids.restaurants, '2026-11-08', { description__user: 'REWE' })
    const salary = await income(1000, h.ids.salary, '2026-11-03', { tags: [h.ids.work] })
    await h.expense(40, h.ids.restaurants, '2026-11-09')

    await open(h.ids.eatingOut)
    const why = (t: Transaction) => rowOf(t)?.querySelector('[data-why]')?.textContent?.trim()
    // Kept out: off the main list until its group's line is opened.
    expect(rowOf(lunch)).toBeNull()
    expect(why(paper)).toBe('forced in')
    expect(why(rewe)).toBe('refund')
    expect(rowOf(rewe)?.querySelector('[data-counts]')?.textContent).toContain('−12.00')
    expect(text('[data-kept-out]')).toContain('Kept out by Personal: 25.00')
    // Household shares: the dinner (40) and the refund (−12) count in Food too.
    expect(text('[data-also-counted]')).toBe('Also counted in: Food 28.00€')

    await h.router!.push(`/budgets/${h.ids.workMoney}`)
    await vi.waitFor(() => expect(text('h1')).toBe('Work money'))
    await settle()
    const link = rowOf(salary)?.querySelector<HTMLAnchorElement>('a[data-why]')
    expect(link?.textContent?.trim()).toBe('earnings, not counted')
    expect(link?.getAttribute('href')).toBe(`/tags?kind=category&open=${h.ids.salary}`)
    // Work money's own row of the lunch is counted, so it says nothing.
    expect(rowOf(lunch)?.querySelector('[data-why]')).toBeNull()
  })

  it("TZ-07.9 the page's rows are the Transactions page's row, under day headers", async () => {
    const office = await category('Office')
    const t = await split('2026-11-09', [
      [h.ids.food, 60],
      [office, 80],
    ])
    await open(h.ids.foodBudget)
    expect(rowOf(t)?.hasAttribute('data-transaction-item')).toBe(true)
    expect(rowOf(t)?.dataset.partIndex).toBe('0')
    // The chip of the part that counts leads with its amount.
    expect(rowOf(t)?.querySelector('[data-part]')?.textContent).toContain('60.00')
    const headers = [...document.querySelectorAll('[data-counted-rows] [data-day-header]')].map(
      (e) => e.textContent?.trim(),
    )
    expect(headers).toContain('Mon, 9 Nov')
    expect(
      rowOf(t)?.closest('section')?.querySelector('[data-day-header]')?.textContent?.trim(),
    ).toBe('Mon, 9 Nov')
    // What the budget counts is the note's: the part, not the whole.
    expect(rowOf(t)?.querySelector('[data-note] [data-counts]')?.textContent?.trim()).toBe(
      'counts 60.00€',
    )
    // The amount is one piece: a narrow title column breaks the note before it, never inside it.
    expect(rowOf(t)?.querySelector('[data-counts] .whitespace-nowrap')?.textContent?.trim()).toBe(
      '60.00€',
    )
  })

  it("PILE-08.10 a journey budget's counted row offers no Spread", async () => {
    h.tick()
    const period = await h.store.createPeriod(
      'Lisbon trip',
      { kind: 'range', start: '2026-11-01', end: '2026-11-30' },
      '2026-11-01',
    )
    const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    h.tick()
    const made = await h.store.createBudget(
      { name: 'Lisbon trip', colour: null, icon: null },
      { ...food, period_id: period.id },
      '2026-11-01',
    )
    await open(made.id)
    const t = seeded(100)
    expect(rowOf(t)).not.toBeNull()
    expect(rowOf(t)?.querySelector('[data-row-actions] [data-action]')).not.toBeNull()
    const labels = [...rowOf(t)!.querySelectorAll('[data-row-actions] [data-action]')].map((b) =>
      b.getAttribute('aria-label'),
    )
    expect(labels.some((l) => l?.startsWith('Spread'))).toBe(false)
  })

  it('PILE-08.10 a monthly budget\'s row still offers Spread', async () => {
    await open(h.ids.foodBudget)
    const labels = [...rowOf(seeded(100))!.querySelectorAll('[data-row-actions] [data-action]')].map(
      (b) => b.getAttribute('aria-label'),
    )
    expect(labels).toContain('Spread Food over periods…')
  })

  describe('PILE-08.9 redoing a spread', () => {
    async function spreadOpen() {
      const t = seeded(100)
      await h.store.spread(h.ids.foodBudget, t, [40, 60])
      await open(h.ids.foodBudget)
      return t
    }
    const labels = (t: Transaction) =>
      [...rowOf(t)!.querySelectorAll('[data-row-actions] [data-action]')].map((b) => ({
        aria: b.getAttribute('aria-label'),
        text: b.textContent?.trim(),
      }))

    it('PILE-08.9 a spread purchase offers Redo the spread in place of Spread', async () => {
      const t = await spreadOpen()
      const found = labels(t)
      expect(found.map((l) => l.aria)).toContain('Redo the spread of Food…')
      expect(found.map((l) => l.text)).toContain('Redo spread')
      expect(found.map((l) => l.aria)).not.toContain('Spread Food over periods…')
    })

    it('PILE-08.9 a purchase with no spread still offers Spread over periods', async () => {
      await open(h.ids.foodBudget)
      const found = labels(seeded(100)).map((l) => l.aria)
      expect(found).toContain('Spread Food over periods…')
      expect(found).not.toContain('Redo the spread of Food…')
    })

    it('PILE-08.9 Redo then Save replaces the moves', async () => {
      const t = await spreadOpen()
      const before = (await h.repos.moves.list()).map((m) => m.id)
      rowButton(t, 'Redo the spread of Food…').click()
      await settle()
      expect(document.querySelector('.p-dialog-title')?.textContent).toBe('Redo the spread')
      // The current amount fits this period: one share; add the next period and give it 70.
      button('Add a period').click()
      await settle()
      await type('spread-0', '30')
      button('Save').click()
      await settle()
      const after = await h.repos.moves.list()
      expect(after).toHaveLength(1)
      expect(after[0]!.amount).toEqual(moneyAmount(7000, 2, 'EUR'))
      expect(before).not.toContain(after[0]!.id)
    })

    it('PILE-08.9 Redo then Cancel changes nothing', async () => {
      const t = await spreadOpen()
      const before = (await h.repos.moves.list()).map((m) => m.id)
      rowButton(t, 'Redo the spread of Food…').click()
      await settle()
      button('Cancel').click()
      await settle()
      expect((await h.repos.moves.list()).map((m) => m.id)).toEqual(before)
    })
  })

  it("TXLIST-17.9 N does nothing on a budget's page", async () => {
    await open(h.ids.foodBudget)
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'n', code: 'KeyN', bubbles: true, cancelable: true }),
    )
    await settle()
    expect(query().new).toBeUndefined()
    expect(document.querySelector('[role=dialog]')).toBeNull()
  })

  it('actions sit in the row on a PC and behind ⋯ on a phone', async () => {
    await open(h.ids.foodBudget)
    const t = seeded(100)
    const pc = [...rowOf(t)!.querySelectorAll('[data-row-actions] [data-action]')]
    expect(pc.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Leave out Food from this budget',
      'Spread Food over periods…',
    ])
    // The ⋯ menu is in the row too, shown by the list only where it is narrow (see the track test).
    expect(
      rowOf(t)?.querySelector(
        '[data-row-actions-collapsed][class~="hidden"] [data-row-actions-menu]',
      ),
    ).not.toBeNull()
    // A short label fits the actions track beside the other; the target is in the name.
    expect(pc.map((b) => b.textContent?.trim())).toEqual(['Leave out', 'Spread'])
    // The visible label is in the accessible name, word for word (label in name).
    for (const b of pc) expect(b.getAttribute('aria-label')).toContain(b.textContent!.trim())
    expect(pc.map((b) => b.getAttribute('title'))).toEqual([
      'Leave out of this budget',
      'Spread over periods…',
    ])
    // Using one does not also open the transaction.
    rowButton(t, 'Leave out Food from this budget').click()
    await settle()
    expect(query().edit).toBeUndefined()

    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: true,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
    try {
      await h.router!.push(`/budgets/${h.ids.workMoney}`)
      await vi.waitFor(() => expect(text('h1')).toBe('Work money'))
      await open(h.ids.foodBudget)
      const phone = rowOf(seeded(100))!
      expect(phone.querySelector('[data-row-actions] [data-action]')).toBeNull()
      const menuButton = phone.querySelector('[data-row-actions-menu]')!
      expect(menuButton.getAttribute('aria-label')).toBe('Actions for Food')
      // A menu button says what it opens and whether it is open.
      expect(menuButton.getAttribute('aria-haspopup')).toBe('true')
      expect(menuButton.getAttribute('aria-expanded')).toBe('false')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a kept-out row is not in the main list', async () => {
    const lunch = await h.expense(25, h.ids.restaurants, '2026-11-06', { tags: [h.ids.work] })
    await open(h.ids.eatingOut)
    expect(text('[data-kept-out]')).toContain('Kept out by Personal: 25.00')
    expect(rowOf(lunch)).toBeNull()
  })

  it('a kept-out transaction can be counted in from its group line', async () => {
    const lunch = await h.expense(25, h.ids.restaurants, '2026-11-06', {
      tags: [h.ids.work],
      description__user: 'Max lunch',
    })
    await open(h.ids.eatingOut)
    const spent = number('spent')
    const line = button('Kept out by Personal:')
    expect(line.getAttribute('aria-expanded')).toBe('false')
    // A text Button with its chevron, not PrimeVue's icon-only box; the total stands beside it.
    expect(line.classList.contains('p-button-icon-only')).toBe(false)
    expect(line.querySelector('.pi-chevron-right')).not.toBeNull()
    expect(text('[data-kept-out]')).toContain('Kept out by Personal: 25.00')
    line.click()
    await settle()
    expect(line.getAttribute('aria-expanded')).toBe('true')
    expect(line.querySelector('.pi-chevron-down')).not.toBeNull()
    expect(rowOf(lunch)?.dataset.reason).toBe('kept_out')
    // The same size as in the main list, not the line's small text; no repeat of the group's name.
    expect(rowOf(lunch)?.closest('.text-base, .text-sm')?.classList.contains('text-base')).toBe(
      true,
    )
    expect(rowOf(lunch)?.querySelector('[data-why]')).toBeNull()
    const press = rowButton(lunch, 'Count in Max lunch for this budget')
    press.focus()
    press.click()
    await settle()
    expect(rowOf(lunch)?.dataset.reason).toBe('forced_in')
    // The row moved to the main list: the focus follows it, not the page.
    expect(document.activeElement).toBe(rowOf(lunch)?.querySelector('[data-row-button]'))
    expect(number('spent')).not.toBe(spent)
    expect(number('spent')).toContain('25.00')
  })

  it("the day headers are the Transactions page's: Today is named", async () => {
    await h.expense(9, h.ids.food, '2026-11-14', { description__user: 'Bread' })
    await open(h.ids.foodBudget)
    const first = el('[data-counted-rows] [data-day-header]')!
    expect(first.textContent?.replace(/\s+/g, ' ').trim()).toMatch(/^Today /)
    expect(first.querySelector('span.font-normal')).not.toBeNull()
  })

  it("lists a day's rows newest first, as the Transactions page does", async () => {
    const at = (time: string) => localMoment(`2026-11-12T${time}:00.000+01:00`, 'Europe/Berlin')
    // The evening row is written first: its id is the smaller, so only its time puts it on top.
    const evening = await h.expense(9, h.ids.food, '2026-11-12', {
      description__user: 'Evening',
      transaction_at: at('20:00'),
    })
    const morning = await h.expense(8, h.ids.food, '2026-11-12', {
      description__user: 'Morning',
      transaction_at: at('08:00'),
    })
    // A split at 09:00 the budget counts both parts of: its parts in their own order.
    const both = await split('2026-11-12', [
      [h.ids.food, 5],
      [h.ids.restaurants, 6],
    ])
    await open(h.ids.foodBudget)
    for (const density of ['full', 'compact'] as const) {
      useLayoutStore().transactionRows = density
      await settle()
      const day = rowOf(evening)!.closest('section')!
      const listed = [...day.querySelectorAll<HTMLElement>('li[data-id]')].map((li) =>
        li.dataset.id === both.id ? `split ${li.dataset.partIndex}` : li.dataset.id,
      )
      expect(listed, density).toEqual([evening.id, 'split 0', 'split 1', morning.id])
    }
  })

  it('compact rows follow the neighbour rule as on the Transactions page', async () => {
    useLayoutStore().transactionRows = 'compact'
    const a = await h.expense(8, h.ids.food, '2026-11-12', { description__user: 'Bakery' })
    const b = await h.expense(9, h.ids.food, '2026-11-12', { description__user: 'Bakery' })
    await open(h.ids.foodBudget)
    const continued = [a, b].filter((t) => rowOf(t)?.hasAttribute('data-continuation'))
    expect(continued).toHaveLength(1)
  })

  it("a row's actions sit on its line, labelled where the list has room, behind ⋯ where it is narrow", async () => {
    await open(h.ids.foodBudget)
    for (const density of ['full', 'compact'] as const) {
      useLayoutStore().transactionRows = density
      await settle()
      const actions = rowOf(seeded(100))!.querySelector('[data-row-actions]')!
      // Side by side, never stacked, and no taller than a line of text: the row keeps its height.
      expect(actions.className, density).not.toContain('flex-wrap')
      const buttons = [...actions.querySelectorAll('[data-row-actions-inline] button')]
      expect(buttons, density).toHaveLength(2)
      for (const b of buttons) expect(b.className, density).toContain('py-0!')
      expect(buttons.map((b) => b.querySelector('[data-action-label]')?.textContent)).toEqual([
        'Leave out',
        'Spread',
      ])
      // The list is a size container: one under 64 rem wide (any PC width, the sidebar open or
      // not) puts the actions behind one ⋯ in a narrow track, so the title keeps its room; a wide one shows the labels, in a wide track.
      const list = el('[data-counted-rows]')!
      expect(list.classList.contains('@container'), density).toBe(true)
      const track = list.querySelector('ul')!.classList
      for (const c of [
        '[--txn-actions:2.5rem]',
        '@5xl:[--txn-actions:15rem]',
        '[&_[data-row-actions-inline]]:hidden',
        '[&_[data-row-actions-collapsed]]:block',
        '@5xl:[&_[data-row-actions-inline]]:flex',
        '@5xl:[&_[data-row-actions-collapsed]]:hidden',
      ]) {
        expect(track.contains(c), `${density} ${c}`).toBe(true)
      }
    }
  })

  it("a day after today gets the Transactions page's future header tint", async () => {
    await h.expense(9, h.ids.food, '2026-11-20', { description__user: 'Later' })
    await open(h.ids.foodBudget)
    const headers = [...document.querySelectorAll('[data-counted-rows] [data-day-header]')]
    const later = headers.find((e) => e.textContent?.includes('20 Nov'))
    expect(later?.className).toContain('background-image')
    expect(headers.find((e) => e.textContent?.includes('Today'))?.className ?? '').not.toContain(
      'background-image',
    )
  })

  it("Hide amounts: the reveal Button is not inside the group line's Button", async () => {
    await h.expense(25, h.ids.restaurants, '2026-11-06', { tags: [h.ids.work] })
    useLayoutStore().hideAmounts = true
    await open(h.ids.eatingOut)
    const line = button('Kept out by Personal:')
    expect(line.querySelector('button')).toBeNull()
    button('Amount hidden, show it')
    expect(line.getAttribute('aria-expanded')).toBe('false')
  })

  it('a split shows the part that counts', async () => {
    const office = await category('Office')
    const t = await split('2026-11-09', [
      [h.ids.food, 60],
      [office, 80],
    ])
    await open(h.ids.foodBudget)
    const part = rowOf(t)?.querySelector('[data-part]')?.textContent ?? ''
    expect(part).toContain('60.00')
    expect(rowOf(t)?.querySelector('[data-counts]')?.textContent).toContain('60.00')
    expect(rowOf(t)?.textContent).toContain('Food')
    expect(number('spent')).toContain('490.00')
  })

  it('Back to the rule offers Undo, and Undo forces the row in again', async () => {
    const office = await category('Office')
    const paper = await h.expense(15, office, '2026-11-07')
    await h.store.force(h.ids.eatingOut, paper.id, 'in')
    await open(h.ids.eatingOut)
    expect(rowOf(paper)?.dataset.reason).toBe('forced_in')

    rowButton(paper, `Back to the rule for ${paper.description__user ?? 'Office'}`).click()
    await settle()
    expect(rowOf(paper)).toBeNull()
    // The toast, not the row's own button of the same name.
    const toast = () => el('[data-undo-corner]')?.textContent ?? ''
    expect(toast()).toContain('Back to the rule')
    button('Undo').click()
    await settle()
    expect(rowOf(paper)?.dataset.reason).toBe('forced_in')
    expect(toast()).not.toContain('Back to the rule')
  })

  it('Leave out moves a row to left out, and Count it again restores it', async () => {
    await open(h.ids.foodBudget)
    const t = seeded(100)
    expect(rowOf(t)?.dataset.reason).toBe('rule')
    rowButton(t, 'Leave out Food from this budget').click()
    await settle()
    expect(rowOf(t)?.dataset.reason).toBe('forced_out')
    expect(rowOf(t)?.querySelector('[data-why]')?.textContent?.trim()).toBe('left out')
    // A row that does not count is set faint (title and amounts), as before.
    // The faint class targets elements that draw a box at every width (not the PC's `contents`
    // wrapper, whose opacity does nothing), and the amount cell is one of them.
    const faintTargets = () =>
      (rowOf(t)?.className.match(/\[&_(\[data-[a-z-]+\])\]:opacity-60/g) ?? []).map((c) =>
        c.slice(3, c.indexOf(']]') + 1),
      )
    const faint = () => faintTargets().length > 0
    expect(faint()).toBe(true)
    expect(faintTargets()).toContain('[data-cell]')
    for (const target of faintTargets()) {
      for (const e of rowOf(t)!.querySelectorAll(target)) {
        expect(e.className, target).not.toContain('md:contents')
      }
    }
    expect(rowOf(t)!.querySelector('[data-cell]')).not.toBeNull()
    expect(number('spent')).toContain('330.00')
    rowButton(t, 'Count again Food').click()
    await settle()
    expect(rowOf(t)?.dataset.reason).toBe('rule')
    expect(faint()).toBe(false)
    expect(number('spent')).toContain('430.00')
  })

  it('a left-out row is faint all over, its actions aside, in both densities', async () => {
    await open(h.ids.foodBudget)
    const t = seeded(100)
    rowButton(t, 'Leave out Food from this budget').click()
    await settle()
    const targets = () =>
      (rowOf(t)?.className.match(/\[&_(\[data-[a-z0-9-]+\])\]:opacity-60/g) ?? []).map((c) =>
        c.slice(3, c.indexOf(']]') + 1),
      )
    // Whatever of the transaction the row draws, title to amounts, account, chips and note.
    const drawn: Record<'full' | 'compact', string[]> = {
      full: ['[data-icon]', '[data-title]', '[data-line2]', '[data-note]', '[data-chips]'],
      compact: ['[data-wide-text]', '[data-tags]', '[data-account]', '[data-note]'],
    }
    for (const density of ['full', 'compact'] as const) {
      useLayoutStore().transactionRows = density
      await settle()
      for (const target of [...drawn[density], '[data-cell]']) {
        expect(rowOf(t)!.querySelector(target), `${density} draws ${target}`).not.toBeNull()
        expect(targets(), `${density} ${target}`).toContain(target)
      }
      // Nothing is faded twice (a target inside another), and the way back stays at full strength.
      for (const target of targets()) {
        for (const e of rowOf(t)!.querySelectorAll(target)) {
          const outer = targets().filter((o) => o !== target && e.parentElement?.closest(o))
          expect(outer, `${density} ${target} inside`).toEqual([])
          expect(e.querySelector('[data-row-actions]'), `${density} ${target}`).toBeNull()
        }
      }
    }
  })

  it('Count a transaction in… lists what this budget does not count and forces the picked one in', async () => {
    const office = await category('Office')
    const paper = await h.expense(15, office, '2026-11-07', { description__user: 'Paper' })
    await h.expense(20, office, '2026-10-20', { description__user: 'October paper' })
    // A transfer: forcing it into a spending budget could count nothing.
    const kzt = moneyAmount(1500000, 2, 'KZT')
    await h.expense(30, office, '2026-11-08', {
      account_id__to: h.ids.kztCard,
      amount__to: kzt,
      categories: [{ category_id: office, amount__from: EUR(30), amount__to: kzt }],
      description__user: 'To the card',
    })
    await open(h.ids.foodBudget)
    button('Count a transaction in…').click()
    await settle()
    const candidates = () =>
      [...document.querySelectorAll<HTMLElement>('[role=dialog] li[data-id]')].map(
        (li) => li.dataset.id,
      )
    expect(candidates()).toEqual([paper.id])
    await type('count-in-search', 'nothing like it')
    expect(candidates()).toEqual([])
    await type('count-in-search', 'pap')
    button('Count Paper in Food').click()
    await settle()
    expect(document.querySelector('[role=dialog]')).toBeNull()
    expect(
      h.store.overrides.map((o) => [o.budget_id, o.transaction_id, o.force, o.deleted_at_utc]),
    ).toEqual([[h.ids.foodBudget, paper.id, 'in', null]])
    expect(rowOf(paper)?.querySelector('[data-why]')?.textContent?.trim()).toBe('forced in')
    expect(number('spent')).toContain('445.00')
  })

  it("Count a transaction in… offers only what the budget's kind of counting can count", async () => {
    const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    const salary = await income(1000, h.ids.salary, '2026-11-03')
    h.tick()
    const earnings = await h.store.createBudget(
      { name: 'Earnings', colour: null, icon: null },
      { ...food, flow: 'income', limit_kind: 'at_least', rule: allOf(tagCondition(h.ids.work)) },
      '2026-10-01',
    )
    await open(earnings.id)
    button('Count a transaction in…').click()
    await settle()
    // The salary, not the Food expenses: an income budget counts income in income categories.
    expect(
      [...document.querySelectorAll<HTMLElement>('[role=dialog] li[data-id]')].map(
        (li) => li.dataset.id,
      ),
    ).toEqual([salary.id])
    button('Close').click()
    await settle()

    // An envelope counts no transaction: it offers none.
    h.tick()
    const envelope = await h.store.createBudget(
      { name: 'Holiday fund', colour: null, icon: null },
      { ...food, flow: 'nothing', limit: null },
      '2026-10-01',
    )
    await h.router!.push(`/budgets/${envelope.id}`)
    await vi.waitFor(() => expect(text('h1')).toBe('Holiday fund'))
    await settle()
    expect(() => button('Count a transaction in…')).toThrow()
  })

  describe('a closed period looks closed', () => {
    const squash = (e: Element | null | undefined) => e?.textContent?.replace(/\s+/g, ' ').trim()
    const RUNNING = ['booked', 'by-end', 'pace', 'left-per-day']

    it('says it ended and drops the running numbers', async () => {
      await h.expense(1691.39, h.ids.food, '2026-10-10')
      await open(h.ids.foodBudget, '?date=2026-10-15')
      expect(text('[data-ended]')).toBe('This period ended on 31 Oct')
      expect(text('[data-number="spent"] dt')).toBe('Spent')
      expect(text('[data-number="allotted"] dt')).toBe('Allotted')
      expect(text('[data-number="limit"]')).toContain('Limit')
      for (const name of RUNNING) expect(el(`[data-number="${name}"]`), name).toBeNull()
      expect(number('fullness')).not.toBeNull()
      expect(squash(el('[aria-label="This period"] [data-verdict]'))).toBe('over by 991.39€')
      // The banner stays: a way back to today.
      expect(text('[data-banner]')).toContain('Back to today')
    })

    it('reads "within, N left" when the period kept to its limit', async () => {
      await h.expense(100, h.ids.food, '2026-10-10')
      await open(h.ids.foodBudget, '?date=2026-10-15')
      expect(squash(el('[aria-label="This period"] [data-verdict]'))).toBe('within, 600.00€ left')
    })

    it('says nothing of the kind about a running period', async () => {
      await open(h.ids.foodBudget)
      expect(el('[data-ended]')).toBeNull()
      expect(text('[data-number="spent"] dt')).toBe('Spent so far')
      for (const name of RUNNING) expect(el(`[data-number="${name}"]`), name).not.toBeNull()
    })

    it('keeps the words of an income budget: Received, a Target, "reached" or "short by"', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const pay = await h.store.createBudget(
        { name: 'Pay', colour: null, icon: null },
        { ...food, flow: 'income', limit_kind: 'at_least', limit: EUR(1000) },
        '2026-10-01',
      )
      await open(pay.id, '?date=2026-10-15')
      expect(text('[data-number="spent"] dt')).toBe('Received')
      expect(text('[data-number="limit"]')).toContain('Target')
      expect(squash(el('[aria-label="This period"] [data-verdict]'))).toBe('short by 1,000.00€')
      expect(el('[data-number="left-per-day"]')).toBeNull()
    })

    it('reads "reached" when a closed income budget got to its target', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const pay = await h.store.createBudget(
        { name: 'Pay', colour: null, icon: null },
        {
          ...food,
          flow: 'income',
          limit_kind: 'at_least',
          limit: EUR(1000),
          rule: allOf(tagCondition(h.ids.salary)),
        },
        '2026-10-01',
      )
      await income(1200, h.ids.salary, '2026-10-10')
      await open(pay.id, '?date=2026-10-15')
      expect(squash(el('[aria-label="This period"] [data-verdict]'))).toBe('reached')
    })
  })

  describe('an income budget talks about income', () => {
    /** A budget made from Food's settings, with the flow given; no transactions of its own. */
    async function made(
      flow: 'income' | 'transfers_in',
      kind: 'at_least' | 'at_most' = 'at_least',
    ) {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      return h.store.createBudget(
        { name: 'Pay', colour: null, icon: null },
        {
          ...food,
          flow,
          limit_kind: kind,
          limit: EUR(1000),
          into_accounts: flow === 'transfers_in' ? [h.ids.wallet] : [],
        },
        '2026-10-01',
      )
    }
    const squash = (e: Element | null | undefined) => e?.textContent?.replace(/\s+/g, ' ').trim()

    it('shows Received so far, Expected later, Target and Still to reach, and no Left per day', async () => {
      const pay = await made('income')
      await open(pay.id)
      expect(text('[data-number="spent"] dt')).toBe('Received so far')
      expect(text('[data-number="booked"] dt')).toBe('Expected later')
      expect(text('[data-number="limit"]')).toContain('Target')
      expect(squash(el('[aria-label="This period"] [data-verdict]'))).toContain('Still to reach')
      expect(el('[data-number="left-per-day"]')).toBeNull()
      expect(number('pace')).not.toBeNull()
    })

    it('words an income budget set to at most as a cap: Cap, Room left, no Left per day', async () => {
      const pay = await made('income', 'at_most')
      await open(pay.id)
      expect(text('[data-number="spent"] dt')).toBe('Received so far')
      expect(text('[data-number="limit"]')).toContain('Cap')
      expect(el('[data-number="left-per-day"]')).toBeNull()
      expect(squash(el('[aria-label="This period"] [data-verdict]'))).toContain('Room left')
    })

    it('reads Over the cap by, in red, when an income cap is passed', async () => {
      const salary = await category('Wages', true)
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const pay = await h.store.createBudget(
        { name: 'Wages', colour: null, icon: null },
        {
          ...food,
          flow: 'income',
          rule: allOf(tagCondition(salary)),
          limit_kind: 'at_most',
          limit: EUR(1000),
          into_accounts: [],
        },
        '2026-10-01',
      )
      await income(1200, salary, '2026-11-10')
      await open(pay.id)
      const verdictEl = el('[aria-label="This period"] [data-verdict]')
      expect(squash(verdictEl)).toContain('Over the cap by')
      expect(verdictEl?.className).toContain(GAUGE_COLOURS.overSpent)
      expect(verdictEl?.className).not.toContain(GAUGE_COLOURS.spent.over)
    })

    it('words a spending budget set to at least: Target, Still to spend, no Left per day', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const books = await h.store.createBudget(
        { name: 'Books', colour: null, icon: null },
        { ...food, flow: 'spending', limit_kind: 'at_least', limit: EUR(1000) },
        '2026-10-01',
      )
      await open(books.id)
      expect(text('[data-number="spent"] dt')).toBe('Spent so far')
      expect(text('[data-number="limit"]')).toContain('Target')
      expect(squash(el('[aria-label="This period"] [data-verdict]'))).toContain('Still to spend')
      expect(el('[data-number="left-per-day"]')).toBeNull()
    })

    it('says Saved so far for transfers into accounts', async () => {
      const pay = await made('transfers_in')
      await open(pay.id)
      expect(text('[data-number="spent"] dt')).toBe('Saved so far')
      expect(text('[data-number="booked"] dt')).toBe('Booked for later')
    })

    it('names the accounts a transfers-into-accounts budget counts, as the form does', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const pay = await h.store.createBudget(
        { name: 'Saving', colour: null, icon: null },
        {
          ...food,
          flow: 'transfers_in',
          rule: { type: 'everything' },
          limit_kind: 'at_least',
          limit: EUR(1000),
          into_accounts: [h.ids.wallet],
        },
        '2026-10-01',
      )
      await open(pay.id)
      expect(text('[data-rule]')).toBe('Counts: transfers into Wallet')
    })

    it('a transfers-into-accounts rule that narrows keeps its words after the accounts', async () => {
      const pay = await made('transfers_in')
      await open(pay.id)
      expect(text('[data-rule]')).toBe('Counts: transfers into Wallet: Food')
    })

    it('still reads Still to reach when income expected later would reach the target', async () => {
      const salary = await category('Wages', true)
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const pay = await h.store.createBudget(
        { name: 'Wages', colour: null, icon: null },
        {
          ...food,
          flow: 'income',
          rule: allOf(tagCondition(salary)),
          limit_kind: 'at_least',
          limit: EUR(1000),
          into_accounts: [],
        },
        '2026-10-01',
      )
      await income(1200, salary, '2026-11-20')
      await open(pay.id)
      expect(squash(el('[aria-label="This period"] [data-verdict]'))).toContain('Still to reach')
      expect(number('booked')).toContain('1,200.00')
    })
  })

  describe('an envelope', () => {
    /** A Holiday fund with no period that Food sends its leftover to, 120 € moved in on 3 Nov. */
    async function holidayFund() {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const fund = await h.store.createBudget(
        { name: 'Holiday fund', colour: null, icon: null },
        { ...food, flow: 'nothing', limit: null, period_id: null, pace: 'off' },
        '2026-10-01',
      )
      h.tick()
      await h.store.changeSettings(
        h.ids.foodBudget,
        (s) => ({
          ...s,
          carry_over: { ...s.carry_over, leftover: { to: 'budget', budget_id: fund.id } },
        }),
        'all_history',
        h.store.view(h.ids.foodBudget)!.shown!.period,
      )
      h.tick()
      await h.store.createMoves([
        {
          made_on: '2026-11-03',
          from_budget_id: null,
          from_date: null,
          to_budget_id: fund.id,
          to_date: '2026-11-03',
          amount: EUR(120),
          note: null,
          spread_of: null,
        },
      ])
      return fund
    }

    it('GAUGE-07.14 lists moves in, moves out and carried in in its Holds breakdown even at zero', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const fund = await h.store.createBudget(
        { name: 'Empty fund', colour: null, icon: null },
        { ...food, flow: 'nothing', limit: null, period_id: null, pace: 'off' },
        '2026-10-01',
      )
      await open(fund.id)
      expect(number('holds')).toContain('Holds')
      for (const part of ['moves-in', 'moves-out', 'carried-in']) {
        expect(number(part), part).toContain('0.00€')
      }
    })

    it('shows what it holds, its moves and carries, and no spending numbers', async () => {
      const fund = await holidayFund()
      await open(fund.id)
      // October's 700 left over in Food landed on 1 Nov; November's lands on 1 Dec.
      expect(number('holds')).toContain('Holds')
      expect(text('[data-number="holds"] dd')).toContain('820.00€')
      expect(number('moves-in')).toContain('120.00€')
      expect(number('carried-in')).toContain('700.00€')
      for (const gone of ['spent', 'booked', 'by-end', 'available', 'pace', 'left-per-day']) {
        expect(number(gone), gone).toBeNull()
      }
      expect(number('fullness')).toBeNull()
      expect(number('last-period')).toBeNull()
      expect(el('[role=img]')).toBeNull() // no dial
      expect(el('[data-number="limit"]')).toBeNull()
      // It counts no transaction: no list of them, only the moves.
      expect(el('#budget-rows-heading')).toBeNull()
      expect(el('#budget-moves-heading')).not.toBeNull()
      // Today's amount is what landed, not a projection.
      expect(el('[data-holds]')?.classList.contains(DERIVED_CLASS)).toBe(false)
      expect(el('[data-banner]')).toBeNull()
    })

    it('a later date holds what lands by then, as a projection', async () => {
      const fund = await holidayFund()
      await open(fund.id, '?date=2026-12-14')
      // + November's leftover (700 − 430), landing on 1 Dec.
      expect(text('[data-number="holds"] dd')).toContain('1,090.00€')
      const held = el('[data-holds]')!
      expect(held.classList.contains(DERIVED_CLASS)).toBe(true)
      // Its one period holds today too, yet the amount is the date's: the banner names it.
      expect(text('[data-banner]')).toContain('Showing 14 Dec')
      expect(button('Archive')).toBeTruthy()
      expect(held.title).toBe(
        'Projected: what lands by 14 Dec, the periods sending it ending at their by-the-end amounts',
      )
    })

    it('a later date shows what is carried in as a projection too', async () => {
      const fund = await holidayFund()
      await open(fund.id)
      expect(el('[data-carried]')?.classList.contains(DERIVED_CLASS)).toBe(false)
      await h.router!.push({ query: { date: '2026-12-14' } })
      await settle()
      // 700 from October and 270 from November, landing on 1 Dec.
      expect(number('carried-in')).toContain('970.00€')
      const carried = el('[data-carried]')!
      expect(carried.classList.contains(DERIVED_CLASS)).toBe(true)
      expect(carried.title).toBe(el('[data-holds]')!.title)
    })

    it('with no moves, says so plainly beside what was carried in', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const fund = await h.store.createBudget(
        { name: 'Holiday fund', colour: null, icon: null },
        { ...food, flow: 'nothing', limit: null, period_id: null, pace: 'off' },
        '2026-10-01',
      )
      h.tick()
      await h.store.changeSettings(
        h.ids.foodBudget,
        (s) => ({
          ...s,
          carry_over: { ...s.carry_over, leftover: { to: 'budget', budget_id: fund.id } },
        }),
        'all_history',
        h.store.view(h.ids.foodBudget)!.shown!.period,
      )
      await open(fund.id)
      expect(number('carried-in')).toContain('700.00€')
      expect(pageText()).toContain('No moves yet.')
      expect(pageText()).not.toContain('No money moved in or out yet.')
    })

    it('lists a move dated after the date shown as not in yet', async () => {
      const fund = await holidayFund()
      h.tick()
      const [later] = await h.store.createMoves([
        {
          made_on: '2026-11-14',
          from_budget_id: null,
          from_date: null,
          to_budget_id: fund.id,
          to_date: '2026-12-05',
          amount: EUR(30),
          note: null,
          spread_of: null,
        },
      ])
      await open(fund.id)
      expect(text('[data-number="holds"] dd')).toContain('820.00€')
      const row = el(`li[data-move="${later!.id}"]`)!
      expect(row.querySelector('[data-lands-on]')?.textContent).toBe('lands 5 Dec')
      expect(row.querySelector('[data-move-text]')?.className).toContain('text-gray-500')
      const earlier = el('li[data-move]:not([data-move="' + later!.id + '"])')!
      expect(earlier.querySelector('[data-lands-on]')).toBeNull()

      await h.router!.push({ query: { date: '2026-12-05' } })
      await settle()
      expect(text('[data-number="holds"] dd')).toContain('1,120.00€') // + 270 carried, + 30
      expect(el(`li[data-move="${later!.id}"] [data-lands-on]`)).toBeNull()
    })

    it('names where a periodic envelope carries what it holds', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const jar = await h.store.createBudget(
        { name: 'Coffee jar', colour: null, icon: null },
        {
          ...food,
          flow: 'nothing',
          limit: null,
          pace: 'off',
          carry_over: {
            ...food.carry_over,
            leftover: { to: 'budget', budget_id: h.ids.foodBudget },
          },
        },
        '2026-10-01',
      )
      h.tick()
      await h.store.createMoves([
        {
          made_on: '2026-11-03',
          from_budget_id: null,
          from_date: null,
          to_budget_id: jar.id,
          to_date: '2026-11-03',
          amount: EUR(50),
          note: null,
          spread_of: null,
        },
      ])
      await open(jar.id)
      expect(text('[data-number="holds"] dd')).toContain('50.00€')
      expect(text('[data-number="carried-out"]')).toBe('Carried out to Food −50.00€')
    })

    it('its history says what it held at the end of each period, and how money came and went', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const jar = await h.store.createBudget(
        { name: 'Coffee jar', colour: null, icon: null },
        {
          ...food,
          flow: 'nothing',
          limit: null,
          pace: 'off',
          carry_over: {
            ...food.carry_over,
            leftover: { to: 'budget', budget_id: h.ids.foodBudget },
          },
        },
        '2026-10-01',
      )
      h.tick()
      await h.store.createMoves([
        {
          made_on: '2026-10-03',
          from_budget_id: null,
          from_date: null,
          to_budget_id: jar.id,
          to_date: '2026-10-03',
          amount: EUR(80),
          note: null,
          spread_of: null,
        },
        {
          made_on: '2026-10-20',
          from_budget_id: jar.id,
          from_date: '2026-10-20',
          to_budget_id: null,
          to_date: null,
          amount: EUR(30),
          note: null,
          spread_of: null,
        },
      ])
      await open(jar.id)
      const october = text('[data-history="2026-10-01"]')!
      expect(october).toContain('Held 50.00€')
      expect(text('[data-history="2026-10-01"] [data-held-flows]')).toBe(
        'Moves in 80.00€ · Moves out −30.00€ · Carried out to Food −50.00€',
      )
      for (const gone of ['Limit', 'By the end', 'within', 'none']) {
        expect(october, gone).not.toContain(gone)
      }
      expect(el('[data-history="2026-10-01"] [data-verdict]')).toBeNull()
      // Its rows name what they hold: no Limit / Spent / Verdict columns over them.
      expect(el('[data-history-header]')).toBeNull()
    })
  })

  it('a row without a rate makes the total a bound naming KZT', async () => {
    const kzt: MoneyAmount = moneyAmount(500000, 2, 'KZT')
    const t = await h.expense(kzt, h.ids.food, '2026-11-11')
    await open(h.ids.foodBudget)
    expect(number('spent')).toContain('≥')
    expect(number('spent')).toContain('430.00')
    expect(number('spent')).toContain('no KZT → EUR rate')
    // In the dial, larger than before and the relation kept to its amount: no line ends in "≥".
    const verdict = el('[data-dial] [data-verdict]')!
    expect(verdict.textContent).toMatch(/[≈≥≤]\u00a0/)
    expect(verdict.className).toContain('text-sm')
    expect(el('[data-dial] [data-verdict-of]')?.className).toContain('text-xs')
    expect(rowOf(t)?.querySelector('[data-no-rate]')?.textContent).toContain('no KZT → EUR rate')
    // The rate note is not what it counts, and a row that does not count has none.
    expect(rowOf(t)?.querySelector('[data-counts]')).toBeNull()
    rowButton(t, 'Leave out Food from this budget').click()
    await settle()
    expect(rowOf(t)?.querySelector('[data-no-rate]')).toBeNull()
  })

  describe('an amount lacking a rate shows ≈ and the currency, and only then (final review P3)', () => {
    it("this period's row without a rate leaves what is available exact", async () => {
      await h.expense(moneyAmount(500000, 2, 'KZT'), h.ids.food, '2026-11-11')
      await open(h.ids.foodBudget)
      expect(number('by-end')).toContain('no KZT → EUR rate')
      const available = text('[data-number="allotted"] dd')!
      expect(available).toContain('700.00€')
      expect(available).not.toContain('≈')
      expect(available).not.toContain('no KZT')
    })

    it("a pile fed by a row without a rate makes what is available, and Last period's, approximate", async () => {
      await h.store.changeSettings(
        h.ids.foodBudget,
        (s) => ({
          ...s,
          carry_over: {
            ...s.carry_over,
            leftover: { to: 'own', cap: null, past_cap: { to: 'drop' } },
          },
        }),
        'all_history',
        h.store.view(h.ids.foodBudget)!.shown!.period,
      )
      await h.expense(moneyAmount(500000, 2, 'KZT'), h.ids.food, '2026-10-11')
      await open(h.ids.foodBudget)
      const available = text('[data-number="allotted"] dd')!
      expect(available).toContain('≈')
      expect(available).toContain('no KZT → EUR rate')
      // October itself: its pile had nothing fed in, so its available is exact.
      expect(number('last-period')).not.toContain('≈')
      // December's Last period is November, whose available the pile fed.
      await h.router!.push({ query: { date: '2026-12-14' } })
      await settle()
      expect(number('last-period')).toContain('≈')
      expect(number('last-period')).toContain('no KZT → EUR rate')
    })
  })

  it("lists the period's moves; Remove offers Undo, and Undo brings the move back", async () => {
    const [made] = await h.store.createMoves([
      {
        made_on: '2026-11-03',
        from_budget_id: null,
        from_date: null,
        to_budget_id: h.ids.foodBudget,
        to_date: '2026-11-03',
        amount: EUR(50),
        note: 'Birthday money',
        spread_of: null,
      },
    ])
    const wrapper = await open(h.ids.foodBudget)
    const moveRow = () => el(`li[data-move="${made!.id}"]`)
    expect(moveRow()?.textContent?.replace(/\s+/g, ' ')).toContain('50.00€ from Outside')
    expect(moveRow()?.textContent).toContain('Birthday money')
    expect(number('allotted')).toContain('750.00')

    button('Remove the move from Outside').click()
    await settle()
    expect(h.store.moves.map((m) => m.id)).toEqual([])
    expect(moveRow()).toBeNull()
    expect(pageText()).toContain('Move removed')
    button('Undo').click()
    await settle()
    expect(h.store.moves.map((m) => m.id)).toEqual([made!.id])
    expect(moveRow()).not.toBeNull()
    expect(pageText()).not.toContain('Move removed')

    // The Move dialog's own Remove offers the same Undo.
    await h.store.removeMoves([made!.id])
    wrapper.findComponent(MoveDialog).vm.$emit('removed', made!.id)
    await settle()
    expect(pageText()).toContain('Move removed')
    button('Undo').click()
    await settle()
    expect(h.store.moves.map((m) => m.id)).toEqual([made!.id])
  })

  it('tapping a row opens the transaction dialog', async () => {
    await open(h.ids.foodBudget)
    const t = seeded(200)
    ;(rowOf(t)!.querySelector('[data-row-button]') as HTMLElement).click()
    await vi.waitFor(() => expect(input('transaction-amount')).not.toBeNull())
    await settle()
    expect(query().edit).toBe(t.id)
    h.router!.back()
    await settle()
    await settle()
    expect(query().edit).toBeUndefined()
    expect(document.querySelector('[role=dialog]')).toBeNull()
  })

  it('history lists 12 closed periods newest first, and Show 12 more shows the rest', async () => {
    await h.store.setStart(h.ids.foodBudget, '2025-07-01')
    await open(h.ids.foodBudget)
    const periods = () =>
      [...document.querySelectorAll<HTMLElement>('li[data-history]')].map(
        (li) => li.dataset.history,
      )
    expect(periods()).toHaveLength(12)
    expect(periods()[0]).toBe('2026-10-01')
    expect(periods()[11]).toBe('2025-11-01')
    // Its start shows once the period it started is listed.
    expect(el('[data-change="2025-07-01"]')).toBeNull()
    button('Show 12 more').click()
    await settle()
    expect(h.store.historyLength).toBe(24)
    expect(periods()).toHaveLength(16)
    expect(periods()[15]).toBe('2025-07-01')
    expect(text('li:last-child[data-change="2025-07-01"]')).toBe('From 1 Jul 2025: Started')
    expect(() => button('Show 12 more')).toThrow()
  })

  // Z1 fix, item 6: the last "Show 12 more" took its button away, and the focus with it.
  it('the last Show 12 more hands the focus to the first row it showed', async () => {
    await h.store.setStart(h.ids.foodBudget, '2024-07-01')
    await open(h.ids.foodBudget)
    const more = () => button('Show 12 more')
    more().focus()
    more().click()
    await settle()
    // More to come: the button stays, and keeps the focus.
    expect(document.querySelectorAll('li[data-history]')).toHaveLength(24)
    expect(document.activeElement).toBe(more())
    more().click()
    await settle()
    expect(() => more()).toThrow()
    expect(document.querySelectorAll('li[data-history]')).toHaveLength(28)
    const first = el('li[data-history="2024-10-01"] button')
    expect(first).not.toBeNull()
    expect(document.activeElement).toBe(first)
  })

  describe('history as a compact table', () => {
    it('is a table with one header', async () => {
      await open(h.ids.foodBudget)
      const headers = document.querySelectorAll('[data-history-header]')
      expect(headers).toHaveLength(1)
      const cells = [...headers[0]!.children].map((c) => c.textContent?.trim())
      expect(cells).toEqual(['Period', 'Limit', 'Spent', 'Verdict'])
    })

    it('says Target and Received in the header of an income budget', async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const pay = await h.store.createBudget(
        { name: 'Pay', colour: null, icon: null },
        { ...food, flow: 'income', limit_kind: 'at_least' },
        '2026-10-01',
      )
      await open(pay.id)
      const cells = [...el('[data-history-header]')!.children].map((c) => c.textContent?.trim())
      expect(cells).toEqual(['Period', 'Target', 'Received', 'Verdict'])
    })

    it("a row's phone labels follow the settings of its own period, not the budget's now", async () => {
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const pay = await h.store.createBudget(
        { name: 'Pay', colour: null, icon: null },
        { ...food, limit: EUR(1000) },
        '2026-09-01',
      )
      const october = h.store.periodsOf(pay.id, '2026-10-01', '2026-10-01')[0]!
      await h.store.changeSettings(
        pay.id,
        (s) => ({ ...s, flow: 'income', limit_kind: 'at_least' }),
        'from_this',
        october,
      )
      await open(pay.id)
      const row = (start: string) => text(`li[data-history="${start}"]`)!
      expect(row('2026-09-01')).toContain('Limit')
      expect(row('2026-09-01')).toContain('Spent')
      expect(row('2026-09-01')).not.toContain('Target')
      expect(row('2026-10-01')).toContain('Target')
      expect(row('2026-10-01')).toContain('Received')
    })

    it('the verdict carries its amount and colour', async () => {
      await h.expense(1839.71, h.ids.food, '2026-10-10')
      await open(h.ids.foodBudget)
      const verdict = el('li[data-history="2026-10-01"] [data-verdict]')!
      expect(verdict.textContent?.replace(/\s+/g, ' ').trim()).toBe('over by 1,139.71€')
      expect(verdict.className).toContain(GAUGE_COLOURS.spent.over)
    })

    it('a phone row spaces its labels, and a separator wraps with the item it leads', async () => {
      await h.expense(1839.71, h.ids.food, '2026-10-10')
      await open(h.ids.foodBudget)
      const row = el('li[data-history="2026-10-01"]')!
      const squashed = row.textContent!.replace(/\s+/g, ' ')
      expect(squashed).toContain('Limit 700.00€')
      expect(squashed).toContain('Spent 1,839.71€')
      // Each "·" is the first thing in the item after it: a verdict that wraps takes its "·" along,
      // and the line's clip hides a "·" that starts a line, so none dangles at a line's end.
      const separators = [...row.querySelectorAll('[aria-hidden="true"]')].filter(
        (e) => e.textContent?.trim() === '·',
      )
      expect(separators.length).toBeGreaterThanOrEqual(2)
      for (const sep of separators) {
        const item = sep.parentElement!
        expect(item.firstElementChild).toBe(sep)
        expect(item.textContent!.replace('·', '').trim()).not.toBe('')
        expect(item.closest('.overflow-x-clip')).not.toBeNull()
      }
      expect(
        separators[separators.length - 1]!.parentElement!.querySelector('[data-verdict]'),
      ).not.toBeNull()
    })

    it("the period's dates look like a link", async () => {
      await open(h.ids.foodBudget)
      const link = el('li[data-history="2026-10-01"] button')!
      expect(link.className).toContain('p-button-link')
      expect(link.getAttribute('aria-label')).toBe('Show 1 Oct – 31 Oct')
    })
  })

  it("a cut-short period's history row shows the prorated limit its verdict goes by", async () => {
    h.tick()
    const snacks = await h.store.createBudget(
      { name: 'Snacks', colour: null, icon: null },
      h.store.versionsOf(h.ids.foodBudget)[0]!.settings!,
      '2026-10-14',
    )
    await h.expense(450, h.ids.food, '2026-10-20')
    await open(snacks.id)
    const october = el('li[data-history="2026-10-14"]')!
    // 700 € × 18 of October's 31 days: 406.45 €, which 450 € is over.
    const limit = october.querySelector<HTMLElement>('[data-limit]')!
    expect(limit.textContent?.trim()).toBe('406.45€')
    expect(limit.classList.contains(DERIVED_CLASS)).toBe(true)
    expect(limit.title).toBe('Prorated: 18 of 31 days')
    expect(october.querySelector('[data-verdict]')?.textContent?.trim()).toBe('over by 43.55€')
    // Shown, the period's numbers name the same limit.
    button('Show 14 Oct – 31 Oct').click()
    await settle()
    const shownLimit = el('[data-number="limit"] [data-limit]')!
    expect(shownLimit.textContent?.trim()).toBe('406.45€')
    expect(shownLimit.title).toBe('Prorated: 18 of 31 days')
    button('Back to today').click()
    await settle()
    // A whole period's limit is the setting as it is.
    await h.store.setStart(snacks.id, '2026-09-01')
    await settle()
    const whole = el('li[data-history="2026-10-01"] [data-limit]')!
    expect(whole.textContent?.trim()).toBe('700.00€')
    expect(whole.classList.contains(DERIVED_CLASS)).toBe(false)
    expect(whole.title).toBe('')
    expect(el('li[data-history="2026-10-01"] [data-verdict]')?.textContent?.trim()).toBe(
      'within, 250.00€ left',
    )
  })

  it('shows each settings change next to the period it started', async () => {
    await h.store.setStart(h.ids.foodBudget, '2026-08-01')
    const october = h.store.periodsOf(h.ids.foodBudget, '2026-10-01', '2026-10-01')[0]!
    await h.store.changeSettings(
      h.ids.foodBudget,
      (s) => ({ ...s, limit: EUR(800) }),
      'from_this',
      october,
    )
    const november = h.store.periodsOf(h.ids.foodBudget, '2026-11-14', '2026-11-14')[0]!
    // This period only: the change back from 1 Dec is not history yet.
    await h.store.changeSettings(
      h.ids.foodBudget,
      (s) => ({ ...s, pace: 'off' }),
      'this_only',
      november,
    )
    expect(h.store.versionsOf(h.ids.foodBudget).map((v) => v.from)).toContain('2026-12-01')
    await open(h.ids.foodBudget)
    const items = [...document.querySelectorAll<HTMLElement>('[data-history], [data-change]')].map(
      (li) =>
        li.dataset.history !== undefined
          ? `period ${li.dataset.history}`
          : `change ${li.dataset.change}: ${li.textContent!.replace(/\s+/g, ' ').trim()}`,
    )
    expect(items).toEqual([
      'change 2026-11-01: From 1 Nov: Pace: straight → off',
      'period 2026-10-01',
      'change 2026-10-01: From 1 Oct: Limit 700.00€ → 800.00€',
      'period 2026-09-01',
      'period 2026-08-01',
      'change 2026-08-01: From 1 Aug: Started',
    ])
  })

  it('a limit change for the next period shows under the limit and at the top of History', async () => {
    const november = h.store.periodsOf(h.ids.workMoney, '2026-11-14', '2026-11-14')[0]!
    // This period only: Work money goes back to 150 from 1 Dec.
    await h.store.changeSettings(
      h.ids.workMoney,
      (s) => ({ ...s, limit: EUR(250) }),
      'this_only',
      november,
    )
    await open(h.ids.workMoney)
    expect(text('[data-number="limit"]')).toContain('250.00')
    expect(text('[data-later-change]')).toBe('A change on 1 Dec still sets 150.00€.')
    expect(document.querySelectorAll('[data-upcoming]')).toHaveLength(1)
    // The first row under the table's header.
    const first = el('#budget-history-heading')!.nextElementSibling!.querySelector(
      'li:not([data-history-header])',
    )!
    expect(first.hasAttribute('data-upcoming')).toBe(true)
    expect(text('[data-upcoming]')).toBe('From 1 Dec: Limit 250.00€ → 150.00€ (scheduled)')
    expect(el('[data-upcoming]')!.className).toContain('text-gray')

    // Showing December: the change is the shown period's own now.
    await open(h.ids.workMoney, '?date=2026-12-14')
    expect(el('[data-later-change]')).toBeNull()
    expect(el('[data-upcoming]')).toBeNull()
  })

  // Z1 fix, item 3: History listed a change at its saved day while the engine applied it on another.
  describe('History lists each change once, on the day it applies', () => {
    /** Every History line naming a change, as it reads. */
    const changeRows = () =>
      [...document.querySelectorAll<HTMLElement>('[data-change], [data-upcoming]')].map(
        (li) => li.textContent?.replace(/\s+/g, ' ').trim() ?? '',
      )

    it('a change a restart moved shows once, where it lands, scheduled', async () => {
      const november = h.store.periodsOf(h.ids.workMoney, '2026-11-14', '2026-11-14')[0]!
      // This period only: 150 again from 1 Dec; then one full period from today, 14 Nov – 13 Dec.
      await h.store.changeSettings(
        h.ids.workMoney,
        (s) => ({ ...s, limit: EUR(250) }),
        'this_only',
        november,
      )
      h.tick()
      await h.store.startPeriod(h.ids.month, h.ids.workMoney, '2026-11-14', false, 'one_period')
      await open(h.ids.workMoney)
      expect(text('[data-period-label]')).toBe('14 Nov – 13 Dec')
      expect(changeRows().filter((r) => r.includes('250.00€ → 150.00€'))).toEqual([
        'From 14 Dec: Limit 250.00€ → 150.00€ (scheduled)',
      ])
    })

    it('a change dated after today reads (scheduled) wherever History lists it', async () => {
      h.tick()
      const chain = await h.store.createPeriod(
        'Chain',
        { kind: 'days', every: 14, anchor: '2026-11-02' },
        '2020-01-01',
      )
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const made = await h.store.createBudget(
        { name: 'Chain', colour: null, icon: null },
        { ...food, period_id: chain.id, limit: EUR(100) },
        '2026-11-02',
      )
      // 2–15 Nov holds today; the change counts from the period 30 Nov – 13 Dec.
      const later = h.store.periodsOf(made.id, '2026-11-30', '2026-11-30')[0]!
      expect(later).toMatchObject({ start: '2026-11-30', end: '2026-12-13' })
      h.tick()
      await h.store.changeSettings(made.id, (s) => ({ ...s, limit: EUR(140) }), 'from_this', later)
      await open(made.id, '?date=2026-12-05')
      expect(text('[data-change="2026-11-30"]')).toBe(
        'From 30 Nov: Limit 100.00€ → 140.00€ (scheduled)',
      )
    })

    // Z1 fix, item 4a: an archive's stop showed and the restart of "From the next period" did not.
    it("an archive's stop and an unarchive's restart show the same way", async () => {
      const today = h.store.periodsOf(h.ids.foodBudget, '2026-11-14', '2026-11-14')[0]!
      await h.store.archive(h.ids.foodBudget, 'stop_today', today)
      h.tick()
      await h.store.unarchive(
        h.ids.foodBudget,
        'next_start',
        h.store.periodIfUnarchived(h.ids.foodBudget)!,
      )
      const expected = ['From 1 Dec: Unarchived (scheduled)', 'From 15 Nov: Archived (scheduled)']
      // On the gap between them, and on today's period.
      await open(h.ids.foodBudget, '?date=2026-11-20')
      expect(text('[data-no-period]')).toBe('Not counting on 20 Nov')
      expect(changeRows().slice(0, 2)).toEqual(expected)
      await open(h.ids.foodBudget)
      expect(changeRows().slice(0, 2)).toEqual(expected)
    })
  })

  it('a change that already happened shows no note and no scheduled row on an earlier period', async () => {
    const november = h.store.periodsOf(h.ids.foodBudget, '2026-11-14', '2026-11-14')[0]!
    // From 1 Nov: before today (14 Nov), after the October period shown below.
    await h.store.changeSettings(
      h.ids.foodBudget,
      (s) => ({ ...s, limit: EUR(900) }),
      'from_this',
      november,
    )
    await open(h.ids.foodBudget, '?date=2026-10-14')
    expect(el('[data-later-change]')).toBeNull()
    expect(el('[data-upcoming]')).toBeNull()
  })

  // Final re-review, New Breakage 1: its one period starts on 1 Oct, and the rule changed today.
  it('a budget with no period shows its rule as changed from today', async () => {
    h.tick()
    await h.store.changeSettings(
      h.ids.workMoney,
      (s) => ({ ...s, period_id: null }),
      'all_history',
      h.store.view(h.ids.workMoney)!.shown!.period,
    )
    const shown = h.store.view(h.ids.workMoney)!.shown!.period
    expect(shown).toMatchObject({ start: '2026-10-01', end: null })
    h.tick()
    // "From today on": a change in a period with no end counts from today.
    await h.store.changeSettings(
      h.ids.workMoney,
      (s) => ({ ...s, rule: allOf(tagCondition(h.ids.restaurants)) }),
      'from_this',
      shown,
    )
    expect(h.store.versionsOf(h.ids.workMoney).map((v) => v.from)).toEqual([
      '2026-10-01',
      '2026-11-14',
    ])
    await open(h.ids.workMoney)
    expect(text('[data-rule]')).toBe('Counts: Restaurants')
  })

  it('the rule line says what it is', async () => {
    await open(h.ids.foodBudget)
    expect(text('[data-rule]')).toBe('Counts: Food')
    const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    h.tick()
    const envelope = await h.store.createBudget(
      { name: 'Holiday fund', colour: null, icon: null },
      { ...food, flow: 'nothing', limit: null },
      '2026-10-01',
    )
    await h.router!.push(`/budgets/${envelope.id}`)
    await vi.waitFor(() => expect(text('h1')).toBe('Holiday fund'))
    await settle()
    expect(text('[data-rule]')).toBe('No transactions counted during this period')
  })

  it('names the budget in its actions', async () => {
    await open(h.ids.foodBudget)
    for (const name of [
      'Edit Food',
      'Move money from Food',
      'Start a new period for Food',
      'Count a transaction in Food…',
    ]) {
      expect(el(`button[aria-label="${name}"]`), name).not.toBeNull()
    }
  })

  it('Start a new period asks the whole named period or only this budget', async () => {
    await open(h.ids.foodBudget)
    button('Start a new period').click()
    await settle()
    expect(pageText()).toContain('Calendar month: 3 budgets')
    expect(pageText()).toContain('Only Food')
    expect(button('Start').disabled).toBe(true)
    input('period-start-all').click()
    await settle()
    button('Start').click()
    await settle()
    const starts = () =>
      h.store.periodStarts.map((s) => ({ period: s.period_id, budget: s.budget_id, date: s.date }))
    expect(starts()).toEqual([{ period: h.ids.month, budget: null, date: '2026-11-14' }])
    expect(document.querySelector('[role=dialog]')).toBeNull()

    button('Start a new period').click()
    await settle()
    input('period-start-on-date').click()
    await settle()
    await type('period-start-date', '2026-11-20')
    input('period-start-one').click()
    await settle()
    button('Start').click()
    await settle()
    expect(starts()).toEqual([
      { period: h.ids.month, budget: null, date: '2026-11-14' },
      { period: h.ids.month, budget: h.ids.foodBudget, date: '2026-11-20' },
    ])
  })

  it('Start a new period offers Undo, and Undo takes the start back', async () => {
    await open(h.ids.foodBudget)
    button('Start a new period').click()
    await settle()
    input('period-start-one').click()
    await settle()
    button('Start').click()
    await settle()
    expect(h.store.periodStarts.map((s) => s.date)).toEqual(['2026-11-14'])
    expect(text('[data-undo-corner]')).toContain('New period started')
    button('Undo').click()
    await settle()
    expect(h.store.periodStarts).toEqual([])
    expect(text('[data-undo-corner]')).toBe('')
  })

  it('Start a new period restarts the period the budget is on today, whatever period is shown', async () => {
    h.tick()
    const week = await h.store.createPeriod('Week', CALENDAR_WEEK, '2020-01-01')
    h.tick()
    await h.store.changeSettings(
      h.ids.foodBudget,
      (s) => ({ ...s, period_id: week.id }),
      'from_next',
      h.store.view(h.ids.foodBudget)!.shown!.period,
    )
    await open(h.ids.foodBudget, '?date=2026-12-10')
    expect(text('[data-period-label]')).toContain('7 Dec')
    button('Start a new period').click()
    await settle()
    expect(pageText()).toContain('Calendar month: 3 budgets')
    expect(pageText()).not.toContain('Week:')
  })

  it('an archived budget offers Unarchive and Hide; Hide then Unhide', async () => {
    const today = h.store.periodsOf(h.ids.foodBudget, '2026-11-14', '2026-11-14')[0]!
    await h.store.archive(h.ids.foodBudget, 'drop_current', today)
    await open(h.ids.foodBudget)
    expect(text('[data-no-period]')).toBe('Not counting on 14 Nov')
    expect(el('[data-banner]')).toBeNull()
    // The page says so, not only its actions.
    expect(text('[data-archived]')).toBe('Archived on 14 Nov')
    expect(() => button('Archive')).toThrow()
    expect(button('Unarchive')).toBeTruthy()
    button('Hide').click()
    await settle()
    const food = () => h.store.budgets.find((b) => b.id === h.ids.foodBudget)!
    expect(food().hidden_at_utc).not.toBeNull()
    expect(text('[data-archived]')).toBe('Archived on 14 Nov · Hidden')
    button('Unhide').click()
    await settle()
    expect(food().hidden_at_utc).toBeNull()
    expect(text('[data-archived]')).toBe('Archived on 14 Nov')
    expect(button('Hide')).toBeTruthy()
  })

  it('an active budget has no archived banner', async () => {
    await open(h.ids.foodBudget)
    expect(el('[data-archived]')).toBeNull()
  })

  it("offers Archive only on today's period", async () => {
    await open(h.ids.foodBudget)
    expect(button('Archive')).toBeTruthy()
    button('Next period').click()
    await settle()
    expect(() => button('Archive')).toThrow()
    expect(text('[data-banner]')).toContain('Showing 1 Dec – 31 Dec')
    button('Back to today').click()
    await settle()
    expect(query().date).toBeUndefined()
    expect(h.store.shownDate).toBe('2026-11-14')
    expect(el('[data-banner]')).toBeNull()
    expect(button('Archive')).toBeTruthy()
  })

  // Z1 fix, item 7: Archive and Unarchive had no Undo.
  describe('Archive and Unarchive offer Undo, which puts the page back exactly', () => {
    /** The page as it reads: its actions, and all under its title (numbers, rows, History). */
    const pageNow = () => ({
      actions: [...document.querySelectorAll('h1 + div button')].map((b) =>
        b.getAttribute('aria-label'),
      ),
      page: text('[data-budget-page]'),
    })

    /** Picks `choice` in the open archive dialog, if it offers any, and confirms with `verb`. */
    async function confirm(verb: 'Archive' | 'Unarchive', choice: string | null) {
      if (choice !== null) {
        input(`archive-choice-${choice}`).click()
        await settle()
      }
      button(verb).click()
      await settle()
    }

    /** Undo, then the page is as it was. */
    async function expectUndoneTo(before: ReturnType<typeof pageNow>, toast: string) {
      expect(pageNow()).not.toEqual(before)
      expect(text('[data-undo-corner]')).toContain(toast)
      button('Undo').click()
      await settle()
      expect(pageNow()).toEqual(before)
      expect(text('[data-undo-corner]')).toBe('')
    }

    it.each(['drop_current', 'stop_today', 'stop_next'])('after Archive, %s', async (choice) => {
      await open(h.ids.foodBudget)
      const before = pageNow()
      button('Archive Food').click()
      await settle()
      await confirm('Archive', choice)
      await expectUndoneTo(before, 'Budget archived')
    })

    it.each(['current_start', 'today', 'next_start'])('after Unarchive, %s', async (choice) => {
      const today = h.store.periodsOf(h.ids.foodBudget, '2026-11-14', '2026-11-14')[0]!
      await h.store.archive(h.ids.foodBudget, 'drop_current', today)
      h.tick()
      await h.store.hide(h.ids.foodBudget)
      await open(h.ids.foodBudget)
      const before = pageNow()
      expect(before.actions).toContain('Unhide Food')
      button('Unarchive Food').click()
      await settle()
      await confirm('Unarchive', choice)
      await expectUndoneTo(before, 'Budget unarchived')
    })

    it('after Archive and Unarchive of a budget that does not count today', async () => {
      h.tick()
      const period = await h.store.createPeriod(
        'Trip',
        { kind: 'range', start: '2026-09-14', end: '2026-09-30' },
        '2020-01-01',
      )
      const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
      h.tick()
      const trip = await h.store.createBudget(
        { name: 'Trip', colour: null, icon: null },
        { ...food, period_id: period.id },
        '2026-09-14',
      )
      await open(trip.id)
      const active = pageNow()
      button('Archive Trip').click()
      await settle()
      await confirm('Archive', null)
      await expectUndoneTo(active, 'Budget archived')

      await h.store.archive(trip.id, 'stop_today', null)
      await open(trip.id)
      const archived = pageNow()
      button('Unarchive Trip').click()
      await settle()
      await confirm('Unarchive', null)
      await expectUndoneTo(archived, 'Budget unarchived')
    })

    it("after the budget form's Archive", async () => {
      await open(h.ids.foodBudget)
      const before = pageNow()
      button('Edit Food').click()
      await settle()
      button('Archive Food').click()
      await settle()
      await confirm('Archive', 'stop_today')
      expect(document.querySelector('[role=dialog]')).toBeNull()
      await expectUndoneTo(before, 'Budget archived')
    })
  })

  // Z1 fix, item 4b: the gap between an archive and "From the next period" had no way back.
  it('a recurring budget on a date it does not count offers Back to today', async () => {
    const today = h.store.periodsOf(h.ids.foodBudget, '2026-11-14', '2026-11-14')[0]!
    await h.store.archive(h.ids.foodBudget, 'stop_today', today)
    h.tick()
    await h.store.unarchive(
      h.ids.foodBudget,
      'next_start',
      h.store.periodIfUnarchived(h.ids.foodBudget)!,
    )
    await open(h.ids.foodBudget, '?date=2026-11-20')
    expect(text('[data-no-period]')).toBe('Not counting on 20 Nov')
    expect(text('[data-banner]')).toContain('Showing 20 Nov')
    button('Back to today').click()
    await settle()
    expect(query().date).toBeUndefined()
    expect(text('[data-period-label]')).toBe('1 Nov – 14 Nov')
    expect(el('[data-banner]')).toBeNull()
  })

  it('reads the store again on every entry', async () => {
    await open(h.ids.foodBudget)
    // Written behind the store's back, as a sync would.
    await h.repos.budgets.update(h.ids.foodBudget, { name: 'Groceries' })
    h.store.historyLength = 24
    await h.router!.push('/budgets')
    await settle()
    h.store.shownDate = '2027-01-01'
    await h.router!.push(`/budgets/${h.ids.foodBudget}`)
    await vi.waitFor(() => expect(text('h1')).toBe('Groceries'))
    expect(h.store.historyLength).toBe(12)
    expect(h.store.shownDate).toBe('2026-11-14')
  })
})

// Final review I2: opened on a budget's page, the startup's load and the page's raced, and the
// page said "This budget is not there." for a moment.
describe('BudgetView opened at startup', () => {
  beforeEach(async () => {
    await teardownHarness(h)
    h = await setupHarness({ loaded: false })
  })

  it('never says the budget is not there while it exists, a load already running', async () => {
    const seen = new Set<string>()
    const observer = new MutationObserver(() => {
      if (pageText().includes('This budget is not there.')) seen.add('not there')
    })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    // Imported first: the route's lazy import then takes no time, as in an app already loaded.
    await import('../BudgetView.vue')
    const startup = h.store.load() // the startup's, reading when the page mounts
    try {
      await open(h.ids.foodBudget)
      await startup
      await settle()
    } finally {
      observer.disconnect()
    }
    expect([...seen]).toEqual([])
    expect(document.querySelector('[data-budget-page]')).not.toBeNull()
  })
})
