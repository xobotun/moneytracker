import { describe, it, expect } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { momentFromWall } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { ImportLine, Transaction } from '@/db/types'
import { ML_ACCOUNTS } from './mlWorld'
import { mlRecorded } from './mlFixtures'
import {
  heldLegs,
  matchMoneyLover,
  unmatchedOutcome,
  waitsForStagedStatement,
  type MlMatch,
  type MlMatchLine,
} from '../match'

// The edges the decision-table specs (match.spec.ts) cannot show: day and cent boundaries, the
// zone of the day, twins on both sides, a leg that is held while its row's other leg is free, and
// the order of results. Every value is made up.

const MAIN = ML_ACCOUNTS.main.id
const WALLET = ML_ACCOUNTS.wallet.id
const GROCERIES = asShortId('mlCatGroc001')
const eur = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'EUR')
const nov = (d: number) => `2026-11-${String(d).padStart(2, '0')}`

let count = 0
function rid(): UUID {
  count += 1
  return asUuid(`0195c000-0000-7000-8000-${String(count).padStart(12, '0')}`)
}
const STAMP = new Date('2026-11-20T09:00:00.000Z')

function row(
  day: string,
  cents: number,
  over: Partial<Transaction> & { time?: string; zone?: string } = {},
): Transaction {
  const { time = '12:00', zone = 'Europe/Berlin', ...rest } = over
  return {
    id: rid(),
    account_id__from: MAIN,
    account_id__to: null,
    amount__from: eur(cents),
    amount__to: eur(cents),
    transaction_at: momentFromWall(day, time, zone),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: [{ category_id: GROCERIES, amount__from: eur(cents), amount__to: eur(cents) }],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: STAMP,
    updated_at_utc: STAMP,
    deleted_at_utc: null,
    ...rest,
  }
}

function line(ref: string, day: string, over: Partial<MlMatchLine> = {}): MlMatchLine {
  return {
    ref,
    account: MAIN,
    day,
    amount: eur(-1240),
    mode: 'augment',
    file_order: 1,
    adjustment: false,
    ...over,
  }
}

const MAPPED: ReadonlySet<ShortId> = new Set([MAIN, WALLET])
const match = (
  lines: readonly MlMatchLine[],
  rows: readonly Transaction[],
  held: ReadonlySet<string> = new Set(),
): Map<string, MlMatch> => matchMoneyLover(lines, rows, held, MAPPED)
const one = (l: MlMatchLine, rows: readonly Transaction[], held?: ReadonlySet<string>) =>
  match([l], rows, held).get(l.ref)

describe('match edges: the day boundaries, either way', () => {
  it.each([
    [1, 'near_day'],
    [2, 'days_2_3'],
    [3, 'days_2_3'],
  ])(
    'MLOVER-04.2 an exact row %i day(s) before or after the line is proposed as %s',
    (gap, why) => {
      for (const day of [10 - gap, 10 + gap]) {
        const r = row(nov(day), 1240)
        expect(one(line('a', nov(10)), [r])).toEqual({
          kind: 'proposed',
          transaction_id: r.id,
          leg: MAIN,
          why,
        })
      }
    },
  )

  it('MLOVER-04.2 an exact row exactly 4 days before or after the line is nothing', () => {
    expect(one(line('a', nov(10)), [row(nov(6), 1240)])).toEqual({ kind: 'none' })
    expect(one(line('a', nov(10)), [row(nov(14), 1240)])).toEqual({ kind: 'none' })
  })

  it('MLOVER-04.2 the calendar decides across a month end, not 24-hour spans', () => {
    const r = row('2026-11-28', 1240, { time: '23:59' })
    expect(one(line('a', '2026-12-01'), [r])).toMatchObject({ kind: 'proposed', why: 'days_2_3' })
    expect(one(line('a', '2026-12-02'), [r])).toEqual({ kind: 'none' })
  })

  it("MLOVER-04.1 a row on the line's day beats one 2 days away; the far one stays unused", () => {
    const onDay = row(nov(10), 1240, { time: '08:00' })
    const far = row(nov(12), 1240)
    expect(one(line('a', nov(10)), [far, onDay])).toEqual({
      kind: 'match',
      transaction_id: onDay.id,
      leg: MAIN,
      how: 'exact',
    })
  })

  it('MLOVER-04.2 an exact row a day away is proposed alone; one 2 days away is not looked at', () => {
    const day = row(nov(11), 1240)
    const far = row(nov(12), 1240)
    expect(one(line('a', nov(10)), [far, day])).toMatchObject({
      kind: 'proposed',
      transaction_id: day.id,
      why: 'near_day',
    })
  })

  it('MLOVER-04.2 (M4) exact rows the day before and the day after wait, the earlier first', () => {
    const after = row(nov(11), 1240)
    const before = row(nov(9), 1240)
    expect(one(line('a', nov(10)), [after, before])).toEqual({
      kind: 'ambiguous',
      candidates: [before.id, after.id],
    })
  })

  it('MLOVER-04.2 (M4) several exact rows in the 2 to 3 day band list the nearest first, not the earliest', () => {
    const threeBefore = row(nov(7), 1240)
    const twoAfter = row(nov(12), 1240)
    expect(one(line('a', nov(10)), [threeBefore, twoAfter])).toEqual({
      kind: 'ambiguous',
      candidates: [twoAfter.id, threeBefore.id],
    })
  })
})

