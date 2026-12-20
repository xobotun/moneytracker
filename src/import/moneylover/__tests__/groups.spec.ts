import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import { addDays } from '@/money/dates'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { ML_TOLERANCES } from '../../tolerances'
import { findGroups, splitHint, type FreeLeg, type GroupLine, type MlGroup } from '../groups'

// Every amount, note and bank text here is made up.

const ACC = asShortId('mlGrpAcct001')
const OTHER = asShortId('mlGrpAcct002')
const DAY = '2026-11-07'
const eur = (cents: number) => moneyAmount(cents, 2, 'EUR')
const eurAt = (value: number, scale: number) => moneyAmount(value, scale, 'EUR')
const tid = (n: number): UUID =>
  asUuid(`0194d000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`)

function lineOf(
  ref: string,
  cents: number,
  file_order: number,
  over: Partial<GroupLine> = {},
): GroupLine {
  return { ref, account: ACC, day: DAY, amount: eur(cents), note: null, file_order, ...over }
}

function legOf(n: number, cents: number, over: Partial<FreeLeg> = {}): FreeLeg {
  return {
    transaction_id: tid(n),
    account: ACC,
    day: DAY,
    amount: eur(cents),
    merchant_id: null,
    bank_text: null,
    ...over,
  }
}

const split = (refs: string[], n: number, off = false, leg: ShortId = ACC): MlGroup => ({
  kind: 'split',
  refs,
  transaction_id: tid(n),
  leg,
  off,
})
const covers = (ref: string, ns: number[], preselected: boolean): MlGroup => ({
  kind: 'covers',
  ref,
  transaction_ids: ns.map(tid),
  preselected,
})

