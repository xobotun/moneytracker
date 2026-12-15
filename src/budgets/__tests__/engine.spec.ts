import { describe, expect, it } from 'vitest'
import type { RuleNode } from '@/aggregation/types'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import type { AppliedRate, Tag, Transaction } from '@/db/types'
import { addDays } from '@/money/dates'
import { RateHistory } from '@/money/rateHistory'
import { EMPTY_COUNTS } from '@/db/repositories/budgets/counts'
import { applied, OPTIONS, part } from '@/aggregation/__tests__/fixtures'
import { tag } from '@/tags/__tests__/fixtures'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import {
  createBudgetEngine,
  definitionsAsApplied,
  effectiveVersions,
  periodsOf,
  previewOf,
  suggestionOf,
  versionsInEffect,
  type BudgetPeriodView,
  type BudgetView,
  type EngineResult,
  type EngineSnapshot,
} from '../engine'
import {
  applyChange,
  applyFieldChange,
  archiveVersions,
  sameValue,
  unarchiveVersions,
  type ChangeScope,
} from '../versions'
import { moveDayIn } from '../piles'
import { spreadMoves } from '../spread'
import type {
  Arrangement,
  BudgetMove,
  BudgetSettings,
  BudgetVersion,
  PeriodDefinition,
  PeriodRange,
  PeriodStart,
  StartRuns,
} from '../types'
import {
  arrangementVersion,
  budget,
  budgetRule,
  CALENDAR_MONTH,
  CALENDAR_WEEK,
  DROP,
  earn,
  EUR,
  group,
  move,
  namedPeriod,
  noon,
  override,
  OWN,
  payday,
  periodStart,
  periodVersion,
  settings,
  snapshot,
  spend,
  tagRule,
  version,
} from './fixtures'

const id = asShortId

const TAGS: Tag[] = [
  tag('Food'),
  tag('Restaurants', { parent_id: id('Food') }),
  tag('Groceries'),
  tag('Salary', { is_income: true }),
  tag('max', { kind: 'tag' }),
  tag('lisbon', { kind: 'journey' }),
]

/** Food: category Food, at most 700 EUR a calendar month. */
const FOOD = settings({ rule: tagRule('Food') })

function food(s: BudgetSettings = FOOD, from = '2026-10-01'): Partial<EngineSnapshot> {
  return { budgets: [budget('food')], budgetVersions: [version('food', from, s)] }
}

/** November's three Food expenses (430 EUR) and one in October. */
const NOVEMBER = [
  spend('2026-10-15', 50, 'Food'),
  spend('2026-11-02', 100, 'Food'),
  spend('2026-11-05', 200, 'Food'),
  spend('2026-11-10', 130, 'Food'),
]

function compute(over: Partial<EngineSnapshot>): EngineResult {
  return createBudgetEngine().compute(snapshot({ tags: TAGS, ...over }))
}

function view(result: EngineResult, budgetId: string): BudgetView {
  const found = result.budgets.get(id(budgetId))
  if (found === undefined) throw new Error(`No view for ${budgetId}`)
  return found
}

function shownOf(result: EngineResult, budgetId: string) {
  const shown = view(result, budgetId).shown
  if (shown === null) throw new Error(`${budgetId} shows no period`)
  return shown
}

function placementOf(v: BudgetView, t: Transaction) {
  return v.rows.find((row) => row.transaction_id === t.id)?.placement
}

/** `tenge` KZT spent from 'kaspi' on `day`, in Food. */
function spendKzt(day: string, tenge: number): Transaction {
  const amount = moneyAmount(tenge * 100, 2, 'KZT')
  return spend(day, 0, 'Food', {
    account_id__from: id('kaspi'),
    amount__from: amount,
    amount__to: amount,
    categories: [part('Food', tenge * 100, 'KZT')],
  })
}

const PERSONAL = group('personal', 'once', { kind: 'keep_out_all' }, ['max'])
const HOUSEHOLD = group('household', 'shared', { kind: 'shared' }, ['food', 'eating_out'])
const TRIPS = group('trips', 'shared', { kind: 'shared' }, ['lisbon'])

/** The groups of design §5: Max's money, then Food and Eating out, then Lisbon 2026. */
function grouped(): Partial<EngineSnapshot> {
  return {
    budgets: ['max', 'food', 'eating_out', 'lisbon'].map((b) => budget(b)),
    budgetVersions: [
      version('max', '2026-10-01', settings({ rule: tagRule('max') })),
      version('food', '2026-10-01', FOOD),
      version(
        'eating_out',
        '2026-10-01',
        settings({ rule: tagRule('Restaurants'), limit: EUR(200) }),
      ),
      version('lisbon', '2026-10-01', settings({ rule: tagRule('lisbon'), limit: EUR(1500) })),
    ],
    arrangements: [
      arrangementVersion('2026-01-01', { groups: [PERSONAL, HOUSEHOLD, TRIPS], ungrouped: [] }),
    ],
  }
}

const PAYDAY: Partial<EngineSnapshot> = {
  periods: [namedPeriod('payday')],
  periodVersions: [periodVersion('payday', '2020-01-01', payday(tagRule('Salary')))],
}

