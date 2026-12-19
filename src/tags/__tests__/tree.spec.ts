import { describe, it, expect } from 'vitest'
import { primeIcon } from '@/icons/sets'
import { asShortId } from '@/db/shortId'
import type { Tag } from '@/db/types'
import {
  buildTree,
  filterTree,
  flattenTree,
  heldOption,
  levelOf,
  linkFilter,
  movedTo,
  orderByMatch,
  pathLabel,
  placeMatch,
  subtreeIds,
  tagMatches,
  tagOptions,
  tagPath,
  tagSuggestions,
  tagTreeOptions,
  type LinkChoice,
  type TagNode,
} from '../tree'
import { byId, tag } from './fixtures'

const DELETED = new Date('2026-10-27T00:00:00.000Z')
const ARCHIVED = new Date('2026-10-28T00:00:00.000Z')
const under = (parent: string) => ({ parent_id: asShortId(parent) })

/** The tree as nested names, for readable assertions. */
function shape(nodes: readonly TagNode[]): unknown[] {
  return nodes.map((n) =>
    n.children.length === 0 ? n.tag.name : { [n.tag.name]: shape(n.children) },
  )
}

describe('buildTree', () => {
  it('nests children under their parents, sorted by name', () => {
    const tags = [
      tag('food', { name: 'Food' }),
      tag('snacks', { name: 'snacks', ...under('food') }),
      tag('bakery', { name: 'Bakery', ...under('food') }),
      tag('chips', { name: 'Chips', ...under('snacks') }),
      tag('cars', { name: 'cars' }),
    ]
    expect(shape(buildTree(tags, 'category'))).toEqual([
      'cars',
      { Food: ['Bakery', { snacks: ['Chips'] }] },
    ])
  })

  it('breaks name ties by id', () => {
    const tags = [tag('b', { name: 'Rewe' }), tag('a', { name: 'rewe' })]
    expect(buildTree(tags, 'category').map((n) => n.tag.id)).toEqual(['a', 'b'])
  })

  it('leaves out deleted tags and other kinds', () => {
    const tags = [
      tag('food'),
      tag('gone', { deleted_at_utc: DELETED }),
      tag('rewe', { kind: 'merchant' }),
    ]
    expect(shape(buildTree(tags, 'category'))).toEqual(['food'])
  })

  it('puts a tag whose parent is not live at the top level', () => {
    const tags = [
      tag('gone', { deleted_at_utc: DELETED }),
      tag('orphan', under('gone')),
      tag('lost', under('missing0001')),
      tag('mixed', under('rewe')),
      tag('rewe', { kind: 'merchant' }),
    ]
    expect(shape(buildTree(tags, 'category'))).toEqual(['lost', 'mixed', 'orphan'])
  })

  it('shows tags caught in a parent loop once, from the top level', () => {
    const tags = [tag('a', under('b')), tag('b', under('a')), tag('c', under('b'))]
    expect(shape(buildTree(tags, 'category'))).toEqual([{ a: [{ b: ['c'] }] }])
  })
})