describe('findGroups: splits (M7–M9)', () => {
  it('MLOVER-05.1 −18.00 and −12.00 on 7 Nov are the split of a −30.00 row of 7 Nov', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1200, 1)]
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({
      groups: [split(['a', 'b'], 1)],
      contested: [],
    })
  })

  it('MLOVER-05.1 five lines adding up to a row are its split', () => {
    const cents = [-1000, -750, -500, -425, -325]
    const lines = cents.map((c, i) => lineOf(`l${i}`, c, i))
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({
      groups: [split(['l0', 'l1', 'l2', 'l3', 'l4'], 1)],
      contested: [],
    })
  })

  it('MLOVER-05.1 six lines adding up to a row are no split', () => {
    const cents = [-1000, -700, -500, -400, -300, -100]
    const lines = cents.map((c, i) => lineOf(`l${i}`, c, i))
    expect(cents.reduce((a, b) => a + b, 0)).toBe(-3000)
    expect(ML_TOLERANCES.splitMax).toBe(5)
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({ groups: [], contested: [] })
  })

  it('MLOVER-05.1 −18.00 and +12.00 are no split of a −6.00 row: one sign only', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', 1200, 1)]
    expect(findGroups(lines, [legOf(1, -600)])).toEqual({ groups: [], contested: [] })
    expect(findGroups(lines, [legOf(1, 600)])).toEqual({ groups: [], contested: [] })
    // Nor do their sizes add up across signs.
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({ groups: [], contested: [] })
    expect(findGroups(lines, [legOf(1, 3000)])).toEqual({ groups: [], contested: [] })
  })

  it('MLOVER-05.1 two lines on different accounts are no split', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1200, 1, { account: OTHER })]
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({ groups: [], contested: [] })
    expect(findGroups(lines, [legOf(1, -3000, { account: OTHER })])).toEqual({
      groups: [],
      contested: [],
    })
  })

  it('MLOVER-05.1 a row 2 days away takes no split, one a day away on either side does', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1200, 1)]
    for (const days of [-2, 2]) {
      const leg = legOf(1, -3000, { day: addDays(DAY, days) })
      expect(findGroups(lines, [leg])).toEqual({ groups: [], contested: [] })
    }
    for (const days of [-1, 1]) {
      const leg = legOf(1, -3000, { day: addDays(DAY, days) })
      expect(findGroups(lines, [leg]).groups).toEqual([split(['a', 'b'], 1)])
    }
  })

  it('MLOVER-05.2 −18.00 and −12.01 are the split of a −30.00 row, one minor unit off', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1201, 1)]
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({
      groups: [split(['a', 'b'], 1, true)],
      contested: [],
    })
    const under = [lineOf('a', -1800, 0), lineOf('b', -1199, 1)]
    expect(findGroups(under, [legOf(1, -3000)]).groups).toEqual([split(['a', 'b'], 1, true)])
  })

  it('MLOVER-05.1 −18.00 and −12.02 are no split of a −30.00 row: two minor units off', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1202, 1)]
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({ groups: [], contested: [] })
  })

  it('MLOVER-05.2 a euro minor unit is a cent, even for amounts written without decimals', () => {
    // MoneyLover writes "-18" for −18.00, and a typed row may hold "30": scale 0.
    const whole = (units: number) => moneyAmount(units, 0, 'EUR')
    const wholeLines = [
      lineOf('a', 0, 0, { amount: whole(-18) }),
      lineOf('b', 0, 1, { amount: whole(-13) }),
    ]
    expect(findGroups(wholeLines, [legOf(1, 0, { amount: whole(-30) })])).toEqual({
      groups: [],
      contested: [],
    })
    const exact = [
      lineOf('a', 0, 0, { amount: whole(-18) }),
      lineOf('b', 0, 1, { amount: whole(-12) }),
    ]
    expect(findGroups(exact, [legOf(1, -3000)]).groups).toEqual([split(['a', 'b'], 1)])
    const off = [lineOf('a', 0, 0, { amount: whole(-18) }), lineOf('b', -1199, 1)]
    expect(findGroups(off, [legOf(1, 0, { amount: whole(-30) })]).groups).toEqual([
      split(['a', 'b'], 1, true),
    ])
  })

  it('MLOVER-05.2 a row typed finer than a cent makes the unit finer: 0.001 against a row of 30.001', () => {
    const typed = (thousandths: number) => [
      legOf(1, 0, { amount: moneyAmount(thousandths, 3, 'EUR') }),
    ]
    const even = [lineOf('a', -1800, 0), lineOf('b', -1200, 1)]
    expect(findGroups(even, typed(-30001)).groups).toEqual([split(['a', 'b'], 1, true)])
    expect(findGroups(even, typed(-30002))).toEqual({ groups: [], contested: [] })
    const cent = [lineOf('a', -1800, 0), lineOf('b', -1201, 1)]
    expect(findGroups(cent, typed(-30000))).toEqual({ groups: [], contested: [] })
  })

  it('MLOVER-05.2 the minor unit is the currency’s: one yen, 0.001 dinar, and for bitcoin one sat', () => {
    const yen = (units: number) => moneyAmount(units, 0, 'JPY')
    const yenLines = (second: number) => [
      lineOf('a', 0, 0, { amount: yen(-1800) }),
      lineOf('b', 0, 1, { amount: yen(second) }),
    ]
    const yenRow = [legOf(1, 0, { amount: yen(-3000) })]
    expect(findGroups(yenLines(-1199), yenRow).groups).toEqual([split(['a', 'b'], 1, true)])
    expect(findGroups(yenLines(-1198), yenRow)).toEqual({ groups: [], contested: [] })
    // A line written with a decimal makes its set's unit 0.1 yen: 0.5 off is too far, 0.1 is one.
    const tenths = (second: number) => [
      lineOf('a', 0, 0, { amount: yen(-1800) }),
      lineOf('b', 0, 1, { amount: moneyAmount(second, 1, 'JPY') }),
    ]
    expect(findGroups(tenths(-11995), yenRow)).toEqual({ groups: [], contested: [] })
    expect(findGroups(tenths(-11999), yenRow).groups).toEqual([split(['a', 'b'], 1, true)])

    // Kuwaiti dinars: three decimals, so a row typed 30.009 is nine units off 18.00 and 12.00.
    const kwd = (value: number, scale: number) => moneyAmount(value, scale, 'KWD')
    const kwdLines = [
      lineOf('a', 0, 0, { amount: kwd(-1800, 2) }),
      lineOf('b', 0, 1, { amount: kwd(-1200, 2) }),
    ]
    const kwdRow = (thousandths: number) => [legOf(1, 0, { amount: kwd(thousandths, 3) })]
    expect(findGroups(kwdLines, kwdRow(-30009))).toEqual({ groups: [], contested: [] })
    expect(findGroups(kwdLines, kwdRow(-30002))).toEqual({ groups: [], contested: [] })
    expect(findGroups(kwdLines, kwdRow(-30001)).groups).toEqual([split(['a', 'b'], 1, true)])

    // Bitcoin: 0.50 and 0.25 against rows typed at four and at eight decimals.
    const btc = (value: number, scale: number) => moneyAmount(value, scale, 'BTC')
    const btcLines = [
      lineOf('a', 0, 0, { amount: btc(-50, 2) }),
      lineOf('b', 0, 1, { amount: btc(-25, 2) }),
    ]
    const btcRow = (value: number, scale: number) => [legOf(1, 0, { amount: btc(value, scale) })]
    expect(findGroups(btcLines, btcRow(-7512, 4))).toEqual({ groups: [], contested: [] })
    expect(findGroups(btcLines, btcRow(-7599, 4))).toEqual({ groups: [], contested: [] })
    expect(findGroups(btcLines, btcRow(-75_000_002, 8))).toEqual({ groups: [], contested: [] })
    expect(findGroups(btcLines, btcRow(-75_000_001, 8)).groups).toEqual([
      split(['a', 'b'], 1, true),
    ])
  })

  it('MLOVER-05.4 covers in yen and dinars are exact: one unit off covers nothing', () => {
    const yen = (units: number) => moneyAmount(units, 0, 'JPY')
    const line = [lineOf('a', 0, 0, { amount: yen(-3000) })]
    const rows = (second: number) => [
      legOf(1, 0, { amount: yen(-1800) }),
      legOf(2, 0, { amount: yen(second) }),
    ]
    expect(findGroups(line, rows(-1200)).groups).toEqual([covers('a', [1, 2], false)])
    expect(findGroups(line, rows(-1199))).toEqual({ groups: [], contested: [] })
    const kwd = (thousandths: number) => moneyAmount(thousandths, 3, 'KWD')
    const kwdLine = [lineOf('a', 0, 0, { amount: moneyAmount(-3000, 2, 'KWD') })]
    const kwdRows = (second: number) => [
      legOf(1, 0, { amount: kwd(-18000) }),
      legOf(2, 0, { amount: kwd(second) }),
    ]
    expect(findGroups(kwdLine, kwdRows(-12000)).groups).toEqual([covers('a', [1, 2], false)])
    expect(findGroups(kwdLine, kwdRows(-12001))).toEqual({ groups: [], contested: [] })
  })
})

