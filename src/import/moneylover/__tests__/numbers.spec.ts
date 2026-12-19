import { afterEach, describe, expect, it } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { momentFromWall } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { CategoryPart, Transaction } from '@/db/types'
import { CURRENCY_FORMAT_SEED } from '@/db/migrations/005_currency_formats'
import { setCurrencyFormats } from '@/format/currencyFormats'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { findGroups, splitHint, type FreeLeg, type GroupLine } from '../groups'
import { matchMoneyLover } from '../match'
import { joinedNote } from '../notes'
import { noteNumber, unitScale } from '../numbers'
import { splitOutcome, type SplitMember } from '../splits'

// The number rules the MoneyLover steps share (seam review wave 2): one minor unit (T8's M5, T9's
// M8, T7's S3) and one note-number reader (T7's S7, T9's M6a). Every value is made up.

const ACC = asShortId('mlNumAcct001')
const CATS = ['mlNumCatA001', 'mlNumCatB001', 'mlNumCatC001'].map(asShortId)
const FEE = asShortId('mlNumCatFee1')
const DAY = '2026-11-07'
const STAMP = new Date('2026-11-20T09:00:00.000Z')

let count = 0
const rid = (): UUID => asUuid(`0195d000-0000-7000-8000-${String(++count).padStart(12, '0')}`)

/** An expense of `amount` from ACC on 7 Nov, one part, or two with the bank's `fee` part. */
function row(amount: MoneyAmount, fee: MoneyAmount | null = null): Transaction {
  const rest =
    fee === null
      ? amount
      : moneyAmount(
          amount.value - fee.value * 10 ** (amount.scale - fee.scale),
          amount.scale,
          amount.currency,
        )
  const categories: CategoryPart[] = [
    { category_id: CATS[0]!, amount__from: rest, amount__to: rest },
  ]
  if (fee !== null) categories.push({ category_id: FEE, amount__from: fee, amount__to: fee })
  return {
    id: rid(),
    account_id__from: ACC,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: momentFromWall(DAY, '12:00', 'Europe/Berlin'),
    transaction_at_source: 'bank',
    date_override: null,
    tags: [],
    categories,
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
  }
}

const neg = (m: MoneyAmount) => moneyAmount(-m.value, m.scale, m.currency)
/** The free leg of an expense row, signed as its account saw it. */
const legOf = (t: Transaction): FreeLeg => ({
  transaction_id: t.id,
  account: ACC,
  day: DAY,
  amount: neg(t.amount__from),
  merchant_id: null,
  bank_text: null,
})
const linesOf = (amounts: readonly MoneyAmount[]): GroupLine[] =>
  amounts.map((amount, i) => ({
    ref: `p${i}`,
    account: ACC,
    day: DAY,
    amount,
    note: null,
    file_order: i,
  }))
const membersOf = (lines: readonly GroupLine[]): SplitMember[] =>
  lines.map((l, i) => ({ ref: l.ref, amount: l.amount, category: CATS[i % CATS.length]! }))
/** T7 on a first import (no baseline), "Use MoneyLover's split". */
const firstImport = (t: Transaction, lines: readonly GroupLine[]) =>
  splitOutcome(
    {
      row: t,
      leg: ACC,
      members: membersOf(lines),
      feePart: null,
      feeCategory: null,
      written: null,
      resolve: (id) => id,
    },
    'moneylover',
  )
/** T8 on one line of `amount` against `rows`. */
const matchOne = (amount: MoneyAmount, rows: Transaction[]) =>
  matchMoneyLover(
    [{ ref: 'x', account: ACC, day: DAY, amount, mode: 'add', file_order: 0, adjustment: false }],
    rows,
    new Set(),
    new Set([ACC]),
  ).get('x')
const btc = (value: number, scale: number) => moneyAmount(value, scale, 'BTC')

afterEach(() => setCurrencyFormats(CURRENCY_FORMAT_SEED))