describe('sibling order', () => {
  const names = (tags: Tag[], kind: 'category' = 'category') =>
    flattenTree(buildTree(tags, kind), () => true).map((r) => r.tag.name)

  it('TAGS-16.2 lists placed siblings by position, then the never-placed by name', () => {
    const tags = [
      tag('a', { name: 'Apples' }),
      tag('c', { name: 'Cars', sort_order: 1 }),
      tag('f', { name: 'Food', sort_order: 0 }),
      tag('b', { name: 'Bakery' }),
    ]
    expect(names(tags)).toEqual(['Food', 'Cars', 'Apples', 'Bakery'])
  })

  it('TAGS-16.2 orders each level on its own, children under their parent', () => {
    const tags = [
      tag('f', { name: 'Food', sort_order: 1 }),
      tag('s', { name: 'Snacks', sort_order: 1, ...under('f') }),
      tag('k', { name: 'Bakery', sort_order: 0, ...under('f') }),
      tag('c', { name: 'Cars', sort_order: 0 }),
    ]
    expect(names(tags)).toEqual(['Cars', 'Food', 'Bakery', 'Snacks'])
  })

  it('TAGS-16.6 settles equal positions by name, then id', () => {
    const tags = [
      tag('b', { name: 'Same', sort_order: 0 }),
      tag('a', { name: 'same', sort_order: 0 }),
      tag('z', { name: 'Alpha', sort_order: 0 }),
    ]
    expect(buildTree(tags, 'category').map((n) => n.tag.id)).toEqual(['z', 'a', 'b'])
  })

  it('TAGS-16.3 gives the pickers the same order as the page, children after their parent', () => {
    const tags = [
      tag('f', { name: 'Food', sort_order: 1 }),
      tag('k', { name: 'Bakery', ...under('f') }),
      tag('c', { name: 'Cars', sort_order: 0 }),
      tag('a', { name: 'Apples' }),
    ]
    expect(tagOptions(tags, 'category').map((o) => o.label)).toEqual([
      'Cars',
      'Food',
      'Food › Bakery',
      'Apples',
    ])
    expect(tagTreeOptions(tags, 'category').map((o) => o.label)).toEqual([
      'Cars',
      'Food',
      'Food › Bakery',
      'Apples',
    ])
    expect(tagSuggestions(tags, 'category', 'a', []).map((o) => o.label)).toEqual([
      'Cars',
      'Food › Bakery',
      'Apples',
    ])
  })

  it('TAGS-16.1 levelOf finds the whole level of a tag, movedTo puts it at an index', () => {
    const tags = [
      tag('f', { name: 'Food' }),
      tag('k', { name: 'Bakery', ...under('f') }),
      tag('s', { name: 'Snacks', ...under('f') }),
    ]
    const level = levelOf(buildTree(tags, 'category'), asShortId('s'))!
    expect(level.map((t) => t.name)).toEqual(['Bakery', 'Snacks'])
    const ids = level.map((t) => t.id)
    expect(movedTo(ids, asShortId('s'), 0)).toEqual(['s', 'k'].map(asShortId))
    expect(movedTo(ids, asShortId('k'), 9)).toEqual(['s', 'k'].map(asShortId))
    expect(movedTo(ids, asShortId('nope'), 0)).toEqual(ids)
  })
})

describe('filterTree', () => {
  const tags = [
    tag('food'),
    tag('groceries', under('food')),
    tag('bakery', under('food')),
    tag('fun'),
  ]
  const tree = buildTree(tags, 'category')

  it('keeps matches and their ancestors only', () => {
    expect(shape(filterTree(tree, (t) => t.name === 'bakery'))).toEqual([{ food: ['bakery'] }])
  })

  it('drops the descendants of a match that do not match', () => {
    expect(shape(filterTree(tree, (t) => t.name === 'food'))).toEqual(['food'])
  })

  it('keeps everything for a filter that matches all', () => {
    expect(filterTree(tree, () => true)).toEqual(tree)
  })

  it('keeps an archived tag as the parent of active ones, and drops it otherwise', () => {
    const archived = { archived_at_utc: ARCHIVED }
    const withArchived = buildTree(
      [
        tag('summer', archived),
        tag('lisbon', under('summer')),
        tag('old', { ...archived, ...under('summer') }),
        tag('winter', archived),
      ],
      'category',
    )
    expect(shape(filterTree(withArchived, (t) => t.archived_at_utc === null))).toEqual([
      { summer: ['lisbon'] },
    ])
  })
})

