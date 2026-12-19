import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import type { ImportLine } from '@/db/types'
import { importLineId } from '../../keys'
import { textMatch } from '../../textMatch'
import type { ParsedLine } from '../../types'
import {
  keyMoneyLover,
  mlContent,
  mlLineAt,
  mlLineKey,
  pairByContent,
  type MlKeyInput,
  type MlKeys,
} from '../keys'
import { MONEYLOVER_SOURCE } from '../types'
import { eur, mlLine, mlRecorded } from './mlFixtures'

// Keys and occurrences of MoneyLover rows (moneylover design §3.2, R11, R12, R15). Every value is
// made up.

const MAIN = asShortId('mlAcctMain01')
const WALLET = asShortId('mlAcctWalt01')
const DAY = '2026-11-04'

interface RowOver {
  note?: string
  account?: string // the MoneyLover account
  category?: string
  event?: string
  exclude?: string
  id?: number // MoneyLover's ID column: renumbers on every export
  day?: string
  cents?: number
}

/** A MoneyLover row at `position` in its file, with its nine fields in `raw`. */
function row(position: number, o: RowOver = {}): ParsedLine {
  const day = o.day ?? DAY
  const cents = o.cents ?? -380
  const note = o.note ?? 'Coffee'
  const account = o.account ?? 'Main card'
  const category = o.category ?? 'Cafes'
  const [y, m, d] = day.split('-')
  return mlLine({
    position,
    date: day,
    amount: eur(cents),
    product: account,
    text: note,
    ml: { category, transfer: null, transfer_category: false, adjustment: false },
    raw: {
      ID: String(o.id ?? position),
      Note: note,
      Amount: (cents / 100).toFixed(2),
      Category: category,
      Account: account,
      Currency: 'EUR',
      Date: `${d}/${m}/${y}`,
      Event: o.event ?? '',
      'Exclude Report': o.exclude ?? 'false',
    },
  })
}

const input = (line: ParsedLine, account: ShortId = MAIN, ref?: string): MlKeyInput => ({
  ref: ref ?? `f:${line.position}`,
  account_id: account,
  line,
  file_order: line.position,
})

/** The live line recorded for `line` at `occurrence` on `account`. */
function recordedAs(
  occurrence: number,
  line: ParsedLine,
  account: ShortId = MAIN,
  over: Partial<ImportLine> = {},
): ImportLine {
  const key = mlLineKey(line)
  return mlRecorded({
    id: importLineId(MONEYLOVER_SOURCE, account, key, occurrence),
    account,
    date: line.date!,
    line_key: key,
    occurrence,
    raw: { ...line.raw },
    text_match: textMatch(line.text),
    ...over,
  })
}

const of = (keys: MlKeys, line: ParsedLine, ref?: string) =>
  keys.keyed.get(ref ?? `f:${line.position}`)!

