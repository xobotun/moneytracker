// Undo of an import (design §9.6): it takes back exactly what the last Import did, as `writeCommit`
// kept it in `last_commit`, while nothing has changed those rows since. First one batch of the
// app's database (`writePlannedBatch`): the transactions it created are deleted, the fields it
// changed get their values back, a row it deleted comes back (with the moves of its spread that
// went with it), the import lines new to the table are forgotten (their decision records marked
// undone) and those it wrote over are put back as they were; balances and budget counts go with
// it. Then one transaction of the staging database puts the lines back into the review, gives each
// file its former marker, takes out of each file's `left_lines` what the Import added, and forgets
// the record. No transaction spans the two databases: should the staging step fail, the import is
// still undone in the app, and dropping its files again brings its lines back (a kept file not in
// review is read into it again).

import type { SqlExecutor } from '../db/Database'
import { redirectIds, redirectParts, type TagRedirects } from '../db/tagReferences'
import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type { ImportLinesRepository } from '../db/repositories/ImportLinesRepository'
import type { ImportRulesRepository } from '../db/repositories/ImportRulesRepository'
import {
  summaryOf,
  type ImportStagingRepository,
  type LastCommit,
  type LastCommitSummary,
} from '../db/repositories/ImportStagingRepository'
import { tagLinksIn, type TagLink } from '../db/repositories/TagsRepository'
import type {
  BulkWrite,
  TransactionsRepository,
  TransactionUpdateInput,
} from '../db/repositories/TransactionsRepository'
import { withoutKeptEdit } from './keptEdit'
import { tagResolver } from './reviewSetup'
import type { StagedLine } from './types'

/** Why Undo is not offered (design §9.6): the words the page shows, and the error a refused Undo gives. */
export const UNDO_BLOCKED =
  'Undo takes back exactly what this import did, while nothing has changed those rows since; it goes once you edit one of them or a sync brings changes.'

/** Why an Import whose record is incomplete (a batch written, its staging step failed) is never undone. */
export const UNDO_INCOMPLETE =
  'This import cannot be undone: part of what it did could not be kept for Undo.'

/** Why Undo of an Import another has gone in after is refused: only the last one can be undone. */
export const UNDO_SUPERSEDED =
  'This import can no longer be undone: only the last import can, and another went in after it.'

/** The last Import cannot be undone (a row it wrote changed since, or its record is incomplete): nothing is undone. */
export class UndoBlockedError extends Error {
  constructor(reason: string = UNDO_BLOCKED) {
    super(reason)
    this.name = 'UndoBlockedError'
  }
}

/** The Import asked for is not the last one: nothing is undone. */
export class UndoSupersededError extends Error {
  constructor() {
    super(UNDO_SUPERSEDED)
    this.name = 'UndoSupersededError'
  }
}

/** No Import to undo: none kept, or its Undo done. */
export class NothingToUndoError extends Error {
  constructor() {
    super('There is no import to undo.')
    this.name = 'NothingToUndoError'
  }
}

export interface UndoDeps {
  transactions: TransactionsRepository
  lines: ImportLinesRepository
  /** The import rules, which Undo takes back the ones the Import kept from a balance of (MTKR-337). */
  rules: ImportRulesRepository
  /** Over the staging database, never the app's. */
  staging: ImportStagingRepository
}

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)))

/** SQL: `column` is one of the JSON array parameter's values. */
const IN_LIST = (column: string) => `${column} IN (SELECT value FROM json_each(?))`

type Stamps = { id: string; updated_at_utc: string; deleted_at_utc: string | null }

async function stampsIn(
  ex: SqlExecutor,
  table: string,
  ids: readonly string[],
): Promise<Map<string, Stamps>> {
  if (ids.length === 0) return new Map()
  const rows = await ex.exec<Stamps>(
    `SELECT id, updated_at_utc, deleted_at_utc FROM ${table} WHERE ${IN_LIST('id')}`,
    [JSON.stringify(ids)],
  )
  return new Map(rows.map((r) => [r.id, r]))
}

/**
 * Why the last Import cannot be undone, read in `ex` (the app's database, or a transaction of it);
 * null when it can. Its record must be complete (`UNDO_INCOMPLETE` otherwise), and every row it
 * created or changed is live and still carries its stamp, every row it deleted is still deleted at
 * its stamp, and every import line it recorded or wrote over is live and still carries its stamp, or, for one it
 * wrote over, was tombstoned by it and is still deleted at its stamp (`UNDO_BLOCKED` otherwise): nothing has edited them since, by Pavel or a sync. It reads the
 * record's summary only (`LastCommitSummary`, `summaryOf` for a whole record).
 *
 * A row or line this database does not hold (its database replaced since, say) blocks Undo with
 * `missingBlocks`, as the store offers it; without, it is not judged here, and Undo's batch refuses
 * it as a hard error (`Transaction <id> not found`), as `writeBatch` does.
 */
