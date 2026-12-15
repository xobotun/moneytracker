import { describe, expect, it } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { asUuid } from '@/db/uuid'
import { OPTIONS, part } from '@/aggregation/__tests__/fixtures'
import type { AmountRole } from '@/aggregation/types'
import type { BudgetView, CountedRow } from '@/budgets/engine'
import {
  budget,
  EUR,
  move,
  periodView,
  settings,
  spend,
  tagRule,
  version,
} from '@/budgets/__tests__/fixtures'
import type { BudgetMove, PeriodRange, PlacementReason } from '@/budgets/types'
import {
  countInCandidates,
  endedText,
  isClosed,
  movesOfPeriod,
  numberLabels,
  periodLimit,
  periodsBeside,
  settingsChanges,
  showsLeftPerDay,
  whyOf,
  type MoveRow,
} from '../budgetPage'
import type { RuleNames } from '../ruleText'

const NAMES = {
  group: (id: ShortId) => ({ personal: 'Personal' })[id as string] ?? id,
  budget: (id: ShortId) => ({ eating: 'Eating out', food: 'Food' })[id as string] ?? id,
}

/** A row of `t`'s first part in Food, counted by `reason` as `role`. */
function row(
  t: Transaction,
  role: AmountRole,
  reason: PlacementReason = { kind: 'rule' },
  over: Partial<CountedRow> = {},
): CountedRow {
  const counted = reason.kind === 'rule' || reason.kind === 'forced_in'
  return {
    transaction_id: t.id,
    part: 0,
    counting_date: '2026-11-05',
    happened_on: '2026-11-05',
    role,
    sign: role === 'expense' ? 1 : role === 'refund' ? -1 : 0,
    amount: EUR(20),
    converted: 20,
    placement: { budget_id: asShortId('food'), counted, reason },
    ...over,
  }
}

describe('whyOf', () => {
  const t = spend('2026-11-05', 20, 'food')

  it('says why a placement left the plain rule', () => {
    expect(whyOf(row(t, 'expense', { kind: 'forced_in' }), t, NAMES)).toEqual({ text: 'forced in' })
    expect(whyOf(row(t, 'expense', { kind: 'forced_out' }), t, NAMES)).toEqual({ text: 'left out' })
    const keptOut: PlacementReason = {
      kind: 'kept_out',
      group_id: asShortId('personal'),
      by_budget_id: asShortId('work'),
    }
    expect(whyOf(row(t, 'expense', keptOut), t, NAMES)).toEqual({ text: 'kept out by Personal' })
    const once: PlacementReason = { kind: 'once', by_budget_id: asShortId('eating') }
    expect(whyOf(row(t, 'expense', once), t, NAMES)).toEqual({ text: 'counted in Eating out' })
  })

  it('names the role of a row the rule counts, and nothing for a plain one', () => {
    const why = (role: AmountRole) => whyOf(row(t, role), t, NAMES)
    expect(why('refund')).toEqual({ text: 'refund' })
    expect(why('refund_ignored')).toEqual({ text: 'refund, not counted' })
    expect(why('paid_back')).toEqual({ text: 'paid back' })
    expect(why('transfer_out')).toEqual({ text: 'moved out' })
    expect(why('spent_from')).toEqual({ text: 'spent from it' })
    expect(why('interest')).toEqual({ text: 'interest' })
    expect(why('interest_ignored')).toEqual({ text: 'interest, not counted' })
    expect(why('expense')).toBeNull()
    expect(why('earnings')).toBeNull()
    expect(why('transfer_in')).toBeNull()
  })

  it("GAUGE-03.7 GAUGE-10.2 a refund into a savings budget's account reads as a refund", () => {
    const refund = spend('2026-11-05', 50, 'travel', {
      account_id__from: null,
      account_id__to: asShortId('savings'),
    })
    expect(whyOf(row(refund, 'refund_into'), refund, NAMES)).toEqual({ text: 'refund' })
    const marked = { ...refund, is_refund: true }
    expect(whyOf(row(marked, 'refund_into'), marked, NAMES)).toEqual({
      text: 'marked as a refund',
    })
  })

  it("links earnings not counted to the part's category", () => {
    const salary = spend('2026-11-05', 140, 'office', {
      categories: [part('office', 8000), part('salary', 6000)],
    })
    expect(whyOf(row(salary, 'earnings_ignored', undefined, { part: 1 }), salary, NAMES)).toEqual({
      text: 'earnings, not counted',
      tagId: 'salary',
    })
  })
})

