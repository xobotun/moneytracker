import { describe, expect, it } from 'vitest'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { tagRule } from '@/budgets/__tests__/fixtures'
import {
  MAX_DEPTH,
  addBlock,
  addCondition,
  canNest,
  emptyBlocks,
  nodeAt,
  removeAt,
  rootBlock,
  toggleNot,
} from '../ruleTree'

const all = (...children: RuleNode[]): RuleNode => ({ type: 'all', negated: false, children })
const any = (...children: RuleNode[]): RuleNode => ({ type: 'any', negated: false, children })
const food = tagRule('food')
const work = tagRule('work')
const wallet: RuleNode = { type: 'account', id: 'wallet' as never, negated: false }

describe('ruleTree', () => {
  it('the first condition replaces Any transaction', () => {
    const rule = addCondition(ANY_TRANSACTION, [], food)
    expect(rule).toEqual(all(food))
    expect(addCondition(rule, [], work)).toEqual(all(food, work))
    // A stored root that is no block is read as "all of" around it.
    expect(addCondition({ type: 'everything' }, [], food)).toEqual(all(food))
    expect(addCondition(food, [], work)).toEqual(all(food, work))
    expect(ANY_TRANSACTION).toEqual(all({ type: 'everything' }))
  })

  it('removing the last condition brings Any transaction back', () => {
    const rule = all(food, work)
    expect(removeAt(rule, [0])).toEqual(all(work))
    expect(removeAt(removeAt(rule, [0]), [0])).toEqual(ANY_TRANSACTION)
    // The tree given is left as it was.
    expect(rule).toEqual(all(food, work))
  })

  it('toggles not on a nested condition', () => {
    const rule = all(food, any(work, wallet))
    const toggled = toggleNot(rule, [1, 0])
    expect(toggled).toEqual(all(food, any({ ...work, negated: true } as RuleNode, wallet)))
    expect(toggleNot(toggled, [1, 0])).toEqual(rule)
    expect(toggleNot(rule, [1])).toEqual(
      all(food, { ...(any(work, wallet) as object), negated: true } as RuleNode),
    )
    // Any transaction has no "not".
    expect(toggleNot(ANY_TRANSACTION, [0])).toEqual(ANY_TRANSACTION)
  })

  it('adds any-of inside all-of and all-of inside any-of', () => {
    const one = addBlock(all(food), [])
    expect(one).toEqual(all(food, any()))
    const two = addBlock(one, [1])
    expect(two).toEqual(all(food, any(all())))
    expect(nodeAt(two, [1, 0])).toEqual(all())
    // Into a block, by its path.
    expect(addCondition(two, [1, 0], work)).toEqual(all(food, any(all(work))))
    // A block too replaces a lone Any transaction.
    expect(addBlock(ANY_TRANSACTION, [])).toEqual(all(any()))
    // Blocks nest down to MAX_DEPTH: the root is depth 1.
    expect(MAX_DEPTH).toBe(4)
    expect(canNest([])).toBe(true)
    expect(canNest([0, 0])).toBe(true)
    expect(canNest([0, 0, 0])).toBe(false)
  })

  it('removes by path inside a block', () => {
    const rule = all(food, any(work, wallet, all(food)))
    expect(removeAt(rule, [1, 1])).toEqual(all(food, any(work, all(food))))
    expect(removeAt(rule, [1, 2, 0])).toEqual(all(food, any(work, wallet, all())))
    expect(removeAt(rule, [1])).toEqual(all(food))
    // A path that leads nowhere changes nothing.
    expect(removeAt(rule, [5])).toBe(rule)
    expect(removeAt(rule, [0, 0])).toBe(rule)
  })

  it('reads a root that is no block as all of around it', () => {
    expect(rootBlock(food)).toEqual(all(food))
    expect(rootBlock({ type: 'everything' })).toEqual(ANY_TRANSACTION)
    const negated: RuleNode = { type: 'any', negated: true, children: [food] }
    expect(rootBlock(negated)).toEqual(all(negated))
    expect(rootBlock(any(food))).toEqual(any(food))
    expect(nodeAt(food, [0])).toEqual(food)
  })
})

describe('emptyBlocks', () => {
  it('finds the paths of blocks with no condition, nested ones too', () => {
    const empty = any()
    expect(emptyBlocks(all(food, empty))).toEqual([[1]])
    expect(emptyBlocks(all(food, any(work, all()), all(), any(all(any()))))).toEqual([
      [1, 1],
      [2],
      [3, 0, 0],
    ])
    expect(emptyBlocks(all(food, any(work)))).toEqual([])
    // Any transaction, a lone tag and a root with nothing in it have no empty block to name.
    expect(emptyBlocks(ANY_TRANSACTION)).toEqual([])
    expect(emptyBlocks(food)).toEqual([])
    expect(emptyBlocks(all())).toEqual([])
  })
})
