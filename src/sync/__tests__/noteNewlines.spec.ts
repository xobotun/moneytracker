import { describe, it, expect, afterEach } from 'vitest'
import type { Database } from '../../db/Database'
import { exportAllTables, importAllTables } from '../csvCodec'
import { exportDatabaseToBlob, openDatabaseFromBlob } from '../sqliteBlobCodec'
import { hashDatabase, __resetHashCache } from '../hashDatabase'
import { rowHash } from '../syncBase'
import { SYNC_TABLES } from '../syncTables'
import type { SyncRow } from '../types'
import { newMigratedDb, seedAccount } from './helpers'

const T1 = '2026-01-01T00:00:00.000Z'

// Invented notes. Each ends or starts oddly on purpose: nothing may be trimmed or normalised.
const NOTES: Record<string, string> = {
  lf: 'bread\nmilk',
  crlf: 'bread\r\nmilk',
  quotes: 'said "yes"\nthen "no"',
  commas: 'a, b,\nc',
  trailing: 'bread\n',
  leading: '\nbread',
  blankLines: 'bread\n\n\nmilk',
  cr: 'bread\rmilk',
}

async function seedNotes(db: Database): Promise<void> {
  await seedAccount(db, { id: 'acc000000001', name: 'Cash', created: T1, updated: T1 })
  for (const [key, note] of Object.entries(NOTES)) {
    await db.run(
      `INSERT INTO transactions
         (id, account_id__from, amount_value__from, amount_scale__from, amount_currency__from,
          amount_value__to, amount_scale__to, amount_currency__to,
          transaction_at_local, transaction_at_zone, description__user, created_at_utc, updated_at_utc)
       VALUES (?, 'acc000000001', 100, 2, 'USD', 100, 2, 'USD',
               '2026-01-02T10:00:00.000+00:00', 'UTC', ?, ?, ?)`,
      [`tx-${key}`, note, T1, T1],
    )
  }
}

async function notes(db: Database): Promise<Record<string, string | null>> {
  const rows = await db.exec<{ id: string; description__user: string | null }>(
    'SELECT id, description__user FROM transactions ORDER BY id',
  )
  return Object.fromEntries(rows.map((r) => [r.id.slice(3), r.description__user]))
}

describe('a note with newlines through storage and sync', () => {
  let dbs: Database[] = []
  afterEach(async () => {
    for (const db of dbs) await db.close()
    dbs = []
    __resetHashCache()
  })

  it('TXN-11.16 the SQLite column keeps every newline, CR and trailing newline as written', async () => {
    const db = await newMigratedDb()
    dbs.push(db)
    await seedNotes(db)
    expect(await notes(db)).toEqual(NOTES)
  })

  it('TXN-11.16 the GitHub CSV files read back every note identical, with the same row hashes', async () => {
    const src = await newMigratedDb()
    const dst = await newMigratedDb()
    dbs.push(src, dst)
    await seedNotes(src)
    const bundle = await exportAllTables(src)
    await importAllTables(dst, bundle)
    expect(await notes(dst)).toEqual(NOTES)
    const table = SYNC_TABLES.find((t) => t.name === 'transactions')!
    const read = (db: Database) =>
      db.exec<SyncRow>('SELECT * FROM transactions ORDER BY id')
    const a = await read(src)
    const b = await read(dst)
    for (let i = 0; i < a.length; i++) {
      expect(await rowHash(table, b[i]!)).toBe(await rowHash(table, a[i]!))
    }
    __resetHashCache()
    expect(await hashDatabase(dst)).toBe(await hashDatabase(src))
  })

  it('TXN-11.16 the SQLite blob upload reads back every note identical, with the same database hash', async () => {
    const src = await newMigratedDb()
    dbs.push(src)
    await seedNotes(src)
    const dst = await openDatabaseFromBlob(await exportDatabaseToBlob(src))
    dbs.push(dst)
    expect(await notes(dst)).toEqual(NOTES)
    expect(await hashDatabase(dst)).toBe(await hashDatabase(src))
  })

  it('TXN-11.16 the row hash sees a changed newline: LF and CRLF notes differ', async () => {
    const table = SYNC_TABLES.find((t) => t.name === 'transactions')!
    const row = (note: string) => ({ id: 'x', description__user: note }) as SyncRow
    expect(await rowHash(table, row('a\nb'))).not.toBe(await rowHash(table, row('a\r\nb')))
    expect(await rowHash(table, row('a\nb'))).toBe(await rowHash(table, row('a\nb')))
  })
})