describe('whyOf and a transfer with no category', () => {
  it('GAUGE-03.9 GAUGE-10.2 names "no category" as the reason a transfer was left out', () => {
    const t = spend('2026-11-05', 300, 'savings', { account_id__to: asShortId('savings') })
    expect(whyOf(row(t, 'transfer_in', { kind: 'no_category' }), t, NAMES)).toEqual({
      text: 'no category, not counted',
    })
  })
})

describe('whyOf and the refund switch', () => {
  it('GAUGE-10.2 names the switch, with no category link, when it is the reason', () => {
    const gift = { ...spend('2026-11-05', 30, 'office'), is_refund: false, account_id__from: null }
    expect(whyOf(row(gift, 'earnings_ignored'), gift, NAMES)).toEqual({
      text: 'marked as earnings, not counted',
    })
    const back = { ...gift, is_refund: true }
    expect(whyOf(row(back, 'refund'), back, NAMES)).toEqual({ text: 'marked as a refund' })
    expect(whyOf(row(back, 'refund_ignored'), back, NAMES)).toEqual({
      text: 'marked as a refund, not counted',
    })
  })
})

describe('movesOfPeriod', () => {
  const NOV: PeriodRange = {
    start: '2026-11-01',
    end: '2026-11-30',
    cut_short: false,
    full_days: 30,
    estimated: false,
  }
  const label = (id: ShortId, day: string) =>
    `${NAMES.budget(id) === id ? 'Travel' : NAMES.budget(id)}, ${day.slice(0, 7)}`
  const listed = (moves: BudgetMove[], dropped: string[] = []) =>
    movesOfPeriod(moves, asShortId('food'), NOV, label, new Set(dropped.map(asUuid)))
  const brief = (rows: MoveRow[]) =>
    rows.map((r) => ({ id: r.move.id, direction: r.direction, other: r.other, dropped: r.dropped }))

  it('lists a move in from Outside', () => {
    expect(brief(listed([move('m1', 50, null, ['food', '2026-11-03'])]))).toEqual([
      { id: 'm1', direction: 'in', other: 'Outside', dropped: false },
    ])
  })

  it('lists a move out to another budget, named by its period', () => {
    expect(
      brief(listed([move('m1', 50, ['food', '2026-11-03'], ['travel', '2026-12-01'])])),
    ).toEqual([{ id: 'm1', direction: 'out', other: 'Travel, 2026-12', dropped: false }])
  })

  it("lists a spread's move as within the budget, naming the period it borrows from", () => {
    const spread = { ...move('m1', 150, ['food', '2026-12-01'], ['food', '2026-11-05']) }
    spread.spread_of = asUuid('tx-furniture')
    expect(brief(listed([spread]))).toEqual([
      { id: 'm1', direction: 'within', other: 'Food, 2026-12', dropped: false },
    ])
  })

  it('marks a move that could not land, and leaves out other periods, budgets and removed moves', () => {
    const removed = { ...move('m4', 10, null, ['food', '2026-11-03']), deleted_at_utc: new Date() }
    expect(
      brief(
        listed(
          [
            move('m1', 50, null, ['food', '2026-11-03']),
            move('m2', 20, null, ['food', '2026-10-03']),
            move('m3', 30, null, ['eating', '2026-11-03']),
            removed,
          ],
          ['m1'],
        ),
      ),
    ).toEqual([{ id: 'm1', direction: 'in', other: 'Outside', dropped: true }])
  })
})

