import { describe, expect, it } from 'vitest'
import { asShortId } from '@/db/shortId'
import { applyArrangementEdits, renameGroup, type ArrangementEdit } from '../arrangementEdits'
import type { Arrangement } from '../types'
import { group } from './fixtures'

const id = asShortId

/** Personal (once, keep out of all below): w; Household (shared): f, e; ungrouped: x. */
function seeded(): Arrangement {
  return {
    groups: [
      group('personal', 'once', { kind: 'keep_out_all' }, ['w']),
      group('household', 'shared', { kind: 'shared' }, ['f', 'e']),
    ],
    ungrouped: [id('x')],
  }
}

/** Each group as "name: budgets", then the ungrouped ones, for short assertions. */
function lists(a: Arrangement): string[] {
  return [
    ...a.groups.map((g) => `${g.group_id}: ${g.budget_ids.join(' ')}`),
    `ungrouped: ${a.ungrouped.join(' ')}`,
  ]
}

describe('applyArrangementEdits', () => {
  it('moves a budget between groups in every version it is applied to', () => {
    const october = seeded()
    // A later version: Household's order changed and Personal gained a budget.
    const december: Arrangement = {
      groups: [
        group('personal', 'once', { kind: 'keep_out_all' }, ['w', 'm']),
        group('household', 'shared', { kind: 'shared' }, ['e', 'f']),
      ],
      ungrouped: [],
    }
    const edits: ArrangementEdit[] = [
      { kind: 'move_budget', budget_id: id('f'), group_id: id('personal'), index: 0 },
    ]
    expect(lists(applyArrangementEdits(october, edits))).toEqual([
      'personal: f w',
      'household: e',
      'ungrouped: x',
    ])
    expect(lists(applyArrangementEdits(december, edits))).toEqual([
      'personal: f w m',
      'household: e',
      'ungrouped: ',
    ])
  })

  it('moves a budget listed nowhere, and one into or out of the ungrouped list', () => {
    const edits: ArrangementEdit[] = [
      { kind: 'move_budget', budget_id: id('new'), group_id: id('household'), index: 1 },
      { kind: 'move_budget', budget_id: id('w'), group_id: null, index: 0 },
      { kind: 'move_budget', budget_id: id('x'), group_id: id('personal'), index: 0 },
    ]
    expect(lists(applyArrangementEdits(seeded(), edits))).toEqual([
      'personal: x',
      'household: f new e',
      'ungrouped: w',
    ])
  })

  it('skips an edit naming a group the version lacks', () => {
    const edits: ArrangementEdit[] = [
      { kind: 'move_budget', budget_id: id('f'), group_id: id('trips'), index: 0 },
      { kind: 'move_group', group_id: id('trips'), index: 0 },
      { kind: 'set_switches', group_id: id('trips'), inside: 'once', below: { kind: 'shared' } },
      { kind: 'end_group', group_id: id('trips') },
    ]
    // Nothing moved: f stays in Household rather than leaving it for nowhere.
    expect(applyArrangementEdits(seeded(), edits)).toEqual(seeded())
  })

  it('ending a group puts its budgets on top of ungrouped and drops it from keep-out lists', () => {
    const a: Arrangement = {
      groups: [
        group('personal', 'once', { kind: 'keep_out', group_ids: [id('household'), id('trips')] }, [
          'w',
        ]),
        group('work', 'shared', { kind: 'keep_out', group_ids: [id('household')] }, ['k']),
        group('household', 'shared', { kind: 'shared' }, ['f', 'e']),
        group('trips', 'shared', { kind: 'shared' }, ['t']),
      ],
      ungrouped: [id('x')],
    }
    const out = applyArrangementEdits(a, [{ kind: 'end_group', group_id: id('household') }])
    expect(lists(out)).toEqual(['personal: w', 'work: k', 'trips: t', 'ungrouped: f e x'])
    expect(out.groups[0]!.below).toEqual({ kind: 'keep_out', group_ids: [id('trips')] })
    // Kept out of nothing any more: shared with the groups below.
    expect(out.groups[1]!.below).toEqual({ kind: 'shared' })
  })

  it('adds a group at an index with its switches', () => {
    const out = applyArrangementEdits(seeded(), [
      {
        kind: 'add_group',
        group_id: id('trips'),
        index: 1,
        inside: 'once',
        below: { kind: 'keep_out', group_ids: [id('household')] },
      },
      { kind: 'move_budget', budget_id: id('x'), group_id: id('trips'), index: 0 },
    ])
    expect(lists(out)).toEqual(['personal: w', 'trips: x', 'household: f e', 'ungrouped: '])
    expect(out.groups[1]).toEqual({
      group_id: id('trips'),
      inside: 'once',
      below: { kind: 'keep_out', group_ids: [id('household')] },
      budget_ids: [id('x')],
    })
  })

  it('sets the switches and moves a group', () => {
    const out = applyArrangementEdits(seeded(), [
      {
        kind: 'set_switches',
        group_id: id('household'),
        inside: 'once',
        below: { kind: 'keep_out_all' },
      },
      { kind: 'move_group', group_id: id('household'), index: 0 },
    ])
    expect(lists(out)).toEqual(['household: f e', 'personal: w', 'ungrouped: x'])
    expect(out.groups[0]).toMatchObject({ inside: 'once', below: { kind: 'keep_out_all' } })
  })

  it('clamps an index past the end', () => {
    const out = applyArrangementEdits(seeded(), [
      { kind: 'move_budget', budget_id: id('w'), group_id: id('household'), index: 99 },
      { kind: 'move_group', group_id: id('personal'), index: 99 },
      {
        kind: 'add_group',
        group_id: id('trips'),
        index: -1, // before the start, not one from the end
        inside: 'shared',
        below: { kind: 'shared' },
      },
    ])
    expect(lists(out)).toEqual(['trips: ', 'household: f e w', 'personal: ', 'ungrouped: x'])
  })

  it('renames a group in every edit, keep-out lists included', () => {
    const temp = id('temp')
    const edits: ArrangementEdit[] = [
      {
        kind: 'add_group',
        group_id: temp,
        index: 0,
        inside: 'once',
        below: { kind: 'keep_out', group_ids: [temp, id('household')] },
      },
      { kind: 'move_group', group_id: temp, index: 1 },
      {
        kind: 'set_switches',
        group_id: id('personal'),
        inside: 'once',
        below: { kind: 'keep_out', group_ids: [temp] },
      },
      { kind: 'move_budget', budget_id: id('f'), group_id: temp, index: 0 },
      { kind: 'move_budget', budget_id: id('e'), group_id: null, index: 0 },
      { kind: 'end_group', group_id: temp },
    ]
    const renamed = renameGroup(edits, temp, id('trips'))
    expect(JSON.stringify(renamed)).not.toContain('temp')
    expect(renamed).toEqual(JSON.parse(JSON.stringify(edits).replace(/"temp"/g, '"trips"')))
    expect(edits[0]).toMatchObject({ group_id: 'temp' })
  })

  it('leaves the arrangement it is given as it was', () => {
    const a = seeded()
    const before = structuredClone(a)
    applyArrangementEdits(a, [
      { kind: 'move_budget', budget_id: id('f'), group_id: id('personal'), index: 0 },
      {
        kind: 'set_switches',
        group_id: id('personal'),
        inside: 'shared',
        below: { kind: 'keep_out', group_ids: [] },
      },
      { kind: 'end_group', group_id: id('household') },
      { kind: 'move_group', group_id: id('personal'), index: 1 },
    ])
    expect(a).toEqual(before)
  })
})
