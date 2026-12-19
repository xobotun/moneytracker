import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { newMigratedDb, seedAccount, seedTransaction } from '@/sync/__tests__/helpers'
import type { Database } from '../../Database'
import { asShortId } from '../../shortId'
import { asUuid } from '../../uuid'
import { ImportLinesRepository, type ImportLineWrite } from '../ImportLinesRepository'

const AT = '2026-01-01T00:00:00.000Z'
const STAMP = '2026-11-29T10:00:00.000Z'
const A = asShortId('accA00000001')

function write(id: string, source: ImportLineWrite['source'], tx: string): ImportLineWrite {
  return {
    id: asUuid(id),
    source,
    account_id: A,
    line_key: id,
    occurrence: 1,
    line_at_utc: new Date('2026-01-02T10:00:00.000Z'),
    state: 'imported',
    replaced_by: null,
    transaction_id: asUuid(tx),
    text_match: 'rewe',
    kind: 'card_payment',
    raw: {},
    written: null,
    decision: [
      {
        at: STAMP,
        proposed: { outcome: 'create', reason: null, candidates: [], guesses: [] },
        chosen: { outcome: 'create', transaction_id: null, by: 'app' },
      },
    ],
  }
}

describe('ImportLinesRepository.examples and MoneyLover lines', () => {
  let db: Database
  let repo: ImportLinesRepository
  beforeEach(async () => {
    db = await newMigratedDb()
    repo = new ImportLinesRepository(db)
    await seedAccount(db, { id: A, name: 'A', created: AT, updated: AT })
    for (const id of ['tx-1', 'tx-2'])
      await seedTransaction(db, { id: asUuid(id), accountFrom: A, created: AT, updated: AT })
  })
  afterEach(async () => {
    await db.close()
  })

  it('MLOVER-06.2 a MoneyLover line with the bank text is no example; a bank line is', async () => {
    await db.transaction((tx) =>
      repo.recordIn(
        tx,
        [write('l-bank', 'revolut-csv', 'tx-1'), write('l-ml', 'moneylover-csv', 'tx-2')],
        STAMP,
      ),
    )
    const found = await repo.examples(['rewe'])
    expect(found.map((e) => e.line.id)).toEqual(['l-bank'])
  })
})
