import { STATEMENT_SOURCES, type DecisionLog, type DecisionRecord } from '@/import/types'
import type { Database, SqlExecutor } from '../Database'
import type { ImportLine, ImportLineState, Transaction } from '../types'
import {
  instantFromColumn,
  instantFromNullableColumn,
  instantToColumn,
  jsonObjectFromColumn,
  jsonObjectFromNullableColumn,
  shortIdFromColumn,
  uuidFromColumn,
  uuidFromNullableColumn,
} from '../columnMappers'
import type { ShortId } from '../shortId'
import type { UUID } from '../uuid'
import { rowToTransaction, type TransactionRow } from './TransactionsRepository'

// The import's table of lines (`import_lines`, migration 010; design §6.1):
// one synced row per statement line seen and decided on. The Import page
// reads it to find lines seen before, the memory (§10) to learn from earlier
// lines, and Undo to take an import back.

type ImportLineRow = {
  id: string
  source: string
  account_id: string
  line_key: string
  occurrence: number
  line_at_utc: string
  state: string
  replaced_by: string | null
  transaction_id: string | null
  text_match: string
  kind: string
  raw: string
  written: string | null
  decision: string | null
  created_at_utc: string
  updated_at_utc: string
  deleted_at_utc: string | null
}

/**
 * A line to record: every field of its row, and the new decision records only.
 * `recordIn` appends them to the stored log. `exception` sets (true) or clears (false) the line's
 * mark in the log (STAGE-04.18); absent, the stored mark stays.
 */
export type ImportLineWrite = Omit<
  ImportLine,
  'created_at_utc' | 'updated_at_utc' | 'deleted_at_utc' | 'decision'
> & { decision: DecisionRecord[]; exception?: boolean }

/** An earlier line the memory learns from, and its transaction as it is now. */
export interface ImportExample {
  line: ImportLine
  transaction: Transaction
}

/** What has been imported into an account so far: its newest line's moment, and from where. */
export interface ImportedSoFar {
  account_id: ShortId
  sources: string[]
  line_at: Date
}

/**
 * The stored decision log; null when there is none. A log that is not
 * `{ records: [...] }` (written by something else, or an older shape) reads
 * as one with no records, its other keys kept: every reader sees the same
 * log, and one malformed row neither breaks a read nor blocks an import.
 */
function decisionLogFromColumn(decision: string | null): DecisionLog | null {
  if (decision === null) return null
  const log: unknown = JSON.parse(decision)
  if (log === null || typeof log !== 'object' || Array.isArray(log)) return { records: [] }
  const records = (log as Partial<DecisionLog>).records
  return { ...log, records: Array.isArray(records) ? records : [] }
}

function rowToImportLine(row: ImportLineRow): ImportLine {
  return {
    id: uuidFromColumn(row.id),
    source: row.source,
    account_id: shortIdFromColumn(row.account_id),
    line_key: row.line_key,
    occurrence: row.occurrence,
    line_at_utc: instantFromColumn(row.line_at_utc),
    state: row.state as ImportLineState,
    replaced_by: uuidFromNullableColumn(row.replaced_by),
    transaction_id: uuidFromNullableColumn(row.transaction_id),
    text_match: row.text_match,
    kind: row.kind,
    raw: jsonObjectFromColumn<unknown>(row.raw),
    written: jsonObjectFromNullableColumn<unknown>(row.written),
    decision: decisionLogFromColumn(row.decision),
    created_at_utc: instantFromColumn(row.created_at_utc),
    updated_at_utc: instantFromColumn(row.updated_at_utc),
    deleted_at_utc: instantFromNullableColumn(row.deleted_at_utc),
  }
}

/** SQL: `column` is one of the JSON array parameter's values. */
const IN_LIST = (column: string) => `${column} IN (SELECT value FROM json_each(?))`

export class ImportLinesRepository {
  constructor(private readonly db: Database) {}

