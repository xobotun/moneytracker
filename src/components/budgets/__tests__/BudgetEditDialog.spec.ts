import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config, type VueWrapper } from '@vue/test-utils'
import type { ShortId } from '@/db/shortId'
import { COLOUR_PRESET_NAMES } from '@/format/colours'
import { formatMoney } from '@/format/currency'
import { formatShortDate } from '@/format/date'
import {
  CALENDAR_MONTH,
  CALENDAR_WEEK,
  EUR,
  payday,
  settings,
  tagRule,
} from '@/budgets/__tests__/fixtures'
import { placeInGroup } from '@/budgets/groupsPolicy'
import type { Budget } from '@/budgets/types'
import { DERIVED_CLASS } from '@/components/derived'
import LookFields from '@/components/LookFields.vue'
import { button, choose, input, pageText, settle, type } from '@/components/tags/__tests__/dom'
import { useLayoutStore } from '@/stores/layout'
import { useTagsStore } from '@/stores/tags'
import { effectiveLook } from '@/tags/look'
import BudgetEditDialog from '../BudgetEditDialog.vue'
import { STICKY_FOOTER } from '@/components/refusedSave'
import {
  allOf,
  escapeInPopover,
  setupHarness,
  tagCondition,
  teardownHarness,
  type Harness,
} from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

let h: Harness
beforeEach(async () => {
  h = await setupHarness()
})
afterEach(() => teardownHarness(h))

const budgetOf = (id: ShortId): Budget => h.store.budgets.find((b) => b.id === id)!

/** The form over `budget` (null: a new one), open. */
function open(budget: Budget | null = null): Promise<VueWrapper> {
  return h.mount(BudgetEditDialog, { props: { budget, visible: true } })
}

/** Adds the condition named `option` ("Category Food") to the rule's top block. */
async function pickCondition(query: string, option: string) {
  document.querySelector<HTMLButtonElement>('[data-add-condition=""]')!.click()
  await settle()
  await type('condition-search', query)
  button(option).click()
  await settle()
}

/** Discard, by search of the whole page: a calendar's leaving popover can still be the topmost dialog. */
async function pressDiscard() {
  const found = [...document.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === 'Discard',
  )
  found!.click()
  await settle()
}

async function press(label: string) {
  button(label).click()
  await settle()
}

/** The budgets made since the seed: the harness made Food, Eating out and Work money. */
const madeHere = () =>
  h.store.budgets.filter(
    (b) => ![h.ids.foodBudget, h.ids.eatingOut, h.ids.workMoney].includes(b.id),
  )

/** Food's versions as [from, limit in cents]. */
const foodLimits = () =>
  h.store.versionsOf(h.ids.foodBudget).map((v) => [v.from, v.settings?.limit?.value ?? null])

/**
 * A preset colour other than the one the tag shows (a preset picked by its
 * random id): picking the colour already shown changes nothing.
 */
function otherColourThan(tagId: ShortId): [hex: string, name: string] {
  const tags = useTagsStore()
  const shown = effectiveLook(tags.byId.get(tagId)!, tags.byId).colour
  return Object.entries(COLOUR_PRESET_NAMES).find(([hex]) => hex !== shown)!
}

/** The open dialogs' headers. */
const headers = () =>
  [...document.querySelectorAll('[role=dialog] .p-dialog-title')].map((e) => e.textContent?.trim())