describe('tagMatches', () => {
  const rewe = tag('rewe', { name: 'Rewe', synonyms: ['REWE Markt'] })

  it('matches everything for an empty query', () => {
    expect(tagMatches(rewe, '  ', [])).toBe(true)
  })

  it('finds a name, a synonym or a merged name, ignoring case', () => {
    expect(tagMatches(rewe, 'ewe', [])).toBe(true)
    expect(tagMatches(rewe, 'markt', [])).toBe(true)
    expect(tagMatches(rewe, 'billa', ['Billa Wien'])).toBe(true)
    expect(tagMatches(rewe, 'edeka', [])).toBe(false)
  })
})

describe('placeMatch', () => {
  const place = (name: string) => tag(name.toLowerCase(), { kind: 'location', name })

  it('TAGS-11.9 finds a place by its own names first, then by its merchant\'s names', () => {
    const online = place('Rewe online')
    const alex = place('Alexanderplatz')
    expect(placeMatch(online, 'Rewe', [], [])).toBe('own')
    expect(placeMatch(alex, 'Rewe', [], ['Rewe'])).toBe('merchant')
    expect(placeMatch(online, 'Rewe', [], ['Rewe'])).toBe('own')
    expect(placeMatch(alex, 'Rewe', [], [])).toBeNull()
  })

  it('TAGS-11.9 finds a place through its merchant\'s other name', () => {
    expect(placeMatch(place('Alexanderplatz'), 'markt', [], ['Rewe', 'REWE Markt'])).toBe('merchant')
  })

  it('TAGS-11.9 matches everything for an empty query, as an own match', () => {
    expect(placeMatch(place('Alexanderplatz'), ' ', [], ['Rewe'])).toBe('own')
  })
})

describe('placeMatch names', () => {
  const place = tag('p', { kind: 'location', name: 'Alexanderplatz' })

  it('TAGS-11.9 TAGS-01.12 matches a merchant\u2019s name ignoring case and accents, as own names do', () => {
    expect(placeMatch(place, 'CAF\u00c9', [], ['Caf\u00e9 Kranz'])).toBe('merchant')
    expect(placeMatch(place, 'cafe', [], ['Caf\u00e9 Kranz'])).toBe('merchant')
    expect(tagMatches(tag('c', { name: 'Caf\u00e9' }), 'cafe', [])).toBe(true)
  })

  it('TAGS-01.12 ignores punctuation and spaces in names and in the query', () => {
    expect(tagMatches(tag('ca', { name: 'C&A' }), 'ca', [])).toBe(true)
    expect(tagMatches(tag('ca', { name: 'CA' }), 'c&a', [])).toBe(true)
    expect(tagMatches(tag('r', { name: 'Rewe-Markt' }), 'rewe markt', [])).toBe(true)
    // A query of punctuation only still has to be found as typed, not match everything.
    expect(tagMatches(tag('x', { name: 'Rewe' }), '&', [])).toBe(false)
    expect(tagMatches(tag('ca', { name: 'C&A' }), '&', [])).toBe(true)
  })

  it('TAGS-11.12 finds a place by its address after its own and its merchant\u2019s names', () => {
    const alex = tag('a', { kind: 'location', name: 'Alexanderplatz' })
    expect(placeMatch(alex, 'kollwitz', [], [], 'Kollwitzplatz 3, Berlin')).toBe('address')
    expect(placeMatch(alex, 'KOLLWITZPLATZ', [], [], 'Kollwitzplatz 3')).toBe('address')
    expect(placeMatch(alex, 'strasse', [], [], 'Stra\u00dfe 5')).toBeNull()
    expect(placeMatch(alex, 'strase', [], [], 'Stra\u00dfe 5')).toBeNull()
    expect(placeMatch(alex, 'platz 3', [], [], 'Kollwitzplatz 3')).toBe('address')
    expect(placeMatch(alex, 'alex', [], ['Rewe'], 'Alex street')).toBe('own')
    expect(placeMatch(alex, 'rewe', [], ['Rewe'], 'Rewe street')).toBe('merchant')
    expect(placeMatch(alex, 'berlin', [], [], null)).toBeNull()
  })

  it('TAGS-11.9 takes the place\u2019s own merged names as own matches', () => {
    expect(placeMatch(place, 'platz alt', ['Platz Alt'], ['Rewe'])).toBe('own')
  })
})