describe('the budget engine', () => {
  it('counts the shown period', () => {
    const r = compute({ ...food(), transactions: NOVEMBER })
    const shown = shownOf(r, 'food')
    expect(shown.spent.value).toBe(430)
    expect(shown.period).toEqual({
      start: '2026-11-01',
      end: '2026-11-30',
      cut_short: false,
      full_days: 30,
      estimated: false,
    })
    expect(view(r, 'food').rows.map((row) => row.amount.value)).toEqual([10000, 20000, 13000])
    expect(view(r, 'food').previous?.spent.value).toBe(50)
  })

  it('TZ-07.4 books later-dated rows for later', () => {
    const rows = [...NOVEMBER, spend('2026-11-20', 50, 'Food')]
    const on = shownOf(compute({ ...food(), transactions: rows }), 'food')
    expect([on.spent.value, on.booked.value, on.by_end.value]).toEqual([430, 50, 480])
    const off = compute({
      ...food(settings({ rule: tagRule('Food'), options: { ...OPTIONS, later_dated: false } })),
      transactions: rows,
    })
    expect([shownOf(off, 'food').booked.value, shownOf(off, 'food').by_end.value]).toEqual([0, 430])
    expect(view(off, 'food').rows).toHaveLength(3)
  })

  it('TZ-07.3 TZ-07.5 TZ-07.9 files a row by its counting date, at the rate of the day it happened', () => {
    const late = spend('2026-10-30', 40, 'Food', { date_override: noon('2026-11-02') })
    const accounted = compute({ ...food(), transactions: [late] })
    expect(shownOf(accounted, 'food').spent.value).toBe(40)
    expect(view(accounted, 'food').rows[0]).toMatchObject({
      counting_date: '2026-11-02',
      happened_on: '2026-10-30',
    })
    const happened = compute({
      ...food(settings({ rule: tagRule('Food'), options: { ...OPTIONS, date: 'happened' } })),
      transactions: [late],
    })
    expect(shownOf(happened, 'food').spent.value).toBe(0)
    expect(view(happened, 'food').previous?.spent.value).toBe(40)
  })

  it("counts a row whose two days' date options disagree by its accounted day's settings", () => {
    // Food counts by the day accounted in October and by the day it happened from November:
    // a row that happened on 30 Oct and is accounted for on 2 Nov is sent to the other day by
    // each. The accounted day's settings decide, on that day, as the policy places it.
    const byHappened = settings({
      rule: tagRule('Food'),
      options: { ...OPTIONS, date: 'happened' },
    })
    const late = spend('2026-10-30', 40, 'Food', { date_override: noon('2026-11-02') })
    const versions = [
      version('food', '2026-10-01', FOOD),
      version('food', '2026-11-01', byHappened),
    ]
    const r = compute({ budgets: [budget('food')], budgetVersions: versions, transactions: [late] })
    expect(shownOf(r, 'food').spent.value).toBe(40)
    expect(view(r, 'food').previous?.spent.value).toBe(0)
    expect(view(r, 'food').rows[0]).toMatchObject({ counting_date: '2026-11-02' })

    // Max's money switches the same way: the lunch stays in it, kept out of Food.
    const lunch = spend('2026-10-30', 12, 'Food', {
      tags: [id('max')],
      date_override: noon('2026-11-02'),
    })
    const byHappenedMax = settings({
      rule: tagRule('max'),
      options: { ...OPTIONS, date: 'happened' },
    })
    const g = compute({
      ...grouped(),
      budgetVersions: [
        version('max', '2026-10-01', settings({ rule: tagRule('max') })),
        version('max', '2026-11-01', byHappenedMax),
        version('food', '2026-10-01', FOOD),
      ],
      transactions: [lunch],
    })
    expect(placementOf(view(g, 'max'), lunch)).toMatchObject({ counted: true })
    expect(placementOf(view(g, 'food'), lunch)?.reason).toMatchObject({ kind: 'kept_out' })
  })

  it('places a part by the arrangement in effect on its accounted date', () => {
    // Max's money keeps out of the groups below only from 1 Nov (plan call 10).
    const lunch = spend('2026-10-30', 12, 'Food', {
      tags: [id('max')],
      date_override: noon('2026-11-02'),
    })
    const r = compute({
      ...grouped(),
      arrangements: [
        arrangementVersion('2026-01-01', { groups: [HOUSEHOLD, TRIPS], ungrouped: [id('max')] }),
        arrangementVersion('2026-11-01', { groups: [PERSONAL, HOUSEHOLD, TRIPS], ungrouped: [] }),
      ],
      transactions: [lunch],
    })
    expect(placementOf(view(r, 'food'), lunch)?.reason).toEqual({
      kind: 'kept_out',
      group_id: 'personal',
      by_budget_id: 'max',
    })
  })

  it('keeps out only what a budget counts on its own counting date', () => {
    // Max's money starts on 1 Nov and counts by the day a row happened: a lunch
    // on 30 Oct, accounted for on 2 Nov, is before its start, so it reaches Food.
    const lunch = spend('2026-10-30', 12, 'Food', {
      tags: [id('max')],
      date_override: noon('2026-11-02'),
    })
    const byHappened = settings({ rule: tagRule('max'), options: { ...OPTIONS, date: 'happened' } })
    const r = compute({
      ...grouped(),
      budgetVersions: [
        version('max', '2026-11-01', byHappened),
        version('food', '2026-10-01', FOOD),
      ],
      transactions: [lunch],
    })
    expect(placementOf(view(r, 'max'), lunch)).toBeUndefined()
    expect(placementOf(view(r, 'food'), lunch)).toEqual({
      budget_id: 'food',
      counted: true,
      reason: { kind: 'rule' },
    })
  })

  it('prorates a first period cut short, unless told not to', () => {
    const cut = shownOf(compute(food(FOOD, '2026-11-10')), 'food')
    expect(cut.period).toMatchObject({ start: '2026-11-10', cut_short: true, full_days: 30 })
    expect(cut.ledger.available).toBeCloseTo(490, 9)
    const whole = shownOf(
      compute(food(settings({ rule: tagRule('Food'), prorate_cut_short: false }), '2026-11-10')),
      'food',
    )
    expect(whole.ledger.available).toBe(700)
  })

  it('places by groups (§5)', () => {
    const dinner = spend('2026-11-03', 80, 'Restaurants', { journey_id: id('lisbon') })
    const lunch = spend('2026-11-04', 12, 'Food', { tags: [id('max')] })
    const r = compute({ ...grouped(), transactions: [dinner, lunch] })
    expect(
      ['food', 'eating_out', 'lisbon'].map((b) => placementOf(view(r, b), dinner)?.counted),
    ).toEqual([true, true, true])
    expect(view(r, 'food').also_counted_in.map((a) => [a.budget_id, a.total.value])).toEqual([
      ['eating_out', 80],
      ['lisbon', 80],
    ])
    expect(placementOf(view(r, 'food'), lunch)).toEqual({
      budget_id: 'food',
      counted: false,
      reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' },
    })
    expect(view(r, 'food').kept_out_by.map((k) => [k.group_id, k.total.value])).toEqual([
      ['personal', 12],
    ])
    expect(shownOf(r, 'food').spent.value).toBe(80)
    expect(shownOf(r, 'max').spent.value).toBe(12)
    expect(view(r, 'max').also_counted_in).toEqual([])
  })

  it('GAUGE-02.8 GAUGE-02.9 an income marked a refund rolls Food back and is no earnings; one marked earnings is no refund', () => {
    const groceryRefund = { ...earn('2026-11-06', 30, 'Groceries'), is_refund: false }
    const salaryBack = { ...earn('2026-11-07', 20, 'Salary'), is_refund: true }
    const plain = earn('2026-11-08', 10, 'Food')
    const r = compute({
      budgets: ['spending', 'pay'].map((b) => budget(b)),
      budgetVersions: [
        version('spending', '2026-10-01', settings()),
        version('pay', '2026-10-01', settings({ flow: 'income', limit_kind: 'at_least' })),
      ],
      transactions: [spend('2026-11-04', 100, 'Food'), groceryRefund, salaryBack, plain],
    })
    // Spending: 100 spent, minus the Salary marked a refund (20) and the plain Food income (10); the
    // Groceries income marked earnings counts nothing.
    expect(shownOf(r, 'spending').spent.value).toBe(70)
    // Income: the Groceries income marked earnings (30); neither the refund-marked salary nor the
    // plain Food income (a refund by its category).
    expect(shownOf(r, 'pay').spent.value).toBe(30)
  })

  it('GAUGE-03.1 GAUGE-03.5 a transfer with no category counts under "Any transaction", and not under a rule that names a category', () => {
    // MTKR-291 call 1 A: 300 moved into Savings with no category, 100 in the category Savings.
    const intoSavings = { account_id__to: id('savings') }
    const plain = spend('2026-11-05', 300, 'Savings', {
      ...intoSavings,
      categories: [{ ...part('Savings', 30000), category_id: null }],
    })
    const named = spend('2026-11-06', 100, 'Savings', intoSavings)
    const savingsBudget = (rule?: ReturnType<typeof tagRule>) =>
      settings({
        flow: 'transfers_in',
        into_accounts: [id('savings')],
        limit_kind: 'at_least',
        ...(rule ? { rule } : {}),
      })
    const r = compute({
      tags: [...TAGS, tag('Savings')],
      budgets: ['any', 'by_category'].map((b) => budget(b)),
      budgetVersions: [
        version('any', '2026-10-01', savingsBudget()),
        version('by_category', '2026-10-01', savingsBudget(tagRule('Savings'))),
      ],
      transactions: [plain, named],
    })
    expect(shownOf(r, 'any').spent.value).toBe(400)
    expect(placementOf(view(r, 'any'), plain)).toMatchObject({ counted: true })
    expect(shownOf(r, 'by_category').spent.value).toBe(100)
  })

  it('GAUGE-03.9 a transfer with no category is listed, not counted, under a rule that names a category', () => {
    const intoSavings = { account_id__to: id('savings') }
    const plain = spend('2026-11-05', 300, 'Savings', {
      ...intoSavings,
      categories: [{ ...part('Savings', 30000), category_id: null }],
    })
    const elsewhere = spend('2026-11-06', 80, 'Savings', {
      account_id__to: id('other'),
      categories: [{ ...part('Savings', 8000), category_id: null }],
    })
    const savingsBudget = (rule?: ReturnType<typeof tagRule>) =>
      settings({
        flow: 'transfers_in',
        into_accounts: [id('savings')],
        limit_kind: 'at_least',
        ...(rule ? { rule } : {}),
      })
    const input = {
      tags: [...TAGS, tag('Savings')],
      budgets: ['any', 'by_category'].map((b) => budget(b)),
      budgetVersions: [
        version('any', '2026-10-01', savingsBudget()),
        version('by_category', '2026-10-01', savingsBudget(tagRule('Savings'))),
      ],
      transactions: [plain, elsewhere],
    }
    const r = compute(input)
    // Listed with its own reason, in no total.
    expect(placementOf(view(r, 'by_category'), plain)).toEqual({
      budget_id: 'by_category',
      counted: false,
      reason: { kind: 'no_category' },
    })
    expect(view(r, 'by_category').rows.find((x) => x.transaction_id === plain.id)).toMatchObject({
      sign: 0,
      converted: 0,
    })
    expect(shownOf(r, 'by_category').spent.value).toBe(0)
    // A transfer that touches none of the budget's accounts is not listed.
    expect(placementOf(view(r, 'by_category'), elsewhere)).toBeUndefined()
    // "Any transaction" counts it, as before, and its row has no such reason.
    expect(placementOf(view(r, 'any'), plain)).toMatchObject({ counted: true, reason: { kind: 'rule' } })
    expect(shownOf(r, 'any').spent.value).toBe(300)
    // It is not stored among the budgets that matched it, and the counts of the other budget stay.
    expect(r.counts.get(plain.id)).toEqual({ counted: ['any'], not_counted: [] })
    const solo = compute({
      ...input,
      budgets: [budget('by_category')],
      budgetVersions: [version('by_category', '2026-10-01', savingsBudget(tagRule('Savings')))],
    })
    expect(solo.counts.get(plain.id)).toBeUndefined()
    // Forced in, it counts like any forced part.
    const forced = compute({
      ...input,
      overrides: [override('by_category', plain.id, 'in')],
    })
    expect(placementOf(view(forced, 'by_category'), plain)).toMatchObject({
      counted: true,
      reason: { kind: 'forced_in' },
    })
    expect(shownOf(forced, 'by_category').spent.value).toBe(300)
  })

  it('GAUGE-03.9 a rule that names no category, or only denies one, is not the reason a transfer with no category is left out', () => {
    const noCategory = (to: string, from: string, units: number) =>
      spend('2026-11-05', units, 'Savings', {
        account_id__from: id(from),
        account_id__to: id(to),
        categories: [{ ...part('Savings', units * 100), category_id: null }],
      })
    const bankToVacation = noCategory('vacation', 'bank', 300)
    const account = (a: string, negated = false) => ({
      type: 'account' as const,
      id: id(a),
      negated,
    })
    const vacation = (rule: RuleNode) =>
      settings({
        flow: 'transfers_in',
        into_accounts: [id('vacation')],
        limit_kind: 'at_least',
        rule,
      })
    const r = compute({
      tags: [...TAGS, tag('Savings'), tag('Fees')],
      budgets: ['by_account', 'by_tag', 'not_fees', 'not_fees_card'].map((b) => budget(b)),
      budgetVersions: [
        // Rules that name no category: the transfer is not matched, and no category is no reason.
        version('by_account', '2026-10-01', vacation(account('card'))),
        version('by_tag', '2026-10-01', vacation(tagRule('Savings'))),
        // A negated category holds for a part with no category, so the account is the real reason.
        version(
          'not_fees',
          '2026-10-01',
          vacation({ type: 'all', negated: false, children: [tagRule('Fees', true), account('card')] }),
        ),
        version(
          'not_fees_card',
          '2026-10-01',
          vacation({ type: 'all', negated: false, children: [tagRule('Fees', true), account('bank')] }),
        ),
      ],
      transactions: [bankToVacation],
    })
    expect(placementOf(view(r, 'by_account'), bankToVacation)).toBeUndefined()
    expect(placementOf(view(r, 'not_fees'), bankToVacation)).toBeUndefined()
    // The same rule that holds counts it.
    expect(placementOf(view(r, 'not_fees_card'), bankToVacation)).toMatchObject({ counted: true })
    // A category named in a positive condition is the reason (by_tag names the category Savings).
    expect(placementOf(view(r, 'by_tag'), bankToVacation)).toMatchObject({
      reason: { kind: 'no_category' },
    })
  })

  it('GAUGE-03.9 a transfer with no category out of the budget\'s accounts is listed, not counted, too', () => {
    const out = spend('2026-11-05', 120, 'Savings', {
      account_id__from: id('savings'),
      account_id__to: id('card'),
      categories: [{ ...part('Savings', 12000), category_id: null }],
    })
    const r = compute({
      tags: [...TAGS, tag('Savings')],
      budgets: [budget('by_category')],
      budgetVersions: [
        version(
          'by_category',
          '2026-10-01',
          settings({
            flow: 'transfers_in',
            into_accounts: [id('savings')],
            limit_kind: 'at_least',
            rule: tagRule('Savings'),
          }),
        ),
      ],
      transactions: [out],
    })
    expect(placementOf(view(r, 'by_category'), out)).toEqual({
      budget_id: 'by_category',
      counted: false,
      reason: { kind: 'no_category' },
    })
    expect(view(r, 'by_category').rows[0]).toMatchObject({ role: 'transfer_out', sign: 0 })
    expect(shownOf(r, 'by_category').spent.value).toBe(0)
    expect(r.counts.get(out.id)).toBeUndefined()
  })

  it("GAUGE-03.7 a refund into a savings budget's account counts back in the period it arrives", () => {
    // Trip fund saves into Savings: 200 moved in on 5 Oct, a 50 flight paid from Savings on 10 Oct.
    const intoSavings = { account_id__to: id('savings') }
    const movedIn = spend('2026-10-05', 200, 'Transfers', intoSavings)
    const flight = spend('2026-10-10', 50, 'Travel', { account_id__from: id('savings') })
    const refund = (day: string, units: number) =>
      spend(day, units, 'Travel', { account_id__from: null, ...intoSavings })
    /** October's and November's (the shown period's) saved amounts. */
    const tripFund = (refunds: Transaction[]) => {
      const r = compute({
        tags: [...TAGS, tag('Travel')],
        budgets: [budget('trip')],
        budgetVersions: [
          version(
            'trip',
            '2026-10-01',
            settings({
              flow: 'transfers_in',
              into_accounts: [id('savings')],
              limit_kind: 'at_least',
              limit: EUR(200),
            }),
          ),
        ],
        transactions: [movedIn, flight, ...refunds],
      })
      const october = view(r, 'trip').history.find((p) => p.period.start === '2026-10-01')!
      return [october.spent.value, shownOf(r, 'trip').spent.value]
    }
    expect(tripFund([])).toEqual([150, 0])
    // The whole flight refunded in October: back to 200.
    expect(tripFund([refund('2026-10-20', 50)])).toEqual([200, 0])
    // Refunded in November: November counts it, October stays 150; 200 over both.
    expect(tripFund([refund('2026-11-03', 50)])).toEqual([150, 50])
    // A partial refund of 20 in October.
    expect(tripFund([refund('2026-10-20', 20)])).toEqual([170, 0])
  })

  it('names in "also counted in" only the budgets that count an amount of the row', () => {
    // Ungrouped, every budget whose rule matches places the row: a spending budget over everything,
    // an income budget over salaries and one over everything.
    const r = compute({
      budgets: ['spending', 'pay', 'all_income'].map((b) => budget(b)),
      budgetVersions: [
        version('spending', '2026-10-01', settings()),
        version('pay', '2026-10-01', settings({ flow: 'income', rule: tagRule('Salary') })),
        version('all_income', '2026-10-01', settings({ flow: 'income' })),
      ],
      transactions: [earn('2026-11-03', 2000, 'Salary'), spend('2026-11-04', 30, 'Food')],
    })
    // The salary counts nothing in a spending budget, and the lunch nothing in an income one.
    expect(view(r, 'spending').also_counted_in).toEqual([])
    expect(view(r, 'pay').also_counted_in.map((a) => [a.budget_id, a.total.value])).toEqual([
      ['all_income', 2000],
    ])
    expect(view(r, 'all_income').also_counted_in.map((a) => [a.budget_id, a.total.value])).toEqual([
      ['pay', 2000],
    ])
  })

  it('does not name a budget that places a part but lists none of it (later rows off, after today)', () => {
    // The salary is dated after today (14 Nov). The spending budget over everything counts nothing of
    // an income and, with later rows off, does not list it either: the income budget names nobody.
    const r = compute({
      budgets: ['spending', 'pay'].map((b) => budget(b)),
      budgetVersions: [
        version('spending', '2026-10-01', settings({ options: { ...OPTIONS, later_dated: false } })),
        version('pay', '2026-10-01', settings({ flow: 'income', rule: tagRule('Salary') })),
      ],
      transactions: [earn('2026-11-20', 2000, 'Salary')],
    })
    expect(view(r, 'pay').rows).toHaveLength(1)
    expect(view(r, 'pay').also_counted_in).toEqual([])
  })

  it('lets a forced-out row reach the next group', () => {
    const lunch = spend('2026-11-04', 12, 'Food', { tags: [id('max')] })
    const r = compute({
      ...grouped(),
      transactions: [lunch],
      overrides: [override('max', lunch.id, 'out')],
    })
    expect(placementOf(view(r, 'max'), lunch)).toEqual({
      budget_id: 'max',
      counted: false,
      reason: { kind: 'forced_out' },
    })
    expect(placementOf(view(r, 'food'), lunch)).toEqual({
      budget_id: 'food',
      counted: true,
      reason: { kind: 'rule' },
    })
    expect(view(r, 'food').kept_out_by).toEqual([])
    expect([shownOf(r, 'max').spent.value, shownOf(r, 'food').spent.value]).toEqual([0, 12])
  })

  it('counts each part a forced-in transaction can count, and no transfer', () => {
    const groceries = spend('2026-11-04', 25, 'Groceries')
    const transfer = spend('2026-11-05', 300, 'Groceries', { account_id__to: id('savings') })
    const r = compute({
      budgets: [budget('food'), budget('savings')],
      budgetVersions: [
        version('food', '2026-10-01', FOOD),
        version(
          'savings',
          '2026-10-01',
          settings({
            flow: 'transfers_in',
            into_accounts: [id('savings')],
            limit_kind: 'at_least',
          }),
        ),
      ],
      // Food keeps what it counts out of every group below.
      arrangements: [
        arrangementVersion('2026-01-01', {
          groups: [group('household', 'shared', { kind: 'keep_out_all' }, ['food'])],
          ungrouped: [id('savings')],
        }),
      ],
      transactions: [groceries, transfer],
      overrides: [override('food', groceries.id, 'in'), override('food', transfer.id, 'in')],
    })
    expect(placementOf(view(r, 'food'), groceries)).toEqual({
      budget_id: 'food',
      counted: true,
      reason: { kind: 'forced_in' },
    })
    expect(placementOf(view(r, 'food'), transfer)).toBeUndefined()
    expect(shownOf(r, 'food').spent.value).toBe(25)
    // Food counts nothing of the transfer, so it keeps nothing of it out of Savings.
    expect(placementOf(view(r, 'savings'), transfer)?.reason).toEqual({ kind: 'rule' })
    expect(shownOf(r, 'savings').spent.value).toBe(300)
  })

  it('gives a group total only when its budgets share a period', () => {
    const household = (
      eatingOut: BudgetSettings,
      over: Partial<EngineSnapshot> = {},
    ): Partial<EngineSnapshot> => ({
      budgets: [budget('food'), budget('eating_out')],
      budgetVersions: [
        version('food', '2026-10-01', FOOD),
        version('eating_out', '2026-10-01', eatingOut),
      ],
      arrangements: [arrangementVersion('2026-01-01', { groups: [HOUSEHOLD], ungrouped: [] })],
      transactions: [spend('2026-11-03', 40, 'Restaurants')],
      ...over,
    })
    const totalOf = (over: Partial<EngineSnapshot>) =>
      compute(over).group_totals.get(id('household'))
    const monthly = settings({ rule: tagRule('Restaurants'), limit: EUR(200) })
    expect(totalOf(household(monthly))?.value).toBe(40)
    const weekly = settings({ rule: tagRule('Restaurants'), limit: EUR(50), period_id: id('week') })
    expect(totalOf(household(weekly))).toBeNull()
    // Weeks cut at the month's end end with November on 30 Nov, yet are another period.
    const cutWeeks = settings({ rule: tagRule('Restaurants'), period_id: id('cut_weeks') })
    const withCutWeeks = household(cutWeeks, {
      periods: [namedPeriod('month'), namedPeriod('cut_weeks')],
      periodVersions: [
        periodVersion('month', '2020-01-01', CALENDAR_MONTH),
        periodVersion('cut_weeks', '2020-01-01', { ...CALENDAR_WEEK, cut_at_month_end: true }),
      ],
      shownDate: '2026-11-30',
    })
    expect(shownOf(compute(withCutWeeks), 'eating_out').period.end).toBe('2026-11-30')
    expect(totalOf(withCutWeeks)).toBeNull()
    // Eating out's own start on 20 Nov ends its period on the 19th: no longer November's.
    const ownStart = household(monthly, {
      periodStarts: [periodStart('month', 'eating_out', '2026-11-20')],
    })
    expect(shownOf(compute(ownStart), 'eating_out').period.end).toBe('2026-11-19')
    expect(totalOf(ownStart)).toBeNull()
  })

  describe('GAUGE-12.1 a group total needs a shared named period', () => {
    /** The budgets `members` in one shared group, each from 1 Oct, with a dinner in Lisbon and Porto. */
    const totalOf = (members: [string, BudgetSettings][]) =>
      compute({
        tags: [...TAGS, tag('porto', { kind: 'journey' })],
        budgets: members.map(([b]) => budget(b)),
        budgetVersions: members.map(([b, s]) => version(b, '2026-10-01', s)),
        arrangements: [
          arrangementVersion('2026-01-01', {
            groups: [
              group(
                'trips',
                'shared',
                { kind: 'shared' },
                members.map(([b]) => b),
              ),
            ],
            ungrouped: [],
          }),
        ],
        transactions: [
          spend('2026-11-03', 40, 'Restaurants', { journey_id: id('lisbon') }),
          spend('2026-11-04', 25, 'Restaurants', { journey_id: id('porto') }),
        ],
      }).group_totals.get(id('trips'))

    it('GAUGE-12.1 two budgets with no named period get no group total', () => {
      // Two journeys, each budget with no period: both open-ended, alike in all else.
      const trip = (journey: string) =>
        settings({ rule: tagRule(journey), limit: EUR(1500), period_id: null })
      expect(
        totalOf([
          ['lisbon', trip('lisbon')],
          ['porto', trip('porto')],
        ]),
      ).toBeNull()
    })

    it('GAUGE-12.1 a named-period budget and one with none in the same group get no total', () => {
      const monthly = settings({ rule: tagRule('lisbon'), limit: EUR(1500) })
      const none = settings({ rule: tagRule('porto'), limit: EUR(1500), period_id: null })
      expect(
        totalOf([
          ['lisbon', monthly],
          ['porto', none],
        ]),
      ).toBeNull()
      expect(
        totalOf([
          ['porto', none],
          ['lisbon', monthly],
        ]),
      ).toBeNull()
    })

    it('GAUGE-12.1 two Calendar-month budgets still get one', () => {
      const monthly = (journey: string) => settings({ rule: tagRule(journey), limit: EUR(1500) })
      expect(
        totalOf([
          ['lisbon', monthly('lisbon')],
          ['porto', monthly('porto')],
        ])?.value,
      ).toBe(65)
    })
  })

  it('adds up a group only like with like: one flow and limit kind, two budgets or more, no envelope', () => {
    const monthly = settings({ rule: tagRule('Restaurants'), limit: EUR(200) })
    const envelope = settings({ flow: 'nothing', limit: null, period_id: null, pace: 'off' })
    const totalOf = (members: [string, BudgetSettings][]) =>
      compute({
        budgets: members.map(([b]) => budget(b)),
        budgetVersions: members.map(([b, s]) => version(b, '2026-10-01', s)),
        arrangements: [
          arrangementVersion('2026-01-01', {
            groups: [
              group(
                'household',
                'shared',
                { kind: 'shared' },
                members.map(([b]) => b),
              ),
            ],
            ungrouped: [],
          }),
        ],
        transactions: [spend('2026-11-03', 40, 'Restaurants')],
      }).group_totals.get(id('household'))

    expect(
      totalOf([
        ['food', FOOD],
        ['eating_out', monthly],
      ])?.value,
    ).toBe(40)
    // An envelope counts nothing: it takes no part, so it neither adds nor stops a total.
    expect(
      totalOf([
        ['food', FOOD],
        ['eating_out', monthly],
        ['fund', envelope],
      ])?.value,
    ).toBe(40)
    // Income beside savings, both "at least": no total; nor "at least" beside "at most".
    const income = settings({ flow: 'income', limit_kind: 'at_least', rule: tagRule('Salary') })
    const savings = settings({ flow: 'transfers_in', limit_kind: 'at_least', limit: EUR(500) })
    expect(
      totalOf([
        ['income', income],
        ['savings', savings],
      ]),
    ).toBeNull()
    expect(
      totalOf([
        ['food', FOOD],
        ['income', income],
      ]),
    ).toBeNull()
    const atLeast = { ...monthly, limit_kind: 'at_least' as const }
    expect(
      totalOf([
        ['food', FOOD],
        ['eating_out', atLeast],
      ]),
    ).toBeNull()
    // One budget that counts would only repeat its row.
    expect(totalOf([['food', FOOD]])).toBeNull()
    expect(
      totalOf([
        ['food', FOOD],
        ['fund', envelope],
      ]),
    ).toBeNull()
    expect(totalOf([['fund', envelope]])).toBeNull()
  })

  it('carries the pile from the start', () => {
    const r = compute({
      ...food(settings({ rule: tagRule('Food'), carry_over: { ...DROP, leftover: OWN } })),
      transactions: [spend('2026-10-15', 600, 'Food')],
    })
    expect(view(r, 'food').previous?.by_end.value).toBe(600)
    expect(shownOf(r, 'food').ledger.pile_at_start).toBe(100)
    expect(shownOf(r, 'food').ledger.available).toBe(800)
  })

  describe('an envelope with no period', () => {
    const FUND = settings({
      flow: 'nothing',
      rule: ANY_TRANSACTION,
      limit: null,
      period_id: null,
      pace: 'off',
    })
    /** Food sends its leftover to the fund; October's lands on 1 Nov, November's on 1 Dec, December's on 1 Jan. */
    const feeding = (fund: BudgetSettings = FUND): Partial<EngineSnapshot> => ({
      budgets: [budget('fund'), budget('food')],
      budgetVersions: [
        version('fund', '2026-10-01', fund),
        version(
          'food',
          '2026-10-01',
          settings({
            rule: tagRule('Food'),
            carry_over: { ...DROP, leftover: { to: 'budget', budget_id: id('fund') } },
          }),
        ),
      ],
      transactions: NOVEMBER, // October 50, November 430 (both under 700)
    })

    it('holds only what landed by the date shown, a later date projecting up to it', () => {
      const held = (shownDate: string) => shownOf(compute({ ...feeding(), shownDate }), 'fund')
      // Today: October's leftover (650) only; November's lands 1 Dec, December's 1 Jan.
      expect(held('2026-11-14').ledger).toMatchObject({ carried_in: 650, available: 650 })
      expect(held('2026-12-14').ledger).toMatchObject({ carried_in: 920, available: 920 })
      expect(held('2027-01-14').ledger).toMatchObject({ carried_in: 1620, available: 1620 })
      // Before October's lands: nothing yet.
      expect(held('2026-10-20').ledger).toMatchObject({ carried_in: 0, available: 0 })
    })

    it('names a missing rate only for a carry landed by the date shown', () => {
      const gel = settings({ ...FUND, currency: 'GEL' })
      const shown = (shownDate: string) =>
        shownOf(compute({ ...feeding(gel), transactions: [], shownDate }), 'fund')
      // October's leftover (700 EUR) lands on 1 Nov with no EUR → GEL rate.
      expect(shown('2026-10-20').available_missing_rates).toEqual([])
      expect(shown('2026-11-14').available_missing_rates).toEqual(['EUR'])
    })
  })

  it('lands moves from later periods (Spread) and drops one before the start', () => {
    const r = compute({
      ...food(),
      moves: [
        move('december', 150, ['food', '2026-12-15'], ['food', '2026-11-15']),
        move('january', 150, ['food', '2027-01-15'], ['food', '2026-11-15']),
        move('too-early', 20, null, ['food', '2026-09-15']),
      ],
    })
    expect(shownOf(r, 'food').ledger).toMatchObject({ moves_in: 300, available: 1000 })
    expect(r.dropped_moves).toEqual(['too-early'])
  })

  it('starts payday periods on salary days', () => {
    const r = compute({
      ...PAYDAY,
      ...food(settings({ rule: tagRule('Food'), period_id: id('payday') })),
      transactions: [earn('2026-10-23', 3000, 'Salary')],
    })
    expect(shownOf(r, 'food').period).toMatchObject({
      start: '2026-10-23',
      end: '2026-11-24',
      estimated: true,
    })
  })

  it('keeps a spread over payday months in its period when the next salary comes late', () => {
    // 20 Nov: a 500 € sofa against 200 € a payday month, spread 200 / 150 / 150 as
    // store.spread writes it, the later periods named by moveDayIn. The salary comes
    // on Fri 27 Nov, two days after the expected 25 Nov.
    const home = settings({ rule: tagRule('Food'), period_id: id('payday'), limit: EUR(200) })
    const sofa = spend('2026-11-20', 500, 'Food')
    const at = (today: string, salaries: string[], moves: BudgetMove[] = []) =>
      snapshot({
        tags: TAGS,
        ...PAYDAY,
        budgets: [budget('home')],
        budgetVersions: [version('home', '2026-01-01', home)],
        transactions: [...salaries.map((d) => earn(d, 3000, 'Salary')), sofa],
        moves,
        today,
        shownDate: today,
      })
    const before = at('2026-11-20', ['2026-10-23'])
    const ranges = periodsOf(before, id('home'), '2026-11-20', '2027-01-20')
    expect(ranges.map((r) => r.start)).toEqual(['2026-10-23', '2026-11-25', '2026-12-25'])
    const written = spreadMoves({
      budget_id: id('home'),
      transaction_id: sofa.id,
      period_days: ['2026-11-20', ...ranges.slice(1).map((r) => moveDayIn(r, '2026-11-20'))],
      amounts: [200, 150, 150],
      currency: 'EUR',
      scale: 2,
      made_on: '2026-11-20',
      description: 'Sofa',
    })
    const moves = written.map((m, i) => ({ ...move(`spread-${i}`, 0, null, null), ...m }))
    const late = {
      ...at('2026-11-27', ['2026-10-23', '2026-11-27'], moves),
      shownDate: '2026-11-20',
    }
    const november = createBudgetEngine().compute(late).budgets.get(id('home'))!.shown!
    expect(november.period).toMatchObject({ start: '2026-10-23', end: '2026-11-26' })
    expect(november.ledger).toMatchObject({ moves_in: 300, moves_out: 0, available: 500 })
    expect(november.ledger.result).toBe(0)
  })

  // Plan call 47: a settings version applies from the budget's period start
  // nearest to its day; on a tie, the later start. A change saved "from the
  // next period" while the next payday was estimated for 25 Nov carries 25 Nov
  // as its day, and follows the salary whichever side of it the salary comes.
  describe('a settings change saved for an estimated payday', () => {
    const PAYDAY_FOOD = settings({ rule: tagRule('Food'), period_id: id('payday') })
    const limited = (units: number) => ({ ...PAYDAY_FOOD, limit: EUR(units) })
    const at = (
      salary: string,
      today: string,
      versions = [
        version('food', '2026-10-01', PAYDAY_FOOD),
        version('food', '2026-11-25', limited(800)),
      ],
    ) =>
      compute({
        ...PAYDAY,
        budgets: [budget('food')],
        budgetVersions: versions,
        transactions: [earn('2026-10-23', 3000, 'Salary'), earn(salary, 3000, 'Salary')],
        today,
        shownDate: today,
      })

    it('applies from the period the early salary starts, and cuts no period', () => {
      const v = view(at('2026-11-23', '2026-11-24'), 'food')
      expect(v.shown?.period).toMatchObject({ start: '2026-11-23', cut_short: false })
      expect(v.shown?.settings.limit).toEqual(EUR(800))
      expect(v.previous?.period).toMatchObject({ start: '2026-10-23', end: '2026-11-22' })
      expect(v.previous?.settings.limit).toEqual(EUR(700))
    })

    it('applies from the period the late salary starts, leaving the running one as it was', () => {
      const v = view(at('2026-11-27', '2026-11-28'), 'food')
      expect(v.previous?.period).toMatchObject({ start: '2026-10-23', end: '2026-11-26' })
      expect(v.previous?.settings.limit).toEqual(EUR(700))
      expect(v.shown?.period).toMatchObject({ start: '2026-11-27', cut_short: false })
      expect(v.shown?.settings.limit).toEqual(EUR(800))
    })

    it('keeps "this period only" in its period when the salary comes late', () => {
      // Saved while Oct 23 – Nov 24 (estimated) ran: 900 from its start, 700 again from Nov 25.
      const thisOnly = [
        version('food', '2026-10-01', PAYDAY_FOOD),
        version('food', '2026-10-23', limited(900)),
        version('food', '2026-11-25', limited(700)),
      ]
      const v = view(at('2026-11-27', '2026-11-28', thisOnly), 'food')
      expect(v.previous?.period).toMatchObject({ start: '2026-10-23', end: '2026-11-26' })
      expect(v.previous?.settings.limit).toEqual(EUR(900))
      expect(v.shown?.settings.limit).toEqual(EUR(700))
    })
  })

  // Final review L2: an archive, unarchive or switch saved for "the next period" while the
  // payday was estimated (25 Nov) names that period: it follows the salary, early or late.
  // One dated on another day (stop today) stays on it, and so does one on the payday that was
  // not saved as a period's start (Task 0b: only a version marked `follows` follows).
  // Probe B of the final review.
  describe('a span change saved for an estimated payday', () => {
    const PAYDAY_FOOD = settings({ rule: tagRule('Food'), period_id: id('payday') })
    const WEEKLY_FOOD = settings({ rule: tagRule('Food'), period_id: id('week') })
    const at = (salary: string | null, today: string, versions: BudgetVersion[]) =>
      compute({
        periods: [namedPeriod('payday'), namedPeriod('week')],
        periodVersions: [
          periodVersion('payday', '2020-01-01', payday(tagRule('Salary'))),
          periodVersion('week', '2020-01-01', CALENDAR_WEEK),
        ],
        budgets: [budget('food')],
        budgetVersions: versions,
        transactions: [
          earn('2026-10-23', 3000, 'Salary'),
          ...(salary === null ? [] : [earn(salary, 3000, 'Salary')]),
          spend('2026-11-23', 120, 'Food'),
        ],
        today,
        shownDate: today,
      })
    /** Archived on 20 Nov, "count this period and stop at the next". */
    const stopNext = [
      version('food', '2026-10-01', PAYDAY_FOOD),
      version('food', '2026-11-25', null, true),
    ]

    it('"stop at the next period" stops where an early salary starts it', () => {
      const v = view(at('2026-11-23', '2026-11-24', stopNext), 'food')
      expect(v.shown).toBeNull()
      expect(v.previous?.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-22',
        cut_short: false,
      })
    })

    it('"stop at the next period" counts the running period to a late salary', () => {
      const v = view(at('2026-11-27', '2026-11-28', stopNext), 'food')
      expect(v.shown).toBeNull()
      expect(v.previous?.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-26',
        cut_short: false,
      })
      // While the salary is awaited, the running period runs on.
      const waiting = view(at(null, '2026-11-26', stopNext), 'food')
      expect(waiting.shown?.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-26',
        cut_short: false,
      })
    })

    it('"start at the next period" starts on an early salary, with a whole period', () => {
      const unarchived = [
        version('food', '2026-09-01', PAYDAY_FOOD),
        version('food', '2026-10-23', null),
        version('food', '2026-11-25', PAYDAY_FOOD, true),
      ]
      const v = view(at('2026-11-23', '2026-11-24', unarchived), 'food')
      expect(v.shown?.period).toMatchObject({ start: '2026-11-23', cut_short: false })
      expect(v.shown?.spent.value).toBe(120)
    })

    it('a switch "from the next period" switches on an early salary', () => {
      const switched = [
        version('food', '2026-10-01', PAYDAY_FOOD),
        version('food', '2026-11-25', WEEKLY_FOOD, true),
      ]
      const v = view(at('2026-11-23', '2026-11-24', switched), 'food')
      expect(v.previous?.period).toMatchObject({ start: '2026-10-23', end: '2026-11-22' })
      // Mon 23 Nov starts a whole calendar week.
      expect(v.shown?.period).toMatchObject({
        start: '2026-11-23',
        end: '2026-11-29',
        cut_short: false,
      })
      expect(v.shown?.settings.period_id).toBe('week')
    })

    it('a page order saved "from the next period" of a payday month follows its salary', () => {
      // Max's money keeps out of the groups below from the next payday month, saved on 20 Nov
      // for 25 Nov against the payday month (the reorder's reference period).
      const lunch = spend('2026-11-24', 12, 'Food', { tags: [id('max')] })
      const arranged = (periodId: string | null) =>
        compute({
          ...grouped(),
          periods: [namedPeriod('payday'), namedPeriod('month')],
          periodVersions: [
            periodVersion('payday', '2020-01-01', payday(tagRule('Salary'))),
            periodVersion('month', '2020-01-01', CALENDAR_MONTH),
          ],
          arrangements: [
            arrangementVersion('2026-01-01', {
              groups: [HOUSEHOLD, TRIPS],
              ungrouped: [id('max')],
            }),
            arrangementVersion(
              '2026-11-25',
              { groups: [PERSONAL, HOUSEHOLD, TRIPS], ungrouped: [] },
              periodId,
            ),
          ],
          transactions: [
            earn('2026-10-23', 3000, 'Salary'),
            earn('2026-11-23', 3000, 'Salary'),
            lunch,
          ],
          today: '2026-11-24',
          shownDate: '2026-11-24',
        })
      // The salary came early, on 23 Nov: the new order applies from then.
      expect(placementOf(view(arranged('payday'), 'food'), lunch)?.reason).toMatchObject({
        kind: 'kept_out',
      })
      // Saved for the day itself, it waits for 25 Nov.
      expect(placementOf(view(arranged(null), 'food'), lunch)?.reason).toEqual({ kind: 'rule' })
    })

    it('"stop today" stays on its day', () => {
      const stopToday = [
        version('food', '2026-10-01', PAYDAY_FOOD),
        version('food', '2026-11-21', null),
      ]
      const v = view(at('2026-11-23', '2026-11-24', stopToday), 'food')
      expect(v.previous?.period).toMatchObject({
        start: '2026-10-23',
        end: '2026-11-20',
        cut_short: true,
      })
    })

    it('"stop today" on the eve of the payday stays on its day after an early salary', () => {
      // Stopped on 24 Nov: the archive is dated on the expected payday, 25 Nov, unmarked.
      const stopToday = [
        version('food', '2026-10-01', PAYDAY_FOOD),
        version('food', '2026-11-25', null),
      ]
      const v = view(at('2026-11-23', '2026-11-24', stopToday), 'food')
      expect(v.shown?.period).toMatchObject({
        start: '2026-11-23',
        end: '2026-11-24',
        cut_short: true,
      })
      expect(v.shown?.spent.value).toBe(120)
    })
  })

  it('applies a settings change from the nearest period start, the later one on a tie', () => {
    const changedOn = (day: string, shownDate: string) =>
      shownOf(
        compute({
          budgets: [budget('food')],
          budgetVersions: [
            version('food', '2026-10-01', FOOD),
            version('food', day, settings({ rule: tagRule('Food'), limit: EUR(800) })),
          ],
          shownDate,
        }),
        'food',
      ).settings.limit
    // 16 Nov is 15 days after 1 Nov and 15 days before 1 Dec: December's.
    expect(changedOn('2026-11-16', '2026-11-14')).toEqual(EUR(700))
    expect(changedOn('2026-11-16', '2026-12-05')).toEqual(EUR(800))
    // 15 Nov is nearer 1 Nov: November's.
    expect(changedOn('2026-11-15', '2026-11-14')).toEqual(EUR(800))
  })

  it('applies a settings change whose nearest start is past its stretch nowhere', () => {
    // A change from 20 Nov is nearer 1 Dec (11 days) than 1 Nov (19 days), and
    // Food's stretch on calendar months ends on 1 Dec: November keeps 700.
    const food800 = settings({ rule: tagRule('Food'), limit: EUR(800) })
    const until = (end: BudgetVersion) =>
      compute({
        budgets: [budget('food')],
        budgetVersions: [
          version('food', '2026-10-01', FOOD),
          version('food', '2026-11-20', food800),
          end,
        ],
      })
    // Archived from 1 Dec: nothing counts from then on.
    expect(shownOf(until(version('food', '2026-12-01', null)), 'food').settings.limit).toEqual(
      EUR(700),
    )
    // Switched to calendar weeks from 1 Dec: the switch's version, saved for a later day, wins then.
    const weekly = version(
      'food',
      '2026-12-01',
      settings({ rule: tagRule('Food'), period_id: id('week'), limit: EUR(150) }),
    )
    expect(shownOf(until(weekly), 'food').settings.limit).toEqual(EUR(700))
  })

  it("leaves a change that applies nowhere out of an archived budget's rule as written", () => {
    // Eating out's rule turns to Groceries from 20 Nov, nearest its archive on
    // 1 Dec: the change never applied, so a rule naming Eating out still means
    // Restaurants in December.
    const r = compute({
      budgets: [budget('eating_out'), budget('dining')],
      budgetVersions: [
        version('eating_out', '2026-10-01', settings({ rule: tagRule('Restaurants') })),
        version('eating_out', '2026-11-20', settings({ rule: tagRule('Groceries') })),
        version('eating_out', '2026-12-01', null),
        version('dining', '2026-10-01', settings({ rule: budgetRule('eating_out') })),
      ],
      transactions: [spend('2026-12-03', 30, 'Restaurants'), spend('2026-12-04', 20, 'Groceries')],
      shownDate: '2026-12-10',
      today: '2026-12-10',
    })
    expect(shownOf(r, 'dining').spent.value).toBe(30)
  })

  it("applies a settings change in a one-off period's gap from the period before it", () => {
    // A journey's one period (20 Oct – 5 Nov): a change from 4 Nov is nearer the
    // day after it, but the journey starts no period there, so it applies from its start.
    const trip = compute({
      periods: [namedPeriod('trip')],
      periodVersions: [
        periodVersion('trip', '2020-01-01', { kind: 'journey', journey_id: id('lisbon') }),
      ],
      journeyDates: new Map([[id('lisbon'), { start: '2026-10-20', end: '2026-11-05' }]]),
      budgets: [budget('lisbon')],
      budgetVersions: [
        version(
          'lisbon',
          '2026-10-01',
          settings({ rule: tagRule('lisbon'), period_id: id('trip') }),
        ),
        version(
          'lisbon',
          '2026-11-04',
          settings({ rule: tagRule('lisbon'), period_id: id('trip'), limit: EUR(900) }),
        ),
      ],
      shownDate: '2026-11-01',
    })
    expect(shownOf(trip, 'lisbon').settings.limit).toEqual(EUR(900))
  })

  // UX fixes task file §6 and plan Review Focus 1: a restarted period never swallows a
  // scheduled change, and a "this period only" limit keeps applying to the days it covered.
  describe('a manual start keeps a this-period-only limit on its days', () => {
    /** Work money: 250 for November only, 150 again from 1 Dec, saved as the next period's start. */
    const WORK = settings({ rule: tagRule('Food'), limit: EUR(150) })
    const NOVEMBER_ONLY = [
      version('work', '2026-10-01', WORK),
      version('work', '2026-11-01', { ...WORK, limit: EUR(250) }, true),
      version('work', '2026-12-01', WORK, true),
    ]
    /** Started on 18 Nov for Work money only: each shown day's period and its limit. */
    const restarted = (runs: StartRuns, days: string[]) =>
      days.map((day) => {
        const shown = shownOf(
          compute({
            budgets: [budget('work')],
            budgetVersions: NOVEMBER_ONLY,
            periodStarts: [periodStart('month', 'work', '2026-11-18', runs)],
            shownDate: day,
          }),
          'work',
        )
        const limit = Math.round(shown.ledger.available * 100) / 100
        return [shown.period.start, shown.period.end, shown.period.cut_short, limit]
      })

    it("to the period's end: both pieces of November prorated, then December's own", () =>
      expect(restarted('to_period_end', ['2026-11-10', '2026-11-20', '2026-12-10'])).toEqual([
        ['2026-11-01', '2026-11-17', true, 141.67],
        ['2026-11-18', '2026-11-30', true, 108.33],
        ['2026-12-01', '2026-12-31', false, 150],
      ]))

    // Plan call 38a: the restarted period takes the settings in effect on its first day for its
    // whole length; the change saved for 1 Dec applies from the period after it.
    it('one full period: 250 for all of it, then 150 from the period after, prorated', () =>
      expect(
        restarted('one_period', ['2026-11-10', '2026-12-10', '2026-12-20', '2027-01-10']),
      ).toEqual([
        ['2026-11-01', '2026-11-17', true, 141.67],
        ['2026-11-18', '2026-12-17', false, 250],
        ['2026-12-18', '2026-12-31', true, 67.74],
        ['2027-01-01', '2027-01-31', false, 150],
      ]))
  })

  // Pre-flight 1.5, plan call 61: what is saved for "the next period" follows the start of the
  // period it names, never a manual start before it. Under "one full period" the next period
  // after the restart starts on 18 Dec: 1 Dec is no period's start any more.
  describe('one full period never pulls a change saved for the next period onto the restart', () => {
    const ONE_FULL = [periodStart('month', 'food', '2026-11-18', 'one_period')]
    /** A calendar month from the 15th: the definition saved "from the next period". */
    const FIFTEENTH: PeriodDefinition = {
      kind: 'months',
      every: 1,
      day: 15,
      anchor: '2020-01',
      weekend_shift: 'none',
      weekend: [6, 7],
      salary: null,
    }
    const periods = (over: Partial<EngineSnapshot>) => {
      const s = snapshot({ tags: TAGS, ...food(), ...over })
      return periodsOf(s, id('food'), '2026-11-01', '2027-01-31')
    }
    const range = (start: string, end: string, cut_short: boolean, full_days: number) => ({
      start,
      end,
      cut_short,
      full_days,
      estimated: false,
    })

    it('"count this period and stop at the next" keeps to the period after the restart', () => {
      const stopNext = [
        version('food', '2026-10-01', FOOD),
        version('food', '2026-12-01', null, true),
      ]
      expect(periods({ budgetVersions: stopNext, periodStarts: ONE_FULL })).toEqual([
        range('2026-11-01', '2026-11-17', true, 30),
        range('2026-11-18', '2026-12-17', false, 30),
      ])
      // Running to the period's end, 1 Dec stays a period start, and the stop with it.
      const toEnd = [periodStart('month', 'food', '2026-11-18')]
      const ends = periods({ budgetVersions: stopNext, periodStarts: toEnd }).map((p) => p.end)
      expect(ends).toEqual(['2026-11-17', '2026-11-30'])
    })

    // E5 review I1: what an edit writes back keeps the day saved, so it lands anew when the
    // starts change (a second restart, an Undo) instead of staying on the 18th.
    it('written back, each keeps its 1 Dec day', () => {
      const written = (budgetVersions: BudgetVersion[]) => {
        const s = snapshot({ tags: TAGS, ...food(), budgetVersions, periodStarts: ONE_FULL })
        return effectiveVersions(s, id('food')).map((v) => [v.from, v.follows])
      }
      const was = version('food', '2026-10-01', FOOD)
      expect(written([was, version('food', '2026-12-01', null, true)])).toEqual([
        ['2026-10-01', false],
        ['2026-12-01', true],
      ])
      const limited = { ...FOOD, limit: EUR(150) }
      expect(written([was, version('food', '2026-12-01', limited, true)])).toEqual([
        ['2026-10-01', false],
        ['2026-12-01', true],
      ])
      const redefined = snapshot({
        periodVersions: [
          periodVersion('month', '2020-01-01', CALENDAR_MONTH),
          periodVersion('month', '2026-12-01', FIFTEENTH, true),
        ],
        periodStarts: [periodStart('month', null, '2026-11-18', 'one_period')],
      })
      expect(definitionsAsApplied(redefined, id('month')).map((v) => [v.from, v.follows])).toEqual([
        ['2020-01-01', false],
        ['2026-12-01', true],
      ])
    })

    it('a definition saved "from the next period" starts after the restart', () => {
      const periodVersions = [
        periodVersion('month', '2020-01-01', CALENDAR_MONTH),
        periodVersion('month', '2026-12-01', FIFTEENTH, true),
      ]
      expect(periods({ periodVersions, periodStarts: ONE_FULL })).toEqual([
        range('2026-11-01', '2026-11-17', true, 30),
        range('2026-11-18', '2026-12-17', false, 30),
        // From the 18th to the new definition's next start, cut short against 15 Dec – 14 Jan.
        range('2026-12-18', '2027-01-14', true, 31),
        range('2027-01-15', '2027-02-14', false, 31),
      ])
    })

    // Coordinator's ruling, 18 Nov: a settings change on a day that is no start of its own goes
    // by the nearest-start rule (call 47), restart or not.
    it('a settings change dated inside the full period lands on the nearer start', () => {
      const limitOn = (day: string, shownDate: string) => {
        const budgetVersions = [
          version('food', '2026-10-01', FOOD),
          version('food', day, { ...FOOD, limit: EUR(400) }),
        ]
        const r = compute({ ...food(), budgetVersions, periodStarts: ONE_FULL, shownDate })
        return shownOf(r, 'food').settings.limit
      }
      // 2 Dec: 14 days after the restart, 16 before 18 Dec.
      expect(limitOn('2026-12-02', '2026-11-20')).toEqual(EUR(400))
      // 10 Dec: 22 days after it, 8 before 18 Dec.
      expect(limitOn('2026-12-10', '2026-11-20')).toEqual(EUR(700))
      expect(limitOn('2026-12-10', '2026-12-20')).toEqual(EUR(400))
    })

    // E5 review M2: the other followers of a period's start, under one full period.
    const WHOLE = [periodStart('month', null, '2026-11-18', 'one_period')]

    it('an unarchive saved "from the next period" starts after the restart', () => {
      // Archived since 1 Oct, back "from the next period" as saved on 14 Nov: 1 Dec.
      const unarchived = [
        version('food', '2026-09-01', FOOD),
        version('food', '2026-10-01', null),
        version('food', '2026-12-01', FOOD, true),
      ]
      expect(periods({ budgetVersions: unarchived, periodStarts: WHOLE })).toEqual([
        range('2026-12-18', '2026-12-31', true, 31),
        range('2027-01-01', '2027-01-31', false, 31),
      ])
    })

    it('a switch saved "from the next period" switches after the restart', () => {
      const switched = [
        version('food', '2026-10-01', FOOD),
        version('food', '2026-12-01', { ...FOOD, period_id: id('week') }, true),
      ]
      expect(periods({ budgetVersions: switched, periodStarts: WHOLE }).slice(0, 4)).toEqual([
        range('2026-11-01', '2026-11-17', true, 30),
        range('2026-11-18', '2026-12-17', false, 30),
        // Friday 18 Dec, in the calendar week 14–20 Dec: cut short.
        range('2026-12-18', '2026-12-20', true, 7),
        range('2026-12-21', '2026-12-27', false, 7),
      ])
    })

    it('a page order saved "from the next period" follows a restart of the whole period only', () => {
      const order = (ids: string[]): Arrangement => ({ groups: [], ungrouped: ids.map(id) })
      const arrangements = [
        arrangementVersion('2026-01-01', order(['food'])),
        arrangementVersion('2026-12-01', order(['food', 'eating_out']), 'month'),
      ]
      const from = (periodStarts: EngineSnapshot['periodStarts']) =>
        compute({ ...food(), arrangements, periodStarts }).arrangements.map((a) => a.from)
      expect(from(WHOLE)).toEqual(['2026-01-01', '2026-12-18'])
      // Page orders go by the named period's own starts: one budget's restart moves none.
      expect(from(ONE_FULL)).toEqual(['2026-01-01', '2026-12-01'])
    })
  })

  // E5 re-review N1: on a payday month, a change or a stop saved "from the next period" while
  // the salary was awaited sits on the expected payday, 25 Nov. A restart before it never takes
  // it, whether the salary comes late or early.
  describe('a restart on a payday month keeps what was saved for the expected payday', () => {
    const PAYDAY_FOOD = settings({ rule: tagRule('Food'), period_id: id('payday') })
    const was = version('food', '2026-10-01', PAYDAY_FOOD)
    const limited = { ...PAYDAY_FOOD, limit: EUR(800) }
    const nextChange = [was, version('food', '2026-11-25', limited, true)]
    const stopNext = [was, version('food', '2026-11-25', null, true)]
    const RESTART_18 = periodStart('payday', null, '2026-11-18')
    const FULL_10 = periodStart('payday', null, '2026-11-10', 'one_period')
    /** Food's view on `today`, with the salary of November on `salary` (null: not yet). */
    const at = (vs: BudgetVersion[], start: PeriodStart, salary: string | null, today: string) => {
      const paid = salary === null ? [] : [earn(salary, 3000, 'Salary')]
      return view(
        compute({
          ...PAYDAY,
          budgets: [budget('food')],
          budgetVersions: vs,
          periodStarts: [start],
          transactions: [earn('2026-10-23', 3000, 'Salary'), ...paid],
          today,
          shownDate: today,
        }),
        'food',
      )
    }
    const brief = (p: BudgetPeriodView | null) =>
      p === null ? null : [p.period.start, p.period.end, p.settings.limit]

    it('a change for the next period waits for a late salary after a restart', () => {
      const arrived = at(nextChange, RESTART_18, '2026-11-27', '2026-11-28')
      expect(brief(arrived.previous)).toEqual(['2026-11-18', '2026-11-26', EUR(700)])
      expect(brief(arrived.shown)).toEqual(['2026-11-27', '2026-12-24', EUR(800)])
    })

    it('a change for the next period stays off the restart while a late salary is awaited', () =>
      expect(brief(at(nextChange, RESTART_18, null, '2026-11-26').shown)).toEqual([
        '2026-11-18',
        '2026-11-26',
        EUR(700),
      ]))

    it('"stop at the next period" counts the restarted period to a late salary', () => {
      const arrived = at(stopNext, RESTART_18, '2026-11-27', '2026-11-28')
      expect(arrived.shown).toBeNull()
      expect(arrived.previous?.period).toMatchObject({ start: '2026-11-18', end: '2026-11-26' })
      const awaited = at(stopNext, RESTART_18, null, '2026-11-26')
      expect(awaited.shown?.period).toMatchObject({ start: '2026-11-18', end: '2026-11-26' })
    })

    it('one full period over an early salary keeps a change and a stop for after it', () => {
      expect(brief(at(nextChange, FULL_10, '2026-11-23', '2026-11-24').shown)).toEqual([
        '2026-11-10',
        '2026-12-09',
        EUR(700),
      ])
      expect(at(stopNext, FULL_10, '2026-11-23', '2026-11-24').shown?.period).toMatchObject({
        start: '2026-11-10',
        end: '2026-12-09',
      })
    })
  })

  // PERIOD-13.5, option A (Pavel, 2026-12-10; stories-build design §8.4): payday Wed 25 Nov,
  // 400 € (300 € before) saved "from the next period" for it. An early salary on Fri 20 Nov
  // replaced the payday, so the 400 € applies from 20 Nov, and a restart after that day leaves
  // it there: "new limits must apply on the 5-day period from 20th to 25th, and from 25th
  // onwards too." The rows of the part 2 plan's Task A2; seen on Sat 28 Nov.
  describe('PERIOD-13.5 a change saved for the payday after an early salary and a restart', () => {
    const PAYDAY_FOOD = settings({
      rule: tagRule('Food'),
      period_id: id('payday'),
      limit: EUR(300),
      prorate_cut_short: false,
    })
    const was = version('food', '2026-10-01', PAYDAY_FOOD)
    const next400 = [was, version('food', '2026-11-25', { ...PAYDAY_FOOD, limit: EUR(400) }, true)]
    const stopNext = [was, version('food', '2026-11-25', null, true)]
    const whole = (date: string, runs: StartRuns = 'to_period_end') =>
      periodStart('payday', null, date, runs)
    const TODAY = '2026-11-28'
    /** 50 € on Sun 22 Nov, 30 € on Fri 27 Nov. */
    const FOOD_SPENT = [spend('2026-11-22', 50, 'Food'), spend('2026-11-27', 30, 'Food')]
    const snapshotAt = (versions: BudgetVersion[], salary: string, starts: PeriodStart[]) =>
      snapshot({
        tags: TAGS,
        ...PAYDAY,
        budgets: [budget('food')],
        budgetVersions: versions,
        periodStarts: starts,
        transactions: [
          earn('2026-10-23', 3000, 'Salary'),
          earn(salary, 3000, 'Salary'),
          ...FOOD_SPENT,
        ],
        today: TODAY,
        shownDate: TODAY,
        historyLength: Infinity,
      })
    /** Food's periods from October's salary on: start, end, limit, what is available, spent. */
    const periodsAt = (s: EngineSnapshot) => {
      const v = view(createBudgetEngine().compute(s), 'food')
      const byStart = new Map<string, BudgetPeriodView>()
      for (const p of [...v.history, v.previous, v.shown]) if (p) byStart.set(p.period.start, p)
      return [...byStart.values()]
        .filter((p) => p.period.start >= '2026-10-23')
        .sort((a, b) => (a.period.start < b.period.start ? -1 : 1))
        .map((p) => [
          p.period.start,
          p.period.end,
          p.settings.limit,
          p.ledger.available,
          p.spent.value,
        ])
    }
    const run = (versions: BudgetVersion[], salary: string, starts: PeriodStart[]) =>
      periodsAt(snapshotAt(versions, salary, starts))
    const OCTOBER = ['2026-10-23', '2026-11-19', EUR(300), 300, 0]
    /** What an edit writes back computes as what is stored: `days` the versions' days written. */
    const writtenBack = (versions: BudgetVersion[], starts: PeriodStart[], days: string[]) => {
      const stored = snapshotAt(versions, '2026-11-20', starts)
      const written = effectiveVersions(stored, id('food'))
      expect(written.map((v) => v.from)).toEqual(days)
      const rewritten = written.map((v) => version('food', v.from, v.value, v.follows === true))
      expect(periodsAt({ ...stored, budgetVersions: rewritten })).toEqual(periodsAt(stored))
    }

    it('PERIOD-13.5 row 1: after a restart on Thu 26 Nov, 20–25 Nov keeps the 400 €', () => {
      expect(run(next400, '2026-11-20', [whole('2026-11-26')])).toEqual([
        OCTOBER,
        ['2026-11-20', '2026-11-25', EUR(400), 400, 50],
        ['2026-11-26', '2026-12-24', EUR(400), 400, 30],
      ])
      writtenBack(next400, [whole('2026-11-26')], ['2026-10-01', '2026-11-20'])
    })

    it('PERIOD-13.5 row 2: with no restart the 400 € applies from 20 Nov, as before', () => {
      expect(run(next400, '2026-11-20', [])).toEqual([
        OCTOBER,
        ['2026-11-20', '2026-12-24', EUR(400), 400, 80],
      ])
    })

    it('PERIOD-13.5 row 3: after a restart on Sun 22 Nov, both 20–21 Nov and the new period have 400 €', () => {
      expect(run(next400, '2026-11-20', [whole('2026-11-22')])).toEqual([
        OCTOBER,
        ['2026-11-20', '2026-11-21', EUR(400), 400, 0],
        ['2026-11-22', '2026-12-24', EUR(400), 400, 80],
      ])
      writtenBack(next400, [whole('2026-11-22')], ['2026-10-01', '2026-11-20'])
    })

    it('PERIOD-13.5 row 4: a restart on Wed 18 Nov, before the salary came, keeps its landing', () => {
      // To the period's end: the salary's day still starts the 400 € period.
      expect(run(next400, '2026-11-20', [whole('2026-11-18')])).toEqual([
        ['2026-10-23', '2026-11-17', EUR(300), 300, 0],
        ['2026-11-18', '2026-11-19', EUR(300), 300, 0],
        ['2026-11-20', '2026-12-24', EUR(400), 400, 80],
      ])
      // One full period holds the salary's day: the 400 € waits for the period after it.
      expect(run(next400, '2026-11-20', [whole('2026-11-18', 'one_period')])).toEqual([
        ['2026-10-23', '2026-11-17', EUR(300), 300, 0],
        ['2026-11-18', '2026-12-17', EUR(300), 300, 80],
      ])
    })

    it('PERIOD-13.5 row 5: a salary on the payday keeps the 400 € from 25 Nov after a restart', () => {
      expect(run(next400, '2026-11-25', [whole('2026-11-26')])).toEqual([
        ['2026-10-23', '2026-11-24', EUR(300), 300, 50],
        ['2026-11-25', '2026-11-25', EUR(400), 400, 0],
        ['2026-11-26', '2026-12-24', EUR(400), 400, 30],
      ])
    })

    it('PERIOD-13.5 row 6: a late salary on Fri 27 Nov takes the 400 €, a restart after it too', () => {
      expect(run(next400, '2026-11-27', [whole('2026-11-28')])).toEqual([
        ['2026-10-23', '2026-11-26', EUR(300), 300, 50],
        ['2026-11-27', '2026-11-27', EUR(400), 400, 30],
        ['2026-11-28', '2026-12-24', EUR(400), 400, 0],
      ])
    })

    it('PERIOD-13.5 row 7: "stop at the next period" stops on 20 Nov, leaving 20–25 Nov uncounted', () => {
      expect(run(stopNext, '2026-11-20', [whole('2026-11-26')])).toEqual([OCTOBER])
      writtenBack(stopNext, [whole('2026-11-26')], ['2026-10-01', '2026-11-20'])
    })

    it('PERIOD-13.5 a definition saved "from the next period" is written back on 20 Nov and counts the same', () => {
      /** A plain month from the 15th, saved for 25 Nov "from the next period". */
      const FIFTEENTH: PeriodDefinition = {
        kind: 'months',
        every: 1,
        day: 15,
        anchor: '2020-01',
        weekend_shift: 'none',
        weekend: [6, 7],
        salary: null,
      }
      const stored = {
        ...snapshotAt([was], '2026-11-20', [whole('2026-11-26')]),
        periodVersions: [
          periodVersion('payday', '2020-01-01', payday(tagRule('Salary'))),
          periodVersion('payday', '2026-11-25', FIFTEENTH, true),
        ],
      }
      expect(periodsAt(stored)).toEqual([
        OCTOBER,
        ['2026-11-20', '2026-11-25', EUR(300), 300, 50],
        ['2026-11-26', '2026-12-14', EUR(300), 300, 30],
      ])
      const written = definitionsAsApplied(stored, id('payday'))
      expect(written.map((v) => [v.from, v.follows])).toEqual([
        ['2020-01-01', false],
        ['2026-11-20', true],
      ])
      const rewritten = written.map((v) =>
        periodVersion('payday', v.from, v.value, v.follows === true),
      )
      expect(periodsAt({ ...stored, periodVersions: rewritten })).toEqual(periodsAt(stored))
    })

    // A2 review round 2, M2: after a restart on the payday itself, the change saved for it stays
    // on the salary's day unless a save already wrote one there; a budget's own start on the
    // salary's day, or a change dated on that day, is not such a write.
    it('PERIOD-13.5 a restart on the payday keeps 400 € from 20 Nov on a budget that starts on 20 Nov', () => {
      const restartOnPayday = [whole('2026-11-25')]
      const startsOn20 = [
        version('food', '2026-11-20', PAYDAY_FOOD),
        version('food', '2026-11-25', { ...PAYDAY_FOOD, limit: EUR(400) }, true),
      ]
      expect(run(startsOn20, '2026-11-20', restartOnPayday)).toEqual([
        ['2026-11-20', '2026-11-24', EUR(400), 400, 50],
        ['2026-11-25', '2026-12-24', EUR(400), 400, 30],
      ])
      const paceOff = { ...PAYDAY_FOOD, pace: 'off' as const }
      const changedOn20 = [
        was,
        version('food', '2026-11-20', paceOff),
        version('food', '2026-11-25', { ...paceOff, limit: EUR(400) }, true),
      ]
      expect(run(changedOn20, '2026-11-20', restartOnPayday)).toEqual([
        OCTOBER,
        ['2026-11-20', '2026-11-24', EUR(400), 400, 50],
        ['2026-11-25', '2026-12-24', EUR(400), 400, 30],
      ])
    })

    // A2 review round 2, M3: only what an early salary moved ranks by its landing day. Two changes
    // dated inside one calendar month both land on its start (PERIOD-13.1); the one saved for the
    // later day wins there, as before.
    it('PERIOD-13.1 PERIOD-13.5 two changes dated early in a month land on its start, the later-dated one winning', () => {
      const shown = compute({
        budgets: [budget('food')],
        budgetVersions: [
          version('food', '2026-10-01', FOOD),
          version('food', '2026-11-02', { ...FOOD, limit: EUR(800) }),
          version('food', '2026-11-03', { ...FOOD, limit: EUR(900) }),
        ],
      })
      expect(shownOf(shown, 'food').period.start).toBe('2026-11-01')
      expect(shownOf(shown, 'food').settings.limit).toEqual(EUR(900))
    })

    it('PERIOD-13.5 an unarchive and a switch saved "from the next period" start on 20 Nov after a restart on 26 Nov', () => {
      const periodsWith = (versions: BudgetVersion[]) => {
        const v = view(
          compute({
            periods: [namedPeriod('payday'), namedPeriod('week')],
            periodVersions: [
              periodVersion('payday', '2020-01-01', payday(tagRule('Salary'))),
              periodVersion('week', '2020-01-01', CALENDAR_WEEK),
            ],
            budgets: [budget('food')],
            budgetVersions: versions,
            periodStarts: [whole('2026-11-26')],
            transactions: [
              earn('2026-10-23', 3000, 'Salary'),
              earn('2026-11-20', 3000, 'Salary'),
              ...FOOD_SPENT,
            ],
            today: TODAY,
            shownDate: TODAY,
            historyLength: Infinity,
          }),
          'food',
        )
        const byStart = new Map<string, BudgetPeriodView>()
        for (const p of [...v.history, v.previous, v.shown]) if (p) byStart.set(p.period.start, p)
        return [...byStart.values()]
          .filter((p) => p.period.start >= '2026-11-20')
          .sort((a, b) => (a.period.start < b.period.start ? -1 : 1))
          .map((p) => [p.period.start, p.period.end, p.settings.period_id, p.spent.value])
      }
      // Archived since 1 Nov, back "from the next period": it counts again from Fri 20 Nov.
      const back = [
        version('food', '2026-09-01', PAYDAY_FOOD),
        version('food', '2026-11-01', null),
        version('food', '2026-11-25', PAYDAY_FOOD, true),
      ]
      expect(periodsWith(back)).toEqual([
        ['2026-11-20', '2026-11-25', 'payday', 50],
        ['2026-11-26', '2026-12-24', 'payday', 30],
      ])
      // Calendar weeks "from the next period": from Fri 20 Nov, its week cut to 20–22 Nov.
      const weeks = [
        was,
        version('food', '2026-11-25', { ...PAYDAY_FOOD, period_id: id('week') }, true),
      ]
      expect(periodsWith(weeks)).toEqual([
        ['2026-11-20', '2026-11-22', 'week', 50],
        ['2026-11-23', '2026-11-29', 'week', 30],
      ])
    })

    it("PERIOD-13.5 row 8: after a restart of Food's own period on 26 Nov, 20–25 Nov keeps the 400 €", () => {
      const own = [periodStart('payday', 'food', '2026-11-26')]
      expect(run(next400, '2026-11-20', own)).toEqual([
        OCTOBER,
        ['2026-11-20', '2026-11-25', EUR(400), 400, 50],
        ['2026-11-26', '2026-12-24', EUR(400), 400, 30],
      ])
      writtenBack(next400, own, ['2026-10-01', '2026-11-20'])
    })

    it('PERIOD-13.5 row 9: a page order and group change saved for the payday applies from 20 Nov', () => {
      // Max's money keeps out of the groups below from the next payday month: Max moves into
      // its group, saved on 18 Nov for 25 Nov against the payday month.
      const lunch = spend('2026-11-24', 12, 'Food', { tags: [id('max')] })
      const r = compute({
        ...grouped(),
        periods: [namedPeriod('payday'), namedPeriod('month')],
        periodVersions: [
          periodVersion('payday', '2020-01-01', payday(tagRule('Salary'))),
          periodVersion('month', '2020-01-01', CALENDAR_MONTH),
        ],
        periodStarts: [whole('2026-11-26')],
        arrangements: [
          arrangementVersion('2026-01-01', { groups: [HOUSEHOLD, TRIPS], ungrouped: [id('max')] }),
          arrangementVersion(
            '2026-11-25',
            { groups: [PERSONAL, HOUSEHOLD, TRIPS], ungrouped: [] },
            'payday',
          ),
        ],
        transactions: [earn('2026-10-23', 3000, 'Salary'), earn('2026-11-20', 3000, 'Salary'), lunch],
        today: TODAY,
        shownDate: TODAY,
      })
      expect(r.arrangements.map((a) => a.from)).toEqual(['2026-01-01', '2026-11-20'])
      expect(placementOf(view(r, 'food'), lunch)?.reason).toMatchObject({ kind: 'kept_out' })
    })
  })

  // PERIOD-13.5, A2 round 4 (option C; the plan's table, rows P10, P11, M4b): a "from this period
  // on" edit made after a restart. With the salary dated 20 Nov entered first (P11), the payday's
  // 400 € applies from 20 Nov and the edit from its own day; entered last (P10), the payday's
  // change is not moved behind the edit, saved between, and lands as before A2 (a stated limit).
  // PERIOD-13.5, A2 round 4 (option C): the plan's table, each row as the lists a save leaves.
  // Payday 25 Nov; Pay food 300 € from 1 Oct; C = 400 € saved "from the next period" on 14 Nov
  // for 25 Nov, unmarked; the salary dated Fri 20 Nov, entered after the restart; read 28 Nov.
  // A version saved by a choice counted from a restart's period carries that restart's date.
  describe('PERIOD-13.5 option C: what a restart\'s period saved, the salary entered later', () => {
    const P = settings({
      rule: tagRule('Food'),
      period_id: id('payday'),
      limit: EUR(300),
      prorate_cut_short: false,
    })
    const at = (limit: number, rule = 'Food') => ({ ...P, limit: EUR(limit), rule: tagRule(rule) })
    const A = version('food', '2026-10-01', P)
    const C = version('food', '2026-11-25', at(400), true)
    /** A version saved as a period's start by a choice counted from the restart on `restart`. */
    const chosen = (from: string, value: BudgetSettings | null, restart: string) => ({
      ...version('food', from, value, true),
      from_restart: restart,
    })
    const R = (date: string) => periodStart('payday', null, date)
    const world = (o: {
      versions?: BudgetVersion[]
      starts?: PeriodStart[]
      salaries?: string[]
      today?: string
      periodVersions?: EngineSnapshot['periodVersions']
      arrangements?: EngineSnapshot['arrangements']
    }) =>
      snapshot({
        tags: TAGS,
        periods: [namedPeriod('payday')],
        periodVersions: o.periodVersions ?? [
          periodVersion('payday', '2020-01-01', payday(tagRule('Salary'))),
        ],
        budgets: [budget('food')],
        budgetVersions: o.versions ?? [A],
        periodStarts: o.starts ?? [R('2026-11-22')],
        arrangements: o.arrangements ?? [],
        transactions: [
          earn('2026-10-23', 3000, 'Salary'),
          ...(o.salaries ?? ['2026-11-20']).map((d) => earn(d, 3000, 'Salary')),
        ],
        today: o.today ?? '2026-11-28',
        shownDate: o.today ?? '2026-11-28',
        historyLength: Infinity,
      })
    /** The versions in effect: [from, limit, rule's tag] (null for an archive). */
    const inEffect = (s: EngineSnapshot) =>
      versionsInEffect(s, id('food')).map((v) => [
        v.from,
        v.value === null ? null : (v.value.limit?.value ?? 0) / 100,
        v.value === null ? null : (v.value.rule as { id?: string }).id,
      ])
    const orders = (s: EngineSnapshot) =>
      createBudgetEngine()
        .compute(s)
        .arrangements.map((a) => a.from)
    const order = (ids: string[]): Arrangement => ({ groups: [], ungrouped: ids.map(id) })
    const ordered = (from: string, ids: string[], restart: string | null = null) => ({
      ...arrangementVersion(from, order(ids), 'payday'),
      from_restart: restart,
    })
    const OCT = ['2026-10-01', 300, 'Food']

    it('PERIOD-13.7 an edit from this period on saved on the salary day, after a restart dated that day, survives the salary arriving', () => {
      // Restart on 20 Nov (the salary's day), the edit saved on 20 Nov before the salary is entered, C waiting for 25 Nov.
      const edit = chosen('2026-11-20', at(350), '2026-11-20')
      const s = world({ versions: [A, edit, C], starts: [R('2026-11-20')] })
      expect(inEffect(s)).toEqual([OCT, ['2026-11-20', 350, 'Food'], ['2026-12-25', 400, 'Food']])
    })

    it('PERIOD-13.7 a second restart on 23 Nov does not pull the payday change onto itself, written back or not', () => {
      const edit = chosen('2026-11-20', at(350), '2026-11-20')
      const s = world({ versions: [A, edit, C], starts: [R('2026-11-20'), R('2026-11-23')] })
      expect(inEffect(s)).toEqual([OCT, ['2026-11-20', 350, 'Food'], ['2026-12-25', 400, 'Food']])
      // A save writes C back on its own day, so that undoing the 23 Nov restart cannot land it on the edit.
      expect(effectiveVersions(s, id('food')).map((v) => v.from)).toEqual([
        '2026-10-01',
        '2026-11-20',
        '2026-11-25',
      ])
    })

    it('PERIOD-13.7 a restart made after the payday gives the payday change its start: 10 Dec, or 23 Dec for a one-period restart on 23 Nov', () => {
      const edit = chosen('2026-11-20', at(350), '2026-11-20')
      const later = world({ versions: [A, edit, C], starts: [R('2026-11-20'), R('2026-12-10')] })
      expect(inEffect(later)).toEqual([OCT, ['2026-11-20', 350, 'Food'], ['2026-12-10', 400, 'Food']])
      const onePeriod = world({
        versions: [A, edit, C],
        starts: [R('2026-11-20'), periodStart('payday', null, '2026-11-23', 'one_period')],
      })
      expect(inEffect(onePeriod)).toEqual([OCT, ['2026-11-20', 350, 'Food'], ['2026-12-23', 400, 'Food']])
    })

    it('PERIOD-13.7 a restart on the payday itself gives the payday change that day', () => {
      const edit = chosen('2026-11-20', at(350), '2026-11-20')
      const s = world({ versions: [A, edit, C], starts: [R('2026-11-20'), R('2026-11-25')] })
      expect(inEffect(s)).toEqual([OCT, ['2026-11-20', 350, 'Food'], ['2026-11-25', 400, 'Food']])
    })

    it('PERIOD-13.7 an edit whose restart was undone no longer holds the payday change off the salary day', () => {
      const edit = chosen('2026-11-20', at(350), '2026-11-20')
      expect(inEffect(world({ versions: [A, edit, C], starts: [] }))).toEqual([OCT, ['2026-11-20', 400, 'Food']])
    })

    it('PERIOD-13.5 S5: this period only from the restart, C waiting and left unmarked', () => {
      const v = [A, chosen('2026-11-22', at(350), '2026-11-22'), C]
      expect(inEffect(world({ versions: v }))).toEqual([
        OCT,
        ['2026-11-22', 350, 'Food'],
        ['2026-12-25', 400, 'Food'],
      ])
    })

    it('PERIOD-13.5 S11: this period only for the rule, C setting the limit and left unmarked', () => {
      const v = [A, chosen('2026-11-22', at(300, 'Groceries'), '2026-11-22'), C]
      expect(inEffect(world({ versions: v }))).toEqual([
        OCT,
        ['2026-11-22', 300, 'Groceries'],
        ['2026-12-25', 400, 'Food'],
      ])
    })

    it('PERIOD-13.5 H1 H2: this period only with no payday change, its restore marked', () => {
      const limit = [A, chosen('2026-11-22', at(350), '2026-11-22'), chosen('2026-11-25', at(300), '2026-11-22')]
      expect(inEffect(world({ versions: limit }))).toEqual([
        OCT,
        ['2026-11-22', 350, 'Food'],
        ['2026-12-25', 300, 'Food'],
      ])
      const rule = [
        A,
        chosen('2026-11-22', at(300, 'Groceries'), '2026-11-22'),
        chosen('2026-11-25', at(300), '2026-11-22'),
      ]
      expect(inEffect(world({ versions: rule }))).toEqual([
        OCT,
        ['2026-11-22', 300, 'Groceries'],
        ['2026-12-25', 300, 'Food'],
      ])
    })

    it('PERIOD-13.5 S14 and row 3: from the next period chosen in the restart period lands on 25 Dec; saved before it, on 20 Nov', () => {
      expect(inEffect(world({ versions: [A, chosen('2026-11-25', at(350), '2026-11-22')] }))).toEqual([
        OCT,
        ['2026-12-25', 350, 'Food'],
      ])
      expect(inEffect(world({ versions: [A, version('food', '2026-11-25', at(350), true)] }))).toEqual([
        OCT,
        ['2026-11-20', 350, 'Food'],
      ])
    })

    it('PERIOD-13.5 S14b: C changed by a choice from the restart period is marked and lands on 25 Dec', () => {
      expect(inEffect(world({ versions: [A, chosen('2026-11-25', at(350), '2026-11-22')] }))).toEqual([
        OCT,
        ['2026-12-25', 350, 'Food'],
      ])
    })

    it('PERIOD-13.5 R2: stop at the next period chosen in the restart period stops from 25 Dec', () => {
      expect(inEffect(world({ versions: [A, chosen('2026-11-25', null, '2026-11-22')] }))).toEqual([
        OCT,
        ['2026-12-25', null, null],
      ])
    })

    it('PERIOD-13.5 U: unarchive from the next period chosen in the restart period counts from 25 Dec', () => {
      const archived = [version('food', '2026-09-01', P), version('food', '2026-11-01', null)]
      expect(inEffect(world({ versions: [...archived, chosen('2026-11-25', P, '2026-11-22')] }))).toEqual([
        ['2026-09-01', 300, 'Food'],
        ['2026-11-01', null, null],
        ['2026-12-25', 300, 'Food'],
      ])
      // Without the marker (chosen before the restart), from the salary's day.
      expect(inEffect(world({ versions: [...archived, version('food', '2026-11-25', P, true)] }))).toEqual([
        ['2026-09-01', 300, 'Food'],
        ['2026-11-01', null, null],
        ['2026-11-20', 300, 'Food'],
      ])
    })

    it('PERIOD-13.5 D D2: a definition from the next period chosen in the restart period, or one waiting behind an edit', () => {
      const FIFTEENTH: Extract<PeriodDefinition, { kind: 'months' }> = {
        kind: 'months',
        every: 1,
        day: 15,
        anchor: '2020-01',
        weekend_shift: 'none',
        weekend: [6, 7],
        salary: null,
      }
      const base = periodVersion('payday', '2020-01-01', payday(tagRule('Salary')))
      const starts = (periodVersions: EngineSnapshot['periodVersions']) =>
        periodsOf(world({ periodVersions }), id('food'), '2026-11-20', '2027-01-31').map((p) => p.start)
      // D: marked, it starts with the period after the restart's.
      expect(
        starts([base, { ...periodVersion('payday', '2026-11-25', FIFTEENTH, true), from_restart: '2026-11-22' }]),
      ).toEqual(['2026-11-20', '2026-11-22', '2026-12-25', '2027-01-15'])
      // Unmarked, from the salary's day.
      expect(starts([base, periodVersion('payday', '2026-11-25', FIFTEENTH, true)])).toEqual([
        '2026-11-20',
        '2026-11-22',
        '2026-12-15',
        '2027-01-15',
      ])
      // D2: "every 2 months" from this period on (22 Nov), the waiting calendar month (25 Nov)
      // taking the edit too (`changed` over the stored days). The waiting one lands on the
      // edit's day, so 20–21 Nov keeps the old definition (a stated limit: entered first, it
      // would be on the waiting one).
      const every2 = (d: PeriodDefinition) => ({ ...d, every: 2 }) as PeriodDefinition
      const pieces = periodsOf(
        world({
          periodVersions: [
            base,
            {
              ...periodVersion('payday', '2026-11-22', every2(payday(tagRule('Salary'))), true),
              from_restart: '2026-11-22',
            },
            periodVersion('payday', '2026-11-25', every2({ ...FIFTEENTH, day: 1 }), true),
          ],
        }),
        id('food'),
        '2026-11-20',
        '2027-03-31',
      ).map((p) => [p.start, p.end, p.full_days])
      expect(pieces).toEqual([
        ['2026-11-20', '2026-11-21', 35],
        ['2026-11-22', '2026-12-31', 61],
        ['2027-01-01', '2027-02-28', 59],
        ['2027-03-01', '2027-04-30', 61],
      ])
    })

    it('PERIOD-13.5 AR AR3: a page order from the restart period keeps the waiting order, and a one-period order its end', () => {
      // AR: the payday's order (unmarked) waits behind the order saved for 22 Nov.
      expect(
        orders(
          world({
            arrangements: [
              arrangementVersion('2026-01-01', order(['food'])),
              ordered('2026-11-22', ['food', 'max'], '2026-11-22'),
              ordered('2026-11-25', ['food', 'max', 'lisbon']),
            ],
          }),
        ),
      ).toEqual(['2026-01-01', '2026-11-22', '2026-12-25'])
      // AR3: "this period only", its restore marked.
      expect(
        orders(
          world({
            arrangements: [
              arrangementVersion('2026-01-01', order(['food'])),
              ordered('2026-11-22', ['food', 'max'], '2026-11-22'),
              ordered('2026-11-25', ['food'], '2026-11-22'),
            ],
          }),
        ),
      ).toEqual(['2026-01-01', '2026-11-22', '2026-12-25'])
    })

    it('PERIOD-13.5 X1 X2 X3: a settings choice and a page order for one payday, each by its own marker', () => {
      const unmarkedOrder = [
        arrangementVersion('2026-01-01', order(['food'])),
        ordered('2026-11-25', ['food', 'max']),
      ]
      const markedOrder = [
        arrangementVersion('2026-01-01', order(['food'])),
        ordered('2026-11-25', ['food', 'max'], '2026-11-22'),
      ]
      // X1: the order saved before the restart lands on 20 Nov; the limit chosen after it, 25 Dec.
      const x1 = world({ versions: [A, chosen('2026-11-25', at(400), '2026-11-22')], arrangements: unmarkedOrder })
      expect(orders(x1)).toEqual(['2026-01-01', '2026-11-20'])
      expect(inEffect(x1)).toEqual([OCT, ['2026-12-25', 400, 'Food']])
      // X2: the reverse.
      const x2 = world({ versions: [A, C], arrangements: markedOrder })
      expect(orders(x2)).toEqual(['2026-01-01', '2026-12-25'])
      expect(inEffect(x2)).toEqual([OCT, ['2026-11-20', 400, 'Food']])
      // X3 (a stated limit): one marked order for the payday holds every move written into it.
      expect(orders(world({ arrangements: markedOrder }))).toEqual(['2026-01-01', '2026-12-25'])
    })

    it('PERIOD-13.5 M1 M1b: a marked choice moves to an early December salary, even after a December restart', () => {
      const december = { salaries: ['2026-11-20', '2026-12-18'], today: '2027-01-28' }
      // M1: S14's choice: the restart's range now ends on 17 Dec, so it starts on 18 Dec.
      expect(
        inEffect(world({ ...december, versions: [A, chosen('2026-11-25', at(350), '2026-11-22')] })),
      ).toEqual([OCT, ['2026-12-18', 350, 'Food']])
      // H1 with the salary first: its restore, marked, is saved for 25 Dec.
      const h1 = [A, chosen('2026-11-22', at(350), '2026-11-22'), chosen('2026-12-25', at(300), '2026-11-22')]
      expect(inEffect(world({ ...december, versions: h1 }))).toEqual([
        OCT,
        ['2026-11-22', 350, 'Food'],
        ['2026-12-18', 300, 'Food'],
      ])
      // M1b: a restart on 21 Dec does not hold it: its marker names 22 Nov, before the salary.
      expect(
        inEffect(world({ ...december, versions: h1, starts: [R('2026-11-22'), R('2026-12-21')] })),
      ).toEqual([OCT, ['2026-11-22', 350, 'Food'], ['2026-12-18', 300, 'Food']])
    })

    it('PERIOD-13.5 M2 M3 M3b: a backdated restart, an undone one, a new one after the choice', () => {
      // M2: C saved before a restart made later and dated 21 Nov: unmarked, so from 20 Nov.
      expect(inEffect(world({ versions: [A, C], starts: [R('2026-11-21')] }))).toEqual([
        OCT,
        ['2026-11-20', 400, 'Food'],
      ])
      const s14 = [A, chosen('2026-11-25', at(350), '2026-11-22')]
      // M3: its restart undone: nothing holds it.
      expect(inEffect(world({ versions: s14, starts: [] }))).toEqual([OCT, ['2026-11-20', 350, 'Food']])
      // M3b: a new restart on 23 Nov, made after the choice: its marker names no live start.
      expect(inEffect(world({ versions: s14, starts: [R('2026-11-23')] }))).toEqual([
        OCT,
        ['2026-11-20', 350, 'Food'],
      ])
    })

    it('PERIOD-13.5 M4a M4c: a restart on the payday itself, with C alone or with an edit saved into it', () => {
      const payday25 = { starts: [R('2026-11-25')] }
      expect(inEffect(world({ ...payday25, versions: [A, C] }))).toEqual([
        OCT,
        ['2026-11-20', 400, 'Food'],
      ])
      expect(
        inEffect(world({ ...payday25, versions: [A, chosen('2026-11-25', at(350), '2026-11-25')] })),
      ).toEqual([OCT, ['2026-11-25', 350, 'Food']])
    })
  })

  describe('PERIOD-13.5 an edit made after a restart, before the early salary was entered', () => {
    const FOOD300 = settings({
      rule: tagRule('Food'),
      period_id: id('payday'),
      limit: EUR(300),
      prorate_cut_short: false,
    })
    /** 300 € since 1 Oct, 400 € saved on 14 Nov "from the next period" for the payday, 25 Nov. */
    const STORED = [
      version('food', '2026-10-01', FOOD300),
      version('food', '2026-11-25', { ...FOOD300, limit: EUR(400) }, true),
    ]
    const SALARY = '2026-11-20'
    const READ = '2026-11-28'
    /** 40 € of Food and 15 € of Groceries on Sat 21 Nov and again on Fri 27 Nov. */
    const SPENT = ['2026-11-21', '2026-11-27'].flatMap((day) => [
      spend(day, 40, 'Food'),
      spend(day, 15, 'Groceries'),
    ])
    const world = (
      versions: BudgetVersion[],
      starts: PeriodStart[],
      salary: string | null,
      today: string,
    ) =>
      snapshot({
        tags: TAGS,
        ...PAYDAY,
        budgets: [budget('food')],
        budgetVersions: versions,
        periodStarts: starts,
        transactions: [
          earn('2026-10-23', 3000, 'Salary'),
          ...(salary === null ? [] : [earn(salary, 3000, 'Salary')]),
          ...SPENT,
        ],
        today,
        shownDate: today,
        historyLength: Infinity,
      })
    /**
     * As the store's saveSettings writes "from this period on" on `s.today`: the period's start
     * marked as a period's start, and, when a restart began that period, with the restart's date
     * on what the save creates or changes there (`marked`, PERIOD-13.5 option C).
     */
    const fromThisPeriod = (s: EngineSnapshot, patch: Partial<BudgetSettings>) => {
      const start = periodsOf(s, id('food'), s.today, s.today)[0]!.start
      const written = effectiveVersions(s, id('food'))
      const restarted = s.periodStarts.some((p) => p.date === start)
      const follows = (day: string) =>
        day === start || written.some((w) => w.from === day && w.follows === true)
      return applyFieldChange(written, patch, 'from_this', start, null).map((v) => {
        const was = written.find((w) => w.from === v.from)
        const changed = was === undefined || !sameValue(was.value, v.value)
        const restart = restarted && changed && v.from === start ? start : was?.from_restart
        return { ...version('food', v.from, v.value, follows(v.from)), from_restart: restart ?? null }
      })
    }
    /** Food's periods from October's salary on: start, end, the settings, what is available, spent. */
    const periodsIn = (s: EngineSnapshot) => {
      const v = view(createBudgetEngine().compute(s), 'food')
      const byStart = new Map<string, BudgetPeriodView>()
      for (const p of [...v.history, v.previous, v.shown]) if (p) byStart.set(p.period.start, p)
      return [...byStart.values()]
        .filter((p) => p.period.start >= '2026-10-23')
        .sort((a, b) => (a.period.start < b.period.start ? -1 : 1))
        .map((p) => [p.period.start, p.period.end, p.settings, p.ledger.available, p.spent.value])
    }
    /**
     * The same actions in both orders, read on 28 Nov with the salary known: P10 restarts and
     * edits on `editDay` while the salary is unknown, P11 has the salary entered first.
     */
    const bothOrders = (patch: Partial<BudgetSettings>, starts: PeriodStart[], editDay: string) => {
      const p10 = fromThisPeriod(world(STORED, starts, null, editDay), patch)
      const p11 = fromThisPeriod(world(STORED, starts, SALARY, editDay), patch)
      return {
        p10: world(p10, starts, SALARY, READ),
        p11: world(p11, starts, SALARY, READ),
        written: { p10, p11 },
      }
    }
    const RESTART_22 = [periodStart('payday', null, '2026-11-22')]
    const OCTOBER = ['2026-10-23', '2026-11-19', FOOD300, 300, 0]

    const inEffect = (s: EngineSnapshot) =>
      versionsInEffect(s, id('food')).map((v) => [
        v.from,
        v.value === null ? null : (v.value.limit?.value ?? 0) / 100,
        v.value === null ? null : (v.value.rule as { id?: string }).id,
      ])

    it('PERIOD-13.5 P11 (a) and P10 (a): a rule edit from 22 Nov, the salary entered first or last', () => {
      const { p10, p11 } = bothOrders({ rule: tagRule('Groceries') }, RESTART_22, '2026-11-23')
      const food400 = { ...FOOD300, limit: EUR(400) }
      // P11: the payday's 400 € from 20 Nov, the edit from 22 Nov for good.
      expect(periodsIn(p11)).toEqual([
        OCTOBER,
        ['2026-11-20', '2026-11-21', food400, 400, 40],
        ['2026-11-22', '2026-12-24', { ...food400, rule: tagRule('Groceries') }, 400, 15],
      ])
      expect(inEffect(p11)).toEqual([
        ['2026-10-01', 300, 'Food'],
        ['2026-11-20', 400, 'Food'],
        ['2026-11-22', 400, 'Groceries'],
      ])
      // P10 (a stated limit): the payday's change is not moved behind the edit saved for 22 Nov.
      expect(periodsIn(p10)).toEqual([
        OCTOBER,
        ['2026-11-20', '2026-11-21', FOOD300, 300, 40],
        ['2026-11-22', '2026-12-24', { ...FOOD300, rule: tagRule('Groceries') }, 300, 15],
      ])
      expect(inEffect(p10)).toEqual([
        ['2026-10-01', 300, 'Food'],
        ['2026-11-22', 300, 'Groceries'],
        ['2026-12-25', 400, 'Groceries'],
      ])
    })

    it('PERIOD-13.5 P11 (b) and P10 (b): a limit edit from 22 Nov, the salary entered first or last', () => {
      const { p10, p11 } = bothOrders({ limit: EUR(350) }, RESTART_22, '2026-11-23')
      expect(inEffect(p11)).toEqual([
        ['2026-10-01', 300, 'Food'],
        ['2026-11-20', 400, 'Food'],
        ['2026-11-22', 350, 'Food'],
      ])
      expect(inEffect(p10)).toEqual([
        ['2026-10-01', 300, 'Food'],
        ['2026-11-22', 350, 'Food'],
        ['2026-12-25', 400, 'Food'],
      ])
      // Written back on a later save of P10's list, it computes the same.
      const rewritten = effectiveVersions(p10, id('food')).map((v) => ({
        ...version('food', v.from, v.value, v.follows === true),
        from_restart: v.from_restart ?? null,
      }))
      expect(inEffect({ ...p10, budgetVersions: rewritten })).toEqual(inEffect(p10))
    })

    it('PERIOD-13.5 M4b: after a restart on the payday itself, an edit from it counts from the payday only', () => {
      // The salary on Tue 24 Nov, entered first; Food's own restart on Wed 25 Nov; on 26 Nov the
      // rule turns to Groceries and the limit to 350 € "from this period on" (from 25 Nov).
      const starts = [periodStart('payday', 'food', '2026-11-25')]
      const edited = fromThisPeriod(world(STORED, starts, '2026-11-24', '2026-11-26'), {
        rule: tagRule('Groceries'),
        limit: EUR(350),
      })
      expect(edited.map((v) => v.from)).toEqual(['2026-10-01', '2026-11-24', '2026-11-25'])
      expect(periodsIn(world(edited, starts, '2026-11-24', READ))).toEqual([
        ['2026-10-23', '2026-11-23', FOOD300, 300, 40],
        ['2026-11-24', '2026-11-24', { ...FOOD300, limit: EUR(400) }, 400, 0],
        ['2026-11-25', '2026-12-24', { ...FOOD300, limit: EUR(350), rule: tagRule('Groceries') }, 350, 15],
      ])
    })
  })

  // Design §2 and §10.5: archiving or switching periods never changes a period
  // that ran. The versions are those the store writes (versions.ts).
  describe('archiving or switching periods after a late salary', () => {
    const PAYDAY_FOOD = settings({ rule: tagRule('Food'), period_id: id('payday') })
    const limited = (units: number): BudgetSettings => ({ ...PAYDAY_FOOD, limit: EUR(units) })
    const WEEKS: Partial<EngineSnapshot> = {
      periods: [namedPeriod('payday'), namedPeriod('week')],
      periodVersions: [
        periodVersion('payday', '2020-01-01', payday(tagRule('Salary'))),
        periodVersion('week', '2020-01-01', CALENDAR_WEEK),
      ],
    }
    type Versions = { from: string; value: BudgetSettings | null }[]
    /** The budget's view of the period starting `start`, shown or past. */
    const periodFrom = (r: EngineResult, start: string) => {
      const v = view(r, 'food')
      const all = [...v.history, ...(v.previous ? [v.previous] : []), ...(v.shown ? [v.shown] : [])]
      return all.find((p) => p.period.start === start)
    }

    // Salaries on 25 Sep and, late, on 27 Oct (expected Fri 23 Oct); 750 spent on 10 Oct.
    const run = (versions: Versions) =>
      compute({
        ...WEEKS,
        historyLength: Infinity,
        budgets: [budget('food')],
        budgetVersions: versions.map((v) => version('food', v.from, v.value)),
        transactions: [
          earn('2026-09-25', 3000, 'Salary'),
          earn('2026-10-27', 3000, 'Salary'),
          spend('2026-10-10', 750, 'Food'),
        ],
      })
    // 800 "from the next period", saved while Sep 25 – Oct 22 (estimated) ran.
    const NEXT_800: Versions = [
      { from: '2026-09-25', value: limited(700) },
      { from: '2026-10-23', value: limited(800) },
    ]

    it('keeps the closed period at 700 and over before and after "drop the current period"', () => {
      const before = periodFrom(run(NEXT_800), '2026-09-25')
      expect(before?.period.end).toBe('2026-10-26')
      expect([before?.settings.limit, before?.ledger.result]).toEqual([EUR(700), -50])
      const archived = archiveVersions(
        NEXT_800,
        'drop_current',
        '2026-10-27',
        '2026-11-14',
        '2026-11-25',
      )
      const after = periodFrom(run(archived), '2026-09-25')
      expect([after?.settings.limit, after?.ledger.result]).toEqual([EUR(700), -50])
    })

    it('keeps the closed period at 700 and over after a switch to weeks from this period', () => {
      const switched = applyChange(
        NEXT_800,
        (x) => (x === null ? null : { ...x, period_id: id('week') }),
        'from_this',
        '2026-10-27',
        '2026-11-25',
        sameValue,
      )
      const r = run(switched)
      const after = periodFrom(r, '2026-09-25')
      expect(after?.period.end).toBe('2026-10-26')
      expect([after?.settings.limit, after?.ledger.result]).toEqual([EUR(700), -50])
      // The Oct 23 change and the switch both land on 27 Oct; the switch, saved for the later day, wins.
      const weeks = periodFrom(r, '2026-10-27')
      expect([weeks?.settings.period_id, weeks?.settings.limit]).toEqual([id('week'), EUR(800)])
    })

    it('keeps a closed period\'s "this period only" value after "drop the current period"', () => {
      // 900 for Oct 23 – Nov 24 (estimated) only; the November salary comes late, on 27 Nov.
      const thisOnly: Versions = [
        { from: '2026-10-01', value: limited(700) },
        { from: '2026-10-23', value: limited(900) },
        { from: '2026-11-25', value: limited(700) },
      ]
      const at = (versions: Versions) =>
        periodFrom(
          compute({
            ...WEEKS,
            historyLength: Infinity,
            today: '2026-11-28',
            shownDate: '2026-11-28',
            budgets: [budget('food')],
            budgetVersions: versions.map((v) => version('food', v.from, v.value)),
            transactions: [earn('2026-10-23', 3000, 'Salary'), earn('2026-11-27', 3000, 'Salary')],
          }),
          '2026-10-23',
        )
      expect(at(thisOnly)?.settings.limit).toEqual(EUR(900))
      const archived = archiveVersions(thisOnly, 'drop_current', '2026-11-27', '2026-11-28', null)
      const after = at(archived)
      expect(after?.period.end).toBe('2026-11-26')
      expect(after?.settings.limit).toEqual(EUR(900))
    })

    it('lets a stretch saved for a later day win over a change that lands in it', () => {
      // Weeks "from the next period" saved at the estimated 23 Oct; a change from
      // 20 Oct is nearest the payday the late salary starts, 27 Oct, inside the
      // weeks: the weeks, saved for the later day, keep their own settings.
      const r = run([
        { from: '2026-09-25', value: limited(700) },
        { from: '2026-10-20', value: limited(800) },
        { from: '2026-10-23', value: { ...PAYDAY_FOOD, period_id: id('week'), limit: EUR(150) } },
      ])
      const weeks = periodFrom(r, '2026-11-02')
      expect([weeks?.settings.period_id, weeks?.settings.limit]).toEqual([id('week'), EUR(150)])
      expect(periodFrom(r, '2026-09-25')?.settings.limit).toEqual(EUR(700))
    })
  })

  it('keeps the running period\'s settings when archived with "stop today"', () => {
    // 800 "from the next period" saved at the estimated 25 Nov; the salary comes
    // early, on 20 Nov, so 800 applies from 20 Nov. Stopping today (26 Nov) cuts
    // that period short; it keeps 800.
    const PAYDAY_FOOD = settings({ rule: tagRule('Food'), period_id: id('payday') })
    const versions = [
      { from: '2026-10-01', value: PAYDAY_FOOD },
      { from: '2026-11-25', value: { ...PAYDAY_FOOD, limit: EUR(800) } },
    ]
    const shown = (vs: { from: string; value: BudgetSettings | null }[]) =>
      shownOf(
        compute({
          ...PAYDAY,
          today: '2026-11-26',
          shownDate: '2026-11-26',
          budgets: [budget('food')],
          budgetVersions: vs.map((v) => version('food', v.from, v.value)),
          transactions: [earn('2026-10-23', 3000, 'Salary'), earn('2026-11-20', 3000, 'Salary')],
        }),
        'food',
      )
    expect(shown(versions).period.start).toBe('2026-11-20')
    expect(shown(versions).settings.limit).toEqual(EUR(800))
    const stopped = shown(archiveVersions(versions, 'stop_today', '2026-11-20', '2026-11-26', null))
    expect(stopped.period).toMatchObject({
      start: '2026-11-20',
      end: '2026-11-26',
      cut_short: true,
    })
    expect(stopped.settings.limit).toEqual(EUR(800))
  })

  it("snaps a change to its named period's starts, not the budget's own start", () => {
    // Food joins calendar months on 10 Nov. A change from 20 Nov is nearer 1 Dec
    // (11 days) than 1 Nov (19 days): it applies from December; Nov 10 – 30 keeps 700.
    const r = (shownDate: string) =>
      compute({
        budgets: [budget('food')],
        budgetVersions: [
          version('food', '2026-11-10', FOOD),
          version('food', '2026-11-20', settings({ rule: tagRule('Food'), limit: EUR(800) })),
        ],
        shownDate,
      })
    expect(shownOf(r('2026-11-14'), 'food').period.start).toBe('2026-11-10')
    expect(shownOf(r('2026-11-14'), 'food').settings.limit).toEqual(EUR(700))
    expect(shownOf(r('2026-12-05'), 'food').settings.limit).toEqual(EUR(800))
    // A change from 12 Nov is nearest 1 Nov, before Food joined: it applies from
    // 10 Nov, so Food still keeps nothing out before it joined.
    const early = compute({
      budgets: [budget('food'), budget('other')],
      budgetVersions: [
        version('food', '2026-11-10', FOOD),
        version('food', '2026-11-12', settings({ rule: tagRule('Food'), limit: EUR(800) })),
        version('other', '2026-10-01', FOOD),
      ],
      arrangements: [
        arrangementVersion('2026-01-01', {
          groups: [group('first', 'shared', { kind: 'keep_out_all' }, ['food'])],
          ungrouped: [id('other')],
        }),
      ],
      transactions: [spend('2026-11-05', 40, 'Food')],
    })
    expect(shownOf(early, 'food').settings.limit).toEqual(EUR(800))
    expect(shownOf(early, 'other').spent.value).toBe(40)
  })

  it('gives a budget with no period its latest limit and currency for its one period', () => {
    const r = compute({
      budgets: [budget('fund')],
      budgetVersions: [
        version('fund', '2026-10-01', settings({ period_id: null, limit: EUR(1000) })),
        version('fund', '2026-11-20', settings({ period_id: null, limit: EUR(1200) })),
      ],
    })
    expect(shownOf(r, 'fund').period).toMatchObject({ start: '2026-10-01', end: null })
    expect(shownOf(r, 'fund').settings.limit).toEqual(EUR(1200))
    expect(shownOf(r, 'fund').ledger.available).toBe(1200)
  })

  // Final review L4: a budget with no period has one period, so a change of what it counts
  // cannot wait for a next one: it counts from its own day, for the budget and for the groups
  // and rules that read it; a past period of another budget never moves (design §2).
  it("applies a change of what a budget with no period counts from the change's day", () => {
    const maxCard = { account_id__from: id('maxcard') }
    const october = spend('2026-10-10', 40, 'Food', maxCard)
    const today = spend('2026-11-14', 30, 'Food', maxCard)
    const max = settings({ rule: tagRule('max'), period_id: null, limit: EUR(100) })
    const orCard = {
      ...max,
      rule: {
        type: 'any' as const,
        negated: false,
        children: [tagRule('max'), { type: 'account' as const, id: id('maxcard'), negated: false }],
      },
      limit: EUR(150),
    }
    const r = compute({
      ...grouped(),
      budgetVersions: [
        version('max', '2026-01-01', max),
        version('max', '2026-11-14', orCard),
        version('food', '2026-01-01', FOOD),
      ],
      transactions: [october, spend('2026-10-12', 60, 'Food'), today],
    })
    // Food's October keeps Max's card spending: Max's rule did not name the card then.
    const foodOctober = view(r, 'food').history.find((p) => p.period.start === '2026-10-01')!
    expect(foodOctober.by_end.value).toBe(100)
    // From the change's day on, Max's money counts the card and keeps it out of Food.
    expect(placementOf(view(r, 'food'), today)?.reason).toMatchObject({ kind: 'kept_out' })
    expect(shownOf(r, 'max').spent.value).toBe(30)
    expect(shownOf(r, 'max').settings.limit).toEqual(EUR(150))
  })

  // Final re-review, New Breakage 1: its one period starts at the budget's start, yet what it
  // counts changed from the change's day, so its page and its form go by the date shown.
  it('a budget with no period shows the settings in effect on the shown date, with its one limit', () => {
    const fund = (shownDate: string) =>
      compute({
        shownDate,
        budgets: [budget('fund')],
        budgetVersions: [
          version(
            'fund',
            '2026-01-01',
            settings({ period_id: null, rule: tagRule('food'), limit: EUR(100) }),
          ),
          version(
            'fund',
            '2026-11-14',
            settings({ period_id: null, rule: tagRule('furniture'), limit: EUR(150) }),
          ),
        ],
      })
    const today = shownOf(fund('2026-11-14'), 'fund')
    expect(today.period).toMatchObject({ start: '2026-01-01', end: null })
    expect(today.settings.rule).toEqual(tagRule('furniture'))
    expect(today.settings.limit).toEqual(EUR(150))
    const before = shownOf(fund('2026-11-01'), 'fund')
    expect(before.settings.rule).toEqual(tagRule('food'))
    expect(before.settings.limit).toEqual(EUR(150))
  })

  // Coordinator's ruling on Task 0a: archived too, its one period shows the date's settings.
  it('a budget with no period changed from today on, then stopped today, shows the new rule today', () => {
    const r = compute({
      budgets: [budget('fund')],
      budgetVersions: [
        version(
          'fund',
          '2026-01-01',
          settings({ period_id: null, rule: tagRule('food'), limit: EUR(100) }),
        ),
        version(
          'fund',
          '2026-11-14',
          settings({ period_id: null, rule: tagRule('furniture'), limit: EUR(150) }),
        ),
        version('fund', '2026-11-15', null),
      ],
    })
    const today = shownOf(r, 'fund')
    expect(today.period).toMatchObject({ start: '2026-01-01', end: '2026-11-14' })
    expect(today.settings.rule).toEqual(tagRule('furniture'))
    expect(today.settings.limit).toEqual(EUR(150))
  })

  // Coordinator's ruling on Task 0a (step 1 ruling L4): in a budget with no period, each row
  // counts by the settings of its own counting day, whether later-dated rows count included.
  it('a budget with no period counts a later-dated row by the settings of its own day', () => {
    const laterDated = (on: boolean) =>
      settings({ period_id: null, rule: tagRule('Food'), options: { ...OPTIONS, later_dated: on } })
    const transactions = [
      spend('2026-11-10', 10, 'Food'),
      spend('2026-11-16', 20, 'Food'),
      spend('2026-11-20', 30, 'Food'),
    ]
    // Turned off from today on: neither row dated after today counts.
    const off = compute({
      budgets: [budget('fund')],
      budgetVersions: [
        version('fund', '2026-01-01', laterDated(true)),
        version('fund', '2026-11-14', laterDated(false)),
      ],
      transactions,
    })
    expect(shownOf(off, 'fund').booked.value).toBe(0)
    expect(shownOf(off, 'fund').by_end.value).toBe(10)
    expect(view(off, 'fund').rows.map((row) => row.counting_date)).toEqual(['2026-11-10'])
    // Turned off from 18 Nov: the row of 16 Nov counts, the one of 20 Nov does not, whatever
    // the settings on the budget's start or on the date shown say.
    const fromLater = compute({
      budgets: [budget('fund')],
      budgetVersions: [
        version('fund', '2026-01-01', laterDated(true)),
        version('fund', '2026-11-18', laterDated(false)),
      ],
      transactions,
    })
    expect(shownOf(fromLater, 'fund').booked.value).toBe(20)
    expect(view(fromLater, 'fund').rows.map((row) => row.counting_date)).toEqual([
      '2026-11-10',
      '2026-11-16',
    ])
  })

  it("applies an archived budget's rule as written to a rule that names it", () => {
    const r = compute({
      budgets: [budget('eating_out'), budget('dining')],
      budgetVersions: [
        version('eating_out', '2026-10-01', settings({ rule: tagRule('Restaurants') })),
        version('eating_out', '2026-11-01', null),
        version('dining', '2026-10-01', settings({ rule: budgetRule('eating_out') })),
      ],
      transactions: [spend('2026-11-05', 30, 'Restaurants'), spend('2026-11-06', 20, 'Groceries')],
    })
    expect(view(r, 'eating_out').shown).toBeNull()
    expect(shownOf(r, 'dining').spent.value).toBe(30)
  })

  it("evaluates a budget's rule as its own, so a loop sync made matches nothing there", () => {
    // A's rule is "budget B", B's is "not budget A": evaluated as B's, the
    // "budget B" inside A matches nothing, so "not A" holds.
    const r = compute({
      budgets: [budget('A'), budget('B')],
      budgetVersions: [
        version('A', '2026-10-01', settings({ rule: budgetRule('B') })),
        version('B', '2026-10-01', settings({ rule: budgetRule('A', true) })),
      ],
      transactions: [spend('2026-11-05', 10, 'Groceries')],
    })
    expect(shownOf(r, 'B').spent.value).toBe(10)
  })

  it('names a missing rate', () => {
    const r = compute({ ...food(), transactions: [...NOVEMBER, spendKzt('2026-11-06', 5000)] })
    const shown = shownOf(r, 'food')
    expect(shown.spent).toMatchObject({ value: 430, relation: '≥', missing_rates: ['KZT'] })
    expect(shown.by_end.missing_rates).toEqual(['KZT'])
    // What is available lacks no rate: nothing feeds its pile (final review P3).
    expect(shown.available_missing_rates).toEqual([])
    expect(r.rates_needed).toContainEqual({ day: '2026-11-06', from: 'KZT', to: 'EUR' })

    const october = [spend('2026-10-10', 100, 'Food'), spendKzt('2026-10-12', 5000)]
    const kept = compute({
      ...food(settings({ rule: tagRule('Food'), carry_over: { ...DROP, leftover: OWN } })),
      transactions: october,
    })
    expect(view(kept, 'food').previous?.by_end.missing_rates).toEqual(['KZT'])
    expect(view(kept, 'food').previous?.available_missing_rates).toEqual([])
    expect(shownOf(kept, 'food').spent.missing_rates).toEqual([])
    expect(shownOf(kept, 'food').available_missing_rates).toEqual(['KZT'])
    // Dropped, October's leftover feeds nothing: November is exact.
    expect(
      shownOf(compute({ ...food(), transactions: october }), 'food').available_missing_rates,
    ).toEqual([])
  })

  it('carries the converted part of a period with no number, naming what it lacks', () => {
    // October: 100 EUR spent, 5000 KZT spent and 2000 KZT refunded, no KZT rate:
    // amounts of both signs left out give no number at all (plan call 38).
    const refund = spendKzt('2026-10-14', 2000)
    const october = [
      spend('2026-10-10', 100, 'Food'),
      spendKzt('2026-10-12', 5000),
      { ...refund, account_id__from: null, account_id__to: id('kaspi') },
    ]
    const r = compute({
      ...food(settings({ rule: tagRule('Food'), carry_over: { ...DROP, leftover: OWN } })),
      transactions: october,
    })
    expect(view(r, 'food').previous?.by_end).toMatchObject({ value: null, missing_rates: ['KZT'] })
    expect(view(r, 'food').previous?.ledger.result).toBe(600)
    expect(shownOf(r, 'food').ledger.available).toBe(1300)
    expect(shownOf(r, 'food').available_missing_rates).toEqual(['KZT'])
  })

  it('TZ-09.3 gives a journey with no start no period, and one with a start its dates', () => {
    const trip = (start: string | null): Partial<EngineSnapshot> => ({
      periods: [namedPeriod('trip')],
      periodVersions: [
        periodVersion('trip', '2020-01-01', { kind: 'journey', journey_id: id('lisbon') }),
      ],
      budgets: [budget('lisbon')],
      budgetVersions: [
        version(
          'lisbon',
          '2026-10-01',
          settings({ rule: tagRule('lisbon'), period_id: id('trip') }),
        ),
      ],
      journeyDates: new Map([[id('lisbon'), { start, end: '2026-11-20' }]]),
    })
    expect(view(compute(trip(null)), 'lisbon').shown).toBeNull()
    expect(shownOf(compute(trip('2026-11-01')), 'lisbon').period).toMatchObject({
      start: '2026-11-01',
      end: '2026-11-20',
    })
  })

  it('asks only for days up to today with no rate of their own', () => {
    const r = compute({
      ...food(),
      rates: RateHistory.fromApplied([applied('2026-11-01', 'EUR', 'KZT', 500)]),
      transactions: [
        spendKzt('2026-11-01', 1000),
        spendKzt('2026-11-06', 5000),
        spendKzt('2026-11-20', 2500),
      ],
    })
    expect(r.rates_needed).toEqual([{ day: '2026-11-06', from: 'KZT', to: 'EUR' }])
    // The newest earlier rate converts meanwhile: 2 + 10 + 5 EUR.
    expect(shownOf(r, 'food').by_end).toMatchObject({ relation: '≈', missing_rates: [] })
    expect(shownOf(r, 'food').by_end.value).toBeCloseTo(17, 9)
  })

  it('lists history newest first, at most historyLength', () => {
    const months: [string, number][] = [
      ['2026-05-10', 598],
      ['2026-06-10', 640],
      ['2026-07-10', 700],
      ['2026-08-10', 580],
      ['2026-09-10', 655],
      ['2026-10-10', 612],
    ]
    const over = {
      ...food(FOOD, '2025-09-01'),
      transactions: months.map(([d, u]) => spend(d, u, 'Food')),
    }
    const v = view(compute(over), 'food')
    expect(v.history).toHaveLength(12)
    expect(v.history[0]?.period.start).toBe('2026-10-01')
    expect(v.history[11]?.period.start).toBe('2025-11-01')
    expect(view(compute({ ...over, historyLength: Infinity }), 'food').history).toHaveLength(14)
  })

  // Design §7 and the final review (L5): the median of the last six complete, full-length
  // periods of the named period, before the budget's start included, counted with the rule as
  // drafted; cut-short periods are left out.
  describe('suggestionOf', () => {
    const SIX: [string, number][] = [
      ['2026-05-10', 598],
      ['2026-06-10', 640],
      ['2026-07-10', 700],
      ['2026-08-10', 580],
      ['2026-09-10', 655],
      ['2026-10-10', 612],
    ]
    const spending = SIX.map(([d, u]) => spend(d, u, 'Food'))

    it('suggests for a new budget from the spending before it exists', () => {
      // November, the period holding today, is not complete: its spending is left out.
      const s = snapshot({ tags: TAGS, transactions: [...spending, ...NOVEMBER.slice(1)] })
      expect(suggestionOf(s, FOOD, null)).toEqual({ value: 630, periods: 6 })
      // The rule as drafted: nothing is spent in Groceries.
      expect(suggestionOf(s, settings({ rule: tagRule('Groceries') }), null)).toEqual({
        value: 0,
        periods: 6,
      })
      // No named period, no periods to take a median of.
      expect(suggestionOf(s, settings({ rule: tagRule('Food'), period_id: null }), null)).toBeNull()
    })

    it('says how many periods it used: all there are up to six', () => {
      const months = (from: number, to: number) =>
        Array.from({ length: to - from + 1 }, (_, i) => {
          const m = from + i
          return spend(`2026-${String(m).padStart(2, '0')}-10`, 100 + m, 'Food')
        })
      const four = snapshot({ tags: TAGS, transactions: [...months(7, 10), ...NOVEMBER.slice(1)] })
      expect(suggestionOf(four, FOOD, null)?.periods).toBe(4)
      const ten = snapshot({
        tags: TAGS,
        transactions: [...months(1, 10), ...NOVEMBER.slice(1)],
      })
      expect(suggestionOf(ten, FOOD, null)?.periods).toBe(6)
    })

    it('GAUGE-17.3 an older complete period takes the place of one lacking a rate', () => {
      // Seven complete months, April to October; October's tenge have no rate to EUR.
      const months: [string, number][] = [
        ['2026-04-10', 400],
        ['2026-05-10', 500],
        ['2026-06-10', 520],
        ['2026-07-10', 480],
        ['2026-08-10', 560],
        ['2026-09-10', 600],
        ['2026-10-10', 900],
      ]
      const s = snapshot({
        tags: TAGS,
        transactions: [...months.map(([d, u]) => spend(d, u, 'Food')), spendKzt('2026-10-12', 5000)],
      })
      // April to September: 400, 480, 500, 520, 560, 600; the median 510.
      // (Without April the five left would give 520; October counted at its
      // partial 900 € instead of April, 540.)
      expect(suggestionOf(s, FOOD, null)).toEqual({ value: 510, periods: 6 })
    })

    it('GAUGE-17.3 with fewer than six complete periods holding a rate, the median takes those it has', () => {
      // Four complete months (July to October), the newest lacking a rate: three count.
      const months: [string, number][] = [
        ['2026-07-10', 300],
        ['2026-08-10', 500],
        ['2026-09-10', 400],
        ['2026-10-10', 900],
      ]
      const s = snapshot({
        tags: TAGS,
        transactions: [...months.map(([d, u]) => spend(d, u, 'Food')), spendKzt('2026-10-12', 5000)],
      })
      expect(suggestionOf(s, FOOD, null)).toEqual({ value: 400, periods: 3 })
    })

    it('GAUGE-17.3 when no complete period has a rate there is no suggestion', () => {
      const s = snapshot({
        tags: TAGS,
        transactions: [spendKzt('2026-09-10', 5000), spendKzt('2026-10-12', 5000)],
      })
      expect(suggestionOf(s, FOOD, null)).toBeNull()
    })

    it("counts whole periods of the named period, not a budget's first one cut short", () => {
      // Food starts on 14 Oct: its own October is cut short, the named period's is not.
      const s = snapshot({
        tags: TAGS,
        ...food(FOOD, '2026-10-14'),
        transactions: [spend('2026-10-03', 300, 'Food'), spend('2026-10-20', 100, 'Food')],
      })
      expect(suggestionOf(s, FOOD, id('food'))?.value).toBe(400)
    })

    it('leaves out the periods the calendar cuts short', () => {
      // Weeks restarting on the 1st: 29–31 Oct is cut short and left out.
      const weeks = snapshot({
        tags: TAGS,
        periods: [namedPeriod('mw')],
        periodVersions: [periodVersion('mw', '2020-01-01', { kind: 'month_weeks' })],
        today: '2026-11-03',
        shownDate: '2026-11-03',
        transactions: [
          ['2026-10-02', 70],
          ['2026-10-09', 80],
          ['2026-10-16', 90],
          ['2026-10-23', 100],
          ['2026-10-30', 10],
        ].map(([d, u]) => spend(d as string, u as number, 'Food')),
      })
      const weekly = settings({ rule: tagRule('Food'), period_id: id('mw') })
      expect(suggestionOf(weeks, weekly, null)).toEqual({ value: 90, periods: 4 }) // median of 70, 80, 90, 100: 85 → 90
    })

    it('takes a definition for a period the save makes', () => {
      const s = snapshot({ tags: TAGS, periods: [], periodVersions: [], transactions: spending })
      const made = settings({ rule: tagRule('Food'), period_id: id('made-on-save') })
      expect(suggestionOf(s, made, null)).toBeNull()
      expect(suggestionOf(s, made, null, CALENDAR_MONTH)?.value).toBe(630)
    })
  })

  describe('previewOf', () => {
    const NOV: PeriodRange = {
      start: '2026-11-01',
      end: '2026-11-30',
      cut_short: false,
      full_days: 30,
      estimated: false,
    }

    it('counts the parts the rule and flow list, before groups and overrides', () => {
      const forcedOut = NOVEMBER[1]!
      const s = snapshot({
        tags: TAGS,
        ...grouped(),
        transactions: NOVEMBER,
        overrides: [override('food', forcedOut.id, 'out')],
      })
      // The engine leaves the forced-out row out of Food's own total...
      expect(shownOf(createBudgetEngine().compute(s), 'food').spent.value).toBe(330)
      // ...but the preview of Food's rule still counts it.
      const preview = previewOf(s, FOOD, NOV, id('food'))
      expect(preview.transactions).toBe(3)
      expect(preview.total.value).toBe(430)
      expect(preview.total.exact).toEqual(EUR(430))
    })

    it('TZ-07.4 leaves out what its flow does not count, and rows after today with later_dated off', () => {
      const salary = earn('2026-11-03', 3000, 'Salary')
      const later = spend('2026-11-20', 50, 'Food')
      const s = snapshot({ tags: TAGS, transactions: [...NOVEMBER, salary, later] })
      const any = settings({ rule: ANY_TRANSACTION })
      expect(previewOf(s, any, NOV, null)).toMatchObject({
        transactions: 4,
        total: { value: 480 },
      })
      const upToToday = settings({
        rule: ANY_TRANSACTION,
        options: { ...OPTIONS, later_dated: false },
      })
      expect(previewOf(s, upToToday, NOV, null)).toMatchObject({
        transactions: 3,
        total: { value: 430 },
      })
    })

    it("takes another budget's rule as the engine applies it, not as saved", () => {
      // Eating out is on a payday month; its rule was changed from the
      // expected payday, 25 Nov. The salary came early, on 20 Nov, so the
      // engine applies the new rule (Groceries) from 20 Nov. A row on 22 Nov
      // only the new rule matches: Food, counting "Eating out's rule", has it.
      const viaEating = settings({ rule: budgetRule('eating') })
      const groceries = spend('2026-11-22', 30, 'Groceries')
      const s = snapshot({
        tags: TAGS,
        today: '2026-11-23',
        shownDate: '2026-11-23',
        ...PAYDAY,
        periods: [namedPeriod('month'), ...PAYDAY.periods!],
        periodVersions: [
          periodVersion('month', '2020-01-01', CALENDAR_MONTH),
          ...PAYDAY.periodVersions!,
        ],
        budgets: [budget('eating'), budget('food')],
        budgetVersions: [
          version(
            'eating',
            '2026-10-01',
            settings({ rule: tagRule('Restaurants'), period_id: id('payday') }),
          ),
          version(
            'eating',
            '2026-11-25',
            settings({ rule: tagRule('Groceries'), period_id: id('payday') }),
          ),
          version('food', '2026-10-01', viaEating),
        ],
        transactions: [earn('2026-11-20', 3000, 'Salary'), groceries],
      })
      const engine = createBudgetEngine()
      const r = engine.compute(s)
      expect(shownOf(r, 'eating').period.start).toBe('2026-11-20')
      expect(shownOf(r, 'eating').settings.rule).toEqual(tagRule('Groceries'))
      expect(shownOf(r, 'food').by_end.value).toBe(30)

      const preview = engine.preview(s, viaEating, shownOf(r, 'food').period, id('food'))
      expect(preview.transactions).toBe(1)
      expect(preview.total.value).toBe(30)
      // The standalone function counts the same, on an engine of its own.
      expect(previewOf(s, viaEating, shownOf(r, 'food').period, id('food')).total.value).toBe(30)
    })

    describe('what other rules keep out', () => {
      // Food over November: 50 + 20 + a 30 EUR lunch tagged #max, which Max (Personal, keeps out
      // every group below) counts first.
      const lunch = spend('2026-11-12', 30, 'Food', { tags: [id('max')] })
      const rows = [spend('2026-11-02', 50, 'Food'), spend('2026-11-05', 20, 'Food'), lunch]

      it('names what groups above keep out, and the rest is what the page counts', () => {
        const s = snapshot({ tags: TAGS, ...grouped(), transactions: rows })
        const preview = previewOf(s, FOOD, NOV, id('food'))
        expect(preview.transactions).toBe(3)
        expect(preview.total.value).toBe(100)
        expect(preview.kept_out.value).toBe(30)
        expect(preview.kept_out.exact).toEqual(EUR(30))
        const shown = shownOf(createBudgetEngine().compute(s), 'food')
        expect(preview.total.value! - preview.kept_out.value!).toBe(
          shown.spent.value! + shown.booked.value!,
        )
        // The store's engine asks the same through the arrangement in effect (no group given).
        expect(createBudgetEngine().preview(s, FOOD, NOV, id('food')).kept_out.value).toBe(30)
      })

      it('gives a new budget in Household the same keep-out', () => {
        const s = snapshot({ tags: TAGS, ...grouped(), transactions: rows })
        const preview = previewOf(s, FOOD, NOV, null, id('household'))
        expect(preview.total.value).toBe(100)
        expect(preview.kept_out.value).toBe(30)
      })

      it('has a new budget in Personal after Max lose Max parts to once', () => {
        const s = snapshot({ tags: TAGS, ...grouped(), transactions: rows })
        const preview = previewOf(s, FOOD, NOV, null, id('personal'))
        expect(preview.kept_out.value).toBe(30)
        // With no group given a new budget sits below the groups, which Personal keeps out.
        expect(previewOf(s, FOOD, NOV, null).kept_out.value).toBe(30)
      })

      it('places a part on its accounted date, as the page does, whatever the draft dates by', () => {
        // Happened 30 Oct, accounted 2 Nov; Personal is above Household from 1 Nov only.
        const late = spend('2026-10-30', 12, 'Food', {
          tags: [id('max')],
          date_override: noon('2026-11-02'),
        })
        const byHappened = settings({
          rule: tagRule('Food'),
          options: { ...OPTIONS, date: 'happened' },
        })
        const s = snapshot({
          tags: TAGS,
          ...grouped(),
          budgetVersions: [
            version('max', '2026-10-01', settings({ rule: tagRule('max') })),
            version('food', '2026-10-01', byHappened),
          ],
          arrangements: [
            arrangementVersion('2026-01-01', {
              groups: [HOUSEHOLD, TRIPS],
              ungrouped: [id('max')],
            }),
            arrangementVersion('2026-11-01', {
              groups: [PERSONAL, HOUSEHOLD, TRIPS],
              ungrouped: [],
            }),
          ],
          transactions: [late],
          shownDate: '2026-10-31',
        })
        const october: PeriodRange = { ...NOV, start: '2026-10-01', end: '2026-10-31' }
        // The page keeps it out of Food (placed on the accounted day)...
        expect(
          placementOf(view(createBudgetEngine().compute(s), 'food'), late)?.reason,
        ).toMatchObject({ kind: 'kept_out' })
        // ...so the form says the same.
        expect(previewOf(s, byHappened, october, id('food')).kept_out.value).toBe(12)
      })

      it('tells a draft moved out of its group (null) from the group as saved (left out)', () => {
        const s = snapshot({ tags: TAGS, ...grouped(), transactions: rows })
        // Food is saved in Household, below Personal: its lunch is kept out.
        expect(previewOf(s, FOOD, NOV, id('food')).kept_out.value).toBe(30)
        expect(previewOf(s, FOOD, NOV, id('food'), undefined).kept_out.value).toBe(30)
        // Moved below the groups, it is kept out too (Personal keeps out every group)...
        expect(previewOf(s, FOOD, NOV, id('food'), null).kept_out.value).toBe(30)
        // ...so use a Personal that keeps out Household alone: only the saved group is kept out.
        const narrow = group(
          'personal',
          'once',
          { kind: 'keep_out', group_ids: [id('household')] },
          ['max'],
        )
        const t = snapshot({
          tags: TAGS,
          ...grouped(),
          arrangements: [
            arrangementVersion('2026-01-01', { groups: [narrow, HOUSEHOLD, TRIPS], ungrouped: [] }),
          ],
          transactions: rows,
        })
        expect(previewOf(t, FOOD, NOV, id('food')).kept_out.value).toBe(30)
        expect(previewOf(t, FOOD, NOV, id('food'), null).kept_out.value).toBe(0)
      })

      it('keeps out nothing where no other rule counts a part', () => {
        const alone = snapshot({ tags: TAGS, ...food(), transactions: rows })
        expect(previewOf(alone, FOOD, NOV, id('food')).kept_out.value).toBe(0)
      })
    })

    it('reuses what compute worked out: a preview reads no list again', () => {
      // Counts how often the transactions are filtered to the live ones: once per new list.
      let filtered = 0
      const transactions = new Proxy([...NOVEMBER], {
        get(target, key, receiver) {
          if (key === 'filter') filtered++
          return Reflect.get(target, key, receiver) as unknown
        },
      })
      const s = snapshot({ tags: TAGS, ...food(), transactions })
      const engine = createBudgetEngine()
      engine.compute(s)
      expect(filtered).toBe(1)
      const first = engine.preview({ ...s }, FOOD, NOV, id('food'))
      const again = engine.preview({ ...s }, settings({ rule: ANY_TRANSACTION }), NOV, null)
      expect(filtered).toBe(1)
      expect(first).toMatchObject({ transactions: 3, total: { value: 430 } })
      expect(again).toMatchObject({ transactions: 3, total: { value: 430 } })
    })

    it("matches another budget's rule, and a rule reaching its owner matches nothing there", () => {
      const s = snapshot({ tags: TAGS, ...food(), transactions: NOVEMBER })
      const viaFood = settings({ rule: budgetRule('food') })
      expect(previewOf(s, viaFood, NOV, id('eating_out')).transactions).toBe(3)
      expect(previewOf(s, viaFood, NOV, id('food')).transactions).toBe(0)
    })
  })

  it('gives each budget its periods for a range', () => {
    const s = snapshot({ tags: TAGS, ...food() })
    expect(periodsOf(s, id('food'), '2026-09-01', '2026-12-31').map((p) => p.start)).toEqual([
      '2026-10-01',
      '2026-11-01',
      '2026-12-01',
    ])
  })

  it('returns the same result for an unchanged snapshot', () => {
    const engine = createBudgetEngine()
    const s = snapshot({ tags: TAGS, ...food(), transactions: NOVEMBER })
    const first = engine.compute(s)
    expect(engine.compute(s)).toBe(first)
    expect(engine.compute({ ...s })).toBe(first)
  })
})