describe('countInCandidates', () => {
  /** Today 14 Nov 2026; Salary is the income category. */
  const CTX = { today: '2026-11-14', isIncomeCategory: (id: ShortId) => id === 'salary' }

  /** Food's view of November 2026 with `rows` and `settings`. */
  function viewOf(
    rows: CountedRow[] = [],
    over: Parameters<typeof periodView>[0] = {},
  ): BudgetView {
    return {
      budget: budget('food'),
      shown: periodView(over),
      previous: null,
      rows,
      also_counted_in: [],
      kept_out_by: [],
      history: [],
    }
  }
  const ids = (ts: Transaction[]) => ts.map((t) => t.id as string)

  it('offers what the budget does not count in the shown period, newest first', () => {
    const counted = spend('2026-11-05', 20, 'food')
    const keptOut = spend('2026-11-06', 30, 'restaurants')
    const older = spend('2026-11-02', 40, 'office')
    const newer = spend('2026-11-20', 50, 'office')
    const october = spend('2026-10-20', 60, 'office')
    const december = spend('2026-12-01', 70, 'office')
    const keptOutReason: PlacementReason = {
      kind: 'kept_out',
      group_id: asShortId('personal'),
      by_budget_id: asShortId('work'),
    }
    const view = viewOf([row(counted, 'expense'), row(keptOut, 'expense', keptOutReason)])
    expect(
      ids(
        countInCandidates(
          [counted, keptOut, older, newer, october, december],
          view,
          'accounted',
          CTX,
        ),
      ),
    ).toEqual([newer.id, keptOut.id, older.id])
    expect(countInCandidates([older], { ...view, shown: null }, 'accounted', CTX)).toEqual([])
  })

  it('lists a date-overridden row by its override, as the Transactions page does', () => {
    // Paid 10 Nov 09:00, accounted 12 Nov 13:00; another paid 12 Nov 12:00. The override row is newer.
    const overridden = spend('2026-11-10', 20, 'office', {
      transaction_at: { local: '2026-11-10T09:00:00.000+01:00', zone: 'Europe/Berlin' },
      date_override: { local: '2026-11-12T13:00:00.000+01:00', zone: 'Europe/Berlin' },
    } as Partial<Transaction>)
    const paid = spend('2026-11-12', 30, 'office', {
      transaction_at: { local: '2026-11-12T12:00:00.000+01:00', zone: 'Europe/Berlin' },
    } as Partial<Transaction>)
    expect(ids(countInCandidates([paid, overridden], viewOf(), 'accounted', CTX))).toEqual([
      overridden.id,
      paid.id,
    ])
  })

  it('TZ-07.8 goes by the counting date the budget uses', () => {
    const overridden = spend('2026-10-30', 20, 'office', {
      date_override: { local: '2026-11-02T00:00:00.000+01:00', zone: 'Europe/Berlin' },
    } as Partial<Transaction>)
    expect(countInCandidates([overridden], viewOf(), 'accounted', CTX)).toHaveLength(1)
    expect(countInCandidates([overridden], viewOf(), 'happened', CTX)).toHaveLength(0)
  })

  it('leaves out what the budget can never count, whatever its rule', () => {
    const expense = spend('2026-11-05', 20, 'office')
    const transfer = spend('2026-11-06', 30, 'office', { account_id__to: asShortId('savings') })
    const salary = spend('2026-11-07', 900, 'salary', {
      account_id__from: null,
      account_id__to: asShortId('card'),
    })
    const all = [expense, transfer, salary]
    // Spending: no transfer.
    expect(ids(countInCandidates(all, viewOf(), 'accounted', CTX))).toEqual([salary.id, expense.id])
    // Income: only what is in an income category.
    const income = viewOf([], { settings: { flow: 'income' } })
    expect(ids(countInCandidates(all, income, 'accounted', CTX))).toEqual([salary.id])
    // An envelope counts no transaction at all.
    const envelope = viewOf([], { settings: { flow: 'nothing', limit: null } })
    expect(countInCandidates(all, envelope, 'accounted', CTX)).toEqual([])
  })

  it('leaves out what is dated after today while the budget counts only up to today', () => {
    const before = spend('2026-11-14', 20, 'office')
    const after = spend('2026-11-20', 30, 'office')
    const upToToday = viewOf([], { settings: { options: { ...OPTIONS, later_dated: false } } })
    expect(ids(countInCandidates([before, after], upToToday, 'accounted', CTX))).toEqual([
      before.id,
    ])
    expect(ids(countInCandidates([before, after], viewOf(), 'accounted', CTX))).toEqual([
      after.id,
      before.id,
    ])
  })
})

describe('periodLimit', () => {
  it('prorates a cut-short period by days, as the engine counts it', () => {
    const cut = { start: '2026-10-14', end: '2026-10-31', cut_short: true, full_days: 31 }
    expect(periodLimit(periodView({ period: cut }))).toEqual({
      value: (700 * 18) / 31,
      prorated: 'Prorated: 18 of 31 days',
    })
    expect(
      periodLimit(periodView({ period: cut, settings: { prorate_cut_short: false } })),
    ).toEqual({ value: 700, prorated: null })
    expect(periodLimit(periodView())).toEqual({ value: 700, prorated: null })
    expect(periodLimit(periodView({ settings: { flow: 'nothing', limit: null } }))).toBeNull()
  })
})

