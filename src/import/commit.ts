// Writing an Import (design §6.3, §9.5, §14): the units `planCommit` made, in even batches. Each
// batch is one transaction of the app's database (its transactions, the lines it records, and,
// in the first, the staged rules and the new tags), then one transaction of the staging database
// that takes the batch's lines out of the review (Ignore selected puts them back, unticked, as
// lines ignored earlier: scope `ignored`) and marks their files imported. No transaction spans the
// two databases (no ATTACH, design §6.3).
//
// Why clearing staging after the main write is safe: should the staging step fail, or the tab
// close in between, the batch's lines stay staged though recorded. A repeated Import adds nothing
// for them: their keys find them in the table of lines, so the review shows them as seen before,
// and they leave staging then.

import type { SqlExecutor } from '../db/Database'
import type { Transaction } from '../db/types'
import type { UUID } from '../db/uuid'
import type { ImportLinesRepository } from '../db/repositories/ImportLinesRepository'
import {
  ruleId,
  type ImportRuleInput,
  type ImportRulesRepository,
} from '../db/repositories/ImportRulesRepository'
import {
  joinCommits,
  type FileMarker,
  type FormerLine,
  type ImportStagingRepository,
  type LastCommit,
} from '../db/repositories/ImportStagingRepository'
import { tagLinksIn, type TagLink } from '../db/repositories/TagsRepository'
import {
  liveTransactionIdsIn,
  storedTransactionsIn,
  type BulkWrite,
  type TransactionCreateInput,
  type TransactionsRepository,
  type TransactionUpdateInput,
} from '../db/repositories/TransactionsRepository'
import type { KeptPartAnswer, PartKey, StagedLine } from './types'
import { batchesOf, type CommitUnit } from './commitPlan'
import { resolvedRules, tagResolver } from './reviewSetup'

export interface CommitDeps {
  transactions: TransactionsRepository
  lines: ImportLinesRepository
  rules: ImportRulesRepository
  /** Over the staging database, never the app's. */
  staging: ImportStagingRepository
}

/**
 * The staged line unticked, the rest of its choice kept: what a line ignored by Ignore selected
 * stays staged as. Unticked in so many words, so no default ticks it again (a part answered
 * otherwise later makes it a line not recorded, which a default would tick).
 */
function unticked(l: StagedLine): StagedLine {
  return { ...l, choice: { ...l.choice, ticked: false } }
}

/** The file a staged line's ref names: refs are `<file id>:<position>` (`ImportStagingRepository.addFile`). */
function fileOf(ref: string): UUID {
  return ref.slice(0, ref.lastIndexOf(':')) as UUID
}
const filesOf = (refs: readonly string[]): UUID[] => [...new Set(refs.map(fileOf))]

/** Per file, the import lines its lines among `refs` left staging as (`leftAs`). */
function leftByFile(
  refs: readonly string[],
  left: Readonly<Record<string, readonly UUID[]>>,
): Map<UUID, UUID[]> {
  const byFile = new Map<UUID, UUID[]>()
  for (const ref of refs) {
    const ids = left[ref] ?? []
    if (ids.length > 0) byFile.set(fileOf(ref), [...(byFile.get(fileOf(ref)) ?? []), ...ids])
  }
  return byFile
}

/** The rows a unit patches: refused, with the unit, once deleted (a delete of a deleted row is no write). */
const patchedBy = (u: CommitUnit): UUID[] =>
  u.writes.flatMap((w) => (w.op === 'update' ? [w.id] : []))

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)))

// ---------- what the Import did, for its Undo (`last_commit`, design §9.6) ----------

/** A record of nothing done yet, at `stamp`. */
const emptyRecord = (stamp: string): LastCommit => ({
  stamp,
  created: [],
  added: [],
  deleted: [],
  recorded: [],
  rewritten: [],
  files: [],
  lines: [],
  left: [],
})

/** The transaction's fields, as a create input (every field it holds). */
function inputOf(t: Transaction): TransactionCreateInput {
  const { id: _id, created_at_utc: _c, updated_at_utc: _u, deleted_at_utc: _d, ...input } = t
  return input
}

/** The fields `patch` sets, with the values `t` holds in them. */
function valuesOf(t: Transaction, patch: TransactionUpdateInput): TransactionUpdateInput {
  const held = t as unknown as Record<string, unknown>
  const values: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(patch)) if (value !== undefined) values[key] = held[key]
  return values as TransactionUpdateInput
}

/**
 * What a batch's writes change in the app's database, read in its transaction before they are
 * made (`writes` as `writePlannedBatch` will make them): a create makes or revives a row, an update
 * changes the fields its patch sets (their values kept as they are now), a delete of a live row
 * takes the whole row away. A row `done` already holds stays as `done` has it: its first write in
 * this Import is the one Undo goes back from.
 */