describe('in_range: the periods of the calendar shown', () => {
  /** `monthGrid('2026-11-14')`'s days: Monday 26 Oct to Sunday 6 Dec. */
  const NOVEMBER_GRID = { from: '2026-10-26', to: '2026-12-06' }
  /** `monthGrid('2026-10-10')`'s days: Monday 28 Sep to Sunday 1 Nov. */
  const OCTOBER_GRID = { from: '2026-09-28', to: '2026-11-01' }

  const startsOf = (result: EngineResult, budgetId: string) =>
    result.in_range.get(id(budgetId))!.map((p) => p.period.start)

  it("works out a weekly budget's periods over the range, past the shown period", () => {
    const r = compute({
      budgets: [budget('weekly')],
      budgetVersions: [version('weekly', '2026-10-01', settings({ period_id: id('week') }))],
      shownDate: '2026-11-03',
      rangeShown: NOVEMBER_GRID,
    })
    // Without the range, the periods stop at the one holding 9 Nov (the shown week's end, plus one).
    expect(startsOf(r, 'weekly')).toEqual([
      '2026-10-26',
      '2026-11-02',
      '2026-11-09',
      '2026-11-16',
      '2026-11-23',
      '2026-11-30',
    ])
    const periods = r.in_range.get(id('weekly'))!
    expect(periods[periods.length - 1]!.ledger.available).toBe(700)
  })

  it('hands out the same objects as shown and history', () => {
    const r = compute({ ...grouped(), transactions: NOVEMBER, rangeShown: NOVEMBER_GRID })
    const food = view(r, 'food')
    const inRange = r.in_range.get(id('food'))!
    expect(startsOf(r, 'food')).toEqual(['2026-10-01', '2026-11-01', '2026-12-01'])
    expect(inRange[1]).toBe(food.shown)
    expect(inRange[0]).toBe(food.history[0])
  })

  it("a period running past the range's last day has what List shows for it", () => {
    // Weekly Groceries sends its leftover to Max's monthly pile; today 24 Nov.
    const s: Partial<EngineSnapshot> = {
      today: '2026-11-24',
      budgets: [budget('max'), budget('weekly')],
      budgetVersions: [
        version('max', '2026-10-01', settings({ rule: tagRule('max') })),
        version(
          'weekly',
          '2026-10-01',
          settings({
            rule: tagRule('Groceries'),
            limit: EUR(50),
            period_id: id('week'),
            carry_over: { ...DROP, leftover: { to: 'budget', budget_id: id('max') } },
          }),
        ),
      ],
      transactions: [spend('2026-11-03', 20, 'Groceries'), spend('2026-11-17', 30, 'Groceries')],
    }
    const inRange = (shownDate: string, range: typeof NOVEMBER_GRID, start: string) =>
      compute({ ...s, shownDate, rangeShown: range })
        .in_range.get(id('max'))!
        .find((p) => p.period.start === start)
    const listed = (shownDate: string) => view(compute({ ...s, shownDate }), 'max').shown
    // Max's November, running, on October's grid (to 1 Nov): every week of November carries into it.
    expect(inRange('2026-10-10', OCTOBER_GRID, '2026-11-01')).toEqual(listed('2026-11-24'))
    // Max's December on November's grid (to 6 Dec).
    expect(inRange('2026-11-14', NOVEMBER_GRID, '2026-12-01')).toEqual(listed('2026-12-10'))
  })

  it('a range leaves every view, group total, dropped move and count as it was', () => {
    // The ledger is the one stage a longer horizon reaches: give it work on every route.
    const withLedgerWork = (shownDate: string): Partial<EngineSnapshot> => ({
      ...grouped(),
      budgets: ['max', 'food', 'eating_out', 'lisbon', 'weekly', 'fund'].map((b) => budget(b)),
      budgetVersions: [
        version('max', '2026-10-01', settings({ rule: tagRule('max') })),
        // Food keeps its own pile.
        version('food', '2026-10-01', { ...FOOD, carry_over: { ...DROP, leftover: OWN } }),
        version(
          'eating_out',
          '2026-10-01',
          settings({
            rule: tagRule('Restaurants'),
            limit: EUR(200),
            carry_over: { ...DROP, leftover: { to: 'budget', budget_id: id('max') } },
          }),
        ),
        version('lisbon', '2026-10-01', settings({ rule: tagRule('lisbon'), limit: EUR(1500) })),
        // Weekly Groceries: its leftover to the envelope, its overspend to Max's month.
        version(
          'weekly',
          '2026-10-01',
          settings({
            rule: tagRule('Groceries'),
            limit: EUR(50),
            period_id: id('week'),
            carry_over: {
              ...DROP,
              leftover: { to: 'budget', budget_id: id('fund') },
              overspend: { to: 'budget', budget_id: id('max') },
            },
          }),
        ),
        // An envelope: open-ended, it holds only what has landed by the date shown.
        version(
          'fund',
          '2026-10-01',
          settings({ flow: 'nothing', limit: null, period_id: null, pace: 'off' }),
        ),
      ],
      arrangements: [
        arrangementVersion('2026-01-01', {
          groups: [PERSONAL, HOUSEHOLD, TRIPS],
          ungrouped: [id('weekly'), id('fund')],
        }),
      ],
      moves: [
        move('m1', 50, ['food', '2026-10-05'], ['eating_out', '2026-10-05'], '2026-10-05'),
        // Into the envelope after each date shown and before its grid's last day.
        move('m2', 40, ['food', '2026-10-20'], ['fund', '2026-10-20'], '2026-10-20'),
        move('m3', 30, ['food', '2026-11-20'], ['fund', '2026-11-20'], '2026-11-20'),
        // From before Food's start: dropped.
        move('m4', 10, ['food', '2026-09-15'], ['fund', '2026-10-20'], '2026-09-15'),
      ],
      transactions: [
        ...NOVEMBER,
        // Tagged max: Max's group keeps them out of Food's.
        spend('2026-10-08', 25, 'Food', { tags: [id('max')] }),
        spend('2026-11-07', 40, 'Food', { tags: [id('max')] }),
        spend('2026-10-20', 20, 'Groceries'),
        spend('2026-11-03', 30, 'Groceries'),
        // Booked: the weeks of 23 Nov and 7 Dec overspend by 20, sent to Max's month.
        spend('2026-11-25', 70, 'Groceries'),
        spend('2026-12-09', 70, 'Groceries'),
      ],
      shownDate,
    })
    const cases = [
      // Without the range, the periods stop at the ones holding 1 Dec, so Max's
      // December never hears of the week of 7 Dec.
      { shownDate: '2026-11-14', range: NOVEMBER_GRID, max: '2026-12-01', carried: 180 },
      // Without the range, at the ones holding 21 Nov (move m3), so Max's
      // November never hears of the week of 23 Nov.
      { shownDate: '2026-10-10', range: OCTOBER_GRID, max: '2026-11-01', carried: 230 },
    ]
    for (const { shownDate, range, max, carried } of cases) {
      const engine = createBudgetEngine()
      const s = snapshot({ tags: TAGS, ...withLedgerWork(shownDate) })
      const without = engine.compute(s)
      const withRange = engine.compute({ ...s, rangeShown: range })
      // The range adds periods the run without it lacks: Max's month takes Eating out's
      // leftover less the 20 the week overspent.
      const maxPeriod = withRange.in_range.get(id('max'))!.find((p) => p.period.start === max)!
      expect(maxPeriod.ledger.carried_in).toBe(carried)
      expect(withRange.budgets).toEqual(without.budgets)
      expect(withRange.group_totals).toEqual(without.group_totals)
      expect(without.dropped_moves).toEqual(['m4'])
      expect(withRange.dropped_moves).toEqual(without.dropped_moves)
      // The same placements: opening the calendar starts no counts check.
      expect(withRange.counts).toBe(without.counts)
    }
  })

  it('keeps its result for a fresh but equal range', () => {
    const engine = createBudgetEngine()
    const s = snapshot({ tags: TAGS, ...food(), transactions: NOVEMBER })
    const first = engine.compute({ ...s, rangeShown: { ...NOVEMBER_GRID } })
    expect(engine.compute({ ...s, rangeShown: { ...NOVEMBER_GRID } })).toBe(first)
  })

  it('no range, nothing in range', () => {
    expect(compute({}).in_range.size).toBe(0)
    expect(compute({ ...food(), transactions: NOVEMBER }).in_range.size).toBe(0)
  })
})

