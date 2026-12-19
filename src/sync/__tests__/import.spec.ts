import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SqliteBlobBackend } from '../SqliteBlobBackend'
import { openDatabaseFromBlob } from '../sqliteBlobCodec'
import { exportAllTables, exportTableToCsvFiles, importAllTables } from '../csvCodec'
import { SYNC_TABLES } from '../syncTables'
import { ALL_MIGRATIONS, runMigrations } from '@/db/migrations'
import { hashDatabase } from '../hashDatabase'
import { GitHubCsvBackend } from '../GitHubCsvBackend'
import { runSync } from '../syncOrchestrator'
import type { SyncBackend } from '../SyncBackend'
import type { RemoteState, SyncOutcome } from '../types'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { writeCommit } from '@/import/commit'
import { tickedRefs } from '@/import/review'
import { undoImport } from '@/import/undo'
import { SqliteBudgetMovesRepository } from '@/db/repositories/budgets/moves'
import type { ShortId } from '@/db/shortId'
import {
  closeWorld,
  newWorld,
  planned,
  stage,
  type World as ImportWorld,
} from '@/import/__tests__/commitWorld'
import {
  BERLIN,
  CSV_FILE_2,
  csv,
  csvFile,
  eur,
  FEES,
  GROCERIES,
  HOUSEHOLD,
  REVOLUT,
  refOf,
} from '@/import/__tests__/reviewFixtures'
import { at, C, minute } from './devices'
import { newMigratedDb } from './helpers'
import { asUuid } from '@/db/uuid'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { FakeBlobTransport, FakeGitHubRemote, FakeSyncBackend } from './fakes'

// The import's synced tables (import_lines, import_rules; migration 010) and the transactions an
// import makes, between two devices through the real orchestrator on both backends, and the
// SQLite-blob upload (Task 21; design §6, §6.3). Each device is a commit world: an app database
// holding the review fixtures' accounts and tags (the same rows, stamped alike, on both) and its own
// staging database. Every statement line is made up.

const SEEDED = '2026-10-01T09:00:00.000Z'
const T_OLD = '2026-10-15T10:00:00.000Z'
const CORNER: ImportRuleInput = {
  source: null,
  account_id: null,
  pattern: { type: 'text', text: 'Corner Shop', prefix: false, kind: null, sign: null },
  outcome: { category_id: GROCERIES },
}

interface Device {
  name: string
  w: ImportWorld
  sync(): Promise<SyncOutcome>
}

async function openDevices(kind: 'memory' | 'github'): Promise<Device[]> {
  vi.useFakeTimers({ toFake: ['Date'] })
  const memory = new FakeSyncBackend()
  const github = new FakeGitHubRemote()
  const devices: Device[] = []
  for (const name of ['A', 'B']) {
    const w = await newWorld()
    await w.rules.saveIn(w.db, [CORNER], SEEDED)
    const backend: SyncBackend =
      kind === 'memory'
        ? memory
        : new GitHubCsvBackend(
            github.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' }),
          )
    let lastKnown: RemoteState | null = null
    devices.push({
      name,
      w,
      sync: () =>
        runSync(w.db, {
          backend,
          deviceName: name,
          now: () => new Date(),
          migrate: async () => {},
          loadLastKnown: () => lastKnown,
          saveLastKnown: (state) => {
            lastKnown = state
          },
          sleep: async () => {},
        }),
    })
  }
  return devices
}

async function closeDevices(devices: Device[]): Promise<void> {
  vi.useRealTimers()
  for (const d of devices) await closeWorld(d.w)
}

/**
 * Both devices hold the same seed (the accounts, tags and a rule, stamped alike) and have synced
 * it: the first uploads it, the second finds the remote equal to its own, and each one's sync base
 * is the state at C.
 */
async function start(devices: Device[]): Promise<void> {
  at(C)
  expect((await devices[0]!.sync()).decision).toBe('first-sync-upload')
  expect((await devices[1]!.sync()).decision).toBe('none')
}

/** Lets the devices sync in turn from `minute(from)` until a round finds nothing to do, then checks they agree. */
async function settle(devices: Device[], from: number): Promise<void> {
  let step = from
  for (let round = 1; round <= 4; round++) {
    let quiet = true
    for (const d of devices) {
      at(minute(step++))
      if ((await d.sync()).decision !== 'none') quiet = false
    }
    if (quiet) {
      const hashes = await Promise.all(devices.map((d) => hashDatabase(d.w.db)))
      expect(new Set(hashes).size, 'the devices hold the same rows').toBe(1)
      return
    }
  }
  throw new Error('The devices did not settle within 4 rounds')
}