async function writesIn(
  tx: SqlExecutor,
  writes: readonly BulkWrite[],
  done: LastCommit,
): Promise<Pick<LastCommit, 'created' | 'added' | 'deleted'>> {
  const out: Pick<LastCommit, 'created' | 'added' | 'deleted'> = {
    created: [],
    added: [],
    deleted: [],
  }
  const known = new Set<string>([...done.created, ...done.deleted.map((d) => d.transaction_id)])
  // The fields each row changed so far already holds: an earlier write's values stay.
  const held = new Map<string, Set<string>>()
  for (const a of done.added) held.set(a.transaction_id, new Set(Object.keys(a.values)))
  const stored = await storedTransactionsIn(
    tx,
    writes.map((w) => w.id),
  )
  for (const w of writes) {
    if (known.has(w.id)) continue
    const t = stored.get(w.id)
    if (w.op === 'create') {
      known.add(w.id)
      out.created.push(w.id)
    } else if (w.op === 'update' && t !== undefined) {
      const keys = held.get(w.id) ?? new Set<string>()
      const values = Object.fromEntries(
        Object.entries(valuesOf(t, w.patch)).filter(([key]) => !keys.has(key)),
      ) as TransactionUpdateInput
      for (const key of Object.keys(values)) keys.add(key)
      held.set(w.id, keys)
      if (Object.keys(values).length > 0) out.added.push({ transaction_id: w.id, values })
    } else if (w.op === 'delete' && t !== undefined && t.deleted_at_utc === null) {
      known.add(w.id)
      out.deleted.push({ transaction_id: w.id, input: inputOf(t) })
    }
  }
  return out
}

/**
 * The import lines a batch records or tombstones (`forgets`, MLOVER-03.8), read in its transaction
 * before they are written: those the table does not hold live are new to it (`recorded`: Undo
 * forgets them), the others are written over or tombstoned (`rewritten`: Undo puts them back as
 * they are now). The caller passes only live ids for a tombstone. A line `done` already holds stays.
 */
async function linesIn(
  tx: SqlExecutor,
  lines: ImportLinesRepository,
  ids: readonly UUID[],
  done: LastCommit,
): Promise<Pick<LastCommit, 'recorded' | 'rewritten'>> {
  const known = new Set<string>([...done.recorded, ...done.rewritten.map((l) => l.id)])
  const fresh = [...new Set(ids)].filter((id) => !known.has(id))
  const stored = new Map((await lines.storedIn(tx, fresh)).map((l) => [l.id as string, l]))
  const out: Pick<LastCommit, 'recorded' | 'rewritten'> = { recorded: [], rewritten: [] }
  for (const id of fresh) {
    const row = stored.get(id)
    if (row === undefined || row.deleted_at_utc !== null) {
      out.recorded.push(id)
      continue
    }
    const {
      decision: _log,
      created_at_utc: _c,
      updated_at_utc: _u,
      deleted_at_utc: _d,
      ...former
    } = row
    out.rewritten.push(former satisfies FormerLine)
  }
  return out
}

/**
 * What one batch did, as a part of the Import's record: the app's part read in its batch, staging's
 * in its step. A file it marks twice keeps the marker it had before the first (`joinCommits`:
 * the earlier wins), since the second gives this Import's own.
 */
function batchPart(
  stamp: string,
  app: Pick<LastCommit, 'created' | 'added' | 'deleted' | 'recorded' | 'rewritten' | 'rules'>,
  staged: { lines: StagedLine[]; left: ReadonlyMap<UUID, readonly UUID[]>; files: FileMarker[] },
): LastCommit {
  return joinCommits(
    { ...emptyRecord(stamp), ...app },
    {
      ...emptyRecord(stamp),
      lines: staged.lines,
      files: staged.files,
      left: [...staged.left].map(([file_id, ids]) => ({ file_id, ids: [...ids] })),
    },
  )
}

/**
 * A line the commit would write or take out of staging has no entry in `extras.left`: its file
 * would forget what the line left as, and a pending line of that file could then pair with its
 * own file's completed line (design §9.4). Nothing is written.
 */
export class LeftLinesMissingError extends Error {
  constructor(readonly ref: string) {
    super(
      `Line ${ref} has no entry in extras.left (leftAs over the committed and the leaving lines); nothing was written.`,
    )
    this.name = 'LeftLinesMissingError'
  }
}

