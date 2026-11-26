import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asShortId, type ShortId } from '@/db/shortId'
import type { TagKind } from '@/db/types'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { ruleSummary, useRuleNames, type RuleNames } from '../ruleText'
import { setupHarness, teardownHarness, type Harness } from './harness'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

const TAGS: Record<string, { name: string; kind: TagKind; deleted: boolean }> = {
  food: { name: 'Food', kind: 'category', deleted: false },
  work: { name: 'work', kind: 'tag', deleted: false },
  rewe: { name: 'REWE', kind: 'merchant', deleted: false },
  old: { name: 'Old', kind: 'category', deleted: true },
}
const NAMES: RuleNames = {
  tag: (id) => TAGS[id] ?? null,
  account: (id) => ({ wallet: 'Wallet' })[id as string] ?? null,
  budget: (id) => ({ eating: 'Eating out' })[id as string] ?? null,
}

const id = (x: string): ShortId => asShortId(x)
const tagIs = (x: string, negated = false): RuleNode => ({ type: 'tag', id: id(x), negated })
const all = (...children: RuleNode[]): RuleNode => ({ type: 'all', negated: false, children })
const any = (...children: RuleNode[]): Extract<RuleNode, { children: RuleNode[] }> => ({
  type: 'any',
  negated: false,
  children,
})

describe('ruleSummary', () => {
  it('says Any transaction for a new rule', () => {
    expect(ruleSummary(ANY_TRANSACTION, NAMES)).toBe('Any transaction')
  })

  it('names one condition', () => {
    expect(ruleSummary(all(tagIs('food')), NAMES)).toBe('Food')
    expect(ruleSummary(all(tagIs('rewe')), NAMES)).toBe('REWE')
    expect(ruleSummary(tagIs('food'), NAMES)).toBe('Food')
  })

  it('writes a plain tag with #, and a not as "but not"', () => {
    expect(ruleSummary(all(tagIs('food'), tagIs('work', true)), NAMES)).toBe('Food, but not #work')
    expect(ruleSummary(all(tagIs('work', true)), NAMES)).toBe('Not #work')
  })

  it('puts a block in brackets, with accounts and other budgets named', () => {
    const rule = all(
      tagIs('food'),
      any(
        { type: 'account', id: id('wallet'), negated: false },
        { type: 'budget', id: id('eating'), negated: false },
      ),
    )
    expect(ruleSummary(rule, NAMES)).toBe("Food and (on Wallet or Eating out's rule)")
    expect(ruleSummary(any(tagIs('food'), tagIs('rewe')), NAMES)).toBe('Food or REWE')
    expect(
      ruleSummary(
        all(tagIs('food'), { ...any(tagIs('work'), tagIs('rewe')), negated: true }),
        NAMES,
      ),
    ).toBe('Food, but not (#work or REWE)')
  })

  it('says Nothing for an empty block', () => {
    expect(ruleSummary(any(), NAMES)).toBe('Nothing')
    expect(ruleSummary(all(tagIs('food'), any()), NAMES)).toBe('Food and nothing')
  })

  it('marks a deleted tag and names an unknown one', () => {
    expect(ruleSummary(all(tagIs('old')), NAMES)).toBe('Old (deleted)')
    expect(ruleSummary(all(tagIs('food'), tagIs('gone')), NAMES)).toBe('Food and an unknown tag')
    expect(
      ruleSummary(
        any(
          { type: 'account', id: id('gone'), negated: false },
          { type: 'budget', id: id('gone'), negated: false },
        ),
        NAMES,
      ),
    ).toBe("On an unknown account or an unknown budget's rule")
  })
})

describe('useRuleNames', () => {
  let h: Harness
  beforeEach(async () => {
    h = await setupHarness()
  })
  afterEach(() => teardownHarness(h))

  it('names tags, accounts and budgets from the stores', async () => {
    await h.store.load() // the accounts store too
    const names = useRuleNames()
    expect(names.tag(h.ids.work)).toEqual({ name: 'work', kind: 'tag', deleted: false })
    expect(names.account(h.ids.wallet)).toBe('Wallet')
    expect(names.budget(h.ids.eatingOut)).toBe('Eating out')
    expect(names.tag(id('nonexistent1'))).toBeNull()
    expect(names.account(id('nonexistent1'))).toBeNull()
    expect(names.budget(id('nonexistent1'))).toBeNull()
    const rule = all(tagIs(h.ids.food), tagIs(h.ids.work, true))
    expect(ruleSummary(rule, names)).toBe('Food, but not #work')
  })
})
