import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { summaryOf } from '@/db/repositories/ImportStagingRepository'
import type { UUID } from '@/db/uuid'
import { writeCommit } from '../commit'
import type { CommitUnit } from '../commitPlan'
import type { DecisionLog } from '../types'
import { undoBlockedIn, undoImport } from '../undo'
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
})
