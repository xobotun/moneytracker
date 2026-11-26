import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { setDateTimeDisplay } from '@/format/date'
import { primeIcon } from '@/icons/sets'
import {
  DROP,
  EUR,
  budget,
  periodView,
  settings,
  tagRule,
  version,
} from '@/budgets/__tests__/fixtures'
import type { Arrangement, CarryOver } from '@/budgets/types'
import {
  CALENDAR_MONTH,
  UNCHOSEN_BUDGET,
  calendarMonthAt,
  defaultLimitKind,
  defaultPeriod,
  draftFromBudget,
  laterChangeNote,
  newBudgetDraft,
  newBudgetStart,
  placeInGroup,
  settingsFromDraft,
  settingsPatch,
  settingsShown,
  validateBudgetDraft,
} from '../budgetForm'

const month = asShortId('month')
const id = (s: string) => asShortId(s)
const all = (...children: RuleNode[]): RuleNode => ({ type: 'all', negated: false, children })

function simpleFood() {
  const d = newBudgetDraft('EUR', month, '2026-11-14')
  d.name = 'Food'
  d.rule = all(tagRule('food'))
  d.limit = '700'
  return d
}

describe('budgetForm', () => {
  describe("a new budget's default period (UX fixes C6)", () => {
    it('an envelope has none; every other flow has Calendar month', () => {
      expect(defaultPeriod('nothing', month)).toEqual({ kind: 'none' })
      expect(defaultPeriod('spending', month)).toEqual({ kind: 'named', id: month })
      expect(defaultPeriod('income', null)).toEqual({ kind: 'new_calendar_month' })
    })
  })

  describe("a new budget's start follows its period", () => {
    const range = (start: string, end: string | null) => ({
      start,
      end,
      cut_short: false,
      full_days: null,
      estimated: false,
    })
    const none = () => null

    it('Calendar month, made on save, starts on the 1st of the month holding today', () => {
      expect(newBudgetStart({ kind: 'new_calendar_month' }, '2026-11-14', none)).toBe('2026-11-01')
    })

    it('an existing period joined is not restarted: its range holding today gives the start', () => {
      // Every 14 days from 3 Nov: the range holding 14 Nov starts on 3 Nov, not today.
      const every14 = () => range('2026-11-03', '2026-11-16')
      expect(newBudgetStart({ kind: 'named', id: id('p') }, '2026-11-14', every14)).toBe(
        '2026-11-03',
      )
    })

    it('a date-range period holding today gives its start', () => {
      const trip = () => range('2026-11-10', '2026-11-20')
      expect(newBudgetStart({ kind: 'named', id: id('p') }, '2026-11-14', trip)).toBe('2026-11-10')
    })

    it('a period made in the form with its anchor today gives today', () => {
      const fresh = () => range('2026-11-14', '2026-11-27')
      expect(newBudgetStart({ kind: 'named', id: id('p') }, '2026-11-14', fresh)).toBe('2026-11-14')
    })

    it('no period, or no range holding today, gives today', () => {
      expect(newBudgetStart({ kind: 'none' }, '2026-11-14', none)).toBe('2026-11-14')
      expect(newBudgetStart({ kind: 'named', id: id('p') }, '2026-11-14', none)).toBe('2026-11-14')
    })
  })

  it('a simple budget needs only a name, a category and an amount', () => {
    const fresh = newBudgetDraft('EUR', month, '2026-11-14')
    expect(fresh).toMatchObject({
      name: '',
      colour: null,
      icon: null,
      flow: 'spending',
      rule: ANY_TRANSACTION,
      limit_kind: null,
      limit: '',
      currency: 'EUR',
      period: { kind: 'named', id: month },
      group_id: null,
      start: '2026-11-14',
      carry_over: DROP,
    })
    expect(validateBudgetDraft(fresh)).toMatchObject({
      name: expect.any(String),
      limit: expect.any(String),
    })

    const d = simpleFood()
    expect(validateBudgetDraft(d)).toEqual({})
    expect(settingsFromDraft(d, month)).toEqual(
      settings({ rule: all(tagRule('food')), limit: EUR(700), period_id: month }),
    )
    // 700 is stored at the currency's decimals: 700.00 EUR.
    expect(settingsFromDraft(d, month).limit).toEqual(moneyAmount(70000, 2, 'EUR'))
    // With no period called Calendar month, the draft offers to make one on save.
    expect(newBudgetDraft('EUR', null, '2026-11-14').period).toEqual({ kind: 'new_calendar_month' })
    expect(CALENDAR_MONTH).toEqual({
      kind: 'months',
      every: 1,
      day: 1,
      anchor: '2020-01',
      weekend_shift: 'none',
      weekend: [6, 7],
      salary: null,
    })
    expect(calendarMonthAt('2026-11-14')).toEqual({
      start: '2026-11-01',
      end: '2026-11-30',
      cut_short: false,
      full_days: 30,
      estimated: false,
    })
  })

  it('the limit kind follows what it counts until set', () => {
    expect(defaultLimitKind('spending')).toBe('at_most')
    expect(defaultLimitKind('nothing')).toBe('at_most')
    expect(defaultLimitKind('income')).toBe('at_least')
    expect(defaultLimitKind('transfers_in')).toBe('at_least')
    const d = simpleFood()
    d.flow = 'income'
    expect(settingsFromDraft(d, month).limit_kind).toBe('at_least')
    d.limit_kind = 'at_most'
    expect(settingsFromDraft(d, month).limit_kind).toBe('at_most')
    d.flow = 'spending'
    d.flow = 'income'
    expect(settingsFromDraft(d, month).limit_kind).toBe('at_most')
  })

  it('transfers into accounts needs Into accounts', () => {
    const d = simpleFood()
    d.flow = 'transfers_in'
    expect(validateBudgetDraft(d).into_accounts).toBe('Choose the accounts the money goes into.')
    d.into_accounts = [id('savings')]
    expect(validateBudgetDraft(d)).toEqual({})
    expect(settingsFromDraft(d, month).into_accounts).toEqual([id('savings')])
    // Other flows store none, whatever the field held.
    d.flow = 'spending'
    expect(settingsFromDraft(d, month).into_accounts).toEqual([])
  })

  it('an envelope needs no limit and stores none', () => {
    const d = simpleFood()
    d.flow = 'nothing'
    d.limit = ''
    expect(validateBudgetDraft(d)).toEqual({})
    expect(settingsFromDraft(d, null).limit).toBeNull()
    d.limit = '50'
    expect(settingsFromDraft(d, null).limit).toBeNull()
    // Any other flow needs a limit above 0.
    d.flow = 'spending'
    for (const text of ['', '0', '0.00', 'abc', '-5']) {
      d.limit = text
      expect(validateBudgetDraft(d).limit, text).toEqual(expect.any(String))
    }
    d.limit = '0.01'
    expect(validateBudgetDraft(d).limit).toBeUndefined()
  })

  it('draftFromBudget and settingsFromDraft round-trip', () => {
    const carry: CarryOver = {
      leftover: {
        to: 'own',
        cap: { kind: 'amount', amount: EUR(100) },
        past_cap: { to: 'budget', budget_id: id('fund') },
      },
      overspend: { to: 'budget', budget_id: id('fund') },
      expiry: { kind: 'after_periods', periods: 3 },
    }
    const s = settings({
      flow: 'income',
      limit_kind: 'at_least',
      rule: all(tagRule('salary'), { type: 'account', id: id('wallet'), negated: true }),
      limit: EUR(3000),
      currency: 'EUR',
      period_id: month,
      options: {
        date: 'happened',
        refunds: 'ignore',
        later_dated: false,
        amount_side: 'price',
        interest: true,
      },
      prorate_cut_short: false,
      pace: 'off',
      carry_over: carry,
    })
    const look = { colour: '#123456', icon: primeIcon('star') }
    const d = draftFromBudget(budget('pay', { name: 'Pay', ...look }), s, id('home'), '2026-10-01')
    expect(d).toMatchObject({
      name: 'Pay',
      ...look,
      limit_kind: null, // the default for income
      limit: '3000.00',
      period: { kind: 'named', id: month },
      group_id: id('home'),
      start: '2026-10-01',
    })
    expect(settingsFromDraft(d, month)).toEqual(s)

    // A limit kind that is not the flow's default stays typed; no period stays none.
    const other = settings({ limit_kind: 'at_least', period_id: null })
    const d2 = draftFromBudget(budget('x'), other, null, '2026-10-01')
    expect(d2.limit_kind).toBe('at_least')
    expect(d2.period).toEqual({ kind: 'none' })
    expect(settingsFromDraft(d2, null)).toEqual(other)

    // An envelope's empty limit comes back empty.
    const envelope = settings({ flow: 'nothing', limit: null, period_id: null })
    const d3 = draftFromBudget(budget('fund'), envelope, null, '2026-10-01')
    expect(d3.limit).toBe('')
    expect(settingsFromDraft(d3, null)).toEqual(envelope)
  })

  it('settingsPatch lists only the changed keys', () => {
    const before = settings()
    expect(settingsPatch(before, settings())).toEqual({})
    const after = { ...settings(), limit: EUR(800), options: { ...before.options } }
    expect(settingsPatch(before, after)).toEqual({ limit: EUR(800) })
    const rule = all(tagRule('food'))
    expect(settingsPatch(before, { ...after, rule, period_id: null })).toEqual({
      limit: EUR(800),
      rule,
      period_id: null,
    })
  })

  it('laterChangeNote names the day and what the later change sets', () => {
    // Dates read "1 Dec" whatever the machine's locale orders them as.
    setDateTimeDisplay({ time: '24h', date: 'day-first' })
    try {
      const today = '2026-11-14'
      // The amount is a part of its own, which the pop-up shows through MoneyText.
      expect(
        laterChangeNote({ from: '2026-12-01', field: 'limit', value: EUR(900) }, today),
      ).toEqual(['A change on 1 Dec still sets ', EUR(900), '.'])
      expect(laterChangeNote({ from: '2026-12-01', field: 'limit', value: null }, today)).toEqual([
        'A change on 1 Dec still sets no limit.',
      ])
      expect(
        laterChangeNote({ from: '2026-12-01', field: 'rule', value: all(tagRule('food')) }, today),
      ).toEqual(['A change on 1 Dec still sets the rule.'])
    } finally {
      setDateTimeDisplay({ time: 'system', date: 'system' })
    }
  })

  it('settingsShown: the settings at the date shown, else the last the budget had', () => {
    const october = settings({ limit: EUR(700) })
    const november = settings({ limit: EUR(800) })
    const versions = [
      version('food', '2026-10-01', october),
      version('food', '2026-11-01', november),
      version('food', '2026-12-01', null), // archived from December
    ]
    // The engine's settings for the period shown come first.
    const shown = periodView({ settings: { limit: EUR(750) } })
    expect(settingsShown({ shown }, versions)?.limit).toEqual(EUR(750))
    // No period at the date shown (archived, or not started): the last settings it had.
    expect(settingsShown({ shown: null }, versions)).toEqual(november)
    expect(settingsShown(undefined, versions)).toEqual(november)
    expect(settingsShown(undefined, [])).toBeNull()
  })

  it('placeInGroup moves a budget out of its old group into the new one', () => {
    const a: Arrangement = {
      groups: [
        {
          group_id: id('g1'),
          inside: 'once',
          below: { kind: 'keep_out_all' },
          budget_ids: [id('a'), id('b')],
        },
        { group_id: id('g2'), inside: 'shared', below: { kind: 'shared' }, budget_ids: [id('c')] },
      ],
      ungrouped: [id('d')],
    }
    const ids = (x: Arrangement) => [...x.groups.map((g) => g.budget_ids), x.ungrouped]
    expect(ids(placeInGroup(a, id('b'), id('g2')))).toEqual([
      [id('a')],
      [id('c'), id('b')],
      [id('d')],
    ])
    expect(ids(placeInGroup(a, id('a'), null))).toEqual([[id('b')], [id('c')], [id('d'), id('a')]])
    expect(ids(placeInGroup(a, id('d'), id('g1')))).toEqual([
      [id('a'), id('b'), id('d')],
      [id('c')],
      [],
    ])
    // A new budget, in no list yet.
    expect(ids(placeInGroup(a, id('n'), id('g2')))).toEqual([
      [id('a'), id('b')],
      [id('c'), id('n')],
      [id('d')],
    ])
    // A group this version does not have: below the groups.
    expect(ids(placeInGroup(a, id('b'), id('gone')))).toEqual([
      [id('a')],
      [id('c')],
      [id('d'), id('b')],
    ])
    // Already there: it keeps its place.
    expect(ids(placeInGroup(a, id('a'), id('g1')))).toEqual(ids(a))
    // The switches stay, and the arrangement given is left as it was.
    expect(placeInGroup(a, id('b'), id('g2')).groups[0]).toMatchObject({
      inside: 'once',
      below: { kind: 'keep_out_all' },
    })
    expect(ids(a)).toEqual([[id('a'), id('b')], [id('c')], [id('d')]])
  })

  it('carry-over needs a budget wherever another budget is picked, a cap above 0 and an expiry of 1 period or more', () => {
    const d = simpleFood()
    const withCarry = (carry_over: CarryOver) =>
      validateBudgetDraft({ ...d, carry_over }).carry_over
    expect(withCarry({ ...DROP, leftover: { to: 'budget', budget_id: UNCHOSEN_BUDGET } })).toBe(
      'Choose the budget the money goes to.',
    )
    expect(
      withCarry({
        ...DROP,
        overspend: { to: 'own', cap: null, past_cap: { to: 'budget', budget_id: UNCHOSEN_BUDGET } },
      }),
    ).toBe('Choose the budget the money goes to.')
    expect(
      withCarry({
        ...DROP,
        leftover: { to: 'own', cap: { kind: 'amount', amount: EUR(0) }, past_cap: { to: 'drop' } },
      }),
    ).toBe('A cap must be above 0.')
    expect(
      withCarry({
        ...DROP,
        leftover: { to: 'own', cap: { kind: 'times_limit', times: 0 }, past_cap: { to: 'drop' } },
      }),
    ).toBe('A cap must be above 0.')
    const ownPile = { to: 'own' as const, cap: null, past_cap: { to: 'drop' as const } }
    expect(
      withCarry({
        leftover: ownPile,
        overspend: ownPile,
        expiry: { kind: 'after_periods', periods: 0 },
      }),
    ).toBe('Money expires after 1 period or more.')
    expect(
      withCarry({
        leftover: ownPile,
        overspend: ownPile,
        expiry: { kind: 'after_periods', periods: 2 },
      }),
    ).toBeUndefined()
    const fund: ShortId = id('fund')
    expect(withCarry({ ...DROP, leftover: { to: 'budget', budget_id: fund } })).toBeUndefined()
  })
})