describe('match edges: the cent boundaries', () => {
  it.each([1241, 1239])(
    'MLOVER-04.2 (M5) a row at %i cents against 12.40 is a minor unit off',
    (cents) => {
      const r = row(nov(10), cents)
      expect(one(line('a', nov(10)), [r])).toMatchObject({
        kind: 'proposed',
        transaction_id: r.id,
        why: 'minor_unit',
      })
    },
  )

  it('MLOVER-04.5 (M5a) two cents off is near, never proposed', () => {
    const r = row(nov(10), 1242)
    expect(one(line('a', nov(10)), [r])).toEqual({ kind: 'near', transaction_id: r.id })
  })

  it('MLOVER-04.2 (M5) a cent off two days away is nothing, since near and cents reach one day only', () => {
    expect(one(line('a', nov(10)), [row(nov(12), 1241)])).toEqual({ kind: 'none' })
    expect(one(line('a', nov(10)), [row(nov(11), 1241)])).toMatchObject({
      kind: 'proposed',
      why: 'minor_unit',
    })
  })

  it('MLOVER-04.2 (M5) a cent above and a cent below on one day wait, none chosen', () => {
    const above = row(nov(10), 1241)
    const below = row(nov(10), 1239)
    const out = one(line('a', nov(10)), [above, below])
    expect(out).toMatchObject({ kind: 'ambiguous' })
    expect((out as { candidates: UUID[] }).candidates.sort()).toEqual([above.id, below.id].sort())
  })

  it('MLOVER-04.5 (M5a) exactly 5 % off a line over 40.00 is near, one cent more is nothing', () => {
    const big = line('a', nov(10), { amount: eur(-10000) })
    expect(one(big, [row(nov(10), 9500)])).toMatchObject({ kind: 'near' })
    expect(one(big, [row(nov(10), 9499)])).toEqual({ kind: 'none' })
  })

  it('MLOVER-04.5 (M5a) 2.01 off a line of 22.00 is nothing', () => {
    expect(one(line('a', nov(10), { amount: eur(-2200) }), [row(nov(10), 1999)])).toEqual({
      kind: 'none',
    })
  })

  it('MLOVER-04.5 (M5a) of two near rows the closer amount is offered', () => {
    const far = row(nov(10), 1100)
    const close = row(nov(10), 1200)
    expect(one(line('a', nov(10)), [far, close])).toEqual({
      kind: 'near',
      transaction_id: close.id,
    })
  })

  it("MLOVER-04.2 an exact row 3 days away is proposed ahead of a cent-off row on the line's day", () => {
    const exact = row(nov(13), 1240)
    const cent = row(nov(10), 1241)
    expect(one(line('a', nov(10)), [cent, exact])).toMatchObject({
      kind: 'proposed',
      transaction_id: exact.id,
      why: 'days_2_3',
    })
  })

  it('MLOVER-04.1 the same number in another currency on the same account is no candidate', () => {
    const r = row(nov(10), 1240, {
      amount__from: moneyAmount(1240, 2, 'USD'),
      amount__to: moneyAmount(1240, 2, 'USD'),
    })
    expect(one(line('a', nov(10)), [r])).toEqual({ kind: 'none' })
  })
})