describe('orderByMatch', () => {
  it('TAGS-11.9 lists own matches before merchant matches, each by name, and ranks a parent by its best child', () => {
    const tags = [
      tag('a', { name: 'Alexanderplatz' }),
      tag('o', { name: 'Rewe online' }),
      tag('b', { name: 'Berlin' }),
      tag('m', { name: 'Mitte', parent_id: asShortId('b') }),
      tag('z', { name: 'Zoo' }),
    ]
    const rank = (t: Tag) => (t.name === 'Rewe online' ? 0 : t.name === 'Zoo' ? 2 : 1)
    const ordered = orderByMatch(buildTree(tags, 'category'), rank)
    expect(ordered.map((n) => n.tag.name)).toEqual(['Rewe online', 'Alexanderplatz', 'Berlin', 'Zoo'])
  })

  it('TAGS-11.9 puts a parent kept only for a matching child after own matches, by that child\u2019s rank', () => {
    const tags = [
      tag('b', { name: 'Berlin' }),
      tag('m', { name: 'Mitte', parent_id: asShortId('b') }),
      tag('z', { name: 'Zoo' }),
    ]
    const rank = (t: Tag) => (t.name === 'Zoo' ? 0 : t.name === 'Mitte' ? 1 : Infinity)
    const ordered = orderByMatch(buildTree(tags, 'category'), rank)
    expect(ordered.map((n) => n.tag.name)).toEqual(['Zoo', 'Berlin'])
    expect(ordered[1]!.children.map((n) => n.tag.name)).toEqual(['Mitte'])
  })
})

describe('tagPath and pathLabel', () => {
  it('names the tag and its ancestors from the top', () => {
    const map = byId(
      tag('food', { name: 'Food' }),
      tag('groceries', { name: 'Groceries', ...under('food') }),
    )
    expect(pathLabel(tagPath(map.get(asShortId('groceries'))!, map))).toBe('Food › Groceries')
  })

  it('stops on a loop', () => {
    const map = byId(tag('a', under('b')), tag('b', under('a')))
    expect(tagPath(map.get(asShortId('a'))!, map)).toEqual(['b', 'a'])
  })
})

describe('subtreeIds', () => {
  it('covers the tag and its live descendants, and survives a loop', () => {
    const tags: Tag[] = [
      tag('food'),
      tag('groceries', under('food')),
      tag('bread', under('groceries')),
      tag('gone', { ...under('food'), deleted_at_utc: DELETED }),
      tag('fun'),
      tag('x', under('y')),
      tag('y', under('x')),
    ]
    expect([...subtreeIds(asShortId('food'), tags)].sort()).toEqual(['bread', 'food', 'groceries'])
    expect([...subtreeIds(asShortId('x'), tags)].sort()).toEqual(['x', 'y'])
  })
})

describe('tagOptions', () => {
  it('lists live tags of the kind by path with their look, without the excluded ones', () => {
    const tags = [
      tag('food', { name: 'Food', colour: '#ef4444', icon: primeIcon('gift') }),
      tag('groceries', { name: 'Groceries', ...under('food') }),
      tag('bakery', { name: 'Bakery', ...under('food') }),
      tag('drinks', { name: 'Drinks', colour: '#3b82f6' }),
      tag('gone', { name: 'Gone', deleted_at_utc: DELETED }),
      tag('rewe', { name: 'Rewe', kind: 'merchant' }),
    ]
    const fallback = primeIcon('tag') // the kind's icon
    expect(tagOptions(tags, 'category', new Set([asShortId('bakery')]))).toEqual([
      // No icon of its own: the kind's.
      { id: 'drinks', label: 'Drinks', icon: primeIcon('tag'), colour: '#3b82f6', fallback },
      { id: 'food', label: 'Food', icon: primeIcon('gift'), colour: '#ef4444', fallback },
      // Inherited from Food.
      {
        id: 'groceries',
        label: 'Food › Groceries',
        icon: primeIcon('gift'),
        colour: '#ef4444',
        fallback,
      },
    ])
  })

  it('leaves out archived tags, but not their active children', () => {
    const tags = [
      tag('summer', { name: 'Summer', archived_at_utc: ARCHIVED }),
      tag('lisbon', { name: 'Lisbon', ...under('summer') }),
      tag('winter', { name: 'Winter' }),
    ]
    expect(tagOptions(tags, 'category').map((o) => o.label)).toEqual(['Summer › Lisbon', 'Winter'])
  })
})