describe('BudgetEditDialog', () => {
  it('creates Food, 700 € a month, from a name, a category and an amount', async () => {
    const w = await open()
    expect(headers()).toEqual(['New budget'])
    await type('budget-name', 'Food')
    await pickCondition('Food', 'Category Food')
    await type('budget-limit', '700')
    await press('Add budget')

    const [made] = madeHere()
    expect(made).toMatchObject({ name: 'Food', colour: null, icon: null })
    expect(h.store.versionsOf(made!.id)).toMatchObject([
      {
        from: '2026-11-01',
        settings: settings({
          rule: allOf(tagCondition(h.ids.food)),
          limit: EUR(700),
          period_id: h.ids.month,
        }),
      },
    ])
    expect(w.emitted('saved')).toEqual([[made!.id]])
    expect(w.emitted('update:visible')).toEqual([[false]])
    // Ungrouped: no arrangement written for it.
    expect(h.store.arrangement.groups.flatMap((g) => g.budget_ids)).not.toContain(made!.id)
  })

  it('makes Calendar month on save when no period has that name', async () => {
    await h.store.renamePeriod(h.ids.month, 'Monthly')
    await open()
    const shownPeriod = () =>
      input('budget-period').closest('.p-select')?.querySelector('.p-select-label')?.textContent
    expect(shownPeriod()?.trim()).toBe('Calendar month (made on save)')
    // The live count already counts this calendar month.
    expect(document.querySelector('[data-live-count]')?.textContent).toContain('in this period')
    await type('budget-name', 'Food')
    await pickCondition('Food', 'Category Food')
    await type('budget-limit', '700')
    await press('Add budget')

    const made = h.store.periods.find((p) => p.name === 'Calendar month')!
    expect(made.id).not.toBe(h.ids.month)
    expect(h.store.periodVersions.filter((v) => v.period_id === made.id)).toMatchObject([
      { from: '2026-11-14', definition: CALENDAR_MONTH },
    ])
    expect(h.store.versionsOf(madeHere()[0]!.id)[0]!.settings!.period_id).toBe(made.id)
    expect(h.store.versionsOf(madeHere()[0]!.id)[0]!.from).toBe('2026-11-01')
  })

  it('renders its look through the shared LookFields', async () => {
    const w = await open()
    expect(w.findAllComponents(LookFields)).toHaveLength(1)
  })

  it("colour and icon come from the rule's first tag until picked, and the reset brings them back", async () => {
    await open()
    const food = useTagsStore().byId.get(h.ids.food)!
    const foodColour = effectiveLook(food, useTagsStore().byId).colour
    const look = () => document.querySelector<HTMLElement>('[data-look="colour"]')!
    const pressed = () =>
      [...look().querySelectorAll<HTMLButtonElement>('button[aria-pressed="true"]')].map((b) =>
        b.getAttribute('aria-label'),
      )
    await pickCondition('Food', 'Category Food')
    expect(look().title).toBe('From Food')
    expect(look().className).toContain(DERIVED_CLASS)
    expect(pressed()).toEqual([COLOUR_PRESET_NAMES[foodColour as keyof typeof COLOUR_PRESET_NAMES]])
    expect(() => button("Use Food's look")).toThrow()

    const other = otherColourThan(h.ids.food)
    await press(other[1])
    expect(look().title).toBe('')
    expect(look().className).not.toContain(DERIVED_CLASS)
    expect(pressed()).toEqual([other[1]])

    await press("Use Food's look")
    expect(look().title).toBe('From Food')
    expect(pressed()).toEqual([COLOUR_PRESET_NAMES[foodColour as keyof typeof COLOUR_PRESET_NAMES]])

    // Picked again and saved: the budget keeps the colour picked, the icon stays derived.
    await press(other[1])
    await type('budget-name', 'Groceries')
    await type('budget-limit', '300')
    await press('Add budget')
    expect(madeHere()[0]).toMatchObject({ colour: other[0], icon: null })
  })

  it('picking the suggestion types the limit', async () => {
    await h.expense(630, h.ids.food, '2026-10-15')
    await open(budgetOf(h.ids.foodBudget))
    expect(input('budget-limit').value).toBe('700.00')
    const suggestion = document.querySelector<HTMLButtonElement>('[data-suggestion]')!
    expect(suggestion.textContent).toMatch(/^Use 630/)
    suggestion.click()
    await settle()
    expect(input('budget-limit').value).toBe('630')
    expect(input('budget-limit').className).not.toContain(DERIVED_CLASS)
  })

  it("the (i) hint stays on the suggestion button's line: they wrap together", async () => {
    await h.expense(630, h.ids.food, '2026-10-15')
    await open(budgetOf(h.ids.foodBudget))
    const hint = document.querySelector<HTMLElement>('[data-info-hint]')!
    const suggestion = document.querySelector<HTMLElement>('[data-suggestion]')!
    expect(hint.parentElement!.parentElement).toBe(suggestion.parentElement)
    expect(suggestion.parentElement!.className).toContain('flex-nowrap')
  })

  it('the suggestion names its periods', async () => {
    for (const month of ['05', '06', '07', '08', '09', '10'])
      await h.expense(100, h.ids.food, `2026-${month}-15`)
    await open()
    const source = () =>
      document.querySelector<HTMLElement>('[data-suggestion-source]')?.textContent?.trim()
    expect(source()).toBe('median of the last 6 periods')
  })

  it('the suggestion names a single period in the singular', async () => {
    await h.expense(630, h.ids.food, '2026-10-15')
    await open(budgetOf(h.ids.foodBudget))
    expect(document.querySelector('[data-suggestion-source]')?.textContent?.trim()).toBe(
      'median of the last period',
    )
  })

  it('a scheduled limit change shows under the field', async () => {
    h.tick()
    await h.store.changeSettings(
      h.ids.workMoney,
      (s) => ({ ...s, limit: EUR(200) }),
      'from_next',
      h.store.view(h.ids.workMoney)!.shown!.period,
    )
    const day = h.store.upcomingChanges(h.ids.workMoney, h.store.today)[0]!.from
    await open(budgetOf(h.ids.workMoney))
    const note = document.querySelector<HTMLElement>('[data-upcoming-changes]')!
    expect(note.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      `A change on ${formatShortDate(day, h.store.today)} still sets ${formatMoney(EUR(200))}.`,
    )
  })

  it('a new budget shows no change still to come', async () => {
    await open()
    expect(document.querySelector('[data-upcoming-changes]')).toBeNull()
  })

  it('suggests a limit for a new budget from the spending before it, as its rule is drafted', async () => {
    await h.expense(630, h.ids.food, '2026-10-15')
    await h.expense(50, h.ids.restaurants, '2026-09-15')
    await open()
    // Any transaction: September 50, October 630 → 340.
    expect(document.querySelector('[data-suggestion]')?.textContent).toMatch(/^Use 340/)
    await pickCondition('Food', 'Category Food')
    // Food with its sub-category Restaurants: the same.
    expect(document.querySelector('[data-suggestion]')?.textContent).toMatch(/^Use 340/)
    await pickCondition('work', 'Tag #work')
    // Food and #work: nothing was spent so, and a limit of 0 is no suggestion.
    expect(document.querySelector('[data-suggestion]')).toBeNull()
  })

  it("shows the rule's summary and live count", async () => {
    await open(budgetOf(h.ids.foodBudget))
    const summary = document.querySelector<HTMLElement>('[data-rule-summary]')!
    expect(summary.textContent?.trim()).toBe('Food')
    const count = document.querySelector<HTMLElement>('[data-live-count]')!
    expect(count.textContent?.replace(/\s+/g, ' ')).toMatch(/^3 transactions in this period, 430/)
    expect(count.className).toContain(DERIVED_CLASS)
    expect(count.title).not.toBe('')
    // It follows the rule as edited.
    await h.expense(20, h.ids.restaurants, '2026-11-12')
    expect(count.textContent?.replace(/\s+/g, ' ')).toMatch(/^4 transactions in this period, 450/)
  })

  describe('the live count says what other rules keep out (UX fixes C8)', () => {
    const count = () =>
      document.querySelector<HTMLElement>('[data-live-count]')!.textContent?.replace(/\s+/g, ' ')
    /** 80 on Food and #work: Work money (Personal, counts once, keeps out Household) takes it. */
    const spendOnWork = () => h.expense(80, h.ids.food, '2026-11-10', { tags: [h.ids.work] })

    it('an existing budget behind a group that keeps money out: the count minus the kept-out is the page Spent', async () => {
      await spendOnWork()
      await open(budgetOf(h.ids.foodBudget))
      // Food's own 3 transactions (430) and the one Work money took (80).
      expect(count()).toMatch(
        /^4 transactions in this period, 510.*; 80.* of it kept out by other rules$/,
      )
      expect(h.store.view(h.ids.foodBudget)!.shown!.spent.exact).toEqual(EUR(430)) // 510 - 80
    })

    it('a kept-out total with no number still says so, with the currencies it lacks a rate for', async () => {
      await open(budgetOf(h.ids.foodBudget))
      const real = h.store.preview.bind(h.store)
      vi.spyOn(h.store, 'preview').mockImplementation((...args) => {
        const p = real(...args)
        return {
          ...p,
          kept_out: { value: null, exact: null, relation: '≥', missing_rates: ['DEMO'] },
        }
      })
      // Any edit makes the preview compute again.
      await type('budget-limit', '301')
      expect(count()).not.toContain('no number')
      expect(count()).toMatch(/; some of it kept out by other rules \(no DEMO → EUR rate\)$/)
    })

    it('a kept-out total with a bound reads ≥ before it and the rate note after', async () => {
      await open(budgetOf(h.ids.foodBudget))
      const real = h.store.preview.bind(h.store)
      vi.spyOn(h.store, 'preview').mockImplementation((...args) => ({
        ...real(...args),
        kept_out: { value: 82.5, exact: null, relation: '≥', missing_rates: ['DEMO'] },
      }))
      await type('budget-limit', '301')
      expect(count()).toMatch(/; ≥ 82.*€ of it kept out by other rules \(no DEMO → EUR rate\)$/)
    })

    it('says nothing of keep-outs while none is', async () => {
      await open(budgetOf(h.ids.foodBudget))
      expect(count()).not.toContain('kept out')
    })

    it("follows the draft's group: Personal keeps out Household only, so a new Food budget is kept out in Household and not ungrouped", async () => {
      const { personal, household, workMoney, foodBudget, eatingOut } = h.ids
      await h.store.arrange(
        () => ({
          groups: [
            {
              group_id: personal,
              inside: 'once',
              below: { kind: 'keep_out', group_ids: [household] },
              budget_ids: [workMoney],
            },
            {
              group_id: household,
              inside: 'shared',
              below: { kind: 'shared' },
              budget_ids: [foodBudget, eatingOut],
            },
          ],
          ungrouped: [],
        }),
        'all_history',
        h.store.view(foodBudget)!.shown!.period,
      )
      await spendOnWork()
      await open()
      await pickCondition('Food', 'Category Food')
      expect(count()).not.toContain('kept out')
      await choose('budget-group', 'Household')
      expect(count()).toMatch(/of it kept out by other rules$/)
      await choose('budget-group', 'No group')
      expect(count()).not.toContain('kept out')
    })
  })

  // Final re-review, New Breakage 1: its one period starts on 1 Oct, and the rule changed today.
  it('the form of a budget with no period opens on the rule changed from today', async () => {
    h.tick()
    await h.store.changeSettings(
      h.ids.workMoney,
      (s) => ({ ...s, period_id: null }),
      'all_history',
      h.store.view(h.ids.workMoney)!.shown!.period,
    )
    h.tick()
    // "From today on": a change in a period with no end counts from today.
    await h.store.changeSettings(
      h.ids.workMoney,
      (s) => ({ ...s, rule: allOf(tagCondition(h.ids.restaurants)) }),
      'from_this',
      h.store.view(h.ids.workMoney)!.shown!.period,
    )
    expect(h.store.versionsOf(h.ids.workMoney).map((v) => v.from)).toEqual([
      '2026-10-01',
      '2026-11-14',
    ])
    await open(budgetOf(h.ids.workMoney))
    const summary = document.querySelector<HTMLElement>('[data-rule-summary]')!
    expect(summary.textContent?.trim()).toBe('Restaurants')
    expect(document.querySelector('[data-condition="0"]')?.textContent).toContain('Restaurants')
  })

  it('saving only the name asks nothing', async () => {
    const before = h.store.versionsOf(h.ids.foodBudget)
    const w = await open(budgetOf(h.ids.foodBudget))
    expect(headers()).toEqual(['Edit budget'])
    await type('budget-name', 'Groceries')
    await press('Save')
    expect(headers()).toEqual([])
    expect(budgetOf(h.ids.foodBudget).name).toBe('Groceries')
    expect(h.store.versionsOf(h.ids.foodBudget)).toEqual(before)
    expect(w.emitted('saved')).toEqual([[h.ids.foodBudget]])
  })

  it('a changed limit asks the scope; this period only writes two versions', async () => {
    const w = await open(budgetOf(h.ids.foodBudget))
    await type('budget-limit', '800')
    await press('Save')
    expect(headers()).toEqual([
      'Edit budget',
      `Limit ${formatMoney(EUR(700))} → ${formatMoney(EUR(800))}`,
    ])
    input('change-scope-this_only').click()
    await settle()
    await press('Apply')
    expect(foodLimits()).toEqual([
      ['2026-10-01', 70000],
      ['2026-11-01', 80000],
      ['2026-12-01', 70000],
    ])
    expect(w.emitted('saved')).toEqual([[h.ids.foodBudget]])
    expect(headers()).toEqual([])
  })

  // PERIOD-13.6, the manager's ruling on the A2 review, round 2: with 400 € waiting for an
  // expected payday and the period restarted before it, "this period only" is refused in words.
  it('PERIOD-13.6 refuses this period only after a restart before a payday a change waits for', async () => {
    const dayIs = async (day: string) => {
      const [y, m, d] = day.split('-').map(Number)
      vi.setSystemTime(new Date(y!, m! - 1, d!, 12, 0, 0))
      document.dispatchEvent(new Event('visibilitychange'))
      await settle()
    }
    const paydays = (await h.store.createPeriod('Payday', payday(tagRule(h.ids.salary)), '2020-01-01')).id
    const s = settings({ rule: allOf(tagCondition(h.ids.food)), limit: EUR(300), period_id: paydays })
    const payFood = (await h.store.createBudget({ name: 'Pay food', colour: null, icon: null }, s, '2026-10-01')).id
    await h.expense(3000, h.ids.salary, '2026-10-23', { account_id__from: null, account_id__to: h.ids.wallet })
    await dayIs('2026-11-20')
    const limited = (units: number) => (x: typeof s) => ({ ...x, limit: EUR(units) })
    await h.store.changeSettings(payFood, limited(400), 'from_next', h.store.view(payFood)!.shown!.period)
    await dayIs('2026-11-22')
    await h.store.startPeriod(paydays, null, '2026-11-22')
    await dayIs('2026-11-23')
    const before = h.store.versionsOf(payFood)

    await open(budgetOf(payFood))
    await type('budget-limit', '350')
    await press('Save')
    input('change-scope-this_only').click()
    await settle()
    await press('Apply')
    expect(pageText()).toContain(
      `The next period starts with the salary expected on ${formatShortDate('2026-11-25', '2026-11-23')}, which a change is saved for, after this period's restart on ${formatShortDate('2026-11-22', '2026-11-23')}. A salary that came before the restart would leave a change for this period only with no end. Save it from this period on instead.`,
    )
    expect(headers()).toEqual(['Edit budget'])
    expect(h.store.versionsOf(payFood)).toEqual(before)
  })

  it('the scope pop-up title names the change and its line says what each choice does', async () => {
    await open(budgetOf(h.ids.workMoney))
    await type('budget-limit', '250')
    await press('Save')
    const title = () => document.querySelectorAll('.p-dialog-title')[1]?.textContent?.trim()
    const line = () => document.querySelector('[data-consequence]')?.textContent?.trim()
    expect(title()).toBe(`Limit ${formatMoney(EUR(150))} → ${formatMoney(EUR(250))}`)
    expect(line()).toBe('Past periods keep the old limit.')
    input('change-scope-this_only').click()
    await settle()
    expect(line()).toBe('The next period goes back to the old limit.')
  })

  // Data design §2: a save writes only the fields it changes, so a later change of the same
  // field still wins from its own day, and the pop-up says so.
  it('the scope pop-up names a later change of the same field', async () => {
    const november = h.store.view(h.ids.foodBudget)!.shown!.period
    await h.store.changeSettings(
      h.ids.foodBudget,
      (s) => ({ ...s, limit: EUR(900) }),
      'from_next',
      november,
    )
    await open(budgetOf(h.ids.foodBudget))
    await type('budget-limit', '800')
    await press('Save')
    expect(headers()).toEqual([
      'Edit budget',
      `Limit ${formatMoney(EUR(700))} → ${formatMoney(EUR(800))}`,
    ])
    expect(pageText()).toContain(`A change on 1 Dec still sets ${formatMoney(EUR(900))}.`)
    await press('Apply')
    expect(foodLimits()).toEqual([
      ['2026-10-01', 70000],
      ['2026-11-01', 80000],
      ['2026-12-01', 90000],
    ])
  })

  // Coordinator ruling on Task 3: the note's amount honours Hide amounts like every amount.
  it("the scope pop-up's note hides its amount under Hide amounts until revealed", async () => {
    const november = h.store.view(h.ids.foodBudget)!.shown!.period
    await h.store.changeSettings(
      h.ids.foodBudget,
      (s) => ({ ...s, limit: EUR(900) }),
      'from_next',
      november,
    )
    useLayoutStore().hideAmounts = true
    await open(budgetOf(h.ids.foodBudget))
    await type('budget-limit', '800')
    await press('Save')
    const note = () => document.querySelector<HTMLElement>('[data-scope-notes]')?.textContent ?? ''
    expect(note()).toContain('A change on 1 Dec still sets')
    expect(note()).not.toContain(formatMoney(EUR(900)))
    // The title's amounts hide too; reveal the note's own.
    document
      .querySelector<HTMLButtonElement>(
        '[data-scope-notes] button[aria-label="Amount hidden, show it"]',
      )!
      .click()
    await settle()
    expect(note()).toContain(`A change on 1 Dec still sets ${formatMoney(EUR(900))}.`)
  })

  it('a changed rule, look and group save from this period on', async () => {
    await open(budgetOf(h.ids.foodBudget))
    await pickCondition('work', 'Tag #work')
    document.querySelector<HTMLElement>('[data-not="1"]')!.click()
    await settle()
    const [hex, name] = otherColourThan(h.ids.food)
    await press(name)
    await choose('budget-group', 'Personal')
    // The name and look are not kept per period: saved before the scope is asked.
    await press('Save')
    expect(budgetOf(h.ids.foodBudget).colour).toBe(hex)
    expect(headers()).toEqual([
      'Edit budget',
      'Rule: Food, but not #work; Group: Household → Personal',
    ])
    await press('Apply')
    const rules = h.store.versionsOf(h.ids.foodBudget).map((v) => [v.from, v.settings?.rule])
    expect(rules).toEqual([
      ['2026-10-01', allOf(tagCondition(h.ids.food))],
      ['2026-11-01', allOf(tagCondition(h.ids.food), tagCondition(h.ids.work, true))],
    ])
    const groups = h.store.arrangements.map((a) => [
      a.from,
      a.arrangement.groups.map((g) => g.budget_ids.length),
    ])
    expect(groups).toEqual([
      ['2026-10-01', [1, 2]],
      ['2026-11-01', [2, 1]],
    ])
    expect(h.store.arrangement.groups[0]!.budget_ids).toEqual([h.ids.workMoney, h.ids.foodBudget])
  })

  it('all history after typing rewrite history changes every version', async () => {
    const november = h.store.view(h.ids.foodBudget)!.shown!.period
    await h.store.changeSettings(
      h.ids.foodBudget,
      (s) => ({ ...s, limit: EUR(750) }),
      'from_next',
      november,
    )
    expect(foodLimits()).toEqual([
      ['2026-10-01', 70000],
      ['2026-12-01', 75000],
    ])
    await open(budgetOf(h.ids.foodBudget))
    await type('budget-limit', '800')
    await press('Save')
    input('change-scope-all_history').click()
    await settle()
    await press('Apply')
    await type('rewrite-history', 'rewrite history')
    await press('Rewrite history')
    expect(foodLimits()).toEqual([['2026-10-01', 80000]])
  })

  it('refuses a rule that reaches itself and keeps the form', async () => {
    const w = await open(budgetOf(h.ids.foodBudget))
    // Allowed while Eating out's rule does not name Food.
    await pickCondition('Eat', "Budget Eating out's rule")
    const eatingOut = h.store.view(h.ids.eatingOut)!.shown!.period
    await h.store.changeSettings(
      h.ids.eatingOut,
      (s) => ({ ...s, rule: allOf({ type: 'budget', id: h.ids.foodBudget, negated: false }) }),
      'all_history',
      eatingOut,
    )
    const before = h.store.versionsOf(h.ids.foodBudget)
    await press('Save')
    await press('Apply')
    expect(pageText()).toContain(
      "A budget's rule cannot count the budget itself: Food → Eating out → Food.",
    )
    expect(headers()).toEqual(['Edit budget'])
    expect(w.emitted('update:visible')).toBeUndefined()
    expect(w.emitted('saved')).toBeUndefined()
    // What was typed is still there.
    expect(document.querySelector('[data-condition="1"]')?.textContent).toContain(
      "Eating out's rule",
    )
    expect(h.store.versionsOf(h.ids.foodBudget)).toEqual(before)
  })

  it('moves the start earlier, and shows the refusal for a later one', async () => {
    const w = await open(budgetOf(h.ids.foodBudget))
    await press('More')
    expect(input('budget-start').value).toBe('2026-10-01')
    await type('budget-start', '2026-10-15')
    await type('budget-limit', '800')
    await press('Save')
    expect(pageText()).toContain(
      "A budget's start can only move earlier: a later start would delete its history.",
    )
    // Nothing else was written: no scope asked, the limit and the start as they were.
    expect(headers()).toEqual(['Edit budget'])
    expect(foodLimits()).toEqual([['2026-10-01', 70000]])

    await type('budget-start', '2026-09-01')
    await type('budget-limit', '700')
    await press('Save')
    // Food is in Household from its start, 1 Oct: earlier periods in its group are asked (call 51).
    expect(headers()).toEqual(['Edit budget', "Change Food's group"])
    await press('Apply')
    expect(h.store.versionsOf(h.ids.foodBudget)[0]!.from).toBe('2026-09-01')
    expect(foodLimits()).toEqual([['2026-09-01', 70000]])
    expect(w.emitted('saved')).toEqual([[h.ids.foodBudget]])
  })

  it('a group picked for a new budget places it there', async () => {
    await open()
    await type('budget-name', 'Furniture')
    await type('budget-limit', '300')
    await choose('budget-group', 'Household')
    await press('Add budget')
    const [made] = madeHere()
    const household = h.store.arrangement.groups.find((g) => g.group_id === h.ids.household)!
    expect(household.budget_ids).toEqual([h.ids.foodBudget, h.ids.eatingOut, made!.id])
  })

  describe('a new budget starts at the start of its period holding today (UX fixes C2)', () => {
    const startField = () => input('budget-start')
    /** Types a start and commits it, as leaving the field does. */
    async function typeStart(day: string) {
      await type('budget-start', day)
      startField().dispatchEvent(new Event('blur'))
      await settle()
    }
    const count = () =>
      document.querySelector<HTMLElement>('[data-live-count]')!.textContent?.replace(/\s+/g, ' ')

    async function foodLike(extra?: () => Promise<void>) {
      const w = await open()
      await type('budget-name', 'Groceries')
      await pickCondition('Food', 'Category Food')
      await type('budget-limit', '830')
      await choose('budget-group', 'Household')
      await extra?.()
      await press('Add budget')
      return w
    }

    it('with the default start asks no scope, and its first period has the whole limit', async () => {
      await foodLike()
      expect(headers()).toEqual([])
      const [made] = madeHere()
      const view = h.store.view(made!.id)!.shown!
      expect(view.period).toMatchObject({
        start: '2026-11-01',
        end: '2026-11-30',
        cut_short: false,
      })
      expect(view.settings.limit).toEqual(EUR(830))
      expect(h.store.versionsOf(made!.id)[0]!.from).toBe('2026-11-01')
    })

    it('with no period the start says it is today, not that a period starts', async () => {
      await open()
      await press('More')
      const source = () =>
        document.querySelector('[data-start-source]')?.textContent?.trim() ?? null
      expect(source()).toBe('The start of the current period')
      await choose('budget-period', 'No period')
      expect(startField().value).toBe('2026-11-14')
      expect(source()).toBe('Today: a budget with no period starts today')
    })

    it('a typed earlier start still asks', async () => {
      await foodLike(async () => {
        await press('More')
        await typeStart('2026-10-01')
      })
      expect(headers()).toEqual(['New budget', "Change Groceries's group"])
      expect(madeHere()).toEqual([])
    })

    it("the start is derived: faint, typed over it turns plain, and Use the period's start brings it back", async () => {
      await open()
      await press('More')
      expect(startField().value).toBe('2026-11-01')
      expect(startField().className).toContain(DERIVED_CLASS)
      expect(document.querySelector('[aria-label="Use the period\'s start"]')).toBeNull()
      await typeStart('2026-11-05')
      expect(startField().className).not.toContain(DERIVED_CLASS)
      expect(
        document.querySelector('[aria-label="Use the period\'s start"]')?.textContent?.trim(),
      ).toBe("Use the period's start")
      await press("Use the period's start")
      expect(startField().value).toBe('2026-11-01')
      expect(startField().className).toContain(DERIVED_CLASS)
    })

    it('follows the period picked until typed over', async () => {
      await open()
      await press('More')
      await choose('budget-period', 'No period')
      expect(startField().value).toBe('2026-11-14')
      await choose('budget-period', 'Calendar month')
      expect(startField().value).toBe('2026-11-01')
      await typeStart('2026-11-05')
      await choose('budget-period', 'No period')
      expect(startField().value).toBe('2026-11-05')
    })

    it('the live count starts where the gauge starts', async () => {
      await open()
      await pickCondition('Food', 'Category Food')
      expect(count()).toMatch(/^3 transactions in this period/)
      await press('More')
      await typeStart('2026-11-10')
      expect(count()).toMatch(/^1 transaction in this period/)
    })
  })

  describe('a new budget is placed in its group from the period holding today (final review P1)', () => {
    /** Arrangement versions as [from, Personal's budget names]. */
    const personal = () =>
      h.store.arrangements.map((a) => [
        a.from,
        (a.arrangement.groups.find((g) => g.group_id === h.ids.personal)?.budget_ids ?? []).map(
          (id) => h.store.budgets.find((b) => b.id === id)?.name,
        ),
      ])
    /** Food's October, by the end. */
    const foodOctober = () =>
      h.store.view(h.ids.foodBudget)!.history.find((p) => p.period.start === '2026-10-01')!.by_end
        .value

    async function maxsMoney(start: string | null) {
      h.tick()
      const max = (await useTagsStore().create({ kind: 'tag', name: 'max' })).id
      await h.expense(80, h.ids.food, '2026-10-12', { tags: [max] })
      expect(foodOctober()).toBe(80)
      const w = await open()
      await type('budget-name', "Max's money")
      await pickCondition('max', 'Tag #max')
      await type('budget-limit', '100')
      await choose('budget-group', 'Personal')
      if (start !== null) {
        await press('More')
        await type('budget-start', start)
      }
      await press('Add budget')
      return w
    }

    it('starting today: placed from this period, nothing asked', async () => {
      const w = await maxsMoney(null)
      expect(headers()).toEqual([])
      // Placed from 1 Nov, the budget's own start (the start of its period holding today).
      expect(personal()).toEqual([
        ['2026-10-01', ['Work money']],
        ['2026-11-01', ['Work money', "Max's money"]],
      ])
      expect(w.emitted('saved')).toHaveLength(1)
    })

    // C4 review: the title named only settings changes, so a group move read "Change X's settings".
    describe('an existing budget changing group, its start unmoved', () => {
      async function reopenMax() {
        await maxsMoney(null)
        const [max] = madeHere()
        await open(budgetOf(max!.id))
        return max!.id
      }

      it('names the group change in the title', async () => {
        await reopenMax()
        await choose('budget-group', 'Household')
        await press('Save')
        expect(headers()).toEqual(['Edit budget', 'Group: Personal → Household'])
        expect(document.querySelector('[data-consequence]')?.textContent).toBe(
          'Past periods keep the old group.',
        )
      })

      it('with a settings change too, names both', async () => {
        await reopenMax()
        await choose('budget-group', 'Household')
        await type('budget-limit', '150')
        await press('Save')
        expect(headers()).toEqual([
          'Edit budget',
          `Limit ${formatMoney(EUR(100))} → ${formatMoney(EUR(150))}; Group: Personal → Household`,
        ])
        expect(document.querySelector('[data-consequence]')?.textContent).toBe(
          'Past periods keep the old settings and group.',
        )
      })
    })

    it('starting earlier: asks, and from this period on leaves a closed period as it was', async () => {
      // Probe C of the pages review: all history used to be written without a word.
      const w = await maxsMoney('2026-10-01')
      expect(headers()).toEqual(['New budget', "Change Max's money's group"])
      expect(madeHere()).toEqual([]) // nothing made before the scope is picked
      await press('Apply')
      expect(madeHere().map((b) => b.name)).toEqual(["Max's money"])
      expect(personal()).toEqual([
        ['2026-10-01', ['Work money']],
        ['2026-11-01', ['Work money', "Max's money"]],
      ])
      expect(foodOctober()).toBe(80)
      expect(w.emitted('saved')).toHaveLength(1)
    })

    it('starting earlier: all history after typing rewrite history keeps it out of the past too', async () => {
      await maxsMoney('2026-10-01')
      input('change-scope-all_history').click()
      await settle()
      await press('Apply')
      await type('rewrite-history', 'rewrite history')
      await press('Rewrite history')
      expect(personal()).toEqual([['2026-10-01', ['Work money', "Max's money"]]])
      expect(foodOctober()).toBe(0)
    })

    // Final review I1 (call 51): a start moved earlier counts the budget back, but its place in
    // its group goes back only to the period that held its old start, unless asked.
    describe('its start moved earlier later', () => {
      /** Max's money, starting today in Personal (keeps out every group below), then reopened with its start moved to `start`. */
      async function moveMaxsStart(start: string, limit: string | null = null) {
        await maxsMoney('2026-11-14') // typed: the default start is 1 Nov
        const [max] = madeHere()
        await open(budgetOf(max!.id))
        await press('More')
        await type('budget-start', start)
        if (limit !== null) await type('budget-limit', limit)
        await press('Save')
        return max!.id
      }

      it('asks about its group; from this period on leaves a closed period as it was', async () => {
        const max = await moveMaxsStart('2026-10-01')
        expect(headers()).toEqual(['Edit budget', "Change Max's money's group"])
        expect(document.querySelector('#change-scope-from_next')).toBeNull()
        expect(document.querySelector('#change-scope-this_only')).toBeNull()
        expect(h.store.versionsOf(max)[0]!.from).toBe('2026-11-14') // nothing saved before the answer
        await press('Apply')
        expect(h.store.versionsOf(max)[0]!.from).toBe('2026-10-01')
        expect(personal()).toEqual([
          ['2026-10-01', ['Work money']],
          ['2026-11-01', ['Work money', "Max's money"]],
        ])
        expect(foodOctober()).toBe(80)
        expect(headers()).toEqual([])
      })

      it('all history after typing rewrite history keeps it out of the past too', async () => {
        await moveMaxsStart('2026-10-01')
        input('change-scope-all_history').click()
        await settle()
        await press('Apply')
        await type('rewrite-history', 'rewrite history')
        await press('Rewrite history')
        expect(personal()).toEqual([['2026-10-01', ['Work money', "Max's money"]]])
        expect(foodOctober()).toBe(0)
      })

      it('Cancel saves nothing and keeps the form', async () => {
        const max = await moveMaxsStart('2026-10-01')
        await press('Cancel')
        expect(headers()).toEqual(['Edit budget'])
        expect(h.store.versionsOf(max)[0]!.from).toBe('2026-11-14')
        // The start put back and the limit changed: the settings' question, not the group's.
        await type('budget-start', '2026-11-14')
        await type('budget-limit', '150')
        await press('Save')
        expect(headers()).toEqual([
          'Edit budget',
          `Limit ${formatMoney(EUR(100))} → ${formatMoney(EUR(150))}`,
        ])
        expect(document.querySelector('#change-scope-this_only')).not.toBeNull()
      })

      it('within the period that held the old start: nothing asked', async () => {
        const max = await moveMaxsStart('2026-11-01')
        expect(headers()).toEqual([])
        expect(h.store.versionsOf(max)[0]!.from).toBe('2026-11-01')
        expect(personal()).toEqual([
          ['2026-10-01', ['Work money']],
          ['2026-11-01', ['Work money', "Max's money"]],
        ])
      })

      it('with a settings change too: its group first, then the settings', async () => {
        const max = await moveMaxsStart('2026-10-01', '150')
        expect(headers()).toEqual(['Edit budget', "Change Max's money's group"])
        expect(document.querySelector('[data-consequence]')?.textContent).toBe(
          'Past periods keep the old group.',
        )
        await press('Apply')
        expect(headers()).toEqual([
          'Edit budget',
          `Limit ${formatMoney(EUR(100))} → ${formatMoney(EUR(150))}`,
        ])
        expect(document.querySelector('[data-consequence]')?.textContent).toBe(
          'Past periods keep the old limit.',
        )
        // The settings' question starts from its own default again.
        expect(input('change-scope-from_this').checked).toBe(true)
        await press('Apply')
        expect(headers()).toEqual([])
        expect(
          h.store.versionsOf(max).map((v) => [v.from, v.settings?.limit?.value ?? null]),
        ).toEqual([
          ['2026-10-01', 10000],
          ['2026-11-01', 15000],
        ])
        expect(foodOctober()).toBe(80)
      })

      // The coordinator's refined ruling: never back before the period holding today, and a
      // start in a period now closed keeps its place from that start.
      it('made in a period now closed: the question names its old start, which the place keeps', async () => {
        h.tick()
        const early = (
          await h.store.createBudget(
            { name: 'Early', colour: null, icon: null },
            settings({ limit: EUR(50), period_id: h.ids.month }),
            '2026-09-14',
          )
        ).id
        // Put in Personal from its period then, September (the groups listed from then on).
        const { personal: p, household, workMoney, foodBudget, eatingOut } = h.ids
        await h.store.arrange(
          () => ({
            groups: [
              {
                group_id: p,
                inside: 'once',
                below: { kind: 'keep_out_all' },
                budget_ids: [workMoney, early],
              },
              {
                group_id: household,
                inside: 'shared',
                below: { kind: 'shared' },
                budget_ids: [foodBudget, eatingOut],
              },
            ],
            ungrouped: [],
          }),
          'from_this',
          h.store.namedPeriodAt(h.ids.month, '2026-09-14')!,
          h.ids.month,
        )
        /** The first day Personal lists Early. */
        const earlyFrom = () =>
          personal().find(([, names]) => (names as string[]).includes('Early'))?.[0]
        expect(earlyFrom()).toBe('2026-09-14')
        await open(budgetOf(early))
        await press('More')
        await type('budget-start', '2026-09-05')
        await press('Save')
        expect(headers()).toEqual(['Edit budget', "Change Early's group"])
        const label = document.querySelector('label[for="change-scope-from_this"]')!.textContent
        expect(label).toContain(formatShortDate('2026-09-14', h.store.today))
        await press('Apply')
        expect(h.store.versionsOf(early)[0]!.from).toBe('2026-09-05')
        // Its place stays from its old start: not in Personal before 14 Sep.
        expect(earlyFrom()).toBe('2026-09-14')
      })
    })

    it('starting earlier: Cancel makes nothing and keeps the form', async () => {
      const w = await maxsMoney('2026-10-01')
      await press('Cancel')
      expect(headers()).toEqual(['New budget'])
      expect(madeHere()).toEqual([])
      expect(w.emitted('saved')).toBeUndefined()
    })
  })

  // A1's table (stories-build part 2, BUDGET-05.9): today 14 Nov; "Weekly food" (calendar weeks,
  // Category Food) sits in Household, below Personal, which keeps what it counts out of every
  // group below. Its closed week 2–8 Nov counts the harness's 100.00 € and 200.00 €.
  describe('BUDGET-05.9 a save that would change a closed period asks "rewrite history"', () => {
    const nov = () => h.store.namedPeriodAt(h.ids.month, '2026-11-14')!
    const weeklyWeek = () =>
      h.store.view(weekly)!.history.find((p) => p.period.start === '2026-11-02')!.by_end.value
    /** The closed periods listed on the page, one line per budget. */
    const listedLines = () =>
      [...document.querySelectorAll('[aria-label="Budgets whose past changes"] [data-budget]')].map(
        (li) => li.textContent!.replace(/\s+/g, ' ').trim(),
      )
    const groceries = () => madeHere().find((b) => b.name === 'Groceries')
    let weekly: ShortId

    async function weeklyBelow() {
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
      expect(weeklyWeek()).toBe(300)
    }

    /** Groceries (Category Food, monthly) from `start`, put in Personal as the form does. */
    async function groceriesInPersonal(start: string) {
      h.tick()
      const id = (
        await h.store.createBudget(
          { name: 'Groceries', colour: null, icon: null },
          settings({ rule: allOf(tagCondition(h.ids.food)), period_id: h.ids.month }),
          start,
        )
      ).id
      h.tick()
      await h.store.arrange(
        (a) => placeInGroup(a, id, h.ids.personal),
        'from_this',
        nov(),
        h.ids.month,
      )
      return id
    }

    /** Groceries reopened with its start moved to `start`, then Save. */
    async function moveGroceriesStart(start: string) {
      await open(budgetOf(groceries()!.id))
      await press('More')
      await type('budget-start', start)
      await press('Save')
    }

    async function typeAndSave() {
      await type('budget-rewrite-history', 'rewrite history')
      await press('Save')
    }

    /** A new Groceries (Category Food) in Personal from `start` (null: the default, 1 Nov), then Add budget. */
    async function newGroceries(start: string | null) {
      const w = await open()
      await type('budget-name', 'Groceries')
      await pickCondition('Food', 'Category Food')
      await type('budget-limit', '100')
      await choose('budget-group', 'Personal')
      if (start !== null) {
        await press('More')
        await type('budget-start', start)
      }
      await press('Add budget')
      return w
    }

    it('BUDGET-05.9 a start moved before its current period: each answer that changes the closed week lists it and needs rewrite history typed (row 1)', async () => {
      await weeklyBelow()
      await groceriesInPersonal('2026-11-14')
      await moveGroceriesStart('2026-10-01')
      expect(headers()).toEqual(['Edit budget', "Change Groceries's group"])
      expect(listedLines()).toEqual([expect.stringContaining('Weekly food')])
      expect(listedLines()[0]).toContain(`${formatMoney(EUR(300))} → ${formatMoney(EUR(0))}`)
      await press('Apply')
      expect(h.store.versionsOf(groceries()!.id)[0]!.from).toBe('2026-11-14') // asked first
      await type('rewrite-history', 'rewrite history')
      await press('Rewrite history')
      expect(h.store.versionsOf(groceries()!.id)[0]!.from).toBe('2026-10-01')
      expect(weeklyWeek()).toBe(0)
      expect(headers()).toEqual([])
    })

    it('BUDGET-05.9 a start moved earlier within its current period asks to confirm; Cancel saves nothing, typed saves it (rows 2, 13)', async () => {
      await weeklyBelow()
      await groceriesInPersonal('2026-11-10')
      await moveGroceriesStart('2026-11-01')
      expect(headers()).toEqual(['Edit budget', "This changes budgets' past"])
      expect(listedLines()).toEqual([
        expect.stringContaining(`${formatMoney(EUR(300))} → ${formatMoney(EUR(0))}`),
      ])
      expect(button('Save').disabled).toBe(true)
      await press('Cancel')
      expect(headers()).toEqual(['Edit budget'])
      expect(h.store.versionsOf(groceries()!.id)[0]!.from).toBe('2026-11-10')
      expect(input('budget-start').value).toBe('2026-11-01') // the form keeps its draft
      expect(weeklyWeek()).toBe(300)
      await press('Save')
      await typeAndSave()
      expect(h.store.versionsOf(groceries()!.id)[0]!.from).toBe('2026-11-01')
      expect(weeklyWeek()).toBe(0) // placed from the new start
      expect(headers()).toEqual([])
    })

    it('BUDGET-05.9 a start moved earlier that changes no closed period saves with no question (row 3)', async () => {
      await groceriesInPersonal('2026-11-10') // no shorter budget below
      await moveGroceriesStart('2026-11-01')
      expect(headers()).toEqual([])
      expect(h.store.versionsOf(groceries()!.id)[0]!.from).toBe('2026-11-01')
    })

    it('BUDGET-05.9 a new budget in a group reaching a closed week asks to confirm; Cancel makes nothing (rows 4, 13)', async () => {
      await weeklyBelow()
      const orders = h.store.arrangements
      const w = await newGroceries(null)
      expect(headers()).toEqual(['New budget', "This changes budgets' past"])
      expect(listedLines()[0]).toContain('Weekly food')
      await press('Cancel')
      expect(headers()).toEqual(['New budget'])
      expect(groceries()).toBeUndefined()
      expect(h.store.arrangements).toBe(orders)
      expect(input('budget-name').value).toBe('Groceries')
      await press('Add budget')
      await typeAndSave()
      expect(groceries()).toBeDefined()
      expect(weeklyWeek()).toBe(0)
      expect(w.emitted('saved')).toHaveLength(1)
    })

    // Review M5: the check is not only for budgets in a group. An ungrouped budget from 1 Oct sends
    // its leftover to Weekly food; October's closes on 31 Oct and lands in the closed week 26 Oct – 1 Nov.
    it('BUDGET-05.9 a new budget in no group whose leftover reaches a closed week asks to confirm; Cancel makes nothing', async () => {
      await weeklyBelow()
      await open()
      await type('budget-name', 'Spare')
      await pickCondition('Food', 'Category Food')
      await type('budget-limit', '100')
      await press('More')
      await type('budget-start', '2026-10-01')
      await choose('carry-both-to', 'Send it to another budget')
      await choose('carry-both-budget', 'Weekly food')
      await press('Add budget')
      expect(headers()).toEqual(['New budget', "This changes budgets' past"])
      expect(listedLines()).toEqual([expect.stringContaining('Weekly food')])
      await press('Cancel')
      expect(madeHere().find((b) => b.name === 'Spare')).toBeUndefined()
      await press('Add budget')
      await typeAndSave()
      expect(madeHere().find((b) => b.name === 'Spare')).toBeDefined()
    })

    it('BUDGET-05.9 a new budget whose start reaches nothing closed is made with no question (row 5)', async () => {
      await weeklyBelow()
      const w = await newGroceries('2026-11-14')
      expect(headers()).toEqual([])
      expect(groceries()).toBeDefined()
      expect(weeklyWeek()).toBe(300)
      expect(w.emitted('saved')).toHaveLength(1)
    })

    it('BUDGET-05.9 a new budget starting before its current period: the scope question lists the closed week (row 7)', async () => {
      await weeklyBelow()
      await newGroceries('2026-10-01')
      expect(headers()).toEqual(['New budget', "Change Groceries's group"])
      expect(listedLines()[0]).toContain('Weekly food')
      await press('Apply')
      expect(groceries()).toBeUndefined()
      await type('rewrite-history', 'rewrite history')
      await press('Rewrite history')
      expect(groceries()).toBeDefined()
      expect(weeklyWeek()).toBe(0)
    })

    it('BUDGET-05.9 a budget moved into a group that keeps money out lists the closed week, from this period on or this period only (row 8)', async () => {
      await weeklyBelow()
      await open(budgetOf(h.ids.foodBudget))
      await choose('budget-group', 'Personal')
      await press('Save')
      expect(headers()).toEqual(['Edit budget', 'Group: Household → Personal'])
      expect(listedLines()[0]).toContain('Weekly food')
      input('change-scope-this_only').click()
      await settle()
      expect(listedLines()[0]).toContain('Weekly food')
      input('change-scope-from_next').click()
      await settle()
      expect(listedLines()).toEqual([])
      input('change-scope-from_this').click()
      await settle()
      await press('Apply')
      expect(weeklyWeek()).toBe(300) // asked first
      await type('rewrite-history', 'rewrite history')
      await press('Rewrite history')
      expect(weeklyWeek()).toBe(0)
    })

    it("BUDGET-05.9 a budget's rule changed from this period on in a group that keeps money out lists the closed week (row 9a)", async () => {
      await weeklyBelow()
      await open(budgetOf(h.ids.workMoney))
      await pickCondition('Food', 'Category Food')
      const removeWork = [...document.querySelectorAll('button[aria-label^="Remove"]')].find((b) =>
        b.getAttribute('aria-label')!.includes('work'),
      ) as HTMLButtonElement
      removeWork.click()
      await settle()
      await press('Save')
      expect(headers()[1]).toContain('Rule')
      expect(listedLines()[0]).toContain(`${formatMoney(EUR(300))} → ${formatMoney(EUR(0))}`)
      await press('Apply')
      expect(weeklyWeek()).toBe(300)
      await type('rewrite-history', 'rewrite history')
      await press('Rewrite history')
      expect(weeklyWeek()).toBe(0)
    })

    it.each(['Rewrite history', 'rewrite history ', 'rewrite  history', 'rewrite histor'])(
      'BUDGET-05.9 the confirmation of a start moved earlier accepts only "rewrite history" exactly, not %j (row 2)',
      async (near) => {
        await weeklyBelow()
        await groceriesInPersonal('2026-11-10')
        await moveGroceriesStart('2026-11-01')
        await type('budget-rewrite-history', near)
        expect(button('Save').disabled).toBe(true)
        await press('Save')
        expect(h.store.versionsOf(groceries()!.id)[0]!.from).toBe('2026-11-10')
        expect(weeklyWeek()).toBe(300)
      },
    )

    it.each(['Rewrite history', 'rewrite history ', 'rewrite  history', 'rewrite histor'])(
      'BUDGET-05.9 the confirmation of a new budget accepts only "rewrite history" exactly, not %j (row 4)',
      async (near) => {
        await weeklyBelow()
        const w = await newGroceries(null)
        await type('budget-rewrite-history', near)
        expect(button('Save').disabled).toBe(true)
        await press('Save')
        expect(groceries()).toBeUndefined()
        expect(w.emitted('saved')).toBeUndefined()
      },
    )

    it('BUDGET-05.9 the scope question of a start moved before its period accepts only "rewrite history" exactly, and Cancel there saves nothing (rows 1, 13)', async () => {
      await weeklyBelow()
      await groceriesInPersonal('2026-11-14')
      const orders = h.store.arrangements
      await moveGroceriesStart('2026-10-01')
      await press('Apply')
      await type('rewrite-history', 'Rewrite history')
      expect(button('Rewrite history').disabled).toBe(true)
      await press('Rewrite history')
      expect(h.store.versionsOf(groceries()!.id)[0]!.from).toBe('2026-11-14')
      expect(weeklyWeek()).toBe(300)
      await press('Back')
      await press('Cancel')
      expect(h.store.versionsOf(groceries()!.id)[0]!.from).toBe('2026-11-14')
      expect(weeklyWeek()).toBe(300)
      expect(h.store.arrangements).toBe(orders)
    })

    it('BUDGET-05.9 a Cancel at the settings question keeps the start an earlier question of the same save confirmed, and writes no settings (row 13, as the ROUTE says)', async () => {
      await weeklyBelow()
      const id = await groceriesInPersonal('2026-11-10')
      const was = h.store.settingsAt(id)!.limit
      await open(budgetOf(id))
      await type('budget-limit', '999')
      await press('More')
      await type('budget-start', '2026-11-01')
      await press('Save')
      expect(headers()).toEqual(['Edit budget', "This changes budgets' past"])
      await typeAndSave()
      // The start is written; the settings question is open and nothing of it is.
      expect(h.store.versionsOf(id)[0]!.from).toBe('2026-11-01')
      expect(headers()[1]).toContain('Limit')
      await press('Cancel')
      expect(headers()).toEqual(['Edit budget'])
      expect(h.store.settingsAt(id)!.limit).toEqual(was)
      expect(h.store.versionsOf(id)).toHaveLength(1)
    })

    it('BUDGET-05.9 a budget moved into a group with no budget below it for it to keep money from asks no "rewrite history"', async () => {
      // No Weekly food: Household holds the only budgets below Personal, and Food's own days
      // overlap none of them once Eating out and Work money are left out of the rule.
      await open(budgetOf(h.ids.workMoney))
      await choose('budget-group', 'Household')
      await press('Save')
      expect(listedLines()).toEqual([])
      expect(pageText()).not.toContain('Type rewrite history')
    })
  })

  it("an archived budget's settings cannot change", async () => {
    const today = h.store.today
    await h.store.archive(
      h.ids.foodBudget,
      'stop_today',
      h.store.periodsOf(h.ids.foodBudget, today, today)[0]!,
    )
    await open(budgetOf(h.ids.foodBudget))
    expect(pageText()).toContain('Unarchive the budget to change its settings.')
    expect(input('budget-limit').disabled).toBe(true)
    expect(input('budget-flow-income').disabled).toBe(true)
    // The rule editor's controls, through the disabled fieldset around them.
    const addCondition = document.querySelector<HTMLButtonElement>('[data-add-condition=""]')!
    expect(addCondition.matches(':disabled')).toBe(true)
    addCondition.click()
    await settle()
    expect(headers()).toEqual(['Edit budget'])
    // No Archive for an archived one; the name still saves.
    expect(() => button('Archive Food')).toThrow()
    await type('budget-name', 'Old food')
    await press('Save')
    expect(budgetOf(h.ids.foodBudget).name).toBe('Old food')
  })

  describe('with real transitions (a Dialog listens for Escape once it has entered)', () => {
    const stubs = config.global.stubs
    beforeEach(() => {
      config.global.stubs = { ...stubs, transition: false }
    })
    afterEach(() => {
      config.global.stubs = stubs
    })
    const escape = async () => {
      // Every open dialog and overlay hears Escape on the document.
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))
      await settle()
    }

    it("Escape in the start's calendar closes the calendar, not the form", async () => {
      const w = await open(budgetOf(h.ids.foodBudget))
      await type('budget-name', 'Groceries')
      await press('More')
      const pick = button('Pick the start')
      pick.click()
      await settle()
      expect(pick.getAttribute('aria-expanded')).toBe('true')
      await escape()
      expect(headers()).toEqual(['Edit budget'])
      expect(w.emitted('update:visible')).toBeUndefined()
      expect(input('budget-name').value).toBe('Groceries')
      // The calendar closed; the next Escape is the form's, and a changed form asks first.
      expect(pick.getAttribute('aria-expanded')).toBe('false')
      await escape()
      expect(pageText()).toContain('Discard your changes?')
      await pressDiscard()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it("Escape from inside the start's calendar, as a browser sends it, leaves the form open", async () => {
      const w = await open(budgetOf(h.ids.foodBudget))
      await type('budget-name', 'Groceries')
      await press('More')
      const pick = button('Pick the start')
      pick.click()
      await settle()
      await escapeInPopover()
      await settle()
      expect(pick.getAttribute('aria-expanded')).toBe('false')
      expect(w.emitted('update:visible')).toBeUndefined()
      expect(input('budget-name').value).toBe('Groceries')
      await escape()
      expect(pageText()).toContain('Discard your changes?')
      await pressDiscard()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('Escape in the condition picker closes the picker, not the form', async () => {
      const w = await open(budgetOf(h.ids.foodBudget))
      document.querySelector<HTMLButtonElement>('[data-add-condition=""]')!.click()
      await settle()
      expect(headers()).toEqual(['Edit budget', 'Add a condition'])
      await escape()
      expect(w.emitted('update:visible')).toBeUndefined()
      await escape()
      expect(w.emitted('update:visible')).toEqual([[false]])
    })
  })

  describe('unsaved changes are not lost on close (real transitions: Escape needs them)', () => {
    const stubs = config.global.stubs
    beforeEach(() => {
      config.global.stubs = { ...stubs, transition: false }
    })
    afterEach(() => {
      config.global.stubs = stubs
    })
    const escape = async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))
      await settle()
    }
    const QUESTION = 'Discard your changes?'

    it('Escape on a changed form asks before discarding', async () => {
      const before = foodLimits()
      const w = await open(budgetOf(h.ids.foodBudget))
      await type('budget-limit', '999')
      await escape()
      expect(headers()).toEqual(['Edit budget'])
      expect(pageText()).toContain(QUESTION)
      expect(w.emitted('update:visible')).toBeUndefined()
      await press('Keep editing')
      expect(pageText()).not.toContain(QUESTION)
      expect(input('budget-limit').value).toBe('999')
      await escape()
      expect(pageText()).toContain(QUESTION)
      await press('Discard')
      expect(w.emitted('update:visible')).toEqual([[false]])
      expect(foodLimits()).toEqual(before)
    })

    it('Escape while asking keeps editing', async () => {
      const w = await open(budgetOf(h.ids.foodBudget))
      await type('budget-limit', '999')
      await escape()
      await escape()
      expect(pageText()).not.toContain(QUESTION)
      expect(w.emitted('update:visible')).toBeUndefined()
      expect(input('budget-limit').value).toBe('999')
    })

    it('an unchanged form, derived values included, closes on Escape without asking', async () => {
      const w = await open()
      await escape()
      expect(pageText()).not.toContain(QUESTION)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('Edit Food, then Escape, closes at once, with no question', async () => {
      const w = await open(budgetOf(h.ids.foodBudget))
      await escape()
      expect(pageText()).not.toContain(QUESTION)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('a new budget, whose start, period, look and limit kind are filled in, closes on Escape at once', async () => {
      const w = await open()
      await settle()
      await escape()
      expect(pageText()).not.toContain(QUESTION)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it.each([
      ['one with no period', { period_id: null }],
      ['an at-least one', { limit_kind: 'at_least' as const }],
      ['one counting income', { flow: 'income' as const }],
    ])('an existing budget (%s) with derived values closes on Escape at once', async (_, over) => {
      h.tick()
      const id = (
        await h.store.createBudget(
          { name: 'Derived', colour: null, icon: null },
          settings({ rule: allOf(tagCondition(h.ids.food)), ...over }),
          '2026-10-01',
        )
      ).id
      const w = await open(budgetOf(id))
      await settle()
      await escape()
      expect(pageText()).not.toContain(QUESTION)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })

    it('Keep editing after Cancel returns the focus to the first field', async () => {
      await open(budgetOf(h.ids.foodBudget))
      // The dialog moves the focus into itself once its enter transition ends, a frame or two after
      // mounting (later under load); wait for that, or it lands after the restore under test.
      await vi.waitFor(() =>
        expect(document.activeElement?.closest('[role=dialog]')).not.toBeNull(),
      )
      await type('budget-name', 'Groceries')
      // A real click focuses the button it presses.
      button('Cancel').focus()
      await press('Cancel')
      await press('Keep editing')
      expect(document.activeElement).toBe(input('budget-name'))
    })

    it('Cancel asks too', async () => {
      const w = await open(budgetOf(h.ids.foodBudget))
      await type('budget-name', 'Groceries')
      await press('Cancel')
      expect(pageText()).toContain(QUESTION)
      expect(w.emitted('update:visible')).toBeUndefined()
    })

    it('a landed Save does not ask', async () => {
      const w = await open(budgetOf(h.ids.foodBudget))
      await type('budget-name', 'Groceries')
      await press('Save')
      expect(pageText()).not.toContain(QUESTION)
      expect(w.emitted('update:visible')).toEqual([[false]])
    })
  })

  it('Archive asks how the current period ends', async () => {
    await open(budgetOf(h.ids.foodBudget))
    await press('Archive Food')
    expect(headers()).toEqual(['Edit budget', 'Archive Food'])
  })

  it('carries the leftover and the overspend the same way until split, and asks for the budget picked', async () => {
    await open(budgetOf(h.ids.foodBudget))
    await press('More')
    expect(input('carry-same').checked).toBe(true)
    expect(pageText()).toContain('Leftover and overspend')
    await choose('carry-both-to', 'Send it to another budget')
    // No budget chosen yet: Save says so, and writes nothing.
    await press('Save')
    expect(pageText()).toContain('Choose the budget the money goes to.')
    expect(headers()).toEqual(['Edit budget'])
    await choose('carry-both-budget', 'Eating out')
    // Split: both start where they were together; then the overspend goes its own way.
    input('carry-same').click()
    await settle()
    const label = (id: string) =>
      input(id).closest('.p-select')?.querySelector('.p-select-label')?.textContent?.trim()
    expect(label('carry-overspend-to')).toBe('Send it to another budget')
    expect(label('carry-overspend-budget')).toBe('Eating out')
    await choose('carry-overspend-to', 'Drop it')
    await press('Save')
    await press('Apply')
    const carry = h.store.versionsOf(h.ids.foodBudget).map((v) => v.settings?.carry_over)
    expect(carry).toEqual([
      settings().carry_over,
      {
        leftover: { to: 'budget', budget_id: h.ids.eatingOut },
        overspend: { to: 'drop' },
        expiry: { kind: 'never' },
      },
    ])
  })

  describe("an envelope's period (UX fixes C6)", () => {
    const shownPeriod = () =>
      input('budget-period')
        .closest('.p-select')
        ?.querySelector('.p-select-label')
        ?.textContent?.trim()
    const periodBox = () => input('budget-period').closest('.p-select') as HTMLElement
    const SOURCE = 'An envelope usually has no period'
    // A visible line, so focus and a phone see it too (a title shows on a mouse hover only).
    const sourceLine = () =>
      document.querySelector('[data-period-source]')?.textContent?.trim() ?? null
    const pickEnvelope = async () => {
      input('budget-flow-nothing').click()
      await settle()
    }

    it("an envelope's period becomes No period, derived", async () => {
      await open()
      await press('More')
      expect(shownPeriod()).toBe('Calendar month')
      expect(periodBox().className).not.toContain(DERIVED_CLASS)
      await pickEnvelope()
      expect(shownPeriod()).toBe('No period')
      expect(periodBox().className).toContain(DERIVED_CLASS)
      expect(sourceLine()).toBe(SOURCE)
      // The start follows the period (C2).
      expect(input('budget-start').value).toBe('2026-11-14')
      // Another flow brings the default back, and the discard guard sees no change.
      input('budget-flow-spending').click()
      await settle()
      expect(shownPeriod()).toBe('Calendar month')
      expect(periodBox().className).not.toContain(DERIVED_CLASS)
      expect(sourceLine()).toBeNull()
      expect(input('budget-start').value).toBe('2026-11-01')
      document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape' }))
      await settle()
      expect(pageText()).not.toContain('Discard your changes?')
    })

    it('a period picked for an envelope stays', async () => {
      await open()
      await press('More')
      await pickEnvelope()
      await choose('budget-period', 'Calendar month')
      expect(shownPeriod()).toBe('Calendar month')
      expect(periodBox().className).not.toContain(DERIVED_CLASS)
      input('budget-flow-spending').click()
      await settle()
      await pickEnvelope()
      expect(shownPeriod()).toBe('Calendar month')
      // The reset brings the derived period back.
      await press('Use no period')
      expect(shownPeriod()).toBe('No period')
      expect(periodBox().className).toContain(DERIVED_CLASS)
    })

    it('no reset is offered while the period already reads No period', async () => {
      await open()
      await press('More')
      await pickEnvelope()
      await choose('budget-period', 'No period')
      expect(shownPeriod()).toBe('No period')
      expect(document.querySelector('[aria-label="Use no period"]')).toBeNull()
      await choose('budget-period', 'Calendar month')
      const reset = document.querySelector('[aria-label="Use no period"]')
      expect(reset).not.toBeNull()
      // Visible text says what comes back, not just "Reset".
      expect(reset!.textContent?.trim()).toBe('Use no period')
    })
  })

  describe('the visible source lines describe their fields (C7 review)', () => {
    /** The text of what the element's aria-describedby names. */
    const describedBy = (el: Element) =>
      (el.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent?.trim())

    it("an envelope's Period names its source line", async () => {
      await open()
      await press('More')
      expect(input('budget-period').getAttribute('aria-describedby')).toBeNull()
      input('budget-flow-nothing').click()
      await settle()
      expect(describedBy(input('budget-period'))).toEqual(['An envelope usually has no period'])
    })

    it("a new budget's Start names its source line, which the field's title no longer repeats", async () => {
      await open()
      await press('More')
      const line = document.querySelector('[data-start-source]')!
      expect(line.textContent?.trim()).toBe('The start of the current period')
      expect(describedBy(input('budget-start'))).toContain('The start of the current period')
      // The hint stays described too.
      expect(describedBy(input('budget-start')).join(' ')).toContain('The first day it counts')
      expect(input('budget-start').closest('[title]')).toBeNull()
    })

    it('a limit meaning from what it counts names its source line', async () => {
      await open()
      input('budget-flow-income').click()
      await settle()
      await press('More')
      const group = document.querySelector('[data-limit-kind]')!
      expect(describedBy(group)).toEqual(['From what it counts'])
      input('budget-limit-kind-at_most').click()
      await settle()
      expect(group.getAttribute('aria-describedby')).toBeNull()
    })
  })

  it('an at least budget says doing better and falling short', async () => {
    await open()
    input('budget-flow-income').click()
    await settle()
    await press('More')
    expect(pageText()).toContain('Doing better and falling short')
    expect(input('budget-limit-kind-at_least').checked).toBe(true)
    const kindSource = () =>
      document.querySelector('[data-limit-kind-source]')?.textContent?.trim() ?? null
    expect(kindSource()).toBe('From what it counts')
    // Set by hand, it stays when what it counts changes; the reset brings the derived one back.
    input('budget-limit-kind-at_most').click()
    await settle()
    expect(kindSource()).toBeNull()
    input('budget-flow-transfers_in').click()
    await settle()
    expect(input('budget-limit-kind-at_most').checked).toBe(true)
    expect(pageText()).toContain('Leftover and overspend')
    await press("Use the limit's meaning from what it counts")
    expect(input('budget-limit-kind-at_least').checked).toBe(true)
  })

  it('a refused Save shows the name: scrolled to, focused, marked, and said by the footer', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      await open()
      await pickCondition('Food', 'Category Food')
      await type('budget-limit', '700')
      await press('Add budget')
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
      expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(
        input('budget-name'),
      )
      expect(document.activeElement).toBe(input('budget-name'))
      expect(input('budget-name').getAttribute('aria-invalid')).toBe('true')
      expect(document.querySelector('[data-refusal]')?.textContent?.trim()).toBe(
        'Give the budget a name.',
      )
      expect(
        document.querySelector('[data-refusal]')!.closest('[data-form-footer]')?.className,
      ).toContain(STICKY_FOOTER)
      expect(madeHere()).toEqual([])
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })
  it('a refusal inside More opens it, then scrolls to and focuses the field', async () => {
    const scrollIntoView = vi.fn()
    HTMLElement.prototype.scrollIntoView = scrollIntoView
    try {
      await open(budgetOf(h.ids.foodBudget))
      await press('More')
      await choose('carry-both-to', 'Send it to another budget')
      await press('Less')
      expect(input('carry-same')).toBeNull()
      await press('Save')
      expect(input('carry-same')).not.toBeNull()
      expect(scrollIntoView.mock.contexts[scrollIntoView.mock.contexts.length - 1]).toBe(
        input('carry-same'),
      )
      expect(document.activeElement).toBe(input('carry-same'))
      expect(document.querySelector('[data-refusal]')?.textContent?.trim()).toBe(
        'Choose the budget the money goes to.',
      )
    } finally {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView
    }
  })

  it('an empty block refuses Save next to the block', async () => {
    await open(budgetOf(h.ids.foodBudget))
    document.querySelector<HTMLButtonElement>('[data-add-block=""]')!.click()
    await settle()
    expect(document.querySelector('[data-empty-refusal]')).toBeNull()
    await press('Save')
    // Nothing was asked or written, and the block is marked where it stands.
    expect(headers()).toEqual(['Edit budget'])
    expect(document.querySelector('[data-empty-refusal]')?.textContent?.trim()).toBe(
      'This block is empty: add a condition or remove it.',
    )
    expect(document.querySelector('[data-empty-block="1"]')!.className).toContain('ring-red-500')
    expect(document.activeElement).toBe(document.querySelector('[data-empty-block="1"]'))
    expect(document.querySelector('[data-refusal]')?.textContent?.trim()).toBe(
      'This block is empty: add a condition or remove it.',
    )
    expect(foodLimits()).toEqual([['2026-10-01', 70000]])
    // Picking a condition for it lifts the refusal.
    document.querySelector<HTMLButtonElement>('[data-empty-block="1"]')!.click()
    await settle()
    await type('condition-search', 'work')
    button('Tag #work').click()
    await settle()
    expect(document.querySelector('[data-refusal]')).toBeNull()
    expect(document.querySelector('[data-empty-refusal]')).toBeNull()
  })
})