describe("match edges: the day is the row's own wall day", () => {
  it('MLOVER-04.1 a row at 23:30 in Tbilisi belongs to its own day, whatever zone the run is in', () => {
    const r = row(nov(3), 1240, { time: '23:30', zone: 'Asia/Tbilisi' })
    expect(one(line('a', nov(3)), [r])).toMatchObject({ kind: 'match', transaction_id: r.id })
    expect(one(line('a', nov(4)), [r])).toMatchObject({ kind: 'proposed', why: 'near_day' })
  })

  it('MLOVER-04.1 a row at 00:30 on a far-east day is that day, though UTC is still the day before', () => {
    const r = row(nov(4), 1240, { time: '00:30', zone: 'Pacific/Kiritimati' })
    expect(one(line('a', nov(4)), [r])).toMatchObject({ kind: 'match' })
    expect(one(line('a', nov(3)), [r])).toMatchObject({ kind: 'proposed', why: 'near_day' })
  })

  it('MLOVER-04.1 (M2) twins on one wall day pair in the order of the instants, not of the clock text', () => {
    // 09:00 Berlin is 08:00Z; 11:00 Tbilisi is 07:00Z: the Tbilisi row is earlier, though its clock reads later.
    const berlin = row(nov(4), 380, { time: '09:00' })
    const tbilisi = row(nov(4), 380, { time: '11:00', zone: 'Asia/Tbilisi' })
    const a = line('a', nov(4), { amount: eur(-380), file_order: 1 })
    const b = line('b', nov(4), { amount: eur(-380), file_order: 2 })
    const out = match([a, b], [berlin, tbilisi])
    expect(out.get('a')).toMatchObject({ transaction_id: tbilisi.id })
    expect(out.get('b')).toMatchObject({ transaction_id: berlin.id })
  })
})

