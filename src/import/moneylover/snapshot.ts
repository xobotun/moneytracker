// The reads of the MoneyLover slice of a review snapshot (`MoneyLoverSnapshot`; moneylover design
// §4): the recorded lines, the app's rows around the export's days, the statement lines those
// rows hold and each account's newest statement day. Each read is its own call, outside any
// database transaction (CLAUDE.md, Concurrency); the store (Task 19) adds `stagedStatement`.

import { momentAt, wallOf } from '../../db/LocalMoment'
import type { ShortId } from '../../db/shortId'
import type { Account, ImportLine, Transaction } from '../../db/types'
import type { UUID } from '../../db/uuid'
import type { ImportLinesRepository } from '../../db/repositories/ImportLinesRepository'
import type { TransactionsRepository } from '../../db/repositories/TransactionsRepository'
import { STATEMENT_SOURCES, type LineChoice, type StagedFile, type StagedLine, type WrittenFields } from '../types'
import { MONEYLOVER_SOURCE, type MoneyLoverSnapshot } from './types'

export interface MoneyLoverReads {
  importLines: ImportLinesRepository
  transactions: TransactionsRepository
}

/** How many days before the export's first day its rows are read from (a row may sit a little early). */
const DAYS_BEFORE = 3

/** `day` ('YYYY-MM-DD') moved by `by` days. */
function shiftDay(day: string, by: number): string {
  const d = new Date(`${day}T12:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + by)
  return d.toISOString().slice(0, 10)
}

/** The ids of the rows a recorded line names: its transaction, and the rows it covers (§3.3). */
function namedRows(line: ImportLine): UUID[] {
  const ids: UUID[] = []
  if (line.transaction_id !== null) ids.push(line.transaction_id)
  const covers = (line.written as WrittenFields | null)?.covers ?? []
  for (const cover of covers) ids.push(cover.transaction_id)
  return ids
}

/**
 * Everything of `MoneyLoverSnapshot` but `stagedStatement`, which the store adds from the bank
 * review. `rows` are the live rows of every live account in the export's currencies from its first
 * day − 3 (no upper bound), and every live row a recorded line names. `statementLines` holds
 * statement-source lines only: a MoneyLover line never claims a row against a bank line.
 */
export async function readMoneyLoverSnapshot(
  reads: MoneyLoverReads,
  input: {
    files: readonly StagedFile[]
    lines: readonly StagedLine[]
    missingChoices: ReadonlyMap<string, LineChoice>
    accounts: readonly Account[]
    homeZone: string
  },
): Promise<Omit<MoneyLoverSnapshot, 'stagedStatement'>> {
  const { files, lines, missingChoices, accounts, homeZone } = input

  const recorded = await reads.importLines.ofSource(MONEYLOVER_SOURCE)

  const currencies = new Set(lines.map((l) => l.line.currency))
  const days = lines.flatMap((l) => (l.line.date === null ? [] : [l.line.date])).sort()
  const accountIds = accounts
    .filter((a) => a.deleted_at_utc === null && currencies.has(a.balance.currency))
    .map((a) => a.id)
  const inRange =
    days.length === 0 ? [] : await reads.transactions.listForImport(accountIds, shiftDay(days[0]!, -DAYS_BEFORE))

  const have = new Map<UUID, Transaction>(inRange.map((t) => [t.id, t]))
  const rows = [...inRange]
  for (const id of new Set(recorded.flatMap(namedRows))) {
    if (have.has(id)) continue
    const row = await reads.transactions.findById(id)
    if (row === null) continue
    have.set(id, row)
    rows.push(row)
  }

  const held = await reads.importLines.forTransactions(rows.map((r) => r.id))
  const statementLines = new Map<UUID, ImportLine[]>()
  for (const line of held) {
    if (!(STATEMENT_SOURCES as readonly string[]).includes(line.source)) continue
    if (line.transaction_id === null) continue
    const list = statementLines.get(line.transaction_id)
    if (list) list.push(line)
    else statementLines.set(line.transaction_id, [line])
  }

  const newest = await reads.importLines.newestStatementLines()
  const statementDays = new Map<ShortId, string>(
    [...newest].map(([account, at]) => [account, wallOf(momentAt(at, homeZone)).day]),
  )

  return { files, lines, missingChoices, recorded, rows, statementLines, statementDays, homeZone }
}
