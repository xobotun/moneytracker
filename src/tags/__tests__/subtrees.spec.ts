import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { asShortId } from '@/db/shortId'
import { subtreesOf } from '../subtrees'
import { merged, tag } from './fixtures'

const id = asShortId
const DELETED = new Date('2026-10-27T00:00:00.000Z')

const TAGS = [
  tag('food'),
  tag('restaurants', { parent_id: id('food') }),
  tag('cafes', { parent_id: id('restaurants'), deleted_at_utc: DELETED }),
  tag('snacks', { parent_id: id('cafes') }),
  merged('coffee', 'food'),
]

describe('subtreesOf', () => {
  it('gives one object per array', () => {
    expect(subtreesOf(TAGS)).toBe(subtreesOf(TAGS))
    expect(subtreesOf(reactive(TAGS))).toBe(subtreesOf(TAGS))
    expect(subtreesOf([...TAGS])).not.toBe(subtreesOf(TAGS))
  })

  it('live: the tag and its live descendants', () => {
    expect(subtreesOf(TAGS).live(id('food'))).toEqual(new Set(['food', 'restaurants']))
  })

  it('live: a tag unknown to the array is its own subtree', () => {
    expect(subtreesOf(TAGS).live(id('nope'))).toEqual(new Set(['nope']))
  })

  it('forRules: through the merge chain, deleted included', () => {
    expect(subtreesOf(TAGS).forRules(id('coffee'))).toEqual(
      new Set(['coffee', 'food', 'restaurants', 'cafes', 'snacks']),
    )
  })

  it('forRules keeps only the end tag\'s kind', () => {
    const tags = [...TAGS, tag('mia', { kind: 'tag', parent_id: id('food') })]
    expect(subtreesOf(tags).forRules(id('food')).has(id('mia'))).toBe(false)
    expect(subtreesOf(tags).live(id('food')).has(id('mia'))).toBe(false)
  })

  it('kindOf: the tag kind, null for an unknown tag', () => {
    const s = subtreesOf([...TAGS, tag('mia', { kind: 'tag' })])
    expect(s.kindOf(id('mia'))).toBe('tag')
    expect(s.kindOf(id('food'))).toBe('category')
    expect(s.kindOf(id('nope'))).toBeNull()
  })

  it('walks a parent loop once', () => {
    const tags = [tag('a', { parent_id: id('b') }), tag('b', { parent_id: id('a') })]
    expect(subtreesOf(tags).live(id('a'))).toEqual(new Set(['a', 'b']))
    expect(subtreesOf(tags).forRules(id('a'))).toEqual(new Set(['a', 'b']))
  })

  it('asks once per tag', () => {
    const s = subtreesOf(TAGS)
    expect(s.live(id('food'))).toBe(s.live(id('food')))
    expect(s.forRules(id('coffee'))).toBe(s.forRules(id('coffee')))
  })
})
