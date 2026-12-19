// A MoneyLover export imported again (docs/plans/2026-12-19-moneylover-import-design.md §8, R1–R18,
// O5): what a row seen before does now (R1–R7, R9, R10), the rows edited in MoneyLover taken for
// their old lines (R8), which recorded lines count as missing from the export (R16, R17), and what
// a missing line does (R13, R14). Each case compares the file's row now, the row as last seen (the
// line's `raw`), what the line wrote (`written`) and the transaction now. Pure.

import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import type { CategoryPart, ImportLine, Transaction } from '../../db/types'
import { compareText } from '../bridges'
import {
  STATEMENT_SOURCES,
  type DecisionRecord,
  type ParsedLine,
  type StagedFile,
  type StagedLine,
  type WrittenFields,
} from '../types'
import { mlContent, mlLineKey, type MlKeys } from './keys'
import { mlNote, noteHolds } from './notes'
import { partsHold } from './splits'
import { isMoneyLoverFile, MONEYLOVER_SOURCE } from './types'

/** Whether what a line wrote of one field is still on the row (§3.5), and whether it wrote any. */
export interface MlHeld {
  holds: boolean // vacuously true when it wrote none (`noteHolds`, `partsHold`)
  wrote: boolean
}

export type MlSeen =
  | { kind: 'unchanged' } // R1; and every row of an older export (R16)
  | { kind: 'row_deleted' } // R9: Pavel deleted its row; not offered again
  /**
   * Its row was deleted by this line's own "No longer in MoneyLover: delete the row it made" (R14),
   * and the row is in MoneyLover again: it is taken as new (matched afresh; on an Add account a
   * new row at the line's own transaction id), never `row_deleted`.
   */
  | { kind: 'readded' }
  | { kind: 'ignored_before' } // R10
  | ({ kind: 'note' } & MlHeld) // R2, R3, R4
  | ({ kind: 'category' } & MlHeld) // R5, R6, R7
  | { kind: 'note_and_category'; note: MlHeld; category: MlHeld }

/** A new line of the export: a row no recorded line was paired with (`MlKeyed.recorded` null). */
export interface MlFresh {
  ref: string
  line: ParsedLine
  account: ShortId // the app account its MoneyLover account is answered with
}

/** A field of `raw` by its column name, as the reader writes it (`MONEYLOVER_COLUMNS`). */
function field(raw: Record<string, unknown>, name: string): string {
  const value = raw[name]
  return typeof value === 'string' ? value : ''
}

/** The day of a recorded line: its moment is its date at 12:00 UTC (§3.2), so in any run zone. */
const dayOf = (line: Pick<ImportLine, 'line_at_utc'>): string =>
  line.line_at_utc.toISOString().slice(0, 10)

const isLive = (line: ImportLine) =>
  line.source === MONEYLOVER_SOURCE && line.deleted_at_utc === null

/** The newest record of the line's log that no Undo took back. */
function newestRecord(line: ImportLine): DecisionRecord | null {
  const records = line.decision?.records ?? []
  for (let i = records.length - 1; i >= 0; i--) {
    if (records[i]!.undone_at === undefined) return records[i]!
  }
  return null
}

/** A record of R14's question ("No longer in MoneyLover") answered `outcome`. */
const missingAnswered = (r: DecisionRecord, outcome: 'delete' | 'record') =>
  r.proposed.reason === 'ml_missing' && r.chosen.outcome === outcome && r.undone_at === undefined

/** R14 "Keep it": the log keeps such an answer, not undone; it is not asked again. */
function keptByPavel(line: ImportLine): boolean {
  return (line.decision?.records ?? []).some((r) => missingAnswered(r, 'record'))
}

/** The line's row was last deleted by its own R14 "delete" (its newest record, not undone). */
function deletedAsMissing(line: ImportLine): boolean {
  const newest = newestRecord(line)
  return newest !== null && missingAnswered(newest, 'delete')
}

// ---------- a row seen before (R1–R7, R9, R10) ----------