describe('findGroups: covers (M10)', () => {
  it('MLOVER-05.4 −30.00 covers −18.00 and −12.00 of 8 Nov that share a bank text, pre-selected', () => {
    const legs = [
      legOf(2, -1200, { day: '2026-11-08', bank_text: 'CITY TAXI', merchant_id: null }),
      legOf(1, -1800, { day: '2026-11-08', bank_text: 'CITY TAXI', merchant_id: null }),
    ]
    expect(findGroups([lineOf('a', -3000, 0)], legs)).toEqual({
      groups: [covers('a', [1, 2], true)],
      contested: [],
    })
  })

  it('MLOVER-05.4 −30.00 covers the same rows with different merchants and bank texts, not pre-selected', () => {
    const legs = [
      legOf(1, -1800, {
        day: '2026-11-08',
        merchant_id: asShortId('mlGrpMerch01'),
        bank_text: 'CITY TAXI',
      }),
      legOf(2, -1200, {
        day: '2026-11-08',
        merchant_id: asShortId('mlGrpMerch02'),
        bank_text: 'CORNER KIOSK',
      }),
    ]
    expect(findGroups([lineOf('a', -3000, 0)], legs)).toEqual({
      groups: [covers('a', [1, 2], false)],
      contested: [],
    })
  })

  it('MLOVER-05.4 −40.00 covers four rows adding up to it', () => {
    const legs = [-1500, -1200, -800, -500].map((c, i) => legOf(i + 1, c))
    expect(findGroups([lineOf('a', -4000, 0)], legs)).toEqual({
      groups: [covers('a', [1, 2, 3, 4], false)],
      contested: [],
    })
  })

  it('MLOVER-05.4 −50.00 covers no five rows adding up to it', () => {
    const legs = [1, 2, 3, 4, 5].map((n) => legOf(n, -1000))
    expect(ML_TOLERANCES.coverMax).toBe(4)
    expect(findGroups([lineOf('a', -5000, 0)], legs)).toEqual({ groups: [], contested: [] })
  })
})

describe('findGroups: contested (M11)', () => {
  it('MLOVER-05.1 three lines where two pairs add up to one row are contested: both splits, none chosen', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1200, 1), lineOf('c', -1200, 2)]
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({
      groups: [],
      contested: [[split(['a', 'b'], 1), split(['a', 'c'], 1)]],
    })
  })

  it('MLOVER-05.4 one line that two sets of rows add up to is contested, none pre-selected', () => {
    // One bank text on all four rows: pre-selected alone, but not while contested.
    const legs = [-1800, -1200, -2000, -1000].map((c, i) =>
      legOf(i + 1, c, { bank_text: 'CITY TAXI' }),
    )
    expect(findGroups([lineOf('a', -3000, 0)], legs)).toEqual({
      groups: [],
      contested: [[covers('a', [1, 2], false), covers('a', [3, 4], false)]],
    })
  })
})

describe('splitHint (M6a)', () => {
  it('MLOVER-04.7 a match "Shop 30.00" of −18.00, a free −12.00 and a free −30.00 row: the split is proposed', () => {
    const matched = lineOf('m', -1800, 3, { note: 'Shop 30.00' })
    const free = [lineOf('f', -1200, 1)]
    const legs = [legOf(1, -3000)]
    expect(splitHint({ ref: 'm', transaction_id: tid(9) }, matched, free, legs)).toEqual(
      split(['f', 'm'], 1),
    )
  })

  it('MLOVER-04.7 "Shop 45.00" with no free row of 45.00 proposes nothing', () => {
    const matched = lineOf('m', -1800, 0, { note: 'Shop 45.00' })
    const free = [lineOf('f', -1200, 1), lineOf('g', -2700, 2)]
    const legs = [legOf(1, -3000)]
    expect(splitHint({ ref: 'm', transaction_id: tid(9) }, matched, free, legs)).toBeNull()
  })

  it('MLOVER-04.7 a total written with a comma or without decimals is named; one with three decimals is not', () => {
    const free = [lineOf('f', -1200, 1)]
    const legs = [legOf(1, -3000)]
    const hint = (note: string) =>
      splitHint({ ref: 'm', transaction_id: tid(9) }, lineOf('m', -1800, 0, { note }), free, legs)
    expect(hint('Shop 30,00')).toEqual(split(['m', 'f'], 1))
    expect(hint('30 € at the shop')).toEqual(split(['m', 'f'], 1))
    expect(hint('Shop 30.000')).toBeNull()
    expect(hint('Shop 3000')).toBeNull()
    expect(hint('Shop 1,030.00')).toBeNull()
  })

  it('MLOVER-04.7 the hint keeps to a day: a row 2 days from the line, or a free line 2 days from the row, gives none', () => {
    const matched = lineOf('m', -1800, 0, { note: 'Shop 30.00' })
    const match = { ref: 'm', transaction_id: tid(9) }
    // The free line a day from each: only the row's distance from the matched line rules it out.
    const later = [legOf(1, -3000, { day: addDays(DAY, 2) })]
    const between = [lineOf('f', -1200, 1, { day: addDays(DAY, 1) })]
    expect(splitHint(match, matched, between, later)).toBeNull()
    const next = [legOf(1, -3000, { day: addDays(DAY, 1) })]
    const early = [lineOf('f', -1200, 1, { day: addDays(DAY, -1) })]
    expect(splitHint(match, matched, early, next)).toBeNull()
    expect(splitHint(match, matched, [lineOf('f', -1200, 1)], next)).toEqual(split(['m', 'f'], 1))
  })

  it('MLOVER-04.7 the hint completes exactly: a free line one minor unit off gives none', () => {
    const matched = lineOf('m', -1800, 0, { note: 'Shop 30.00' })
    const hint = splitHint(
      { ref: 'm', transaction_id: tid(9) },
      matched,
      [lineOf('f', -1201, 1)],
      [legOf(1, -3000)],
    )
    expect(hint).toBeNull()
  })

  it('MLOVER-04.7 of several splits the note completes, the row of the line’s day and the fewest lines come first', () => {
    const matched = lineOf('m', -1800, 0, { note: 'Shop 30.00' })
    const free = [lineOf('g', -700, 1), lineOf('h', -500, 2), lineOf('f', -1200, 3)]
    const legs = [legOf(1, -3000, { day: addDays(DAY, 1) }), legOf(2, -3000)]
    expect(splitHint({ ref: 'm', transaction_id: tid(9) }, matched, free, legs)).toEqual(
      split(['m', 'f'], 2),
    )
  })
})