/** A seeded PRNG: the same edits on every run. */
function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('the memoized engine', () => {
  it('memoized results equal a fresh computation after random edits', () => {
    const rnd = mulberry32(1)
    const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1))
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!
    const day = () => addDays('2026-08-01', int(0, 150))
    const BUDGETS = ['max', 'food', 'eating_out', 'lisbon', 'income', 'fund', 'weekly']
    const LIMITED = ['max', 'food', 'eating_out', 'weekly', 'income']
    const SCOPES: ChangeScope[] = ['from_this', 'from_next', 'this_only', 'all_history']

    const randomTx = (): Transaction => {
      const on = day()
      const category = pick(['Food', 'Restaurants', 'Groceries', 'Salary'])
      const units = int(1, 300)
      let t = rnd() < 0.75 ? spend(on, units, category) : earn(on, units, category)
      const currency = pick(['EUR', 'EUR', 'EUR', 'GEL', 'KZT'])
      if (currency !== 'EUR') {
        const amount = moneyAmount(units * 100, 2, currency)
        t = {
          ...t,
          amount__from: amount,
          amount__to: amount,
          categories: [part(category, units * 100, currency)],
        }
      }
      if (rnd() < 0.2) t = { ...t, tags: [id('max')] }
      if (rnd() < 0.2) t = { ...t, journey_id: id('lisbon') }
      if (rnd() < 0.15) t = { ...t, date_override: noon(addDays(on, int(-5, 5))) }
      return t
    }

    const rateRows: AppliedRate[] = [applied('2026-08-01', 'EUR', 'GEL', 3)]
    const arrangement: Arrangement = {
      groups: [PERSONAL, HOUSEHOLD, TRIPS],
      ungrouped: [id('income'), id('fund'), id('weekly')],
    }
    let s = snapshot({
      tags: TAGS,
      budgets: BUDGETS.map((b) => budget(b)),
      budgetVersions: [
        version(
          'max',
          '2026-08-01',
          settings({ rule: tagRule('max'), period_id: id('week'), limit: EUR(60) }),
        ),
        version('max', '2026-12-01', null),
        version(
          'food',
          '2026-08-01',
          settings({
            rule: tagRule('Food'),
            carry_over: { ...DROP, leftover: OWN, overspend: OWN },
          }),
        ),
        version(
          'eating_out',
          '2026-08-01',
          settings({
            rule: tagRule('Restaurants'),
            limit: EUR(200),
            carry_over: { ...DROP, leftover: { to: 'budget', budget_id: id('fund') } },
          }),
        ),
        version(
          'lisbon',
          '2026-08-01',
          settings({ rule: tagRule('lisbon'), limit: EUR(1500), period_id: id('trip') }),
        ),
        version(
          'income',
          '2026-08-01',
          settings({
            flow: 'income',
            limit_kind: 'at_least',
            limit: EUR(3000),
            period_id: id('payday'),
          }),
        ),
        version('fund', '2026-08-01', settings({ flow: 'nothing', limit: null, period_id: null })),
        version(
          'weekly',
          '2026-08-01',
          settings({
            rule: tagRule('Groceries'),
            currency: 'GEL',
            limit: moneyAmount(30000, 2, 'GEL'),
            period_id: id('week'),
          }),
        ),
      ],
      periods: [
        namedPeriod('month'),
        namedPeriod('week'),
        namedPeriod('payday'),
        namedPeriod('trip'),
      ],
      periodVersions: [
        periodVersion('month', '2020-01-01', CALENDAR_MONTH),
        periodVersion('week', '2020-01-01', {
          kind: 'calendar_weeks',
          every: 1,
          week_start: 1,
          cut_at_month_end: true,
          anchor: '2020-01-06',
        }),
        periodVersion('payday', '2020-01-01', payday(tagRule('Salary'))),
        periodVersion('trip', '2020-01-01', { kind: 'journey', journey_id: id('lisbon') }),
      ],
      arrangements: [arrangementVersion('2026-01-01', arrangement)],
      journeyDates: new Map([[id('lisbon'), { start: '2026-10-20', end: '2026-11-05' }]]),
      rates: RateHistory.fromApplied(rateRows),
      transactions: Array.from({ length: 40 }, randomTx),
    })

    /** A budget's versions as `versions.ts` takes them, by `from`. */
    const versionsOf = (b: string) =>
      s.budgetVersions
        .filter((v) => v.budget_id === b)
        .map((v) => ({ from: v.from, value: v.settings }))
        .sort((x, y) => (x.from < y.from ? -1 : 1))
    const write = (b: string, next: readonly { from: string; value: BudgetSettings | null }[]) => {
      s = {
        ...s,
        budgetVersions: [
          ...s.budgetVersions.filter((v) => v.budget_id !== b),
          ...next.map((v) => version(b, v.from, v.value)),
        ],
      }
    }
    /** The budget's periods ending before `day` whose settings or result changed, by range. */
    /**
     * The budget's periods ending before `day` that the edit changed: one with
     * the same range in its settings or result, one it cut short ("stop today"
     * cuts the running period) in its settings.
     */
    const changedBefore = (was: EngineResult, now: EngineResult, b: string, day: string) => {
      const ran = (r: EngineResult) => {
        const v = view(r, b)
        return [...v.history, ...(v.previous ? [v.previous] : []), ...(v.shown ? [v.shown] : [])]
      }
      const key = (p: BudgetPeriodView) => `${p.period.start}..${p.period.end}`
      const old = new Map(ran(was).map((p) => [key(p), p]))
      const oldByStart = new Map(ran(was).map((p) => [p.period.start, p]))
      return ran(now)
        .filter((p) => p.period.end !== null && p.period.end < day)
        .flatMap((p) => {
          const o = old.get(key(p))
          if (o !== undefined) {
            const same = sameValue(o.settings, p.settings) && o.ledger.result === p.ledger.result
            return same ? [] : [`${b} ${key(p)}`]
          }
          const uncut = oldByStart.get(p.period.start)
          return uncut === undefined || sameValue(uncut.settings, p.settings)
            ? []
            : [`${b} ${key(p)} (cut short)`]
        })
    }

    const engine = createBudgetEngine()
    let last = engine.compute(s)
    for (let i = 0; i < 60; i++) {
      // Archives, unarchives, period switches and off-boundary changes come twice as often.
      const kind = pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 11, 12, 12, 13, 13, 14, 14])
      let cut: { budget: string; day: string } | null = null
      if (kind <= 1) {
        s = { ...s, transactions: [...s.transactions, randomTx()] }
      } else if (kind === 2) {
        const at = int(0, s.transactions.length - 1)
        const changed = { ...randomTx(), id: s.transactions[at]!.id }
        s = { ...s, transactions: s.transactions.map((t, j) => (j === at ? changed : t)) }
      } else if (kind === 3) {
        const at = int(0, s.transactions.length - 1)
        s = { ...s, transactions: s.transactions.filter((_, j) => j !== at) }
      } else if (kind === 4) {
        const b = pick(LIMITED)
        const shown = view(last, b).shown
        const scope = shown === null ? 'all_history' : pick(SCOPES)
        const start = shown?.period.start ?? '2026-08-01'
        const nextStart = shown?.period.end ? addDays(shown.period.end, 1) : null
        const units = int(50, 900)
        const ownVersions = s.budgetVersions
          .filter((v) => v.budget_id === b)
          .map((v) => ({ from: v.from, value: v.settings }))
        const scopeOk =
          scope === 'all_history' ||
          ((scope === 'from_this' || nextStart !== null) && start >= ownVersions[0]!.from)
        const next = scopeOk
          ? applyChange(
              ownVersions,
              (x) => (x === null ? null : { ...x, limit: moneyAmount(units * 100, 2, x.currency) }),
              scope,
              start,
              nextStart,
              sameValue,
            )
          : ownVersions
        s = {
          ...s,
          budgetVersions: [
            ...s.budgetVersions.filter((v) => v.budget_id !== b),
            ...next.map((v) => version(b, v.from, v.value)),
          ],
        }
      } else if (kind === 5) {
        const side = (): [string, string] | null => (rnd() < 0.25 ? null : [pick(BUDGETS), day()])
        s = { ...s, moves: [...s.moves, move(`move-${i}`, int(10, 200), side(), side(), day())] }
      } else if (kind === 6) {
        const b = pick(BUDGETS)
        const t = pick(s.transactions)
        const force = pick(['in', 'out', null] as const)
        const others = s.overrides.filter((o) => o.budget_id !== b || o.transaction_id !== t.id)
        s = { ...s, overrides: force === null ? others : [...others, override(b, t.id, force)] }
      } else if (kind === 7) {
        const from = day()
        const groups =
          rnd() < 0.5
            ? [HOUSEHOLD, PERSONAL, TRIPS]
            : [{ ...PERSONAL, inside: 'shared' as const }, TRIPS, HOUSEHOLD]
        s = {
          ...s,
          arrangements: [
            ...s.arrangements.filter((a) => a.from !== from),
            arrangementVersion(from, { ...arrangement, groups }),
          ],
        }
      } else if (kind === 8) {
        s = { ...s, shownDate: addDays('2026-08-01', int(0, 200)) }
      } else if (kind === 9) {
        rateRows.push(applied(day(), 'EUR', pick(['GEL', 'KZT']), 2 + rnd() * 500))
        s = { ...s, rates: RateHistory.fromApplied(rateRows) }
      } else if (kind === 10) {
        s = { ...s, today: addDays(s.today, int(1, 10)) }
      } else if (kind === 11) {
        // Archive, as the store would: from the shown period, today or the next period.
        const b = pick(LIMITED)
        const own = versionsOf(b)
        const shown = view(last, b).shown
        const choice = pick(['drop_current', 'stop_today', 'stop_next'] as const)
        const nextStart = shown?.period.end ? addDays(shown.period.end, 1) : null
        const day =
          choice === 'drop_current'
            ? (shown?.period.start ?? null)
            : choice === 'stop_today'
              ? addDays(s.today, 1)
              : nextStart
        if (shown !== null && day !== null && day > own[0]!.from) {
          write(b, archiveVersions(own, choice, shown.period.start, s.today, nextStart))
          cut = { budget: b, day }
        }
      } else if (kind === 12) {
        // Unarchive an archived budget on its archive day or later.
        const archived = LIMITED.filter((b) => versionsOf(b).slice(-1)[0]!.value === null)
        if (archived.length > 0) {
          const b = pick(archived)
          const own = versionsOf(b)
          const day = addDays(own[own.length - 1]!.from, int(0, 60))
          write(b, unarchiveVersions(own, 'today', day, day, null, sameValue))
          cut = { budget: b, day }
        }
      } else if (kind === 13) {
        // Switch to another named period from the shown period or the next.
        const b = pick(LIMITED)
        const own = versionsOf(b)
        const shown = view(last, b).shown
        const scope = pick(['from_this', 'from_next'] as const)
        const nextStart = shown?.period.end ? addDays(shown.period.end, 1) : null
        const day = scope === 'from_this' ? (shown?.period.start ?? null) : nextStart
        if (shown !== null && day !== null && shown.period.start >= own[0]!.from) {
          const to = pick(['month', 'week', 'payday'].filter((p) => p !== shown.settings.period_id))
          write(
            b,
            applyChange(
              own,
              (x) => (x === null ? null : { ...x, period_id: id(to) }),
              scope,
              shown.period.start,
              nextStart,
              sameValue,
            ),
          )
          cut = { budget: b, day }
        }
      } else {
        // A limit change from a day that starts no period, as a moved salary or a
        // manual start leaves one: one of the last days before the shown period,
        // one of the days just before today, or any day.
        const b = pick(LIMITED)
        const own = versionsOf(b)
        const shownStart = view(last, b).shown?.period.start ?? null
        const near = pick([
          shownStart === null ? null : addDays(shownStart, -int(1, 3)),
          addDays(s.today, -int(0, 3)),
          null,
        ])
        const from =
          near !== null && near > own[0]!.from ? near : addDays(own[0]!.from, int(1, 150))
        const units = int(50, 900)
        write(
          b,
          applyChange(
            own,
            (x) => (x === null ? null : { ...x, limit: moneyAmount(units * 100, 2, x.currency) }),
            'from_this',
            from,
            null,
            sameValue,
          ),
        )
      }
      const before = last
      last = engine.compute(s)
      expect(last, `edit ${i}, kind ${kind}`).toEqual(createBudgetEngine().compute(s))
      // Archiving, unarchiving or switching periods never changes a period that ran,
      // nor the running period's settings when it stops today.
      const changed = cut === null ? [] : changedBefore(before, last, cut.budget, cut.day)
      expect(changed, `edit ${i}, kind ${kind}`).toEqual([])
    }
  })
})