  /** The live lines of `source` with one of the keys, under any account. */
  async forKeys(source: string, lineKeys: readonly string[]): Promise<ImportLine[]> {
    if (lineKeys.length === 0) return []
    const rows = await this.db.exec<ImportLineRow>(
      `SELECT * FROM import_lines
       WHERE deleted_at_utc IS NULL AND source = ? AND ${IN_LIST('line_key')}
       ORDER BY account_id, line_key, occurrence`,
      [source, JSON.stringify(lineKeys)],
    )
    return rows.map(rowToImportLine)
  }

  /** Every live line of `source`, by moment, then id. */
  async ofSource(source: string): Promise<ImportLine[]> {
    const rows = await this.db.exec<ImportLineRow>(
      `SELECT * FROM import_lines WHERE deleted_at_utc IS NULL AND source = ?
       ORDER BY line_at_utc, id`,
      [source],
    )
    return rows.map(rowToImportLine)
  }

  /** Per account, the newest moment among its live statement lines (`STATEMENT_SOURCES`). */
  async newestStatementLines(): Promise<Map<ShortId, Date>> {
    const rows = await this.db.exec<{ account_id: string; line_at: string }>(
      `SELECT account_id, MAX(line_at_utc) AS line_at FROM import_lines
       WHERE deleted_at_utc IS NULL AND ${IN_LIST('source')}
       GROUP BY account_id`,
      [JSON.stringify(STATEMENT_SOURCES)],
    )
    return new Map(rows.map((r) => [shortIdFromColumn(r.account_id), instantFromColumn(r.line_at)]))
  }

  /** The live lines of the accounts whose moment is from `from` to `to`, both included, by moment. */
  async inPeriod(accountIds: readonly ShortId[], from: Date, to: Date): Promise<ImportLine[]> {
    if (accountIds.length === 0) return []
    const rows = await this.db.exec<ImportLineRow>(
      `SELECT * FROM import_lines
       WHERE deleted_at_utc IS NULL AND ${IN_LIST('account_id')}
         AND line_at_utc >= ? AND line_at_utc <= ?
       ORDER BY line_at_utc, id`,
      [JSON.stringify(accountIds), instantToColumn(from), instantToColumn(to)],
    )
    return rows.map(rowToImportLine)
  }

  /**
   * Per account, the transactions its live statement lines (`STATEMENT_SOURCES`)
   * point to: the rows a statement of that account has claimed. Every account
   * asked for is in the map, with an empty set when it claims none.
   */
  async claimedTransactionIds(accountIds: readonly ShortId[]): Promise<Map<ShortId, Set<UUID>>> {
    const claimed = new Map(accountIds.map((id) => [id, new Set<UUID>()]))
    if (accountIds.length === 0) return claimed
    const rows = await this.db.exec<{ account_id: string; transaction_id: string }>(
      `SELECT DISTINCT account_id, transaction_id FROM import_lines
       WHERE deleted_at_utc IS NULL AND transaction_id IS NOT NULL
         AND ${IN_LIST('account_id')} AND ${IN_LIST('source')}`,
      [JSON.stringify(accountIds), JSON.stringify(STATEMENT_SOURCES)],
    )
    for (const row of rows) {
      claimed.get(shortIdFromColumn(row.account_id))!.add(uuidFromColumn(row.transaction_id))
    }
    return claimed
  }

