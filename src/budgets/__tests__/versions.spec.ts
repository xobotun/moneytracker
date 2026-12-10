import { describe, expect, it } from 'vitest'
import type { VersionInput } from '../repository'
import {
  applyChange,
  applyFieldChange,
  archiveVersions,
  lastSettingsAt,
  laterFieldChanges,
  rankedByLanding,
  sameValue,
  unarchiveVersions,
  versionAt,
  type ChangeScope,
} from '../versions'

const v = <T>(from: string, value: T): VersionInput<T> => ({ from, value })
const eq = (a: unknown, b: unknown) => a === b

describe('versions', () => {
  it('finds the version in effect', () => {
    const vs = [v('2026-01-01', 'a'), v('2026-06-01', 'b')]
    expect(versionAt(vs, '2025-12-31')).toBeNull()
    expect(versionAt(vs, '2026-05-31')!.value).toBe('a')
    expect(versionAt(vs, '2026-06-01')!.value).toBe('b')
    expect(lastSettingsAt([v('2026-01-01', 'a'), v('2026-06-01', null)], '2026-08-01')).toBe('a')
  })

  const ch = (
    scope: ChangeScope,
    vs: VersionInput<number>[] = [v('2026-01-01', 700)],
    change: (x: number) => number = () => 800,
  ) => applyChange(vs, change, scope, '2026-11-01', '2026-12-01', eq)

  it('changes from this period on', () =>
    expect(ch('from_this')).toEqual([v('2026-01-01', 700), v('2026-11-01', 800)]))
  it('changes from the next period on', () =>
    expect(ch('from_next')).toEqual([v('2026-01-01', 700), v('2026-12-01', 800)]))
  it('this period only writes two versions, the next period has the old value', () => {
    const out = ch('this_only')
    expect(out).toEqual([v('2026-01-01', 700), v('2026-11-01', 800), v('2026-12-01', 700)])
    expect(versionAt(out, '2026-12-15')!.value).toBe(700)
  })
  it('this period only leaves a later version alone', () =>
    expect(ch('this_only', [v('2026-01-01', 700), v('2026-12-01', 900)])).toEqual([
      v('2026-01-01', 700),
      v('2026-11-01', 800),
      v('2026-12-01', 900),
    ]))
  it('rewrites all history', () =>
    expect(ch('all_history', [v('2026-01-01', 700), v('2026-06-01', 750)], (x) => x + 100)).toEqual(
      [v('2026-01-01', 800), v('2026-06-01', 850)],
    ))
  it('changes later versions too', () =>
    expect(ch('from_this', [v('2026-01-01', 700), v('2026-12-01', 900)], (x) => x + 100)).toEqual([
      v('2026-01-01', 700),
      v('2026-11-01', 800),
      v('2026-12-01', 1000),
    ]))
  it('merges equal neighbours, keeping the first', () =>
    expect(
      applyChange(
        [v('2026-01-01', 700), v('2026-11-01', 800)],
        () => 700,
        'from_this',
        '2026-11-01',
        null,
        eq,
      ),
    ).toEqual([v('2026-01-01', 700)]))
  it('does not modify its input', () => {
    const vs = [v('2026-01-01', 700)]
    ch('from_this', vs)
    expect(vs).toEqual([v('2026-01-01', 700)])
  })
  it('refuses a next-period scope without a next period, and a day before the start', () => {
    expect(() =>
      applyChange([v('2026-01-01', 700)], () => 800, 'this_only', '2026-11-01', null, eq),
    ).toThrow(RangeError)
    expect(() =>
      applyChange([v('2026-01-01', 700)], () => 800, 'from_next', '2026-11-01', null, eq),
    ).toThrow(RangeError)
    expect(() =>
      applyChange([v('2026-01-01', 700)], () => 800, 'from_this', '2025-11-01', '2025-12-01', eq),
    ).toThrow(RangeError)
  })

  it('archives three ways', () => {
    const vs = [v('2026-01-01', 'S'), v('2026-12-01', 'S2')]
    expect(archiveVersions(vs, 'drop_current', '2026-11-01', '2026-11-14', '2026-12-01')).toEqual([
      v('2026-01-01', 'S'),
      v('2026-11-01', null),
    ])
    expect(archiveVersions(vs, 'stop_today', '2026-11-01', '2026-11-14', '2026-12-01')).toEqual([
      v('2026-01-01', 'S'),
      v('2026-11-15', null),
    ])
    expect(archiveVersions(vs, 'stop_next', '2026-11-01', '2026-11-14', '2026-12-01')).toEqual([
      v('2026-01-01', 'S'),
      v('2026-12-01', null),
    ])
    expect(() =>
      archiveVersions(vs, 'drop_current', '2026-01-01', '2026-01-10', '2026-02-01'),
    ).toThrow(RangeError)
    expect(() => archiveVersions(vs, 'stop_next', '2026-11-01', '2026-11-14', null)).toThrow(
      RangeError,
    )
  })
  it('refuses an archive day that would remove the whole history', () => {
    // created Nov 10, archived from the Nov 1 period start
    expect(() =>
      archiveVersions(
        [v('2026-11-10', 'S')],
        'drop_current',
        '2026-11-01',
        '2026-11-14',
        '2026-12-01',
      ),
    ).toThrow(RangeError)
    expect(() =>
      archiveVersions(
        [v('2026-11-10', 'S')],
        'stop_next',
        '2026-10-01',
        '2026-11-14',
        '2026-11-01',
      ),
    ).toThrow(RangeError)
  })
  it('stop_today rolls over a month end', () =>
    expect(
      archiveVersions([v('2026-01-01', 'S')], 'stop_today', '2026-12-01', '2026-12-31', null),
    ).toEqual([v('2026-01-01', 'S'), v('2027-01-01', null)]))

  it('unarchiving right back gives the list as before', () => {
    const vs = [v('2026-01-01', 'S')]
    expect(
      unarchiveVersions(
        archiveVersions(vs, 'stop_next', '2026-11-01', '2026-11-14', '2026-12-01'),
        'current_start',
        '2026-11-01',
        '2026-11-14',
        '2026-12-01',
        eq,
      ),
    ).toEqual(vs)
    expect(
      unarchiveVersions(
        archiveVersions(vs, 'stop_today', '2026-11-01', '2026-11-14', '2026-12-01'),
        'today',
        '2026-11-01',
        '2026-11-14',
        '2026-12-01',
        eq,
      ),
    ).toEqual(vs)
    expect(
      unarchiveVersions(
        [v('2026-01-01', 'S'), v('2026-11-15', null)],
        'next_start',
        '2026-11-01',
        '2026-11-14',
        '2026-12-01',
        eq,
      ),
    ).toEqual([v('2026-01-01', 'S'), v('2026-11-15', null), v('2026-12-01', 'S')])
  })

  it('unarchiving brings back the last settings, not those in effect on the chosen day', () =>
    expect(
      unarchiveVersions(
        [v('2026-01-01', 'S'), v('2026-06-01', 'T'), v('2026-11-15', null)],
        'current_start',
        '2026-03-01',
        '2026-11-14',
        null,
        eq,
      ),
    ).toEqual([v('2026-01-01', 'S'), v('2026-03-01', 'T')]))
  it('refuses to unarchive a budget that never had settings', () =>
    expect(() =>
      unarchiveVersions([v('2026-01-01', null)], 'today', '2026-11-01', '2026-11-14', null, eq),
    ).toThrow(RangeError))

  // Data design §2: a save writes only the fields it changes, so a later change of the same
  // field still wins from its own day.
  describe('field-level changes', () => {
    type T = { limit: number; rule: string }
    const v = (from: string, limit: number, rule: string): VersionInput<T | null> => ({
      from,
      value: { limit, rule },
    })
    const off = (from: string): VersionInput<T | null> => ({ from, value: null })
    const fc = (
      vs: VersionInput<T | null>[],
      scope: ChangeScope,
      start = '2026-11-01',
      next: string | null = '2026-12-01',
    ) => applyFieldChange<T>(vs, { limit: 800 }, scope, start, next)

    it('from this period on keeps a later change of the same field', () =>
      expect(fc([v('2026-10-01', 700, 'a'), v('2026-12-01', 900, 'a')], 'from_this')).toEqual([
        v('2026-10-01', 700, 'a'),
        v('2026-11-01', 800, 'a'),
        v('2026-12-01', 900, 'a'),
      ]))
    it('from this period on carries the field over a later change of another field', () =>
      expect(fc([v('2026-10-01', 700, 'a'), v('2026-12-01', 700, 'b')], 'from_this')).toEqual([
        v('2026-10-01', 700, 'a'),
        v('2026-11-01', 800, 'a'),
        v('2026-12-01', 800, 'b'),
      ]))
    it('this period only puts the old value back at the next start', () =>
      expect(fc([v('2026-10-01', 700, 'a')], 'this_only')).toEqual([
        v('2026-10-01', 700, 'a'),
        v('2026-11-01', 800, 'a'),
        v('2026-12-01', 700, 'a'),
      ]))
    it('all history sets the field in every version', () =>
      expect(fc([v('2026-10-01', 700, 'a'), v('2026-12-01', 900, 'b')], 'all_history')).toEqual([
        v('2026-10-01', 800, 'a'),
        v('2026-12-01', 800, 'b'),
      ]))
    it('an archived stretch stays archived and does not stop the field', () =>
      expect(
        fc(
          [v('2026-10-01', 700, 'a'), off('2026-11-01'), v('2026-12-01', 700, 'a')],
          'from_this',
          '2026-10-01',
          '2026-11-01',
        ),
      ).toEqual([v('2026-10-01', 800, 'a'), off('2026-11-01'), v('2026-12-01', 800, 'a')]))
    it('laterFieldChanges names the later change that still wins', () => {
      const vs = [v('2026-10-01', 700, 'a'), v('2026-12-01', 900, 'a')]
      const later = (scope: ChangeScope) =>
        laterFieldChanges<T>(vs, { limit: 800 }, scope, '2026-11-01', '2026-12-01')
      expect(later('from_this')).toEqual([{ from: '2026-12-01', field: 'limit', value: 900 }])
      expect(later('all_history')).toEqual([])
    })
    // Task 3 review, Important 1: a later change to the new value overrides nothing (left out,
    // the accepted call), but the one after it that sets another value still wins.
    const laterThan800 = (vs: VersionInput<T | null>[]) =>
      laterFieldChanges<T>(vs, { limit: 800 }, 'from_this', '2026-11-01', '2026-12-01')
    it('laterFieldChanges names nothing for a later change to the same value', () =>
      expect(laterThan800([v('2026-10-01', 700, 'a'), v('2026-12-01', 800, 'a')])).toEqual([]))
    it('laterFieldChanges looks past a later change to the same value', () =>
      expect(
        laterThan800([
          v('2026-10-01', 700, 'a'),
          v('2026-12-01', 800, 'a'),
          v('2027-01-01', 950, 'a'),
        ]),
      ).toEqual([{ from: '2027-01-01', field: 'limit', value: 950 }]))
    it('refuses a day before the first version', () =>
      expect(() =>
        fc([v('2026-10-01', 700, 'a')], 'from_this', '2026-09-01', '2026-10-01'),
      ).toThrow(RangeError))
    it('refuses from_next without a next start', () =>
      expect(() => fc([v('2026-10-01', 700, 'a')], 'from_next', '2026-11-01', null)).toThrow(
        RangeError,
      ))
  })

  it('compares structurally, ignoring key order', () => {
    expect(sameValue({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true)
    expect(sameValue({ a: 1 }, { a: 2 })).toBe(false)
    expect(sameValue([1, 2], [2, 1])).toBe(false)
    expect(sameValue({ a: 1 }, { a: 1, b: undefined })).toBe(false)
    expect(sameValue(null, {})).toBe(false)
  })
})

// PERIOD-13.5, the manager's ruling on the A2 review (I1): a version an early salary moved from
// its payday (25 Nov) back to the salary's day (20 Nov) ranks by that day; the versions saved
// for a day between them apply over it from their own days, each with the fields it changed.
describe('PERIOD-13.5 rankedByLanding', () => {
  type S = { limit: number; rule: string }
  const at = (
    saved: string,
    lands: string,
    value: S | null,
    o: { moved?: boolean; fixed?: boolean } = {},
  ) => ({
    from: lands,
    version: { from: saved, value, follows: true },
    moved: o.moved ?? false,
    fixed: o.fixed ?? false,
  })
  const A: S = { limit: 300, rule: 'food' }
  const days = (out: ReturnType<typeof rankedByLanding<S>>) =>
    out.map((p) => [p.from, p.version.from, p.version.value])

  it('PERIOD-13.5 ranks the payday change by the salary day, the edit after it keeping its own fields', () => {
    // The edit of 22 Nov set the rule and was copied into the payday's version (300 → 400).
    const out = rankedByLanding<S>([
      at('2026-10-01', '2026-10-01', A),
      at('2026-11-22', '2026-11-22', { limit: 300, rule: 'groceries' }),
      at('2026-11-25', '2026-11-20', { limit: 400, rule: 'groceries' }, { moved: true }),
    ])
    expect(days(out)).toEqual([
      ['2026-10-01', '2026-10-01', A],
      ['2026-11-20', '2026-11-25', { limit: 400, rule: 'food' }],
      ['2026-11-22', '2026-11-22', { limit: 400, rule: 'groceries' }],
    ])
    // A limit the edit set wins from its day over the payday's own.
    const limit = rankedByLanding<S>([
      at('2026-10-01', '2026-10-01', A),
      at('2026-11-22', '2026-11-22', { limit: 350, rule: 'food' }),
      at('2026-11-25', '2026-11-20', { limit: 400, rule: 'food' }, { moved: true }),
    ])
    expect(days(limit).map(([, , value]) => value)).toEqual([
      A,
      { limit: 400, rule: 'food' },
      { limit: 350, rule: 'food' },
    ])
  })

  it('PERIOD-13.5 leaves the order saved with nothing between, or an archive or a stretch edge between', () => {
    const alone = [
      at('2026-10-01', '2026-10-01', A),
      at('2026-11-25', '2026-11-20', { limit: 400, rule: 'food' }, { moved: true }),
    ]
    expect(rankedByLanding<S>(alone).map((p) => p.version)).toEqual(alone.map((p) => p.version))
    for (const between of [
      at('2026-11-22', '2026-11-22', null, { fixed: true }),
      at('2026-11-22', '2026-11-22', { limit: 300, rule: 'groceries' }, { fixed: true }),
    ]) {
      const placed = [alone[0]!, between, alone[1]!]
      expect(days(rankedByLanding<S>(placed))).toEqual(
        placed.map((p) => [p.from, p.version.from, p.version.value]),
      )
    }
  })

  it('PERIOD-13.5 gives the same objects for the same versions, run after run', () => {
    const placed = [
      at('2026-10-01', '2026-10-01', A),
      at('2026-11-22', '2026-11-22', { limit: 350, rule: 'groceries' }),
      at('2026-11-25', '2026-11-20', { limit: 400, rule: 'groceries' }, { moved: true }),
    ]
    const first = rankedByLanding<S>(placed).map((p) => p.version.value)
    const again = rankedByLanding<S>(placed).map((p) => p.version.value)
    first.forEach((value, i) => expect(again[i]).toBe(value))
  })
})
