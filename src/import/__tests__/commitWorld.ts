import { Database } from '@/db/Database'
import { runMigrations } from '@/db/migrations'
import { STAGING_MIGRATIONS } from '@/db/migrations/staging'
import { ImportLinesRepository } from '@/db/repositories/ImportLinesRepository'
import {
  ImportRulesRepository,
  type ImportRuleInput,
} from '@/db/repositories/ImportRulesRepository'
import { ImportStagingRepository } from '@/db/repositories/ImportStagingRepository'
import { TagsRepository } from '@/db/repositories/TagsRepository'
import { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import type { ImportLine } from '@/db/types'
import { newMigratedDb, seedTag } from '@/sync/__tests__/helpers'
import type { CommitDeps } from '../commit'
import { leavingRefs, leftAs, planCommit } from '../commitPlan'
import { writeCommit } from '../commit'
import { buildReview, tickedRefs, type ReviewSnapshot } from '../review'
import type { ParsedLine, Review, StagedFile, StagedTag } from '../types'
import { ACCOUNTS, snapshot, TAGS } from './reviewFixtures'

// The import's two databases for the commit's tests: the app's (accounts and tags of the review
// fixtures, with their ids) and the staging one, and a snapshot read from them as the store will
// read it (Task 19). Every value is made up.

const SEEDED = '2026-10-01T09:00:00.000Z'

export interface World {
  db: Database
  stagingDb: Database
  transactions: TransactionsRepository
  lines: ImportLinesRepository
  rules: ImportRulesRepository
  staging: ImportStagingRepository
  tags: TagsRepository
  deps: CommitDeps
}

export async function newWorld(): Promise<World> {
  const db = await newMigratedDb()
  const stagingDb = new Database()
  await stagingDb.init()
  await runMigrations(stagingDb, STAGING_MIGRATIONS)
  for (const a of ACCOUNTS) {
    await db.run(
      `INSERT INTO accounts (id, name, balance_currency, balance_value, balance_scale, is_cash, colour, icon,
         created_at_utc, updated_at_utc)
       VALUES (?, ?, ?, 0, 2, ?, '#000000', '{"kind":"set","set":"pi","name":"wallet"}', ?, ?)`,
      [a.id, a.name, a.balance.currency, a.is_cash ? 1 : 0, SEEDED, SEEDED],
    )
  }
  for (const t of TAGS) {
    await seedTag(db, {
      id: t.id,
      kind: t.kind,
      name: t.name,
      parentId: t.parent_id,
      created: SEEDED,
      updated: SEEDED,
    })
  }
  const transactions = new TransactionsRepository(db)
  const lines = new ImportLinesRepository(db)
  const rules = new ImportRulesRepository(db)
  const staging = new ImportStagingRepository(stagingDb)
  return {
    db,
    stagingDb,
    transactions,
    lines,
    rules,
    staging,
    tags: new TagsRepository(db),
    deps: { transactions, lines, rules, staging },
  }
}

export async function closeWorld(w: World): Promise<void> {
  await w.db.close()
  await w.stagingDb.close()
}

/** Stages a file's lines, its bytes made up from its name. */
export async function stage(
  w: World,
  file: StagedFile,
  lines: readonly ParsedLine[],
): Promise<Uint8Array> {
  const bytes = Uint8Array.from(
    new TextEncoder().encode(`${file.name}\n${lines.map((l) => l.text).join('\n')}`),
  )
  await w.staging.addFile(file, lines, bytes, null)
  return bytes
}

/** Every live line the table holds. */
export async function allLines(w: World): Promise<ImportLine[]> {
  return w.lines.inPeriod(
    ACCOUNTS.map((a) => a.id),
    new Date('2000-01-01T00:00:00.000Z'),
    new Date('2100-01-01T00:00:00.000Z'),
  )
}

/** The review's snapshot read from the two databases, as the store reads it. */
export async function snapshotOf(
  w: World,
  over: Partial<ReviewSnapshot> = {},
): Promise<ReviewSnapshot> {
  const accountIds = ACCOUNTS.map((a) => a.id)
  const recorded = await allLines(w)
  const linked = new Map()
  for (const r of recorded) {
    if (r.transaction_id === null) continue
    const t = await w.transactions.findById(r.transaction_id)
    if (t) linked.set(t.id, t)
  }
  const transactions = await w.transactions.listForImport(accountIds, '2000-01-01')
  return snapshot({
    files: await w.staging.files(),
    lines: await w.staging.lines(),
    newTags: (await w.staging.value<StagedTag[]>('new_tags')) ?? [],
    recorded,
    claimed: await w.lines.claimedTransactionIds(accountIds),
    rules: await w.rules.list(),
    transactions,
    around: transactions,
    linked,
    tags: await w.tags.listAll(),
    ...over,
  })
}

/** Plans an Import of what `refsOf` takes (Import selected by default) over the review as it is now. */
export async function planned(
  w: World,
  refsOf: (review: Review) => string[] = tickedRefs,
  stamp = '2026-11-20T10:00:00.000Z',
) {
  const s = await snapshotOf(w)
  const review = buildReview(s)
  const units = planCommit(review, refsOf(review), 'import', s, stamp)
  const leaving = leavingRefs(
    review,
    s,
    units.flatMap((u) => u.refs),
  )
  const rules = (await w.staging.value<ImportRuleInput[]>('rules')) ?? []
  const left = leftAs(s, [...units.flatMap((u) => u.refs), ...leaving])
  return { s, review, units, extras: { rules, leaving, left }, stamp }
}

/** Plans and writes an Import. */
export async function importNow(w: World, opts?: { maxBatch?: number }) {
  const p = await planned(w)
  const result = await writeCommit(w.deps, p.units, p.extras, p.stamp, 'review', opts)
  return { ...p, ...result }
}