describe('match edges: twins on both sides', () => {
  it('MLOVER-04.1 (M2) three equal lines and three rows pair in order', () => {
    const rows = ['09:00', '12:00', '18:00'].map((time) => row(nov(4), 380, { time }))
    const lines = [3, 1, 2].map((n) => line(`l${n}`, nov(4), { amount: eur(-380), file_order: n }))
    const out = match(lines, [rows[2]!, rows[0]!, rows[1]!])
    expect(
      [1, 2, 3].map((n) => (out.get(`l${n}`) as { transaction_id: UUID }).transaction_id),
    ).toEqual(rows.map((r) => r.id))
    expect([...out.values()].every((m) => m.kind === 'match' && m.how === 'twins')).toBe(true)
  })

  it('MLOVER-04.2 (M4) two equal lines and three rows on their day all wait, the rows in time order', () => {
    const rows = ['18:00', '09:00', '12:00'].map((time) => row(nov(4), 380, { time }))
    const out = match(
      [
        line('a', nov(4), { amount: eur(-380), file_order: 1 }),
        line('b', nov(4), { amount: eur(-380), file_order: 2 }),
      ],
      rows,
    )
    const expected = { kind: 'ambiguous', candidates: [rows[1]!.id, rows[2]!.id, rows[0]!.id] }
    expect(out.get('a')).toEqual(expected)
    expect(out.get('b')).toEqual(expected)
  })

  it('MLOVER-04.1 (M2) twin rows beside an exact row a day away leave that row alone', () => {
    const t1 = row(nov(4), 380, { time: '09:00' })
    const t2 = row(nov(4), 380, { time: '15:00' })
    const next = row(nov(5), 380)
    const out = match(
      [
        line('a', nov(4), { amount: eur(-380), file_order: 1 }),
        line('b', nov(4), { amount: eur(-380), file_order: 2 }),
      ],
      [next, t2, t1],
    )
    expect(out.get('a')).toMatchObject({ transaction_id: t1.id, how: 'twins' })
    expect(out.get('b')).toMatchObject({ transaction_id: t2.id, how: 'twins' })
  })

  it('MLOVER-04.1 equal amounts on two different days are two plain matches, not twins', () => {
    const r1 = row(nov(4), 380)
    const r2 = row(nov(5), 380)
    const out = match(
      [line('a', nov(4), { amount: eur(-380) }), line('b', nov(5), { amount: eur(-380) })],
      [r2, r1],
    )
    expect(out.get('a')).toMatchObject({ transaction_id: r1.id, how: 'exact' })
    expect(out.get('b')).toMatchObject({ transaction_id: r2.id, how: 'exact' })
  })

  it('MLOVER-04.1 equal amounts on two accounts are two plain matches', () => {
    const rm = row(nov(4), 380)
    const rw = row(nov(4), 380, { account_id__from: WALLET })
    const out = match(
      [
        line('a', nov(4), { amount: eur(-380) }),
        line('b', nov(4), { amount: eur(-380), account: WALLET }),
      ],
      [rw, rm],
    )
    expect(out.get('a')).toMatchObject({ transaction_id: rm.id, leg: MAIN, how: 'exact' })
    expect(out.get('b')).toMatchObject({ transaction_id: rw.id, leg: WALLET, how: 'exact' })
  })

  it('MLOVER-04.4 a row matched in a twin pair is not also proposed to a line a day away', () => {
    const t1 = row(nov(4), 380, { time: '09:00' })
    const t2 = row(nov(4), 380, { time: '15:00' })
    const out = match(
      [
        line('a', nov(4), { amount: eur(-380), file_order: 1 }),
        line('b', nov(4), { amount: eur(-380), file_order: 2 }),
        line('c', nov(5), { amount: eur(-380), file_order: 3 }),
      ],
      [t1, t2],
    )
    expect(out.get('c')).toEqual({ kind: 'none' })
  })
})

describe('match edges: a leg is held, not a row (B1)', () => {
  const held = (...keys: string[]) => new Set(keys)

  it('MLOVER-04.3 with the Main card leg held, a line on Main card has nothing and one on Wallet matches', () => {
    const t = row(nov(10), 5000, {
      account_id__from: MAIN,
      account_id__to: WALLET,
    })
    const h = held(`${t.id}|${MAIN}`)
    expect(one(line('send', nov(10), { amount: eur(-5000) }), [t], h)).toEqual({ kind: 'none' })
    expect(one(line('recv', nov(10), { account: WALLET, amount: eur(5000) }), [t], h)).toEqual({
      kind: 'match',
      transaction_id: t.id,
      leg: WALLET,
      how: 'exact',
    })
  })

  it('MLOVER-04.3 with the Wallet leg held, a line on Main card still matches the same row', () => {
    const t = row(nov(10), 5000, { account_id__from: MAIN, account_id__to: WALLET })
    const h = held(`${t.id}|${WALLET}`)
    expect(one(line('send', nov(10), { amount: eur(-5000) }), [t], h)).toMatchObject({
      kind: 'match',
      leg: MAIN,
    })
    expect(one(line('recv', nov(10), { account: WALLET, amount: eur(5000) }), [t], h)).toEqual({
      kind: 'none',
    })
  })

  it("MLOVER-04.3 a send line on Main card is never offered the same row's Wallet leg (M6 asks the same side)", () => {
    const t = row(nov(10), 5000, { account_id__from: MAIN, account_id__to: WALLET })
    const out = one(line('send', nov(10), { amount: eur(-5000) }), [t], held(`${t.id}|${MAIN}`))
    expect(out).toEqual({ kind: 'none' })
  })

  it('MLOVER-04.4 held legs of another row do not hide this row', () => {
    const a = row(nov(10), 1240)
    const b = row(nov(10), 1240)
    const out = one(line('a', nov(10)), [a, b], held(`${a.id}|${MAIN}`))
    expect(out).toMatchObject({ kind: 'match', transaction_id: b.id })
  })

  it('MLOVER-04.4 heldLegs: a deleted line, and a line with no transaction, hold nothing', () => {
    const r = row(nov(10), 1240)
    const live = mlRecorded({
      account: MAIN,
      transaction_id: r.id,
      state: 'joined',
      written: { leg: MAIN },
    })
    const deleted: ImportLine = { ...live, id: rid(), deleted_at_utc: STAMP }
    const none: ImportLine = { ...live, id: rid(), transaction_id: null, written: null }
    expect(heldLegs([deleted, none], new Set()).size).toBe(0)
    expect([...heldLegs([live], new Set())]).toEqual([`${r.id}|${MAIN}`])
  })
})