describe('findGroups: what a group may hold', () => {
  it('MLOVER-05.1 an exact split hides a split one minor unit off on the same row', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1200, 1), lineOf('c', -1201, 2)]
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({
      groups: [split(['a', 'b'], 1)],
      contested: [],
    })
  })

  it('MLOVER-05.1 MLOVER-05.4 a line or a row of 0.00 joins no group, of either sign', () => {
    for (const sign of [-1, 1]) {
      const lines = [lineOf('a', sign * 1800, 0), lineOf('b', sign * 1200, 1), lineOf('z', 0, 2)]
      expect(findGroups(lines, [legOf(1, sign * 3000), legOf(2, 0)])).toEqual({
        groups: [split(['a', 'b'], 1)],
        contested: [],
      })
      const legs = [legOf(1, sign * 1800), legOf(2, sign * 1200), legOf(3, 0)]
      expect(findGroups([lineOf('a', sign * 3000, 0), lineOf('z', 0, 1)], legs)).toEqual({
        groups: [covers('a', [1, 2], false)],
        contested: [],
      })
    }
  })

  it('MLOVER-05.1 lines in another currency of the account are no split', () => {
    const lines = [
      lineOf('a', -1800, 0),
      lineOf('b', -1200, 1, { amount: moneyAmount(-1200, 2, 'USD') }),
    ]
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({ groups: [], contested: [] })
  })

  it('MLOVER-05.1 the two legs of one transfer each take their own split, uncontested', () => {
    const lines = [
      lineOf('a', -1800, 0),
      lineOf('b', -1200, 1),
      lineOf('c', 1800, 2, { account: OTHER }),
      lineOf('d', 1200, 3, { account: OTHER }),
    ]
    const legs = [legOf(5, -3000), legOf(5, 3000, { account: OTHER })]
    expect(findGroups(lines, legs)).toEqual({
      groups: [split(['a', 'b'], 5), split(['c', 'd'], 5, false, OTHER)],
      contested: [],
    })
  })

  it('MLOVER-05.1 MLOVER-05.4 a split and a covers that share a line are contested', () => {
    const lines = [lineOf('a', -3000, 0), lineOf('b', -2000, 1)]
    const legs = [legOf(1, -5000), legOf(2, -1800), legOf(3, -1200)]
    expect(findGroups(lines, legs)).toEqual({
      groups: [],
      contested: [[split(['a', 'b'], 1), covers('a', [2, 3], false)]],
    })
  })

  it('MLOVER-05.4 rows share a bank text whatever its letter case and outer spaces; two rows with none share nothing', () => {
    const line = [lineOf('a', -3000, 0)]
    const texted = [
      legOf(1, -1800, { bank_text: 'City Taxi' }),
      legOf(2, -1200, { bank_text: ' CITY TAXI ' }),
    ]
    expect(findGroups(line, texted).groups).toEqual([covers('a', [1, 2], true)])
    const merchant = asShortId('mlGrpMerch01')
    const shop = [
      legOf(1, -1800, { merchant_id: merchant }),
      legOf(2, -1200, { merchant_id: merchant }),
    ]
    expect(findGroups(line, shop).groups).toEqual([covers('a', [1, 2], true)])
    expect(findGroups(line, [legOf(1, -1800), legOf(2, -1200)]).groups).toEqual([
      covers('a', [1, 2], false),
    ])
  })

  it('MLOVER-05.1 thirty equal lines on one row list every quintuple, contested, without failing', () => {
    // C(30, 5) = 142,506 splits: more than a function call takes as arguments.
    const lines = Array.from({ length: 30 }, (_, i) => lineOf(`l${i}`, -100, i))
    const { groups, contested } = findGroups(lines, [legOf(1, -500)])
    expect(groups).toEqual([])
    expect(contested.map((set) => set.length)).toEqual([142_506])
  })
})

// ---- Generated worlds --------------------------------------------------------------------------

const dayNo = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000

/** Every subset of `xs` with `min` to `max` members, by bit mask. */
function subsets<T>(xs: readonly T[], min: number, max: number): T[][] {
  const out: T[][] = []
  for (let mask = 1; mask < 1 << xs.length; mask++) {
    const set = xs.filter((_, i) => mask & (1 << i))
    if (set.length >= min && set.length <= max) out.push(set)
  }
  return out
}

const sameBucket = (
  a: { account: ShortId; amount: { value: number; currency: string } },
  b: typeof a,
) =>
  a.account === b.account &&
  a.amount.currency === b.amount.currency &&
  a.amount.value !== 0 &&
  b.amount.value !== 0 &&
  Math.sign(a.amount.value) === Math.sign(b.amount.value)

/** A euro amount's size in thousandths (the worlds here write at most three decimals). */
const milli = (amount: { value: number; scale: number }) => {
  if (amount.scale > 3) throw new Error(`a world amount at scale ${amount.scale}`)
  return Math.abs(amount.value) * 10 ** (3 - amount.scale)
}

