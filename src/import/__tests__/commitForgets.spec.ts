import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { summaryOf } from '@/db/repositories/ImportStagingRepository'
import type { UUID } from '@/db/uuid'
import { writeCommit } from '../commit'
import type { CommitUnit } from '../commitPlan'
import type { DecisionLog } from '../types'
import { UNDO_BLOCKED, undoBlockedIn, undoImport } from '../undo'
import { allLines, closeWorld, importNow, newWorld, stage, type World } from './commitWorld'
import { csv, csvFile, GROCERIES } from './reviewFixtures'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'

const CORNER: ImportRuleInput = {
  source: null,
  account_id: null,
  pattern: { type: 'text', text: 'Corner Shop', prefix: false, kind: null, sign: null },
  outcome: { category_id: GROCERIES },
}

// The tombstone a unit's `forgets` writes (MLOVER-03.8), over the two databases of the commit's tests.

const TOMBSTONE_AT = '2026-12-01T10:00:00.000Z'
const UNDONE = '2026-12-01T10:05:00.000Z'

let w: World
beforeEach(async () => {
  w = await newWorld()
  await w.rules.saveIn(w.db, [CORNER], '2026-10-01T09:00:00.000Z')
})
afterEach(async () => {
  await closeWorld(w)
})

const forgetting = (ids: UUID[]): CommitUnit => ({
  refs: [],
  writes: [],
  records: [],
  newTags: [],
  forgets: ids,
  outcome: 'recorded',
})
const lineRow = async (id: UUID) =>
  (await w.db.exec<Record<string, unknown>>('SELECT * FROM import_lines WHERE id = ?', [id]))[0]!

/** One imported line, then an Import whose unit forgets it. */
async function importThenForget() {
  await stage(w, csvFile(), [csv(0, '2026-11-07 18:30:20', -3120, 'Corner Shop')])
  await importNow(w)
  const [line] = await allLines(w)
  const held = await lineRow(line!.id)
  const out = await writeCommit(
    w.deps,
    [forgetting([line!.id])],
    { rules: [], leaving: [], left: {} },
    TOMBSTONE_AT,
    'review',
  )
  expect(out.error).toBeNull()
  return { id: line!.id, held }
}