/**
 * A staged row paired with its recorded line (`MlKeyed.recorded`), against its row now (`row`:
 * the live transaction the line names, null when there is none).
 * - Recorded `skipped`: `ignored_before` (R10).
 * - Its row gone: `readded` when the line's own R14 "delete" removed it and the export is not older
 *   (`older`, from `olderExports`), else `row_deleted` (R9).
 * - An older export (R16) changes nothing: `unchanged`, so it never takes a row back to an
 *   earlier note or category.
 * - Otherwise only the note (as `mlNote` reads it: MoneyLover's transfer wording is no note) and the
 *   category count: the account, the event, Exclude Report and `ID` change nothing (R1). A changed
 *   one says whether the row still holds what the line wrote of it (`noteHolds`, `partsHold`
 *   through `resolve`, the bank's fee part `feePart` left out, MLOVER-06.5) and whether it wrote any.
 * The key (date, amount, currency) is equal by the pairing. A `replaced` line is never paired.
 */
export function seenOutcome(
  line: ParsedLine,
  recorded: ImportLine,
  row: Transaction | null,
  resolve: (id: ShortId) => ShortId | null,
  feePart: CategoryPart | null,
  older = false,
): MlSeen {
  if (recorded.source !== MONEYLOVER_SOURCE) {
    throw new Error(`Not a MoneyLover line: ${recorded.id} (${recorded.source})`)
  }
  if (recorded.state === 'skipped') return { kind: 'ignored_before' }
  if (recorded.state !== 'joined' && recorded.state !== 'imported') {
    throw new Error(`A ${recorded.state} line is never paired with a row: ${recorded.id}`)
  }
  if (row === null || row.deleted_at_utc !== null) {
    return !older && deletedAsMissing(recorded) ? { kind: 'readded' } : { kind: 'row_deleted' }
  }
  if (older) return { kind: 'unchanged' }

  const was = recorded.raw
  const written = (recorded.written ?? {}) as WrittenFields
  const noteChanged = mlNote(line) !== mlNote({ ...line, text: field(was, 'Note') })
  const categoryChanged = field(line.raw, 'Category') !== field(was, 'Category')
  const note: MlHeld = {
    holds: noteHolds(written, row),
    wrote: written.description__user !== undefined,
  }
  const category: MlHeld = {
    holds: partsHold(written, row, resolve, feePart),
    wrote: written.categories !== undefined,
  }
  if (noteChanged && categoryChanged) return { kind: 'note_and_category', note, category }
  if (noteChanged) return { kind: 'note', ...note }
  if (categoryChanged) return { kind: 'category', ...category }
  return { kind: 'unchanged' }
}

// ---------- rows edited in MoneyLover (R8) ----------

/** `ml|<date>|<amount>|<currency>` in its parts. */
function keyParts(key: string): { date: string; amount: string; currency: string } {
  const [ml, date, amount, currency] = key.split('|')
  if (ml !== 'ml' || date === undefined || amount === undefined || currency === undefined) {
    throw new Error(`Not a MoneyLover key: ${key}`)
  }
  return { date, amount, currency }
}

/**
 * Whether a new line and a missing line may be one row edited in MoneyLover (R8): the same app
 * account, the same MoneyLover account, note, category and event (as written), the same currency,
 * and the same date or the same amount.
 */
function editedFrom(fresh: MlFresh, missing: ImportLine): boolean {
  if (fresh.account !== missing.account_id) return false // R8a: another app account
  if (mlContent(fresh.line.raw, false) !== mlContent(missing.raw, false)) return false
  const now = keyParts(mlLineKey(fresh.line))
  const then = keyParts(missing.line_key)
  return now.currency === then.currency && (now.date === then.date || now.amount === then.amount)
}

/**
 * Every missing line each new line may be the edit of (R8), by the new line's ref; a new line
 * with none is left out. More than one either way means they wait with no default (R8).
 */
export function editedCandidates(
  fresh: readonly MlFresh[],
  missing: readonly ImportLine[],
): Map<string, ImportLine[]> {
  const out = new Map<string, ImportLine[]>()
  const lines = [...missing].sort((a, b) => compareText(a.id, b.id))
  for (const f of fresh) {
    const fits = lines.filter((m) => editedFrom(f, m))
    if (fits.length > 0) out.set(f.ref, fits)
  }
  return out
}

/**
 * R8: before matching, a new line and a missing line of the same app account and the same
 * MoneyLover account, note, category and event, with the same date or the same amount. Only a pair
 * neither side of which fits another: several such pairs on one line give none (they wait,
 * `editedCandidates`). A missing line recorded `skipped` pairs too (R8b).
 */