describe('noteNumber', () => {
  it('MLOVER-04.7 MLOVER-05.6 a word names a number with a sign, a currency sign or code, brackets or an end mark beside it', () => {
    const named: [string, bigint, number][] = [
      ['30', 30n, 0],
      ['30.00', 3000n, 2],
      ['30,00', 3000n, 2],
      ['30,0', 300n, 1],
      ['30.5', 305n, 1],
      ['(30.0)', 300n, 1],
      ['(30)', 30n, 0],
      ['[30]', 30n, 0],
      ['30.', 30n, 0],
      ['30,00;', 3000n, 2],
      ['30!', 30n, 0],
      ['-30.00', 3000n, 2],
      ['+30', 30n, 0],
      ['−30', 30n, 0],
      ['30€', 30n, 0],
      ['€30', 30n, 0],
      ['$30', 30n, 0],
      ['30EUR', 30n, 0],
      ['eur30', 30n, 0],
      ['EUR30.00', 3000n, 2],
      ['030,00', 3000n, 2], // "1 030,00": the second word, as T7 reads it
      ['07.30', 730n, 2], // 7.30, never 30
    ]
    for (const [word, digits, scale] of named) {
      expect(noteNumber(word, 'EUR'), word).toEqual({ digits, scale })
    }
  })

  it('MLOVER-04.7 MLOVER-05.6 a time, a date, a fraction, a thousands separator, a third decimal or a number glued to letters names none', () => {
    for (const word of [
      '12:30',
      '2026-11-30',
      'Shop30',
      '#30',
      'Room#30',
      '30/40',
      '30x2',
      '30.-',
      '30USD', // another currency's code, in a euro note
      '1,980.30',
      '1.234,50',
      '30.001',
      '30.00.1',
      '€',
      'EUR',
      'eur',
      '',
      'paid',
    ]) {
      expect(noteNumber(word, 'EUR'), word).toBeNull()
    }
    // The code is the note's currency's, in any letter case.
    expect(noteNumber('30USD', 'USD')).toEqual({ digits: 30n, scale: 0 })
    expect(noteNumber('usd30', 'USD')).toEqual({ digits: 30n, scale: 0 })
  })

  it('MLOVER-04.7 MLOVER-05.6 T7 takes out of a note exactly the words T9 reads as the total', () => {
    // "Shop <word>" on an 18.00 line beside a free 12.00 line and a free 30.00 row: T9 proposes the
    // split when the word names 30.00 (M6a); T7 then joins the note as "Shop" alone (S7).
    const total = moneyAmount(-3000, 2, 'EUR')
    const free: GroupLine = {
      ref: 'f',
      account: ACC,
      day: DAY,
      amount: moneyAmount(-1200, 2, 'EUR'),
      note: null,
      file_order: 1,
    }
    const leg: FreeLeg = {
      transaction_id: rid(),
      account: ACC,
      day: DAY,
      amount: total,
      merchant_id: null,
      bank_text: null,
    }
    const matched = rid()
    const before = ['', '(', '[', '-', '+', '−', '€', '$', 'EUR', 'eur', '#']
    const numbers = [
      '30',
      '30.00',
      '30,00',
      '30.0',
      '30.5',
      '030',
      '3000',
      '30.000',
      '1,030.00',
      '12:30',
      '2026-11-30',
      '30/40',
      '30x2',
    ]
    const after = ['', '€', 'EUR', 'eur', '.', ',', ')', '!', '.-', 'USD', '%']
    const cases = distinctCases()
    const disagree: string[] = []
    let named = 0
    for (const b of before) {
      for (const n of numbers) {
        for (const a of after) {
          const word = `${b}${n}${a}`
          if (!cases.add(word)) continue
          const note = `Shop ${word}`
          const t7 = joinedNote([note], total) === 'Shop'
          const line: GroupLine = {
            ref: 'm',
            account: ACC,
            day: DAY,
            amount: moneyAmount(-1800, 2, 'EUR'),
            note,
            file_order: 0,
          }
          const t9 =
            splitHint({ ref: 'm', transaction_id: matched }, line, [line, free], [leg]) !== null
          if (t7) named++
          if (t7 !== t9) disagree.push(`${word}: T7 ${t7}, T9 ${t9}`)
        }
      }
    }
    expect(disagree).toEqual([])
    expect(cases.count).toBe(1573)
    expect(named).toBeGreaterThan(300)
  })
})

describe('unitScale', () => {
  it('MLOVER-04.2 MLOVER-05.2 one minor unit is the currency’s finest decimals or the finest written: a cent, a yen, 0.001 dinar, a sat', () => {
    expect(unitScale('EUR', [])).toBe(2)
    expect(unitScale('EUR', [0, 0])).toBe(2)
    expect(unitScale('EUR', [2, 3])).toBe(3)
    expect(unitScale('JPY', [0])).toBe(0)
    expect(unitScale('JPY', [2])).toBe(2)
    expect(unitScale('KWD', [2])).toBe(3)
    expect(unitScale('BTC', [2])).toBe(8)
  })

  it('MLOVER-04.2 the minor unit follows an edited currency format at once, with no stale copy', () => {
    const eighteen = moneyAmount(-18, 0, 'EUR')
    const nineteen = () => [row(moneyAmount(19, 0, 'EUR'))]
    // A cent in euros: 18 against 19 is a euro off, near, never one minor unit.
    expect(matchOne(eighteen, nineteen())).toMatchObject({ kind: 'near' })
    setCurrencyFormats(
      CURRENCY_FORMAT_SEED.map((f) =>
        f.currency === 'EUR' ? { ...f, decimals: 0, units: [] } : f,
      ),
    )
    expect(unitScale('EUR', [0])).toBe(0)
    expect(matchOne(eighteen, nineteen())).toMatchObject({ kind: 'proposed', why: 'minor_unit' })
  })
})

