import { describe, it, expect, afterEach, vi } from 'vitest'
import { Database } from '../../db/Database'
import { ALL_MIGRATIONS, runMigrations } from '../../db/migrations'
import { hashDatabase, __resetHashCache } from '../hashDatabase'
import { newId } from '../../db/uuid'
import { seedAccount, seedTransaction } from './helpers'

async function migratedDb(): Promise<Database> {
  const db = new Database()
  await db.init()
  await runMigrations(db, ALL_MIGRATIONS)
  return db
}

describe('hashDatabase', () => {
  let dbs: Database[] = []

  afterEach(async () => {
    for (const db of dbs) await db.close()
    dbs = []
    __resetHashCache()
  })

  it('returns a sha256:<hex> string', async () => {
    const db = await migratedDb()
    dbs.push(db)
    const h = await hashDatabase(db)
    expect(h).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('returns the same hash for two empty migrated databases', async () => {
    const a = await migratedDb()
    const b = await migratedDb()
    dbs.push(a, b)
    expect(await hashDatabase(a)).toBe(await hashDatabase(b))
  })

  it('returns a different hash after a write', async () => {
    const db = await migratedDb()
    dbs.push(db)
    const before = await hashDatabase(db)
    await db.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'Home', '[]', ?, ?, ?)`,
      [newId(), '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z'],
    )
    const after = await hashDatabase(db)
    expect(after).not.toBe(before)
  })

  it('is order-independent within a table (same rows inserted in different orders → same hash)', async () => {
    const a = await migratedDb()
    const b = await migratedDb()
    dbs.push(a, b)
    const id1 = '0193fffffffffffffffffffffffffff1' // smaller PK
    const id2 = '0194000000000000000000000000a002' // larger PK
    // Insert in order id1, id2 into `a`; id2, id1 into `b`. ORDER BY pk
    // in hashDatabase should yield the same sequence either way.
    await a.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'One', '[]', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')`,
      [id1],
    )
    await a.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'Two', '[]', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')`,
      [id2],
    )
    await b.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'Two', '[]', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')`,
      [id2],
    )
    await b.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'One', '[]', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')`,
      [id1],
    )
    expect(await hashDatabase(a)).toBe(await hashDatabase(b))
  })

  it('caches by mutationCounter and does not re-walk on a no-write call', async () => {
    const db = await migratedDb()
    dbs.push(db)
    // First call populates the cache.
    const first = await hashDatabase(db)
    // Spy on db.exec to detect a re-walk on the second call.
    const execSpy = vi.spyOn(db, 'exec')
    const second = await hashDatabase(db)
    expect(second).toBe(first)
    expect(execSpy).not.toHaveBeenCalled()
    execSpy.mockRestore()
  })

  it('invalidates the cache when mutationCounter advances', async () => {
    const db = await migratedDb()
    dbs.push(db)
    const before = await hashDatabase(db)
    await db.run(
      `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
       VALUES (?, 'location', 'X', '[]', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z')`,
      [newId()],
    )
    const after = await hashDatabase(db)
    expect(after).not.toBe(before)
  })

  it('does not cache a stale hash when a write lands mid-walk', async () => {
    const db = await migratedDb()
    dbs.push(db)
    // Start hashing; the write below queues behind the first table read, so it
    // lands after `images` (the first table) was already hashed but before the
    // walk finishes.
    const during = hashDatabase(db)
    await db.run(
      `INSERT INTO images (id, media_type, content, created_at_utc, updated_at_utc)
       VALUES (?, 'image/svg+xml', '<svg/>', ?, ?)`,
      [newId(), '2026-05-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z'],
    )
    const hashMissingTheRow = await during
    // The row is now in the DB, so the next hash must reflect it.
    expect(await hashDatabase(db)).not.toBe(hashMissingTheRow)
  })

  it('ACCT-13.5 ignores cached balances: they are derived from the transactions', async () => {
    const a = await migratedDb()
    const b = await migratedDb()
    dbs.push(a, b)
    for (const db of [a, b]) {
      await seedAccount(db, {
        id: 'acc',
        name: 'Cash',
        created: '2026-05-01T00:00:00.000Z',
        updated: '2026-05-01T00:00:00.000Z',
      })
    }
    await b.run("UPDATE accounts SET balance_value = 999 WHERE id = 'acc'")
    expect(await hashDatabase(a)).toBe(await hashDatabase(b))
  })

  it("ignores budget_counts' timestamps, not its lists", async () => {
    const a = await migratedDb()
    const b = await migratedDb()
    const c = await migratedDb()
    dbs.push(a, b, c)
    const AT = '2026-05-01T00:00:00.000Z'
    const count = (db: Database, counted: string, at: string) =>
      db.run(
        `INSERT INTO budget_counts (id, counted, not_counted, created_at_utc, updated_at_utc)
         VALUES ('tx', ?, '[]', ?, ?)`,
        [counted, at, at],
      )
    for (const db of [a, b, c]) {
      await seedAccount(db, { id: 'acc', name: 'Cash', created: AT, updated: AT })
      await seedTransaction(db, { id: 'tx', accountFrom: 'acc', created: AT, updated: AT })
    }
    // Every device computes the same row at its own moment.
    await count(a, '["a"]', '2026-05-01T01:00:00.000Z')
    await count(b, '["a"]', '2026-05-01T02:00:00.000Z')
    await count(c, '["b"]', '2026-05-01T01:00:00.000Z')
    expect(await hashDatabase(a)).toBe(await hashDatabase(b))
    expect(await hashDatabase(a)).not.toBe(await hashDatabase(c))
  })

  it('hashes import lines and rules', async () => {
    const a = await migratedDb()
    const b = await migratedDb()
    dbs.push(a, b)
    const AT = '2026-05-01T00:00:00.000Z'
    const line = (db: Database, raw: string) =>
      db.run(
        `INSERT INTO import_lines (id, source, account_id, line_key, occurrence, line_at_utc, state,
           transaction_id, text_match, kind, raw, created_at_utc, updated_at_utc)
         VALUES ('line', 'revolut-csv', 'acc', 'key', 1, ?, 'imported', 'tx', 'lidl',
           'card_payment', ?, ?, ?)`,
        [AT, raw, AT, AT],
      )
    const rule = (db: Database, outcome: string) =>
      db.run(
        `INSERT INTO import_rules (id, pattern, outcome, created_at_utc, updated_at_utc)
         VALUES ('rule', '{"type":"fee"}', ?, ?, ?)`,
        [outcome, AT, AT],
      )
    for (const db of [a, b]) {
      await seedAccount(db, { id: 'acc', name: 'Cash', created: AT, updated: AT })
      await seedTransaction(db, { id: 'tx', accountFrom: 'acc', created: AT, updated: AT })
    }

    await line(a, '{"Description":"Lidl"}')
    expect(await hashDatabase(a)).not.toBe(await hashDatabase(b))
    await line(b, '{"Description":"Lidl"}')
    expect(await hashDatabase(a)).toBe(await hashDatabase(b))

    await rule(a, '{"category_id":"fees"}')
    expect(await hashDatabase(a)).not.toBe(await hashDatabase(b))
    await rule(b, '{"category_id":"fees"}')
    expect(await hashDatabase(a)).toBe(await hashDatabase(b))
  })
})
