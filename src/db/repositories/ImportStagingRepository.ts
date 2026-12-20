import type {
  AccountHints,
  FileFormat,
  KeptEdit,
  KeptPartAnswer,
  LineChoice,
  ParsedFile,
  ParsedLine,
  PartAnswer,
  PartKey,
  StagedFile,
  StagedLine,
  StagedValueKey,
} from '@/import/types'
import { isMoneyLoverFile } from '@/import/moneylover/types'
import type { Database, SqlExecutor } from '../Database'
import { localMoment, type LocalMoment } from '../LocalMoment'
import { moneyAmount, type MoneyAmount } from '../MoneyAmount'
import type { CategoryPart } from '../types'
import {
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  instantToNullableColumn,
  jsonArrayFromColumn,
  jsonObjectFromColumn,
  jsonObjectToColumn,
  uuidFromColumn,
  uuidFromNullableColumn,
} from '../columnMappers'
import type { UUID } from '../uuid'
import type { ImportLineWrite } from './ImportLinesRepository'
import type { TransactionCreateInput, TransactionUpdateInput } from './TransactionsRepository'

// The import's review in progress (design §6.3), in the staging database: a
// second SQLite database on this device (`STAGING_MIGRATIONS`), never the
// app's, so nothing here is synced, hashed, merged or uploaded. The two
// databases are never in one transaction: a commit writes the app's database
// first, then takes its lines out of staging here (Ignore selected puts them
// back, unticked: `writeCommit`'s `ignored` scope).
//
// A dropped file stays here with its bytes after its lines are imported,
// until the user removes it, so it can be downloaded again under its name
// (design §12.1). Its bytes have a table of their own
// (`import_staged_contents`), written once when it is staged, so an answer
// about the file never rewrites them. A file is in the review while it has
// staged lines or has never been imported (a file that could not be read has
// no lines, and shows its note there).

type StagedFileRow = {
  id: string
  name: string
  format: string
  content_hash: string
  added_at_utc: string
  zone: string
  zone_source: string
  answers: string
  hints: string
  linked_to: string | null
  note: string | null
  left_lines: string
  kept_answers: string
}

type StagedLineRow = {
  ref: string
  file_id: string
  line: string
  choice: string | null
}

/** The fields of a staged file `updateFile` writes: those it names; the others stay. */
export type StagedFilePatch = Partial<
  Pick<StagedFile, 'zone' | 'zone_source' | 'answers' | 'kept_answers' | 'linked_to' | 'note'>
>

/** A file kept on this device, as the "Files on this device" list shows it (design §12.1). */
export interface KeptFile {
  id: UUID
  name: string
  format: FileFormat
  period: { from: string; to: string } | null // the first and last day its lines cover ('YYYY-MM-DD'), given when staged; null: no lines
  size: number // bytes
  added_at: Date
  imported_at: Date | null // when an Import last committed its lines; null: only in review so far
  staged_lines: number // its lines still in the review
  note: string | null // the file's note, as the review's file list shows it ("Not readable", "Not recognised", a parser's note); null: none
}

/**
 * A file's imported marker: what `setImportedIn` gives as it was, and Undo gives back (`restoreIn`);
 * with the file's kept part answers as they were, when the commit kept some (`kept_answers`).
 */
export interface FileMarker {
  id: UUID
  imported_at: Date | null
  kept_answers?: Record<PartKey, KeptPartAnswer>
}

/** A kept file's name and bytes, for saving it again. */
export interface FileDownload {
  name: string
  bytes: Uint8Array
}

/** A transaction's fields as they were before an Import changed them: the fields it set, nothing else. */
export interface FormerValues {
  transaction_id: UUID
  values: TransactionUpdateInput
}

/** A transaction an Import deleted (a revert accepted), every field as it was, for Undo to bring it back. */
export interface FormerRow {
  transaction_id: UUID
  input: TransactionCreateInput
}

/** An import line an Import wrote over (a pending row it replaced, a line it recorded again), as it was; its decision log aside. */
export type FormerLine = Omit<ImportLineWrite, 'decision'>

/**
 * What the last Import did, kept as `last_commit` for its Undo (design §9.6, engine plan Task 20):
 * the writes of its batches that went in, each read as it was inside the batch's own transaction.
 * In the app's database: the transactions it created or revived (`created`), the rows it changed
 * with the values its fields had (`added`: rows it added to or completed), the rows it deleted
 * (`deleted`), the import lines the table did not hold live before it (`recorded`), and the ones
 * it wrote over, as they were (`rewritten`: the pending rows it replaced, a line recorded again, a line it tombstoned).
 * In staging: the lines it took out of the review, with their choices (`lines`), each file's
 * imported marker before it (`files`), and the import lines it added to each file's `left_lines`
 * (`left`). Each batch's staging step adds its own part (`addToLastCommitIn`), so a batch refused
 * later leaves the record of the batches written; a read joins the parts (`joinCommits`). A batch
 * whose staging step failed is written in the app but missing here: the commit then marks the
 * record `incomplete`, and it is never undone.
 */
export interface LastCommit {
  stamp: string // the Import's stamp, an ISO 8601 UTC instant
  created: UUID[]
  added: FormerValues[]
  deleted: FormerRow[]
  recorded: UUID[]
  rewritten: FormerLine[]
  files: FileMarker[]
  lines: StagedLine[]
  left: { file_id: UUID; ids: UUID[] }[]
  /**
   * The import rules the Import kept from a CSV's balance that were not live before it
   * (MTKR-337): Undo removes those it finds still as the Import left them. Absent in a record
   * kept before; the rules the user answered are never in it.
   */
  rules?: UUID[]
  /** A batch of the Import is written but not in the record: Undo would take back only part of it. */
  incomplete?: true
}

/**
 * What deciding whether the last Import can be undone reads (`undoBlockedIn`): its stamp, whether
 * its record is incomplete, and the ids of the rows and import lines it wrote, without the staged
 * lines and former values the record keeps for Undo itself.
 */
export interface LastCommitSummary {
  stamp: string
  incomplete: boolean
  created: UUID[]
  added: UUID[]
  deleted: UUID[]
  recorded: UUID[]
  rewritten: UUID[]
}

/** The summary of a whole record. */
export function summaryOf(commit: LastCommit): LastCommitSummary {
  return {
    stamp: commit.stamp,
    incomplete: commit.incomplete === true,
    created: commit.created,
    added: commit.added.map((a) => a.transaction_id),
    deleted: commit.deleted.map((d) => d.transaction_id),
    recorded: commit.recorded,
    rewritten: commit.rewritten.map((l) => l.id),
  }
}

