import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import { COLOUR_PRESETS } from '@/format/colours'
import { emojiIcon } from '@/icons/types'
import { primeIcon } from '@/icons/sets'
import { ANY_TRANSACTION } from '@/aggregation/rule'
import type { RuleNode } from '@/aggregation/types'
import { budget } from '@/budgets/__tests__/fixtures'
import { byId, tag } from '@/tags/__tests__/fixtures'
import { BUDGET_ICON, budgetLook } from '../budgetLook'

const food = tag('food', { colour: '#ef4444', icon: emojiIcon('🍎') })
const restaurants = tag('restaurants', { parent_id: food.id })
const work = tag('work', { kind: 'tag', colour: '#3b82f6' })
const TAGS = byId(food, restaurants, work)

const all = (...children: RuleNode[]): RuleNode => ({ type: 'all', negated: false, children })
const tagIs = (id: string, negated = false): RuleNode => ({
  type: 'tag',
  id: asShortId(id),
  negated,
})

describe('budgetLook', () => {
  it("takes the first tag's look while the budget sets none", () => {
    const look = budgetLook(budget('b'), all(tagIs('food'), tagIs('work')), TAGS)
    expect(look.colour).toBe('#ef4444')
    expect(look.icon).toEqual(emojiIcon('🍎'))
    expect(look.colourFrom?.id).toBe(food.id)
    expect(look.iconFrom?.id).toBe(food.id)
  })

  it("follows the tag's own inherited look, and still names the rule's tag", () => {
    const look = budgetLook(budget('b'), all(tagIs('restaurants')), TAGS)
    expect(look.colour).toBe('#ef4444') // Restaurants inherits Food's
    expect(look.colourFrom?.id).toBe(restaurants.id)
    expect(look.fallback).toEqual(primeIcon('tag'))
  })

  it("keeps the budget's own colour and icon", () => {
    const own = budget('b', { colour: '#22c55e', icon: primeIcon('car') })
    const look = budgetLook(own, all(tagIs('food')), TAGS)
    expect(look).toMatchObject({ colour: '#22c55e', icon: primeIcon('car') })
    expect(look.colourFrom).toBeNull()
    expect(look.iconFrom).toBeNull()
    expect(look.fallback).toEqual(BUDGET_ICON)
  })

  it('takes only what the budget does not set from the tag', () => {
    const look = budgetLook(budget('b', { colour: '#22c55e' }), all(tagIs('food')), TAGS)
    expect(look.colour).toBe('#22c55e')
    expect(look.colourFrom).toBeNull()
    expect(look.icon).toEqual(emojiIcon('🍎'))
    expect(look.iconFrom?.id).toBe(food.id)
  })

  it('a rule naming no tag gets BUDGET_ICON and a preset colour picked by the budget id', () => {
    const first = budgetLook(budget('envelope'), ANY_TRANSACTION, TAGS)
    expect(first.icon).toEqual(BUDGET_ICON)
    expect(first.icon).toEqual(primeIcon('chart-pie'))
    expect(COLOUR_PRESETS).toContain(first.colour)
    expect([first.colourFrom, first.iconFrom]).toEqual([null, null])
    expect(budgetLook(budget('envelope'), null, TAGS).colour).toBe(first.colour)
    // Another id may land on another preset; the same id always lands on the same one.
    const others = ['a', 'b', 'c', 'd', 'e', 'f'].map(
      (id) => budgetLook(budget(id), null, TAGS).colour,
    )
    expect(new Set(others).size).toBeGreaterThan(1)
  })

  it('skips a tag it does not know', () => {
    const look = budgetLook(budget('b'), all(tagIs('gone'), tagIs('work')), TAGS)
    expect(look.colourFrom?.id).toBe(work.id)
    expect(look.colour).toBe('#3b82f6')
  })
})
