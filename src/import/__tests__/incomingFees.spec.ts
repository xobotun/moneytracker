import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import type { MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import type { CategoryPart, Transaction } from '@/db/types'
import { asUuid } from '@/db/uuid'
import { writeCommit } from '../commit'
import { undoImport } from '../undo'
import type { ParsedLine, Review, StagedFile } from '../types'
import { allLines, closeWorld, newWorld, planned, stage, type World } from './commitWorld'
import {
  amd,
  BERLIN,
  CASH,
  CSV_FILE,
  CSV_FILE_2,
  csv,
  csvFile,
  eur,
  FEES,
  GROCERIES,
  HOUSEHOLD,
  IDBANK,
  INTEREST,
  JOINT,
  JOINT_FILE,
  RAINY,
  refOf,
  REVOLUT,
  TAXES,
} from './reviewFixtures'

// A completion or a changed fee of a line whose row is the user's (MTKR-325, MTKR-326): money in
// and money going out, in one currency and two, as a single line and as one leg of a transfer.
// Through the real review, commit, repository, balance cache and Undo: every balance ends as the
// bank says. Every value is made up.

let w: World
beforeEach(async () => {
  w = await newWorld()
})
afterEach(async () => {
  await closeWorld(w)
})

const CSV_FILE_3 = asUuid('0194a000-0000-7000-8000-0000000000c7')
const exportOf = (id: typeof CSV_FILE, name: string) =>
  csvFile({ id, name, content_hash: `hash-${name}` })
const jointFile = csvFile({
  id: JOINT_FILE,
  name: 'joint.csv',
  content_hash: 'hash-joint',
  answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
})
const FIRST = '2026-11-20T10:00:00.000Z'
const SECOND = '2026-11-21T10:00:00.000Z'
const THIRD = '2026-11-22T10:00:00.000Z'
const UNDONE = '2026-11-23T10:00:00.000Z'

/** A row the user typed at 15:00 on 7 Nov. */
async function typed(over: {
  from: ShortId | null
  to: ShortId | null
  amount__from: MoneyAmount
  amount__to: MoneyAmount
  categories: CategoryPart[]
}): Promise<Transaction> {
  return w.transactions.create({
    account_id__from: over.from,
    account_id__to: over.to,
    amount__from: over.amount__from,
    amount__to: over.amount__to,
    transaction_at: momentFromWallSeconds('2026-11-07', '15:00:00', BERLIN),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: over.categories,
    location_lat: null,
    location_lon: null,
    location_id: null,
  })
}
const part = (id: ShortId | null, from: MoneyAmount, to = from): CategoryPart => ({
  category_id: id,
  amount__from: from,
  amount__to: to,
})
/** The balance cache of `account`, in its smallest unit. */
async function balance(account: ShortId): Promise<number> {
  return (
    await w.db.exec<{ v: number }>('SELECT balance_value AS v FROM accounts WHERE id = ?', [
      account,
    ])
  )[0]!.v
}
/** The row's parts, [category, from, to], in the smallest unit. */
async function partsOf(id: string) {
  const t = (await w.transactions.findById(id as Transaction['id']))!
  return {
    from: t.amount__from.value,
    to: t.amount__to.value,
    parts: t.categories.map((c) => [c.category_id, c.amount__from.value, c.amount__to.value]),
  }
}
/** Import of the lines `takes` over the review as it is now, at `stamp`. */
async function importAt(stamp: string, takes: string[]): Promise<Review> {
  const p = await planned(w, () => takes, stamp)
  expect(p.units.flatMap((u) => u.refs).sort()).toEqual([...takes].sort())
  const result = await writeCommit(w.deps, p.units, p.extras, p.stamp, 'review')
  expect(result.error).toBeNull()
  return p.review
}
/** The fee part the line's record holds as written by it. */
async function writtenFeeOf(account: ShortId, text: string) {
  const rows = (await allLines(w)).filter(
    (r) => r.account_id === account && r.state !== 'replaced' && r.raw['Description'] === text,
  )
  return rows.map((r) => (r.written as { fee_part?: unknown } | null)?.fee_part ?? null)
}
const top = (cents: number, fee: number, over: Partial<ParsedLine> = {}) =>
  csv(0, '2026-11-07 15:00:20', cents, 'Top-up by *1234', {
    kind: 'card_top_up',
    type: 'Topup',
    fee: eur(fee),
    ...over,
  })
/** A line `line` of the file `file` in the review: the group it is listed in. */
const groupOf = (review: Review, file: StagedFile, line: ParsedLine) =>
  review.lines.find((l) => l.ref === refOf(file.id, line))?.group

describe('a completion or a changed fee of money in, through Import and Undo (MTKR-325)', () => {
  it("MATCH-06.15 a pending top-up added to the user's income completes with a fee, then its fee changes: the balance is what arrived each time, the fee part is recorded; Undo of the last Import puts it back", async () => {
    const row = await typed({
      from: null,
      to: REVOLUT,
      amount__from: eur(5000),
      amount__to: eur(5000),
      categories: [part(HOUSEHOLD, eur(5000))],
    })
    const first = exportOf(CSV_FILE, 'pending.csv')
    const pending = top(5000, 0, { state: 'pending' })
    await stage(w, first, [pending])
    await importAt(FIRST, [refOf(first.id, pending)])
    expect(await balance(REVOLUT)).toBe(5000)

    // Completed: 50.00 € paid, a 0.40 € fee taken on the way, 49.60 € arrived.
    const second = exportOf(CSV_FILE_2, 'completed.csv')
    const done = top(5000, 40)
    await stage(w, second, [done])
    const review = await importAt(SECOND, [refOf(second.id, done)])
    expect(groupOf(review, second, done)).toBe('completes')
    expect(await balance(REVOLUT)).toBe(4960)
    expect(await partsOf(row.id)).toEqual({
      from: 5000,
      to: 4960,
      parts: [
        [HOUSEHOLD, 4960, 4960],
        [FEES, 40, 0],
      ],
    })
    expect(await writtenFeeOf(REVOLUT, done.text)).toEqual([part(FEES, eur(40), eur(0))])

    // A later export shows the fee as 0.50 €: the fee part the line wrote takes it.
    const third = exportOf(CSV_FILE_3, 'again.csv')
    const again = top(5000, 50)
    await stage(w, third, [again])
    await importAt(THIRD, [refOf(third.id, again)])
    expect(await balance(REVOLUT)).toBe(4950)
    expect((await partsOf(row.id)).parts).toEqual([
      [HOUSEHOLD, 4950, 4950],
      [FEES, 50, 0],
    ])

    await undoImport(w.deps, THIRD, UNDONE)
    expect(await balance(REVOLUT)).toBe(4960)
    expect((await partsOf(row.id)).parts).toEqual([
      [HOUSEHOLD, 4960, 4960],
      [FEES, 40, 0],
    ])
  })

  it('MATCH-06.15 the completion alone, undone: the row and the balance are back at the pending amount', async () => {
    const row = await typed({
      from: null,
      to: REVOLUT,
      amount__from: eur(5000),
      amount__to: eur(5000),
      categories: [part(HOUSEHOLD, eur(5000))],
    })
    const first = exportOf(CSV_FILE, 'pending.csv')
    const pending = top(5000, 0, { state: 'pending' })
    await stage(w, first, [pending])
    await importAt(FIRST, [refOf(first.id, pending)])
    const second = exportOf(CSV_FILE_2, 'completed.csv')
    await stage(w, second, [top(5000, 40)])
    await importAt(SECOND, [refOf(second.id, top(5000, 40))])
    expect(await balance(REVOLUT)).toBe(4960)
    expect((await partsOf(row.id)).parts).toEqual([
      [HOUSEHOLD, 4960, 4960],
      [FEES, 40, 0],
    ])
    await undoImport(w.deps, SECOND, UNDONE)
    expect(await balance(REVOLUT)).toBe(5000)
    expect((await partsOf(row.id)).parts).toEqual([[HOUSEHOLD, 5000, 5000]])
  })

  it('MATCH-06.15 an interest line seen again with another tax: the tax part it wrote takes the new tax and the balance follows; Undo puts it back', async () => {
    const row = await typed({
      from: null,
      to: REVOLUT,
      amount__from: eur(150),
      amount__to: eur(150),
      categories: [part(INTEREST, eur(150))],
    })
    const interest = (tax: number) =>
      csv(0, '2026-11-07 15:00:00', 200, 'Net interest paid for Nov 7, 2026', {
        kind: 'interest',
        type: 'Interest',
        fee: eur(tax),
      })
    const first = exportOf(CSV_FILE, 'first.csv')
    await stage(w, first, [interest(50)])
    await importAt(FIRST, [refOf(first.id, interest(50))])
    expect(await balance(REVOLUT)).toBe(150)
    expect(await writtenFeeOf(REVOLUT, interest(50).text)).toEqual([
      part(TAXES, eur(-50), eur(-50)),
    ])

    const second = exportOf(CSV_FILE_2, 'second.csv')
    await stage(w, second, [interest(60)])
    await importAt(SECOND, [refOf(second.id, interest(60))])
    expect(await balance(REVOLUT)).toBe(140)
    expect(await partsOf(row.id)).toEqual({
      from: 140,
      to: 140,
      parts: [
        [INTEREST, 200, 200],
        [TAXES, -60, -60],
      ],
    })

    await undoImport(w.deps, SECOND, UNDONE)
    expect(await balance(REVOLUT)).toBe(150)
  })

  it("MATCH-06.15 two currencies: a pending top-up on the user's transfer from his AMD account completes with a fee: Revolut ends at what arrived, the AMD side keeps its total; Undo puts it back", async () => {
    const row = await typed({
      from: IDBANK,
      to: REVOLUT,
      amount__from: amd(2050000),
      amount__to: eur(5000),
      categories: [part(null, amd(2050000), eur(5000))],
    })
    const first = exportOf(CSV_FILE, 'pending.csv')
    const pending = top(5000, 0, { state: 'pending' })
    await stage(w, first, [pending])
    await importAt(FIRST, [refOf(first.id, pending)])
    expect([await balance(IDBANK), await balance(REVOLUT)]).toEqual([-2050000, 5000])

    const second = exportOf(CSV_FILE_2, 'completed.csv')
    const done = top(5000, 40)
    await stage(w, second, [done])
    await importAt(SECOND, [refOf(second.id, done)])
    expect([await balance(IDBANK), await balance(REVOLUT)]).toEqual([-2050000, 4960])
    // 0.40 € of the 50.00 € the 20,500.00 AMD paid for: 164.00 AMD.
    expect(await partsOf(row.id)).toEqual({
      from: 2050000,
      to: 4960,
      parts: [
        [null, 2033600, 4960],
        [FEES, 16400, 0],
      ],
    })

    await undoImport(w.deps, SECOND, UNDONE)
    expect([await balance(IDBANK), await balance(REVOLUT)]).toEqual([-2050000, 5000])
  })
})

describe("a completion or a changed fee of money going out on a row with the user's own fee part (MTKR-326)", () => {
  it("MATCH-06.14 a pending payment added to the user's row with the fee in a part of his own completes at another fee: his part follows the bank's fee, nothing is counted twice; Undo puts it back", async () => {
    // −40.60 € typed as Groceries −40.00 € and Household −0.60 €.
    const row = await typed({
      from: REVOLUT,
      to: null,
      amount__from: eur(4060),
      amount__to: eur(4060),
      categories: [part(GROCERIES, eur(4000)), part(HOUSEHOLD, eur(60))],
    })
    const pay = (fee: number, over: Partial<ParsedLine> = {}) =>
      csv(0, '2026-11-07 15:00:20', -4000, 'Corner Shop', { fee: eur(fee), ...over })
    const first = exportOf(CSV_FILE, 'pending.csv')
    await stage(w, first, [pay(60, { state: 'pending' })])
    await importAt(FIRST, [refOf(first.id, pay(60, { state: 'pending' }))])
    expect(await balance(REVOLUT)).toBe(-4060)
    expect((await partsOf(row.id)).parts).toEqual([
      [GROCERIES, 4000, 4000],
      [HOUSEHOLD, 60, 60],
    ])

    const second = exportOf(CSV_FILE_2, 'completed.csv')
    await stage(w, second, [pay(70)])
    await importAt(SECOND, [refOf(second.id, pay(70))])
    expect(await balance(REVOLUT)).toBe(-4070)
    expect((await partsOf(row.id)).parts).toEqual([
      [GROCERIES, 4000, 4000],
      [HOUSEHOLD, 70, 70],
    ])

    await undoImport(w.deps, SECOND, UNDONE)
    expect(await balance(REVOLUT)).toBe(-4060)
  })

  it("MATCH-06.14 a payment added to the user's row with the fee in a part of his own, seen again with another fee: his part follows the bank's fee; Undo puts it back", async () => {
    const row = await typed({
      from: REVOLUT,
      to: null,
      amount__from: eur(4060),
      amount__to: eur(4060),
      categories: [part(GROCERIES, eur(4000)), part(HOUSEHOLD, eur(60))],
    })
    const pay = (fee: number) =>
      csv(0, '2026-11-07 15:00:20', -4000, 'Corner Shop', { fee: eur(fee) })
    const first = exportOf(CSV_FILE, 'first.csv')
    await stage(w, first, [pay(60)])
    await importAt(FIRST, [refOf(first.id, pay(60))])
    expect(await balance(REVOLUT)).toBe(-4060)

    const second = exportOf(CSV_FILE_2, 'second.csv')
    await stage(w, second, [pay(70)])
    await importAt(SECOND, [refOf(second.id, pay(70))])
    expect(await balance(REVOLUT)).toBe(-4070)
    expect((await partsOf(row.id)).parts).toEqual([
      [GROCERIES, 4000, 4000],
      [HOUSEHOLD, 70, 70],
    ])

    await undoImport(w.deps, SECOND, UNDONE)
    expect(await balance(REVOLUT)).toBe(-4060)
    expect((await partsOf(row.id)).parts).toEqual([
      [GROCERIES, 4000, 4000],
      [HOUSEHOLD, 60, 60],
    ])
  })
})

describe('the paying line completes on a transfer whose fee part the receiving line put (MTKR-325)', () => {
  const transferKind = { kind: 'transfer', type: 'Transfer' } as const
  /** Joint EUR's line: 50.00 € sent, a 0.20 € fee taken on the way: 49.80 € arrived. */
  const into = csv(0, '2026-11-07 15:00:30', 5000, 'From Pavel', { ...transferKind, fee: eur(20) })
  const out = (cents: number, fee: number, over: Partial<ParsedLine> = {}) =>
    csv(0, '2026-11-07 15:00:20', cents, 'To Pavel Joint', {
      ...transferKind,
      fee: eur(fee),
      ...over,
    })

  for (const [cents, fee, left] of [
    [-5000, 10, -5010],
    [-5050, 0, -5050],
  ] as const) {
    it(`MATCH-06.16 Revolut's pending line, then Joint's with its fee, then Revolut's completed at ${cents / 100} € with a fee of ${fee / 100} €: each balance ends as its bank says and the fee part stays; Undo puts it back`, async () => {
      const row = await typed({
        from: REVOLUT,
        to: JOINT,
        amount__from: eur(5000),
        amount__to: eur(5000),
        categories: [part(null, eur(5000))],
      })
      const first = exportOf(CSV_FILE, 'pending.csv')
      await stage(w, first, [out(-5000, 0, { state: 'pending' })])
      await importAt(FIRST, [refOf(first.id, out(-5000, 0, { state: 'pending' }))])
      await stage(w, jointFile, [into])
      await importAt(SECOND, [refOf(JOINT_FILE, into)])
      expect([await balance(REVOLUT), await balance(JOINT)]).toEqual([-5000, 4980])
      expect(await writtenFeeOf(JOINT, into.text)).toEqual([part(FEES, eur(20), eur(0))])

      const third = exportOf(CSV_FILE_2, 'completed.csv')
      await stage(w, third, [out(cents, fee)])
      await importAt(THIRD, [refOf(third.id, out(cents, fee))])
      expect([await balance(REVOLUT), await balance(JOINT)]).toEqual([left, 4980])
      expect(await partsOf(row.id)).toEqual({
        from: -left,
        to: 4980,
        parts: [
          [null, -left - 20, 4980],
          [FEES, 20, 0],
        ],
      })

      await undoImport(w.deps, THIRD, UNDONE)
      expect([await balance(REVOLUT), await balance(JOINT)]).toEqual([-5000, 4980])
    })
  }

  it("MATCH-06.15 MATCH-06.12 Revolut's pending line, then its completion and Joint's line, both with fees, in one Import: each balance ends as its bank says, the two fees never folded into one part; Undo puts both back", async () => {
    const row = await typed({
      from: REVOLUT,
      to: JOINT,
      amount__from: eur(5000),
      amount__to: eur(5000),
      categories: [part(null, eur(5000))],
    })
    const first = exportOf(CSV_FILE, 'pending.csv')
    await stage(w, first, [out(-5000, 0, { state: 'pending' })])
    await importAt(FIRST, [refOf(first.id, out(-5000, 0, { state: 'pending' }))])
    expect([await balance(REVOLUT), await balance(JOINT)]).toEqual([-5000, 5000])

    const second = exportOf(CSV_FILE_2, 'completed.csv')
    await stage(w, second, [out(-5000, 10)])
    await stage(w, jointFile, [into])
    await importAt(SECOND, [refOf(second.id, out(-5000, 10)), refOf(JOINT_FILE, into)])
    expect([await balance(REVOLUT), await balance(JOINT)]).toEqual([-5010, 4980])
    // Revolut's fee has its part; Joint's stays in the main part (MATCH-06.12).
    expect(await partsOf(row.id)).toEqual({
      from: 5010,
      to: 4980,
      parts: [
        [null, 5000, 4980],
        [FEES, 10, 0],
      ],
    })

    await undoImport(w.deps, SECOND, UNDONE)
    expect([await balance(REVOLUT), await balance(JOINT)]).toEqual([-5000, 5000])
  })
})

describe("a transfer's fee part: the user's own follows the bank's fee; a pair's incoming leg records one only when it put it (MTKR-325, MTKR-357)", () => {
  it("MATCH-06.16 a pending withdrawal on the user's transfer to Cash with his own fee part completes at another fee: his part takes the bank's fee; Undo puts it back", async () => {
    // Revolut EUR → Cash typed 61.00 € → 60.00 €, his fee part Bank fees 1.00 € → 0.
    const row = await typed({
      from: REVOLUT,
      to: CASH,
      amount__from: eur(6100),
      amount__to: eur(6000),
      categories: [part(null, eur(6000)), part(FEES, eur(100), eur(0))],
    })
    const atm = (fee: number, over: Partial<ParsedLine> = {}) =>
      csv(0, '2026-11-07 15:00:20', -6000, 'Cash at Main St', {
        kind: 'atm',
        type: 'ATM',
        fee: eur(fee),
        ...over,
      })
    const first = exportOf(CSV_FILE, 'pending.csv')
    await stage(w, first, [atm(100, { state: 'pending' })])
    await importAt(FIRST, [refOf(first.id, atm(100, { state: 'pending' }))])
    expect([await balance(REVOLUT), await balance(CASH)]).toEqual([-6100, 6000])

    const second = exportOf(CSV_FILE_2, 'completed.csv')
    await stage(w, second, [atm(150)])
    await importAt(SECOND, [refOf(second.id, atm(150))])
    expect([await balance(REVOLUT), await balance(CASH)]).toEqual([-6150, 6000])
    expect(await partsOf(row.id)).toEqual({
      from: 6150,
      to: 6000,
      parts: [
        [null, 6000, 6000],
        [FEES, 150, 0],
      ],
    })

    await undoImport(w.deps, SECOND, UNDONE)
    expect([await balance(REVOLUT), await balance(CASH)]).toEqual([-6100, 6000])
  })

  it('MATCH-06.15 a pair whose legs carry equal fees makes a transfer: the outgoing leg records its fee part, the incoming leg none', async () => {
    const at = '2026-11-07 13:00:00'
    const transferKind = { kind: 'transfer', type: 'Transfer', completed: at } as const
    const out = csv(0, at, -10000, 'To EUR Rainy day', { ...transferKind, fee: eur(10) })
    // The same 100.10 € moves on both sides: −100.00 € with a 0.10 € fee out, 100.20 € with a 0.10 €
    // fee taken on the way in.
    const into = csv(1, at, 10020, 'To EUR Rainy day', {
      ...transferKind,
      product: 'Deposit',
      pocket: 'Rainy day',
      fee: eur(10),
    })
    const file = exportOf(CSV_FILE, 'pair.csv')
    await stage(w, file, [out, into])
    const review = await importAt(FIRST, [refOf(file.id, out), refOf(file.id, into)])
    expect(review.lines.find((l) => l.ref === refOf(file.id, out))?.refs).toHaveLength(2)
    expect(await writtenFeeOf(REVOLUT, out.text)).toEqual([part(FEES, eur(10), eur(0))])
    expect(await writtenFeeOf(RAINY, into.text)).toEqual([null])
  })

  it("MATCH-06.17 a pair whose incoming leg carries a fee and the outgoing none: the fee is its own part, the incoming leg records it, both balances are as the bank says; Undo removes the transfer", async () => {
    const at = '2026-11-07 13:00:00'
    const transferKind = { kind: 'transfer', type: 'Transfer', completed: at } as const
    // 50.00 € leaves Revolut; Rainy day is sent 50.20 € and 0.20 € is taken on the way: 50.00 € arrives.
    const out = csv(0, at, -5000, 'To EUR Rainy day', transferKind)
    const into = csv(1, at, 5020, 'To EUR Rainy day', {
      ...transferKind,
      product: 'Deposit',
      pocket: 'Rainy day',
      fee: eur(20),
    })
    const file = exportOf(CSV_FILE, 'pair.csv')
    await stage(w, file, [out, into])
    await importAt(FIRST, [refOf(file.id, out), refOf(file.id, into)])
    expect([await balance(REVOLUT), await balance(RAINY)]).toEqual([-5000, 5000])
    const row = (await w.transactions.list()).find((t) => t.account_id__from === REVOLUT)!
    expect(await partsOf(row.id)).toEqual({
      from: 5000,
      to: 5000,
      parts: [
        [null, 4980, 5000],
        [FEES, 20, 0],
      ],
    })
    expect(await writtenFeeOf(REVOLUT, out.text)).toEqual([null])
    expect(await writtenFeeOf(RAINY, into.text)).toEqual([part(FEES, eur(20), eur(0))])
    await undoImport(w.deps, FIRST, UNDONE)
    expect([await balance(REVOLUT), await balance(RAINY)]).toEqual([0, 0])
  })
})
