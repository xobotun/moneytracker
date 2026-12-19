import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import type { ShortId } from '@/db/shortId'
import type { Transaction } from '@/db/types'
import { writeCommit } from '../commit'
import { tickedRefs } from '../review'
import { undoImport } from '../undo'
import type { ParsedLine } from '../types'
import { closeWorld, newWorld, planned, stage, type World } from './commitWorld'
import {
  BERLIN,
  CSV_FILE,
  csv,
  csvFile,
  eur,
  JOINT,
  JOINT_FILE,
  refOf,
  REVOLUT,
} from './reviewFixtures'

// Both legs of a transfer the user typed carry a fee (MTKR-327): whichever statement is imported
// first, and as a pair, each account's balance ends as its bank says, and Undo puts back what the
// Import changed. Through the real review, commit, repository and balance cache. Every value is
// made up.

let w: World
beforeEach(async () => {
  w = await newWorld()
})
afterEach(async () => {
  await closeWorld(w)
})

const jointFile = csvFile({
  id: JOINT_FILE,
  name: 'joint.csv',
  content_hash: 'hash-joint',
  answers: { 'revolut-csv|Current|EUR|': { account_id: JOINT } },
})
const transferKind = { kind: 'transfer', type: 'Transfer' } as const
/** Revolut EUR's own line: Amount −50.00 €, its fee 0.10 €: 50.10 € left. */
const out = csv(0, '2026-11-07 15:00:20', -5000, 'To Pavel Joint', {
  ...transferKind,
  fee: eur(10),
})
/** Joint EUR's line: 50.00 € sent, a 0.20 € fee taken on the way: 49.80 € arrived. */
const into = csv(0, '2026-11-07 15:00:30', 5000, 'From Pavel', { ...transferKind, fee: eur(20) })
const FIRST = '2026-11-20T10:00:00.000Z'
const SECOND = '2026-11-21T10:00:00.000Z'
const UNDONE = '2026-11-21T11:00:00.000Z'

/** Pavel's transfer from Revolut EUR to Joint EUR, typed at 15:00 with no category. */
async function typed(from: number, to: number): Promise<Transaction> {
  return w.transactions.create({
    account_id__from: REVOLUT,
    account_id__to: JOINT,
    amount__from: eur(from),
    amount__to: eur(to),
    transaction_at: momentFromWallSeconds('2026-11-07', '15:00:00', BERLIN),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: [{ category_id: null, amount__from: eur(from), amount__to: eur(to) }],
    location_lat: null,
    location_lon: null,
    location_id: null,
  })
}
/** The two accounts' balances, in cents, from the balance cache. */
async function balances(): Promise<{ revolut: number; joint: number }> {
  const of = async (id: ShortId) =>
    (
      await w.db.exec<{ v: number }>('SELECT balance_value AS v FROM accounts WHERE id = ?', [id])
    )[0]!.v
  return { revolut: await of(REVOLUT), joint: await of(JOINT) }
}
/** Import selected at `stamp`, over the review as it is now: every ticked line. */
async function importAt(stamp: string, takes: string[]) {
  const p = await planned(w, tickedRefs, stamp)
  expect(p.units.flatMap((u) => u.refs).sort()).toEqual([...takes].sort())
  const result = await writeCommit(w.deps, p.units, p.extras, p.stamp, 'review')
  expect(result.error).toBeNull()
  return p.review
}
const revolutLine = (line: ParsedLine) => refOf(CSV_FILE, line)
const jointLine = (line: ParsedLine) => refOf(JOINT_FILE, line)

describe('both legs of a transfer the user typed carry a fee (MTKR-327)', () => {
  it("MATCH-06.12 the receiving account's statement first, the paying one's a day later: each balance ends as its bank says; Undo of the later Import puts it back", async () => {
    await typed(5000, 5000)
    await stage(w, jointFile, [into])
    await importAt(FIRST, [jointLine(into)])
    expect(await balances()).toEqual({ revolut: -5000, joint: 4980 })
    await stage(w, csvFile(), [out])
    await importAt(SECOND, [revolutLine(out)])
    expect(await balances()).toEqual({ revolut: -5010, joint: 4980 })
    await undoImport(w.deps, SECOND, UNDONE)
    expect(await balances()).toEqual({ revolut: -5000, joint: 4980 })
  })

  it("MATCH-06.12 the paying account's statement first, the receiving one's a day later: each balance ends as its bank says; Undo of the later Import puts it back", async () => {
    await typed(5000, 5000)
    await stage(w, csvFile(), [out])
    await importAt(FIRST, [revolutLine(out)])
    expect(await balances()).toEqual({ revolut: -5010, joint: 5000 })
    await stage(w, jointFile, [into])
    await importAt(SECOND, [jointLine(into)])
    expect(await balances()).toEqual({ revolut: -5010, joint: 4980 })
    await undoImport(w.deps, SECOND, UNDONE)
    expect(await balances()).toEqual({ revolut: -5010, joint: 5000 })
  })

  it('MATCH-06.12 both statements in one Import: each balance ends as its bank says; Undo puts back what he typed', async () => {
    await typed(5000, 5000)
    await stage(w, csvFile(), [out])
    await stage(w, jointFile, [into])
    await importAt(FIRST, [revolutLine(out), jointLine(into)])
    expect(await balances()).toEqual({ revolut: -5010, joint: 4980 })
    await undoImport(w.deps, FIRST, UNDONE)
    expect(await balances()).toEqual({ revolut: -5000, joint: 5000 })
  })

  it('MATCH-06.12 as a pair: each balance ends as its bank says; Undo puts back what he typed', async () => {
    // At the same second the two lines move the same 50.10 €: Revolut's −50.00 € with its 0.10 €
    // fee, and Joint's 50.30 € sent with a 0.20 € fee taken on the way. He typed what each sent.
    const pairIn = csv(0, '2026-11-07 15:00:20', 5030, 'From Pavel', {
      ...transferKind,
      fee: eur(20),
    })
    await typed(5000, 5030)
    await stage(w, csvFile(), [out])
    await stage(w, jointFile, [pairIn])
    const review = await importAt(FIRST, [revolutLine(out), jointLine(pairIn)])
    expect(review.lines.find((l) => l.ref === revolutLine(out))?.refs).toEqual([
      revolutLine(out),
      jointLine(pairIn),
    ])
    expect(await balances()).toEqual({ revolut: -5010, joint: 5010 })
    await undoImport(w.deps, FIRST, UNDONE)
    expect(await balances()).toEqual({ revolut: -5000, joint: 5030 })
  })
})