/** Stages `lines` as the CSV `file` on the device and imports what is ticked, the Import stamped `at`. */
async function importOn(
  d: Device,
  lines: Parameters<typeof stage>[2],
  at: string,
  file = csvFile(),
) {
  await stage(d.w, file, lines)
  const p = await planned(d.w, tickedRefs, at)
  const result = await writeCommit(d.w.deps, p.units, p.extras, p.stamp, 'review')
  expect(result.error).toBeNull()
  return p
}

const rows = <T extends Record<string, unknown> = Record<string, unknown>>(
  d: Device,
  sql: string,
) => d.w.db.exec<T>(sql)

describe.each(['memory', 'github'] as const)('the import synced through %s', (kind) => {
  let devices: Device[]
  let a: Device
  let b: Device

  beforeEach(async () => {
    devices = await openDevices(kind)
    ;[a, b] = devices as [Device, Device]
    await start(devices)
  })
  afterEach(async () => {
    await closeDevices(devices)
  })

  it('TZ-15.4 two devices importing the same file end with one row per line', async () => {
    const lines = [
      csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop'),
      csv(1, '2026-11-07 11:00:00', -1500, 'Corner Shop'),
    ]
    await importOn(a, lines, minute(1))
    await importOn(b, lines, minute(2))
    expect(await rows(a, 'SELECT id FROM transactions')).toHaveLength(2)

    await settle(devices, 3)

    for (const d of devices) {
      expect(
        await rows(d, 'SELECT id FROM import_lines WHERE deleted_at_utc IS NULL'),
      ).toHaveLength(2)
      expect(
        await rows(d, 'SELECT id FROM transactions WHERE deleted_at_utc IS NULL'),
      ).toHaveLength(2)
    }
    // The same rows on both: each line points at a transaction both devices hold.
    const ids = async (d: Device) =>
      await rows<{ id: string; transaction_id: string }>(
        d,
        'SELECT id, transaction_id FROM import_lines ORDER BY id',
      )
    expect(await ids(a)).toEqual(await ids(b))
  })

  it('a pending row replaced on one device merges on the other', async () => {
    // Several payments: a replaced row's id sorts before or after the line replacing it, whichever way a
    // merge or a download meets them, and the foreign key between them must hold either way.
    const N = 8
    const each = Array.from({ length: N }, (_, n) => n)
    const started = (n: number) => `2026-11-07 1${n}:30:20`
    const pending = each.map((n) =>
      csv(n, started(n), -1478 - n, 'Corner Shop', { state: 'pending' }),
    )
    await importOn(a, pending, minute(1))
    await settle(devices, 2)
    expect(await rows(b, "SELECT id FROM import_lines WHERE state = 'pending'")).toHaveLength(N)

    // A's next export has them completed, at their final amounts: each pending row is replaced.
    const done = each.map((n) => csv(n, started(n), -1500 - n, 'Corner Shop'))
    const next = csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' })
    await importOn(a, done, minute(10), next)
    expect(await rows(a, "SELECT id FROM import_lines WHERE state = 'replaced'")).toHaveLength(N)

    // B has not seen it yet: its rows still say pending.
    expect(await rows(b, "SELECT id FROM import_lines WHERE state = 'pending'")).toHaveLength(N)
    await settle(devices, 11)

    const lines = (d: Device) =>
      rows<{ id: string; state: string; replaced_by: string | null; transaction_id: string }>(
        d,
        'SELECT id, state, replaced_by, transaction_id FROM import_lines WHERE deleted_at_utc IS NULL ORDER BY id',
      )
    const onB = await lines(b)
    expect(onB.map((l) => l.state).sort()).toEqual([
      ...each.map(() => 'imported'),
      ...each.map(() => 'replaced'),
    ])
    for (const replaced of onB.filter((l) => l.state === 'replaced')) {
      const by = onB.find((l) => l.id === replaced.replaced_by)!
      expect(by.state).toBe('imported')
      expect(by.transaction_id).toBe(replaced.transaction_id)
    }
    expect(onB).toEqual(await lines(a))
    // The transactions are the completed ones, one per payment.
    const amounts = await rows<{ amount_value__from: number }>(
      b,
      'SELECT amount_value__from FROM transactions WHERE deleted_at_utc IS NULL ORDER BY amount_value__from',
    )
    expect(amounts.map((t) => t.amount_value__from)).toEqual(each.map((n) => 1500 + n))
  })

  it("PILE-08.9 an Import's Undo after a sync brings the purchase it deleted back with its spread, on both devices", async () => {
    const started = '2026-11-07 18:30:20'
    const pending = csv(0, started, -50000, 'Corner Shop', { state: 'pending' })
    const first = await importOn(a, [pending], minute(1))
    const [id] = first.units.filter((u) => u.outcome === 'created').map((u) => u.writes[0]!.id)
    // A spreads the purchase over two later periods, and both devices hold the spread.
    at(minute(2))
    await a.w.db.run(
      'INSERT INTO budgets (id, name, created_at_utc, updated_at_utc) VALUES (?, ?, ?, ?)',
      ['bgt000000001', 'Home', minute(2), minute(2)],
    )
    const moves = (d: Device) => new SqliteBudgetMovesRepository(d.w.db, () => new Date())
    const spread = await moves(a).create(
      ['2026-12-07', '2027-01-07'].map((from_date) => ({
        made_on: '2026-11-07',
        from_budget_id: 'bgt000000001' as ShortId,
        from_date,
        to_budget_id: 'bgt000000001' as ShortId,
        to_date: '2026-11-07',
        amount: eur(15000),
        note: 'Spread: corner shop',
        spread_of: id!,
      })),
    )
    const spreadIds = spread.map((m) => m.id).sort()
    await settle(devices, 3)
    expect((await moves(b).list()).map((m) => m.id).sort()).toEqual(spreadIds)

    // A's later export holds the reverted line: its Import deletes the purchase and the spread.
    const reverted = csv(0, started, -50000, 'Corner Shop', { state: 'reverted' })
    await stage(a.w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [
      reverted,
    ])
    await a.w.staging.setChoices([
      {
        ref: refOf(CSV_FILE_2, reverted),
        choice: { ticked: true, decision: { kind: 'delete_pending' } },
      },
    ])
    const p = await planned(a.w, tickedRefs, minute(10))
    expect(p.units.map((u) => u.outcome)).toEqual(['deleted'])
    expect((await writeCommit(a.w.deps, p.units, p.extras, p.stamp, 'review')).error).toBeNull()
    // The sync between the delete and its Undo: B holds the delete too.
    await settle(devices, 11)
    expect(await b.w.transactions.findById(id!)).toBeNull()
    expect(await moves(b).list()).toEqual([])

    at(minute(20))
    await undoImport(a.w.deps, minute(10), minute(20))
    await settle(devices, 21)

    for (const d of devices) {
      expect(await d.w.transactions.findById(id!), d.name).not.toBeNull()
      expect((await moves(d).list()).map((m) => m.id).sort(), d.name).toEqual(spreadIds)
    }
  })

  it('an import rule stated on two devices is one row', async () => {
    const hardware = (category: typeof GROCERIES): ImportRuleInput => ({
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Hardware', prefix: false, kind: null, sign: null },
      outcome: { category_id: category },
    })
    const fee: ImportRuleInput = {
      source: null,
      account_id: null,
      pattern: { type: 'fee' },
      outcome: { category_id: FEES },
    }
    // Both state the Hardware rule offline, with different answers; both state the fee category alike.
    await a.w.db.transaction((tx) => a.w.rules.saveIn(tx, [hardware(HOUSEHOLD), fee], minute(1)))
    await b.w.db.transaction((tx) => b.w.rules.saveIn(tx, [hardware(GROCERIES), fee], minute(2)))

    await settle(devices, 3)

    for (const d of devices) {
      const rules = await rows<{ pattern: string; outcome: string }>(
        d,
        'SELECT pattern, outcome FROM import_rules WHERE deleted_at_utc IS NULL ORDER BY pattern',
      )
      // The seed's Corner Shop rule, the fee rule and one Hardware rule: the later answer wins.
      expect(rules).toHaveLength(3)
      const hardwareRule = rules.find((r) => r.pattern.includes('Hardware'))!
      expect(JSON.parse(hardwareRule.outcome)).toEqual({ category_id: GROCERIES })
    }
  })

  it('STMT-03.30 the rule an Undo took back is a tombstone the other device merges', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await stage(a.w, csvFile(), [line])
    const p = await planned(a.w, tickedRefs, minute(10))
    const balanceRule = {
      source: 'revolut',
      account_id: null,
      pattern: { type: 'part', part: 'revolut|Current|EUR|' },
      outcome: { ignore: true },
      balance: true,
    } as const
    const extras = { ...p.extras, rules: [...p.extras.rules, balanceRule] }
    expect((await writeCommit(a.w.deps, p.units, extras, p.stamp, 'review')).error).toBeNull()
    await settle(devices, 11)
    const partRules = (d: Device) =>
      rows<{ deleted_at_utc: string | null }>(
        d,
        `SELECT deleted_at_utc FROM import_rules WHERE pattern LIKE '%revolut|Current%'`,
      )
    expect(await partRules(b)).toEqual([{ deleted_at_utc: null }])

    at(minute(20))
    const undone = await undoImport(a.w.deps, minute(10), minute(20))
    expect(undone.rulesRemoved).toBe(1)
    await settle(devices, 21)
    for (const d of devices) {
      expect(await partRules(d), d.name).toEqual([{ deleted_at_utc: minute(20) }])
    }
  })

  it('the decision logs of one line on two devices: the newer row wins', async () => {
    const line = csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')
    await importOn(a, [line], minute(1))
    await importOn(b, [line], minute(2))

    await settle(devices, 3)

    for (const d of devices) {
      const [row] = await rows<{ decision: string; updated_at_utc: string }>(
        d,
        'SELECT decision, updated_at_utc FROM import_lines',
      )
      // B's row as a whole: its one record, not the two joined.
      const records = (JSON.parse(row!.decision) as { records: { at: string }[] }).records
      expect(records.map((r) => r.at)).toEqual([minute(2)])
      expect(row!.updated_at_utc).toBe(minute(2))
    }
  })
})

