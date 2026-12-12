import { describe, it, expect, afterEach } from 'vitest'
import { Database } from '../../db/Database'
import { ALL_MIGRATIONS, runMigrations } from '../../db/migrations'
import {
  exportTableToCsvFiles,
  importCsvIntoTable,
  exportAllTables,
  importAllTables,
} from '../csvCodec'
import { SYNC_TABLES } from '../syncTables'
import { rowsEqual } from '../rows'
import { nameBasedId, newId } from '../../db/uuid'
import { seedTag, seedTags } from './helpers'
import Papa from 'papaparse'
import { hashDatabase } from '../hashDatabase'

async function migratedDb(): Promise<Database> {
  const db = new Database()
  await db.init()
  await runMigrations(db, ALL_MIGRATIONS)
  return db
}

const CUTOFF = '2026-05-01T00:00:00.000Z'
// The tables migrations 008 (budgets), 009 (balance corrections), 010 (import) and 011
// (synced settings) add.
const TABLES_AFTER_007 = [
  'budget_periods',
  'budget_groups',
  'budgets',
  'budget_moves',
  'budget_overrides',
  'budget_counts',
  'balance_corrections',
  'synced_settings',
  'import_lines',
  'import_rules',
]

describe('csvCodec', () => {
  let dbs: Database[] = []

  afterEach(async () => {
    for (const db of dbs) await db.close()
    dbs = []
  })

  describe('exportTableToCsvFiles', () => {
    it('emits a header row followed by sorted-by-PK rows', async () => {
      const db = await migratedDb()
      dbs.push(db)
      const id1 = '0193ffffffffffffffffffffffffff01'
      const id2 = '0194000000000000000000000000a002'
      await db.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', 'Two', '[]', ?, ?, ?)`,
        [id2, CUTOFF, CUTOFF, CUTOFF],
      )
      await db.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', 'One', '[]', ?, ?, ?)`,
        [id1, CUTOFF, CUTOFF, CUTOFF],
      )
      const csv = (await exportTableToCsvFiles(db, { name: 'tags', pk: 'id' }))[0]!
      const lines = csv.split('\n').filter((l) => l.length > 0)
      expect(lines[0]).toMatch(/^id,kind,name,/)
      expect(lines[1]!).toContain(id1)
      expect(lines[2]!).toContain(id2)
    })

    it('quotes commas, double quotes, and embedded newlines per RFC 4180', async () => {
      const db = await migratedDb()
      dbs.push(db)
      await db.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', ?, '[]', ?, ?, ?)`,
        [newId(), 'Smith, "Jr."\nNYC', CUTOFF, CUTOFF, CUTOFF],
      )
      const csv = (await exportTableToCsvFiles(db, { name: 'tags', pk: 'id' }))[0]!
      // The Name cell should be quoted; the embedded double quote should
      // be doubled; the embedded newline should sit inside the quoted cell.
      expect(csv).toMatch(/"Smith, ""Jr\.""\nNYC"/)
    })

    it('emits NULL as an empty cell', async () => {
      const db = await migratedDb()
      dbs.push(db)
      await db.run(
        `INSERT INTO tags (id, kind, name, description, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', 'X', NULL, ?, ?, ?)`,
        [newId(), CUTOFF, CUTOFF, CUTOFF],
      )
      const csv = (await exportTableToCsvFiles(db, { name: 'tags', pk: 'id' }))[0]!
      const dataLine = csv.split('\n')[1]!
      expect(dataLine.split(',').some((c) => c === '')).toBe(true)
    })
  })

  describe('exportTableToCsvFiles chunking', () => {
    const tagsTable = { name: 'tags', pk: 'id' }
    const dataRows = (csv: string) =>
      Papa.parse<string[]>(csv, { skipEmptyLines: true }).data.slice(1)
    const header = (csv: string) => Papa.parse<string[]>(csv).data[0]!

    it('splits 1001 rows into 1000 + 1, each with the header', async () => {
      const db = await migratedDb()
      dbs.push(db)
      await seedTags(db, 1001)
      const files = await exportTableToCsvFiles(db, tagsTable)
      expect(files).toHaveLength(2)
      expect(dataRows(files[0]!)).toHaveLength(1000)
      expect(dataRows(files[1]!)).toHaveLength(1)
      expect(header(files[0]!)[0]).toBe('id')
      expect(header(files[1]!)).toEqual(header(files[0]!))
    })

    it('keeps exactly 1000 rows in one file', async () => {
      const db = await migratedDb()
      dbs.push(db)
      await seedTags(db, 1000)
      expect(await exportTableToCsvFiles(db, tagsTable)).toHaveLength(1)
    })

    it('gives an empty table one header-only file', async () => {
      const db = await migratedDb()
      dbs.push(db)
      const files = await exportTableToCsvFiles(db, tagsTable)
      expect(files).toHaveLength(1)
      expect(files[0]).toMatch(/^id,kind,name,[^\n]*\n$/)
    })

    it('a multi-line, quoted row at a file boundary round-trips', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      await seedTags(src, 1001, (n) => (n >= 1000 ? 'line1\nline2, "q"' : null))
      await importAllTables(dst, await exportAllTables(src))
      expect(await hashDatabase(dst)).toBe(await hashDatabase(src))
    })
  })

  describe('importCsvIntoTable', () => {
    it('round-trips a seeded row exactly', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      const id = newId()
      await src.run(
        `INSERT INTO tags (id, kind, name, description, synonyms, colour, icon,
                           moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', 'Home', 'Berlin, DE', '["a","b"]', '#22c55e', '{"kind":"set","set":"pi","name":"home"}', ?, ?, ?)`,
        [id, CUTOFF, CUTOFF, CUTOFF],
      )
      const csv = (await exportTableToCsvFiles(src, { name: 'tags', pk: 'id' }))[0]!
      await importCsvIntoTable(dst, { name: 'tags', pk: 'id' }, csv)
      const srcRows = await src.exec<Record<string, unknown>>('SELECT * FROM tags')
      const dstRows = await dst.exec<Record<string, unknown>>('SELECT * FROM tags')
      expect(dstRows).toHaveLength(srcRows.length)
      expect(rowsEqual(srcRows[0]!, dstRows[0]!)).toBe(true)
    })

    it('coerces INTEGER and REAL columns to numbers (not strings)', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      const tagId = newId()
      for (const db of [src, dst]) {
        await db.run(
          `INSERT INTO tags (id, kind, name, moved_at_utc, created_at_utc, updated_at_utc)
           VALUES (?, 'location', 'GPS', ?, ?, ?)`,
          [tagId, CUTOFF, CUTOFF, CUTOFF],
        )
      }
      await src.run(
        `INSERT INTO location_details (tag_id, latitude, longitude, created_at_utc, updated_at_utc)
         VALUES (?, 52.5, 13.4, ?, ?)`,
        [tagId, CUTOFF, CUTOFF],
      )
      const details = { name: 'location_details', pk: 'tag_id' }
      const csv = (await exportTableToCsvFiles(src, details))[0]!
      await importCsvIntoTable(dst, details, csv)
      const row = (
        await dst.exec<{ latitude: unknown; longitude: unknown }>(
          'SELECT latitude, longitude FROM location_details',
        )
      )[0]!
      expect(typeof row.latitude).toBe('number')
      expect(row.latitude).toBeCloseTo(52.5)
    })

    it('coerces empty cells in nullable columns to NULL', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      await src.run(
        `INSERT INTO tags (id, kind, name, description, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', 'X', NULL, ?, ?, ?)`,
        [newId(), CUTOFF, CUTOFF, CUTOFF],
      )
      const csv = (await exportTableToCsvFiles(src, { name: 'tags', pk: 'id' }))[0]!
      await importCsvIntoTable(dst, { name: 'tags', pk: 'id' }, csv)
      const row = (await dst.exec<{ description: unknown }>('SELECT description FROM tags'))[0]!
      expect(row.description).toBeNull()
    })

    it('preserves a JSON-literal cell (synonyms array)', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      await src.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', 'X', ?, ?, ?, ?)`,
        [newId(), '["a","b","c"]', CUTOFF, CUTOFF, CUTOFF],
      )
      const csv = (await exportTableToCsvFiles(src, { name: 'tags', pk: 'id' }))[0]!
      await importCsvIntoTable(dst, { name: 'tags', pk: 'id' }, csv)
      const row = (await dst.exec<{ synonyms: string }>('SELECT synonyms FROM tags'))[0]!
      expect(JSON.parse(row.synonyms)).toEqual(['a', 'b', 'c'])
    })

    it('imports nothing from an empty CSV (header only)', async () => {
      const dst = await migratedDb()
      dbs.push(dst)
      const headerOnly = (await exportTableToCsvFiles(dst, { name: 'tags', pk: 'id' }))[0]!
      await importCsvIntoTable(dst, { name: 'tags', pk: 'id' }, headerOnly)
      expect(await dst.exec('SELECT * FROM tags')).toHaveLength(0)
    })
  })

  describe('exportAllTables / importAllTables (round-trip)', () => {
    it('replaces the rows a migration seeded with the bundle’s own', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      const eur = nameBasedId('currency_formats', 'EUR')
      const usd = nameBasedId('currency_formats', 'USD')
      await src.run(
        `UPDATE currency_formats SET symbol = 'EUR', space = 1, updated_at_utc = ? WHERE id = ?`,
        ['2026-11-01T00:00:00.000Z', eur],
      )
      await src.run('UPDATE currency_formats SET deleted_at_utc = ? WHERE id = ?', [
        '2026-11-01T00:00:00.000Z',
        usd,
      ])

      await importAllTables(dst, await exportAllTables(src))

      const all = 'SELECT * FROM currency_formats ORDER BY id'
      expect(await dst.exec(all)).toEqual(await src.exec(all))
      expect(await hashDatabase(dst)).toBe(await hashDatabase(src))
    })

    it('round-trips a DB with rows in every table', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      const locId = newId()
      const accId = newId()
      const txId = newId()
      await src.run(
        `INSERT INTO tags (id, kind, name, synonyms, moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'location', 'Home', '[]', ?, ?, ?)`,
        [locId, CUTOFF, CUTOFF, CUTOFF],
      )
      const foodId = newId()
      const reweId = newId()
      const tripId = newId()
      await src.run(
        `INSERT INTO tags (id, kind, name, description, synonyms, colour, icon,
                           moved_at_utc, created_at_utc, updated_at_utc)
         VALUES (?, 'category', 'Food', NULL, '["Essen"]', '#00ff00', '{"kind":"set","set":"pi","name":"tag"}', ?, ?, ?),
                (?, 'merchant', 'Rewe', 'Supermarket', '[]', NULL, NULL, ?, ?, ?),
                (?, 'journey', 'Lisbon', NULL, '[]', NULL, '{"kind":"set","set":"pi","name":"globe"}', ?, ?, ?)`,
        [
          foodId,
          CUTOFF,
          CUTOFF,
          CUTOFF,
          reweId,
          CUTOFF,
          CUTOFF,
          CUTOFF,
          tripId,
          CUTOFF,
          CUTOFF,
          CUTOFF,
        ],
      )
      await src.run(
        `INSERT INTO location_details (tag_id, address, latitude, longitude, merchant_id,
                                       created_at_utc, updated_at_utc)
         VALUES (?, 'Alexanderplatz 1', 52.5219, 13.4132, ?, ?, ?)`,
        [locId, reweId, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO merchant_details (tag_id, default_category_id, created_at_utc, updated_at_utc)
         VALUES (?, ?, ?, ?)`,
        [reweId, foodId, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO journey_details (tag_id, start_date, end_date, created_at_utc, updated_at_utc)
         VALUES (?, '2026-07-01', NULL, ?, ?)`,
        [tripId, CUTOFF, CUTOFF],
      )
      const groupingId = newId()
      await src.run(
        `INSERT INTO account_groupings (id, name, colour, icon, sort_order, created_at_utc, updated_at_utc)
         VALUES (?, 'Cash', '#ffffff', '{"kind":"set","set":"pi","name":"group"}', 3, ?, ?)`,
        [groupingId, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale, is_cash,
                               colour, icon, grouping_id, sort_order, created_at_utc, updated_at_utc)
         VALUES (?, 'Checking', 'USD', 0, 2, 1, '#000000', '{"kind":"set","set":"pi","name":"wallet"}', ?, 7, ?, ?)`,
        [accId, groupingId, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO applied_rates (id, date, currency_a, currency_b, rate, provider, via,
                                    reference_date, created_at_utc, updated_at_utc)
         VALUES (?, '2026-05-01', 'EUR', 'USD', 1.0842, 'fawazahmed0+bank', 'GBP', '2026-04-30', ?, ?),
                (?, '2026-05-01', 'EUR', 'MILES', NULL, NULL, NULL, NULL, ?, ?)`,
        [newId(), CUTOFF, CUTOFF, newId(), CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO transactions
           (id, account_id__from, account_id__to,
            amount_value__from, amount_scale__from, amount_currency__from,
            amount_value__to, amount_scale__to, amount_currency__to,
            transaction_at_local, transaction_at_zone,
            description__user, description__auto,
            created_at_utc, updated_at_utc)
         VALUES (?, ?, NULL, 100, 2, 'USD', 100, 2, 'USD',
                 '2026-05-01T09:00:00.000+00:00', 'UTC', ?, ?, ?, ?)`,
        [
          txId,
          accId,
          'Lunch, "the usual"\nwith Anna',
          '{"source":"ocr","raw":"MENU 1,00\\n\\"Bar\\""}',
          CUTOFF,
          CUTOFF,
        ],
      )
      await src.run(
        `INSERT INTO budget_periods (id, name, history, starts, archived_at_utc,
                                     created_at_utc, updated_at_utc)
         VALUES ('period000001', 'Payday month',
                 '[{"from":"2026-05-01","set":{"kind":"days","every":30,"anchor":"2026-05-01"}}]',
                 '["2026-05-14"]', NULL, ?, ?)`,
        [CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO budget_groups (id, name, icon, colour, history, created_at_utc, updated_at_utc)
         VALUES ('group0000001', 'Household', '{"kind":"set","set":"pi","name":"home"}', '#ff0000',
                 '[{"from":"2026-05-01","set":{"place":0,"inside":"shared"}}]', ?, ?)`,
        [CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO budgets (id, name, colour, icon, history, starts, archived_at_utc,
                              hidden_at_utc, created_at_utc, updated_at_utc)
         VALUES ('budget000001', 'Food, "the usual"', NULL, NULL,
                 '[{"from":"2026-05-01","set":{"limit":null}}]',
                 '[{"period_id":"period000001","date":"2026-05-20"}]', ?, NULL, ?, ?)`,
        [CUTOFF, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO budget_moves (id, made_on, budget_id__from, budget_id__to,
                                   period_date__from, period_date__to,
                                   amount_value, amount_scale, amount_currency, note, spread_of,
                                   created_at_utc, updated_at_utc)
         VALUES (?, '2026-05-01', 'budget000001', NULL, '2026-05-01', NULL, 5000, 2, 'USD', NULL, ?, ?, ?)`,
        [newId(), txId, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO budget_overrides (id, budget_id, transaction_id, force, created_at_utc, updated_at_utc)
         VALUES (?, 'budget000001', ?, 'out', ?, ?)`,
        [newId(), txId, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO budget_counts (id, counted, not_counted, created_at_utc, updated_at_utc)
         VALUES (?, '[]', '[{"budget_id":"budget000001","why":"left_out"}]', ?, ?)`,
        [txId, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO import_lines (id, source, account_id, line_key, occurrence, line_at_utc,
           state, replaced_by, transaction_id, text_match, kind, raw, written, decision,
           created_at_utc, updated_at_utc)
         VALUES ('line-1', 'revolut-csv', ?, 'key-1', 2, '2026-05-01T07:00:00.000Z', 'joined',
           NULL, ?, 'menu', 'card_payment', '{"Description":"MENU 1,00"}',
           '{"description__auto":{"text":"MENU"}}', '{"records":[]}', ?, ?)`,
        [accId, txId, CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO import_rules (id, source, account_id, pattern, outcome,
           created_at_utc, updated_at_utc)
         VALUES ('rule-1', 'revolut-csv', ?, '{"type":"part","part":"revolut-csv|Current|USD|"}',
           ?, ?, ?)`,
        [accId, JSON.stringify({ account_id: accId }), CUTOFF, CUTOFF],
      )
      const bundle = await exportAllTables(src)
      for (const t of SYNC_TABLES) {
        expect(bundle.has(t.name), `bundle missing ${t.name}`).toBe(true)
      }
      await importAllTables(dst, bundle)
      for (const t of SYNC_TABLES) {
        const srcRows = await src.exec<Record<string, unknown>>(
          `SELECT * FROM ${t.name} ORDER BY ${t.pk}`,
        )
        const dstRows = await dst.exec<Record<string, unknown>>(
          `SELECT * FROM ${t.name} ORDER BY ${t.pk}`,
        )
        expect(dstRows.length, `row count mismatch on ${t.name}`).toBe(srcRows.length)
        for (let i = 0; i < srcRows.length; i++) {
          expect(rowsEqual(srcRows[i]!, dstRows[i]!), `row mismatch on ${t.name}[${i}]`).toBe(true)
        }
      }
    })

    it("round-trips an import line's raw and decision JSON with commas, quotes and a newline", async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      await src.run(
        `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale, colour, icon,
                               created_at_utc, updated_at_utc)
         VALUES ('acc', 'Revolut', 'EUR', 0, 2, '#000000', '{"kind":"set","set":"pi","name":"wallet"}', ?, ?)`,
        [CUTOFF, CUTOFF],
      )
      await src.run(
        `INSERT INTO transactions
           (id, account_id__from, amount_value__from, amount_scale__from, amount_currency__from,
            amount_value__to, amount_scale__to, amount_currency__to,
            transaction_at_local, transaction_at_zone, created_at_utc, updated_at_utc)
         VALUES ('tx', 'acc', 1234, 2, 'EUR', 1234, 2, 'EUR',
                 '2026-01-02T18:41:07.000+01:00', 'Europe/Berlin', ?, ?)`,
        [CUTOFF, CUTOFF],
      )
      const raw = { Description: 'Smith, "Jr."\nNYC', Amount: '-12.34', Fee: '0.00' }
      const decision = {
        records: [
          {
            at: '2026-01-05T10:00:00.000Z',
            proposed: { outcome: 'create', reason: null, candidates: [], guesses: [] },
            chosen: { outcome: 'create', transaction_id: 'tx', by: 'pavel' },
          },
        ],
        note: 'a, "quoted"\nline',
      }
      await src.run(
        `INSERT INTO import_lines (id, source, account_id, line_key, occurrence, line_at_utc,
           state, transaction_id, text_match, kind, raw, decision, created_at_utc, updated_at_utc)
         VALUES ('line', 'revolut-csv', 'acc', 'key', 1, '2026-01-02T17:41:07.000Z', 'imported',
           'tx', 'smith jr nyc', 'transfer', ?, ?, ?, ?)`,
        // The decision indented, so its cell holds real line breaks too.
        [JSON.stringify(raw), JSON.stringify(decision, null, 2), CUTOFF, CUTOFF],
      )

      const csv = (await exportTableToCsvFiles(src, { name: 'import_lines', pk: 'id' }))[0]!
      expect(csv).toContain('Smith, \\""Jr.\\""\\nNYC')
      expect(csv).toContain('"{\n  ""records"": [')
      await importAllTables(dst, await exportAllTables(src))

      const all = 'SELECT * FROM import_lines ORDER BY id'
      expect(await dst.exec(all)).toEqual(await src.exec(all))
      const [row] = await dst.exec<{ raw: string; decision: string; written: unknown }>(all)
      expect(JSON.parse(row!.raw)).toEqual(raw)
      expect(JSON.parse(row!.decision)).toEqual(decision)
      expect(row!.written).toBeNull()
    })

    it('imports a child tag from an earlier CSV file than its parent', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      // The child's id sorts first, so with one row per file it lands in the
      // first file and its parent in the second.
      await seedTag(src, {
        id: 'b-parent',
        name: 'Food',
        kind: 'category',
        created: CUTOFF,
        updated: CUTOFF,
      })
      await seedTag(src, {
        id: 'a-child',
        name: 'Fruit',
        kind: 'category',
        parentId: 'b-parent',
        created: CUTOFF,
        updated: CUTOFF,
      })
      const bundle = await exportAllTables(src, 1)
      expect(bundle.get('tags')).toHaveLength(2)

      await importAllTables(dst, bundle)

      expect(await dst.exec('SELECT id, parent_id FROM tags ORDER BY id')).toEqual([
        { id: 'a-child', parent_id: 'b-parent' },
        { id: 'b-parent', parent_id: null },
      ])
    })

    it('rolls back the destination on an FK violation mid-import', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      // A tag, so the rollback has imported rows of another table to undo.
      await seedTag(src, {
        id: 'food',
        name: 'Food',
        kind: 'category',
        created: CUTOFF,
        updated: CUTOFF,
      })
      const bundle = await exportAllTables(src)

      // A transaction on an account that does not exist; every other cell is
      // valid. Built by column name, so new columns cannot break the row.
      const header = bundle.get('transactions')![0]!
      const fields = Papa.parse<string[]>(header.trim()).data[0]!
      const row: Record<string, string> = {
        id: newId(),
        account_id__from: 'missing-account',
        amount_value__from: '100',
        amount_scale__from: '2',
        amount_currency__from: 'USD',
        amount_value__to: '100',
        amount_scale__to: '2',
        amount_currency__to: 'USD',
        transaction_at_local: '2026-05-01T09:00:00.000+00:00',
        transaction_at_zone: 'UTC',
        tags: '[]',
        categories: JSON.stringify([
          {
            category_id: 'food',
            amount_value__from: 100,
            amount_scale__from: 2,
            amount_value__to: 100,
            amount_scale__to: 2,
          },
        ]),
        created_at_utc: CUTOFF,
        updated_at_utc: CUTOFF,
      }
      expect(fields).toEqual(expect.arrayContaining(Object.keys(row)))
      bundle.set('transactions', [
        Papa.unparse({ fields, data: [fields.map((f) => row[f] ?? '')] }, { newline: '\n' }) + '\n',
      ])

      // Foreign keys are checked at COMMIT, which fails and rolls back everything:
      // the destination keeps exactly what it held (its seeded rows), nothing more.
      const allRows = () => Promise.all(SYNC_TABLES.map((t) => dst.exec(`SELECT * FROM ${t.name}`)))
      const before = await allRows()
      await expect(importAllTables(dst, bundle)).rejects.toThrow(/FOREIGN KEY/)
      expect(await allRows()).toEqual(before)
      expect(await dst.exec('SELECT id FROM tags')).toEqual([])

      // The connection is usable afterwards: the bundle without the bad row imports.
      bundle.set('transactions', [header])
      await importAllTables(dst, bundle)
      expect(await dst.exec('SELECT id FROM tags')).toEqual([{ id: 'food' }])
    })

    it('importAllTables skips a table the database lacks when the bundle has none', async () => {
      // A remote written before migration 008: no budget or correction tables in
      // the database built at its version, and no files for them in its bundle.
      const src = await migratedDb()
      const dst = new Database()
      await dst.init()
      await runMigrations(dst, ALL_MIGRATIONS.slice(0, 7))
      dbs.push(src, dst)
      await seedTag(src, {
        id: 'food',
        name: 'Food',
        kind: 'category',
        created: CUTOFF,
        updated: CUTOFF,
      })
      const bundle = await exportAllTables(src)
      for (const name of TABLES_AFTER_007) bundle.delete(name)
      expect(bundle.size).toBe(10)

      await importAllTables(dst, bundle)

      expect(await dst.exec('SELECT id FROM tags')).toEqual([{ id: 'food' }])
    })

    it('importAllTables still refuses a missing file for a table the database has', async () => {
      const src = await migratedDb()
      const dst = await migratedDb()
      dbs.push(src, dst)
      const bundle = await exportAllTables(src)
      bundle.delete('tags')

      await expect(importAllTables(dst, bundle)).rejects.toThrow(/missing CSV for "tags"/)
    })
  })
})