describe('budget counts', () => {
  /** A and B both count Food, in a group that counts each part once: A takes it first. */
  function onceGroup(): Partial<EngineSnapshot> {
    return {
      tags: [...TAGS, tag('Transport')],
      budgets: [budget('A'), budget('B')],
      budgetVersions: [
        version('A', '2026-10-01', settings({ rule: tagRule('Food') })),
        version('B', '2026-10-01', settings({ rule: tagRule('Food') })),
      ],
      arrangements: [
        arrangementVersion('2026-01-01', {
          groups: [group('pair', 'once', { kind: 'shared' }, ['A', 'B'])],
          ungrouped: [],
        }),
      ],
    }
  }

  it('counts who counted a transaction and who matched but did not', () => {
    const t = spend('2026-11-10', 10, 'Food')
    const bus = spend('2026-11-11', 3, 'Transport')
    const r = compute({ ...onceGroup(), transactions: [t, bus] })
    expect(r.counts.get(t.id)).toEqual({
      counted: ['A'],
      not_counted: [{ budget_id: 'B', why: 'once' }],
    })
    expect(r.counts.has(bus.id)).toBe(false)
  })

  it('countsFor agrees with compute; a transaction no budget places gives EMPTY_COUNTS', () => {
    const t = spend('2026-11-10', 10, 'Food')
    const split = spend('2026-11-12', 30, 'Food', {
      categories: [part('Transport', 1000), part('Food', 2000)],
    })
    const forcedOut = spend('2026-11-13', 5, 'Food')
    const bus = spend('2026-11-11', 3, 'Transport')
    const s = snapshot({
      ...onceGroup(),
      transactions: [t, split, forcedOut, bus],
      overrides: [override('A', forcedOut.id, 'out')],
    })
    const engine = createBudgetEngine()
    const r = engine.compute(s)
    expect(r.counts.get(forcedOut.id)).toEqual({
      counted: ['B'],
      not_counted: [{ budget_id: 'A', why: 'left_out' }],
    })
    for (const x of [t, split, forcedOut]) {
      expect(engine.countsFor(s, x)).toEqual(r.counts.get(x.id))
    }
    expect(engine.countsFor(s, bus)).toBe(EMPTY_COUNTS)
    // A transaction the snapshot does not hold yet (one being saved) is counted by itself.
    const fresh = spend('2026-11-14', 7, 'Food')
    expect(engine.countsFor(s, fresh)).toEqual({
      counted: ['A'],
      not_counted: [{ budget_id: 'B', why: 'once' }],
    })
    // And asking leaves what compute worked out as it was.
    expect(engine.compute(s)).toBe(r)
  })

  it('counts keeps its identity when only the shown date changes', () => {
    const engine = createBudgetEngine()
    const s = snapshot({ ...onceGroup(), transactions: NOVEMBER })
    const first = engine.compute(s)
    const later = engine.compute({ ...s, shownDate: '2026-10-15' })
    expect(later).not.toBe(first)
    expect(later.counts).toBe(first.counts)
    expect(first.counts.size).toBe(NOVEMBER.length)
  })
})