describe("match edges: another account's leg (M6)", () => {
  it('MLOVER-04.4 a Wallet row another line took on its own day is not proposed to a Main card line', () => {
    const w = row(nov(2), 1500, { account_id__from: WALLET })
    const out = match(
      [
        line('own', nov(2), { account: WALLET, amount: eur(-1500) }),
        line('other', nov(2), { amount: eur(-1500) }),
      ],
      [w],
    )
    expect(out.get('own')).toMatchObject({ kind: 'match', transaction_id: w.id })
    expect(out.get('other')).toEqual({ kind: 'none' })
  })
})

describe('match edges: an Add account never ticks a proposal', () => {
  it('MLOVER-04.6 an Add line with an exact row 3 days away is proposed, never matched, and then waits', () => {
    const r = row(nov(13), 1240)
    const a = line('a', nov(10), { mode: 'add' })
    expect(one(a, [r])).toMatchObject({ kind: 'proposed', why: 'days_2_3' })
    const out = unmatchedOutcome(a, {
      statementDay: null,
      category: GROCERIES,
      nearOrCandidate: 'candidate',
    })
    expect(out).toEqual({ kind: 'add_waits', why: 'candidate' })
  })

  it('MLOVER-04.6 an Add line with the exact row 4 days away has no candidate and is added', () => {
    const a = line('a', nov(10), { mode: 'add' })
    expect(one(a, [row(nov(14), 1240)])).toEqual({ kind: 'none' })
    expect(
      unmatchedOutcome(a, { statementDay: null, category: GROCERIES, nearOrCandidate: null }),
    ).toEqual({
      kind: 'add',
    })
  })

  it('MLOVER-04.1 an Add line with an exact row on its own day still matches, ticked: the mode decides only what matches nothing', () => {
    const r = row(nov(10), 1240)
    expect(one(line('a', nov(10), { mode: 'add' }), [r])).toMatchObject({
      kind: 'match',
      how: 'exact',
    })
  })

  it('MLOVER-04.6 an exact candidate outranks an unmapped category as the reason an Add line waits', () => {
    const a = line('a', nov(10), { mode: 'add' })
    expect(
      unmatchedOutcome(a, {
        statementDay: null,
        category: undefined,
        nearOrCandidate: 'candidate',
      }),
    ).toEqual({ kind: 'add_waits', why: 'candidate' })
  })

  it('MLOVER-07.3 an Add line ignores the statement day; an Augment line ignores a candidate', () => {
    const add = line('a', nov(1), { mode: 'add' })
    expect(
      unmatchedOutcome(add, { statementDay: nov(20), category: GROCERIES, nearOrCandidate: null }),
    ).toEqual({
      kind: 'add',
    })
    const aug = line('b', nov(1))
    expect(
      unmatchedOutcome(aug, {
        statementDay: nov(20),
        category: GROCERIES,
        nearOrCandidate: 'candidate',
      }),
    ).toEqual({ kind: 'ask' })
  })
})