export async function undoBlockedIn(
  ex: SqlExecutor,
  last: LastCommitSummary,
  opts: { missingBlocks?: boolean } = {},
): Promise<string | null> {
  if (last.incomplete) return UNDO_INCOMPLETE
  const missing = opts.missingBlocks === true
  const asLeft = (r: Stamps | undefined) =>
    r === undefined ? !missing : r.deleted_at_utc === null && r.updated_at_utc === last.stamp
  const transactions = await stampsIn(ex, 'transactions', [
    ...last.created,
    ...last.added,
    ...last.deleted,
  ])
  for (const id of [...last.created, ...last.added]) {
    if (!asLeft(transactions.get(id))) return UNDO_BLOCKED
  }
  for (const id of last.deleted) {
    const r = transactions.get(id)
    if (
      r === undefined ? missing : r.deleted_at_utc !== last.stamp || r.updated_at_utc !== last.stamp
    ) {
      return UNDO_BLOCKED
    }
  }
  const lines = await stampsIn(ex, 'import_lines', [...last.recorded, ...last.rewritten])
  for (const id of last.recorded) {
    if (!asLeft(lines.get(id))) return UNDO_BLOCKED
  }
  // A rewritten line may also be the Import's own tombstone (`forgets`, MLOVER-03.8): deleted at its stamp.
  for (const id of last.rewritten) {
    const r = lines.get(id)
    const tombstoned =
      r !== undefined && r.deleted_at_utc === last.stamp && r.updated_at_utc === last.stamp
    if (!tombstoned && !asLeft(r)) return UNDO_BLOCKED
  }
  return null
}

/** Each tag merged into another, to the live tag at the end of its chain (`tagResolver`). */
function redirectsOf(links: readonly TagLink[]): TagRedirects {
  const resolve = tagResolver(links)
  const out = new Map<ShortId, ShortId>()
  for (const t of links) {
    const to = resolve(t.id)
    if (to !== null && to !== t.id) out.set(t.id, to)
  }
  return out
}

/**
 * A transaction's fields with their tag ids followed through merges made since the Import (a merge
 * another device made reaches this one by sync, which moves the rows' references without a stamp):
 * two parts of one category become one. A tag deleted, not merged, stays as it is.
 */
function followed<T extends TransactionUpdateInput>(values: T, redirects: TagRedirects): T {
  if (redirects.size === 0) return values
  const out: T = { ...values }
  if (values.categories) out.categories = redirectParts(values.categories, redirects)
  if (values.tags) out.tags = redirectIds(values.tags, redirects)
  for (const key of ['merchant_id', 'location_id', 'journey_id'] as const) {
    const id = values[key]
    if (id) out[key] = redirects.get(id) ?? id
  }
  return out
}

/** The staged line with its kept edit's tag ids followed through merges made since (staging is another database). */
function withEditFollowed(line: StagedLine, redirects: TagRedirects): StagedLine {
  const edit = line.choice?.edit
  if (edit === undefined || redirects.size === 0) return line
  return {
    ...line,
    choice: { ...line.choice, edit: { ...edit, input: followed(edit.input, redirects) } },
  }
}

/** Throws as `writeBatch` does for a transaction this database never held, and likewise for an import line. */
async function assertHeldIn(tx: SqlExecutor, last: LastCommit): Promise<void> {
  const deleted = await stampsIn(
    tx,
    'transactions',
    last.deleted.map((d) => d.transaction_id),
  )
  for (const { transaction_id } of last.deleted) {
    if (!deleted.has(transaction_id)) throw new Error(`Transaction ${transaction_id} not found`)
  }
  const ids = [...last.recorded, ...last.rewritten.map((l) => l.id)]
  const lines = await stampsIn(tx, 'import_lines', ids)
  for (const id of ids) if (!lines.has(id)) throw new Error(`Import line ${id} not found`)
}