describe('the SQLite-blob upload', () => {
  let w: ImportWorld
  beforeEach(async () => {
    w = await newWorld()
  })
  afterEach(async () => {
    await closeWorld(w)
  })

  it('holds no staged row', async () => {
    await w.rules.saveIn(w.db, [CORNER], SEEDED)
    // One file imported: its line is recorded in the app's database.
    const device = { w } as Device
    await importOn(device, [csv(0, '2026-11-07 11:00:00', -2000, 'Corner Shop')], C)
    // A review in progress beside it: a second file with its bytes and lines staged.
    await stage(w, csvFile({ id: CSV_FILE_2, name: 'next.csv', content_hash: 'hash-next' }), [
      csv(0, '2026-11-08 10:00:00', -1000, 'Zzyzx Staged Cafe'),
      csv(1, '2026-11-08 12:00:00', -1100, 'Zzyzx Staged Cafe'),
    ])
    expect(await w.staging.lines()).toHaveLength(2)

    const transport = new FakeBlobTransport()
    const backend = new SqliteBlobBackend(transport)
    await backend.getMetadata()
    expect(
      await backend.tryUpload(
        w.db,
        {
          device: 'A',
          uploadedAtUtc: C,
          hash: await backend.hashDatabase(w.db),
          migrationVersion: 10,
        },
        null,
      ),
    ).toBe(true)

    const uploaded = await openDatabaseFromBlob(await transport.getBlob())
    try {
      const tables = await uploaded.exec<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )
      expect(tables.filter((t) => t.name.startsWith('import_staged_'))).toEqual([])
      // The synced import tables are in it: the one recorded line is there, the two staged ones are not.
      expect(tables.map((t) => t.name)).toEqual(
        expect.arrayContaining(['import_lines', 'import_rules']),
      )
      expect(await uploaded.exec('SELECT id FROM import_lines')).toHaveLength(1)
      expect(await uploaded.exec('SELECT id FROM transactions')).toHaveLength(1)
    } finally {
      await uploaded.close()
    }
    // Nor does the blob hold the staged text: the file's bytes and lines stayed on the device.
    const blob = await transport.getBlob()
    expect(new TextDecoder('latin1').decode(blob)).not.toContain('Zzyzx Staged Cafe')
  })
})

