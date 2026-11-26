import { describe, expect, it } from 'vitest'
import type { ShortId } from '@/db/shortId'
import { redirectRuleTags, ruleNamesAccount } from '../ruleReferences'
import type { RuleNode } from '../types'
import { accountRule, all, any, id, tagRule } from './fixtures'

const budgetRule = (budgetId: string): RuleNode => ({
  type: 'budget',
  id: id(budgetId),
  negated: false,
})

const redirects = (pairs: Record<string, string>): ReadonlyMap<ShortId, ShortId> =>
  new Map(Object.entries(pairs).map(([from, to]) => [id(from), id(to)]))

describe('redirectRuleTags', () => {
  it('redirects tag conditions at any depth, keeping negation', () => {
    const rule = all([
      tagRule('a'),
      { type: 'any', negated: true, children: [tagRule('b', true), accountRule('x')] },
      budgetRule('c'),
    ])

    expect(redirectRuleTags(rule, redirects({ a: 'A', b: 'B' }))).toEqual(
      all([
        tagRule('A'),
        { type: 'any', negated: true, children: [tagRule('B', true), accountRule('x')] },
        budgetRule('c'),
      ]),
    )
  })

  it('redirects neither an account nor a budget with a redirected id', () => {
    const rule = any([accountRule('a'), budgetRule('a')])

    expect(redirectRuleTags(rule, redirects({ a: 'A' }))).toBe(rule)
  })

  it('the same object when nothing is redirected', () => {
    const rule = all([tagRule('a'), any([tagRule('b'), accountRule('x')]), budgetRule('c')])

    expect(redirectRuleTags(rule, redirects({ other: 'A' }))).toBe(rule)
    expect(redirectRuleTags(rule, new Map())).toBe(rule)
    expect(redirectRuleTags({ type: 'everything' }, redirects({ a: 'A' }))).toEqual({
      type: 'everything',
    })
  })

  it('keeps the untouched branches as they were', () => {
    const untouched = any([tagRule('b'), accountRule('x')])
    const rule = all([tagRule('a'), untouched])

    const redirected = redirectRuleTags(rule, redirects({ a: 'A' }))

    expect(redirected).not.toBe(rule)
    expect((redirected as Extract<RuleNode, { children: RuleNode[] }>).children[1]).toBe(untouched)
    expect(rule).toEqual(all([tagRule('a'), untouched]))
  })
})

describe('ruleNamesAccount', () => {
  it('ruleNamesAccount finds an account condition at any depth, not a tag or budget with that id', () => {
    const deep = all([
      tagRule('t'),
      any([budgetRule('b'), { type: 'account', id: id('x'), negated: true }]),
    ])

    expect(ruleNamesAccount(deep, id('x'))).toBe(true)
    expect(ruleNamesAccount(accountRule('x'), id('x'))).toBe(true)
    expect(ruleNamesAccount(deep, id('t'))).toBe(false)
    expect(ruleNamesAccount(deep, id('b'))).toBe(false)
    expect(ruleNamesAccount(deep, id('y'))).toBe(false)
    expect(ruleNamesAccount({ type: 'everything' }, id('x'))).toBe(false)
  })
})