/**
 * Undoes the Import stamped `importStamp`, itself stamped `stamp`. Only the last Import can be:
 * with another record kept, `UndoSupersededError`, and nothing is written. In one batch of the
 * app's database, which first reads again that nothing changed since and the record is complete
 * (`undoBlockedIn`; else `UndoBlockedError` with its reason): the transactions it
 * created are deleted (one already deleted stays as it is; one this database never held is a hard
 * error, as `writeBatch` gives it), the fields it changed get back their values, the rows it
 * deleted come back with the moves of their spreads that went with them, its new import lines are forgotten (`forgetIn`: the decision log stays, its
 * record marked undone) and the lines it wrote over are put back (`putBackIn`). Tag ids in what is
 * written back follow merges made since. Any throw undoes nothing, and the record stays.
 *
 * Then, in one transaction of the staging database, if the record is still the one undone: the
 * lines go back into the review with their choices (kept edits' tag ids followed through merges),
 * except a removed file's, and a kept edit made with a removed file's line goes, with the tick
 * keeping it gave (`withoutKeptEdit`); each file gets back its marker (only that: answers given
 * since stay); the import lines the Import added to the files' `left_lines` are taken out; the
 * record is cleared. The import rules it kept from a CSV's balance (`LastCommit.rules`) are
 * removed in the app's batch, each only while it still carries the Import's stamp (MTKR-337). A failure there comes back as `stagingError`: the import is undone all the
 * same.
 */
export async function undoImport(
  deps: UndoDeps,
  importStamp: string,
  stamp: string,
): Promise<{ undone: LastCommit; stagingError: Error | null; rulesRemoved: number }> {
  const last = await deps.staging.lastCommit()
  if (last === null) throw new NothingToUndoError()
  if (last.stamp !== importStamp) throw new UndoSupersededError()
  let redirects: TagRedirects = new Map()
  let removedRules: UUID[] = []
  await deps.transactions.writePlannedBatch(
    async (tx) => {
      const why = await undoBlockedIn(tx, summaryOf(last))
      if (why !== null) throw new UndoBlockedError(why)
      await assertHeldIn(tx, last)
      redirects = redirectsOf(await tagLinksIn(tx))
      // Never filtered by liveness: a row already deleted is a no-op of the batch, and one this
      // database never held a hard error.
      const writes: BulkWrite[] = [
        ...last.created.map((id): BulkWrite => ({ op: 'delete', id })),
        ...last.added.map(
          (a): BulkWrite => ({
            op: 'update',
            id: a.transaction_id,
            patch: followed(a.values, redirects),
          }),
        ),
        // A row it deleted comes back with the moves of its spread that went with it (PILE-08.9).
        ...last.deleted.map(
          (d): BulkWrite => ({
            op: 'create',
            id: d.transaction_id,
            input: followed(d.input, redirects),
            withSpread: true,
          }),
        ),
      ]
      return { writes, newTags: [] }
    },
    stamp,
    async (tx) => {
      await deps.lines.forgetIn(tx, last.recorded, stamp)
      await deps.lines.putBackIn(tx, last.rewritten, last.stamp, stamp)
      // The rules it kept from a CSV's balance go, each only while it is as the Import left it
      // (live, with its stamp): a rule edited, answered again or deleted since is not touched, and
      // none is ever brought back (MTKR-337).
      removedRules = await deps.rules.removeWrittenIn(tx, last.rules ?? [], last.stamp, stamp)
    },
  )

  const rulesRemoved = removedRules.length
  try {
    await deps.staging.transaction(async (tx) => {
      // Remembered on this device: these tombstones are not the user's deletions, so the balance
      // keeps the rules again (`UNDONE_RULES`, MTKR-337).
      if (removedRules.length > 0) {
        const was =
          (await deps.staging.readValueIn<Record<string, string>>(tx, 'undone_rules')) ?? {}
        await deps.staging.valueIn(tx, 'undone_rules', {
          ...was,
          ...Object.fromEntries(removedRules.map((id) => [id, stamp])),
        })
      }
      const kept = await deps.staging.lastCommitIn(tx)
      // Another Import or Undo since (another tab): its record is not this one's to clear.
      if (kept === null || kept.stamp !== last.stamp) return
      await deps.staging.restoreIn(
        tx,
        kept.files,
        kept.lines.map((l) => withEditFollowed(l, redirects)),
        withoutKeptEdit,
      )
      await deps.staging.forgetLeftIn(
        tx,
        new Map(kept.left.map((l): [UUID, UUID[]] => [l.file_id, l.ids])),
      )
      await deps.staging.setLastCommitIn(tx, null)
    })
  } catch (e) {
    return { undone: last, stagingError: asError(e), rulesRemoved }
  }
  return { undone: last, stagingError: null, rulesRemoved }
}