describe('MoneyLover keys and occurrences', () => {
  it('MLOVER-03.1 one row and no recorded line: occurrence 1, the id from source, account, key and 1', () => {
    const line = row(1)
    const keys = keyMoneyLover([input(line)], [])
    const k = of(keys, line)
    expect(k.line_key).toBe('ml|2026-11-04|-3.80|EUR')
    expect(k.occurrence).toBe(1)
    expect(k.id).toBe(importLineId('moneylover-csv', MAIN, 'ml|2026-11-04|-3.80|EUR', 1))
    expect(k).toMatchObject({
      ref: 'f:1',
      account_id: MAIN,
      source: 'moneylover-csv',
      text_match: 'coffee',
      bridges: [],
      paired: null,
      recorded: null,
    })
    expect(keys.unpaired).toEqual([])
    expect(keys.uncertain.size).toBe(0)
  })

  it('MLOVER-03.1 the amount is written as a key writes it, whatever its scale', () => {
    const atOne = mlLine({ date: DAY, amount: moneyAmount(-38, 1, 'EUR') })
    const atThree = mlLine({ date: DAY, amount: moneyAmount(-3800, 3, 'EUR') })
    expect(mlLineKey(atOne)).toBe('ml|2026-11-04|-3.80|EUR')
    expect(mlLineKey(atThree)).toBe('ml|2026-11-04|-3.80|EUR')
  })

  it('MLOVER-03.1 a row keeps its id when its note changes from "A" to "B": the note is not in the key', () => {
    const a = keyMoneyLover([input(row(1, { note: 'A' }))], [])
    const b = keyMoneyLover([input(row(1, { note: 'B' }))], [])
    expect(of(b, row(1)).id).toBe(of(a, row(1)).id)
    expect(of(b, row(1)).line_key).toBe(of(a, row(1)).line_key)
  })

  it('MLOVER-03.1 rows of two MoneyLover accounts mapped to one app account are one key group, occurrences 1 and 2', () => {
    const wallet = row(1, { account: 'Wallet' })
    const pocket = row(2, { account: 'Pocket money' })
    const keys = keyMoneyLover([input(wallet), input(pocket)], [])
    expect(of(keys, wallet).line_key).toBe(of(keys, pocket).line_key)
    // In content order: "Pocket money" before "Wallet", whatever their place in the file.
    expect(of(keys, pocket).occurrence).toBe(1)
    expect(of(keys, wallet).occurrence).toBe(2)
  })

  it('MLOVER-03.1 the same row mapped to two app accounts is numbered under each account on its own', () => {
    const coffee = row(1)
    const tea = row(2, { note: 'Tea' })
    const keys = keyMoneyLover(
      [input(coffee, MAIN, 'main:1'), input(coffee, WALLET, 'wallet:1'), input(tea, MAIN, 'main:2')],
      [],
    )
    const onMain = of(keys, coffee, 'main:1')
    const onWallet = of(keys, coffee, 'wallet:1')
    expect(onMain.occurrence).toBe(1)
    expect(onWallet.occurrence).toBe(1)
    expect(of(keys, tea, 'main:2').occurrence).toBe(2)
    expect(onMain.id).toBe(importLineId(MONEYLOVER_SOURCE, MAIN, onMain.line_key, 1))
    expect(onWallet.id).toBe(importLineId(MONEYLOVER_SOURCE, WALLET, onWallet.line_key, 1))
    expect(onWallet.id).not.toBe(onMain.id)
  })

  it('MLOVER-03.2 one row with the same content as line 1 pairs by content and takes 1', () => {
    const line = row(1)
    const one = recordedAs(1, line)
    const keys = keyMoneyLover([input(line)], [one])
    const k = of(keys, line)
    expect(k.paired).toBe('content')
    expect(k.recorded).toBe(one)
    expect(k.occurrence).toBe(1)
    expect(k.id).toBe(one.id)
    expect(keys.unpaired).toEqual([])
  })

  it('MLOVER-03.2 one row whose note was edited pairs with line 1 by order and takes 1', () => {
    const one = recordedAs(1, row(1, { note: 'Coffee' }))
    const edited = row(1, { note: 'Flat white' })
    const keys = keyMoneyLover([input(edited)], [one])
    const k = of(keys, edited)
    expect(k.paired).toBe('order')
    expect(k.recorded).toBe(one)
    expect(k.id).toBe(one.id)
    expect(keys.unpaired).toEqual([])
    expect(keys.uncertain.size).toBe(0)
  })

  it("MLOVER-03.2 A and B differing in note, line 1 holding B's content and 2 holding A's: A takes 2, B takes 1", () => {
    const a = row(1, { note: 'Bus' })
    const b = row(2, { note: 'Tram' })
    const one = recordedAs(1, b)
    const two = recordedAs(2, a)
    const keys = keyMoneyLover([input(a), input(b)], [one, two])
    expect(of(keys, a)).toMatchObject({ occurrence: 2, paired: 'content', recorded: two })
    expect(of(keys, b)).toMatchObject({ occurrence: 1, paired: 'content', recorded: one })
  })

  it('MLOVER-03.2 two identical twins against lines 1 and 2, identical: 1↔1, 2↔2', () => {
    const first = row(1)
    const second = row(2)
    const one = recordedAs(1, row(7))
    const two = recordedAs(2, row(8))
    const keys = keyMoneyLover([input(second), input(first)], [two, one])
    expect(of(keys, first)).toMatchObject({ occurrence: 1, paired: 'content', recorded: one })
    expect(of(keys, second)).toMatchObject({ occurrence: 2, paired: 'content', recorded: two })
    expect(keys.unpaired).toEqual([])
  })

  it('MLOVER-03.2 R11: A unchanged and B deleted in MoneyLover: A takes 1 by content, 2 is unpaired, nothing uncertain', () => {
    const a = row(1, { note: 'Bus' })
    const one = recordedAs(1, a)
    const two = recordedAs(2, row(2, { note: 'Tram' }))
    const keys = keyMoneyLover([input(a)], [one, two])
    expect(of(keys, a)).toMatchObject({ occurrence: 1, paired: 'content', recorded: one })
    expect(keys.unpaired).toEqual([two])
    expect(keys.uncertain.size).toBe(0)
  })

  it('MLOVER-03.2 R11: "Bus" deleted in MoneyLover, "Tram" stays the line recorded as "Tram"', () => {
    const tram = row(1, { note: 'Tram' })
    const one = recordedAs(1, row(1, { note: 'Bus' }))
    const two = recordedAs(2, tram)
    const keys = keyMoneyLover([input(tram)], [one, two])
    expect(of(keys, tram)).toMatchObject({ occurrence: 2, paired: 'content', recorded: two })
    expect(keys.unpaired).toEqual([one])
    expect(keys.uncertain.size).toBe(0)
  })

  it("MLOVER-03.2 R12: A's note edited and B deleted: A′ takes 1 by order, 2 is unpaired, A′'s ref is uncertain", () => {
    const one = recordedAs(1, row(1, { note: 'Bus' }))
    const two = recordedAs(2, row(2, { note: 'Tram' }))
    const edited = row(1, { note: 'Bus to work' })
    const keys = keyMoneyLover([input(edited)], [one, two])
    expect(of(keys, edited)).toMatchObject({ occurrence: 1, paired: 'order', recorded: one })
    expect(keys.unpaired).toEqual([two])
    expect([...keys.uncertain]).toEqual(['f:1'])
  })

  it('MLOVER-03.2 R12: the whole key group is uncertain, the row paired by content too; other groups are not', () => {
    const one = recordedAs(1, row(1, { note: 'Bus' }))
    const two = recordedAs(2, row(2, { note: 'Tram' }))
    const three = recordedAs(3, row(3, { note: 'Taxi' }))
    const edited = row(1, { note: 'Bus to work' })
    const taxi = row(2, { note: 'Taxi' })
    const elsewhere = row(3, { note: 'Lunch', cents: -1240 })
    const keys = keyMoneyLover([input(edited), input(taxi), input(elsewhere)], [one, two, three])
    expect(of(keys, taxi)).toMatchObject({ occurrence: 3, paired: 'content' })
    expect(of(keys, edited)).toMatchObject({ occurrence: 1, paired: 'order' })
    expect(keys.unpaired).toEqual([two])
    expect([...keys.uncertain].sort()).toEqual(['f:1', 'f:2'])
  })

  it('MLOVER-03.4 R15: identical twins X and X, one gone: X takes 1, 2 is unpaired', () => {
    const x = row(1)
    const one = recordedAs(1, row(1))
    const two = recordedAs(2, row(2))
    const keys = keyMoneyLover([input(x)], [two, one])
    expect(of(keys, x)).toMatchObject({ occurrence: 1, paired: 'content', recorded: one })
    expect(keys.unpaired).toEqual([two])
    expect(keys.uncertain.size).toBe(0)
  })

  it('MLOVER-03.2 new rows and no recorded line: numbered in content order, then file order', () => {
    const tram = row(1, { note: 'Tram' })
    const bus = row(2, { note: 'Bus' })
    const busAgain = row(3, { note: 'Bus' })
    const keys = keyMoneyLover([input(tram), input(bus), input(busAgain)], [])
    expect(of(keys, bus)).toMatchObject({ occurrence: 1, paired: null })
    expect(of(keys, busAgain)).toMatchObject({ occurrence: 2, paired: null })
    expect(of(keys, tram)).toMatchObject({ occurrence: 3, paired: null })
  })

  it('MLOVER-03.2 the same two new rows with their file order swapped get the same ids', () => {
    const first = keyMoneyLover(
      [input(row(1, { note: 'Bus', id: 4 })), input(row(2, { note: 'Tram', id: 5 }))],
      [],
    )
    const swapped = keyMoneyLover(
      [input(row(1, { note: 'Tram', id: 11 })), input(row(2, { note: 'Bus', id: 12 }))],
      [],
    )
    const idsByNote = (keys: MlKeys) =>
      new Map([...keys.keyed.values()].map((k) => [k.text_match, k.id]))
    expect(idsByNote(swapped)).toEqual(idsByNote(first))
    expect(new Set(idsByNote(first).values()).size).toBe(2)
  })

  it('MLOVER-03.2 a new row beside paired ones, lines 1 and 3 live: the new row takes 2', () => {
    const bus = row(1, { note: 'Bus' })
    const taxi = row(2, { note: 'Taxi' })
    const tram = row(3, { note: 'Tram' })
    const one = recordedAs(1, bus)
    const three = recordedAs(3, tram)
    const keys = keyMoneyLover([input(bus), input(taxi), input(tram)], [one, three])
    expect(of(keys, bus)).toMatchObject({ occurrence: 1, paired: 'content' })
    expect(of(keys, tram)).toMatchObject({ occurrence: 3, paired: 'content' })
    expect(of(keys, taxi)).toMatchObject({ occurrence: 2, paired: null, recorded: null })
    expect(of(keys, taxi).id).toBe(importLineId(MONEYLOVER_SOURCE, MAIN, of(keys, taxi).line_key, 2))
  })

  it.each(['2026-11-04', '2026-03-29', '2026-10-25', '2026-12-31'])(
    'MLOVER-03.1 line_at of a row dated %s is that date at 12:00Z whatever the run zone',
    (day) => {
      const line = row(1, { day })
      expect(mlLineAt(line).toISOString()).toBe(`${day}T12:00:00.000Z`)
      const keys = keyMoneyLover([input(line)], [])
      expect(of(keys, line).line_at.toISOString()).toBe(`${day}T12:00:00.000Z`)
    },
  )

  it("MLOVER-03.2 export-1 keyed, then export-2's unchanged rows keyed against its lines: each pairs by content with its own line", () => {
    // export-1: twins, rows of one key told apart by note or by Exclude Report only, a row of
    // another app account. Its lines are recorded as keyed.
    const export1: [string, RowOver, ShortId][] = [
      ['coffee-a', { note: 'Coffee' }, MAIN],
      ['coffee-b', { note: 'Coffee' }, MAIN],
      ['tea', { note: 'Tea' }, MAIN],
      ['bus', { note: 'Bus', cents: -250, category: 'Transport' }, MAIN],
      ['tram', { note: 'Tram', cents: -250, category: 'Transport' }, MAIN],
      ['lunch-out', { note: 'Lunch', cents: -1240, exclude: 'true' }, MAIN],
      ['lunch-in', { note: 'Lunch', cents: -1240, exclude: 'false' }, MAIN],
      ['market', { note: 'Market', cents: -800, account: 'Wallet' }, WALLET],
      ['trip', { note: 'Coffee', event: 'Weekend trip' }, MAIN],
    ]
    const lines1 = export1.map(([, o], i) => row(i + 1, { ...o, id: i + 1 }))
    const keys1 = keyMoneyLover(
      export1.map(([name, , account], i) => input(lines1[i]!, account, name)),
      [],
    )
    const recorded = export1.map(([name, , account], i) => {
      const k = keys1.keyed.get(name)!
      return recordedAs(k.occurrence, lines1[i]!, account)
    })
    expect(recorded.map((r) => r.id)).toEqual(export1.map(([name]) => keys1.keyed.get(name)!.id))

    // export-2: every row renumbered and in another order; "Bus" deleted, "Snack" new.
    const export2 = export1.filter(([name]) => name !== 'bus').reverse()
    const lines2 = export2.map(([, o], i) => row(i + 1, { ...o, id: 100 + i }))
    const snack = row(export2.length + 1, { note: 'Snack', id: 200 })
    const keys2 = keyMoneyLover(
      [
        ...export2.map(([name, , account], i) => input(lines2[i]!, account, name)),
        input(snack, MAIN, 'snack'),
      ],
      recorded,
    )
    export2.forEach(([name], i) => {
      const k = keys2.keyed.get(name)!
      expect(k.paired, name).toBe('content')
      expect(k.recorded!.id, name).toBe(k.id)
      expect(mlContent(k.recorded!.raw), name).toBe(mlContent(lines2[i]!.raw))
    })
    // Identical twins may swap lines, either being its own; every other row keeps its id.
    const told = export2.map(([name]) => name).filter((name) => !name.startsWith('coffee-'))
    const idsOf = (keys: MlKeys, names: string[]) => names.map((n) => keys.keyed.get(n)!.id)
    expect(idsOf(keys2, told)).toEqual(idsOf(keys1, told))
    const twins = (keys: MlKeys) => new Set(idsOf(keys, ['coffee-a', 'coffee-b']))
    expect(twins(keys2)).toEqual(twins(keys1))
    // Coffee twins, the trip's Coffee and Tea hold 1–4 of this key.
    expect(keys2.keyed.get('snack')).toMatchObject({ occurrence: 5, paired: null })
    expect(keys2.unpaired.map((r) => r.id)).toEqual([keys1.keyed.get('bus')!.id])
    expect(keys2.uncertain.size).toBe(0)
  })

  it.each([
    ['Event', { event: 'Weekend trip' }],
    ['Exclude Report', { exclude: 'true' }],
    ['Category', { category: 'Snacks' }],
    ['Account', { account: 'Pocket money' }],
  ] as const)(
    'MLOVER-03.2 twins told apart by %s alone pair by content with their own line',
    (_, differs) => {
      const one = recordedAs(1, row(1))
      const two = recordedAs(2, row(2, differs))
      const keys = keyMoneyLover([input(row(1, differs))], [one, two])
      expect(of(keys, row(1))).toMatchObject({ occurrence: 2, paired: 'content', recorded: two })
      expect(keys.unpaired).toEqual([one])
    },
  )

  it('MLOVER-03.2 recorded lines count per account and key, live ones only', () => {
    const line = row(1)
    const deleted = recordedAs(1, line, MAIN, { deleted_at_utc: new Date('2026-11-15T10:00:00.000Z') })
    const otherAccount = recordedAs(1, line, WALLET)
    const otherKey = recordedAs(1, row(2, { cents: -390 }))
    const bank = recordedAs(1, line, MAIN, { source: 'revolut-csv' })
    const keys = keyMoneyLover([input(line)], [deleted, otherAccount, otherKey, bank])
    expect(of(keys, line)).toMatchObject({ occurrence: 1, paired: null, recorded: null })
    // A line of a key no row has is not among `unpaired`: Task 13 judges those.
    expect(keys.unpaired).toEqual([])
  })

  it('MLOVER-03.5 a replaced line holds its occurrence but takes no row', () => {
    const line = row(1)
    const replaced = recordedAs(1, line, MAIN, { state: 'replaced', replaced_by: recordedAs(1, row(2, { cents: -420 })).id })
    const keys = keyMoneyLover([input(line)], [replaced])
    expect(of(keys, line)).toMatchObject({ occurrence: 2, paired: null, recorded: null })
    expect(of(keys, line).id).not.toBe(replaced.id)
    expect(keys.unpaired).toEqual([])
  })

  it('MLOVER-03.2 mlContent reads account, note, category, event and Exclude Report, never the ID', () => {
    const raw = row(1, { id: 5 }).raw
    expect(mlContent({ ...raw, ID: '99' })).toBe(mlContent(raw))
    expect(mlContent(raw)).toBe(JSON.stringify(['Main card', 'Coffee', 'Cafes', '', 'false']))
    expect(mlContent(raw, false)).toBe(JSON.stringify(['Main card', 'Coffee', 'Cafes', '']))
    expect(mlContent({ ...raw, 'Exclude Report': ' TRUE ' })).toBe(
      mlContent({ ...raw, 'Exclude Report': 'true' }),
    )
    const lower = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.toLowerCase(), v]))
    expect(mlContent(lower)).toBe(mlContent(raw))
  })

  it('MLOVER-03.2 pairByContent pairs equal content first, each side in its order, then the rest in order', () => {
    const a = [
      { c: 'x', o: 2 },
      { c: 'y', o: 1 },
      { c: 'x', o: 0 },
      { c: 'z', o: 3 },
    ]
    const b = [
      { c: 'x', o: 5 },
      { c: 'w', o: 1 },
      { c: 'x', o: 3 },
    ]
    const { pairs, leftA, leftB } = pairByContent(
      a,
      b,
      (x) => x.c,
      (y) => y.c,
      (x) => x.o,
      (y) => y.o,
    )
    expect(pairs).toEqual([
      [a[2], b[2], 'content'],
      [a[0], b[0], 'content'],
      [a[1], b[1], 'order'],
    ])
    expect(leftA).toEqual([a[3]])
    expect(leftB).toEqual([])
  })
})