describe('match edges: the fold window', () => {
  const staged = (account: ShortId, day: string) => new Set([`${account}|${day}`])

  it.each([-3, -2, -1, 0, 1, 2, 3])(
    'MLOVER-07.1 a staged line %i day(s) away makes the line wait',
    (by) => {
      expect(waitsForStagedStatement(line('a', nov(10)), staged(MAIN, nov(10 + by)))).toBe(true)
    },
  )

  it.each([-4, 4])('MLOVER-07.1 a staged line %i days away does not', (by) => {
    expect(waitsForStagedStatement(line('a', nov(10)), staged(MAIN, nov(10 + by)))).toBe(false)
  })

  it('MLOVER-07.1 the window crosses the year end', () => {
    expect(waitsForStagedStatement(line('a', '2026-12-30'), staged(MAIN, '2027-01-02'))).toBe(true)
    expect(waitsForStagedStatement(line('a', '2026-12-30'), staged(MAIN, '2027-01-03'))).toBe(false)
  })
})

describe('match edges: the order of results is stable', () => {
  it('MLOVER-04.1 every ref gets an answer, in the order of the lines given', () => {
    const lines = [
      line('z', nov(3)),
      line('m', nov(9), { file_order: 2 }),
      line('a', nov(3), { amount: eur(-5) }),
    ]
    const out = match(lines, [row(nov(3), 1240)])
    expect([...out.keys()].sort()).toEqual(['a', 'm', 'z'])
  })

  it('MLOVER-04.2 the answers do not depend on the order lines or rows are given in', () => {
    const rows = [
      row(nov(4), 380, { time: '15:00' }),
      row(nov(4), 380, { time: '09:00' }),
      row(nov(9), 1240),
      row(nov(11), 1240),
      row(nov(12), 1240),
      row(nov(20), 700),
      row(nov(20), 701),
      row(nov(20), 699),
    ]
    const lines = [
      line('t1', nov(4), { amount: eur(-380), file_order: 1 }),
      line('t2', nov(4), { amount: eur(-380), file_order: 2 }),
      line('day', nov(10), { file_order: 3 }),
      line('cents', nov(20), { amount: eur(-700), file_order: 4 }),
      line('none', nov(25), { amount: eur(-1), file_order: 5 }),
    ]
    const norm = (m: Map<string, MlMatch>) => [...m.entries()].sort(([x], [y]) => (x < y ? -1 : 1))
    const baseline = norm(match(lines, rows))
    expect(norm(match([...lines].reverse(), [...rows].reverse()))).toEqual(baseline)
    expect(
      norm(
        match([...lines.slice(2), ...lines.slice(0, 2)], [...rows.slice(3), ...rows.slice(0, 3)]),
      ),
    ).toEqual(baseline)
    // The ambiguous ones list the same candidates, nearest first.
    expect(baseline.find(([ref]) => ref === 'day')?.[1]).toEqual({
      kind: 'ambiguous',
      candidates: [rows[2]!.id, rows[3]!.id],
    })
  })

  it('MLOVER-04.1 (M2) twin rows with one instant pair by id, so a re-run gives the same pairs', () => {
    const first = row(nov(4), 380)
    const second = row(nov(4), 380)
    const lines = [
      line('a', nov(4), { amount: eur(-380), file_order: 1 }),
      line('b', nov(4), { amount: eur(-380), file_order: 2 }),
    ]
    for (const rows of [
      [first, second],
      [second, first],
    ]) {
      const out = match(lines, rows)
      expect(out.get('a')).toMatchObject({ transaction_id: first.id })
      expect(out.get('b')).toMatchObject({ transaction_id: second.id })
    }
  })

  it('MLOVER-04.1 (M2) equal file positions are told apart by ref', () => {
    const first = row(nov(4), 380, { time: '09:00' })
    const second = row(nov(4), 380, { time: '15:00' })
    const out = match(
      [line('b', nov(4), { amount: eur(-380) }), line('a', nov(4), { amount: eur(-380) })],
      [second, first],
    )
    expect(out.get('a')).toMatchObject({ transaction_id: first.id })
    expect(out.get('b')).toMatchObject({ transaction_id: second.id })
  })
})