describe('tagSuggestions', () => {
  const plain = (id: string, over: Partial<Tag> = {}) => tag(id, { kind: 'tag', ...over })
  const tags = [
    plain('family', { name: 'family', colour: '#ef4444', icon: primeIcon('heart') }),
    plain('mia', { name: 'mia', ...under('family') }),
    plain('kids', { name: 'kids', synonyms: ['Mimi'] }),
    plain('work', { name: 'work' }),
    plain('old', { name: 'Minsk', archived_at_utc: ARCHIVED }),
    plain('gone', { name: 'mine', deleted_at_utc: DELETED }),
    tag('milk', { name: 'Milk' }), // a category
  ]

  it('offers live, active tags of the kind by a name or another name, by path with their look', () => {
    const found = tagSuggestions(tags, 'tag', 'MI', [])
    expect(found.map((s) => [s.label, s.name])).toEqual([
      ['family', 'family'],
      ['family › mia', 'mia'],
      ['kids', 'kids'], // by its synonym; picking it gives the main name
    ])
    // Inherited from family.
    expect(found[1]).toMatchObject({ id: 'mia', icon: primeIcon('heart'), colour: '#ef4444' })
  })

  it('finds a merged name too', () => {
    const merged = new Map([[asShortId('work'), ['Office']]])
    expect(tagSuggestions(tags, 'tag', 'offi', [], merged).map((s) => s.name)).toEqual(['work'])
  })

  it('leaves out the names already chosen, ignoring case, and offers nothing for a blank query', () => {
    expect(tagSuggestions(tags, 'tag', 'mi', ['FAMILY', 'kids']).map((s) => s.name)).toEqual([
      'mia',
    ])
    expect(tagSuggestions(tags, 'tag', '  ', [])).toEqual([])
  })
})

describe('heldOption', () => {
  const tags = [
    tag('rewe', { name: 'Rewe', colour: '#ef4444' }),
    tag('kaisers', { name: "Kaiser's", archived_at_utc: ARCHIVED, ...under('rewe') }),
    tag('gone', { name: 'Gone', deleted_at_utc: DELETED, archived_at_utc: ARCHIVED }),
  ]
  const map = byId(...tags)

  it('labels a held tag the pickers do not offer by its name and why', () => {
    expect(heldOption(asShortId('kaisers'), map)).toMatchObject({
      id: 'kaisers',
      label: "Kaiser's (archived)",
      colour: '#ef4444', // its look, inherited as usual
    })
    expect(heldOption(asShortId('gone'), map)).toMatchObject({ label: 'Gone (deleted)' })
  })

  it('is null for an offered tag, an unknown id or none', () => {
    expect(heldOption(asShortId('rewe'), map)).toBeNull()
    expect(heldOption(asShortId('nowhere'), map)).toBeNull()
    expect(heldOption(null, map)).toBeNull()
  })
})