describe('settingsChanges', () => {
  const names: RuleNames = {
    tag: (id) =>
      ({
        food: { name: 'Food', kind: 'category' as const, deleted: false },
        work: { name: 'work', kind: 'tag' as const, deleted: false },
      })[id as string] ?? null,
    account: () => null,
    budget: () => null,
  }
  const periodName = (id: ShortId) =>
    ({ month: 'Calendar month', payday: 'Payday month' })[id as string] ?? id
  const changes = (...vs: Parameters<typeof version>[]) =>
    settingsChanges(
      vs.map((v) => version(...v)),
      names,
      periodName,
    )

  it('starts with the start, then each limit change', () => {
    expect(
      changes(
        ['food', '2026-10-01', settings({ limit: EUR(700) })],
        ['food', '2026-11-01', settings({ limit: EUR(800) })],
      ),
    ).toEqual([
      { from: '2026-10-01', lines: ['Started'] },
      { from: '2026-11-01', lines: [{ kind: 'limit', from: EUR(700), to: EUR(800) }] },
    ])
  })

  it('names a new rule and a new period, and leaves out a version that changed nothing', () => {
    const rule = { type: 'all' as const, negated: false, children: [tagRule('food')] }
    const narrower = {
      type: 'all' as const,
      negated: false,
      children: [tagRule('food'), tagRule('work', true)],
    }
    expect(
      changes(
        ['food', '2026-10-01', settings({ rule })],
        ['food', '2026-11-01', settings({ rule })],
        ['food', '2026-12-01', settings({ rule: narrower, period_id: asShortId('payday') })],
      ),
    ).toEqual([
      { from: '2026-10-01', lines: ['Started'] },
      {
        from: '2026-12-01',
        lines: ['Rule: Food, but not #work', 'Period: Calendar month → Payday month'],
      },
    ])
  })

  it('says when it was archived and unarchived', () => {
    expect(
      changes(
        ['food', '2026-10-01', settings()],
        ['food', '2026-11-01', null],
        ['food', '2026-12-01', settings()],
      ),
    ).toEqual([
      { from: '2026-10-01', lines: ['Started'] },
      { from: '2026-11-01', lines: ['Archived'] },
      { from: '2026-12-01', lines: ['Unarchived'] },
    ])
  })
})

describe('numberLabels', () => {
  const of = (flow: 'spending' | 'income' | 'transfers_in', kind: 'at_most' | 'at_least') =>
    numberLabels(settings({ flow, limit_kind: kind }), false)

  it('words spending by what was spent, with a limit (a target for at least)', () => {
    expect(of('spending', 'at_most')).toMatchObject({
      allotted: 'Allotted',
      soFar: 'Spent so far',
      later: 'Booked for later',
      limit: 'Limit',
    })
    expect(of('spending', 'at_least').limit).toBe('Target')
  })

  it('words income by what was received, expected later, against a target', () => {
    expect(of('income', 'at_least')).toMatchObject({
      soFar: 'Received so far',
      later: 'Expected later',
      limit: 'Target',
    })
  })

  it('words transfers into accounts by what was saved', () => {
    expect(of('transfers_in', 'at_least')).toMatchObject({
      soFar: 'Saved so far',
      later: 'Booked for later',
      limit: 'Target',
    })
  })
})

describe('numberLabels by flow and limit kind', () => {
  const rows: [
    'spending' | 'income' | 'transfers_in',
    'at_most' | 'at_least',
    { soFar: string; later: string; limit: string },
  ][] = [
    ['spending', 'at_most', { soFar: 'Spent so far', later: 'Booked for later', limit: 'Limit' }],
    ['spending', 'at_least', { soFar: 'Spent so far', later: 'Booked for later', limit: 'Target' }],
    ['income', 'at_least', { soFar: 'Received so far', later: 'Expected later', limit: 'Target' }],
    ['income', 'at_most', { soFar: 'Received so far', later: 'Expected later', limit: 'Cap' }],
    [
      'transfers_in',
      'at_least',
      { soFar: 'Saved so far', later: 'Booked for later', limit: 'Target' },
    ],
    ['transfers_in', 'at_most', { soFar: 'Saved so far', later: 'Booked for later', limit: 'Cap' }],
  ]
  for (const [flow, kind, words] of rows) {
    it(`words ${flow} ${kind}`, () => {
      expect(numberLabels(settings({ flow, limit_kind: kind }), false)).toMatchObject({
        allotted: 'Allotted',
        ...words,
      })
    })
  }
})