/** The staged values kept as plain JSON; `last_commit` has its own codec (`lastCommit`). */
export type PlainValueKey = Exclude<StagedValueKey, 'last_commit'>

/** A change of one staged line's choice (`updateChoices`): the choice as staged now in, the one to store out. */
export interface ChoiceUpdate {
  ref: string
  update: (choice: LineChoice | null) => LineChoice | null
}

/**
 * The "Combine into one" group a staged line is in (`groupsIn`, design §9.8): the ref its
 * `LineChoice.combine` names, null for a line of its own, and the staged lines naming the same
 * ref (the line alone when null), in no particular order.
 */
export interface StagedGroup {
  combine: string | null
  refs: string[]
}

/** The columns of a staged file the review reads. */
const FILE_COLUMNS =
  'f.id, f.name, f.format, f.content_hash, f.added_at_utc, f.zone, f.zone_source, f.answers, f.hints, f.linked_to, f.note, f.left_lines, f.kept_answers'

/** SQL: the staged file `f` is in the review: it has staged lines, or has never been imported. */
const IN_REVIEW = `(f.imported_at_utc IS NULL
  OR EXISTS (SELECT 1 FROM import_staged_lines l WHERE l.file_id = f.id))`

/** SQL: `column` is one of the JSON array parameter's values. */
const IN_LIST = (column: string) => `${column} IN (SELECT value FROM json_each(?))`

// JSON drops what makes a MoneyAmount or a LocalMoment one (frozen, checked),
// and turns a Date into text: they are made again here, at the boundary.

const money = (m: MoneyAmount): MoneyAmount => moneyAmount(m.value, m.scale, m.currency)
const nullableMoney = (m: MoneyAmount | null): MoneyAmount | null => (m === null ? null : money(m))
const moment = (m: LocalMoment): LocalMoment => localMoment(m.local, m.zone)
const parts = (list: readonly CategoryPart[]): CategoryPart[] =>
  list.map((part) => ({
    ...part,
    amount__from: money(part.amount__from),
    amount__to: money(part.amount__to),
  }))

function lineFromJson(line: ParsedLine): ParsedLine {
  return {
    ...line,
    amount: money(line.amount),
    fee: money(line.fee),
    balance: nullableMoney(line.balance),
    pdf:
      line.pdf === null
        ? null
        : {
            ...line.pdf,
            purchase: nullableMoney(line.pdf.purchase),
            fee: nullableMoney(line.pdf.fee),
          },
  }
}

function keptEditFromJson(edit: KeptEdit): KeptEdit {
  const input = edit.input
  return {
    ...edit,
    input: {
      ...input,
      amount__from: money(input.amount__from),
      amount__to: money(input.amount__to),
      transaction_at: moment(input.transaction_at),
      date_override: input.date_override === null ? null : moment(input.date_override),
      categories: parts(input.categories),
    },
  }
}

function choiceFromJson(choice: LineChoice | null): LineChoice | null {
  if (choice === null || choice.edit === undefined) return choice
  return { ...choice, edit: keptEditFromJson(choice.edit) }
}

/** A transaction's fields: the ones `values` names, their amounts and moments made again. */
function valuesFromJson(values: TransactionUpdateInput): TransactionUpdateInput {
  const revived: TransactionUpdateInput = { ...values }
  if (values.amount__from) revived.amount__from = money(values.amount__from)
  if (values.amount__to) revived.amount__to = money(values.amount__to)
  if (values.transaction_at) revived.transaction_at = moment(values.transaction_at)
  if (values.date_override) revived.date_override = moment(values.date_override)
  if (values.categories) revived.categories = parts(values.categories)
  return revived
}

function rowToStagedFile(row: StagedFileRow): StagedFile {
  const hints = jsonObjectFromColumn<unknown>(row.hints) as unknown as AccountHints
  return {
    id: uuidFromColumn(row.id),
    name: row.name,
    format: row.format as FileFormat,
    content_hash: row.content_hash,
    added_at: instantFromColumn(row.added_at_utc),
    zone: row.zone,
    zone_source: row.zone_source as StagedFile['zone_source'],
    answers: jsonObjectFromColumn<PartAnswer>(row.answers),
    hints: { ...hints, first_balance: nullableMoney(hints.first_balance ?? null) },
    linked_to: uuidFromNullableColumn(row.linked_to),
    note: row.note,
    left_lines: jsonArrayFromColumn<string>(row.left_lines).map((id) => uuidFromColumn(id)),
    kept_answers: jsonObjectFromColumn<KeptPartAnswer>(row.kept_answers),
  }
}

function rowToStagedLine(row: StagedLineRow): StagedLine {
  return {
    ref: row.ref,
    file_id: uuidFromColumn(row.file_id),
    line: lineFromJson(jsonObjectFromColumn<unknown>(row.line) as unknown as ParsedLine),
    choice: choiceFromJson(row.choice === null ? null : (JSON.parse(row.choice) as LineChoice)),
  }
}

/** `last_commit` as stored: instants as ISO text, the rest as plain JSON. */
type LastCommitJson = Omit<LastCommit, 'files' | 'rewritten'> & {
  files: {
    id: string
    imported_at_utc: string | null
    kept_answers?: Record<PartKey, KeptPartAnswer>
  }[]
  rewritten: (Omit<FormerLine, 'line_at_utc'> & { line_at_utc: string })[]
}

function lastCommitToColumn(commit: LastCommit): string {
  const stored: LastCommitJson = {
    ...commit,
    rewritten: commit.rewritten.map((l) => ({ ...l, line_at_utc: instantToColumn(l.line_at_utc) })),
    files: commit.files.map((f) => ({
      id: f.id,
      imported_at_utc: instantToNullableColumn(f.imported_at),
      ...(f.kept_answers === undefined ? {} : { kept_answers: f.kept_answers }),
    })),
  }
  return JSON.stringify(stored)
}