export function editedPairs(
  fresh: readonly MlFresh[],
  missing: readonly ImportLine[],
): Map<string, ImportLine> {
  const candidates = editedCandidates(fresh, missing)
  const fits = new Map<UUID, number>() // missing line → how many new lines it fits
  for (const lines of candidates.values()) {
    for (const m of lines) fits.set(m.id, (fits.get(m.id) ?? 0) + 1)
  }
  const out = new Map<string, ImportLine>()
  for (const [ref, lines] of candidates) {
    if (lines.length === 1 && fits.get(lines[0]!.id) === 1) out.set(ref, lines[0]!)
  }
  return out
}

/**
 * D6 (R8 with R16): the new lines of an export `olderExports` names that are the earlier form of a
 * line recorded `replaced` since (the same app account, key and content, Exclude Report included,
 * as `keyMoneyLover` tells a row come back to a replaced line): such a row is that line seen
 * before, never a new row beside the edited one. One new line per replaced line, in file order.
 */
export function earlierForms(
  fresh: readonly MlFresh[],
  recorded: readonly ImportLine[],
): Map<string, ImportLine> {
  const groupOf = (account: string, key: string, content: string) =>
    JSON.stringify([account, key, content])
  const waiting = new Map<string, ImportLine[]>()
  const replaced = recorded
    .filter((l) => isLive(l) && l.state === 'replaced')
    .sort((a, b) => a.occurrence - b.occurrence || compareText(a.id, b.id))
  for (const line of replaced) {
    const group = groupOf(line.account_id, line.line_key, mlContent(line.raw))
    const queue = waiting.get(group)
    if (queue) queue.push(line)
    else waiting.set(group, [line])
  }
  const out = new Map<string, ImportLine>()
  const ordered = [...fresh].sort(
    (a, b) => a.line.position - b.line.position || compareText(a.ref, b.ref),
  )
  for (const f of ordered) {
    const line = waiting.get(groupOf(f.account, mlLineKey(f.line), mlContent(f.line.raw)))?.shift()
    if (line !== undefined) out.set(f.ref, line)
  }
  return out
}

// ---------- missing lines (R13–R18) ----------

interface Export {
  file: StagedFile
  accounts: Set<string> // its MoneyLover accounts
  first: string
  last: string
  left: Set<string> // the import lines its lines left staging as (`left_lines`)
  older: boolean
}

/**
 * Each MoneyLover export in review, from its staged lines and the recorded lines its lines left
 * staging as at an earlier Import (`left_lines`): so an Import that took some of its lines changes
 * neither its accounts nor its dates. Older (R16): its last date is before the newest day of the
 * live recorded lines of its accounts, `replaced` ones left out (an R8 edit's old date says nothing
 * of how new an export is).
 */
function exportsOf(
  files: readonly StagedFile[],
  lines: readonly StagedLine[],
  recorded: readonly ImportLine[],
): Export[] {
  const byId = new Map(recorded.filter(isLive).map((l) => [l.id as string, l]))
  const out: Export[] = []
  for (const file of files) {
    if (!isMoneyLoverFile(file)) continue
    const accounts = new Set<string>()
    const days: string[] = []
    for (const l of lines) {
      if (l.file_id !== file.id || l.line.source !== MONEYLOVER_SOURCE || l.line.date === null) continue
      accounts.add(l.line.product)
      days.push(l.line.date)
    }
    const left = new Set<string>(file.left_lines ?? [])
    for (const id of left) {
      const line = byId.get(id)
      if (line === undefined) continue
      accounts.add(field(line.raw, 'Account'))
      days.push(dayOf(line))
    }
    if (days.length === 0) continue
    days.sort()
    out.push({ file, accounts, first: days[0]!, last: days[days.length - 1]!, left, older: false })
  }
  for (const e of out) {
    let newest = ''
    for (const line of byId.values()) {
      if (line.state === 'replaced' || !e.accounts.has(field(line.raw, 'Account'))) continue
      const day = dayOf(line)
      if (day > newest) newest = day
    }
    e.older = e.last < newest
  }
  return out
}

/** R16: the MoneyLover exports in review that are older than the lines recorded of their accounts. */
export function olderExports(
  files: readonly StagedFile[],
  lines: readonly StagedLine[],
  recorded: readonly ImportLine[],
): Set<UUID> {
  return new Set(exportsOf(files, lines, recorded).flatMap((e) => (e.older ? [e.file.id] : [])))
}