describe('showsLeftPerDay', () => {
  it('is for spending that wants at most, never for income, saving or an at-least budget', () => {
    expect(showsLeftPerDay(settings({ flow: 'spending', limit_kind: 'at_most' }))).toBe(true)
    expect(showsLeftPerDay(settings({ flow: 'spending', limit_kind: 'at_least' }))).toBe(false)
    expect(showsLeftPerDay(settings({ flow: 'income', limit_kind: 'at_most' }))).toBe(false)
    expect(showsLeftPerDay(settings({ flow: 'transfers_in', limit_kind: 'at_most' }))).toBe(false)
  })
})

describe('a closed period', () => {
  const closedOf = (flow: 'spending' | 'income' | 'transfers_in', kind: 'at_most' | 'at_least') =>
    numberLabels(settings({ flow, limit_kind: kind }), true)

  it('words what counted as spent, received or saved, not "so far"', () => {
    expect(closedOf('spending', 'at_most').soFar).toBe('Spent')
    expect(closedOf('income', 'at_least').soFar).toBe('Received')
    expect(closedOf('income', 'at_most').soFar).toBe('Received')
    expect(closedOf('transfers_in', 'at_least').soFar).toBe('Saved')
  })

  it('keeps Allotted and the limit words of its flow', () => {
    expect(closedOf('spending', 'at_most')).toMatchObject({ allotted: 'Allotted', limit: 'Limit' })
    expect(closedOf('income', 'at_most')).toMatchObject({ allotted: 'Allotted', limit: 'Cap' })
  })

  it('is one whose end is before today; an open-ended or running one is not', () => {
    const p = (start: string, end: string | null) => ({ start, end }) as never
    expect(isClosed(p('2026-10-01', '2026-10-31'), '2026-11-18')).toBe(true)
    expect(isClosed(p('2026-11-01', '2026-11-18'), '2026-11-18')).toBe(false)
    expect(isClosed(p('2026-11-01', '2026-11-30'), '2026-11-18')).toBe(false)
    expect(isClosed(p('2026-10-01', null), '2026-11-18')).toBe(false)
  })

  it('says when it ended, nothing for a period still running', () => {
    const p = (end: string | null) => ({ start: '2026-09-01', end }) as never
    expect(endedText(p('2026-09-30'), '2026-11-18')).toBe('This period ended on Sep 30')
    expect(endedText(p('2026-11-30'), '2026-11-18')).toBeNull()
    expect(endedText(p(null), '2026-11-18')).toBeNull()
  })
})

describe('periodsBeside', () => {
  const range = (start: string, end: string | null): PeriodRange => ({ start, end }) as PeriodRange
  /** Versions from the given days; `null` settings stand for archived. */
  const versionsFrom = (...days: [string, boolean][]) =>
    days.map(([from, counts]) => ({ from, settings: counts ? {} : null })) as never
  /** One period a month, as the store's `periodsOf` answers for a single day. */
  const monthOf = (from: string, to: string) => {
    expect(from).toBe(to)
    return [range(`${from.slice(0, 7)}-01`, `${from.slice(0, 7)}-28`)]
  }

  it('names the first period after a date before the budget starts, and none before', () => {
    const beside = periodsBeside(versionsFrom(['2026-10-01', true]), '2026-09-15', monthOf)
    expect(beside).toEqual({ before: null, after: range('2026-10-01', '2026-10-28') })
  })

  it('names the period before a date after the budget was archived, and none after', () => {
    const beside = periodsBeside(
      versionsFrom(['2026-01-01', true], ['2026-10-15', false]),
      '2026-11-14',
      monthOf,
    )
    expect(beside).toEqual({ before: range('2026-10-01', '2026-10-28'), after: null })
  })

  it('skips an archived version for the period after, finding the next one that counts', () => {
    const beside = periodsBeside(
      versionsFrom(['2026-01-01', true], ['2026-02-10', false], ['2026-04-01', true]),
      '2026-03-05',
      monthOf,
    )
    expect(beside.before).toEqual(range('2026-02-01', '2026-02-28'))
    expect(beside.after).toEqual(range('2026-04-01', '2026-04-28'))
  })

  it('has none for a budget with no versions', () => {
    expect(periodsBeside([], '2026-11-14', monthOf)).toEqual({ before: null, after: null })
  })
})