/**
 * The groups of euro amounts found by trying every subset: the search's yardstick. A split one
 * minor unit off counts that unit at the finest of the euro's 2 decimals and the scales the leg and
 * the set's lines were written at.
 */
function bruteForce(lines: readonly GroupLine[], legs: readonly FreeLeg[]) {
  const out = new Map<string, MlGroup>()
  const byFile = (a: GroupLine, b: GroupLine) => a.file_order - b.file_order
  for (const leg of legs) {
    const near = lines.filter(
      (l) => sameBucket(l, leg) && Math.abs(dayNo(l.day) - dayNo(leg.day)) <= 1,
    )
    const target = milli(leg.amount)
    const sums = subsets(near, 2, ML_TOLERANCES.splitMax).map((set) => ({
      set,
      off: Math.abs(set.reduce((s, l) => s + milli(l.amount), 0) - target),
      unit:
        ML_TOLERANCES.minorUnits *
        10 ** (3 - Math.max(2, leg.amount.scale, ...set.map((l) => l.amount.scale))),
    }))
    const exact = sums.filter((s) => s.off === 0)
    const kept = exact.length > 0 ? exact : sums.filter((s) => s.off <= s.unit)
    for (const { set, off } of kept) {
      const g: MlGroup = {
        kind: 'split',
        refs: set.sort(byFile).map((l) => l.ref),
        transaction_id: leg.transaction_id,
        leg: leg.account,
        off: off !== 0,
      }
      out.set(keyOf(g), g)
    }
  }
  for (const line of lines) {
    const near = legs.filter(
      (l) => sameBucket(l, line) && Math.abs(dayNo(l.day) - dayNo(line.day)) <= 1,
    )
    for (const set of subsets(near, 2, ML_TOLERANCES.coverMax)) {
      if (set.reduce((s, l) => s + milli(l.amount), 0) !== milli(line.amount)) continue
      const merchants = new Set(set.map((l) => l.merchant_id))
      const texts = new Set(set.map((l) => l.bank_text?.trim().toLowerCase() || null))
      const g: MlGroup = {
        kind: 'covers',
        ref: line.ref,
        transaction_ids: set.map((l) => l.transaction_id).sort(),
        preselected:
          (merchants.size === 1 && !merchants.has(null)) || (texts.size === 1 && !texts.has(null)),
      }
      out.set(keyOf(g), g)
    }
  }
  return out
}

function keyOf(g: MlGroup): string {
  return g.kind === 'split'
    ? `split|${g.refs.join(',')}|${g.transaction_id}|${g.leg}|${g.off}`
    : `covers|${g.ref}|${g.transaction_ids.join(',')}`
}

/** What a group holds: its lines and its legs. */
function holds(g: MlGroup, lines: readonly GroupLine[]): string[] {
  if (g.kind === 'split')
    return [...g.refs.map((r) => `line ${r}`), `leg ${g.transaction_id}|${g.leg}`]
  const account = lines.find((l) => l.ref === g.ref)!.account
  return [`line ${g.ref}`, ...g.transaction_ids.map((t) => `leg ${t}|${account}`)]
}