  /**
   * The memory's examples (design §10): the live imported or joined lines
   * whose transaction is live, those with one of the `textMatches` and those
   * whose transaction carries one of the `merchantIds`, each once, newest
   * first. Each comes with its transaction as it is now, so a later edit of
   * the transaction teaches the memory too.
   */
  async examples(
    textMatches: readonly string[],
    merchantIds: readonly ShortId[] = [],
  ): Promise<ImportExample[]> {
    if (textMatches.length === 0 && merchantIds.length === 0) return []
    // Two reads: the line and its transaction share column names, which one
    // row object cannot hold apart.
    const lines = await this.db.exec<ImportLineRow>(
      `SELECT l.* FROM import_lines l
       JOIN transactions t ON t.id = l.transaction_id AND t.deleted_at_utc IS NULL
       WHERE l.deleted_at_utc IS NULL AND l.state IN ('imported', 'joined')
         AND l.source <> 'moneylover-csv'
         AND (${IN_LIST('l.text_match')} OR ${IN_LIST('t.merchant_id')})
       ORDER BY l.line_at_utc DESC, l.id DESC`,
      [JSON.stringify(textMatches), JSON.stringify(merchantIds)],
    )
    const ids = [...new Set(lines.map((l) => l.transaction_id!))]
    const transactions = new Map(
      (
        await this.db.exec<TransactionRow>(
          `SELECT * FROM transactions WHERE deleted_at_utc IS NULL AND ${IN_LIST('id')}`,
          [JSON.stringify(ids)],
        )
      ).map((row) => [row.id, rowToTransaction(row)]),
    )
    // A transaction deleted between the two reads leaves its lines out.
    return lines.flatMap((row) => {
      const transaction = transactions.get(row.transaction_id!)
      return transaction ? [{ line: rowToImportLine(row), transaction }] : []
    })
  }

  /** The transactions of the live lines kept as an exception (STAGE-04.18), live or not. */
  async exceptionTransactionIds(): Promise<Set<UUID>> {
    const rows = await this.db.exec<{ transaction_id: string }>(
      `SELECT DISTINCT transaction_id FROM import_lines
       WHERE deleted_at_utc IS NULL AND transaction_id IS NOT NULL
         AND json_extract(decision, '$.exception') = 1`,
    )
    return new Set(rows.map((r) => uuidFromColumn(r.transaction_id)))
  }

  /** The live lines that wrote to these transactions. */
  async forTransactions(ids: readonly UUID[]): Promise<ImportLine[]> {
    if (ids.length === 0) return []
    const rows = await this.db.exec<ImportLineRow>(
      `SELECT * FROM import_lines
       WHERE deleted_at_utc IS NULL AND ${IN_LIST('transaction_id')}
       ORDER BY line_at_utc, id`,
      [JSON.stringify(ids)],
    )
    return rows.map(rowToImportLine)
  }

  /**
   * Per account with live lines: its newest line's moment, and the sources of its lines, sorted.
   * An account with statement lines (`STATEMENT_SOURCES`) reads those only, so a MoneyLover line
   * newer than its last statement never moves where its next export should start; an account with
   * none reads its other lines (a MoneyLover account's own).
   */
  async newestPerAccount(): Promise<ImportedSoFar[]> {
    const all = await this.db.exec<{ account_id: string; source: string; line_at: string }>(
      `SELECT account_id, source, MAX(line_at_utc) AS line_at FROM import_lines
       WHERE deleted_at_utc IS NULL
       GROUP BY account_id, source
       ORDER BY account_id, source`,
    )
    const statement = (source: string) => (STATEMENT_SOURCES as readonly string[]).includes(source)
    const withStatements = new Set(all.filter((r) => statement(r.source)).map((r) => r.account_id))
    const rows = all.filter((r) => !withStatements.has(r.account_id) || statement(r.source))
    const perAccount = new Map<string, ImportedSoFar>()
    for (const row of rows) {
      const lineAt = instantFromColumn(row.line_at)
      const account = perAccount.get(row.account_id)
      if (!account) {
        perAccount.set(row.account_id, {
          account_id: shortIdFromColumn(row.account_id),
          sources: [row.source],
          line_at: lineAt,
        })
      } else {
        account.sources.push(row.source)
        if (lineAt > account.line_at) account.line_at = lineAt
      }
    }
    return [...perAccount.values()]
  }

