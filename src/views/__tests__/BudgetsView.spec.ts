import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { VueWrapper } from '@vue/test-utils'
import { moneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { CALENDAR_WEEK, EUR, payday, settings } from '@/budgets/__tests__/fixtures'
import { setBudgetRepositories } from '@/budgets/init'
import { createSqliteBudgetRepositories } from '@/db/repositories/budgets'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import type { Arrangement } from '@/budgets/types'
import Dialog from 'primevue/dialog'
import BudgetEditDialog from '@/components/budgets/BudgetEditDialog.vue'
import { button, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import {
  allOf,
  setupHarness,
  tagCondition,
  teardownHarness,
  type Harness,
} from '@/components/budgets/__tests__/harness'
import { formatShortDate } from '@/format/date'
import { getSettingsRepository } from '@/db/init'
import { useLayoutStore } from '@/stores/layout'
import { LayoutKeys } from '@/stores/layout-types'
import BudgetsView from '../BudgetsView.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

/** The page's budget rows (archived ones apart), in order, by name. */
const rowNames = () =>
  [...document.querySelectorAll('[data-budget-list] [data-budget-row]')].map((r) =>
    text(r.querySelector('[data-budget-name]')),
  )

/** The page's sections (group blocks, then the budgets in no group) as "label: budgets". */
const sections = () =>
  [...document.querySelectorAll<HTMLElement>('[data-budget-list] > section')].map(
    (s) =>
      `${s.getAttribute('aria-label')}: ${[...s.querySelectorAll('[data-budget-row]')]
        .map((r) => text(r.querySelector('[data-budget-name]')))
        .join(', ')}`,
  )

const section = (label: string) =>
  document.querySelector<HTMLElement>(`[data-budget-list] > section[aria-label="${label}"]`)!

/** The row of the budget named `name`, wherever it is listed. */
const rowOf = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[data-budget-row]')].find(
    (r) => text(r.querySelector('[data-budget-name]')) === name,
  )!

/** The arrangement in effect on `day`, as group names and budget names. */
function arranged(a: Arrangement) {
  const nameOf = (id: ShortId) =>
    h.store.budgets.find((b) => b.id === id)?.name ??
    h.store.groups.find((g) => g.id === id)?.name ??
    id
  return [
    ...a.groups.map((g) => `${nameOf(g.group_id)}: ${g.budget_ids.map(nameOf).join(', ')}`),
    `ungrouped: ${a.ungrouped.map(nameOf).join(', ')}`,
  ]
}
const versionOn = (from: string) => h.store.arrangements.find((v) => v.from === from)!.arrangement

async function click(el: HTMLElement | null) {
  el!.click()
  await settle()
}

/** The view switch's option labelled `label`. */
const viewOption = (label: string) =>
  [...document.querySelectorAll<HTMLElement>('[aria-label^="Show budgets as"] button')].find(
    (b) => text(b) === label,
  ) ?? null

async function enterReorder() {
  await click(button('Reorder'))
}

/** Asks the scope pop-up for `scope` and applies it. */
async function applyScope(scope: 'from_this' | 'this_only') {
  expect(pageText()).toContain('Change the page order')
  await click(input(`change-scope-${scope}`))
  await click(button('Apply'))
}

/** Drags the row `from` onto the row `to` with the mouse (native drag and drop). */
async function dragRow(from: string, to: string) {
  const li = (name: string) => rowOf(name).closest('li')!
  li(from).dispatchEvent(new Event('dragstart', { bubbles: true }))
  li(to).dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
  li(to).dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
  await settle()
}

/** Opens "Add group" in reorder mode, names the group and adds it. */
async function addGroup(name: string) {
  await click(button('Add group'))
  await type('budget-group-name', name)
  await click(button('Add group'))
}

describe('BudgetsView', () => {
  it('lists groups in priority order with their budgets', async () => {
    await h.mount(BudgetsView)
    expect(sections()).toEqual(['Personal: Work money', 'Household: Food, Eating out'])
    expect(rowNames()).toEqual(['Work money', 'Food', 'Eating out'])
    const food = text(rowOf('Food'))
    expect(food).toContain('430')
    expect(food).toContain('700')
    expect(food).toContain('1 Nov – 30 Nov')
    expect(rowOf('Food').querySelector('[role=img]')?.getAttribute('aria-label')).toContain(
      '61 % of the limit',
    )
  })

  it('the view switch shows Dials, and this device keeps it', async () => {
    await h.mount(BudgetsView)
    const names = rowNames()
    await click(viewOption('Dials'))
    expect(document.querySelector('[data-dials]')).not.toBeNull()
    expect(document.querySelector('[data-budget-list]')).toBeNull()
    expect(useLayoutStore().budgetsPageView).toBe('dials')
    expect(await getSettingsRepository().get(LayoutKeys.budgetsPageView)).toBe('dials')
    await click(viewOption('List'))
    expect(document.querySelector('[data-dials]')).toBeNull()
    expect(rowNames()).toEqual(names)
  })

  it('a view the device could not keep goes back and says so', async () => {
    await h.mount(BudgetsView)
    vi.spyOn(getSettingsRepository(), 'set').mockRejectedValueOnce(new Error('disk full'))
    await click(viewOption('Dials'))
    expect(document.querySelector('[data-budget-list]')).not.toBeNull()
    expect(document.querySelector('[data-dials]')).toBeNull()
    expect(pageText()).toContain('Could not keep the view on this device.')
  })

  it('Sort by fullness and Reorder are List tools; Dials keeps the date row', async () => {
    await h.mount(BudgetsView)
    await click(viewOption('Dials'))
    expect(() => button('Sort by fullness')).toThrow()
    expect(() => button('Reorder')).toThrow()
    expect(document.querySelector('[role=group][aria-label="Date shown"]')).not.toBeNull()
  })

  it('the switch hides while reordering', async () => {
    await h.mount(BudgetsView)
    expect(viewOption('Dials')).not.toBeNull()
    await enterReorder()
    expect(viewOption('Dials')).toBeNull()
  })

  it('the switch offers List, Calendar and Dials, each named', async () => {
    await h.mount(BudgetsView)
    const group = document.querySelector<HTMLElement>('[aria-label^="Show budgets as"]')!
    expect(group.getAttribute('aria-label')).toBe(
      'Show budgets as a list, a calendar or dials (kept on this device)',
    )
    // No aria-label of their own: each option is named by its text, there for screen readers on a phone.
    const options = [...group.querySelectorAll<HTMLElement>('button')]
    expect(options.map((b) => b.getAttribute('aria-label') ?? text(b))).toEqual([
      'List',
      'Calendar',
      'Dials',
    ])
  })

  it('names no amount while amounts are hidden', async () => {
    useLayoutStore().hideAmounts = true
    await h.expense(50, h.ids.food, '2026-11-20')
    await h.mount(BudgetsView)
    const read = [
      pageText(),
      ...[...document.querySelectorAll('[aria-label], [title]')].flatMap((el) => [
        el.getAttribute('aria-label') ?? '',
        el.getAttribute('title') ?? '',
      ]),
    ].join(' | ')
    for (const amount of ['430', '700', '150', '50.00']) expect(read).not.toContain(amount)
    expect(text(rowOf('Food'))).toContain('later')
    useLayoutStore().hideAmounts = false
  })

  it('shows what is booked for later next to what is spent', async () => {
    await h.expense(50, h.ids.food, '2026-11-20')
    await h.mount(BudgetsView)
    expect(text(rowOf('Food'))).toMatch(/430\S* .*\/ .*700.*\+.*50.* later/)
    expect(text(rowOf('Eating out'))).not.toContain('later')
  })

  it('reads the store again on every entry', async () => {
    const first = await h.mount(BudgetsView)
    h.tick()
    await h.repos.budgets.create(
      { name: 'Snacks', colour: null, icon: null },
      '2026-10-01',
      settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
    )
    await settle()
    expect(rowNames()).not.toContain('Snacks')
    first.unmount()
    await h.mount(BudgetsView)
    expect(rowNames()).toEqual(['Work money', 'Food', 'Eating out', 'Snacks'])
  })

  it('shows the error when the store cannot read the budgets', async () => {
    vi.spyOn(h.repos.budgets, 'list').mockRejectedValueOnce(new Error('Disk gone'))
    await h.mount(BudgetsView)
    expect(pageText()).toContain('Could not read the budgets (Disk gone).')
  })

  /** Whether the page offers anything that changes budgets or the page order, or the date shown. */
  const offered = () =>
    [
      'Reorder',
      'Add budget',
      'Sort budgets by fullness',
      'One month later',
      'Add your first budget',
    ].filter((label) => {
      try {
        button(label)
        return true
      } catch {
        return false
      }
    })

  it('offers nothing to change while the budgets cannot be read', async () => {
    // A read failing on a later entry: the lists read before stay on screen, unchangeable.
    vi.spyOn(h.repos.budgets, 'list').mockRejectedValueOnce(new Error('Disk gone'))
    const first = await h.mount(BudgetsView)
    expect(pageText()).toContain('Could not read the budgets (Disk gone).')
    expect(rowNames()).toEqual(['Work money', 'Food', 'Eating out'])
    expect(offered()).toEqual([])
    first.unmount()
    // The first read of all failing: nothing to show and nothing to change.
    h.store.loaded = false
    vi.spyOn(h.repos.budgets, 'list').mockRejectedValueOnce(new Error('Disk gone'))
    await h.mount(BudgetsView)
    expect(pageText()).toContain('Could not read the budgets (Disk gone).')
    expect(pageText()).not.toContain('Loading budgets')
    expect(offered()).toEqual([])
  })

  it('offers nothing to change before the first read lands', async () => {
    h.store.loaded = false
    const list = h.repos.budgets.list.bind(h.repos.budgets)
    let release = () => {}
    vi.spyOn(h.repos.budgets, 'list').mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve(list()))),
    )
    await h.mount(BudgetsView)
    expect(pageText()).toContain('Loading budgets…')
    expect(offered()).toEqual([])
    release()
    await settle()
    expect(offered()).toEqual([
      'Reorder',
      'Add budget',
      'Sort budgets by fullness',
      'One month later',
    ])
  })

  it('turns a row amber past the first warning threshold, never an at least budget mid-period', async () => {
    const amber = (name: string) => rowOf(name).className.includes('bg-amber-50')
    h.tick()
    await h.store.createBudget(
      { name: 'Earned', colour: null, icon: null },
      settings({
        rule: allOf(tagCondition(h.ids.food)),
        period_id: h.ids.month,
        limit_kind: 'at_least',
        limit: EUR(100),
      }),
      '2026-10-01',
    )
    await h.expense(170, h.ids.food, '2026-11-12') // Food: 600 of 700, past 80 %
    await h.mount(BudgetsView)
    expect(amber('Food')).toBe(true)
    expect(amber('Eating out')).toBe(false)
    // Six times its target, but an at least budget's period is still running.
    expect(amber('Earned')).toBe(false)
    // The device's own first threshold.
    useLayoutStore().budgetThresholds = [0.9, 1]
    await settle()
    expect(amber('Food')).toBe(false)
    // Over the limit is past it too.
    await h.expense(200, h.ids.food, '2026-11-13')
    expect(amber('Food')).toBe(true)
  })

  it('a drag outside reorder mode moves nothing and says nothing', async () => {
    await h.mount(BudgetsView)
    await dragRow('Food', 'Work money')
    expect(text(document.querySelector('[aria-live]'))).toBe('')
    expect(document.querySelector('[data-budget-list] .border-\\(--p-primary-color\\)')).toBeNull()
    await enterReorder()
    expect(sections()).toEqual([
      'Personal: Work money',
      'Household: Food, Eating out',
      'Budgets in no group: ',
    ])
    await click(button('Done'))
    expect(pageText()).not.toContain('Change the page order')
  })

  it('shows a group total only when its budgets share a period', async () => {
    await h.mount(BudgetsView)
    const household = section('Household').querySelector('[data-group-total]')
    expect(text(household)).toContain('430')
    // A shared group's budgets nest (Eating out inside Food): no sum of what they hold.
    expect(text(household)).not.toContain(' of ')
    // Personal holds Work money alone: a total would only repeat its row.
    expect(section('Personal').querySelector('[data-group-total]')).toBeNull()

    h.tick()
    const week = await h.store.createPeriod('Calendar week', CALENDAR_WEEK, '2020-01-01')
    await h.store.changeSettings(
      h.ids.eatingOut,
      (s) => ({ ...s, period_id: week.id }),
      'all_history',
      h.store.view(h.ids.eatingOut)!.shown!.period,
    )
    await settle()
    expect(section('Household').querySelector('[data-group-total]')).toBeNull()
  })

  it("sets a group counting once against its budgets' available amounts, envelopes left out", async () => {
    const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    h.tick()
    const fund = await h.store.createBudget(
      { name: 'Holiday fund', colour: null, icon: null },
      { ...food, flow: 'nothing', limit: null, period_id: null, pace: 'off' },
      '2026-10-01',
    )
    h.tick()
    await h.store.createMoves([
      {
        made_on: '2026-11-03',
        from_budget_id: null,
        from_date: null,
        to_budget_id: fund.id,
        to_date: '2026-11-03',
        amount: EUR(1000),
        note: null,
        spread_of: null,
      },
    ])
    h.tick()
    await h.store.arrange(
      (a) => ({
        groups: a.groups.map((g) =>
          g.group_id === h.ids.personal
            ? { ...g, budget_ids: [h.ids.workMoney, h.ids.eatingOut, fund.id] }
            : { ...g, budget_ids: g.budget_ids.filter((b) => b !== h.ids.eatingOut) },
        ),
        ungrouped: a.ungrouped,
      }),
      'all_history',
      h.store.view(h.ids.foodBudget)!.shown!.period,
    )
    await h.mount(BudgetsView)
    expect(sections()).toEqual([
      'Personal: Work money, Eating out, Holiday fund',
      'Household: Food',
    ])
    // 150 + 200 available: the fund's 1,000 is money it holds, not a limit counted against.
    expect(text(section('Personal').querySelector('[data-group-total]'))).toBe(
      'Together 0.00€ of 350.00€',
    )
    // Food alone now: no total.
    expect(section('Household').querySelector('[data-group-total]')).toBeNull()
  })

  it("a group's rules show on its header as chips, each explained by an info hint", async () => {
    await h.mount(BudgetsView)
    const rules = (label: string) => section(label).querySelector<HTMLElement>('[data-group-rules]')
    const chipTexts = (label: string) =>
      [...rules(label)!.querySelectorAll('[data-group-rule]')].map((c) => text(c))
    expect(chipTexts('Personal')).toEqual(['Once', 'keeps out below'])
    expect(chipTexts('Household')).toEqual(['Shared', 'shared below'])
    // Pills, not plain text; the explanation is an InfoHint (reaches touch and keyboard), not a title.
    const chips = [...rules('Personal')!.querySelectorAll<HTMLElement>('[data-group-rule]')]
    for (const chip of chips) {
      expect(chip.classList.contains('rounded-full')).toBe(true)
      expect(chip.hasAttribute('title')).toBe(false)
    }
    const explained = chips.map((c) => {
      const hint = c.querySelector('[data-info-hint]')
      return document.getElementById(hint!.getAttribute('aria-describedby')!)?.textContent?.trim()
    })
    expect(explained).toEqual([
      'Once: it counts only in the first of them, in page order',
      'Keep it out of every group below',
    ])
    expect(
      chips.map((c) => c.querySelector('[data-info-hint]')!.getAttribute('aria-label')),
    ).toEqual(['About Once', 'About keeps out below'])

    h.tick()
    await h.store.arrange(
      (a) => ({
        groups: a.groups.map((g) =>
          g.group_id === h.ids.personal
            ? { ...g, below: { kind: 'keep_out' as const, group_ids: [h.ids.household] } }
            : g,
        ),
        ungrouped: a.ungrouped,
      }),
      'all_history',
      h.store.view(h.ids.foodBudget)!.shown!.period,
    )
    await settle()
    expect(chipTexts('Personal')).toEqual(['Once', 'keeps out of Household'])
  })

  it('the header wraps the chips onto their own line below md, in reorder mode too', async () => {
    await h.mount(BudgetsView)
    const check = () => {
      const rules = section('Personal').querySelector<HTMLElement>('[data-group-rules]')!
      const header = rules.parentElement!
      expect(header.classList.contains('flex-wrap')).toBe(true)
      // Full width and last below md, so never beside (or under) the Edit and arrow buttons.
      expect(rules.classList.contains('basis-full')).toBe(true)
      expect(rules.classList.contains('order-last')).toBe(true)
      expect(rules.classList.contains('md:order-none')).toBe(true)
      // Wide chips wrap inside the box instead of overflowing it.
      expect(rules.classList.contains('min-w-0')).toBe(true)
      expect(rules.classList.contains('flex-wrap')).toBe(true)
      expect(section('Personal').querySelector('h2')!.classList.contains('flex-1')).toBe(true)
    }
    check()
    await enterReorder()
    check()
  })

  it('Together explains itself', async () => {
    await h.mount(BudgetsView)
    const hint = section('Household').querySelector('[data-group-total] [data-info-hint]')
    expect(hint?.getAttribute('aria-label')).toBe('About Together')
    expect(
      document.getElementById(hint!.getAttribute('aria-describedby')!)?.textContent?.trim(),
    ).toBe('Each transaction counted once.')
  })

  describe('an amount lacking a rate shows ≈ and the currency, and only then (final review P3)', () => {
    const keepLeftover = (id: ShortId) =>
      h.store.changeSettings(
        id,
        (s) => ({
          ...s,
          carry_over: {
            ...s.carry_over,
            leftover: { to: 'own', cap: null, past_cap: { to: 'drop' } },
          },
        }),
        'all_history',
        h.store.view(id)!.shown!.period,
      )

    it("a row's available fed by a pile without a rate", async () => {
      await keepLeftover(h.ids.foodBudget)
      await h.expense(moneyAmount(500000, 2, 'KZT'), h.ids.food, '2026-10-11')
      await h.mount(BudgetsView)
      const available = text(rowOf('Food').querySelector('[data-available]'))
      expect(available).toContain('≈')
      expect(text(rowOf('Food').querySelector('[data-rate-note]'))).toBe('no KZT → EUR rate')
      expect(text(rowOf('Eating out').querySelector('[data-available]'))).not.toContain('≈')
    })

    it('a missing rate goes under the amounts, not between them', async () => {
      await h.expense(moneyAmount(500000, 2, 'KZT'), h.ids.food, '2026-11-11')
      await h.mount(BudgetsView)
      const row = rowOf('Food')
      const amounts = text(row.querySelector('[data-amounts]'))
      expect(amounts).toContain('≥')
      expect(amounts).not.toContain('rate')
      expect(text(row.querySelector('[data-rate-note]'))).toBe('no KZT → EUR rate')
      // On a phone the amounts start at the left, so the note under them does too; a PC right-aligns both.
      const column = row.querySelector('[data-rate-note]')!.parentElement!
      expect(column.className).toContain('items-start')
      expect(column.className).toContain('md:items-end')
      expect(column.className).not.toMatch(/(^| )items-end/)
    })

    it('a booked amount without a rate keeps the amounts line short and joins the note', async () => {
      await h.expense(50, h.ids.food, '2026-11-20')
      await h.expense(moneyAmount(500000, 2, 'KZT'), h.ids.food, '2026-11-25')
      await h.mount(BudgetsView)
      const row = rowOf('Food')
      expect(text(row.querySelector('[data-amounts]'))).not.toContain('rate')
      expect(text(row.querySelector('[data-amounts]'))).toContain('later')
      expect(text(row.querySelector('[data-rate-note]'))).toBe('no KZT → EUR rate')
    })

    it("a row's own spending without a rate leaves its available exact", async () => {
      await h.expense(moneyAmount(500000, 2, 'KZT'), h.ids.food, '2026-11-11')
      await h.mount(BudgetsView)
      const available = text(rowOf('Food').querySelector('[data-available]'))
      expect(available).toBe('700.00€')
    })

    it("a group's available together lacks what its budgets' lack", async () => {
      await keepLeftover(h.ids.eatingOut)
      const kzt = moneyAmount(500000, 2, 'KZT')
      await h.expense(kzt, h.ids.restaurants, '2026-10-11')
      h.tick()
      await h.store.arrange(
        (a) => ({
          groups: a.groups.map((g) =>
            g.group_id === h.ids.personal
              ? { ...g, budget_ids: [h.ids.workMoney, h.ids.eatingOut] }
              : { ...g, budget_ids: g.budget_ids.filter((b) => b !== h.ids.eatingOut) },
          ),
          ungrouped: a.ungrouped,
        }),
        'all_history',
        h.store.view(h.ids.foodBudget)!.shown!.period,
      )
      await h.mount(BudgetsView)
      const together = text(section('Personal').querySelector('[data-group-total]'))
      expect(together).toContain('of ≈')
      expect(together).toContain('no KZT → EUR rate')
    })
  })

  it('steps the date by a month and offers Back to today', async () => {
    await h.mount(BudgetsView)
    expect(pageText()).not.toContain('Showing')
    await click(button('One month later'))
    expect(h.store.shownDate).toBe('2026-12-14')
    expect(h.router!.currentRoute.value.query).toEqual({ date: '2026-12-14' })
    expect(pageText()).toContain('Showing 14 Dec')
    expect(text(rowOf('Food'))).toContain('1 Dec – 31 Dec')
    // A row opens the budget on the date shown.
    expect(rowOf('Food').closest('a')!.getAttribute('href')).toBe(
      `/budgets/${h.ids.foodBudget}?date=2026-12-14`,
    )
    await click(button('One week earlier'))
    expect(h.store.shownDate).toBe('2026-12-07')

    await click(button('Back to today'))
    expect(h.store.shownDate).toBe('2026-11-14')
    expect(h.router!.currentRoute.value.query).toEqual({})
    expect(pageText()).not.toContain('Showing')
    expect(rowOf('Food').closest('a')!.getAttribute('href')).toBe(`/budgets/${h.ids.foodBudget}`)
  })

  describe('another date shows the page as it was, or will be', () => {
    /** A budget in no group that counted from 1 Sep and was archived (stopped) on `until`. */
    async function endedBudget(name: string, until: string) {
      const s = settings({
        rule: allOf(tagCondition(h.ids.food)),
        limit: moneyAmount(100, 0, 'EUR'),
      })
      const created = await h.repos.budgets.create(
        { name, colour: null, icon: null },
        '2026-09-01',
        s,
      )
      await h.repos.budgets.setArchived(created.id, true, [
        { from: '2026-09-01', value: s, follows: false },
        { from: until, value: null, follows: false },
      ])
      await h.store.load()
      return created.id
    }

    it('15 Jul: the note and the two lines', async () => {
      await h.mount(BudgetsView, { path: '/budgets?date=2026-07-15' })
      const shown = formatShortDate('2026-07-15', h.store.today)
      expect(shown).toBe('15 Jul')
      expect(text(document.querySelector('[data-date-banner]'))).toContain(
        `Order, groups and amounts as on ${shown}.`,
      )
      // The harness's three budgets all start on 1 Oct: none is running, so none is in a group.
      expect(rowNames()).toEqual([])
      expect(button('3 budgets start after 15 Jul').getAttribute('aria-expanded')).toBe('false')
      expect(pageText()).not.toContain('ended before')
      expect(pageText()).not.toContain('Archived budgets')
      expect(rowOf('Food')).toBeUndefined()
      await click(button('3 budgets start after 15 Jul'))
      expect(rowOf('Food').className).toContain('opacity')
      expect(rowOf('Eating out')).toBeDefined()
      expect(rowOf('Work money')).toBeDefined()
    })

    it('a budget archived after the date still shows in its group, one archived before it is counted as ended', async () => {
      await h.store.archive(
        h.ids.workMoney,
        'stop_today',
        h.store.periodsOf(h.ids.workMoney, h.store.today, h.store.today)[0]!,
      )
      await endedBudget('Old', '2026-10-01')
      await h.mount(BudgetsView, { path: '/budgets?date=2026-10-20' })
      expect(sections()).toEqual(['Personal: Work money', 'Household: Food, Eating out'])
      expect(rowNames()).not.toContain('Old')
      expect(pageText()).not.toContain('Archived budgets')
      expect(pageText()).not.toContain('start after')
      await click(button('1 budget ended before 20 Oct'))
      expect(rowOf('Old').className).toContain('opacity')
    })

    it('today keeps the Archived section', async () => {
      await h.store.archive(
        h.ids.workMoney,
        'stop_today',
        h.store.periodsOf(h.ids.workMoney, h.store.today, h.store.today)[0]!,
      )
      await h.mount(BudgetsView)
      expect(button('Archived budgets (1)')).toBeDefined()
      expect(pageText()).not.toContain('ended before')
      expect(pageText()).not.toContain('start after')
      expect(pageText()).not.toContain('Order, groups and amounts as on')
    })
  })

  it('starts on the date in the address, and on today without a valid one', async () => {
    await h.mount(BudgetsView, { path: '/budgets?date=2026-10-05' })
    expect(h.store.shownDate).toBe('2026-10-05')
    expect(text(rowOf('Food'))).toContain('1 Oct – 31 Oct')
    // Budgets in the navigation: today again.
    await h.router!.push('/budgets')
    await settle()
    expect(h.store.shownDate).toBe('2026-11-14')
    await h.router!.push('/budgets?date=2026-02-30')
    await settle()
    expect(h.store.shownDate).toBe('2026-11-14')
  })

  it("the date field reads like the page's other dates", async () => {
    await h.mount(BudgetsView)
    await click(button('One month later'))
    const shown = formatShortDate('2026-12-14', h.store.today)
    expect(shown).not.toBe('2026-12-14')
    expect(input('budgets-date').value).toBe(shown)
    expect(pageText()).toContain(`Showing ${shown}`)
    input('budgets-date').focus()
    input('budgets-date').dispatchEvent(new Event('focus'))
    await settle()
    expect(input('budgets-date').value).toBe('2026-12-14')
  })

  it('takes a date typed in the date field', async () => {
    await h.mount(BudgetsView)
    await type('budgets-date', '2026-12-24')
    input('budgets-date').dispatchEvent(new Event('blur'))
    await settle()
    expect(h.store.shownDate).toBe('2026-12-24')
    expect(h.router!.currentRoute.value.query).toEqual({ date: '2026-12-24' })
  })

  it('a budget that starts after the date shown says when it starts', async () => {
    h.tick()
    await h.store.createBudget(
      { name: 'Gifts', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
      '2026-12-01',
    )
    await h.mount(BudgetsView)
    const gifts = rowOf('Gifts')
    expect(text(gifts)).toContain('Starts 1 Dec')
    expect(gifts.querySelector('[role=img]')).toBeNull()
    // On a date it counts, it has its period and gauge.
    await click(button('One month later'))
    expect(text(rowOf('Gifts'))).not.toContain('Starts')
    expect(rowOf('Gifts').querySelector('[role=img]')).not.toBeNull()
  })

  it("an estimated period's label looks derived", async () => {
    h.tick()
    const paydays = await h.store.createPeriod(
      'Payday',
      payday(allOf(tagCondition(h.ids.salary))),
      '2020-01-01',
    )
    h.tick()
    await h.store.createBudget(
      { name: 'Payday food', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), period_id: paydays.id }),
      '2026-10-01',
    )
    await h.mount(BudgetsView)
    const label = rowOf('Payday food').querySelector<HTMLElement>('[data-period-label]')!
    expect(label.title).toBe('Expected payday; moves when the salary arrives')
    expect(label.className).toContain('opacity-80')
    expect(rowOf('Food').querySelector<HTMLElement>('[data-period-label]')!.title).toBe('')
  })

  it('a prorated amount available looks derived, naming the days', async () => {
    h.tick()
    await h.store.createBudget(
      { name: 'Groceries', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), limit: EUR(300), period_id: h.ids.month }),
      '2026-11-14',
    )
    await h.mount(BudgetsView)
    const available = rowOf('Groceries').querySelector<HTMLElement>('[data-available]')!
    // Its first period runs 14 Nov – 30 Nov: 300 € × 17 / 30.
    expect(text(available)).toBe('170.00€')
    expect(available.className).toContain('opacity-80')
    expect(available.title).toBe('Prorated: 17 of 30 days')
    // A whole period's limit is the one typed.
    const food = rowOf('Food').querySelector<HTMLElement>('[data-available]')!
    expect(food.className).not.toContain('opacity-80')
    expect(food.title).toBe('')
  })

  it("an envelope's holdings past today look projected", async () => {
    const food = h.store.versionsOf(h.ids.foodBudget)[0]!.settings!
    h.tick()
    const fund = await h.store.createBudget(
      { name: 'Holiday fund', colour: null, icon: null },
      { ...food, flow: 'nothing', limit: null, period_id: null, pace: 'off' },
      '2026-10-01',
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
    await h.mount(BudgetsView)
    const held = () => rowOf('Holiday fund').querySelector<HTMLElement>('[data-available]')!
    expect(text(rowOf('Holiday fund'))).toContain('Holds 120.00€')
    expect(held().className).not.toContain('opacity-80')
    await click(button('One month later'))
    expect(held().className).toContain('opacity-80')
    expect(held().title).toBe(
      'Projected: what lands by 14 Dec, the periods sending it ending at their by-the-end amounts',
    )
    // A budget with an end to its period is not one: its pile's projection shows on its page.
    expect(rowOf('Food').querySelector<HTMLElement>('[data-available]')!.title).toBe('')
  })

  it('sorts by fullness until the page is left', async () => {
    const first = await h.mount(BudgetsView)
    const toggle = button('Sort budgets by fullness')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    await click(toggle)
    expect(button('Sort budgets by fullness').getAttribute('aria-pressed')).toBe('true')
    // Food is 61 % full; the others are empty and keep their page order.
    expect(rowNames()).toEqual(['Food', 'Work money', 'Eating out'])
    expect(sections()).toEqual([])
    first.unmount()
    await h.mount(BudgetsView)
    expect(sections()).toEqual(['Personal: Work money', 'Household: Food, Eating out'])
  })

  describe('reorder mode', () => {
    it('reorder: a budget moved to another group asks the scope and arranges this period only', async () => {
      const october = versionOn('2026-10-01')
      await h.mount(BudgetsView)
      await enterReorder()
      await dragRow('Work money', 'Eating out')
      expect(sections()).toEqual([
        'Personal: ',
        'Household: Food, Work money, Eating out',
        'Budgets in no group: ',
      ])
      expect(h.store.arrangements).toHaveLength(1)
      await click(button('Done'))
      await applyScope('this_only')
      expect(h.store.arrangements.map((v) => v.from)).toEqual([
        '2026-10-01',
        '2026-11-01',
        '2026-12-01',
      ])
      expect(arranged(versionOn('2026-11-01'))).toEqual([
        'Personal: ',
        'Household: Food, Work money, Eating out',
        'ungrouped: ',
      ])
      expect(versionOn('2026-12-01')).toEqual(october)
      // The mode is left, showing what was saved.
      expect(() => button('Done')).toThrow()
      expect(sections()).toEqual(['Personal: ', 'Household: Food, Work money, Eating out'])
    })

    // PERIOD-13.6, the manager's ruling on A2: with a page order waiting for an expected payday
    // and the payday month restarted before it, "this period only" is refused in words.
    it('PERIOD-13.6 reorder: this period only is refused after a restart before a payday an order waits for', async () => {
      const dayIs = async (day: string) => {
        const [y, m, d] = day.split('-').map(Number)
        vi.setSystemTime(new Date(y!, m! - 1, d!, 12, 0, 0))
        document.dispatchEvent(new Event('visibilitychange'))
        await settle()
      }
      h.tick()
      const paydays = (
        await h.store.createPeriod('Payday', payday(allOf(tagCondition(h.ids.salary))), '2020-01-01')
      ).id
      // Most budgets on the page count on the payday month: it is the reorder's period.
      for (const name of ['Pay 1', 'Pay 2', 'Pay 3', 'Pay 4']) {
        h.tick()
        await h.store.createBudget(
          { name, colour: null, icon: null },
          settings({ rule: allOf(tagCondition(h.ids.food)), period_id: paydays }),
          '2026-10-01',
        )
      }
      await h.expense(3000, h.ids.salary, '2026-10-23', {
        account_id__from: null,
        account_id__to: h.ids.wallet,
      })
      await dayIs('2026-11-20')
      // From the next period, saved for the payday: Household counts each part once.
      const once = (a: Arrangement): Arrangement => ({
        ...a,
        groups: a.groups.map((g) => (g.group_id === h.ids.household ? { ...g, inside: 'once' } : g)),
      })
      await h.store.arrange(once, 'from_next', h.store.namedPeriodAt(paydays, '2026-11-20')!, paydays)
      await dayIs('2026-11-22')
      await h.store.startPeriod(paydays, null, '2026-11-22')
      await dayIs('2026-11-23')
      const before = h.store.arrangements

      await h.mount(BudgetsView)
      await enterReorder()
      await click(button('Move Work money down'))
      await click(button('Done'))
      await applyScope('this_only')
      const d = (day: string) => formatShortDate(day, '2026-11-23')
      expect(pageText()).toContain(
        `The next period starts with the salary expected on ${d('2026-11-25')}, which a change is saved for, after this period's restart on ${d('2026-11-22')}. A salary that came before the restart would leave a change for this period only with no end. Save it from this period on instead.`,
      )
      expect(h.store.arrangements).toEqual(before)
    })

    it('reorder: Cancel leaves the arrangement as it was', async () => {
      await h.mount(BudgetsView)
      const before = h.store.arrangements
      await enterReorder()
      await click(document.querySelector(`[data-move="${h.ids.workMoney}:down"]`))
      await addGroup('Trips')
      expect(sections()).toEqual([
        'Personal: ',
        'Household: Work money, Food, Eating out',
        'Trips: ',
        'Budgets in no group: ',
      ])
      await click(button('Cancel'))
      expect(h.store.arrangements).toBe(before)
      expect(h.store.groups.map((g) => g.name)).toEqual(['Personal', 'Household'])
      expect(sections()).toEqual(['Personal: Work money', 'Household: Food, Eating out'])
    })

    it('Done with nothing changed just leaves', async () => {
      await h.mount(BudgetsView)
      const before = h.store.arrangements
      await enterReorder()
      await click(button('Done'))
      expect(pageText()).not.toContain('Change the page order')
      expect(() => button('Done')).toThrow()
      expect(h.store.arrangements).toBe(before)
      // Moves that undo each other change nothing either.
      await enterReorder()
      await click(button('Move Work money down'))
      await click(button('Move Work money up'))
      await click(button('Done'))
      expect(pageText()).not.toContain('Change the page order')
      expect(() => button('Done')).toThrow()
      expect(h.store.arrangements).toBe(before)
    })

    it("the scope pop-up's Cancel keeps the draft and writes nothing", async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      await addGroup('Trips')
      await click(button('Done'))
      await click(button('Cancel'))
      expect(h.store.groups.map((g) => g.name)).toEqual(['Personal', 'Household'])
      expect(h.store.arrangements).toHaveLength(1)
      expect(sections()).toContain('Trips: ')
    })

    it('reorder: a new group is created only on Done, where it was put', async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      await addGroup('Trips')
      expect(h.store.groups.map((g) => g.name)).toEqual(['Personal', 'Household'])
      await click(button('Move group Trips up'))
      await click(button('Move Eating out up'))
      await click(button('Move Eating out up'))
      expect(sections()).toEqual([
        'Personal: Work money',
        'Trips: Eating out',
        'Household: Food',
        'Budgets in no group: ',
      ])
      await click(button('Done'))
      await applyScope('from_this')
      expect(h.store.groups.map((g) => g.name)).toEqual(['Personal', 'Household', 'Trips'])
      expect(h.store.arrangements.map((v) => v.from)).toEqual(['2026-10-01', '2026-11-01'])
      // Counted from Calendar month's November: the new version names it (final review L2).
      expect(h.store.arrangements.map((v) => v.period_id)).toEqual([null, h.ids.month])
      expect(arranged(h.store.arrangement)).toEqual([
        'Personal: Work money',
        'Trips: Eating out',
        'Household: Food',
        'ungrouped: ',
      ])
      expect(h.store.arrangement.groups[1]).toMatchObject({
        inside: 'shared',
        below: { kind: 'shared' },
      })
    })

    it('a refusal shows, keeps the mode, and a retry creates the new group once', async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      await addGroup('Trips')
      vi.spyOn(h.repos.groups, 'replaceArrangements').mockRejectedValueOnce(
        new Error('The disk is full.'),
      )
      await click(button('Done'))
      await applyScope('from_this')
      expect(pageText()).toContain('The disk is full.')
      expect(sections()).toContain('Trips: ')
      expect(h.store.groups.map((g) => g.name)).toEqual(['Personal', 'Household', 'Trips'])
      await click(button('Done'))
      await applyScope('from_this')
      expect(h.store.groups.map((g) => g.name)).toEqual(['Personal', 'Household', 'Trips'])
      expect(arranged(h.store.arrangement)).toContain('Trips: ')
      expect(pageText()).not.toContain('The disk is full.')
    })

    it('the up and down Buttons move a budget into the next group', async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      expect(button('Move Work money up').disabled).toBe(true)
      await click(button('Move Work money down'))
      expect(sections()).toEqual([
        'Personal: ',
        'Household: Work money, Food, Eating out',
        'Budgets in no group: ',
      ])
      await click(button('Move Eating out down'))
      expect(sections()).toEqual([
        'Personal: ',
        'Household: Work money, Food',
        'Budgets in no group: Eating out',
      ])
      expect(button('Move Eating out down').disabled).toBe(true)
      await click(button('Move Food up'))
      await click(button('Done'))
      await applyScope('from_this')
      expect(arranged(h.store.arrangement)).toEqual([
        'Personal: ',
        'Household: Food, Work money',
        'ungrouped: Eating out',
      ])
    })

    it("edits a group's switches into the draft, its look at once, and ends a group", async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      await click(button('Edit group Household'))
      await type('budget-group-name', 'Home')
      await click(input('group-inside-once'))
      await click(button('Save'))
      // The name is saved at once; the switch waits for Done.
      expect(h.store.groups.map((g) => g.name)).toEqual(['Personal', 'Home'])
      expect(h.store.arrangement.groups[1]!.inside).toBe('shared')
      await click(button('Edit group Personal'))
      await click(button('End group'))
      expect(sections()).toEqual(['Home: Food, Eating out', 'Budgets in no group: Work money'])
      await click(button('Done'))
      await applyScope('from_this')
      expect(arranged(h.store.arrangement)).toEqual([
        'Home: Food, Eating out',
        'ungrouped: Work money',
      ])
      expect(h.store.arrangement.groups[0]!.inside).toBe('once')
    })

    // A1's table, row 9 (BUDGET-05.9): today 14 Nov; "Weekly food" (calendar weeks, Category
    // Food) in Household counts the harness's 300.00 € in its closed week 2–8 Nov.
    describe('BUDGET-05.9 a page edit that would change a closed period asks "rewrite history"', () => {
      let weekly: ShortId
      const weeklyWeek = () =>
        h.store.view(weekly)!.history.find((p) => p.period.start === '2026-11-02')!.by_end.value
      const listedLines = () =>
        [
          ...document.querySelectorAll('[aria-label="Budgets whose past changes"] [data-budget]'),
        ].map((li) => text(li))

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
          (a) => ({
            ...a,
            groups: a.groups.map((g) =>
              g.group_id === h.ids.household ? { ...g, budget_ids: [...g.budget_ids, weekly] } : g,
            ),
          }),
          'all_history',
          h.store.namedPeriodAt(h.ids.month, '2026-11-14')!,
          h.ids.month,
        )
      })

      /** Done, from this period on: the pop-up lists Weekly food's week; typed, it saves. */
      async function doneAndRewrite() {
        const was = weeklyWeek()
        await click(button('Done'))
        expect(listedLines()).toEqual([expect.stringContaining('Weekly food')])
        await click(button('Apply'))
        expect(weeklyWeek()).toBe(was) // asked first
        await type('rewrite-history', 'rewrite history')
        await click(button('Rewrite history'))
      }

      it('BUDGET-05.9 a reorder moving a budget into a group that keeps money out (row 9)', async () => {
        await h.mount(BudgetsView)
        await enterReorder()
        await click(button('Move Food up')) // into Personal, which keeps out every group below
        await doneAndRewrite()
        expect(weeklyWeek()).toBe(0)
      })

      it("BUDGET-05.9 a group's switch: counting once inside (row 9)", async () => {
        await h.mount(BudgetsView)
        await enterReorder()
        await click(button('Edit group Household'))
        await click(input('group-inside-once'))
        await click(button('Save'))
        await doneAndRewrite()
        expect(weeklyWeek()).toBe(0) // Food, first in Household, takes them
      })

      it('BUDGET-05.9 a group added above that keeps money out (row 9)', async () => {
        await h.mount(BudgetsView)
        await enterReorder()
        await addGroup('Trips')
        await click(button('Move group Trips up'))
        await click(button('Edit group Trips'))
        await click(input('group-below-keep_out_all'))
        await click(button('Save'))
        await click(button('Move Food up')) // into Trips, right above Household
        await doneAndRewrite()
        expect(weeklyWeek()).toBe(0)
      })

      it('BUDGET-05.9 a group ended that kept money out (row 9)', async () => {
        // Food is in Personal from October, keeping its money out of Weekly food.
        await h.store.arrange(
          (a) => ({
            ...a,
            groups: a.groups.map((g) =>
              g.group_id === h.ids.personal
                ? { ...g, budget_ids: [...g.budget_ids, h.ids.foodBudget] }
                : { ...g, budget_ids: g.budget_ids.filter((id) => id !== h.ids.foodBudget) },
            ),
          }),
          'all_history',
          h.store.namedPeriodAt(h.ids.month, '2026-11-14')!,
          h.ids.month,
        )
        expect(weeklyWeek()).toBe(0)
        await h.mount(BudgetsView)
        await enterReorder()
        await click(button('Edit group Personal'))
        await click(button('End group'))
        await doneAndRewrite()
        expect(weeklyWeek()).toBe(300)
      })

      it('BUDGET-05.9 a group added at the bottom, with no budget below it, asks no "rewrite history"', async () => {
        await h.mount(BudgetsView)
        await enterReorder()
        await addGroup('Trips')
        await click(button('Done'))
        expect(listedLines()).toEqual([])
        await click(button('Apply'))
        expect(document.getElementById('rewrite-history')).toBeNull()
        expect(h.store.arrangement.groups.map((g) => g.group_id)).toHaveLength(3)
        expect(weeklyWeek()).toBe(300)
      })

      it('BUDGET-05.9 the typed step of a page edit accepts only "rewrite history" exactly (row 9)', async () => {
        await h.mount(BudgetsView)
        const before = h.store.arrangements
        await enterReorder()
        await click(button('Move Food up'))
        await click(button('Done'))
        await click(button('Apply'))
        for (const near of ['Rewrite history', 'rewrite history ', 'rewrite  history', 'rewrite']) {
          await type('rewrite-history', near)
          expect(button('Rewrite history').disabled, near).toBe(true)
        }
        expect(h.store.arrangements).toBe(before)
        expect(weeklyWeek()).toBe(300)
      })

      it('BUDGET-05.9 Cancel on the typed step writes nothing, and from the next period on asks nothing (rows 6, 13)', async () => {
        await h.mount(BudgetsView)
        const before = h.store.arrangements
        await enterReorder()
        await click(button('Move Food up'))
        await click(button('Done'))
        await click(button('Apply'))
        await click(button('Back'))
        await click(button('Cancel'))
        expect(h.store.arrangements).toBe(before)
        await click(button('Done'))
        await click(input('change-scope-from_next'))
        expect(listedLines()).toEqual([])
        await click(button('Apply'))
        expect(weeklyWeek()).toBe(300)
        expect(h.store.arrangements.map((v) => v.from)).toContain('2026-12-01')
      })
    })

    it('keeps a group out of chosen groups below, and asks for at least one', async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      await click(button('Edit group Household'))
      // Nothing is below the last group to choose from.
      expect(input('group-below-keep_out').disabled).toBe(true)
      await click(button('Cancel'))
      await click(button('Edit group Personal'))
      await click(input('group-below-keep_out'))
      await click(button('Save'))
      expect(pageText()).toContain('Choose a group to keep out of, or another option.')
      await click(input(`group-below-${h.ids.household}`))
      await click(button('Save'))
      await click(button('Done'))
      await applyScope('from_this')
      expect(h.store.arrangement.groups[0]!.below).toEqual({
        kind: 'keep_out',
        group_ids: [h.ids.household],
      })
    })

    it('drags a group to the place of another', async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      const header = (name: string) =>
        section(name).querySelector<HTMLElement>(`[data-drop-key^="header:"]`)!
      header('Household').dispatchEvent(new Event('dragstart', { bubbles: true }))
      header('Personal').dispatchEvent(new Event('dragover', { bubbles: true, cancelable: true }))
      header('Personal').dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
      await settle()
      expect(sections()).toEqual([
        'Household: Food, Eating out',
        'Personal: Work money',
        'Budgets in no group: ',
      ])
    })

    it('keeps a budget listed nowhere in its place when another moves past it', async () => {
      h.tick()
      await h.store.createBudget(
        { name: 'Snacks', colour: null, icon: null },
        settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
        '2026-10-01',
      )
      await h.mount(BudgetsView)
      expect(sections()).toContain('Budgets in no group: Snacks')
      await enterReorder()
      await click(button('Move Eating out down'))
      await click(button('Move Eating out down'))
      expect(sections()).toContain('Budgets in no group: Snacks, Eating out')
      await click(button('Done'))
      await applyScope('from_this')
      expect(sections()).toContain('Budgets in no group: Snacks, Eating out')
    })
  })

  it('after Add budget the new row is scrolled to and highlighted', async () => {
    const scrolled: { row: Element; options: unknown }[] = []
    Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
      scrolled.push({ row: this, options })
    }
    onTestFinished(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    })
    const w = await h.mount(BudgetsView)
    const made = await h.store.createBudget(
      { name: 'Snacks', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
      '2026-11-01',
    )
    w.findComponent(BudgetEditDialog).vm.$emit('saved', made.id)
    w.findComponent(BudgetEditDialog).findComponent(Dialog).vm.$emit('after-hide')
    await vi.waitFor(() => expect(scrolled).toHaveLength(1))
    const row = rowOf('Snacks')
    expect(scrolled).toEqual([
      { row, options: expect.objectContaining({ behavior: 'instant', block: 'center' }) },
    ])
    expect(row.hasAttribute('data-just-added')).toBe(true)
    expect(rowOf('Food').hasAttribute('data-just-added')).toBe(false)
  })

  it('the new row is scrolled to also while a date other than today is shown', async () => {
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    onTestFinished(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    })
    const w = await h.mount(BudgetsView)
    await click(button('One month later'))
    const made = await h.store.createBudget(
      { name: 'Snacks', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
      '2026-11-01',
    )
    w.findComponent(BudgetEditDialog).vm.$emit('saved', made.id)
    w.findComponent(BudgetEditDialog).findComponent(Dialog).vm.$emit('after-hide')
    await vi.waitFor(() => expect(scrolled).toEqual([rowOf('Snacks')]))
  })

  it('does not scroll to the saved budget until the edit dialog has hidden, then scrolls once', async () => {
    const scrolled: Element[] = []
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this)
    }
    onTestFinished(() => {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    })
    const w = await h.mount(BudgetsView)
    const made = await h.store.createBudget(
      { name: 'Snacks', colour: null, icon: null },
      settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
      '2026-11-01',
    )
    w.findComponent(BudgetEditDialog).vm.$emit('saved', made.id)
    await settle()
    expect(scrolled).toEqual([])
    w.findComponent(BudgetEditDialog).findComponent(Dialog).vm.$emit('after-hide')
    await vi.waitFor(() => expect(scrolled).toHaveLength(1))
    // A later hide (Cancel) has nothing pending.
    w.findComponent(BudgetEditDialog).findComponent(Dialog).vm.$emit('after-hide')
    await settle()
    expect(scrolled).toHaveLength(1)
  })

  describe('the header buttons', () => {
    const classes = (el: HTMLElement) => [...el.classList]
    const isPrimary = (el: HTMLElement) =>
      !classes(el).includes('p-button-secondary') && !classes(el).includes('p-button-outlined')

    it('Done is primary in reorder mode, Add group secondary and outlined', async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      expect(isPrimary(button('Done'))).toBe(true)
      expect(classes(button('Add group'))).toEqual(
        expect.arrayContaining(['p-button-secondary', 'p-button-outlined']),
      )
    })

    it('Sort and Reorder hide their labels below md alike, and keep an aria-label', async () => {
      await h.mount(BudgetsView)
      for (const name of ['Sort budgets by fullness', 'Reorder budgets']) {
        const label = button(name).querySelector('.p-button-label')
        expect(label?.classList.contains('hidden'), name).toBe(true)
        expect(label?.classList.contains('md:inline'), name).toBe(true)
      }
    })

    it('a pressed Sort is the filled primary Button with a check', async () => {
      await h.mount(BudgetsView)
      const sort = () => button('Sort budgets by fullness')
      expect(sort().getAttribute('aria-pressed')).toBe('false')
      expect(sort().querySelector('.pi-check')).toBeNull()
      expect(sort().classList.contains('p-button-outlined')).toBe(true)
      await click(sort())
      expect(sort().getAttribute('aria-pressed')).toBe('true')
      expect(sort().querySelector('.pi-check')).not.toBeNull()
      // Task D4: filled, primary severity, while pressed.
      expect(isPrimary(sort())).toBe(true)
    })

    it('the reorder pop-up says that past periods keep the old order', async () => {
      await h.mount(BudgetsView)
      await enterReorder()
      await click(document.querySelector(`[data-move="${h.ids.workMoney}:down"]`))
      await click(button('Done'))
      expect(document.body.textContent).toContain('Past periods keep the old order.')
    })
  })

  it('shows the empty state and offers the first budget', async () => {
    const empty = await newMigratedDb()
    onTestFinished(() => empty.close())
    setBudgetRepositories(createSqliteBudgetRepositories(empty, () => new Date()))
    const w: VueWrapper = await h.mount(BudgetsView)
    expect(pageText()).toContain(
      'A budget sets a limit for what a category, a tag or an account spends in a period.',
    )
    await click(button('Add your first budget'))
    const dialog = w.findComponent(BudgetEditDialog)
    expect(dialog.props('budget')).toBeNull()
    expect(dialog.props('visible')).toBe(true)
  })

  describe('archived budgets', () => {
    async function archiveToday(id: ShortId) {
      const shown = h.store.periodsOf(id, h.store.today, h.store.today)[0]!
      await h.store.archive(id, 'stop_today', shown)
    }

    beforeEach(async () => {
      await archiveToday(h.ids.workMoney)
      await archiveToday(h.ids.eatingOut)
      await h.store.hide(h.ids.eatingOut)
    })

    it('lists archived budgets collapsed with their count, and hidden ones behind Show hidden (N)', async () => {
      await h.mount(BudgetsView)
      expect(rowNames()).toEqual(['Food'])
      const toggle = button('Archived budgets (1 · 1 hidden)')
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
      expect(rowOf('Work money')).toBeUndefined()
      await click(toggle)
      const archived = rowOf('Work money')
      expect(archived.closest('a')!.getAttribute('href')).toBe(`/budgets/${h.ids.workMoney}`)
      expect(archived.className).toContain('opacity')
      expect(rowOf('Eating out')).toBeUndefined()
      await click(button('Show hidden (1)'))
      expect(rowOf('Eating out').className).toContain('opacity')
      expect(button('Unhide Eating out')).toBeDefined()
    })

    it('Unhide brings a hidden budget back to the archived list', async () => {
      await h.mount(BudgetsView)
      await click(button('Archived budgets (1 · 1 hidden)'))
      await click(button('Show hidden (1)'))
      await click(button('Unhide Eating out'))
      expect(h.store.budgets.find((b) => b.id === h.ids.eatingOut)!.hidden_at_utc).toBeNull()
      expect(button('Archived budgets (2)')).toBeDefined()
      expect(() => button('Unhide Eating out')).toThrow()
      expect(pageText()).not.toContain('Show hidden')
    })

    it('with only hidden budgets left, Show hidden (N) shows without opening the section', async () => {
      await h.store.hide(h.ids.workMoney)
      await h.mount(BudgetsView)
      // Nothing to open: the label is plain text, not a button that does nothing.
      expect(() => button('Archived budgets (0 · 2 hidden)')).toThrow()
      expect(pageText()).toContain('Archived budgets (0 · 2 hidden)')
      expect(document.querySelector('#archived-budgets > ul')).toBeNull()
      await click(button('Show hidden (2)'))
      expect(rowOf('Work money').className).toContain('opacity')
      expect(rowOf('Eating out').className).toContain('opacity')
    })

    it('an archived budget says it is not counting on a date after it stopped', async () => {
      await h.mount(BudgetsView)
      await click(button('One month later'))
      // Another date has no Archived section: both are in the ended line (hidden ones too).
      await click(button('2 budgets ended before 14 Dec'))
      expect(text(rowOf('Work money'))).toContain('Not counting on 14 Dec')
      expect(rowOf('Work money').querySelector('[role=img]')).toBeNull()
    })
  })
})

// Final review I2: opened on this page, the startup's load and the page's raced, and the page
// showed "Add your first budget" for a moment although budgets exist.
describe('BudgetsView opened at startup', () => {
  beforeEach(async () => {
    await teardownHarness(h)
    h = await setupHarness({ loaded: false })
  })

  it('never shows the empty state while budgets exist, a load already running', async () => {
    const seen = new Set<string>()
    const observer = new MutationObserver(() => {
      if (pageText().includes('Add your first budget')) seen.add('empty state')
    })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    onTestFinished(() => observer.disconnect())
    const startup = h.store.load() // the startup's, reading when the page mounts
    await h.mount(BudgetsView)
    await startup
    await settle()
    expect([...seen]).toEqual([])
    expect(rowNames()).toContain('Food')
  })
})