describe('findGroups over generated worlds', () => {
  it('MLOVER-05.1 MLOVER-05.4 finds what trying every subset finds, and sets apart exactly the groups that share a line or a row', () => {
    const cases = distinctCases()
    const POOL = [500, 700, 1000, 1200, 1201, 1800, 1799, 2300, 3000, 3001]
    const MERCHANTS = [null, asShortId('mlGrpMerch01'), asShortId('mlGrpMerch02')]
    const TEXTS = [null, 'CITY TAXI', 'city taxi ', 'KIOSK']
    let found = 0
    let contestedSets = 0
    let offSplits = 0
    let preselected = 0
    for (let seed = 1; seed <= 1000; seed++) {
      const r = seededRandom(seed)
      const amount = () => {
        const cents = r.next() < 0.7 ? r.pick(POOL) : r.int(1, 40) * 100
        return eur((r.next() < 0.85 ? -1 : 1) * cents)
      }
      const where = () => ({
        account: r.next() < 0.8 ? ACC : OTHER,
        day: addDays(DAY, r.int(0, 3)),
      })
      const lines = Array.from({ length: r.int(2, 9) }, (_, i) =>
        lineOf(`s${seed}l${i}`, 0, i, { ...where(), amount: amount() }),
      )
      const legs = Array.from({ length: r.int(2, 9) }, (_, i) =>
        legOf(i + 1, 0, {
          ...where(),
          amount: amount(),
          merchant_id: r.pick(MERCHANTS),
          bank_text: r.pick(TEXTS),
        }),
      )
      cases.add(JSON.stringify([lines, legs]))

      const result = findGroups(lines, legs)
      const all = [...result.groups, ...result.contested.flat()]
      const expected = bruteForce(lines, legs)
      expect(new Set(all.map(keyOf)), `seed ${seed}`).toEqual(new Set(expected.keys()))
      expect(all).toHaveLength(expected.size)

      // Alone: shares nothing with any other group; its pre-selection as the rows say.
      const held = all.map((g) => new Set(holds(g, lines)))
      const shares = (a: MlGroup, b: MlGroup) =>
        [...held[all.indexOf(a)]!].some((k) => held[all.indexOf(b)]!.has(k))
      for (const g of result.groups) {
        expect(
          all.filter((o) => o !== g && shares(g, o)),
          `seed ${seed}`,
        ).toEqual([])
        expect(g, `seed ${seed}`).toEqual(expected.get(keyOf(g)))
      }
      // Contested: two or more, linked within, apart from every other set, none pre-selected.
      for (const set of result.contested) {
        expect(set.length).toBeGreaterThan(1)
        const reached = new Set([set[0]!])
        for (let grew = true; grew; ) {
          grew = false
          for (const g of set) {
            if (!reached.has(g) && [...reached].some((o) => shares(g, o))) {
              reached.add(g)
              grew = true
            }
          }
        }
        expect(reached.size, `seed ${seed}`).toBe(set.length)
        for (const g of set) {
          expect(
            all.filter((o) => !set.includes(o) && shares(g, o)),
            `seed ${seed}`,
          ).toEqual([])
        }
        expect(set.filter((g) => g.kind === 'covers' && g.preselected)).toEqual([])
      }

      // The order of the input changes nothing.
      expect(findGroups(r.shuffle(lines), r.shuffle(legs)), `seed ${seed}`).toEqual(result)

      found += all.length
      contestedSets += result.contested.length
      offSplits += all.filter((g) => g.kind === 'split' && g.off).length
      preselected += result.groups.filter((g) => g.kind === 'covers' && g.preselected).length
    }
    expect(cases.count).toBe(1000)
    expect(found).toBeGreaterThan(250)
    expect(contestedSets).toBeGreaterThan(40)
    expect(offSplits).toBeGreaterThan(50)
    expect(preselected).toBeGreaterThan(20)
  })

  it('MLOVER-05.1 MLOVER-05.2 MLOVER-05.4 finds what every subset finds in dense worlds of mixed scales', () => {
    // One account and sign, two days, 8–12 lines (more than a split takes, so the search must
    // prune), rows mostly sums of lines, some a cent or a thousandth off; amounts written without
    // decimals, with two, or (rows only, as typed) with three.
    const cases = distinctCases()
    const POOL = [100, 200, 300, 500, 700, 800, 1000, 1200, 1500, 2000] // cents
    let expected = 0
    let offSplits = 0
    for (let seed = 1; seed <= 300; seed++) {
      const r = seededRandom(seed * 7919)
      const written = (thousandths: number, scales: readonly number[]) => {
        const scale = r.pick(scales.filter((s) => thousandths % 10 ** (3 - s) === 0))
        return eurAt(-thousandths / 10 ** (3 - scale), scale)
      }
      const lines = Array.from({ length: r.int(8, 12) }, (_, i) =>
        lineOf(`l${i}`, 0, i, {
          day: addDays(DAY, r.int(0, 1)),
          amount: written(r.pick(POOL) * 10, [0, 2]),
        }),
      )
      const legs = Array.from({ length: r.int(3, 8) }, (_, i) => {
        let thousandths = r.pick(POOL) * 10
        if (r.next() < 0.7) {
          const picked = r.shuffle(lines).slice(0, r.int(2, 6))
          thousandths = picked.reduce((s, l) => s + milli(l.amount), 0)
          if (r.next() < 0.4) thousandths += r.pick([-10, -1, 1, 10])
        }
        return legOf(i + 1, 0, {
          day: addDays(DAY, r.int(0, 1)),
          amount: written(thousandths, [0, 2, 3]),
        })
      })
      cases.add(JSON.stringify([lines, legs]))

      const result = findGroups(lines, legs)
      const all = [...result.groups, ...result.contested.flat()]
      const want = bruteForce(lines, legs)
      expect(new Set(all.map(keyOf)), `seed ${seed}`).toEqual(new Set(want.keys()))
      expect(all).toHaveLength(want.size)
      expected += want.size
      offSplits += all.filter((g) => g.kind === 'split' && g.off).length
    }
    expect(cases.count).toBe(300)
    expect(expected).toBeGreaterThan(10_000)
    expect(offSplits).toBeGreaterThan(100)
  })

  it('MLOVER-05.1 MLOVER-05.4 searches 1,500 lines and 1,500 rows of one account and sign in well under 200 ms', () => {
    // A real export's worst case: every line and row on one account, one sign and one year
    // (a real export spreads fewer rows over seven accounts), with a busy week at three times
    // that, a day of ten equal lines and one of ten equal rows, where every pair, quadruple and
    // quintuple is a group. Past about 8 lines a day the coincidental sums alone make hundreds of
    // contested groups, so a denser world tells nothing about a real export.
    const r = seededRandom(366)
    const START = '2026-01-01'
    const DAYS = 365
    const cases = distinctCases()
    const lines: GroupLine[] = []
    const legs: FreeLeg[] = []
    const addLine = (cents: number, day: number) => {
      const ref = `L${lines.length}`
      lines.push(lineOf(ref, -cents, lines.length, { day: addDays(START, day) }))
      cases.add(`${day}|${cents}`)
      return ref
    }
    const addLeg = (cents: number, day: number) => {
      legs.push(legOf(legs.length + 1, -cents, { day: addDays(START, day) }))
      return tid(legs.length)
    }
    const clamp = (day: number) => Math.min(DAYS - 1, Math.max(0, day))
    const planted: MlGroup[] = []
    for (let k = 0; k < 60; k++) {
      const day = r.int(0, DAYS - 1)
      const parts = Array.from({ length: 2 + (k % 4) }, () => r.int(150, 6000))
      const id = addLeg(
        parts.reduce((a, b) => a + b, 0),
        day,
      )
      const refs = parts.map((c) => addLine(c, clamp(day + r.int(-1, 1))))
      planted.push({ kind: 'split', refs, transaction_id: id, leg: ACC, off: false })
    }
    for (let k = 0; k < 40; k++) {
      const day = r.int(0, DAYS - 1)
      const parts = Array.from({ length: 2 + (k % 3) }, () => r.int(150, 6000))
      const ids = parts.map((c) => addLeg(c, clamp(day + r.int(-1, 1))))
      const ref = addLine(
        parts.reduce((a, b) => a + b, 0),
        day,
      )
      planted.push({ kind: 'covers', ref, transaction_ids: ids, preselected: false })
    }
    const tenLines = Array.from({ length: 10 }, () => addLine(500, 50))
    const clusterLegs = [addLeg(1000, 50), addLeg(2500, 50)]
    const tenLegs = Array.from({ length: 10 }, () => addLeg(500, 80))
    const clusterLine = addLine(2000, 80)
    const randomCents = () => (r.next() < 0.85 ? r.int(100, 8000) : r.int(8000, 60000))
    for (let day = 200; day < 207; day++) {
      for (let i = 0; i < 10; i++) addLine(randomCents(), day)
      for (let i = 0; i < 10; i++) addLeg(randomCents(), day)
    }
    while (lines.length < 1500) addLine(randomCents(), r.int(0, DAYS - 1))
    while (legs.length < 1500) addLeg(randomCents(), r.int(0, DAYS - 1))
    expect(cases.count).toBeGreaterThan(1400)

    // The most lines (and rows) within a day of one day.
    const densest = (days: string[]) => {
      const per = Array.from({ length: DAYS + 2 }, () => 0)
      for (const d of days) per[dayNo(d) - dayNo(START) + 1]!++
      return Math.max(...per.map((_, i) => (per[i - 1] ?? 0) + per[i]! + (per[i + 1] ?? 0)))
    }
    expect(densest(lines.map((l) => l.day))).toBeGreaterThanOrEqual(40)
    expect(densest(legs.map((l) => l.day))).toBeGreaterThanOrEqual(40)

    const started = performance.now()
    let result = findGroups(lines, legs)
    const first = performance.now() - started
    let best = first
    for (let run = 0; run < 3; run++) {
      const again = performance.now()
      result = findGroups(lines, legs)
      best = Math.min(best, performance.now() - again)
    }
    expect(first).toBeLessThan(200)
    expect(best).toBeLessThan(200)

    const all = [...result.groups, ...result.contested.flat()]
    const keys = new Set(all.map(keyOf))
    expect(planted.filter((g) => !keys.has(keyOf(g)))).toEqual([])
    // The clusters: C(10, 2) splits of 10.00 and C(10, 5) of 25.00; C(10, 4) covers of 20.00.
    const ofTen = all.filter(
      (g) =>
        g.kind === 'split' &&
        clusterLegs.includes(g.transaction_id) &&
        g.refs.every((ref) => tenLines.includes(ref)),
    )
    expect(ofTen).toHaveLength(45 + 252)
    const coversTen = all.filter(
      (g) =>
        g.kind === 'covers' &&
        g.ref === clusterLine &&
        g.transaction_ids.every((id) => tenLegs.includes(id)),
    )
    expect(coversTen).toHaveLength(210)
  })
})