describe('flattenTree', () => {
  it('lists the rows in order with their depth, skipping closed branches', () => {
    const tags = [
      tag('food'),
      tag('groceries', under('food')),
      tag('bread', under('groceries')),
      tag('fun'),
    ]
    const tree = buildTree(tags, 'category')
    const rows = (open: (id: string) => boolean) =>
      flattenTree(tree, open).map((r) => [r.tag.id, r.depth, r.hasChildren, r.open])
    expect(rows(() => true)).toEqual([
      ['food', 0, true, true],
      ['groceries', 1, true, true],
      ['bread', 2, false, false],
      ['fun', 0, false, false],
    ])
    expect(rows((id) => id !== 'groceries')).toEqual([
      ['food', 0, true, true],
      ['groceries', 1, true, false],
      ['fun', 0, false, false],
    ])
  })
})

describe('linkFilter', () => {
  const tags: Tag[] = [
    tag('food'),
    tag('groceries', under('food')),
    tag('bread', under('groceries')),
    tag('fun'),
    tag('rewe', { kind: 'merchant' }),
    tag('bakery', { kind: 'merchant' }),
    tag('kiosk', { kind: 'merchant' }),
    tag('cinema', { kind: 'merchant' }),
  ]
  // Each merchant's default category.
  const links = new Map([
    [asShortId('rewe'), asShortId('groceries')],
    [asShortId('bakery'), asShortId('bread')],
    [asShortId('cinema'), asShortId('fun')],
  ])
  const merchants = tags.filter((t) => t.kind === 'merchant')
  const kept = (choice: LinkChoice, subtree: boolean) =>
    merchants.filter(linkFilter(choice, links, tags, subtree)).map((t) => t.id)

  it('keeps every tag for any', () => {
    expect(kept('any', true)).toEqual(['rewe', 'bakery', 'kiosk', 'cinema'])
  })

  it('keeps the tags that link to nothing for none', () => {
    expect(kept('none', true)).toEqual(['kiosk'])
  })

  it('keeps the tags linked to the chosen one', () => {
    expect(kept(asShortId('groceries'), false)).toEqual(['rewe'])
    expect(kept(asShortId('food'), false)).toEqual([])
  })

  it('with subtree, also the tags linked to one of its descendants', () => {
    expect(kept(asShortId('food'), true)).toEqual(['rewe', 'bakery'])
    expect(kept(asShortId('groceries'), true)).toEqual(['rewe', 'bakery'])
    expect(kept(asShortId('bread'), true)).toEqual(['bakery'])
  })
})

describe('tagTreeOptions', () => {
  it("lists a kind's live tags in their tree, indented by depth, archived ones marked in place", () => {
    const tags = [
      tag('food', { name: 'Food', colour: '#ef4444', icon: primeIcon('gift') }),
      tag('groceries', { name: 'Groceries', ...under('food') }),
      tag('bakery', { name: 'Bakery', ...under('food'), archived_at_utc: ARCHIVED }),
      tag('bread', { name: 'Bread', ...under('bakery') }),
      tag('drinks', { name: 'Drinks' }),
      tag('gone', { name: 'Gone', deleted_at_utc: DELETED }),
      tag('rewe', { name: 'Rewe', kind: 'merchant' }),
    ]
    const options = tagTreeOptions(tags, 'category')
    expect(options.map((o) => [o.id, o.depth, o.name, o.parents, o.label])).toEqual([
      ['drinks', 0, 'Drinks', '', 'Drinks'],
      ['food', 0, 'Food', '', 'Food'],
      ['bakery', 1, 'Bakery (archived)', 'Food', 'Food › Bakery (archived)'],
      ['bread', 2, 'Bread', 'Food › Bakery', 'Food › Bakery › Bread'],
      ['groceries', 1, 'Groceries', 'Food', 'Food › Groceries'],
    ])
    // The look the tag shows (inherited from Food here).
    expect(options[4]).toMatchObject({ icon: primeIcon('gift'), colour: '#ef4444' })
    expect(tagTreeOptions(tags, 'merchant').map((o) => o.id)).toEqual(['rewe'])
    expect(tagTreeOptions(tags, 'journey')).toEqual([])
  })
})
