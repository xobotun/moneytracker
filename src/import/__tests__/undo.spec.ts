import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localMoment } from '@/db/LocalMoment'
import { asUuid, newId, type UUID } from '@/db/uuid'
import { redirectTagReferences } from '@/db/tagReferences'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { summaryOf } from '@/db/repositories/ImportStagingRepository'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import type { ShortId } from '@/db/shortId'
import type { BudgetMoveInput } from '@/budgets/repository'
import { SqliteBudgetMovesRepository } from '@/db/repositories/budgets/moves'
import { writeCommit, type CommitScope } from '../commit'
import { leavingRefs, leftAs, planCommit } from '../commitPlan'
import { buildReview, tickedRefs } from '../review'
import type { DecisionLog, Review } from '../types'
import { undoBlockedIn, undoImport, UNDO_BLOCKED, UNDO_INCOMPLETE, UNDO_SUPERSEDED } from '../undo'
import { allLines, closeWorld, newWorld, snapshotOf, stage, type World } from './commitWorld'
import {
  BERLIN,
  CSV_FILE,
  CSV_FILE_2,
  csv,
  csvFile,
  eur,
  GROCERIES,
  HOUSEHOLD,
  REVOLUT,
  REWE,
  refOf,
} from './reviewFixtures'

// Undo of an import (design §9.6) over the two databases of the commit's tests. Every value is
// made up, in the layouts of the formats (never copied from a real statement).

const IMPORTED = '2026-11-20T10:00:00.000Z'
const UNDONE = '2026-11-20T10:05:00.000Z'
const CORNER: ImportRuleInput = {
  source: null,
  account_id: null,
  pattern: { type: 'text', text: 'Corner Shop', prefix: false, kind: null, sign: null },
  outcome: { category_id: GROCERIES },
}
const HOUSE: ImportRuleInput = {
  source: null,
  account_id: null,
  pattern: { type: 'text', text: 'Hardware', prefix: false, kind: null, sign: null },
  outcome: { category_id: HOUSEHOLD },
}

let w: World
beforeEach(async () => {
  w = await newWorld()
  await w.rules.saveIn(w.db, [CORNER, HOUSE], '2026-10-01T09:00:00.000Z')
})
afterEach(async () => {
  await closeWorld(w)
})

/** Plans what `refsOf` takes over the review as it is now and writes it, stamped `stamp`. */
async function importAt(
  stamp: string,
  o: {
    refsOf?: (r: Review) => string[]
    scope?: CommitScope
    maxBatch?: number
    between?: () => Promise<void>
    staging?: World['staging']
  } = {},
) {
  const s = await snapshotOf(w)
  const review = buildReview(s)
  const units = planCommit(review, (o.refsOf ?? tickedRefs)(review), 'import', s, stamp)
  const scope = o.scope ?? 'review'
  const leaving =
    scope === 'review'
      ? leavingRefs(
          review,
          s,
          units.flatMap((u) => u.refs),
        )
      : []
  const rules = (await w.staging.value<ImportRuleInput[]>('rules')) ?? []
  const left = leftAs(s, [...units.flatMap((u) => u.refs), ...leaving])
  await o.between?.()
  const deps = { ...w.deps, staging: o.staging ?? w.staging }
  const out = await writeCommit(deps, units, { rules, leaving, left }, stamp, scope, {
    maxBatch: o.maxBatch,
  })
  return { review, units, ...out }
}

/** Pavel's expense typed into Revolut EUR at a Berlin wall clock, in Groceries, written before any import. */
async function typed(
  cents: number,
  local: string,
  over: Partial<TransactionCreateInput> = {},
): Promise<UUID> {
  const amount = eur(Math.abs(cents))
  const input: TransactionCreateInput = {
    account_id__from: REVOLUT,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: localMoment(local, BERLIN),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: [{ category_id: GROCERIES, amount__from: amount, amount__to: amount }],
    location_lat: null,
    location_lon: null,
    location_id: null,
    ...over,
  }
  const id = newId()
  await w.transactions.writeBatch([{ op: 'create', id, input }], [], '2026-11-07T20:00:00.000Z')
  return id
}