describe('the CSV files of the import tables', () => {
  it('a replaced line in an earlier file than the line replacing it imports', async () => {
    const w = await newWorld()
    const target = await newMigratedDb()
    try {
      // The replaced line holds a row of Pavel's; its replacement was ignored (a skipped line holds none).
      const money = eur(1000)
      const row = await w.transactions.create({
        account_id__from: REVOLUT,
        account_id__to: null,
        amount__from: money,
        amount__to: money,
        transaction_at: momentFromWallSeconds('2026-11-07', '10:00:00', BERLIN),
        transaction_at_source: 'typed',
        date_override: null,
        tags: [],
        categories: [{ category_id: GROCERIES, amount__from: money, amount__to: money }],
        location_lat: null,
        location_lon: null,
        location_id: null,
      })
      const line = (id: string, state: 'replaced' | 'skipped', replacedBy: string | null) => ({
        id: asUuid(id),
        source: 'revolut-csv',
        account_id: REVOLUT,
        line_key: id,
        occurrence: 1,
        line_at_utc: new Date('2026-11-07T10:00:00.000Z'),
        state,
        replaced_by: replacedBy === null ? null : asUuid(replacedBy),
        transaction_id: state === 'replaced' ? row.id : null,
        text_match: '',
        kind: 'card_payment',
        raw: {},
        written: null,
        decision: [],
      })
      const early = '0194a000-0000-7000-8000-000000000001'
      const late = '0194a000-0000-7000-8000-000000000002'
      await w.db.transaction((tx) =>
        w.lines.recordIn(tx, [line(early, 'replaced', late), line(late, 'skipped', null)], C),
      )
      // One row to a file: the replaced line is in the first, its replacement in the second (files of
      // 1,000 rows split a long history the same way).
      const bundle = await exportAllTables(w.db, 1)
      expect(bundle.get('import_lines')).toHaveLength(2)

      await importAllTables(target, bundle)

      expect(await target.exec('SELECT id, replaced_by FROM import_lines ORDER BY id')).toEqual([
        { id: early, replaced_by: late },
        { id: late, replaced_by: null },
      ])
    } finally {
      await target.close()
      await closeWorld(w)
    }
  })
})

