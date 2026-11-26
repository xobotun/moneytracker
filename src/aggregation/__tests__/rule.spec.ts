import { describe, expect, it } from 'vitest'
import type { ShortId } from '@/db/shortId'
import { merged, tag } from '@/tags/__tests__/fixtures'
import {
  ANY_TRANSACTION,
  makeRuleContext,
  ruleCycle,
  ruleMatches,
  ruleTagIds,
  type RuleContext,
} from '../rule'
import type { RuleNode } from '../types'
import { accountRule, all, any, D, eur, id, part, tagRule, tx } from './fixtures'

const DELETED = new Date('2025-10-01T00:00:00.000Z')

const TAGS = [
  tag('Food'),
  tag('Restaurants', { parent_id: id('Food') }),
  tag('Clothing'),
  tag('Office'),
  tag('Groceries'),
  tag('Salary'),
  merged('supermarket', 'Groceries'),
  tag('mia', { kind: 'tag' }),
  tag('old', { deleted_at_utc: DELETED }),
]

const budget = (budgetId: string, negated = false): RuleNode => ({
  type: 'budget',
  id: id(budgetId),
  negated,
})

// 'food' counts Food before 1 Nov 2025 and only Groceries from then on.
const ctx = makeRuleContext(TAGS, (budgetId, day) => {
  if (budgetId !== 'food') return null
  return day < '2025-11-01' ? tagRule('Food') : tagRule('Groceries')
})

// A's rule is budget B's, and B's is budget A's.
const cyclic = makeRuleContext(TAGS, (budgetId) => {
  if (budgetId === 'A') return budget('B')
  if (budgetId === 'B') return budget('A')
  return null
})

describe('ruleMatches', () => {
  const amazon = tx({
    amount__from: eur(140),
    amount__to: eur(140),
    tags: [id('mia')],
    categories: [part('Clothing', 6000), part('Office', 8000)],
  })
  const counted = (rule: RuleNode) =>
    amazon.categories.reduce(
      (s, p, i) => s + (ruleMatches(rule, amazon, i, D, ctx) ? p.amount__from.value / 100 : 0),
      0,
    )

  it('counts a split part by part (design §4.3)', () => {
    expect(counted(tagRule('Clothing'))).toBe(60)
    expect(counted(tagRule('mia'))).toBe(140)
    expect(counted(all([tagRule('mia'), tagRule('Office', true)]))).toBe(60)
  })

  it('takes a tag with its sub-tags', () =>
    expect(
      ruleMatches(tagRule('Food'), tx({ categories: [part('Restaurants', 1000)] }), 0, D, ctx),
    ).toBe(true))

  it('follows a merged tag to where it was merged', () =>
    expect(
      ruleMatches(tagRule('supermarket'), tx({ categories: [part('Groceries', 1000)] }), 0, D, ctx),
    ).toBe(true))

  it('still matches a deleted tag on the rows that carry it', () =>
    expect(ruleMatches(tagRule('old'), tx({ categories: [part('old', 1000)] }), 0, D, ctx)).toBe(
      true,
    ))

  it('matches an account on either leg', () =>
    expect(
      ruleMatches(
        accountRule('savings'),
        tx({ account_id__from: id('card'), account_id__to: id('savings') }),
        0,
        D,
        ctx,
      ),
    ).toBe(true))

  it('looks at the transaction for every kind but a category', () => {
    const t = tx({
      merchant_id: id('rewe'),
      location_id: id('berlin'),
      journey_id: id('trip'),
      categories: [part('Groceries', 600), part('Office', 400)],
    })
    const kinds = makeRuleContext(
      [
        tag('rewe', { kind: 'merchant' }),
        tag('berlin', { kind: 'location' }),
        tag('trip', { kind: 'journey' }),
        tag('Groceries'),
      ],
      () => null,
    )
    for (const tagId of ['rewe', 'berlin', 'trip']) {
      expect([0, 1].map((i) => ruleMatches(tagRule(tagId), t, i, D, kinds))).toEqual([true, true])
    }
    expect([0, 1].map((i) => ruleMatches(tagRule('Groceries'), t, i, D, kinds))).toEqual([
      true,
      false,
    ])
  })

  it('matches nothing with an empty block, an unknown tag or a cycle', () => {
    expect(ruleMatches({ type: 'all', negated: false, children: [] }, tx({}), 0, D, ctx)).toBe(
      false,
    )
    expect(ruleMatches({ type: 'all', negated: true, children: [] }, tx({}), 0, D, ctx)).toBe(true)
    expect(ruleMatches({ type: 'any', negated: false, children: [] }, tx({}), 0, D, ctx)).toBe(
      false,
    )
    expect(ruleMatches(tagRule('nope'), tx({}), 0, D, ctx)).toBe(false)
    expect(ruleMatches(budget('A'), tx({}), 0, D, cyclic)).toBe(false)
  })

  it('matches nothing for the budget being evaluated when its own rule reaches it, before negation', () => {
    // B's rule is "not budget A" and A's is "budget B": a loop only sync can make.
    // Evaluated as B's, the inner "budget B" matches nothing, so A's rule fails and
    // "not A" holds. Without the owner, B's rule would run again inside itself.
    const loop = makeRuleContext(TAGS, (budgetId) => {
      if (budgetId === 'A') return budget('B')
      if (budgetId === 'B') return budget('A', true)
      return null
    })
    expect(ruleMatches(budget('A', true), tx({}), 0, D, loop, id('B'))).toBe(true)
    // A rule naming its own budget directly: the condition matches nothing, then its "not".
    expect(ruleMatches(budget('B', true), tx({}), 0, D, loop, id('B'))).toBe(true)
    expect(ruleMatches(budget('B'), tx({}), 0, D, loop, id('B'))).toBe(false)
  })

  it('matches nothing for a budget without a rule, before negation', () => {
    expect(ruleMatches(budget('none'), tx({}), 0, D, ctx)).toBe(false)
    expect(ruleMatches(budget('none', true), tx({}), 0, D, ctx)).toBe(true)
  })

  it('evaluates a budget condition with the rule in effect that day', () => {
    const t = tx({ categories: [part('Restaurants', 1000)] })
    expect(ruleMatches(budget('food'), t, 0, '2025-10-31', ctx)).toBe(true)
    expect(ruleMatches(budget('food'), t, 0, '2025-11-01', ctx)).toBe(false)
  })

  it('lets two siblings name the same budget', () =>
    expect(ruleMatches(all([budget('food'), budget('food')]), tx({}), 0, D, ctx)).toBe(true))

  it('matches every transaction for Any transaction', () =>
    expect(ruleMatches(ANY_TRANSACTION, tx({}), 0, D, ctx)).toBe(true))
})

