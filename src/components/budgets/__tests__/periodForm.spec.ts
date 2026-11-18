import { describe, expect, it } from 'vitest'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { asShortId } from '@/db/shortId'
import type { PeriodDefinition } from '@/budgets/types'
import {
  DEFAULT_SALARY,
  defaultDefinition,
  definitionChange,
  validatePeriod,
  weekendShiftFor,
} from '../periodForm'

const TODAY = '2026-11-14'
const months = (over: Partial<Extract<PeriodDefinition, { kind: 'months' }>> = {}) =>
  ({ ...defaultDefinition('months', TODAY), ...over }) as Extract<
    PeriodDefinition,
    { kind: 'months' }
  >

describe('periodForm', () => {
  it('defaults for each kind', () => {
    expect(defaultDefinition('months', TODAY)).toEqual({
      kind: 'months',
      every: 1,
      day: 1,
      anchor: '2026-11',
      weekend_shift: 'none',
      weekend: [6, 7],
      salary: null,
    })
    expect(defaultDefinition('calendar_weeks', TODAY)).toEqual({
      kind: 'calendar_weeks',
      every: 1,
      week_start: 1,
      cut_at_month_end: false,
      anchor: TODAY,
    })
    expect(defaultDefinition('month_weeks', TODAY)).toEqual({ kind: 'month_weeks' })
    expect(defaultDefinition('week_chain', TODAY)).toEqual({
      kind: 'week_chain',
      every: 1,
      anchor: TODAY,
    })
    expect(defaultDefinition('days', TODAY)).toEqual({ kind: 'days', every: 10, anchor: TODAY })
    expect(defaultDefinition('years', TODAY)).toEqual({
      kind: 'years',
      every: 1,
      month: 1,
      day: 1,
      anchor: 2026,
    })
    expect(defaultDefinition('range', TODAY)).toEqual({
      kind: 'range',
      start: TODAY,
      end: '2026-12-13',
    })
    expect(defaultDefinition('journey', TODAY)).toEqual({ kind: 'journey', journey_id: '' })
    expect(DEFAULT_SALARY).toEqual({ rule: ANY_TRANSACTION, days_before: 7, days_after: 7 })
  })

  it('the weekend shift follows the day until picked', () => {
    expect(weekendShiftFor(1)).toBe('none')
    expect(weekendShiftFor(25)).toBe('previous')
    expect(weekendShiftFor(31)).toBe('previous')
  })

  it('refuses every 0, day 32, a range ending before it starts, no journey, an empty salary rule', () => {
    expect(validatePeriod('Month', months())).toEqual({})
    expect(validatePeriod('', months()).name).toBeDefined()
    expect(validatePeriod('x', months({ every: 0 })).definition).toBe('Every must be 1 or more.')
    expect(validatePeriod('x', months({ day: 32 })).definition).toBe(
      'The day must be from 1 to 31.',
    )
    expect(validatePeriod('x', months({ day: 0 })).definition).toBeDefined()
    expect(
      validatePeriod('x', { kind: 'years', every: 1, month: 13, day: 1, anchor: 2026 }),
    ).toEqual({ definition: 'The month must be from 1 to 12.' })
    expect(
      validatePeriod('x', { kind: 'range', start: '2026-11-10', end: '2026-11-09' }).definition,
    ).toBe('The range must not end before it starts.')
    expect(validatePeriod('x', { kind: 'range', start: '2026-11-10', end: '2026-11-10' })).toEqual(
      {},
    )
    expect(validatePeriod('x', defaultDefinition('journey', TODAY)).definition).toBe(
      'Pick a journey.',
    )
    expect(validatePeriod('x', { kind: 'journey', journey_id: asShortId('abc') })).toEqual({})
    expect(validatePeriod('x', months({ salary: DEFAULT_SALARY })).definition).toBe(
      'Pick what the salary looks like: a category, a merchant or an account.',
    )
    const rule: RuleNode = {
      type: 'all',
      negated: false,
      children: [{ type: 'tag', id: asShortId('salary'), negated: false }],
    }
    expect(validatePeriod('x', months({ salary: { ...DEFAULT_SALARY, rule } }))).toEqual({})
    // An empty block is refused, before the missing condition is.
    const withEmpty: RuleNode = { ...rule, children: [...rule.children, { ...rule, children: [] }] }
    expect(validatePeriod('x', months({ salary: { ...DEFAULT_SALARY, rule: withEmpty } }))).toEqual({
      definition: 'This block is empty: add a condition or remove it.',
    })
  })

  it("definitionChange keeps a later version's other fields", () => {
    const before = months({ day: 1 })
    const after = months({ day: 1, weekend: [7] })
    const later = months({ day: 25 })
    const change = definitionChange(before, after)
    expect(change(later)).toEqual({ ...later, weekend: [7] })
    expect(change(before)).toEqual(after)
  })

  it('definitionChange replaces a definition of another kind whole', () => {
    const after = defaultDefinition('days', TODAY)
    expect(definitionChange(months(), after)(months({ day: 25 }))).toEqual(after)
    // the same kind, but a later version of another kind
    expect(definitionChange(months(), months({ day: 5 }))(after)).toEqual(months({ day: 5 }))
  })
})
