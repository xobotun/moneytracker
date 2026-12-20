import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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
import { moneyloverCsv } from '../reader'
import { MONEYLOVER_SOURCE } from '../types'
import { eur, mlLine, mlRecorded } from './mlFixtures'
import { ML_ACCOUNTS } from './mlWorld'

// Keys and occurrences of MoneyLover rows (moneylover design §3.2, R11, R12, R15). Every value is
// made up.

const dir = join(__dirname, 'fixtures')
async function readFixture(name: string) {
  const b = readFileSync(join(dir, name))
  const bytes = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
  return moneyloverCsv.read({ name, bytes }, new TextDecoder('utf-8').decode(bytes), null)
}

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
      [
        input(coffee, MAIN, 'main:1'),
        input(coffee, WALLET, 'wallet:1'),
        input(tea, MAIN, 'main:2'),
      ],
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

  it('MLOVER-03.2 new rows go field by field: "Coffee" before "Coffee shop", an account before its note', () => {
    const shop = row(1, { note: 'Coffee shop' })
    const coffee = row(2, { note: 'Coffee' })
    const pocket = row(3, { note: 'Bakery', account: 'Wallet' })
    const keys = keyMoneyLover([input(shop), input(coffee), input(pocket)], [])
    expect(of(keys, coffee).occurrence).toBe(1)
    expect(of(keys, shop).occurrence).toBe(2)
    expect(of(keys, pocket).occurrence).toBe(3)
  })

  it('MLOVER-03.2 new rows told apart by Exclude Report alone get the same occurrences whatever their place', () => {
    const counted = row(2, { exclude: 'false' })
    const excluded = row(1, { exclude: 'true' })
    const keys = keyMoneyLover([input(excluded), input(counted)], [])
    expect(of(keys, counted).occurrence).toBe(1)
    expect(of(keys, excluded).occurrence).toBe(2)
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
    expect(of(keys, taxi).id).toBe(
      importLineId(MONEYLOVER_SOURCE, MAIN, of(keys, taxi).line_key, 2),
    )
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

  it('MLOVER-03.2 a later export renumbered and reordered: twins and rows told apart by event or Exclude Report alone pair by content with their own lines', () => {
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

  it('MLOVER-03.2 export-1.csv recorded, then export-2.csv keyed against its lines: every unchanged row pairs by content with its own line', async () => {
    // The MoneyLover accounts the app has; "Old card" is not one of them, so its rows stay out.
    const appAccount: Record<string, ShortId> = {
      'Main card': ML_ACCOUNTS.main.id,
      Wallet: ML_ACCOUNTS.wallet.id,
      'Kids wallet': ML_ACCOUNTS.kids.id,
      'Travel card': ML_ACCOUNTS.travel.id,
    }
    const read = async (name: string, tag: string) =>
      (await readFixture(name)).lines
        .filter((line) => appAccount[line.product] !== undefined)
        .map((line) => input(line, appAccount[line.product]!, `${tag}:${line.position}`))
    const inputs1 = await read('export-1.csv', 'e1')
    const keys1 = keyMoneyLover(inputs1, [])
    const recorded = inputs1.map(({ ref, account_id, line }) =>
      recordedAs(keys1.keyed.get(ref)!.occurrence, line, account_id),
    )
    const inputs2 = await read('export-2.csv', 'e2')
    const keys2 = keyMoneyLover(inputs2, recorded)

    // A row is unchanged when export-1 holds one with its app account, key and content.
    const sig = ({ account_id, line }: MlKeyInput) =>
      JSON.stringify([account_id, mlLineKey(line), mlContent(line.raw)])
    const left = new Map<string, number>()
    for (const i of inputs1) left.set(sig(i), (left.get(sig(i)) ?? 0) + 1)
    const unchanged = inputs2.filter((i) => {
      const n = left.get(sig(i)) ?? 0
      left.set(sig(i), n - 1)
      return n > 0
    })
    // Of export-2's 26 rows on app accounts, a note, a category and an amount changed, and one is new.
    expect(inputs2).toHaveLength(26)
    expect(unchanged).toHaveLength(22)
    for (const i of unchanged) {
      const k = keys2.keyed.get(i.ref)!
      expect(k.paired, i.line.text).toBe('content')
      expect(k.recorded!.id, i.line.text).toBe(k.id)
      expect(mlContent(k.recorded!.raw), i.line.text).toBe(mlContent(i.line.raw))
    }
    // "Bakery" became "Bakery, rye bread": the line recorded as "Bakery", by order.
    const bakery = inputs2.find((i) => i.line.text === 'Bakery, rye bread')!
    expect(keys2.keyed.get(bakery.ref)!.paired).toBe('order')
    expect(keys2.keyed.get(bakery.ref)!.recorded!.raw['Note']).toBe('Bakery')
    // One of the identical "Coffee" twins is gone: the higher occurrence is the one left over.
    expect(keys2.unpaired.map((r) => [r.raw['Note'], r.occurrence])).toEqual([['Coffee', 2]])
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
    const deleted = recordedAs(1, line, MAIN, {
      deleted_at_utc: new Date('2026-11-15T10:00:00.000Z'),
    })
    const otherAccount = recordedAs(1, line, WALLET)
    const otherKey = recordedAs(1, row(2, { cents: -390 }))
    const bank = recordedAs(1, line, MAIN, { source: 'revolut-csv' })
    const keys = keyMoneyLover([input(line)], [deleted, otherAccount, otherKey, bank])
    expect(of(keys, line)).toMatchObject({ occurrence: 1, paired: null, recorded: null })
    // A line of a key no row has is not among `unpaired`: Task 13 judges those.
    expect(keys.unpaired).toEqual([])
  })

  it('MLOVER-03.2 a line the row’s own export left staging as holds its occurrence, pairs with no row of that export and is not unpaired; another export’s row still pairs with it', () => {
    const seeds = recordedAs(1, row(1, { note: 'Seeds' }))
    const tools = row(2, { note: 'Tools' })
    const ownExport = { ...input(tools), left: new Set<string>([seeds.id]) }
    const keys = keyMoneyLover([ownExport], [seeds])
    expect(of(keys, tools)).toMatchObject({ occurrence: 2, paired: null, recorded: null })
    expect(keys.unpaired).toEqual([])
    expect(keys.uncertain.size).toBe(0)
    // A newer export holds no such line: its edited row is the recorded one, by order.
    const newer = keyMoneyLover([input(tools)], [seeds])
    expect(of(newer, tools)).toMatchObject({ occurrence: 1, paired: 'order', recorded: seeds })
    // Identical twins: the one left staged after its twin was imported is the second row.
    const coffee = row(3)
    const imported = recordedAs(1, row(3))
    const twin = keyMoneyLover(
      [{ ...input(coffee), left: new Set<string>([imported.id]) }],
      [imported],
    )
    expect(of(twin, coffee)).toMatchObject({ occurrence: 2, paired: null })
    // Only the rows of the export that left it are kept off it: a newer export's row of the same
    // key, another MoneyLover account on the same app account, still takes its own line.
    const bus = recordedAs(1, row(4, { note: 'Bus' }))
    const bun = {
      ...input(row(5, { note: 'Bun', account: 'Coins' })),
      left: new Set<string>([bus.id]),
    }
    const busAgain = row(6, { note: 'Bus' })
    const both = keyMoneyLover([bun, input(busAgain)], [bus])
    expect(of(both, busAgain)).toMatchObject({ occurrence: 1, paired: 'content', recorded: bus })
    expect(both.keyed.get(bun.ref)).toMatchObject({ occurrence: 2, paired: null })
    expect(both.unpaired).toEqual([])
  })

  it('MLOVER-03.5 a replaced line holds its occurrence but takes no row', () => {
    const line = row(1)
    const replaced = recordedAs(1, line, MAIN, {
      state: 'replaced',
      replaced_by: recordedAs(1, row(2, { cents: -420 })).id,
    })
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

describe('MoneyLover keys and occurrences: stability and slots', () => {
  const idsByNote = (keys: MlKeys) =>
    new Map([...keys.keyed.values()].map((k) => [k.text_match, k.id]))
  const notes = ['Bus', 'Cab', 'Tram', 'Taxi']

  it('MLOVER-03.2 the same export keyed twice, and in every order of its rows, gives the same occurrences', () => {
    const lines = notes.map((note, i) => row(i + 1, { note }))
    const base = idsByNote(
      keyMoneyLover(
        lines.map((l) => input(l)),
        [],
      ),
    )
    expect(
      idsByNote(
        keyMoneyLover(
          lines.map((l) => input(l)),
          [],
        ),
      ),
    ).toEqual(base)
    const orders = [
      [3, 2, 1, 0],
      [1, 3, 0, 2],
      [2, 0, 3, 1],
    ]
    for (const order of orders) {
      // The rows move in the file: their positions follow, their refs follow.
      const moved = order.map((from, at) => row(at + 1, { note: notes[from]! }))
      expect(
        idsByNote(
          keyMoneyLover(
            moved.map((l) => input(l)),
            [],
          ),
        ),
      ).toEqual(base)
    }
    expect(new Set(base.values()).size).toBe(4)
  })

  it('MLOVER-03.2 two devices keying the same new twins number them alike: with no lines, and with the first twin recorded at the occurrence a fresh keying gives it', () => {
    const bus = row(1, { note: 'Bus' })
    const tram = row(2, { note: 'Tram' })
    const none = idsByNote(keyMoneyLover([input(bus), input(tram)], []))
    const reordered = idsByNote(
      keyMoneyLover([input(row(1, { note: 'Tram' })), input(row(2, { note: 'Bus' }))], []),
    )
    // The other device already recorded the first twin only.
    const some = idsByNote(keyMoneyLover([input(bus), input(tram)], [recordedAs(1, bus)]))
    expect(reordered).toEqual(none)
    expect(some).toEqual(none)
  })

  it('MLOVER-03.2 two devices: one holding the lines recorded from this same export and one holding none give the same rows the same ids', () => {
    const lines = [row(1, { note: 'Bus' }), row(2, { note: 'Cab' }), row(3, { note: 'Tram' })]
    const fresh = keyMoneyLover(
      lines.map((l) => input(l)),
      [],
    )
    const recorded = lines.map((l) => recordedAs(of(fresh, l).occurrence, l))
    const again = keyMoneyLover(
      lines.map((l) => input(l)),
      recorded,
    )
    expect(idsByNote(again)).toEqual(idsByNote(fresh))
    expect([...again.keyed.values()].every((k) => k.paired === 'content')).toBe(true)
  })

  it('MLOVER-03.2 R11: of three twins the first and the middle deleted, the survivor keeps its own line, not the first slot', () => {
    const [bus, cab, tram] = [
      row(1, { note: 'Bus' }),
      row(2, { note: 'Cab' }),
      row(3, { note: 'Tram' }),
    ]
    const recorded = [recordedAs(1, bus), recordedAs(2, cab), recordedAs(3, tram)]
    const keys = keyMoneyLover([input(row(1, { note: 'Tram' }))], recorded)
    expect(keys.keyed.get('f:1')).toMatchObject({ occurrence: 3, paired: 'content' })
    expect(keys.unpaired.map((l) => l.occurrence).sort()).toEqual([1, 2])
    expect(keys.uncertain.size).toBe(0)
  })

  it("MLOVER-03.2 of three twins the middle one's note changes: it keeps slot 2 by order, the others by content, nothing uncertain", () => {
    const [bus, cab, tram] = [
      row(1, { note: 'Bus' }),
      row(2, { note: 'Cab' }),
      row(3, { note: 'Tram' }),
    ]
    const recorded = [recordedAs(1, bus), recordedAs(2, cab), recordedAs(3, tram)]
    const keys = keyMoneyLover(
      [input(bus), input(row(2, { note: 'Cab and tip' })), input(tram)],
      recorded,
    )
    expect(of(keys, bus)).toMatchObject({ occurrence: 1, paired: 'content' })
    expect(keys.keyed.get('f:2')).toMatchObject({ occurrence: 2, paired: 'order' })
    expect(of(keys, tram)).toMatchObject({ occurrence: 3, paired: 'content' })
    expect(keys.unpaired).toEqual([])
    expect(keys.uncertain.size).toBe(0)
  })

  it('MLOVER-03.5 a replaced line keeps its slot, pairs with nothing and is never unpaired, beside live lines', () => {
    const [bus, tram] = [row(1, { note: 'Bus' }), row(2, { note: 'Tram' })]
    const replaced = recordedAs(1, bus, MAIN, {
      state: 'replaced',
      replaced_by: recordedAs(1, row(9, { cents: -999 })).id,
    })
    const live = recordedAs(2, tram)
    // The replaced line's own content never pairs, even with a row of equal content.
    const keys = keyMoneyLover([input(bus), input(tram)], [replaced, live])
    expect(of(keys, tram)).toMatchObject({ occurrence: 2, paired: 'content', recorded: live })
    expect(of(keys, bus)).toMatchObject({ occurrence: 3, paired: null })
    expect(keys.unpaired).toEqual([])
    // With no row of the key left, the replaced line is still not a missing candidate.
    const gone = keyMoneyLover([input(tram)], [replaced, live])
    expect(gone.unpaired).toEqual([])
    expect(gone.uncertain.size).toBe(0)
  })

  describe('a row edited in MoneyLover and edited back (R8)', () => {
    // Bus and Tram, both −3.80 on one day: Bus took 1, Tram 2. Bus was edited to −4.20 and that
    // edit imported, so its line at −3.80 is `replaced`. Now Bus is back at −3.80.
    const bus = row(1, { note: 'Bus' })
    const tram = row(2, { note: 'Tram' })
    const busLine = recordedAs(1, bus, MAIN, {
      state: 'replaced',
      replaced_by: recordedAs(1, row(1, { note: 'Bus', cents: -420 })).id,
    })
    const tramLine = recordedAs(2, tram)

    it("MLOVER-03.5 comes in new, not on its twin's line, when the twin's note was edited meanwhile", () => {
      const tramEdited = row(2, { note: 'Tram to work' })
      const keys = keyMoneyLover([input(bus), input(tramEdited)], [busLine, tramLine])
      expect(of(keys, bus)).toMatchObject({ occurrence: 3, paired: null, recorded: null })
      expect(of(keys, tramEdited)).toMatchObject({
        occurrence: 2,
        paired: 'order',
        recorded: tramLine,
      })
      expect(keys.unpaired).toEqual([])
      expect(keys.uncertain.size).toBe(0)
    })

    it("MLOVER-03.5 comes in new, not on its twin's line, when the twin was deleted meanwhile", () => {
      const keys = keyMoneyLover([input(bus)], [busLine, tramLine])
      expect(of(keys, bus)).toMatchObject({ occurrence: 3, paired: null, recorded: null })
      expect(keys.unpaired).toEqual([tramLine])
      expect(keys.uncertain.size).toBe(0)
    })

    it('MLOVER-03.5 is numbered with the other new rows of its key, in their order', () => {
      const cab = row(3, { note: 'Cab' })
      const keys = keyMoneyLover([input(cab), input(bus), input(tram)], [busLine, tramLine])
      expect(of(keys, tram)).toMatchObject({ occurrence: 2, paired: 'content' })
      expect(of(keys, bus)).toMatchObject({ occurrence: 3, paired: null })
      expect(of(keys, cab)).toMatchObject({ occurrence: 4, paired: null })
    })

    it('MLOVER-03.5 a twin of equal content still takes its own live line by content first', () => {
      // Identical twins: one stayed (line 1), the other was edited and back (line 2 replaced).
      const kept = recordedAs(1, row(1))
      const replaced = recordedAs(2, row(2), MAIN, {
        state: 'replaced',
        replaced_by: recordedAs(1, row(2, { cents: -420 })).id,
      })
      const first = row(1)
      const second = row(2)
      const keys = keyMoneyLover([input(first), input(second)], [kept, replaced])
      expect(of(keys, first)).toMatchObject({ occurrence: 1, paired: 'content', recorded: kept })
      expect(of(keys, second)).toMatchObject({ occurrence: 3, paired: null, recorded: null })
    })
  })

  it('MLOVER-03.2 a tombstoned line frees its slot: the next new row may take it, a live line elsewhere still holds its own', () => {
    const [bus, tram] = [row(1, { note: 'Bus' }), row(2, { note: 'Tram' })]
    const dead = recordedAs(1, bus, MAIN, { deleted_at_utc: new Date('2026-11-15T10:00:00.000Z') })
    const live = recordedAs(2, tram)
    const keys = keyMoneyLover([input(bus), input(tram)], [dead, live])
    expect(of(keys, tram)).toMatchObject({ occurrence: 2, paired: 'content' })
    expect(of(keys, bus)).toMatchObject({ occurrence: 1, paired: null, recorded: null })
    expect(keys.unpaired).toEqual([])
  })

  it('MLOVER-03.1 keys across currencies, dates and accounts never mix: each group numbers and pairs on its own', () => {
    const eurRow = row(1, { note: 'Bus' })
    const usd = mlLine({
      ...eurRow,
      position: 2,
      amount: { ...eur(-380), currency: 'USD' },
      currency: 'USD',
    })
    const next = row(3, { note: 'Bus', day: '2026-11-05' })
    const wallet = input(row(4, { note: 'Bus' }), WALLET)
    const lineA = recordedAs(1, eurRow)
    const keys = keyMoneyLover([input(eurRow), input(usd), input(next), wallet], [lineA])
    const keyOf = (ref: string) => keys.keyed.get(ref)!
    expect(keyOf('f:1')).toMatchObject({ occurrence: 1, paired: 'content', recorded: lineA })
    for (const ref of ['f:2', 'f:3', 'f:4']) {
      expect(keyOf(ref)).toMatchObject({ occurrence: 1, paired: null, recorded: null })
    }
    expect(keyOf('f:2').line_key).toBe('ml|2026-11-04|-3.80|USD')
    expect(new Set([...keys.keyed.values()].map((k) => k.id)).size).toBe(4)
    expect(keys.unpaired).toEqual([])
  })
})