describe('makeRuleContext', () => {
  it('knows each tag’s kind, deleted ones included; null for an unknown tag', () => {
    expect(ctx.tagKind(id('mia'))).toBe('tag')
    expect(ctx.tagKind(id('old'))).toBe('category')
    expect(ctx.tagKind(id('nope'))).toBeNull()
  })

  it('gives the tag, the end of its merge chain and every tag under that one, deleted ones included', () => {
    // A deleted tag keeps its parent and still counts there (§7.2): deleting
    // a leaf changes no budget's past.
    const tags = [
      ...TAGS,
      tag('Bakery', { parent_id: id('Groceries') }),
      tag('Closed', { parent_id: id('Groceries'), deleted_at_utc: DELETED }),
      tag('Kiosk', { parent_id: id('Closed'), deleted_at_utc: DELETED }),
      tag('shopping', { kind: 'tag', parent_id: id('Groceries') }), // another kind: not under it
    ]
    const sorted = (ids: ReadonlySet<ShortId>) => [...ids].sort()
    expect(sorted(makeRuleContext(tags, () => null).subtree(id('supermarket')))).toEqual([
      'Bakery',
      'Closed',
      'Groceries',
      'Kiosk',
      'supermarket',
    ])
  })

  it('walks a parent loop sync left behind once', () => {
    const tags = [
      tag('A', { parent_id: id('B') }),
      tag('B', { parent_id: id('A'), deleted_at_utc: DELETED }),
    ]
    expect([...makeRuleContext(tags, () => null).subtree(id('A'))].sort()).toEqual(['A', 'B'])
  })

  it('works out a tag’s subtree once', () => {
    const context: RuleContext = makeRuleContext(TAGS, () => null)
    expect(context.subtree(id('Food'))).toBe(context.subtree(id('Food')))
  })
})

describe('ruleCycle', () => {
  it('finds a cycle through budget references', () => {
    expect(
      ruleCycle(id('A'), budget('B'), (budgetId) => (budgetId === 'B' ? [budget('A', true)] : [])),
    ).toEqual(['A', 'B', 'A'])
    expect(ruleCycle(id('A'), tagRule('Food'), () => [])).toBeNull()
  })

  it('looks through every version of a budget it reaches', () => {
    const rules: Record<string, RuleNode[]> = {
      B: [tagRule('Food'), all([tagRule('mia'), budget('C')])],
      C: [any([budget('A')])],
    }
    expect(ruleCycle(id('A'), budget('B'), (budgetId) => rules[budgetId] ?? [])).toEqual([
      'A',
      'B',
      'C',
      'A',
    ])
  })

  it('refuses a rule that names its own budget', () =>
    expect(ruleCycle(id('A'), any([tagRule('Food'), budget('A')]), () => [])).toEqual(['A', 'A']))

  it('ends on a loop between other budgets that never comes back', () => {
    const rules: Record<string, RuleNode[]> = { B: [budget('C')], C: [budget('B')] }
    expect(ruleCycle(id('A'), budget('B'), (budgetId) => rules[budgetId] ?? [])).toBeNull()
  })
})

describe('ruleTagIds', () => {
  it('lists the tags a rule names', () =>
    expect(ruleTagIds(all([tagRule('mia'), any([tagRule('Office'), tagRule('mia')])]))).toEqual([
      'mia',
      'Office',
    ]))
})