const count = async (table: string, where = 'deleted_at_utc IS NULL') =>
  (await w.db.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`))[0]!.n
const stagedRefs = async () => (await w.staging.lines()).map((l) => l.ref).sort()
const row = async (id: UUID) =>
  (await w.db.exec<Record<string, unknown>>('SELECT * FROM transactions WHERE id = ?', [id]))[0]
const lineRow = async (id: UUID) =>
  (await w.db.exec<Record<string, unknown>>('SELECT * FROM import_lines WHERE id = ?', [id]))[0]
const logOf = async (id: UUID) => JSON.parse(String((await lineRow(id))!.decision)) as DecisionLog
const balance = async () =>
  (
    await w.db.exec<{ v: number }>('SELECT balance_value AS v FROM accounts WHERE id = ?', [
      REVOLUT,
    ])
  )[0]!.v
const createdBy = (units: { outcome: string; writes: { op: string; id: UUID }[] }[]) =>
  units.filter((u) => u.outcome === 'created').map((u) => u.writes[0]!.id)

describe('undoImport', () => {
  it('undo removes what the import created and gives back what it added', async () => {
    const rewe = await typed(-3120, '2026-11-07T18:30:00.000+01:00', { merchant_id: REWE })
    const before = await row(rewe)
    const startBalance = await balance()
    const adds = csv(0, '2026-11-07 18:30:20', -3120, 'REWE.de')
    const fresh = csv(1, '2026-11-07 20:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [adds, fresh])
    const first = await importAt(IMPORTED)
    expect(first.error).toBeNull()
    expect(first.units.map((u) => u.outcome).sort()).toEqual(['added', 'created'])
    const [created] = createdBy(first.units)
    expect((await w.transactions.findById(rewe))!.description__auto).not.toBeNull()

    const { stagingError } = await undoImport(w.deps, IMPORTED, UNDONE)

    expect(stagingError).toBeNull()
    expect(await w.transactions.findById(created!)).toBeNull()
    expect(await row(created!)).toMatchObject({ deleted_at_utc: UNDONE })
    // The Rewe row is as it was: its time, its source and its empty summary; only the stamp is new.
    expect(await row(rewe)).toEqual({ ...before, updated_at_utc: UNDONE })
    expect((await w.transactions.findById(rewe))!.description__auto).toBeNull()
    expect(await balance()).toBe(startBalance)
    expect(await count('import_lines')).toBe(0)
    expect(await w.staging.lastCommit()).toBeNull()
  })

  it('undo puts the pending rows back', async () => {
    const started = '2026-11-07 18:30:20'
    const pending = csv(0, started, -1478, 'Corner Shop', { state: 'pending', fee: eur(15) })
    await stage(w, csvFile(), [pending])
    const first = await importAt('2026-11-19T10:00:00.000Z')
    const [id] = createdBy(first.units)
    const [pendingLine] = await allLines(w)
    const heldRow = await row(id!)
    const heldLine = await lineRow(pendingLine!.id)

    // The next export: the payment completed at another amount.
    const done = csv(0, started, -1500, 'Corner Shop', { fee: eur(15) })
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [done])
    const next = await importAt(IMPORTED)
    expect(next.review.lines.map((l) => l.group)).toEqual(['completes'])
    expect(await lineRow(pendingLine!.id)).toMatchObject({ state: 'replaced' })
    expect(await w.transactions.findById(id!)).toMatchObject({ amount__from: eur(1515) })

    await undoImport(w.deps, IMPORTED, UNDONE)

    // The transaction has its pending fields again; the pending row is pending, replaced by nothing.
    expect(await row(id!)).toEqual({ ...heldRow, updated_at_utc: UNDONE })
    expect(await lineRow(pendingLine!.id)).toEqual({ ...heldLine, updated_at_utc: UNDONE })
    // The pending row's log is its own: the completion gave it no record, so none is marked undone.
    expect((await logOf(pendingLine!.id)).records.map((r) => r.undone_at)).toEqual([undefined])
    // The completed line is forgotten and staged again.
    expect((await allLines(w)).map((l) => l.id)).toEqual([pendingLine!.id])
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE_2, done)])
  })

  it('undo of two exports staged together, pending and completed, forgets both and stages both', async () => {
    const started = '2026-11-07 18:30:20'
    const held = csv(0, started, -790, 'Corner Shop', { state: 'pending' })
    const done = csv(0, started, -810, 'Corner Shop')
    await stage(w, csvFile(), [held])
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [done])
    const first = await importAt(IMPORTED)
    expect(first.error).toBeNull()
    expect((await allLines(w)).map((l) => l.state).sort()).toEqual(['imported', 'replaced'])

    await undoImport(w.deps, IMPORTED, UNDONE)

    expect(await count('transactions')).toBe(0)
    expect(await count('import_lines')).toBe(0)
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE, held), refOf(CSV_FILE_2, done)].sort())
  })

  it('undo stages the lines again', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
      csv(2, '2026-11-07 12:00:00', -3000, 'Corner Shop'),
    ]
    await stage(w, csvFile(), lines)
    // Pavel ticked the first on purpose and left the last out.
    await w.staging.setChoices([
      { ref: refOf(CSV_FILE, lines[0]!), choice: { ticked: true } },
      { ref: refOf(CSV_FILE, lines[2]!), choice: { ticked: false } },
    ])
    const before = await w.staging.lines()
    await importAt(IMPORTED)
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE, lines[2]!)])
    expect((await w.staging.keptFiles())[0]!.imported_at).toEqual(new Date(IMPORTED))

    await undoImport(w.deps, IMPORTED, UNDONE)

    // The same refs, with the choices they had; the file is only in review again.
    expect(await w.staging.lines()).toEqual(before)
    expect((await w.staging.keptFiles())[0]!.imported_at).toBeNull()
    expect((await w.staging.files()).map((f) => f.id)).toEqual([CSV_FILE])
  })

  it('undo of an Import that also took lines seen before out of the review stages them again', async () => {
    const seen = csv(0, '2026-11-06 10:00:00', -500, 'Corner Shop')
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'earlier.csv', content_hash: 'hash-earlier' }), [
      seen,
    ])
    await importAt('2026-11-19T10:00:00.000Z')
    // A later export lists the same line again, and a new one.
    const fresh = csv(1, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [csv(0, '2026-11-06 10:00:00', -500, 'Corner Shop'), fresh])
    const out = await importAt(IMPORTED)
    expect(out.review.lines.map((l) => l.group)).toEqual(['new', 'seen'])
    expect(await stagedRefs()).toEqual([])

    await undoImport(w.deps, IMPORTED, UNDONE)

    // Both lines are back, and the file is only in review again, as before the Import.
    expect(await stagedRefs()).toEqual([`${CSV_FILE}:0`, `${CSV_FILE}:1`])
    expect((await w.staging.keptFiles()).find((f) => f.id === CSV_FILE)!.imported_at).toBeNull()
    expect((await w.staging.files()).find((f) => f.id === CSV_FILE)!.left_lines).toEqual([])
    expect(await count('import_lines')).toBe(1)
  })

  it('undo takes out of each file the import lines the Import added to its left_lines', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
    ]
    await stage(w, csvFile(), lines)
    await w.staging.setChoices([{ ref: refOf(CSV_FILE, lines[1]!), choice: { ticked: false } }])
    await importAt(IMPORTED)
    const [recorded] = await allLines(w)
    expect((await w.staging.files())[0]!.left_lines).toEqual([recorded!.id])

    await undoImport(w.deps, IMPORTED, UNDONE)

    expect((await w.staging.files())[0]!.left_lines).toEqual([])
  })

  it('undo after the file was removed undoes the import and stages nothing of that file', async () => {
    const a = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    const b = csv(0, '2026-11-07 11:00:00', -2000, 'Hardware')
    await stage(w, csvFile(), [a])
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [b])
    const first = await importAt(IMPORTED)
    expect(createdBy(first.units)).toHaveLength(2)
    await w.staging.removeFile(CSV_FILE)

    const { stagingError } = await undoImport(w.deps, IMPORTED, UNDONE)

    expect(stagingError).toBeNull()
    expect(await count('transactions')).toBe(0)
    expect(await count('import_lines')).toBe(0)
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE_2, b)])
    expect((await w.staging.keptFiles()).map((f) => [f.id, f.imported_at])).toEqual([
      [CSV_FILE_2, null],
    ])
    expect(await w.staging.lastCommit()).toBeNull()
  })

  it('undo keeps the decision log, marked undone', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    await importAt(IMPORTED)
    const [recorded] = await allLines(w)

    await undoImport(w.deps, IMPORTED, UNDONE)

    expect(await lineRow(recorded!.id)).toMatchObject({
      deleted_at_utc: UNDONE,
      updated_at_utc: UNDONE,
    })
    const log = await logOf(recorded!.id)
    expect(log.records.map((r) => [r.at, r.chosen.outcome, r.undone_at])).toEqual([
      [IMPORTED, 'create', UNDONE],
    ])
  })

  it('no undo once a row changed since', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
    ]
    await stage(w, csvFile(), lines)
    const first = await importAt(IMPORTED)
    const [one, two] = createdBy(first.units)
    const last = (await w.staging.lastCommit())!
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBeNull()

    // Pavel edits one of the rows it created.
    await w.transactions.update(one!, { description__user: 'mine' })

    expect(await undoBlockedIn(w.db, summaryOf(last))).toBe(UNDO_BLOCKED)
    await expect(undoImport(w.deps, IMPORTED, UNDONE)).rejects.toThrow(UNDO_BLOCKED)
    expect(await w.transactions.findById(two!)).not.toBeNull()
    expect(await count('import_lines')).toBe(2)
    expect(await stagedRefs()).toEqual([])
    expect(await w.staging.lastCommit()).toEqual(last)
  })

  it('no undo once a row it created was deleted since, restored or not', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    const first = await importAt(IMPORTED)
    const [id] = createdBy(first.units)
    const last = (await w.staging.lastCommit())!
    await w.transactions.softDelete(id!)
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBe(UNDO_BLOCKED)
    await w.transactions.restore(id!)
    // Restored, it carries the restore's stamp: still not as the Import left it.
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBe(UNDO_BLOCKED)
    await expect(undoImport(w.deps, IMPORTED, UNDONE)).rejects.toThrow(UNDO_BLOCKED)
  })

  it('no undo once a sync changed one of its lines, or a row it added to', async () => {
    const rewe = await typed(-3120, '2026-11-07T18:30:00.000+01:00', { merchant_id: REWE })
    const line = csv(0, '2026-11-07 18:30:20', -3120, 'REWE.de')
    await stage(w, csvFile(), [line])
    await importAt(IMPORTED)
    const [recorded] = await allLines(w)
    const last = (await w.staging.lastCommit())!
    expect(last.added.map((a) => a.transaction_id)).toEqual([rewe])
    // Another device's write of the same line wins a sync.
    await w.db.run('UPDATE import_lines SET updated_at_utc = ? WHERE id = ?', [
      '2026-11-20T10:01:00.000Z',
      recorded!.id,
    ])
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBe(UNDO_BLOCKED)
    await w.db.run('UPDATE import_lines SET updated_at_utc = ? WHERE id = ?', [
      IMPORTED,
      recorded!.id,
    ])
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBeNull()
    await w.db.run('UPDATE transactions SET updated_at_utc = ? WHERE id = ?', [
      '2026-11-20T10:01:00.000Z',
      rewe,
    ])
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBe(UNDO_BLOCKED)
  })

  it('importing again after undo revives the same ids', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
    ]
    await stage(w, csvFile(), lines)
    const first = await importAt(IMPORTED)
    const ids = createdBy(first.units).sort()
    const lineIds = (await allLines(w)).map((l) => l.id).sort()
    await undoImport(w.deps, IMPORTED, UNDONE)

    const again = await importAt('2026-11-20T10:10:00.000Z')

    expect(again.error).toBeNull()
    expect(again.units.map((u) => u.writes[0]!.op)).toEqual(['create', 'create'])
    expect(createdBy(again.units).sort()).toEqual(ids)
    expect(
      (await w.transactions.listForImport([REVOLUT], '2000-01-01')).map((t) => t.id).sort(),
    ).toEqual(ids)
    expect((await allLines(w)).map((l) => l.id).sort()).toEqual(lineIds)
    expect((await logOf(lineIds[0]!)).records.map((r) => r.undone_at)).toEqual([UNDONE, undefined])
  })

  it('PILE-08.9 undo of an Import that wrote a purchase later spread takes the spread along, and importing again leaves it deleted', async () => {
    await stage(w, csvFile(), [csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')])
    const first = await importAt(IMPORTED)
    const [created] = createdBy(first.units)
    await w.db.run(
      'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
      ['bgt000000001', 'Home', IMPORTED, IMPORTED],
    )
    const moves = new SqliteBudgetMovesRepository(w.db, () => new Date('2026-11-20T10:02:00.000Z'))
    const input = (spread_of: UUID | null): BudgetMoveInput => ({
      made_on: '2026-11-07',
      from_budget_id: 'bgt000000001' as ShortId,
      from_date: '2026-12-07',
      to_budget_id: 'bgt000000001' as ShortId,
      to_date: '2026-11-07',
      amount: eur(300),
      note: 'Spread: corner shop',
      spread_of,
    })
    const [spreadMove] = await moves.create([input(created!)])
    const [byHand] = await moves.create([input(null)])
    // Spreading writes no transaction row, so the Undo is still offered.
    expect(await undoBlockedIn(w.db, summaryOf((await w.staging.lastCommit())!))).toBeNull()

    await undoImport(w.deps, IMPORTED, UNDONE)

    expect((await moves.list()).map((m) => m.id)).toEqual([byHand!.id])
    expect(
      (
        await w.db.exec('SELECT deleted_at_utc FROM budget_moves WHERE id = ?', [spreadMove!.id])
      )[0],
    ).toEqual({ deleted_at_utc: UNDONE })

    // The same import again revives the purchase, not its spread: a revive is no Undo.
    const again = await importAt('2026-11-20T10:10:00.000Z')
    expect(createdBy(again.units)).toEqual([created])
    expect(await w.transactions.findById(created!)).not.toBeNull()
    expect((await moves.list()).map((m) => m.id)).toEqual([byHand!.id])
  })

  it('PILE-08.9 undo of an Import that deleted a spread pending purchase brings it back with the moves that went with it', async () => {
    const started = '2026-11-07 18:30:20'
    await stage(w, csvFile(), [csv(0, started, -50000, 'Hardware', { state: 'pending' })])
    const [id] = createdBy((await importAt('2026-11-19T10:00:00.000Z')).units)
    await w.db.run(
      'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
      ['bgt000000001', 'Home', IMPORTED, IMPORTED],
    )
    const moves = new SqliteBudgetMovesRepository(w.db, () => new Date('2026-11-19T11:00:00.000Z'))
    const input = (spread_of: UUID | null, to_date: string): BudgetMoveInput => ({
      made_on: '2026-11-07',
      from_budget_id: 'bgt000000001' as ShortId,
      from_date: to_date,
      to_budget_id: 'bgt000000001' as ShortId,
      to_date: '2026-11-07',
      amount: eur(15000),
      note: 'Spread: hardware',
      spread_of,
    })
    const [dec, jan, feb] = await moves.create([
      input(id!, '2026-12-07'),
      input(id!, '2027-01-07'),
      input(id!, '2027-02-07'),
    ])
    const [byHand] = await moves.create([input(null, '2027-03-07')])
    // One move of the spread deleted by hand before the Import.
    await new SqliteBudgetMovesRepository(w.db, () => new Date('2026-11-19T12:00:00.000Z')).remove([
      feb!.id,
    ])
    const moveRow = async (moveId: UUID) =>
      (
        await w.db.exec<{ deleted_at_utc: string | null; updated_at_utc: string }>(
          'SELECT deleted_at_utc, updated_at_utc FROM budget_moves WHERE id = ?',
          [moveId],
        )
      )[0]
    const febBefore = await moveRow(feb!.id)
    const byHandBefore = await moveRow(byHand!.id)

    const reverted = csv(0, started, -50000, 'Hardware', { state: 'reverted' })
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }), [
      reverted,
    ])
    await w.staging.setChoices([
      {
        ref: refOf(CSV_FILE_2, reverted),
        choice: { ticked: true, decision: { kind: 'delete_pending' } },
      },
    ])
    const out = await importAt(IMPORTED)
    expect(out.units.map((u) => u.outcome)).toEqual(['deleted'])
    expect(await w.transactions.findById(id!)).toBeNull()
    expect((await moves.list()).map((m) => m.id)).toEqual([byHand!.id])

    await undoImport(w.deps, IMPORTED, UNDONE)

    expect(await w.transactions.findById(id!)).toMatchObject({ deleted_at_utc: null })
    expect((await moves.list()).map((m) => m.id).sort()).toEqual(
      [dec!.id, jan!.id, byHand!.id].sort(),
    )
    // Stamped by the Undo, so a device that synced the delete takes them back too.
    for (const m of [dec!, jan!]) {
      expect(await moveRow(m.id)).toEqual({ deleted_at_utc: null, updated_at_utc: UNDONE })
    }
    // The move deleted by hand earlier stays deleted, and the one made by hand is untouched.
    expect(await moveRow(feb!.id)).toEqual(febBefore)
    expect(await moveRow(byHand!.id)).toEqual(byHandBefore)
  })

  it('an Undo whose batch throws undoes nothing', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
    ]
    await stage(w, csvFile(), lines)
    const first = await importAt(IMPORTED)
    const ids = createdBy(first.units)
    // The record names a transaction this database never held (its database replaced, say).
    const stranger = asUuid('0194ffff-0000-7000-8000-000000000001')
    const last = (await w.staging.lastCommit())!
    const tampered = { ...last, created: [...last.created, stranger] }
    await w.staging.transaction((tx) => w.staging.setLastCommitIn(tx, tampered))

    await expect(undoImport(w.deps, IMPORTED, UNDONE)).rejects.toThrow(
      `Transaction ${stranger} not found`,
    )

    for (const id of ids)
      expect(await row(id)).toMatchObject({ deleted_at_utc: null, updated_at_utc: IMPORTED })
    expect(await count('import_lines')).toBe(2)
    expect(await stagedRefs()).toEqual([])
    expect(await w.staging.lastCommit()).toEqual(tampered)
  })

  it('a record naming a deleted row or an import line this database never held undoes nothing', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    const first = await importAt(IMPORTED)
    const [id] = createdBy(first.units)
    const last = (await w.staging.lastCommit())!
    const stranger = asUuid('0194ffff-0000-7000-8000-000000000002')
    const input = (await w.transactions.findById(id!))!
    const { id: _i, created_at_utc: _c, updated_at_utc: _u, deleted_at_utc: _d, ...fields } = input
    await w.staging.transaction((tx) =>
      w.staging.setLastCommitIn(tx, {
        ...last,
        deleted: [{ transaction_id: stranger, input: fields }],
      }),
    )
    // Brought back, it would be a row made up from the record: it is refused instead.
    await expect(undoImport(w.deps, IMPORTED, UNDONE)).rejects.toThrow(
      `Transaction ${stranger} not found`,
    )
    expect(await row(stranger)).toBeUndefined()

    await w.staging.transaction((tx) =>
      w.staging.setLastCommitIn(tx, { ...last, recorded: [...last.recorded, stranger] }),
    )
    await expect(undoImport(w.deps, IMPORTED, UNDONE)).rejects.toThrow(
      `Import line ${stranger} not found`,
    )
    expect(await row(id!)).toMatchObject({ deleted_at_utc: null, updated_at_utc: IMPORTED })
  })

  it('undo after a refused later batch takes back only the batches written, and nothing of the Import before', async () => {
    // An earlier Import, kept.
    const earlier = csv(0, '2026-11-06 10:00:00', -500, 'Corner Shop')
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'earlier.csv', content_hash: 'hash-earlier' }), [
      earlier,
    ])
    const kept = await importAt('2026-11-19T10:00:00.000Z')
    const [keptId] = createdBy(kept.units)

    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
      csv(2, '2026-11-07 12:00:00', -3000, 'Corner Shop'),
    ]
    await stage(w, csvFile(), lines)
    // The second batch names a category deleted after the review: it is refused.
    const out = await importAt(IMPORTED, {
      maxBatch: 1,
      between: () => w.tags.softDelete(HOUSEHOLD),
    })
    expect(out.error).not.toBeNull()
    expect(out.written).toHaveLength(1)
    const [firstId] = createdBy(out.written)

    await undoImport(w.deps, IMPORTED, UNDONE)

    expect(await w.transactions.findById(firstId!)).toBeNull()
    expect(await w.transactions.findById(keptId!)).not.toBeNull()
    expect((await allLines(w)).map((l) => l.transaction_id)).toEqual([keptId])
    expect(await stagedRefs()).toEqual(lines.map((l) => refOf(CSV_FILE, l)).sort())
    // The earlier Import's file keeps its marker.
    expect((await w.staging.keptFiles()).find((f) => f.id === CSV_FILE_2)!.imported_at).toEqual(
      new Date('2026-11-19T10:00:00.000Z'),
    )
  })

  it('undo of an Import written in several batches takes back every batch', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
      csv(2, '2026-11-07 12:00:00', -3000, 'Corner Shop'),
    ]
    await stage(w, csvFile(), lines)
    const out = await importAt(IMPORTED, { maxBatch: 1 })
    expect(out.error).toBeNull()
    // Each batch added its own part of the record, and its summary.
    expect(
      (
        await w.stagingDb.exec<{ key: string }>('SELECT key FROM import_staged_values ORDER BY key')
      ).map((r) => r.key),
    ).toEqual([
      'last_commit',
      'last_commit#2',
      'last_commit#3',
      'last_commit~1',
      'last_commit~2',
      'last_commit~3',
    ])
    expect((await w.staging.lastCommit())!.files).toEqual([{ id: CSV_FILE, imported_at: null }])

    await undoImport(w.deps, IMPORTED, UNDONE)

    expect(await count('transactions')).toBe(0)
    expect(await count('import_lines')).toBe(0)
    expect(await stagedRefs()).toEqual(lines.map((l) => refOf(CSV_FILE, l)).sort())
    expect((await w.staging.keptFiles())[0]!.imported_at).toBeNull()
    expect(await w.stagingDb.exec('SELECT key FROM import_staged_values')).toEqual([])
  })

  it('undo after Save now takes back its one line and leaves the rest of the review', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
    ]
    await stage(w, csvFile(), lines)
    const one = refOf(CSV_FILE, lines[0]!)
    const saved = await importAt(IMPORTED, { refsOf: () => [one], scope: 'lines' })
    expect(saved.error).toBeNull()
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE, lines[1]!)])

    await undoImport(w.deps, IMPORTED, UNDONE)

    expect(await count('transactions')).toBe(0)
    expect(await count('import_lines')).toBe(0)
    expect(await stagedRefs()).toEqual(lines.map((l) => refOf(CSV_FILE, l)).sort())
    expect((await w.staging.keptFiles())[0]!.imported_at).toBeNull()
  })

  it('a second Undo finds nothing to undo and writes nothing', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    await importAt(IMPORTED)
    await undoImport(w.deps, IMPORTED, UNDONE)
    const before = await w.db.exec('SELECT * FROM transactions')

    await expect(undoImport(w.deps, IMPORTED, '2026-11-20T10:06:00.000Z')).rejects.toThrow(
      'There is no import to undo.',
    )

    expect(await w.db.exec('SELECT * FROM transactions')).toEqual(before)
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE, line)])
  })

  it('undo of an accepted revert brings its transaction back, its tags followed through merges made since', async () => {
    const started = '2026-11-07 18:30:20'
    const pending = csv(0, started, -790, 'Hardware', { state: 'pending' })
    await stage(w, csvFile(), [pending])
    const first = await importAt('2026-11-19T10:00:00.000Z')
    const [id] = createdBy(first.units)
    const [pendingLine] = await allLines(w)
    const held = await row(id!)
    expect(held).toMatchObject({ categories: expect.stringContaining(HOUSEHOLD) })

    const reverted = csv(0, started, -790, 'Hardware', { state: 'reverted' })
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }), [
      reverted,
    ])
    const ref = refOf(CSV_FILE_2, reverted)
    await w.staging.setChoices([
      { ref, choice: { ticked: true, decision: { kind: 'delete_pending' } } },
    ])
    const out = await importAt(IMPORTED)
    expect(out.units.map((u) => u.outcome)).toEqual(['deleted'])
    expect(await w.transactions.findById(id!)).toBeNull()

    // A sync brings another device's merge of Household into Groceries: references follow, unstamped.
    await mergedBySync(HOUSEHOLD, GROCERIES)

    const { stagingError } = await undoImport(w.deps, IMPORTED, UNDONE)

    expect(stagingError).toBeNull()
    const back = await w.transactions.findById(id!)
    expect(back).toMatchObject({ amount__from: eur(790), deleted_at_utc: null })
    expect(back!.categories.map((c) => c.category_id)).toEqual([GROCERIES])
    expect(await lineRow(pendingLine!.id)).toMatchObject({
      state: 'pending',
      replaced_by: null,
      deleted_at_utc: null,
    })
    expect((await allLines(w)).map((l) => l.id)).toEqual([pendingLine!.id])
    expect(await stagedRefs()).toEqual([ref])
    expect((await w.staging.lines())[0]!.choice).toEqual({
      ticked: true,
      decision: { kind: 'delete_pending' },
    })
  })

  it('no undo once a row the Import deleted came back since', async () => {
    const started = '2026-11-07 18:30:20'
    await stage(w, csvFile(), [csv(0, started, -790, 'Hardware', { state: 'pending' })])
    const [id] = createdBy((await importAt('2026-11-19T10:00:00.000Z')).units)
    const reverted = csv(0, started, -790, 'Hardware', { state: 'reverted' })
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'later.csv', content_hash: 'hash-later' }), [
      reverted,
    ])
    await w.staging.setChoices([
      {
        ref: refOf(CSV_FILE_2, reverted),
        choice: { ticked: true, decision: { kind: 'delete_pending' } },
      },
    ])
    await importAt(IMPORTED)
    const last = (await w.staging.lastCommit())!
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBeNull()

    // Pavel brings the deleted row back himself.
    await w.transactions.restore(id!)

    expect(await undoBlockedIn(w.db, summaryOf(last))).toBe(UNDO_BLOCKED)
    await expect(undoImport(w.deps, IMPORTED, UNDONE)).rejects.toThrow(UNDO_BLOCKED)
  })

  it("a restored line's kept edit names its tags through merges made since", async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    const s = await snapshotOf(w)
    const proposal = buildReview(s).lines[0]!.proposal
    if (proposal?.action !== 'create') throw new Error('expected a new transaction')
    const input = {
      ...proposal.input,
      categories: [{ category_id: HOUSEHOLD, amount__from: eur(1000), amount__to: eur(1000) }],
    }
    const ref = refOf(CSV_FILE, line)
    await w.staging.setChoices([{ ref, choice: { ticked: true, edit: { input, newTags: [] } } }])
    const first = await importAt(IMPORTED)
    const [id] = createdBy(first.units)
    expect((await w.transactions.findById(id!))!.categories.map((c) => c.category_id)).toEqual([
      HOUSEHOLD,
    ])

    await mergedBySync(HOUSEHOLD, GROCERIES)
    await undoImport(w.deps, IMPORTED, UNDONE)

    const [restored] = await w.staging.lines()
    expect(restored!.choice!.edit!.input.categories).toEqual([
      { category_id: GROCERIES, amount__from: eur(1000), amount__to: eur(1000) },
    ])
  })
})

/** What a sync brings when another device merged `from` into `to`: the tag merged, references moved without a stamp. */
async function mergedBySync(from: ShortId, to: ShortId): Promise<void> {
  await w.db.transaction(async (tx) => {
    await tx.run(
      'UPDATE tags SET merged_into_id = ?, deleted_at_utc = ?, updated_at_utc = ? WHERE id = ?',
      [to, '2026-11-20T10:02:00.000Z', '2026-11-20T10:02:00.000Z', from],
    )
    await redirectTagReferences(tx, from, to, { bump: false })
  })
}

describe('undoImport: one Import, by its stamp', () => {
  const EARLIER = '2026-11-19T10:00:00.000Z'
  /** The staging repository with its `n`th call of `method` throwing (1 = the first). */
  function failing<K extends 'removeLinesIn' | 'setLastCommitIn'>(
    method: K,
    n: number,
  ): World['staging'] {
    const flaky = Object.create(w.staging) as World['staging']
    let calls = 0
    const real = w.staging[method].bind(w.staging) as (...args: unknown[]) => Promise<unknown>
    ;(flaky as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
      calls += 1
      if (calls === n) throw new Error('quota exceeded')
      return real(...args)
    }
    return flaky
  }

  it('an Import whose first staging step fails ends the Undo of the one before, and is not undone itself', async () => {
    const a = csv(0, '2026-11-06 10:00:00', -500, 'Corner Shop')
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'earlier.csv', content_hash: 'hash-earlier' }), [
      a,
    ])
    const [aId] = createdBy((await importAt(EARLIER)).units)
    const b = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [b])

    const out = await importAt(IMPORTED, { staging: failing('removeLinesIn', 1) })
    expect(out.error?.message).toBe('quota exceeded')
    const [bId] = createdBy(out.written)

    // The record is B's, marked incomplete: A's is gone, and B is never undone in part.
    const last = (await w.staging.lastCommit())!
    expect([last.stamp, last.incomplete]).toEqual([IMPORTED, true])
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBe(UNDO_INCOMPLETE)
    await expect(undoImport(w.deps, EARLIER, UNDONE)).rejects.toThrow(UNDO_SUPERSEDED)
    await expect(undoImport(w.deps, IMPORTED, UNDONE)).rejects.toThrow(UNDO_INCOMPLETE)
    // Nothing of A, nor of B, was taken back.
    expect(await row(aId!)).toMatchObject({ deleted_at_utc: null, updated_at_utc: EARLIER })
    expect(await row(bId!)).toMatchObject({ deleted_at_utc: null, updated_at_utc: IMPORTED })
    expect(await count('import_lines')).toBe(2)
  })

  it("a later batch's failed staging step marks the record incomplete", async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -2000, 'Hardware'),
    ]
    await stage(w, csvFile(), lines)
    const out = await importAt(IMPORTED, { maxBatch: 1, staging: failing('removeLinesIn', 2) })
    expect(out.error?.message).toBe('quota exceeded')
    expect(out.written).toHaveLength(2)
    const last = (await w.staging.lastCommit())!
    expect(last.created).toHaveLength(1)
    expect(last.incomplete).toBe(true)
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBe(UNDO_INCOMPLETE)
    expect((await w.staging.lastCommitSummary())!.incomplete).toBe(true)
    await expect(undoImport(w.deps, IMPORTED, UNDONE)).rejects.toThrow(UNDO_INCOMPLETE)
    expect(await count('transactions')).toBe(2)
  })

  it("an Import whose first batch is refused in the app's database leaves the Import before undoable", async () => {
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'earlier.csv', content_hash: 'hash-earlier' }), [
      csv(0, '2026-11-06 10:00:00', -500, 'Corner Shop'),
    ])
    const [aId] = createdBy((await importAt(EARLIER)).units)
    const before = await w.staging.lastCommit()
    await stage(w, csvFile(), [csv(0, '2026-11-07 10:00:00', -2000, 'Hardware')])
    // Its one batch names a category deleted after the review: refused, nothing written.
    const out = await importAt(IMPORTED, { between: () => w.tags.softDelete(HOUSEHOLD) })
    expect(out.error).not.toBeNull()
    expect(out.written).toEqual([])

    expect(await w.staging.lastCommit()).toEqual(before)
    await undoImport(w.deps, EARLIER, UNDONE)
    expect(await w.transactions.findById(aId!)).toBeNull()
  })

  it("when both of a first batch's staging writes fail, the record before stays, and Undo by its stamp takes back exactly that Import", async () => {
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'earlier.csv', content_hash: 'hash-earlier' }), [
      csv(0, '2026-11-06 10:00:00', -500, 'Corner Shop'),
    ])
    const [aId] = createdBy((await importAt(EARLIER)).units)
    const b = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [b])
    const down = Object.create(w.staging) as World['staging']
    down.transaction = async () => {
      throw new Error('quota exceeded')
    }

    const out = await importAt(IMPORTED, { staging: down })
    expect(out.error?.message).toBe('quota exceeded')
    const [bId] = createdBy(out.written)

    expect((await w.staging.lastCommit())!.stamp).toBe(EARLIER)
    await undoImport(w.deps, EARLIER, UNDONE)
    expect(await w.transactions.findById(aId!)).toBeNull()
    expect(await row(bId!)).toMatchObject({ deleted_at_utc: null, updated_at_utc: IMPORTED })
    // B's line is recorded and still staged, as a failed staging step leaves it; A's is staged again.
    expect(await stagedRefs()).toEqual([refOf(CSV_FILE, b), `${CSV_FILE_2}:0`].sort())
  })

  it('an Import another went in after is refused, and nothing is written', async () => {
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'earlier.csv', content_hash: 'hash-earlier' }), [
      csv(0, '2026-11-06 10:00:00', -500, 'Corner Shop'),
    ])
    const [aId] = createdBy((await importAt(EARLIER)).units)
    await stage(w, csvFile(), [csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')])
    await importAt(IMPORTED)
    const before = await w.db.exec('SELECT * FROM transactions ORDER BY id')

    await expect(undoImport(w.deps, EARLIER, UNDONE)).rejects.toThrow(UNDO_SUPERSEDED)

    expect(await w.db.exec('SELECT * FROM transactions ORDER BY id')).toEqual(before)
    expect(await row(aId!)).toMatchObject({ deleted_at_utc: null })
    expect((await w.staging.lastCommit())!.stamp).toBe(IMPORTED)
  })

  it("Undo's staging step leaves a record written since by another tab alone", async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(w, csvFile(), [line])
    await importAt(IMPORTED)
    const other = {
      ...(await w.staging.lastCommit())!,
      stamp: '2026-11-20T10:03:00.000Z',
      lines: [],
      files: [],
    }
    // Between Undo's write to the app's database and its staging step, another tab's Import keeps its record.
    const racing = Object.create(w.staging) as World['staging']
    racing.transaction = async (fn) => {
      await w.staging.transaction((tx) => w.staging.setLastCommitIn(tx, other))
      return w.staging.transaction(fn)
    }

    const { stagingError } = await undoImport({ ...w.deps, staging: racing }, IMPORTED, UNDONE)

    expect(stagingError).toBeNull()
    expect(await count('transactions')).toBe(0)
    expect(await w.staging.lastCommit()).toEqual(other)
    expect(await stagedRefs()).toEqual([])
  })
})