describe('a unit that forgets recorded lines', () => {
  it("MLOVER-03.8 a unit's forgets are tombstoned with the Import's stamp, their logs untouched", async () => {
    const { id, held } = await importThenForget()
    expect(await lineRow(id)).toEqual({
      ...held,
      deleted_at_utc: TOMBSTONE_AT,
      updated_at_utc: TOMBSTONE_AT,
    })
    const last = await w.staging.lastCommit()
    expect(last!.rewritten.map((l) => l.id)).toEqual([id])
    expect(last!.recorded).toEqual([])
  })

  it('MLOVER-10.1 undoBlockedIn gives null for an Import whose only change since is its own tombstone', async () => {
    await importThenForget()
    expect(await undoBlockedIn(w.db, summaryOf((await w.staging.lastCommit())!))).toBeNull()
  })

  it('MLOVER-10.1 undoImport brings a tombstoned line back live, as it was', async () => {
    const { id, held } = await importThenForget()
    await undoImport(w.deps, TOMBSTONE_AT, UNDONE)
    expect(await lineRow(id)).toEqual({ ...held, updated_at_utc: UNDONE })
    const log = JSON.parse(String((await lineRow(id)).decision)) as DecisionLog
    expect(log.records.map((r) => r.undone_at)).toEqual([undefined])
  })

  it('a unit without forgets writes the same record as before', async () => {
    await stage(w, csvFile(), [csv(0, '2026-11-07 18:30:20', -3120, 'Corner Shop')])
    const out = await importNow(w)
    expect(out.units.every((u) => u.forgets === undefined)).toBe(true)
    const last = await w.staging.lastCommit()
    expect(last!.rewritten).toEqual([])
    expect(last!.recorded).toHaveLength(1)
  })
  it('MLOVER-10.1 undoBlockedIn blocks once the tombstoned line was edited since, deleted still', async () => {
    const { id } = await importThenForget()
    await w.db.run('UPDATE import_lines SET updated_at_utc = ? WHERE id = ?', [UNDONE, id])
    expect(await undoBlockedIn(w.db, summaryOf((await w.staging.lastCommit())!))).toBe(UNDO_BLOCKED)
  })

  it('MLOVER-10.1 undoBlockedIn blocks once the tombstoned line was revived by a later edit', async () => {
    const { id } = await importThenForget()
    await w.db.run(
      'UPDATE import_lines SET deleted_at_utc = NULL, updated_at_utc = ? WHERE id = ?',
      [UNDONE, id],
    )
    expect(await undoBlockedIn(w.db, summaryOf((await w.staging.lastCommit())!))).toBe(UNDO_BLOCKED)
  })

  it('a second commit forgetting the same line keeps the first tombstone stamp', async () => {
    const { id } = await importThenForget()
    const out = await writeCommit(
      w.deps,
      [forgetting([id])],
      { rules: [], leaving: [], left: {} },
      UNDONE,
      'review',
    )
    expect(out.error).toBeNull()
    const row = await lineRow(id)
    expect([row.deleted_at_utc, row.updated_at_utc]).toEqual([TOMBSTONE_AT, TOMBSTONE_AT])
  })

  it('a unit forgetting one line leaves the other recorded lines live', async () => {
    await stage(w, csvFile(), [
      csv(0, '2026-11-07 18:30:20', -3120, 'Corner Shop'),
      csv(1, '2026-11-08 18:30:20', -500, 'Corner Shop'),
    ])
    await importNow(w)
    const [a, b] = await allLines(w)
    await writeCommit(
      w.deps,
      [forgetting([a!.id])],
      { rules: [], leaving: [], left: {} },
      TOMBSTONE_AT,
      'review',
    )
    expect((await lineRow(a!.id)).deleted_at_utc).toBe(TOMBSTONE_AT)
    expect((await lineRow(b!.id)).deleted_at_utc).toBeNull()
  })

  it('a bank Import with no forgets undoes as before: its recorded line is forgotten, marked undone', async () => {
    await stage(w, csvFile(), [csv(0, '2026-11-07 18:30:20', -3120, 'Corner Shop')])
    await importNow(w)
    const [line] = await allLines(w)
    const last = (await w.staging.lastCommit())!
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBeNull()
    await undoImport(w.deps, last.stamp, UNDONE)
    const log = JSON.parse(String((await lineRow(line!.id)).decision)) as DecisionLog
    expect(log.records[log.records.length - 1]!.undone_at).toBe(UNDONE)
    expect((await lineRow(line!.id)).deleted_at_utc).toBe(UNDONE)
  })

  it('a forgotten line already deleted when the batch runs stays out of the record and keeps its stamp', async () => {
    await stage(w, csvFile(), [csv(0, '2026-11-07 18:30:20', -3120, 'Corner Shop')])
    await importNow(w)
    const [line] = await allLines(w)
    const SYNCED = '2026-11-30T10:00:00.000Z'
    await w.db.run(
      'UPDATE import_lines SET deleted_at_utc = ?1, updated_at_utc = ?1 WHERE id = ?2',
      [SYNCED, line!.id],
    )
    const out = await writeCommit(
      w.deps,
      [forgetting([line!.id])],
      { rules: [], leaving: [], left: {} },
      TOMBSTONE_AT,
      'review',
    )
    expect(out.error).toBeNull()
    expect(await lineRow(line!.id)).toMatchObject({
      deleted_at_utc: SYNCED,
      updated_at_utc: SYNCED,
    })
    const last = (await w.staging.lastCommit())!
    expect(last.recorded).toEqual([])
    expect(last.rewritten).toEqual([])
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBeNull()
    await undoImport(w.deps, TOMBSTONE_AT, UNDONE)
    expect(await lineRow(line!.id)).toMatchObject({ deleted_at_utc: SYNCED })
  })

  it('a forgotten id the table never held stays out of the record, and Undo does not throw', async () => {
    const ghost = '00000000-0000-4000-8000-000000000001' as UUID
    const out = await writeCommit(
      w.deps,
      [forgetting([ghost])],
      { rules: [], leaving: [], left: {} },
      TOMBSTONE_AT,
      'review',
    )
    expect(out.error).toBeNull()
    const last = (await w.staging.lastCommit())!
    expect(last.recorded).toEqual([])
    expect(last.rewritten).toEqual([])
    expect(await undoBlockedIn(w.db, summaryOf(last))).toBeNull()
    await expect(undoImport(w.deps, TOMBSTONE_AT, UNDONE)).resolves.toBeDefined()
  })
})
