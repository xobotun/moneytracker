// Dev-only demo budgets over the demo transactions' tags (src/transactions/demoData.ts).
// Imported dynamically from DemoDataSetting.vue, which only renders in dev
// builds. They are written to the budget tables like any budgets, so they
// persist and sync (step 1 plan call 32, as changed by step 2).
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { Account, Tag, TagKind } from '@/db/types'
import type { CountingOptions, RuleNode } from '@/aggregation/types'
import { primeIcon } from '@/icons/sets'
import type { BudgetRepositories } from './repository'
import type {
  ArrangedGroup,
  Arrangement,
  BudgetSettings,
  CarryOver,
  PeriodDefinition,
} from './types'

const OPTIONS: CountingOptions = {
  date: 'accounted',
  refunds: 'subtract',
  later_dated: true,
  amount_side: 'auto',
  interest: false,
}

const DROP: CarryOver = {
  leftover: { to: 'drop' },
  overspend: { to: 'drop' },
  expiry: { kind: 'never' },
}

const eur = (units: number): MoneyAmount => moneyAmount(units * 100, 2, 'EUR')

const tagRule = (id: ShortId): RuleNode => ({ type: 'tag', id, negated: false })

/** The first day of the month `back` months before `today`'s. */
function monthStart(today: string, back: number): string {
  const [year, month] = today.split('-').map(Number)
  return new Date(Date.UTC(year!, month! - 1 - back, 1)).toISOString().slice(0, 10)
}

/**
 * Adds the demo budgets: "Demo Food", "Demo Eating out", "Demo Caucasus trip",
 * "Demo work money", "Demo income" and "Demo vacation fund", on the periods
 * "Calendar month", "Demo payday month" and the trip's journey period, in the
 * groups Personal, Household and Trips, with a move of 120 EUR from Outside
 * into the vacation fund. They start on the 1st of the month `monthsBack`
 * (3) months before `today`'s, so the demo transactions' 90 days show as
 * history (36 for the three-years measurement, TASKS.md "Performance
 * follow-ups"). Returns how many budgets it made: none when "Demo Food" is
 * there already. Throws when the demo transactions' tags are missing.
 */
export async function addDemoBudgets(
  repos: BudgetRepositories,
  tags: readonly Tag[],
  accounts: readonly Account[],
  today: string,
  options: { monthsBack?: number } = {},
): Promise<number> {
  const tagId = (kind: TagKind, name: string) =>
    tags.find((t) => t.kind === kind && t.name === name && t.deleted_at_utc === null)?.id
  const food = tagId('category', 'Demo Food')
  // The demo transactions make the demo accounts and tags together.
  const card = accounts.some((a) => a.name === 'Demo EUR card' && a.deleted_at_utc === null)
  if (food === undefined || !card) throw new Error('Add demo transactions first.')
  const need = (kind: TagKind, name: string) => {
    const id = tagId(kind, name)
    if (id === undefined) throw new Error('Add demo transactions first.')
    return id
  }
  const restaurants = need('category', 'Demo Restaurants')
  const salary = need('category', 'Demo Salary')
  const earnings = need('category', 'Demo Earnings')
  const trip = need('journey', 'Demo Caucasus trip')
  const work = need('tag', 'Demo work')

  if ((await repos.budgets.list()).some((b) => b.name === 'Demo Food')) return 0

  const start = monthStart(today, options.monthsBack ?? 3)
  const known = await repos.periods.list()
  const ensurePeriod = async (name: string, definition: PeriodDefinition) =>
    known.find((p) => p.name === name && p.archived_at_utc === null)?.id ??
    (await repos.periods.create(name, start, definition)).id
  const calendarMonth = await ensurePeriod('Calendar month', {
    kind: 'months',
    every: 1,
    day: 1,
    anchor: start.slice(0, 7),
    weekend_shift: 'none',
    weekend: [6, 7],
    salary: null,
  })
  const paydayMonth = await ensurePeriod('Demo payday month', {
    kind: 'months',
    every: 1,
    day: 25,
    anchor: start.slice(0, 7),
    weekend_shift: 'previous',
    weekend: [6, 7],
    salary: { rule: tagRule(salary), days_before: 7, days_after: 7 },
  })
  const tripPeriod = await ensurePeriod('Demo Caucasus trip', { kind: 'journey', journey_id: trip })

  const spending = (rule: RuleNode, limit: number, over: Partial<BudgetSettings> = {}) =>
    ({
      flow: 'spending',
      rule,
      into_accounts: [],
      limit_kind: 'at_most',
      limit: eur(limit),
      currency: 'EUR',
      period_id: calendarMonth,
      options: OPTIONS,
      prorate_cut_short: true,
      pace: 'straight',
      carry_over: DROP,
      ...over,
    }) satisfies BudgetSettings
  const create = async (name: string, settings: BudgetSettings) =>
    (await repos.budgets.create({ name, colour: null, icon: null }, start, settings)).id

  // The fund first: Food's leftover goes into it.
  const vacation = await create(
    'Demo vacation fund',
    spending({ type: 'any', negated: false, children: [] }, 0, {
      flow: 'nothing',
      limit: null,
      period_id: null,
      pace: 'off',
    }),
  )
  const foodBudget = await create(
    'Demo Food',
    spending(tagRule(food), 700, {
      carry_over: { ...DROP, leftover: { to: 'budget', budget_id: vacation } },
    }),
  )
  const eatingOut = await create('Demo Eating out', spending(tagRule(restaurants), 200))
  const tripBudget = await create(
    'Demo Caucasus trip',
    spending(tagRule(trip), 1000, { period_id: tripPeriod }),
  )
  const workMoney = await create('Demo work money', spending(tagRule(work), 150))
  const income = await create(
    'Demo income',
    spending(tagRule(earnings), 3000, {
      flow: 'income',
      limit_kind: 'at_least',
      period_id: paydayMonth,
    }),
  )

  const group = async (
    name: string,
    icon: string,
    colour: string,
    inside: ArrangedGroup['inside'],
    below: ArrangedGroup['below'],
    budgetIds: ShortId[],
  ): Promise<ArrangedGroup> => ({
    group_id: (await repos.groups.create({ name, icon: primeIcon(icon), colour })).id,
    inside,
    below,
    budget_ids: budgetIds,
  })
  const demo: Arrangement = {
    groups: [
      await group('Personal', 'user', '#7c3aed', 'once', { kind: 'keep_out_all' }, [workMoney]),
      await group('Household', 'home', '#16a34a', 'shared', { kind: 'shared' }, [
        foodBudget,
        eatingOut,
      ]),
      await group('Trips', 'globe', '#0891b2', 'shared', { kind: 'shared' }, [tripBudget]),
    ],
    ungrouped: [income, vacation],
  }
  // Any arrangement already there keeps its groups, below the demo ones.
  const existing = (await repos.groups.listArrangements()).map((a) => ({
    from: a.from,
    value: {
      groups: [...demo.groups, ...a.arrangement.groups],
      ungrouped: [...a.arrangement.ungrouped, ...demo.ungrouped],
    },
  }))
  const first = existing[0]
  await repos.groups.replaceArrangements(
    first !== undefined && first.from <= start
      ? existing
      : [{ from: start, value: demo }, ...existing],
  )

  await repos.moves.create([
    {
      made_on: today,
      from_budget_id: null,
      from_date: null,
      to_budget_id: vacation,
      to_date: today,
      amount: eur(120),
      note: 'Demo savings',
      spread_of: null,
    },
  ])
  return 6
}
