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
})