  /**
   * Records the lines (an upsert by id, in one statement): a new id is
   * inserted, stamped `stamp`; an existing one, live or forgotten, gets every
   * field written, `updated_at_utc = stamp` and is live again. Each write's
   * decision records are appended to the stored log, whose earlier records
   * stay (design §6.1). A line with no records at all keeps a NULL log.
   */
  async recordIn(tx: SqlExecutor, rows: readonly ImportLineWrite[], stamp: string): Promise<void> {
    if (rows.length === 0) return
    const stored = await tx.exec<{ id: string; decision: string | null }>(
      `SELECT id, decision FROM import_lines WHERE ${IN_LIST('id')}`,
      [JSON.stringify(rows.map((r) => r.id))],
    )
    const logs = new Map(
      stored.map((r) => [r.id, decisionLogFromColumn(r.decision) ?? { records: [] }]),
    )
    const written = rows.map((row) => {
      // A line written twice in one call gathers both writes' records.
      const earlier = logs.get(row.id) ?? { records: [] }
      const log: DecisionLog = { ...earlier, records: [...earlier.records, ...row.decision] }
      if (row.exception === true) log.exception = true
      else if (row.exception === false) delete log.exception
      logs.set(row.id, log)
      return {
        id: row.id,
        source: row.source,
        account_id: row.account_id,
        line_key: row.line_key,
        occurrence: row.occurrence,
        line_at_utc: instantToColumn(row.line_at_utc),
        state: row.state,
        replaced_by: row.replaced_by,
        transaction_id: row.transaction_id,
        text_match: row.text_match,
        kind: row.kind,
        raw: JSON.stringify(row.raw),
        written: row.written === null ? null : JSON.stringify(row.written),
        decision:
          log.records.length === 0 && log.exception !== true ? null : JSON.stringify(log),
      }
    })
    // One statement: a replaced pending line may come before the line that
    // replaced it, as the foreign key on replaced_by is checked at its end.
    const field = (name: string) => `json_extract(w.value, '$.${name}')`
    await tx.run(
      `INSERT INTO import_lines (id, source, account_id, line_key, occurrence, line_at_utc, state,
         replaced_by, transaction_id, text_match, kind, raw, written, decision,
         created_at_utc, updated_at_utc)
       SELECT ${[
         'id',
         'source',
         'account_id',
         'line_key',
         'occurrence',
         'line_at_utc',
         'state',
         'replaced_by',
         'transaction_id',
         'text_match',
         'kind',
         'raw',
         'written',
         'decision',
       ]
         .map(field)
         .join(', ')}, ?1, ?1
       FROM json_each(?2) AS w WHERE true
       ON CONFLICT (id) DO UPDATE SET
         source = excluded.source, account_id = excluded.account_id,
         line_key = excluded.line_key, occurrence = excluded.occurrence,
         line_at_utc = excluded.line_at_utc, state = excluded.state,
         replaced_by = excluded.replaced_by, transaction_id = excluded.transaction_id,
         text_match = excluded.text_match, kind = excluded.kind, raw = excluded.raw,
         written = excluded.written, decision = excluded.decision,
         updated_at_utc = excluded.updated_at_utc, deleted_at_utc = NULL`,
      [stamp, JSON.stringify(written)],
    )
  }

  /** The lines among `ids` the table holds, live or forgotten, read in `ex` (a commit's or an Undo's transaction). */
  async storedIn(ex: SqlExecutor, ids: readonly UUID[]): Promise<ImportLine[]> {
    if (ids.length === 0) return []
    const rows = await ex.exec<ImportLineRow>(
      `SELECT * FROM import_lines WHERE ${IN_LIST('id')} ORDER BY id`,
      [JSON.stringify(ids)],
    )
    return rows.map(rowToImportLine)
  }