describe('findGroups and splitHint: days, signs and note numbers (test-writer)', () => {
  it('MLOVER-05.1 a split whose lines fall on both sides of the row, two days apart, is found', () => {
    const lines = [
      lineOf('a', -1800, 0, { day: addDays(DAY, -1) }),
      lineOf('b', -1200, 1, { day: addDays(DAY, 1) }),
    ]
    expect(findGroups(lines, [legOf(1, -3000)]).groups).toEqual([split(['a', 'b'], 1)])
  })

  it('MLOVER-05.4 a cover whose rows fall on both sides of the line is found; a row 2 days off is left out', () => {
    const line = [lineOf('c', -3000, 0)]
    const both = [
      legOf(1, -1800, { day: addDays(DAY, -1) }),
      legOf(2, -1200, { day: addDays(DAY, 1) }),
    ]
    expect(findGroups(line, both).groups).toEqual([covers('c', [1, 2], false)])
    const far = [
      legOf(1, -1800, { day: addDays(DAY, -1) }),
      legOf(2, -1200, { day: addDays(DAY, 2) }),
    ]
    expect(findGroups(line, far)).toEqual({ groups: [], contested: [] })
  })

  it('MLOVER-05.1 a refund inside a split is no split: −18.00 and −12.00 and +6.00 against −24.00 or −36.00', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1200, 1), lineOf('r', 600, 2)]
    for (const cents of [-2400, -3600]) {
      expect(findGroups(lines, [legOf(1, cents)])).toEqual({ groups: [], contested: [] })
    }
  })

  it('MLOVER-05.1 a refund line and a refund row make a split of their own, apart from the expenses', () => {
    const lines = [lineOf('a', 1800, 0), lineOf('b', 1200, 1), lineOf('x', -1800, 2)]
    expect(findGroups(lines, [legOf(1, 3000)]).groups).toEqual([split(['a', 'b'], 1)])
  })

  it('MLOVER-05.1 two rows each completed by the same line pair are contested, in the row order of their ids', () => {
    const lines = [lineOf('a', -1800, 0), lineOf('b', -1200, 1)]
    const { groups, contested } = findGroups(lines, [legOf(2, -3000), legOf(1, -3000)])
    expect(groups).toEqual([])
    expect(contested).toEqual([[split(['a', 'b'], 1), split(['a', 'b'], 2)]])
  })

  it('MLOVER-05.1 lines of the same account and day in another currency join no split of EUR rows', () => {
    const lines = [
      lineOf('a', -1800, 0),
      lineOf('b', -1200, 1, { amount: moneyAmount(-1200, 2, 'USD') }),
    ]
    expect(findGroups(lines, [legOf(1, -3000)])).toEqual({ groups: [], contested: [] })
    expect(findGroups(lines, [legOf(1, -3000, { amount: moneyAmount(-3000, 2, 'USD') })])).toEqual({
      groups: [],
      contested: [],
    })
  })

  it('MLOVER-04.7 the note number shapes: 30, 30.00, 30,00 name 30; 1.234,50 and 30.001 name no 30', () => {
    const free = [lineOf('f', -1200, 1)]
    const hint = (note: string, cents = -3000) =>
      splitHint({ ref: 'm', transaction_id: tid(9) }, lineOf('m', -1800, 0, { note }), free, [
        legOf(1, cents),
      ])
    for (const note of ['30', '30.00', '30,00', 'paid 30,0 today', '(30.0)']) {
      expect(hint(note)).toEqual(split(['m', 'f'], 1))
    }
    // "1.234,50" is one number with separators, not 1, 234 or 50: a free row of any of them is no leg.
    const thousands = (cents: number) =>
      splitHint(
        { ref: 'm', transaction_id: tid(9) },
        lineOf('m', -1800, 0, { note: '1.234,50' }),
        [lineOf('f', -cents + 1800 > 0 ? -(cents - 1800) : -1, 1)],
        [legOf(1, -cents)],
      )
    for (const cents of [5000, 23400, 123450]) expect(thousands(cents)).toBeNull()
    expect(hint('30.001')).toBeNull()
    expect(hint('30.00.1')).toBeNull()
    expect(hint(null as unknown as string)).toBeNull()
  })

  it('MLOVER-04.7 a note naming an amount of the opposite sign or another account proposes nothing', () => {
    const matched = lineOf('m', -1800, 0, { note: 'Shop 30.00' })
    const match = { ref: 'm', transaction_id: tid(9) }
    const free = [lineOf('f', -1200, 1)]
    expect(splitHint(match, matched, free, [legOf(1, 3000)])).toBeNull()
    expect(splitHint(match, matched, free, [legOf(1, -3000, { account: OTHER })])).toBeNull()
  })

  it('MLOVER-04.7 a note names a number only as a whole word, with a sign, a currency sign or its code beside it', () => {
    const free = [lineOf('f', -1200, 1)]
    const hint = (note: string) =>
      splitHint({ ref: 'm', transaction_id: tid(9) }, lineOf('m', -1800, 0, { note }), free, [
        legOf(1, -3000),
      ])
    for (const note of [
      'paid 30',
      '30€',
      '€30',
      '€ 30',
      '30,00',
      'rest 30.',
      '(30)',
      '-30.00',
      '30EUR',
      'eur30',
      '30 EUR',
    ]) {
      expect(hint(note), note).toEqual(split(['m', 'f'], 1))
    }
    for (const note of [
      'Train 12:30',
      'Dinner 2026-11-30',
      'Shop30',
      'Room #30',
      '30/40',
      '30x2',
      '30.-',
      '30USD',
      '1,980.30',
    ]) {
      expect(hint(note), note).toBeNull()
    }
  })

  it('MLOVER-04.7 the hint never takes the match’s own row as the leg', () => {
    const matched = lineOf('m', -1800, 0, { note: 'Shop 30.00' })
    const free = [lineOf('f', -1200, 1)]
    expect(
      splitHint({ ref: 'm', transaction_id: tid(1) }, matched, free, [legOf(1, -3000)]),
    ).toBeNull()
  })
})

