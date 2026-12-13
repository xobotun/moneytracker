import { describe, it, expect } from 'vitest'
import { asShortId } from '@/db/shortId'
import { mergedNamesByTag } from '@/tags/otherNames'
import { merged, tag } from '@/tags/__tests__/fixtures'
import type { NewTag } from '../draft'
import { KIND_NOUNS, heldPickerOption, pickerOptions, type PickerOption } from '../tagPicking'

const ARCHIVED = new Date('2026-10-28T00:00:00.000Z')
const none = new Map()
const merchant = (id: string, name: string, over = {}) =>
  tag(id, { kind: 'merchant', name, ...over })
const pendingMerchant = (name: string): NewTag => ({
  id: asShortId(`new-${name}`),
  kind: 'merchant',
  name,
})

/** Each option as the text a user reads. */
function shown(options: PickerOption[]): string[] {
  return options.map((o) => (o.type === 'create' ? `Create ${o.name}` : o.option.label))
}

describe('pickerOptions', () => {
  it('TAGS-01.12 offers a tag ignoring accents and punctuation in the typed text', () => {
    const tags = [tag('cafe', { name: 'Caf\u00e9' }), tag('ca', { name: 'C&A', kind: 'merchant' })]
    const names = mergedNamesByTag(tags)
    expect(shown(pickerOptions(tags, 'category', 'cafe', names, []))).toContain('Caf\u00e9')
    expect(shown(pickerOptions(tags, 'merchant', 'ca', names, []))).toContain('C&A')
  })

  it('offers active tags by name, other name or path', () => {
    const tags = [
      tag('food', { name: 'Food' }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
      tag('cab', { name: 'Taxi', synonyms: ['Cab'] }),
      merged('old', 'cab', { name: 'Uber' }),
      tag('cab2', { name: 'Cab ride', kind: 'merchant' }),
    ]
    const names = mergedNamesByTag(tags)
    expect(shown(pickerOptions(tags, 'category', 'groc', names, []))).toEqual([
      'Food › Groceries',
      'Create groc',
    ])
    // The path: the parent's name finds its children too.
    expect(shown(pickerOptions(tags, 'category', 'food ›', names, []))).toEqual([
      'Food › Groceries',
      'Create food ›',
    ])
    expect(shown(pickerOptions(tags, 'category', 'CAB', names, []))).toEqual(['Taxi'])
    expect(shown(pickerOptions(tags, 'category', 'uber', names, []))).toEqual(['Taxi'])
    // Not the parent alone: Food is a tag of its own and found by its name.
    expect(shown(pickerOptions(tags, 'category', 'Food', names, []))).toEqual([
      'Food',
      'Food › Groceries',
    ])
  })

  it('offers an archived namesake, marked, instead of Create', () => {
    const tags = [merchant('lolita', 'Lolita', { archived_at_utc: ARCHIVED, synonyms: ['Lola'] })]
    const options = pickerOptions(tags, 'merchant', 'lolita', none, [])
    expect(shown(options)).toEqual(['Lolita (archived)'])
    expect(options[0]).toMatchObject({ type: 'tag', archived: true, pending: false })
    expect(shown(pickerOptions(tags, 'merchant', 'LOLA', none, []))).toEqual(['Lolita (archived)'])
    // Only an exact (case-folded) name: a part of it offers nothing, Create included.
    expect(shown(pickerOptions(tags, 'merchant', 'lol', none, []))).toEqual(['Create lol'])
  })

  it('offers Create only when no live tag of the kind has the name', () => {
    const tags = [
      merchant('rewe', 'Rewe', { parent_id: null }),
      merchant('billa', 'Billa', { deleted_at_utc: ARCHIVED }),
      tag('lolita-place', { kind: 'location', name: 'Lolita' }),
    ]
    expect(shown(pickerOptions(tags, 'merchant', 'rewe', none, []))).toEqual(['Rewe'])
    expect(shown(pickerOptions(tags, 'merchant', 'Rewe ', none, []))).toEqual(['Rewe'])
    expect(shown(pickerOptions(tags, 'merchant', 'Rew', none, []))).toEqual(['Rewe', 'Create Rew'])
    // A deleted namesake and another kind's namesake do not count.
    expect(shown(pickerOptions(tags, 'merchant', 'Billa', none, []))).toEqual(['Create Billa'])
    expect(shown(pickerOptions(tags, 'merchant', 'Lolita', none, []))).toEqual(['Create Lolita'])
    // A namesake under any parent counts, and so does one already chosen (excluded).
    const nested = [
      merchant('chain', 'Chain'),
      merchant('rewe2', 'Rewe', { parent_id: asShortId('chain') }),
    ]
    expect(shown(pickerOptions(nested, 'merchant', 'rewe', none, []))).toEqual(['Chain › Rewe'])
    expect(
      shown(pickerOptions(nested, 'merchant', 'rewe', none, [], new Set([asShortId('rewe2')]))),
    ).toEqual([])
  })

  it('offers a tag created in this dialog instead of a second Create', () => {
    const pending = [
      pendingMerchant('Lolita'),
      { ...pendingMerchant('Lolo'), kind: 'tag' as const },
    ]
    const options = pickerOptions([], 'merchant', 'lolita', none, pending)
    expect(shown(options)).toEqual(['Lolita'])
    expect(options[0]).toMatchObject({ type: 'tag', pending: true, archived: false })
    expect(options[0]!.type === 'tag' && options[0]!.option.id).toBe(asShortId('new-Lolita'))
    // Part of a pending name offers it and still Create; another kind's pending tag is not offered.
    expect(shown(pickerOptions([], 'merchant', 'lol', none, pending))).toEqual([
      'Lolita',
      'Create lol',
    ])
  })

  it('ignores a blank query and trims the name', () => {
    const tags = [merchant('rewe', 'Rewe')]
    // A blank query lists the kind's options instead (no Create).
    expect(shown(pickerOptions(tags, 'merchant', '   ', none, []))).toEqual(['Rewe'])
    expect(pickerOptions([], 'merchant', '  Lolita  ', none, [])).toEqual([
      { type: 'create', name: 'Lolita' },
    ])
  })
})

describe('pickerOptions with a blank query', () => {
  it('lists the live, active tags of the kind in tree order with their depth', () => {
    const tags = [
      tag('food', { name: 'Food' }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
      tag('car', { name: 'Car' }),
      tag('old', { name: 'Old', archived_at_utc: ARCHIVED }),
      tag('gone', { name: 'Gone', deleted_at_utc: ARCHIVED }),
      merchant('rewe', 'Rewe'),
    ]
    const options = pickerOptions(tags, 'category', '', none, [])
    expect(shown(options)).toEqual(['Car', 'Food', 'Food › Groceries'])
    expect(options.map((o) => o.type === 'tag' && o.depth)).toEqual([0, 0, 1])
  })
})

describe('pickerOptions with a blank query, in tree order', () => {
  it('keeps a sibling like "Food Court" after the whole Food branch', () => {
    const tags = [
      tag('food', { name: 'Food' }),
      tag('court', { name: 'Food Court' }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
    ]
    const options = pickerOptions(tags, 'category', '', none, [])
    expect(shown(options)).toEqual(['Food', 'Food › Groceries', 'Food Court'])
    expect(options.map((o) => o.type === 'tag' && o.depth)).toEqual([0, 1, 0])
  })

  it('lifts a child of an archived parent, which is not listed', () => {
    const tags = [
      tag('food', { name: 'Food', archived_at_utc: ARCHIVED }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
      tag('bread', { name: 'Bread', parent_id: asShortId('groceries') }),
    ]
    const options = pickerOptions(tags, 'category', '', none, [])
    expect(shown(options)).toEqual(['Food › Groceries', 'Food › Groceries › Bread'])
    expect(options.map((o) => o.type === 'tag' && o.depth)).toEqual([0, 1])
  })

  it('TXN-07.12 lifts a child of an excluded parent, which is not listed', () => {
    const tags = [
      tag('food', { name: 'Food' }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
      tag('bread', { name: 'Bread', parent_id: asShortId('groceries') }),
    ]
    const options = pickerOptions(tags, 'category', '', none, [], new Set([asShortId('food')]))
    expect(shown(options)).toEqual(['Food › Groceries', 'Food › Groceries › Bread'])
    expect(options.map((o) => o.type === 'tag' && o.depth)).toEqual([0, 1])
  })

  it('TXN-07.12 lifts a grandchild of an excluded parent exactly one level, to its grandparent', () => {
    const tags = [
      tag('bills', { name: 'Bills' }),
      tag('food', { name: 'Food' }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
      tag('bread', { name: 'Bread', parent_id: asShortId('groceries') }),
      tag('zoo', { name: 'Zoo' }),
    ]
    const options = pickerOptions(tags, 'category', '', none, [], new Set([asShortId('groceries')]))
    expect(shown(options)).toEqual(['Bills', 'Food', 'Food › Groceries › Bread', 'Zoo'])
    expect(options.map((o) => o.type === 'tag' && o.depth)).toEqual([0, 0, 1, 0])
  })
})

describe('heldPickerOption', () => {
  it('shows a held tag by its path, a pending one by its name, an unoffered one marked', () => {
    const tags = [
      tag('food', { name: 'Food' }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
      merchant('old', 'Old', { archived_at_utc: ARCHIVED }),
    ]
    const pending = [pendingMerchant('Lolita')]
    const label = (id: string) => heldPickerOption(asShortId(id), tags, pending)?.label
    expect(label('groceries')).toBe('Food › Groceries')
    expect(label('old')).toBe('Old (archived)')
    expect(label('new-Lolita')).toBe('Lolita')
    expect(label('missing')).toBeUndefined()
  })

  it('TXN-12.5 holds a deleted tag by its name, marked "(deleted)", keeping its own name for the chip', () => {
    const tags = [
      tag('food', { name: 'Food' }),
      tag('gone', { name: 'Groceries', parent_id: asShortId('food'), deleted_at_utc: ARCHIVED }),
    ]
    const held = heldPickerOption(asShortId('gone'), tags, [])
    // Marked with the tag's own name: a deleted tag is no longer offered under its path.
    expect(held?.label).toBe('Groceries (deleted)')
    expect(held?.name).toBe('Groceries')
  })
})

describe('KIND_NOUNS', () => {
  it('names a location a place', () => {
    expect(KIND_NOUNS).toEqual({
      category: 'category',
      merchant: 'merchant',
      location: 'place',
      journey: 'journey',
      tag: 'tag',
    })
  })
})

describe('pickerOptions by transaction kind', () => {
  const tags = [
    tag('earn', { name: 'Demo Earnings', is_income: true }),
    tag('salary', { name: 'Demo Salary', parent_id: asShortId('earn') }),
    tag('food', { name: 'Demo Food' }),
    tag('groceries', { name: 'Demo Groceries', parent_id: asShortId('food') }),
    // Its own flag differs from its parent's: it stays under its parent.
    tag('refund', { name: 'Demo Refund', parent_id: asShortId('food'), is_income: true }),
    tag('rent', { name: 'Demo Rent' }),
  ]
  const labels = (kind: 'expense' | 'income' | 'transfer' | undefined, query = '') =>
    shown(pickerOptions(tags, 'category', query, none, [], new Set(), kind))

  it('TXN-07.15 lists non-income categories first for an expense, each group in tree order', () => {
    expect(labels('expense')).toEqual([
      'Demo Food',
      'Demo Food › Demo Groceries',
      'Demo Food › Demo Refund',
      'Demo Rent',
      'Demo Earnings',
      'Demo Earnings › Demo Salary',
    ])
  })

  it('TXN-07.15 lists income categories first for an income', () => {
    expect(labels('income')).toEqual([
      'Demo Earnings',
      'Demo Earnings › Demo Salary',
      'Demo Food',
      'Demo Food › Demo Groceries',
      'Demo Food › Demo Refund',
      'Demo Rent',
    ])
  })

  it('TXN-07.15 keeps plain tree order for a transfer or no kind', () => {
    const plain = ['Demo Earnings', 'Demo Earnings › Demo Salary', 'Demo Food']
    expect(labels('transfer').slice(0, 3)).toEqual(plain)
    expect(labels(undefined).slice(0, 3)).toEqual(plain)
  })

  it('TXN-07.15 puts the kind’s group first in typed results too, keeping their ranking', () => {
    expect(labels('expense', 'demo').slice(0, 3)).toEqual([
      'Demo Food',
      'Demo Food › Demo Groceries',
      'Demo Food › Demo Refund',
    ])
    expect(labels('income', 'demo')[0]).toBe('Demo Earnings')
  })
})
