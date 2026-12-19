import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { newMigratedDb, seedAccount, seedTransaction } from '@/sync/__tests__/helpers'
import type { Database } from '../../Database'
import { asShortId } from '../../shortId'
import { asUuid } from '../../uuid'
import { ImportLinesRepository, type ImportLineWrite } from '../ImportLinesRepository'

const AT = '2026-01-01T00:00:00.000Z'
const STAMP = '2026-11-29T10:00:00.000Z'
const TOMB = '2026-12-01T10:00:00.000Z'
const A = asShortId('accA00000001')
const B = asShortId('accB00000001')
const TX1 = asUuid('tx-1')

const decision = (at: string) => ({
  at,
  proposed: { outcome: 'create' as const, reason: null, candidates: [], guesses: [] },
  chosen: { outcome: 'create' as const, transaction_id: null, by: 'app' as const },
})

function write(id: string, over: Partial<ImportLineWrite> = {}): ImportLineWrite {
  return {
    id: asUuid(id),
    source: 'revolut-csv',
    account_id: A,
    line_key: id,
    occurrence: 1,
    line_at_utc: new Date('2026-01-02T10:00:00.000Z'),
    state: 'imported',
    replaced_by: null,
    transaction_id: TX1,
    text_match: 'x',
    kind: 'card_payment',
    raw: {},
    written: null,
    decision: [decision(STAMP)],
    ...over,
  }
}

describe('ImportLinesRepository, the MoneyLover reads and the tombstone', () => {
  let db: Database
  let repo: ImportLinesRepository
  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new ImportLinesRepository(db)
    for (const id of [A, B]) await seedAccount(db, { id, name: id, created: AT, updated: AT })
    await seedTransaction(db, { id: TX1, accountFrom: A, created: AT, updated: AT })
  })
  afterEach(async () => {
    await db.close()
  })
  const record = (rows: ImportLineWrite[]) => db.transaction((tx) => repo.recordIn(tx, rows, STAMP))

  it("ofSource gives a source's live lines only, by moment then id", async () => {
    await record([
      write('l-c', { source: 'moneylover', line_at_utc: new Date('2026-01-03T00:00:00.000Z') }),
      write('l-b', { source: 'moneylover', line_at_utc: new Date('2026-01-02T00:00:00.000Z') }),
      write('l-a', { source: 'moneylover', line_at_utc: new Date('2026-01-02T00:00:00.000Z') }),
      write('l-gone', { source: 'moneylover' }),
      write('l-other'),
    ])
    await db.transaction((tx) => repo.tombstoneIn(tx, [asUuid('l-gone')], TOMB))
    expect((await repo.ofSource('moneylover')).map((l) => l.id)).toEqual(['l-a', 'l-b', 'l-c'])
  })

  it('newestStatementLines leaves out MoneyLover lines and deleted lines', async () => {
    await record([
      write('s1', { line_at_utc: new Date('2026-01-05T00:00:00.000Z') }),
      write('s2', { line_at_utc: new Date('2026-01-09T00:00:00.000Z') }),
      write('ml', { source: 'moneylover', line_at_utc: new Date('2026-02-01T00:00:00.000Z') }),
      write('b1', { account_id: B, source: 'moneylover' }),
    ])
    await db.transaction((tx) => repo.tombstoneIn(tx, [asUuid('s2')], TOMB))
    const newest = await repo.newestStatementLines()
    expect(newest).toEqual(new Map([[A, new Date('2026-01-05T00:00:00.000Z')]]))
  })

  it('tombstoneIn stamps a live line deleted, leaves its log alone and skips deleted lines', async () => {
    await record([write('t1'), write('t2')])
    const before = (
      await db.exec<{ decision: string }>('SELECT decision FROM import_lines WHERE id = ?', ['t1'])
    )[0]!
    await db.transaction((tx) => repo.tombstoneIn(tx, [asUuid('t1')], TOMB))
    await db.transaction((tx) => repo.tombstoneIn(tx, [asUuid('t1')], '2027-01-01T00:00:00.000Z'))
    const row = (
      await db.exec<Record<string, string>>('SELECT * FROM import_lines WHERE id = ?', ['t1'])
    )[0]!
    expect(row).toMatchObject({
      deleted_at_utc: TOMB,
      updated_at_utc: TOMB,
      decision: before.decision,
    })
    const other = (
      await db.exec<Record<string, unknown>>('SELECT * FROM import_lines WHERE id = ?', ['t2'])
    )[0]!
    expect(other.deleted_at_utc).toBeNull()
  })
})