/** Per MoneyLover account, the newest export holding it (latest `added_at`, then id). */
function decidingExports(exports: readonly Export[]): Map<string, Export> {
  const out = new Map<string, Export>()
  for (const e of exports) {
    for (const account of e.accounts) {
      const held = out.get(account)
      const newer =
        held === undefined ||
        e.file.added_at.getTime() > held.file.added_at.getTime() ||
        (e.file.added_at.getTime() === held.file.added_at.getTime() &&
          compareText(e.file.id, held.file.id) > 0)
      if (newer) out.set(account, e)
    }
  }
  return out
}

/**
 * Which recorded lines count as missing (R16, R17): of the export's MoneyLover accounts, dated
 * within its first and last date, the export not older than the newest recorded line of those
 * accounts. The export that judges a line is the newest one in review holding its MoneyLover
 * account (`raw.Account`). Never missing: a line that export's lines left staging as at an
 * earlier Import (it holds it), a `replaced` line (it names the line that replaced it), a
 * tombstone or another source's line. A `skipped` line can be missing (R8b pairs it). Asked of the
 * recorded lines no staged row was paired with (`missingLines`).
 */
export function missingWindow(
  files: readonly StagedFile[],
  lines: readonly StagedLine[],
  recorded: readonly ImportLine[],
): (line: ImportLine) => boolean {
  const deciding = decidingExports(exportsOf(files, lines, recorded))
  return (line) => {
    if (!isLive(line) || line.state === 'replaced') return false
    const e = deciding.get(field(line.raw, 'Account'))
    if (e === undefined || e.older || e.left.has(line.id)) return false
    const day = dayOf(line)
    return e.first <= day && day <= e.last
  }
}

/**
 * The recorded lines missing from the export: those of the keys a staged row met that no row
 * took (`MlKeys.unpaired`), and every line of a key no staged row met, each as `inWindow` judges
 * it (`missingWindow`). In the order of `recorded`.
 */
export function missingLines(
  keys: MlKeys,
  recorded: readonly ImportLine[],
  inWindow: (line: ImportLine) => boolean,
): ImportLine[] {
  const groupOf = (account: string, key: string) => JSON.stringify([account, key])
  const met = new Set([...keys.keyed.values()].map((k) => groupOf(k.account_id, k.line_key)))
  const unpaired = new Set(keys.unpaired.map((l) => l.id as string))
  return recorded.filter(
    (l) =>
      (unpaired.has(l.id) || !met.has(groupOf(l.account_id, l.line_key))) &&
      inWindow(l),
  )
}

export type MlMissing = { kind: 'stays' } | { kind: 'ask' } | { kind: 'kept' } // R13, R14, R14 kept

/** Whether a live MoneyLover line other than `line` holds `row`: its transaction, or a row it covers. */
function holdsRow(other: ImportLine, line: ImportLine, row: UUID): boolean {
  if (other.id === line.id || !isLive(other) || other.state === 'replaced') return false
  if (other.transaction_id === row) return true
  const covers = ((other.written ?? {}) as WrittenFields).covers
  return Array.isArray(covers) && covers.some((c) => c?.transaction_id === row)
}

/**
 * What a line missing from the export does (R13, R14, O5), `row` its live transaction (null when
 * there is none), `statementLines` the statement-source lines that hold it, and `present` the
 * recorded lines a staged row of this export was paired with (`MlKeyed.recorded`; any of them,
 * those that name another row are passed over):
 * - a line that augmented (`joined`), or holds no row of its own (`skipped`, `replaced`): `stays`,
 *   nothing asked (R13);
 * - a line that made its row (`imported`): `stays` when a live statement line holds the row (O5,
 *   the bank's row), when a line still in the export holds it too (the other side of a transfer Add
 *   made, or a line two devices recorded for it), or when the row is gone already; `kept` when its
 *   log keeps R14's "Keep it", not undone; else `ask` ("No longer in MoneyLover: delete the row it
 *   made" or "Keep it").
 */
export function missingOutcome(
  line: ImportLine,
  row: Transaction | null,
  statementLines: readonly ImportLine[],
  present: readonly ImportLine[] = [],
): MlMissing {
  if (line.state !== 'imported') return { kind: 'stays' }
  if (row === null || row.deleted_at_utc !== null) return { kind: 'stays' }
  const bank = statementLines.some(
    (l) =>
      l.deleted_at_utc === null &&
      (STATEMENT_SOURCES as readonly string[]).includes(l.source) &&
      l.transaction_id === row.id,
  )
  if (bank || present.some((other) => holdsRow(other, line, row.id))) return { kind: 'stays' }
  return keptByPavel(line) ? { kind: 'kept' } : { kind: 'ask' }
}
