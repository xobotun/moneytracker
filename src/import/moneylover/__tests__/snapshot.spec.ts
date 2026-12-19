import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Database } from '@/db/Database'
import { asShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import { ImportLinesRepository, type ImportLineWrite } from '@/db/repositories/ImportLinesRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { newMigratedDb, seedAccount } from '@/sync/__tests__/helpers'
import { dayIn, otherZone } from '@/test-utils/zones'
import { readMoneyLoverSnapshot, type MoneyLoverReads } from '../snapshot'
import { MONEYLOVER_SOURCE } from '../types'
import { mlFile, mlLine, mlRecorded, mlStaged, ML_FILE } from './mlFixtures'
import { ML_ACCOUNTS } from './mlWorld'

// The reads of the MoneyLover slice (Task 14). Every value is made up.

const AT = '2026-01-01T00:00:00.000Z'
const MAIN = ML_ACCOUNTS.main.id
const WALLET = ML_ACCOUNTS.wallet.id
const YEN = asShortId('mlAcctYen001')
const accounts = [ML_ACCOUNTS.main, ML_ACCOUNTS.wallet]

const rid = (n: number): UUID => asUuid(`0195c000-0000-7000-8000-${String(n).padStart(12, '0')}`)

describe('readMoneyLoverSnapshot', () => {
  let db: Database
  let reads: MoneyLoverReads
  let lines: ImportLinesRepository

  beforeEach(async () => {
    db = await newMigratedDb()
    lines = new ImportLinesRepository(db)
    reads = { importLines: lines, transactions: new TransactionsRepository(db) }
    for (const a of [MAIN, WALLET]) {
      await seedAccount(db, { id: a, name: a, created: AT, updated: AT })
      await db.run("UPDATE accounts SET balance_currency = 'EUR' WHERE id = ?", [a])
    }
    await seedAccount(db, { id: YEN, name: YEN, created: AT, updated: AT })
    await db.run("UPDATE accounts SET balance_currency = 'JPY' WHERE id = ?", [YEN])
  })
  afterEach(async () => {
    await db.close()
  })

  /** A live row of `account` at 12:00 Berlin on `day`. */
  async function row(n: number, account: string, day: string, deleted = false): Promise<UUID> {
    const id = rid(n)
    await db.run(
      `INSERT INTO transactions
         (id, account_id__from, account_id__to,
          amount_value__from, amount_scale__from, amount_currency__from,
          amount_value__to, amount_scale__to, amount_currency__to,
          transaction_at_local, transaction_at_zone, tags, created_at_utc, updated_at_utc, deleted_at_utc)
       VALUES (?, ?, NULL, 100, 2, 'EUR', 100, 2, 'EUR', ?, 'Europe/Berlin', '[]', ?, ?, ?)`,
      [id, account, `${day}T12:00:00.000+01:00`, AT, AT, deleted ? AT : null],
    )
    return id
  }

  const record = (rows: Partial<ImportLineWrite>[]) =>
    db.transaction((tx) =>
      lines.recordIn(
        tx,
        rows.map((r, i) => {
          const base = mlRecorded({ id: rid(900 + i), account: MAIN })
          return {
            ...base,
            decision: [],
            ...r,
          } as ImportLineWrite
        }),
        AT,
      ),
    )

  const input = (days: string[], currency = 'EUR') => ({
    files: [mlFile()],
    lines: days.map((d, i) =>
      mlStaged(
        ML_FILE,
        mlLine({
          position: i + 1,
          date: d,
          currency,
          amount: { value: -100, scale: 2, currency },
        }),
      ),
    ),
    missingChoices: new Map(),
    accounts,
    homeZone: 'Europe/Berlin',
  })

  it('MLOVER-07.1 statementDays holds each account\'s newest statement day in the home zone', async () => {
    const { zone } = otherZone(new Date('2026-11-10T21:30:00.000Z'))
    const tx1 = await row(1, MAIN, '2026-11-10')
    await record([
      { id: rid(1001), source: 'revolut-csv', account_id: MAIN, line_key: 'a', transaction_id: tx1, line_at_utc: new Date('2026-11-08T10:00:00.000Z') },
      { id: rid(1002), source: 'revolut-csv', account_id: MAIN, line_key: 'b', transaction_id: tx1, line_at_utc: new Date('2026-11-10T21:30:00.000Z') },
      { id: rid(1003), source: 'revolut-csv', account_id: WALLET, line_key: 'c', transaction_id: null, state: 'skipped', line_at_utc: new Date('2026-11-05T12:00:00.000Z') },
      // a MoneyLover line is no statement line
      { id: rid(1004), source: MONEYLOVER_SOURCE, account_id: WALLET, line_key: 'd', transaction_id: null, state: 'skipped', line_at_utc: new Date('2026-11-30T12:00:00.000Z') },
    ])

    const slice = await readMoneyLoverSnapshot(reads, { ...input(['2026-11-10']), homeZone: zone })

    expect(slice.statementDays.get(MAIN)).toBe(dayIn(zone, new Date('2026-11-10T21:30:00.000Z')))
    expect(slice.statementDays.get(WALLET)).toBe(dayIn(zone, new Date('2026-11-05T12:00:00.000Z')))
    expect(slice.homeZone).toBe(zone)
  })

  it('MLOVER-04.4 recorded lines name rows outside the window, and those rows are read', async () => {
    const early = await row(1, MAIN, '2026-03-01') // far before the export's first day
    const covered = await row(2, MAIN, '2026-03-02')
    const gone = await row(3, MAIN, '2026-03-03', true) // deleted: skipped
    const unnamed = await row(4, MAIN, '2026-03-04') // outside, named by no line
    const inside = await row(5, MAIN, '2026-11-10')
    const after = await row(6, WALLET, '2027-02-01') // no upper bound
    const edge = await row(7, MAIN, '2026-11-07') // first day − 3
    const tooEarly = await row(8, MAIN, '2026-11-06') // first day − 4
    const otherCurrency = await row(9, YEN, '2026-11-10')
    await record([
      { id: rid(1001), transaction_id: early, written: { covers: [{ transaction_id: covered, leg: MAIN, written: {} }] } },
      { id: rid(1002), line_key: 'k2', transaction_id: gone },
    ])

    const slice = await readMoneyLoverSnapshot(reads, input(['2026-11-10', '2026-11-12']))
    const ids = new Set(slice.rows.map((r) => r.id))

    expect([...ids].sort()).toEqual([early, covered, inside, after, edge].sort())
    for (const out of [gone, unnamed, tooEarly, otherCurrency]) expect(ids.has(out)).toBe(false)
    expect(slice.recorded.map((r) => r.id).sort()).toEqual([rid(1001), rid(1002)].sort())
    expect(slice.rows.length).toBe(ids.size)
  })

  it('MLOVER-03.6 statementLines leaves MoneyLover lines out', async () => {
    const held = await row(1, MAIN, '2026-11-10')
    const free = await row(2, MAIN, '2026-11-11')
    await record([
      { id: rid(1001), line_key: 'a', source: 'revolut-csv', transaction_id: held },
      { id: rid(1002), line_key: 'b', source: MONEYLOVER_SOURCE, transaction_id: held },
      { id: rid(1003), line_key: 'c', source: MONEYLOVER_SOURCE, transaction_id: free },
    ])

    const slice = await readMoneyLoverSnapshot(reads, input(['2026-11-10']))

    expect(slice.statementLines.get(held)?.map((l) => l.id)).toEqual([rid(1001)])
    expect(slice.statementLines.has(free)).toBe(false)
    expect(slice.recorded.length).toBe(2)
  })

  it('MLOVER-04.4 an archived account\'s rows are read, a deleted account\'s are not', async () => {
    const archived = { ...ML_ACCOUNTS.wallet, archived_at_utc: new Date(AT) }
    const deleted = { ...ML_ACCOUNTS.main, deleted_at_utc: new Date(AT) }
    const w = await row(1, WALLET, '2026-11-10')
    const m = await row(2, MAIN, '2026-11-10')

    const slice = await readMoneyLoverSnapshot(reads, { ...input(['2026-11-10']), accounts: [deleted, archived] })

    expect(slice.rows.map((r) => r.id)).toEqual([w])
    expect(slice.rows.some((r) => r.id === m)).toBe(false)
  })

  it('MLOVER-04.4 an export in another currency reads the rows of the accounts in that currency only', async () => {
    const yen = await row(1, YEN, '2026-11-10')
    const eurRow = await row(2, MAIN, '2026-11-10')
    const yenAccount = { ...ML_ACCOUNTS.main, id: YEN, balance: { ...ML_ACCOUNTS.main.balance, currency: 'JPY' } }

    const slice = await readMoneyLoverSnapshot(reads, {
      ...input(['2026-11-10'], 'JPY'),
      accounts: [ML_ACCOUNTS.main, yenAccount],
    })

    expect(slice.rows.map((r) => r.id)).toEqual([yen])
    expect(slice.rows.some((r) => r.id === eurRow)).toBe(false)
  })
})
