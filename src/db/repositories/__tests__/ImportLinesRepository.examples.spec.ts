import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { newMigratedDb, seedAccount, seedTag, seedTransaction } from '@/sync/__tests__/helpers'
import type { Database } from '../../Database'
import { asShortId } from '../../shortId'
import { asUuid } from '../../uuid'
import { ImportLinesRepository, type ImportLineWrite } from '../ImportLinesRepository'
import { TransactionsRepository } from '../TransactionsRepository'

const AT = '2026-01-01T00:00:00.000Z'
const STAMP = '2026-11-29T10:00:00.000Z'
const A = asShortId('accA00000001')

function write(
  id: string,
  source: ImportLineWrite['source'],
  tx: string,
  over: Partial<ImportLineWrite> = {},
): ImportLineWrite {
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
    ...over,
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

  it('MLOVER-06.2 a MoneyLover line is no example by the merchant of its row either', async () => {
    await seedTag(db, {
      id: 'lidl00000001',
      name: 'Lidl',
      kind: 'merchant',
      created: AT,
      updated: AT,
    })
    await db.run(
      `UPDATE transactions SET merchant_id = 'lidl00000001' WHERE id IN ('tx-1', 'tx-2')`,
    )
    await db.transaction((tx) =>
      repo.recordIn(
        tx,
        [
          write('l-bank', 'revolut-csv', 'tx-1', { text_match: 'other' }),
          write('l-ml', 'moneylover-csv', 'tx-2', { text_match: 'other2' }),
        ],
        STAMP,
      ),
    )
    const found = await repo.examples([], [asShortId('lidl00000001')])
    expect(found.map((e) => e.line.id)).toEqual(['l-bank'])
  })

  it('MLOVER-07.5 newestPerAccount lists an account with only MoneyLover lines, its source and moment', async () => {
    await db.transaction((tx) =>
      repo.recordIn(tx, [write('l-ml', 'moneylover-csv', 'tx-2')], STAMP),
    )
    expect(await repo.newestPerAccount()).toEqual([
      {
        account_id: A,
        sources: ['moneylover-csv'],
        line_at: new Date('2026-01-02T10:00:00.000Z'),
      },
    ])
  })

  it('STMT-09.6 newestPerAccount of an account with statement lines reads those only: a newer MoneyLover line moves neither its "up to" nor its sources', async () => {
    await db.transaction((tx) =>
      repo.recordIn(
        tx,
        [
          write('l-bank', 'revolut-csv', 'tx-1'),
          write('l-ml', 'moneylover-csv', 'tx-2', {
            line_at_utc: new Date('2026-01-20T12:00:00.000Z'),
          }),
        ],
        STAMP,
      ),
    )
    const [bank] = await repo.newestPerAccount()
    expect(bank).toEqual({
      account_id: A,
      sources: ['revolut-csv'],
      line_at: new Date('2026-01-02T10:00:00.000Z'),
    })
  })

  it('MLOVER-06.2 claimedTransactionIds: a MoneyLover line claims no row, a statement line does', async () => {
    await db.transaction((tx) =>
      repo.recordIn(
        tx,
        [write('l-bank', 'revolut-csv', 'tx-1'), write('l-ml', 'moneylover-csv', 'tx-2')],
        STAMP,
      ),
    )
    const claimed = await repo.claimedTransactionIds([A])
    expect([...claimed.get(A)!]).toEqual(['tx-1'])
  })

  it('MLOVER-07.5 a row a MoneyLover Import wrote shows under its stamp ("From the import of …")', async () => {
    const stamp = '2026-11-29T10:00:00.000Z'
    await db.transaction((tx) =>
      repo.recordIn(tx, [write('l-ml', 'moneylover-csv', 'tx-2')], stamp),
    )
    const rows = await new TransactionsRepository(db).listPage({
      filter: { importedAt: stamp },
      order: 'effective',
      before: null,
      limit: 50,
    })
    expect(rows.map((r) => r.transaction.id)).toEqual(['tx-2'])
  })
})