/**
 * What a commit may take out of the review besides the lines it commits (design §9.5):
 * - `review`: Import selected and Import all as is, which read the whole review: the lines not
 *   offered (`extras.leaving`) leave staging too, and every file in review left with no line,
 *   one not recognised or not readable included, is marked imported.
 * - `lines`: Save now, which reads only its own lines: no other line leaves staging and no other
 *   file is marked, so `extras.leaving` must be empty.
 * - `ignored`: Ignore selected (design §9.5), as `lines`, but its lines stay staged, unticked: the
 *   review shows them, recorded as ignored, under Seen before as ignored earlier, where they can be
 *   ticked and imported, and the next Import selected takes them out as it does any line seen
 *   before and unticked. The record keeps them as they were; Undo leaves a line still staged as it
 *   is (`restoreIn`), so after Undo they come back unticked.
 */
export type CommitScope = 'review' | 'lines' | 'ignored'

/**
 * Writes the units in batches (`batchesOf`, `opts.maxBatch`), every row stamped `stamp`, minted
 * when Import was pressed. Per batch, in one transaction of the app's database: a unit whose row
 * was deleted since the review (by Pavel or a sync) is refused, read again there before anything
 * is written: it writes and records nothing, and its lines stay staged for the next review; the
 * rest are written (`writePlannedBatch`), their lines recorded. The first batch also saves the
 * staged rules (`extras.rules`) and makes the units' new tags, each once, those the tags table
 * holds left out; the tag ids the rules name are followed through merges first (staging is
 * another database: a merge does not rewrite them). Then, in one transaction of the staging
 * database, the batch's lines leave staging (with `ignored`, they are put back unticked), each file keeps the import lines they left as
 * (`extras.left`, from `leftAs`: a pending line still staged from it never pairs with one of them,
 * design §9.4), and their files are marked imported at `stamp`, each one `extras.kept` names keeping
 * those part answers (`StagedFile.kept_answers`: the answers its lines were imported under, which
 * the rest of its lines fall back on once these left); after
 * the last batch, the lines leaving unrecorded (`extras.leaving`) go too, their files and every
 * file in the review left with no line are marked, and the staged rules are cleared. No step
 * deletes a file: it stays on the device with its bytes until Pavel removes it (design §12.1).
 * So a part answer is kept only with lines that left: a batch refused keeps none for its files.
 *
 * For Undo (design §9.6, `undo.ts`), each batch reads, in its own transactions before it writes,
 * what it changes (the rows it creates, the fields it changes as they are, a row it deletes, the
 * import lines it records new, writes over or tombstones, the staged lines it takes out with their choices,
 * the files' markers with the kept answers they replace, the ids it adds to their `left_lines`),
 * and its staging step adds that as
 * its part of `last_commit` (`addToLastCommitIn`), for either scope. The first batch's part (or its
 * incomplete mark) replaces the record of the Import before, which stays until then: an Import
 * whose first batch is refused in the app's database, writing nothing, leaves the Undo of the one
 * before as it was. A batch whose staging step fails is written but missing from the record, which
 * is then marked `incomplete` (best effort), so that Import is never undone in part; should the
 * mark fail too on the first batch, the record of the Import before stays, and Undo by its stamp
 * still takes back exactly that Import.
 *
 * A line among the units' refs or `extras.leaving` with no entry in `extras.left` (an empty list
 * is an entry) refuses the whole commit before anything is written: the error
 * (`LeftLinesMissingError`) names the first such line, and `written` is empty.
 *
 * `scope` (required, so no caller falls into either by default) says which files the last step
 * marks: with `lines` and `ignored` only those of the committed lines, never another file left with
 * no line; such a commit given leaving lines is refused before anything is written.
 *
 * A batch that throws, in either step, stops the commit: the batches before it stay written, its
 * lines and the later ones stay staged (a staging step that throws leaves its batch written, out
 * of `last_commit`, and the record incomplete), and the error comes back with the units written;
 * the caller still takes in what they wrote.
 */