describe('one minor unit across the matching, the groups and the split (BTC)', () => {
  it('MLOVER-04.2 MLOVER-04.5 a bitcoin line 0.50 against a row 0.51 is a cent off, so near, never one minor unit', () => {
    const t = row(btc(51, 2))
    expect(matchOne(btc(-50, 2), [t])).toEqual({ kind: 'near', transaction_id: t.id })
  })

  it('MLOVER-04.2 a bitcoin line 0.50 against a row 0.50000001 is one sat off: proposed as one minor unit', () => {
    const t = row(btc(50_000_001, 8))
    expect(matchOne(btc(-50, 2), [t])).toEqual({
      kind: 'proposed',
      transaction_id: t.id,
      leg: ACC,
      why: 'minor_unit',
    })
  })

  it('MLOVER-05.1 MLOVER-05.2 0.30 + 0.20 bitcoin make no split of a 0.51 row, and a split one sat off a 0.50000001 row, the sat on the largest part', () => {
    const lines = linesOf([btc(-30, 2), btc(-20, 2)])
    const cent = row(btc(51, 2))
    expect(findGroups(lines, [legOf(cent)])).toEqual({ groups: [], contested: [] })
    // T9 never proposes it, and T7 would not take it on a first import either.
    expect(() => firstImport(cent, lines)).toThrow(/off its leg on a first import/)

    const sat = row(btc(50_000_001, 8))
    expect(findGroups(lines, [legOf(sat)]).groups).toEqual([
      { kind: 'split', refs: ['p0', 'p1'], transaction_id: sat.id, leg: ACC, off: true },
    ])
    const out = firstImport(sat, lines)
    expect(out).toMatchObject({ kind: 'parts', highlight: true })
    const parts = (out as Extract<typeof out, { kind: 'parts' }>).categories
    expect(parts.map((p) => [p.category_id, p.amount__from.value, p.amount__from.scale])).toEqual([
      [CATS[0], 30_000_001, 8],
      [CATS[1], 20_000_000, 8],
    ])
  })

  it('MLOVER-05.2 euros written whole: 10 + 9 is no split of an 18 row in either step, and 10 + 8.01 is one cent off 18', () => {
    const lines = linesOf([moneyAmount(-10, 0, 'EUR'), moneyAmount(-9, 0, 'EUR')])
    const t = row(moneyAmount(18, 0, 'EUR'))
    expect(findGroups(lines, [legOf(t)])).toEqual({ groups: [], contested: [] })
    expect(() => firstImport(t, lines)).toThrow(/off its leg on a first import/)

    const cent = linesOf([moneyAmount(-10, 0, 'EUR'), moneyAmount(-801, 2, 'EUR')])
    expect(findGroups(cent, [legOf(t)]).groups).toEqual([
      { kind: 'split', refs: ['p0', 'p1'], transaction_id: t.id, leg: ACC, off: true },
    ])
    expect(firstImport(t, cent)).toMatchObject({ kind: 'parts', highlight: true })
  })
})

describe('one minor unit across the groups and the split: a line written finer than its row', () => {
  it('MLOVER-05.2 yen: a line written to a tenth makes the unit 0.1 yen in both steps, so 1800 + 1199.5 is no split of 3000 and 1800 + 1199.9 is one off', () => {
    const yen = (value: number, scale = 0) => moneyAmount(value, scale, 'JPY')
    const t = row(yen(3000))
    const half = linesOf([yen(-1800), yen(-11995, 1)])
    expect(findGroups(half, [legOf(t)])).toEqual({ groups: [], contested: [] })
    expect(() => firstImport(t, half)).toThrow(/off its leg on a first import/)

    const tenth = linesOf([yen(-1800), yen(-11999, 1)])
    expect(findGroups(tenth, [legOf(t)]).groups).toEqual([
      { kind: 'split', refs: ['p0', 'p1'], transaction_id: t.id, leg: ACC, off: true },
    ])
    expect(firstImport(t, tenth)).toMatchObject({ kind: 'parts', highlight: true })
  })
})