function lastCommitFromColumn(text: string): LastCommit {
  const stored = jsonObjectFromColumn<unknown>(text) as unknown as LastCommitJson
  return {
    ...stored,
    added: stored.added.map((a) => ({ ...a, values: valuesFromJson(a.values) })),
    // Every field of a transaction is one `valuesFromJson` knows: an input is a full set of them.
    deleted: stored.deleted.map((d) => ({
      ...d,
      input: valuesFromJson(d.input) as TransactionCreateInput,
    })),
    rewritten: stored.rewritten.map((l) => ({
      ...l,
      line_at_utc: instantFromColumn(l.line_at_utc),
    })),
    files: stored.files.map((f) => ({
      id: uuidFromColumn(f.id),
      imported_at: instantFromNullableColumn(f.imported_at_utc),
      ...(f.kept_answers === undefined ? {} : { kept_answers: f.kept_answers }),
    })),
    lines: stored.lines.map((l) => ({
      ...l,
      line: lineFromJson(l.line),
      choice: choiceFromJson(l.choice),
    })),
  }
}

/** Each item once, by `key`: the first one stays. */
function firstOf<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const k = key(item)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/**
 * Two records of one Import's batches, `earlier`'s first, as one (`earlier`'s stamp): where both
 * name a row, a line, a file or a field, `earlier` wins, since its write came first and Undo goes
 * back to what was there before it; the ids added to a file's `left_lines` are joined.
 */
export function joinCommits(earlier: LastCommit, later: LastCommit): LastCommit {
  const added = new Map<string, FormerValues>()
  for (const a of [...earlier.added, ...later.added]) {
    const kept = added.get(a.transaction_id)
    added.set(
      a.transaction_id,
      kept === undefined ? a : { ...kept, values: { ...a.values, ...kept.values } },
    )
  }
  const left = new Map<string, Set<UUID>>()
  for (const l of [...earlier.left, ...later.left]) {
    const ids = left.get(l.file_id) ?? new Set<UUID>()
    for (const id of l.ids) ids.add(id)
    left.set(l.file_id, ids)
  }
  // A line is new to the table, or written over, as the first batch to write it found it.
  const lineIds = [
    ...earlier.recorded.map((id) => ({ id, recorded: true as const })),
    ...earlier.rewritten.map((l) => ({ id: l.id as string, line: l })),
    ...later.recorded.map((id) => ({ id, recorded: true as const })),
    ...later.rewritten.map((l) => ({ id: l.id as string, line: l })),
  ]
  const lines = firstOf(lineIds, (l) => l.id)
  return {
    stamp: earlier.stamp,
    created: firstOf([...earlier.created, ...later.created], (id) => id),
    added: [...added.values()],
    deleted: firstOf([...earlier.deleted, ...later.deleted], (d) => d.transaction_id),
    recorded: lines.flatMap((l) => ('recorded' in l ? [l.id as UUID] : [])),
    rewritten: lines.flatMap((l) => ('line' in l ? [l.line] : [])),
    files: firstOf([...earlier.files, ...later.files], (f) => f.id),
    lines: firstOf([...earlier.lines, ...later.lines], (l) => l.ref),
    left: [...left].map(([file_id, ids]) => ({ file_id: file_id as UUID, ids: [...ids] })),
    ...(earlier.rules === undefined && later.rules === undefined
      ? {}
      : { rules: firstOf([...(earlier.rules ?? []), ...(later.rules ?? [])], (id) => id) }),
    ...(earlier.incomplete === true || later.incomplete === true
      ? { incomplete: true as const }
      : {}),
  }
}

/**
 * The last Import's record is kept in parts, one per batch, so a batch adds its own and never
 * writes the earlier ones again: the first batch's under `last_commit`, each later one's under
 * `last_commit#<n>` (n from 2). Beside each part, its summary (`LastCommitSummary`, small: ids,
 * stamp, flag) under `last_commit~<n>` (n from 1), which is what offering Undo reads.
 */
/**
 * Ends the review's `kept_lines` (MATCH-14.12) once staging holds no line, whatever took the last
 * one out (Remove file, an Import's staging step; `clear` takes it with the other values), in the
 * same transaction `tx`: a later file's lines never follow a line of a review that is over.
 */
async function forgetKeptWhenEmptyIn(tx: SqlExecutor): Promise<void> {
  await tx.run(
    `DELETE FROM import_staged_values
     WHERE key = 'kept_lines' AND NOT EXISTS (SELECT 1 FROM import_staged_lines)`,
  )
}

const RECORD_KEYS = `(key = 'last_commit' OR key GLOB 'last_commit[#~]*')`
const PART_KEYS = `(key = 'last_commit' OR key GLOB 'last_commit#*')`
const SUMMARY_KEYS = `(key GLOB 'last_commit~*')`
const partKey = (n: number) => (n === 1 ? 'last_commit' : `last_commit#${n}`)
const summaryKey = (n: number) => `last_commit~${n}`

/** A part's or a summary's place: 1 for `last_commit`, n for `last_commit#<n>` and `last_commit~<n>`. */
const partNumber = (key: string) =>
  key === 'last_commit' ? 1 : Number(key.slice('last_commit#'.length))

/** A summary as stored: plain JSON. */
function summaryFromColumn(text: string): LastCommitSummary {
  const stored = JSON.parse(text) as LastCommitSummary
  const ids = (list: readonly string[]) => list.map((id) => uuidFromColumn(id))
  return {
    stamp: stored.stamp,
    incomplete: stored.incomplete,
    created: ids(stored.created),
    added: ids(stored.added),
    deleted: ids(stored.deleted),
    recorded: ids(stored.recorded),
    rewritten: ids(stored.rewritten),
  }
}

/** The summaries of a record's parts, in order, as one, as `joinCommits` would join the parts. */
function joinSummaries(parts: readonly LastCommitSummary[]): LastCommitSummary {
  const all = (pick: (p: LastCommitSummary) => readonly UUID[]) => [...new Set(parts.flatMap(pick))]
  // A line is new to the table, or written over, as the first batch to write it found it.
  const seen = new Set<string>()
  const recorded: UUID[] = []
  const rewritten: UUID[] = []
  for (const p of parts) {
    for (const [list, ids] of [
      [recorded, p.recorded],
      [rewritten, p.rewritten],
    ] as const) {
      for (const id of ids) {
        if (seen.has(id)) continue
        seen.add(id)
        list.push(id)
      }
    }
  }
  return {
    stamp: parts[0]!.stamp,
    incomplete: parts.some((p) => p.incomplete),
    created: all((p) => p.created),
    added: all((p) => p.added),
    deleted: all((p) => p.deleted),
    recorded,
    rewritten,
  }
}