export async function writeCommit(
  deps: CommitDeps,
  units: readonly CommitUnit[],
  extras: {
    rules: (ImportRuleInput & { balance?: true })[]
    leaving: string[]
    left: Readonly<Record<string, readonly UUID[]>>
    /** By file id, the part answers each file keeps when its lines leave staging; none by default. */
    kept?: Readonly<Record<string, Readonly<Record<PartKey, KeptPartAnswer>>>>
  },
  stamp: string,
  scope: CommitScope,
  opts: { maxBatch?: number } = {},
): Promise<{ written: CommitUnit[]; error: Error | null }> {
  if (scope !== 'review' && extras.leaving.length > 0) {
    return {
      written: [],
      error: new Error('A commit of its own lines takes no other line out of the review.'),
    }
  }
  const forgotten = [...units.flatMap((u) => u.refs), ...extras.leaving].find(
    (ref) => !Object.prototype.hasOwnProperty.call(extras.left, ref),
  )
  if (forgotten !== undefined) return { written: [], error: new LeftLinesMissingError(forgotten) }
  const at = new Date(stamp)
  // With nothing to write, one empty batch still saves the rules and takes the leaving lines out.
  const batches = units.length === 0 ? [[]] : batchesOf(units, opts.maxBatch)
  const newTags = [
    ...new Map(units.flatMap((u) => u.newTags).map((t) => [t.id as string, t])).values(),
  ]
  const written: CommitUnit[] = []
  // What the batches written so far did, as each read it in its own transactions: kept in
  // staging as `last_commit` by each batch's staging step, for Undo (design §9.6).
  let record = emptyRecord(stamp)

  for (const [i, batch] of batches.entries()) {
    const first = i === 0
    const last = i === batches.length - 1
    let kept: CommitUnit[] = []
    let links: TagLink[] = []
    let app: Pick<
      LastCommit,
      'created' | 'added' | 'deleted' | 'recorded' | 'rewritten' | 'rules'
    > | null = null
    try {
      await deps.transactions.writePlannedBatch(
        async (tx) => {
          const live = await liveTransactionIdsIn(tx, batch.flatMap(patchedBy))
          kept = batch.filter((u) => patchedBy(u).every((id) => live.has(id)))
          const writes = kept.flatMap((u) => u.writes)
          app = { ...(await writesIn(tx, writes, record)), recorded: [], rewritten: [] }
          if (!first) return { writes, newTags: [] }
          links = await tagLinksIn(tx)
          const held = new Set<string>(links.map((t) => t.id))
          return { writes, newTags: newTags.filter((t) => !held.has(t.id)) }
        },
        stamp,
        async (tx) => {
          let rules: UUID[] = []
          if (first) {
            // The rules kept from a balance that no live rule held before: Undo may take them back.
            const fromBalance = extras.rules.filter((r) => r.balance === true).map(ruleId)
            const held = await deps.rules.liveAmongIn(tx, fromBalance)
            rules = fromBalance.filter((id) => !held.has(id))
            await deps.rules.saveIn(tx, resolvedRules(extras.rules, tagResolver(links)), stamp)
          }
          const records = kept.flatMap((u) => u.records)
          // A forgotten line that is no longer live here (a sync or another tab's Import got there
          // first) is already forgotten: it stays out of the record and out of the write.
          const wanted = kept.flatMap((u) => u.forgets ?? [])
          const forgets = (await deps.lines.storedIn(tx, wanted))
            .filter((l) => l.deleted_at_utc === null)
            .map((l) => l.id)
          app = {
            ...app!,
            ...(rules.length > 0 ? { rules } : {}),
            ...(await linesIn(
              tx,
              deps.lines,
              [...records.map((r) => r.id), ...forgets],
              record,
            )),
          }
          await deps.lines.recordIn(tx, records, stamp)
          await deps.lines.tombstoneIn(tx, forgets, stamp)
        },
      )
    } catch (e) {
      return { written, error: asError(e) }
    }
    written.push(...kept)

    try {
      record = await deps.staging.transaction(async (tx) => {
        const refs = kept.flatMap((u) => u.refs)
        const lines = await deps.staging.removeLinesIn(tx, refs)
        // Lines ignored stay in the review, unticked, as lines ignored earlier (`ignored`).
        if (scope === 'ignored') await deps.staging.restoreIn(tx, [], lines.map(unticked))
        const left = await deps.staging.rememberLeftIn(tx, leftByFile(refs, extras.left))
        const markers = await deps.staging.setImportedIn(tx, filesOf(refs), at, extras.kept)
        if (last) {
          lines.push(...(await deps.staging.removeLinesIn(tx, extras.leaving)))
          for (const [file, ids] of await deps.staging.rememberLeftIn(
            tx,
            leftByFile(extras.leaving, extras.left),
          )) {
            left.set(file, [...(left.get(file) ?? []), ...ids])
          }
          // Only a commit of the whole review marks the files it leaves with no line.
          const empty = scope === 'review' ? await deps.staging.emptyFilesIn(tx) : []
          const files = [...new Set([...filesOf(extras.leaving), ...empty])]
          markers.push(...(await deps.staging.setImportedIn(tx, files, at, extras.kept)))
          await deps.staging.valueIn(tx, 'rules', null)
        }
        // This batch's step adds its part to the record: a later batch refused leaves the record
        // of the batches written.
        const part = batchPart(stamp, app!, { lines, left, files: markers })
        await deps.staging.addToLastCommitIn(tx, part)
        return joinCommits(record, part)
      })
    } catch (e) {
      // This batch is written but not in the record: it is marked incomplete, so Undo is never
      // offered for part of the Import. Best effort: staging may be failing still.
      try {
        await deps.staging.transaction((tx) =>
          deps.staging.addToLastCommitIn(tx, { ...emptyRecord(stamp), incomplete: true }),
        )
      } catch {
        // The step's own error is the one to give.
      }
      return { written, error: asError(e) }
    }
  }
  return { written, error: null }
}
