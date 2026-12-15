import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import { countValuesOf, whyOf } from '../counts'
import type { Placement } from '../policy'
import type { PlacementReason } from '../types'

const id = asShortId

function placed(budget: string, counted: boolean, reason: PlacementReason): Placement {
  return { budget_id: id(budget), counted, reason }
}

const RULE: PlacementReason = { kind: 'rule' }

describe('countValuesOf', () => {
  it('counted: each budget that counted a part, by id', () => {
    expect(countValuesOf([placed('b2', true, RULE), placed('a1', true, RULE)])).toEqual({
      counted: ['a1', 'b2'],
      not_counted: [],
    })
  })

  it('a budget counted in one part and kept out of another is counted', () => {
    const keptOut: PlacementReason = {
      kind: 'kept_out',
      group_id: id('household'),
      by_budget_id: id('z9'),
    }
    expect(countValuesOf([placed('a1', true, RULE), placed('a1', false, keptOut)])).toEqual({
      counted: ['a1'],
      not_counted: [],
    })
    // The other way round: kept out of the first part, counted in the second.
    expect(countValuesOf([placed('a1', false, keptOut), placed('a1', true, RULE)])).toEqual({
      counted: ['a1'],
      not_counted: [],
    })
  })

  it('a budget counted in no part says why, from its first part', () => {
    const values = countValuesOf([
      placed('c3', false, { kind: 'once', by_budget_id: id('a1') }),
      placed('c3', false, { kind: 'forced_out' }),
    ])
    expect(values).toEqual({ counted: [], not_counted: [{ budget_id: 'c3', why: 'once' }] })
  })

  it('lists the budgets not counted by id, each once', () => {
    const values = countValuesOf([
      placed('d4', false, { kind: 'forced_out' }),
      placed('a1', true, RULE),
      placed('c3', false, { kind: 'once', by_budget_id: id('a1') }),
      placed('d4', false, { kind: 'forced_out' }),
    ])
    expect(values).toEqual({
      counted: ['a1'],
      not_counted: [
        { budget_id: 'c3', why: 'once' },
        { budget_id: 'd4', why: 'left_out' },
      ],
    })
  })

  it('nothing placed counts nowhere', () => {
    expect(countValuesOf([])).toEqual({ counted: [], not_counted: [] })
  })
})

describe('whyOf', () => {
  it('names why for the three reasons that count nothing, none for the two that count', () => {
    expect(whyOf({ kind: 'forced_out' })).toBe('left_out')
    expect(whyOf({ kind: 'kept_out', group_id: id('g1'), by_budget_id: id('a1') })).toBe(
      'kept_out',
    )
    expect(whyOf({ kind: 'once', by_budget_id: id('a1') })).toBe('once')
    expect(whyOf({ kind: 'rule' })).toBeNull()
    expect(whyOf({ kind: 'forced_in' })).toBeNull()
    // Listed on the page only, never stored (MTKR-291 call 1).
    expect(whyOf({ kind: 'no_category' })).toBeNull()
  })
})