/** The staged line rows of `lines`, as one JSON parameter. */
const linesParameter = (lines: readonly StagedLine[]) =>
  JSON.stringify(
    lines.map((l) => ({
      ref: l.ref,
      file_id: l.file_id,
      position: l.line.position,
      line: JSON.stringify(l.line),
      choice: l.choice === null ? null : JSON.stringify(l.choice),
    })),
  )

export class ImportStagingRepository {
  /** `db`: the staging database (`initStagingDatabase`), never the app's. */
  constructor(private readonly db: Database) {}

  /** One transaction of the staging database, for the `*In` methods. */
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    return this.db.transaction(fn)
  }

  /** The files in the review, in the order they were dropped. */
  files(): Promise<StagedFile[]> {
    return this.filesIn(this.db)
  }

  /** `files` read in `ex`, a transaction of the staging database (or the database itself). */
  async filesIn(ex: SqlExecutor): Promise<StagedFile[]> {
    const rows = await ex.exec<StagedFileRow>(
      `SELECT ${FILE_COLUMNS} FROM import_staged_files f
       WHERE ${IN_REVIEW}
       ORDER BY f.added_at_utc, f.id`,
    )
    return rows.map(rowToStagedFile)
  }

  /** The staged lines, by file (in the order dropped), then by place in the file. */
  lines(): Promise<StagedLine[]> {
    return this.linesIn(this.db)
  }

  /** `lines` read in `ex`, a transaction of the staging database (or the database itself). */
  async linesIn(ex: SqlExecutor): Promise<StagedLine[]> {
    const rows = await ex.exec<StagedLineRow>(
      `SELECT l.ref, l.file_id, l.line, l.choice FROM import_staged_lines l
       JOIN import_staged_files f ON f.id = l.file_id
       ORDER BY f.added_at_utc, f.id, l.position`,
    )
    return rows.map(rowToStagedLine)
  }

  /** The file's bytes; null when there is no such file. */
  async content(fileId: UUID): Promise<Uint8Array | null> {
    const rows = await this.db.exec<{ content: Uint8Array }>(
      'SELECT content FROM import_staged_contents WHERE file_id = ?',
      [fileId],
    )
    return rows[0]?.content ?? null
  }

  /**
   * Stages a dropped file, its parsed lines (refs `<file id>:<position>`, no
   * choice yet) and its bytes, which it keeps until the file is removed, with
   * the period its lines cover (`ParsedFile.period`, kept on the file so it
   * outlives the lines). Gives the id of the file row the lines went under.
   *
   * A file kept on the device but out of the review (imported, no line left),
   * dropped again, is read into the review again under its own row: the lines
   * are staged under its id (not `file.id`), the review's answers of `file`
   * replace its old ones, and its name, bytes, period and imported marker
   * stay. A MoneyLover export's `left_lines` are emptied then: every line of it
   * is staged again, so none stands for a line it left (MTKR-366, the final
   * review's C1). A file still in the review is refused (the hash is unique): check
   * `hasContent` first. A file without its bytes is refused.
   */
  addFile(
    file: StagedFile,
    lines: readonly ParsedLine[],
    content: Uint8Array,
    period: ParsedFile['period'],
  ): Promise<UUID> {
    return this.db.transaction((tx) => this.addFileIn(tx, file, lines, content, period))
  }

  /** `addFile` in `tx`, a transaction of the staging database: several files staged at once. */
  async addFileIn(
    tx: SqlExecutor,
    file: StagedFile,
    lines: readonly ParsedLine[],
    content: Uint8Array,
    period: ParsedFile['period'],
  ): Promise<UUID> {
    if (!(content instanceof Uint8Array)) {
      throw new Error(`A staged file keeps its bytes: none given for ${file.name}`)
    }
    const [kept] = await tx.exec<{ id: string }>(
      `SELECT f.id FROM import_staged_files f WHERE f.content_hash = ? AND NOT ${IN_REVIEW}`,
      [file.content_hash],
    )
    let id = file.id
    if (kept) {
      id = uuidFromColumn(kept.id)
      await tx.run(
        `UPDATE import_staged_files
         SET zone = ?, zone_source = ?, answers = ?, hints = ?, linked_to = ?, note = ?
         WHERE id = ?`,
        [
          file.zone,
          file.zone_source,
          jsonObjectToColumn(file.answers),
          JSON.stringify(file.hints),
          file.linked_to,
          file.note,
          id,
        ],
      )
      if (isMoneyLoverFile(file))
        await tx.run(`UPDATE import_staged_files SET left_lines = '[]' WHERE id = ?`, [id])
    } else {
      await tx.run(
        `INSERT INTO import_staged_files (id, name, format, content_hash, added_at_utc, zone,
           zone_source, answers, hints, linked_to, note, period_from, period_to)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          file.name,
          file.format,
          file.content_hash,
          instantToColumn(file.added_at),
          file.zone,
          file.zone_source,
          jsonObjectToColumn(file.answers),
          JSON.stringify(file.hints),
          file.linked_to,
          file.note,
          period?.from ?? null,
          period?.to ?? null,
        ],
      )
      // wa-sqlite binds an empty array as NULL: an empty file is written as zeroblob(0).
      await tx.run(
        content.byteLength === 0
          ? 'INSERT INTO import_staged_contents (file_id, content) VALUES (?, zeroblob(0))'
          : 'INSERT INTO import_staged_contents (file_id, content) VALUES (?, ?)',
        content.byteLength === 0 ? [id] : [id, content],
      )
    }
    if (lines.length > 0) {
      await tx.run(
        `INSERT INTO import_staged_lines (ref, file_id, position, line, choice)
         SELECT json_extract(l.value, '$.ref'), json_extract(l.value, '$.file_id'),
                json_extract(l.value, '$.position'), json_extract(l.value, '$.line'), NULL
         FROM json_each(?) AS l`,
        [
          linesParameter(
            lines.map((line) => ({
              ref: `${id}:${line.position}`,
              file_id: id,
              line,
              choice: null,
            })),
          ),
        ],
      )
    }
    return id
  }

  /** Whether a file with these bytes (`content_hash`) is in the review. */
  async hasContent(hash: string): Promise<boolean> {
    const rows = await this.db.exec(
      `SELECT 1 FROM import_staged_files f WHERE f.content_hash = ? AND ${IN_REVIEW}`,
      [hash],
    )
    return rows.length > 0
  }

  /** The files in the review (a line staged, or never imported) with the period their lines cover. */
  async inReview(): Promise<{ file: StagedFile; period: ParsedFile['period'] }[]> {
    const rows = await this.db.exec<{
      id: string
      period_from: string | null
      period_to: string | null
    }>(`SELECT f.id, f.period_from, f.period_to FROM import_staged_files f WHERE ${IN_REVIEW}`)
    const periods = new Map(rows.map((r) => [r.id, r] as const))
    return (await this.files()).flatMap((file) => {
      const row = periods.get(file.id)
      if (row === undefined) return []
      const period =
        row.period_from === null || row.period_to === null
          ? null
          : { from: row.period_from, to: row.period_to }
      return [{ file, period }]
    })
  }

  /** The name of the file in the review with these bytes (`content_hash`), or null. */
  async nameOfContent(hash: string): Promise<string | null> {
    const rows = await this.db.exec<{ name: string }>(
      `SELECT f.name FROM import_staged_files f WHERE f.content_hash = ? AND ${IN_REVIEW}`,
      [hash],
    )
    return rows[0]?.name ?? null
  }

  /** Writes the fields `patch` names; the others stay. */
  updateFile(id: UUID, patch: StagedFilePatch): Promise<void> {
    return this.updateFileIn(this.db, id, patch)
  }

  /** `updateFile` in `tx`, a transaction of the staging database (`transaction`). */
  async updateFileIn(tx: SqlExecutor, id: UUID, patch: StagedFilePatch): Promise<void> {
    const columns: Record<string, unknown> = {}
    if (patch.zone !== undefined) columns.zone = patch.zone
    if (patch.zone_source !== undefined) columns.zone_source = patch.zone_source
    if (patch.answers !== undefined) columns.answers = jsonObjectToColumn(patch.answers)
    if (patch.kept_answers !== undefined)
      columns.kept_answers = jsonObjectToColumn(patch.kept_answers)
    if (patch.linked_to !== undefined) columns.linked_to = patch.linked_to
    if (patch.note !== undefined) columns.note = patch.note
    const names = Object.keys(columns)
    if (names.length === 0) return
    await tx.run(
      `UPDATE import_staged_files SET ${names.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`,
      [...Object.values(columns), id],
    )
  }

  /**
   * Removes the file from this device: its staged lines and its bytes first
   * (the foreign keys are ON DELETE RESTRICT), the links of other files to it,
   * then the file. With `madeWithIt`, each staged line of another file whose kept edit was made
   * with a line of this file (`LineChoice.edit_refs`: a "Combine into one" group or a pair across
   * the two files) has its choice, as staged now, changed by it in the same transaction: that
   * edit can never be used again.
   */
  async removeFile(
    id: UUID,
    madeWithIt?: (choice: LineChoice | null) => LineChoice | null,
  ): Promise<void> {
    await this.db.transaction((tx) => this.removeFileIn(tx, id, madeWithIt))
  }

  /** `removeFile` in `tx`, a transaction of the staging database (a newer MoneyLover export's drop). */
  async removeFileIn(
    tx: SqlExecutor,
    id: UUID,
    madeWithIt?: (choice: LineChoice | null) => LineChoice | null,
  ): Promise<void> {
    if (madeWithIt !== undefined) {
      // Refs are `<file id>:<position>` (`addFileIn`).
      const rows = await tx.exec<{ ref: string }>(
        `SELECT DISTINCT l.ref FROM import_staged_lines l, json_each(l.choice, '$.edit_refs') r
         WHERE l.file_id <> ? AND substr(r.value, 1, ?) = ?`,
        [id, id.length + 1, `${id}:`],
      )
      await this.updateChoicesIn(
        tx,
        rows.map((r) => ({ ref: r.ref, update: madeWithIt })),
      )
    }
    await tx.run('DELETE FROM import_staged_lines WHERE file_id = ?', [id])
    await forgetKeptWhenEmptyIn(tx)
    await tx.run('DELETE FROM import_staged_contents WHERE file_id = ?', [id])
    await tx.run('UPDATE import_staged_files SET linked_to = NULL WHERE linked_to = ?', [id])
    await tx.run('DELETE FROM import_staged_files WHERE id = ?', [id])
  }

  /** Writes the lines' choices in one statement; a null choice clears it. A ref given twice keeps its last. */
  setChoices(changes: readonly { ref: string; choice: LineChoice | null }[]): Promise<void> {
    return this.setChoicesIn(this.db, changes)
  }

  /** `setChoices` in `tx`, a transaction of the staging database (`transaction`). */
  async setChoicesIn(
    tx: SqlExecutor,
    changes: readonly { ref: string; choice: LineChoice | null }[],
  ): Promise<void> {
    if (changes.length === 0) return
    const last = new Map(changes.map((c) => [c.ref, c.choice]))
    await tx.run(
      `UPDATE import_staged_lines SET choice = json_extract(c.value, '$.choice')
       FROM json_each(?) AS c
       WHERE import_staged_lines.ref = json_extract(c.value, '$.ref')`,
      [
        JSON.stringify(
          [...last].map(([ref, choice]) => ({
            ref,
            choice: choice === null ? null : JSON.stringify(choice),
          })),
        ),
      ],
    )
  }

  /**
   * Changes the lines' choices as staged now, never a copy read earlier (another tab may have
   * written them since): each `update` is given the line's choice as read in this transaction and
   * gives the one to store (null clears it). A pure function: it reads nothing else. A ref not
   * staged is passed over; a ref given twice gets both updates, in order. One transaction of its own.
   */
  updateChoices(updates: readonly ChoiceUpdate[]): Promise<void> {
    return this.db.transaction((tx) => this.updateChoicesIn(tx, updates))
  }

  /** `updateChoices` in `tx`, a transaction of the staging database (`transaction`). */
  async updateChoicesIn(tx: SqlExecutor, updates: readonly ChoiceUpdate[]): Promise<void> {
    if (updates.length === 0) return
    const rows = await tx.exec<{ ref: string; choice: string | null }>(
      `SELECT ref, choice FROM import_staged_lines WHERE ${IN_LIST('ref')}`,
      [JSON.stringify([...new Set(updates.map((u) => u.ref))])],
    )
    const now = new Map(
      rows.map((r) => [
        r.ref,
        choiceFromJson(r.choice === null ? null : (JSON.parse(r.choice) as LineChoice)),
      ]),
    )
    for (const { ref, update } of updates) {
      if (now.has(ref)) now.set(ref, update(now.get(ref)!))
    }
    await this.setChoicesIn(
      tx,
      [...now].map(([ref, choice]) => ({ ref, choice })),
    )
  }

  /**
   * Changes the choices kept in `ml_missing` (the review lines of recorded MoneyLover lines with no
   * staged line: a line missing from the export, a stray row, a row held twice; refs
   * `<file id>:missing-…`, `:stray-…`, `:twice-…`) as kept now, never a copy read earlier: each
   * `update` is given the ref's choice as read in this transaction (null when none is kept) and
   * gives the one to keep (null forgets it). A ref given twice gets both updates, in order; the
   * other refs' choices stay. One transaction of its own.
   */
  updateMissingChoices(updates: readonly ChoiceUpdate[]): Promise<void> {
    return this.db.transaction((tx) => this.updateMissingChoicesIn(tx, updates))
  }

  /** `updateMissingChoices` in `tx`, a transaction of the staging database (`transaction`). */
  async updateMissingChoicesIn(tx: SqlExecutor, updates: readonly ChoiceUpdate[]): Promise<void> {
    if (updates.length === 0) return
    const now = (await this.readValueIn<Record<string, LineChoice>>(tx, 'ml_missing')) ?? {}
    const next = new Map(Object.entries(now))
    for (const { ref, update } of updates) {
      const choice = update(next.get(ref) ?? null)
      if (choice === null) next.delete(ref)
      else next.set(ref, choice)
    }
    await this.valueIn(tx, 'ml_missing', next.size === 0 ? null : Object.fromEntries(next))
  }

  /**
   * The group each of the staged lines `refs` is in as staged now (`StagedGroup`), read in `tx`, a
   * transaction of the staging database, so a write in the same transaction goes by it. A ref not
   * staged is left out.
   */
  async groupsIn(tx: SqlExecutor, refs: readonly string[]): Promise<Map<string, StagedGroup>> {
    const out = new Map<string, StagedGroup>()
    if (refs.length === 0) return out
    const combineOf = `json_extract(choice, '$.combine')`
    const own = await tx.exec<{ ref: string; combine: string | null }>(
      `SELECT ref, ${combineOf} AS combine FROM import_staged_lines WHERE ${IN_LIST('ref')}`,
      [JSON.stringify([...new Set(refs)])],
    )
    const heads = [...new Set(own.flatMap((r) => (r.combine === null ? [] : [r.combine])))]
    const members = new Map<string, string[]>()
    if (heads.length > 0) {
      const rows = await tx.exec<{ ref: string; combine: string }>(
        `SELECT ref, ${combineOf} AS combine FROM import_staged_lines
         WHERE ${combineOf} IN (SELECT value FROM json_each(?))`,
        [JSON.stringify(heads)],
      )
      for (const r of rows) members.set(r.combine, [...(members.get(r.combine) ?? []), r.ref])
    }
    for (const r of own) {
      out.set(r.ref, {
        combine: r.combine,
        refs: r.combine === null ? [r.ref] : (members.get(r.combine) ?? [r.ref]),
      })
    }
    return out
  }

  /** The review's value under `key`, plain JSON; null when none is kept. */
  value<T>(key: PlainValueKey): Promise<T | null> {
    return this.readValueIn<T>(this.db, key)
  }

  /** `value` read in `tx`, a transaction of the staging database (`transaction`). */
  async readValueIn<T>(tx: SqlExecutor, key: PlainValueKey): Promise<T | null> {
    const rows = await tx.exec<{ value: string }>(
      'SELECT value FROM import_staged_values WHERE key = ?',
      [key],
    )
    return rows[0] === undefined ? null : (JSON.parse(rows[0].value) as T)
  }

  /** Keeps `value` under `key` as plain JSON; null forgets it. */
  setValue<T>(key: PlainValueKey, value: T | null): Promise<void> {
    return this.valueIn(this.db, key, value)
  }

  /** `setValue` in `tx`, a transaction of the staging database (`transaction`). */
  valueIn<T>(tx: SqlExecutor, key: PlainValueKey, value: T | null): Promise<void> {
    return writeValue(tx, key, value === null ? null : JSON.stringify(value))
  }

  /** What the last Import did, for its Undo; null when there is nothing to undo. */
  lastCommit(): Promise<LastCommit | null> {
    return this.lastCommitIn(this.db)
  }

  /** `lastCommit` read in `tx`, a transaction of the staging database (`transaction`): its parts joined, in order. */
  async lastCommitIn(tx: SqlExecutor): Promise<LastCommit | null> {
    const rows = await tx.exec<{ key: string; value: string }>(
      `SELECT key, value FROM import_staged_values WHERE ${PART_KEYS}`,
    )
    const parts = rows
      .sort((a, b) => partNumber(a.key) - partNumber(b.key))
      .map((r) => lastCommitFromColumn(r.value))
    return parts.length === 0 ? null : parts.reduce(joinCommits)
  }

  /**
   * The summary of the last Import's record (`LastCommitSummary`): the small values kept beside
   * its parts, so the staged lines and former values are never read; null when there is none.
   * What the store reads to offer Undo, again with every refresh: `lastCommit` is for Undo itself.
   */
  lastCommitSummary(): Promise<LastCommitSummary | null> {
    return this.lastCommitSummaryIn(this.db)
  }

  /** `lastCommitSummary` read in `ex`. */
  async lastCommitSummaryIn(ex: SqlExecutor): Promise<LastCommitSummary | null> {
    const rows = await ex.exec<{ key: string; value: string }>(
      `SELECT key, value FROM import_staged_values WHERE ${SUMMARY_KEYS}`,
    )
    if (rows.length === 0) return null
    rows.sort((a, b) => partNumber(a.key) - partNumber(b.key))
    return joinSummaries(rows.map((r) => summaryFromColumn(r.value)))
  }

  /** Keeps what an Import did, in `tx`, in place of any record kept; null forgets it (Undo done). */
  async setLastCommitIn(tx: SqlExecutor, commit: LastCommit | null): Promise<void> {
    await tx.run(`DELETE FROM import_staged_values WHERE ${RECORD_KEYS}`)
    if (commit !== null) await this.writePartIn(tx, 1, commit)
  }

  /**
   * Adds what one batch of an Import did to its record, in `tx` (the batch's staging step), as a
   * part of its own with its summary: only this batch's are written. A part of another Import
   * (another stamp) replaces the record kept: an Import's first batch replaces the one before's.
   */
  async addToLastCommitIn(tx: SqlExecutor, part: LastCommit): Promise<void> {
    const rows = await tx.exec<{ key: string; stamp: string | null }>(
      `SELECT key, json_extract(value, '$.stamp') AS stamp FROM import_staged_values
       WHERE ${SUMMARY_KEYS}`,
    )
    const head = rows.find((r) => partNumber(r.key) === 1)
    if (head === undefined || head.stamp !== part.stamp) {
      await this.setLastCommitIn(tx, part)
      return
    }
    await this.writePartIn(tx, Math.max(...rows.map((r) => partNumber(r.key))) + 1, part)
  }

  /** Writes part `n` of the record and its summary, in `tx`. */
  private async writePartIn(tx: SqlExecutor, n: number, part: LastCommit): Promise<void> {
    await tx.run('INSERT INTO import_staged_values (key, value) VALUES (?, ?), (?, ?)', [
      partKey(n),
      lastCommitToColumn(part),
      summaryKey(n),
      JSON.stringify(summaryOf(part)),
    ])
  }

  /**
   * Takes the lines out of staging (a commit's step, in `tx`), and gives them
   * as they were, with their choices, for the commit to keep in `last_commit`
   * (a ref not staged is left out). Ignore selected's step puts them straight
   * back, unticked (`restoreIn`; `writeCommit`'s `ignored` scope). Their files stay, with their bytes, even
   * when their last line goes (design §12.1): a commit marks them with
   * `setImportedIn`, and they leave the review once they have no line left.
   */
  async removeLinesIn(tx: SqlExecutor, refs: readonly string[]): Promise<StagedLine[]> {
    if (refs.length === 0) return []
    const list = JSON.stringify(refs)
    const rows = await tx.exec<StagedLineRow>(
      `SELECT ref, file_id, line, choice FROM import_staged_lines WHERE ${IN_LIST('ref')}
       ORDER BY file_id, position`,
      [list],
    )
    await tx.run(`DELETE FROM import_staged_lines WHERE ${IN_LIST('ref')}`, [list])
    await forgetKeptWhenEmptyIn(tx)
    return rows.map(rowToStagedLine)
  }

  /**
   * Sets the files' imported marker in `tx` (a commit's step): `at`, the
   * moment of the Import that committed their lines, or null (only in review).
   * A file `kept` names also keeps those part answers (`kept_answers`, over
   * the ones it holds). Gives each file's marker as it was, with its kept
   * answers as they were where it keeps new ones, for the commit to keep in
   * `last_commit` and Undo to give back (`restoreIn`).
   */
  async setImportedIn(
    tx: SqlExecutor,
    fileIds: readonly UUID[],
    at: Date | null,
    kept: Readonly<Record<string, Readonly<Record<PartKey, KeptPartAnswer>>>> = {},
  ): Promise<FileMarker[]> {
    if (fileIds.length === 0) return []
    const ids = JSON.stringify(fileIds)
    const former = await tx.exec<{
      id: string
      imported_at_utc: string | null
      kept_answers: string
    }>(
      `SELECT id, imported_at_utc, kept_answers FROM import_staged_files
       WHERE ${IN_LIST('id')} ORDER BY id`,
      [ids],
    )
    await tx.run(`UPDATE import_staged_files SET imported_at_utc = ? WHERE ${IN_LIST('id')}`, [
      instantToNullableColumn(at),
      ids,
    ])
    const markers: FileMarker[] = []
    for (const row of former) {
      const marker: FileMarker = {
        id: uuidFromColumn(row.id),
        imported_at: instantFromNullableColumn(row.imported_at_utc),
      }
      const keep = kept[row.id]
      if (keep !== undefined && Object.keys(keep).length > 0) {
        const was = jsonObjectFromColumn<KeptPartAnswer>(row.kept_answers)
        await tx.run('UPDATE import_staged_files SET kept_answers = ? WHERE id = ?', [
          jsonObjectToColumn({ ...was, ...keep }),
          row.id,
        ])
        marker.kept_answers = was
      }
      markers.push(marker)
    }
    return markers
  }

  /**
   * Adds to each file's `left_lines`, in `tx` (a commit's staging step), the import lines its
   * lines left staging as: recorded by this Import, or seen as recorded. Kept with the file until
   * it is removed, also when it is read into the review again. Gives, per file, the ids it added
   * (those the file did not hold yet), for Undo to take out again (`forgetLeftIn`).
   */
  async rememberLeftIn(
    tx: SqlExecutor,
    byFile: ReadonlyMap<UUID, readonly UUID[]>,
  ): Promise<Map<UUID, UUID[]>> {
    const added = new Map<UUID, UUID[]>()
    for (const [fileId, ids] of byFile) {
      if (ids.length === 0) continue
      const rows = await tx.exec<{ left_lines: string }>(
        'SELECT left_lines FROM import_staged_files WHERE id = ?',
        [fileId],
      )
      if (rows[0] === undefined) continue
      const held = jsonArrayFromColumn<string>(rows[0].left_lines)
      const fresh = [...new Set(ids)].filter((id) => !held.includes(id))
      if (fresh.length === 0) continue
      await tx.run('UPDATE import_staged_files SET left_lines = ? WHERE id = ?', [
        JSON.stringify([...held, ...fresh]),
        fileId,
      ])
      added.set(fileId, fresh)
    }
    return added
  }

  /**
   * Takes the ids out of each file's `left_lines`, in `tx` (Undo's staging step): the import lines
   * an undone Import added (`rememberLeftIn`'s result), so a pending line of the file may pair with
   * them again. A file removed since is passed over.
   */
  async forgetLeftIn(tx: SqlExecutor, byFile: ReadonlyMap<UUID, readonly UUID[]>): Promise<void> {
    for (const [fileId, ids] of byFile) {
      if (ids.length === 0) continue
      const rows = await tx.exec<{ left_lines: string }>(
        'SELECT left_lines FROM import_staged_files WHERE id = ?',
        [fileId],
      )
      if (rows[0] === undefined) continue
      const gone = new Set<string>(ids)
      const kept = jsonArrayFromColumn<string>(rows[0].left_lines).filter((id) => !gone.has(id))
      await tx.run('UPDATE import_staged_files SET left_lines = ? WHERE id = ?', [
        JSON.stringify(kept),
        fileId,
      ])
    }
  }

  /**
   * The files in the review with no staged line, read in `tx` (a commit's
   * last step, which marks them imported so they leave the review): never
   * imported, and no line left, or none ever (a file not recognised).
   */
  async emptyFilesIn(tx: SqlExecutor): Promise<UUID[]> {
    const rows = await tx.exec<{ id: string }>(
      `SELECT f.id FROM import_staged_files f
       WHERE f.imported_at_utc IS NULL
         AND NOT EXISTS (SELECT 1 FROM import_staged_lines l WHERE l.file_id = f.id)
       ORDER BY f.id`,
    )
    return rows.map((r) => uuidFromColumn(r.id))
  }

  /**
   * Puts lines back into staging, for Undo (and for Ignore selected's step,
   * which keeps its lines staged, unticked, with no file marker), in `tx`: the files still on the
   * device get back their imported marker as it was (`setImportedIn`'s
   * result), and the kept part answers the Import kept, as they were; nothing
   * else of a file changes, so what the user changed in the review since stays. The lines come back with their choices; a line
   * already staged is kept as it is. A file removed since cannot come back
   * without its bytes: its lines are left out, and dropping the file again
   * stages them again. With `madeWithGone`, the choice of each line put back whose kept edit was
   * made with a line of a file no longer on the device (`LineChoice.edit_refs`) is changed by it:
   * that edit can never be used again.
   */
  async restoreIn(
    tx: SqlExecutor,
    files: readonly FileMarker[],
    lines: readonly StagedLine[],
    madeWithGone?: (choice: LineChoice | null) => LineChoice | null,
  ): Promise<void> {
    if (files.length > 0) {
      await tx.run(
        `UPDATE import_staged_files SET imported_at_utc = json_extract(r.value, '$.imported_at_utc')
         FROM json_each(?) AS r
         WHERE import_staged_files.id = json_extract(r.value, '$.id')`,
        [
          JSON.stringify(
            files.map((f) => ({
              id: f.id,
              imported_at_utc: instantToNullableColumn(f.imported_at),
            })),
          ),
        ],
      )
    }
    for (const f of files) {
      if (f.kept_answers === undefined) continue
      await tx.run('UPDATE import_staged_files SET kept_answers = ? WHERE id = ?', [
        jsonObjectToColumn(f.kept_answers),
        f.id,
      ])
    }
    if (lines.length === 0) return
    let put = lines
    if (madeWithGone !== undefined) {
      const rows = await tx.exec<{ id: string }>('SELECT id FROM import_staged_files')
      const onDevice = new Set(rows.map((r) => r.id))
      // Refs are `<file id>:<position>` (`addFileIn`).
      const gone = (ref: string) => !onDevice.has(ref.slice(0, ref.lastIndexOf(':')))
      put = lines.map((l) =>
        l.choice?.edit_refs?.some(gone) === true ? { ...l, choice: madeWithGone(l.choice) } : l,
      )
    }
    await tx.run(
      `INSERT INTO import_staged_lines (ref, file_id, position, line, choice)
       SELECT json_extract(l.value, '$.ref'), json_extract(l.value, '$.file_id'),
              json_extract(l.value, '$.position'), json_extract(l.value, '$.line'),
              json_extract(l.value, '$.choice')
       FROM json_each(?) AS l
       WHERE json_extract(l.value, '$.file_id') IN (SELECT id FROM import_staged_files)
       ON CONFLICT (ref) DO NOTHING`,
      [linesParameter(put)],
    )
  }

  /**
   * Discards the review: every staged line and value but `last_commit` (all
   * its parts and their summaries), and the files never imported with their bytes. A file already
   * imported stays on the device, with its bytes; a link to a file removed
   * here goes with it. `last_commit` stays, so the last Import can still be
   * undone.
   */
  async clear(): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.run('DELETE FROM import_staged_lines')
      await tx.run(`DELETE FROM import_staged_values WHERE NOT ${RECORD_KEYS}`)
      await tx.run(
        `DELETE FROM import_staged_contents WHERE file_id IN
           (SELECT id FROM import_staged_files WHERE imported_at_utc IS NULL)`,
      )
      await tx.run('DELETE FROM import_staged_files WHERE imported_at_utc IS NULL')
      await tx.run(
        `UPDATE import_staged_files SET linked_to = NULL
         WHERE linked_to IS NOT NULL AND linked_to NOT IN (SELECT id FROM import_staged_files)`,
      )
    })
  }

  /** Every file kept on this device, in or out of the review, the newest dropped first. */
  async keptFiles(): Promise<KeptFile[]> {
    // length() of a BLOB reads its size, not its bytes.
    const rows = await this.db.exec<{
      id: string
      name: string
      format: string
      period_from: string | null
      period_to: string | null
      size: number | null
      added_at_utc: string
      imported_at_utc: string | null
      staged_lines: number
      note: string | null
    }>(
      `SELECT f.id, f.name, f.format, f.period_from, f.period_to, length(c.content) AS size,
              f.added_at_utc, f.imported_at_utc, f.note,
              (SELECT COUNT(*) FROM import_staged_lines l WHERE l.file_id = f.id) AS staged_lines
       FROM import_staged_files f
       LEFT JOIN import_staged_contents c ON c.file_id = f.id
       ORDER BY f.added_at_utc DESC, f.id DESC`,
    )
    return rows.map((row) => ({
      id: uuidFromColumn(row.id),
      name: row.name,
      format: row.format as FileFormat,
      period:
        row.period_from === null || row.period_to === null
          ? null
          : { from: row.period_from, to: row.period_to },
      size: row.size ?? 0,
      added_at: instantFromColumn(row.added_at_utc),
      imported_at: instantFromNullableColumn(row.imported_at_utc),
      staged_lines: row.staged_lines,
      note: row.note,
    }))
  }

  /** The file's name and bytes, byte for byte as dropped; null when there is no such file. */
  async download(fileId: UUID): Promise<FileDownload | null> {
    const rows = await this.db.exec<{ name: string; content: Uint8Array }>(
      `SELECT f.name, c.content FROM import_staged_files f
       JOIN import_staged_contents c ON c.file_id = f.id
       WHERE f.id = ?`,
      [fileId],
    )
    const row = rows[0]
    return row === undefined ? null : { name: row.name, bytes: row.content }
  }
}

/** Writes the value's JSON text under `key` in `tx`; null removes it. */
async function writeValue(
  tx: SqlExecutor,
  key: StagedValueKey,
  json: string | null,
): Promise<void> {
  if (json === null) {
    await tx.run('DELETE FROM import_staged_values WHERE key = ?', [key])
    return
  }
  await tx.run(
    `INSERT INTO import_staged_values (key, value) VALUES (?, ?)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    [key, json],
  )
}