  /**
   * Writes the lines back as they were before the Import stamped `importStamp` wrote over them
   * (its Undo, design §9.6), in one statement: every field as given, live, `updated_at_utc =
   * stamp`. Their decision logs stay as stored, with each record of that Import (`at` =
   * `importStamp`) marked undone at `stamp`; a line that Import gave no record of its own (a
   * pending row it replaced) keeps its log as it is.
   */
  async putBackIn(
    tx: SqlExecutor,
    rows: readonly Omit<ImportLineWrite, 'decision'>[],
    importStamp: string,
    stamp: string,
  ): Promise<void> {
    if (rows.length === 0) return
    const stored = await tx.exec<{ id: string; decision: string | null }>(
      `SELECT id, decision FROM import_lines WHERE ${IN_LIST('id')}`,
      [JSON.stringify(rows.map((r) => r.id))],
    )
    const decisions = new Map(
      stored.map((r) => {
        const log = decisionLogFromColumn(r.decision)
        if (log === null) return [r.id, null]
        const records = log.records.map((rec) =>
          rec.at === importStamp && rec.undone_at === undefined
            ? { ...rec, undone_at: stamp }
            : rec,
        )
        return [r.id, JSON.stringify({ ...log, records })]
      }),
    )
    const back = rows.map((row) => ({
      id: row.id,
      source: row.source,
      account_id: row.account_id,
      line_key: row.line_key,
      occurrence: row.occurrence,
      line_at_utc: instantToColumn(row.line_at_utc),
      state: row.state,
      replaced_by: row.replaced_by,
      transaction_id: row.transaction_id,
      text_match: row.text_match,
      kind: row.kind,
      raw: JSON.stringify(row.raw),
      written: row.written === null ? null : JSON.stringify(row.written),
      decision: decisions.get(row.id) ?? null,
    }))
    const field = (name: string) => `json_extract(b.value, '$.${name}')`
    // One statement: a line put back may name, as replaced_by, another put back after it.
    await tx.run(
      `UPDATE import_lines SET
         source = ${field('source')}, account_id = ${field('account_id')},
         line_key = ${field('line_key')}, occurrence = ${field('occurrence')},
         line_at_utc = ${field('line_at_utc')}, state = ${field('state')},
         replaced_by = ${field('replaced_by')}, transaction_id = ${field('transaction_id')},
         text_match = ${field('text_match')}, kind = ${field('kind')}, raw = ${field('raw')},
         written = ${field('written')}, decision = ${field('decision')},
         updated_at_utc = ?1, deleted_at_utc = NULL
       FROM json_each(?2) AS b
       WHERE import_lines.id = ${field('id')}`,
      [stamp, JSON.stringify(back)],
    )
  }

  /**
   * Forgets the live lines among `ids` (a soft delete stamped `stamp`), and
   * marks the newest record of each one's decision log undone at `stamp`: the
   * log stays, so an undone pairing can be told from a kept one (§6.1).
   */
  async forgetIn(tx: SqlExecutor, ids: readonly UUID[], stamp: string): Promise<void> {
    if (ids.length === 0) return
    const rows = await tx.exec<{ id: string; decision: string | null }>(
      `SELECT id, decision FROM import_lines WHERE deleted_at_utc IS NULL AND ${IN_LIST('id')}`,
      [JSON.stringify(ids)],
    )
    if (rows.length === 0) return
    const forgotten = rows.map((row) => {
      const log = decisionLogFromColumn(row.decision) ?? { records: [] }
      const newest = log.records[log.records.length - 1]
      if (newest === undefined) return { id: row.id, decision: row.decision }
      const records = [...log.records.slice(0, -1), { ...newest, undone_at: stamp }]
      return { id: row.id, decision: JSON.stringify({ ...log, records }) }
    })
    await tx.run(
      `UPDATE import_lines SET deleted_at_utc = ?1, updated_at_utc = ?1,
         decision = json_extract(f.value, '$.decision')
       FROM json_each(?2) AS f
       WHERE import_lines.id = json_extract(f.value, '$.id')`,
      [stamp, JSON.stringify(forgotten)],
    )
  }

  /**
   * Soft-deletes the live lines among `ids`, stamped `stamp` (`deleted_at_utc`, `updated_at_utc`).
   * The decision log stays untouched: Undo's `putBackIn` brings the line back as it was.
   */
  async tombstoneIn(tx: SqlExecutor, ids: readonly UUID[], stamp: string): Promise<void> {
    if (ids.length === 0) return
    await tx.run(
      `UPDATE import_lines SET deleted_at_utc = ?1, updated_at_utc = ?1
       WHERE deleted_at_utc IS NULL AND id IN (SELECT value FROM json_each(?2))`,
      [stamp, JSON.stringify(ids)],
    )
  }
}
