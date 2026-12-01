// Writing an Import (design §6.3, §9.5, §14): the units `planCommit` made, in even batches. Each
// batch is one transaction of the app's database (its transactions, the lines it records, and,
// in the first, the staged rules and the new tags), then one transaction of the staging database
// that takes the batch's lines out of the review and marks their files imported. No transaction
// spans the two databases (no ATTACH, design §6.3).
//
// Why clearing staging after the main write is safe: should the staging step fail, or the tab
// close in between, the batch's lines stay staged though recorded. A repeated Import adds nothing
// for them: their keys find them in the table of lines, so the review shows them as seen before,
// and they leave staging then.

import type { UUID } from '../db/uuid'
import type { ImportLinesRepository } from '../db/repositories/ImportLinesRepository'
import type { ImportRuleInput, ImportRulesRepository } from '../db/repositories/ImportRulesRepository'
import type { FileMarker, ImportStagingRepository } from '../db/repositories/ImportStagingRepository'
import { tagLinksIn, type TagLink } from '../db/repositories/TagsRepository'
import {
  liveTransactionIdsIn,
  type TransactionsRepository,
} from '../db/repositories/TransactionsRepository'
import { batchesOf, type CommitUnit } from './commitPlan'
import { resolvedRules, tagResolver } from './reviewSetup'

export interface CommitDeps {
  transactions: TransactionsRepository
  lines: ImportLinesRepository
  rules: ImportRulesRepository
  /** Over the staging database, never the app's. */
  staging: ImportStagingRepository
}

/** The file a staged line's ref names: refs are `<file id>:<position>` (`ImportStagingRepository.addFile`). */
function fileOf(ref: string): UUID {
  return ref.slice(0, ref.lastIndexOf(':')) as UUID
}
const filesOf = (refs: readonly string[]): UUID[] => [...new Set(refs.map(fileOf))]

/** Per file, the import lines its lines among `refs` left staging as (`leftAs`). */
function leftByFile(refs: readonly string[], left: Readonly<Record<string, readonly UUID[]>>): Map<UUID, UUID[]> {
  const byFile = new Map<UUID, UUID[]>()
  for (const ref of refs) {
    const ids = left[ref] ?? []
    if (ids.length > 0) byFile.set(fileOf(ref), [...(byFile.get(fileOf(ref)) ?? []), ...ids])
  }
  return byFile
}

/** The rows a unit patches: refused, with the unit, once deleted (a delete of a deleted row is no write). */
const patchedBy = (u: CommitUnit): UUID[] => u.writes.flatMap((w) => (w.op === 'update' ? [w.id] : []))

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)))

/**
 * A line the commit would write or take out of staging has no entry in `extras.left`: its file
 * would forget what the line left as, and a pending line of that file could then pair with its
 * own file's completed line (design §9.4). Nothing is written.
 */
export class LeftLinesMissingError extends Error {
  constructor(readonly ref: string) {
    super(`Line ${ref} has no entry in extras.left (leftAs over the committed and the leaving lines); nothing was written.`)
    this.name = 'LeftLinesMissingError'
  }
}

/**
 * What a commit may take out of the review besides the lines it commits (design §9.5):
 * - `review`: Import selected and Import all as is, which read the whole review: the lines not
 *   offered (`extras.leaving`) leave staging too, and every file in review left with no line,
 *   one not recognised or not readable included, is marked imported.
 * - `lines`: Save now and Ignore selected, which read only their own lines: no other line leaves
 *   staging and no other file is marked, so `extras.leaving` must be empty.
 */
export type CommitScope = 'review' | 'lines'

/**
 * Writes the units in batches (`batchesOf`, `opts.maxBatch`), every row stamped `stamp`, minted
 * when Import was pressed. Per batch, in one transaction of the app's database: a unit whose row
 * was deleted since the review (by Pavel or a sync) is refused, read again there before anything
 * is written: it writes and records nothing, and its lines stay staged for the next review; the
 * rest are written (`writePlannedBatch`), their lines recorded. The first batch also saves the
 * staged rules (`extras.rules`) and makes the units' new tags, each once, those the tags table
 * holds left out; the tag ids the rules name are followed through merges first (staging is
 * another database: a merge does not rewrite them). Then, in one transaction of the staging
 * database, the batch's lines leave staging, each file keeps the import lines they left as
 * (`extras.left`, from `leftAs`: a pending line still staged from it never pairs with one of them,
 * design §9.4), and their files are marked imported at `stamp`; after
 * the last batch, the lines leaving unrecorded (`extras.leaving`) go too, their files and every
 * file in the review left with no line are marked, and the staged rules are cleared. No step
 * deletes a file: it stays on the device with its bytes until Pavel removes it (design §12.1).
 *
 * A line among the units' refs or `extras.leaving` with no entry in `extras.left` (an empty list
 * is an entry) refuses the whole commit before anything is written: the error
 * (`LeftLinesMissingError`) names the first such line, and `written` is empty.
 *
 * `scope` (required, so no caller falls into either by default) says which files the last step
 * marks: with `lines` only those of the committed lines, never another file left with no line; a
 * `lines` commit given leaving lines is refused before anything is written.
 *
 * A batch that throws, in either step, stops the commit: the batches before it stay written, its
 * lines and the later ones stay staged (a staging step that throws leaves its batch written), and
 * the error comes back with the units written; the caller still takes in what they wrote.
 */