describe('findGroups and splitHint: one kind on the bank side (the acceptance re-run)', () => {
  const sent = (ref: string, cents: number, order: number) =>
    lineOf(ref, cents, order, { transfer: true })
  const moved = (n: number, cents: number) => legOf(n, cents, { transfer: true })

  it('MLOVER-05.1 (T7) a send row and a fee row split a bank transfer, never a card payment; plain rows split no transfer', () => {
    const lines = [sent('send', -1000, 0), lineOf('fee', -50, 1)]
    expect(findGroups(lines, [moved(1, -1050)])).toEqual({
      groups: [split(['send', 'fee'], 1)],
      contested: [],
    })
    expect(findGroups(lines, [legOf(1, -1050)])).toEqual({ groups: [], contested: [] })
    const plain = [lineOf('a', -1000, 0), lineOf('b', -50, 1)]
    expect(findGroups(plain, [moved(1, -1050)])).toEqual({ groups: [], contested: [] })
  })

  it('MLOVER-05.4 a transfer row covers bank transfers only, a plain row covers no transfer', () => {
    expect(findGroups([sent('s', -30000, 0)], [moved(1, -20000), moved(2, -10000)])).toEqual({
      groups: [covers('s', [1, 2], false)],
      contested: [],
    })
    expect(findGroups([sent('s', -30000, 0)], [moved(1, -20000), legOf(2, -10000)])).toEqual({
      groups: [],
      contested: [],
    })
    expect(findGroups([lineOf('p', -30000, 0)], [moved(1, -20000), legOf(2, -10000)])).toEqual({
      groups: [],
      contested: [],
    })
  })

  it('MLOVER-04.7 the hint of a plain match takes no transfer row onto a card payment', () => {
    const matched = lineOf('m', -1800, 3, { note: 'Shop 30.00' })
    const hint = (free: GroupLine[], legs: FreeLeg[]) =>
      splitHint({ ref: 'm', transaction_id: tid(9) }, matched, free, legs)
    expect(hint([sent('f', -1200, 1)], [legOf(1, -3000)])).toBeNull()
    expect(hint([lineOf('f', -1200, 1)], [moved(1, -3000)])).toBeNull()
    expect(hint([sent('f', -1200, 1)], [moved(1, -3000)])).toEqual(split(['f', 'm'], 1))
  })
})