describe('other paths the minor unit reaches', () => {
  it('MLOVER-05.4 a bitcoin line covers rows exactly at the finest decimals: 0.50 covers 0.30 and 0.20, not 0.20000001', () => {
    const line = linesOf([btc(-50, 2)])
    const a = row(btc(30, 2))
    const b = row(btc(20, 2))
    expect(findGroups(line, [legOf(a), legOf(b)]).groups).toMatchObject([
      { kind: 'covers', ref: 'p0' },
    ])
    const sat = row(btc(20_000_001, 8))
    expect(findGroups(line, [legOf(a), legOf(sat)])).toEqual({ groups: [], contested: [] })
  })

  it('MLOVER-06.3 a re-import onto a row the bank moved by a whole euro spreads it in proportion: a euro written whole is no minor unit', () => {
    const whole = (n: number) => moneyAmount(n, 0, 'EUR')
    const before = row(whole(15))
    before.categories = [
      { category_id: CATS[0]!, amount__from: whole(10), amount__to: whole(10) },
      { category_id: CATS[1]!, amount__from: whole(5), amount__to: whole(5) },
    ]
    const written = { leg: ACC, categories: before.categories }
    // The bank's new total, its change on the largest part.
    const t: Transaction = {
      ...before,
      amount__from: whole(16),
      amount__to: whole(16),
      categories: [
        { category_id: CATS[0]!, amount__from: whole(11), amount__to: whole(11) },
        { category_id: CATS[1]!, amount__from: whole(5), amount__to: whole(5) },
      ],
    }
    const out = splitOutcome(
      {
        row: t,
        leg: ACC,
        members: membersOf(linesOf([whole(-10), whole(-5)])),
        feePart: null,
        feeCategory: null,
        written,
        resolve: (id) => id,
      },
      undefined,
    )
    // R5, not S3: the parts follow the row's total, and nothing is highlighted as a cent off.
    expect(out).toMatchObject({ kind: 'parts', highlight: false })
  })
})

describe('every split the groups propose goes through the split writer', () => {
  it('MLOVER-05.1 MLOVER-05.2 on a first import, T7 takes every T9 split without a throw, and highlights exactly the ones T9 found off', () => {
    const codes = CURRENCY_FORMAT_SEED.map((f) => f.currency).filter((c) => c !== '*')
    const odd = ['BTC', 'JPY', 'KWD', 'EUR'] // minor units other than a cent, and the cent
    const cases = distinctCases()
    let splits = 0
    let off = 0
    let btcSplits = 0
    const thrown: string[] = []
    const mismatched: string[] = []
    for (let seed = 1; seed <= 4000; seed++) {
      const r = seededRandom(seed)
      const currency = r.int(0, 3) === 0 ? r.pick(odd) : r.pick(codes)
      const n = r.int(2, 4)
      const lineScale = r.int(0, 2)
      const values = Array.from({ length: n }, () => r.int(1, 5000))
      const legScale = r.int(lineScale, 8)
      const sum = values.reduce((a, b) => a + b, 0) * 10 ** (legScale - lineScale)
      const legValue = sum + r.pick([0, 0, 1, -1, 2, 10, -10, 100])
      const fee = r.int(0, 3) === 0 ? moneyAmount(r.int(1, 50), lineScale, currency) : null
      const key = JSON.stringify([
        currency,
        values,
        lineScale,
        legScale,
        legValue,
        fee?.value ?? null,
      ])
      if (!cases.add(key)) continue
      if (fee !== null && fee.value * 10 ** (legScale - lineScale) >= legValue) continue
      const t = row(moneyAmount(legValue, legScale, currency), fee)
      const lines = linesOf(values.map((v) => moneyAmount(-v, lineScale, currency)))
      const found = findGroups(lines, [legOf(t)])
      for (const group of [...found.groups, ...found.contested.flat()]) {
        if (group.kind !== 'split') continue
        splits++
        if (group.off) off++
        if (currency === 'BTC') btcSplits++
        const members = membersOf(lines.filter((l) => group.refs.includes(l.ref)))
        try {
          const out = splitOutcome(
            {
              row: t,
              leg: ACC,
              members,
              feePart: fee === null ? null : t.categories[1]!,
              feeCategory: fee === null ? null : FEE,
              written: null,
              resolve: (id: ShortId) => id,
            },
            'moneylover',
          )
          if (out.kind === 'parts' && out.highlight !== group.off) mismatched.push(key)
        } catch (e) {
          thrown.push(`${key}: ${(e as Error).message}`)
        }
      }
    }
    expect(thrown).toEqual([])
    expect(mismatched).toEqual([])
    expect(cases.count).toBeGreaterThan(3500)
    expect(splits).toBeGreaterThan(1000)
    expect(off).toBeGreaterThan(300)
    expect(btcSplits).toBeGreaterThan(10)
  })
})