export async function writeCommit(
  deps: CommitDeps,
  units: readonly CommitUnit[],
  extras: { rules: ImportRuleInput[]; leaving: string[]; left: Readonly<Record<string, readonly UUID[]>> },
  stamp: string,
  scope: CommitScope,
  opts: { maxBatch?: number } = {},
): Promise<{ written: CommitUnit[]; error: Error | null }> {
  if (scope === 'lines' && extras.leaving.length > 0) {
    return { written: [], error: new Error('A commit of its own lines takes no other line out of the review.') }
  }
  const forgotten = [...units.flatMap((u) => u.refs), ...extras.leaving].find((ref) => !Object.prototype.hasOwnProperty.call(extras.left, ref))
  if (forgotten !== undefined) return { written: [], error: new LeftLinesMissingError(forgotten) }
  const at = new Date(stamp)
  // With nothing to write, one empty batch still saves the rules and takes the leaving lines out.
  const batches = units.length === 0 ? [[]] : batchesOf(units, opts.maxBatch)
  const newTags = [...new Map(units.flatMap((u) => u.newTags).map((t) => [t.id as string, t])).values()]
  const written: CommitUnit[] = []
  // Each file's imported marker as it was before this Import: the first batch to mark it tells.
  const formerMarkers = new Map<string, FileMarker>()

  for (const [i, batch] of batches.entries()) {
    const first = i === 0
    const last = i === batches.length - 1
    let kept: CommitUnit[] = []
    let links: TagLink[] = []
    try {
      await deps.transactions.writePlannedBatch(
        async (tx) => {
          const live = await liveTransactionIdsIn(tx, batch.flatMap(patchedBy))
          kept = batch.filter((u) => patchedBy(u).every((id) => live.has(id)))
          const writes = kept.flatMap((u) => u.writes)
          if (!first) return { writes, newTags: [] }
          links = await tagLinksIn(tx)
          const held = new Set<string>(links.map((t) => t.id))
          return { writes, newTags: newTags.filter((t) => !held.has(t.id)) }
        },
        stamp,
        async (tx) => {
          if (first) await deps.rules.saveIn(tx, resolvedRules(extras.rules, tagResolver(links)), stamp)
          await deps.lines.recordIn(
            tx,
            kept.flatMap((u) => u.records),
            stamp,
          )
        },
      )
    } catch (e) {
      return { written, error: asError(e) }
    }
    written.push(...kept)

    try {
      const markers: FileMarker[] = []
      await deps.staging.transaction(async (tx) => {
        const refs = kept.flatMap((u) => u.refs)
        await deps.staging.removeLinesIn(tx, refs)
        await deps.staging.rememberLeftIn(tx, leftByFile(refs, extras.left))
        markers.push(...(await deps.staging.setImportedIn(tx, filesOf(refs), at)))
        if (!last) return
        await deps.staging.removeLinesIn(tx, extras.leaving)
        await deps.staging.rememberLeftIn(tx, leftByFile(extras.leaving, extras.left))
        // Only a commit of the whole review marks the files it leaves with no line.
        const empty = scope === 'review' ? await deps.staging.emptyFilesIn(tx) : []
        const files = [...new Set([...filesOf(extras.leaving), ...empty])]
        markers.push(...(await deps.staging.setImportedIn(tx, files, at)))
        await deps.staging.valueIn(tx, 'rules', null)
        // Undo (Task 20) keeps what this Import did here, in this last step: `setLastCommitIn`
        // with the files' markers as they were (`formerMarkers`, completed by this step's).
      })
      for (const m of markers) if (!formerMarkers.has(m.id)) formerMarkers.set(m.id, m)
    } catch (e) {
      return { written, error: asError(e) }
    }
  }
  return { written, error: null }
}