describe('a remote written before migration 010', () => {
  it('is migrated and merged, and the import tables sync back', async () => {
    const github = new FakeGitHubRemote()
    const transport = () =>
      github.transport({ repo: 'me/mt', branch: 'main', token: 't', path: '' })
    const old = await newWorld() // the other device's database: the same seed, no import yet
    const local = await newWorld()
    let downloaded: Awaited<ReturnType<GitHubCsvBackend['downloadDatabase']>> | null = null
    try {
      // The remote as the app of schema 9 wrote it: no file of the import's tables.
      const older = SYNC_TABLES.filter((t) => !t.name.startsWith('import_'))
      github.injectForeignCommit([
        {
          path: 'metadata.json',
          content:
            JSON.stringify({
              device: 'old',
              uploadedAtUtc: T_OLD,
              hash: 'sha256:x',
              migrationVersion: 9,
            }) + '\n',
        },
        ...(await Promise.all(
          older.map(async (t) => ({
            path: `data/${t.name}-0001.csv`,
            content: (await exportTableToCsvFiles(old.db, t))[0]!,
          })),
        )),
      ])

      // This device has imported a line and stated a rule since.
      await local.rules.saveIn(local.db, [CORNER], SEEDED)
      await importOn(
        { w: local } as Device,
        [csv(0, '2026-11-07 10:00:00', -1000, 'Corner Shop')],
        C,
      )
      vi.useFakeTimers({ toFake: ['Date'] })
      at(minute(5))

      const outcome = await runSync(local.db, {
        backend: new GitHubCsvBackend(transport()),
        deviceName: 'new',
        now: () => new Date(),
        migrate: (db) => runMigrations(db, ALL_MIGRATIONS),
        loadLastKnown: () => null,
        saveLastKnown: () => {},
        sleep: async () => {},
      })
      expect(outcome.decision).toBe('merge')
      expect(await local.db.exec('SELECT id FROM import_lines')).toHaveLength(1)

      // The rows went up: a device downloading the remote now finds the import tables filled.
      const fresh = new GitHubCsvBackend(transport())
      await fresh.getMetadata()
      downloaded = await fresh.downloadDatabase()
      expect(await downloaded.exec('SELECT id FROM import_lines')).toHaveLength(1)
      expect(await downloaded.exec('SELECT id FROM import_rules')).toHaveLength(1)
      expect(await downloaded.exec('SELECT id FROM transactions')).toHaveLength(1)
    } finally {
      vi.useRealTimers()
      await downloaded?.close()
      await closeWorld(local)
      await closeWorld(old)
    }
  })
})
