import { describe, expect, it } from 'vitest'
import type { ShortId } from '@/db/shortId'
import { groupsPolicy } from '../groupsPolicy'
import type { ArrangedGroup } from '../types'

const id = (s: string) => s as ShortId
const group = (
  g: string,
  inside: ArrangedGroup['inside'],
  below: ArrangedGroup['below'],
  ids: string[],
): ArrangedGroup => ({
  group_id: id(g),
  inside,
  below,
  budget_ids: ids.map(id),
})
const PERSONAL = group('personal', 'once', { kind: 'keep_out_all' }, ['max'])
const HOUSEHOLD = group('household', 'shared', { kind: 'shared' }, ['food', 'eating_out'])
const TRIPS = group('trips', 'shared', { kind: 'shared' }, ['lisbon'])

const policy = groupsPolicy([
  { from: '2026-01-01', value: { groups: [PERSONAL, HOUSEHOLD, TRIPS], ungrouped: [] } },
])
const cands = (matching: string[], forced: Record<string, 'in' | 'out'> = {}) =>
  ['max', 'food', 'eating_out', 'lisbon'].map((b) => ({
    budget_id: id(b),
    matches: matching.includes(b),
    forced: forced[b] ?? null,
  }))

describe('groupsPolicy', () => {
  it("counts Max's lunch in Lisbon only in Max's money", () =>
    expect(policy.place('2026-11-10', cands(['max', 'food', 'eating_out', 'lisbon']))).toEqual([
      { budget_id: 'max', counted: true, reason: { kind: 'rule' } },
      {
        budget_id: 'food',
        counted: false,
        reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' },
      },
      {
        budget_id: 'eating_out',
        counted: false,
        reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' },
      },
      {
        budget_id: 'lisbon',
        counted: false,
        reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' },
      },
    ]))
  it('counts a family dinner in Lisbon in Food, Eating out and Lisbon 2026', () =>
    expect(
      policy
        .place('2026-11-10', cands(['food', 'eating_out', 'lisbon']))
        .filter((p) => p.counted)
        .map((p) => p.budget_id),
    ).toEqual(['food', 'eating_out', 'lisbon']))
  it('lets a forced-out lunch reach Food', () =>
    expect(policy.place('2026-11-10', cands(['max', 'food'], { max: 'out' }))).toEqual([
      { budget_id: 'max', counted: false, reason: { kind: 'forced_out' } },
      { budget_id: 'food', counted: true, reason: { kind: 'rule' } },
    ]))
  it('a forced-in budget counts past a keep-out', () =>
    expect(policy.place('2026-11-10', cands(['max'], { lisbon: 'in' }))[1]).toEqual({
      budget_id: 'lisbon',
      counted: true,
      reason: { kind: 'forced_in' },
    }))
  it('a forced-in budget keeps the groups below out, like a counting one', () => {
    const p = groupsPolicy([
      { from: '2026-01-01', value: { groups: [PERSONAL, HOUSEHOLD], ungrouped: [] } },
    ])
    expect(p.place('2026-11-10', cands(['food'], { max: 'in' }))).toEqual([
      { budget_id: 'max', counted: true, reason: { kind: 'forced_in' } },
      {
        budget_id: 'food',
        counted: false,
        reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' },
      },
    ])
  })
  it('counts once in a once group', () => {
    const once = groupsPolicy([
      { from: '2026-01-01', value: { groups: [{ ...HOUSEHOLD, inside: 'once' }], ungrouped: [] } },
    ])
    expect(once.place('2026-11-10', cands(['food', 'eating_out']))[1]).toEqual({
      budget_id: 'eating_out',
      counted: false,
      reason: { kind: 'once', by_budget_id: 'food' },
    })
  })
  it('a forced-in budget takes the part for once', () => {
    const once = groupsPolicy([
      { from: '2026-01-01', value: { groups: [{ ...HOUSEHOLD, inside: 'once' }], ungrouped: [] } },
    ])
    expect(once.place('2026-11-10', cands(['food'], { eating_out: 'in' }))).toEqual([
      { budget_id: 'food', counted: true, reason: { kind: 'rule' } },
      { budget_id: 'eating_out', counted: true, reason: { kind: 'forced_in' } },
    ])
    const later = groupsPolicy([
      {
        from: '2026-01-01',
        value: {
          groups: [{ ...HOUSEHOLD, inside: 'once', budget_ids: [id('eating_out'), id('food')] }],
          ungrouped: [],
        },
      },
    ])
    expect(later.place('2026-11-10', cands(['food'], { eating_out: 'in' }))[1]).toEqual({
      budget_id: 'food',
      counted: false,
      reason: { kind: 'once', by_budget_id: 'eating_out' },
    })
  })
  it('keep_out names only the chosen groups', () => {
    const p = groupsPolicy([
      {
        from: '2026-01-01',
        value: {
          groups: [
            group('personal', 'once', { kind: 'keep_out', group_ids: [id('trips')] }, ['max']),
            HOUSEHOLD,
            TRIPS,
          ],
          ungrouped: [],
        },
      },
    ])
    expect(p.place('2026-11-10', cands(['max', 'food', 'lisbon']))).toEqual([
      { budget_id: 'max', counted: true, reason: { kind: 'rule' } },
      { budget_id: 'food', counted: true, reason: { kind: 'rule' } },
      {
        budget_id: 'lisbon',
        counted: false,
        reason: { kind: 'kept_out', group_id: 'personal', by_budget_id: 'max' },
      },
    ])
  })
  it("an arrangement from Dec 1 leaves November's placements alone", () => {
    const p = groupsPolicy([
      { from: '2026-01-01', value: { groups: [HOUSEHOLD], ungrouped: [id('max')] } },
      { from: '2026-12-01', value: { groups: [PERSONAL, HOUSEHOLD], ungrouped: [] } },
    ])
    expect(
      p
        .place('2026-11-20', cands(['max', 'food']))
        .filter((x) => x.counted)
        .map((x) => x.budget_id),
    ).toEqual(['food', 'max'])
    expect(
      p
        .place('2026-12-05', cands(['max', 'food']))
        .filter((x) => x.counted)
        .map((x) => x.budget_id),
    ).toEqual(['max'])
  })
  it('treats a budget in no list as the last ungrouped one', () =>
    expect(
      groupsPolicy([])
        .place('2026-11-10', cands(['food', 'lisbon']))
        .map((p) => p.budget_id),
    ).toEqual(['food', 'lisbon']))
})
