// A MoneyLover export imported again (docs/plans/2026-12-19-moneylover-import-design.md §8, R1–R18,
// O5): what a row seen before does now (R1–R7, R9, R10), the rows edited in MoneyLover taken for
// their old lines (R8), which recorded lines count as missing from the export (R16, R17), what a
// missing line does (R13, R14), and the rows a sync between two devices left wrong: a row an Add
// made that no line holds (`strayRows`) and a leg two lines hold (`heldTwice`). Each case compares
// the file's row now, the row as last seen (the line's `raw`), what the line wrote (`written`) and
// the transaction now. Pure.

import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import type { CategoryPart, ImportLine, Transaction } from '../../db/types'
import { compareText } from '../bridges'
import { importTransactionId } from '../keys'
import {
  STATEMENT_SOURCES,
  type DecisionRecord,
  type ParsedLine,
  type StagedFile,
  type StagedLine,
  type WrittenFields,
} from '../types'
import { mlContent, mlLineKey, type MlKeys } from './keys'
import { ignoredChanges } from './match'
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

// ---------- who holds a row ----------

/**
 * Whether `line` holds the row `row`: a live MoneyLover line, not `replaced` (it gave way to the
 * line that replaced it), whose transaction it is or which covers it (§3.3). R14's `present`,
 * `strayRows` and `heldTwice` all read holds this way.
 */
export function holdsRow(line: ImportLine, row: UUID): boolean {
  if (!isLive(line) || line.state === 'replaced') return false
  if (line.transaction_id === row) return true
  const covers = ((line.written ?? {}) as WrittenFields).covers
  return Array.isArray(covers) && covers.some((c) => c?.transaction_id === row)
}

/** Whether a live statement-source line holds the row (O5: the bank's row). */
function bankHolds(row: UUID, statementLines: readonly ImportLine[]): boolean {
  return statementLines.some(
    (l) =>
      l.deleted_at_utc === null &&
      (STATEMENT_SOURCES as readonly string[]).includes(l.source) &&
      l.transaction_id === row,
  )
}

// ---------- a row seen before (R1–R7, R9, R10) ----------

/**
 * A staged row paired with its recorded line (`MlKeyed.recorded`), against its row now (`row`:
 * the live transaction the line names, null when there is none). `older`: the row's export is one
 * `olderExports` names (R16); required, so that no caller forgets it.
 * - Recorded `skipped`: `ignored_before` (R10).
 * - Its row gone: `readded` when the line's own R14 "delete" removed it and the export is not
 *   older, else `row_deleted` (R9).
 * - An older export changes nothing: `unchanged`, so it never takes a row back to an earlier note
 *   or category.
 * - Otherwise only the note (as `mlNote` reads it: MoneyLover's transfer wording is no note) and the
 *   category count: the account, the event, Exclude Report and `ID` change nothing (R1). A changed
 *   one says whether the row still holds what the line wrote of it (`noteHolds`, `partsHold`
 *   through `resolve`, the bank's fee part `feePart` left out, MLOVER-06.5) and whether it wrote any.
 *   Each line of a group records the group's whole note and parts (§3.5), so a member's change is
 *   judged against the whole row (MLOVER-06.4); a cover line's other rows are the caller's to judge.
 * The key (date, amount, currency) is equal by the pairing. A `replaced` line is never paired.
 */
export function seenOutcome(
  line: ParsedLine,
  recorded: ImportLine,
  row: Transaction | null,
  resolve: (id: ShortId) => ShortId | null,
  feePart: CategoryPart | null,
  older: boolean,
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

/** What R8 compares, as written: the note, the category and the event (the account apart, I4). */
const editedContent = (raw: Record<string, unknown>) =>
  JSON.stringify([field(raw, 'Note'), field(raw, 'Category'), field(raw, 'Event')])

/** A rename of `renamesOf`: on app account `account`, MoneyLover account `from` is now `to`. */
const renameKey = (account: string, from: string, to: string) => JSON.stringify([account, from, to])

/**
 * I6: the MoneyLover accounts renamed since their lines were recorded, as `renameKey`s. The
 * evidence is a cross-name pair in the export: a staged row of MoneyLover account `to` that
 * `keyMoneyLover` paired with a recorded line of account `from`, on the same app account (a renamed
 * account's rows pair with its old lines by order). Without it, two MoneyLover accounts on one app
 * account stay apart: an export of one judges none of the other's lines and pairs none of them.
 */
export function renamesOf(lines: readonly StagedLine[], keys: MlKeys): Set<string> {
  const out = new Set<string>()
  for (const l of lines) {
    const k = keys.keyed.get(l.ref)
    if (k?.recorded == null) continue
    const from = field(k.recorded.raw, 'Account')
    if (from !== l.line.product) out.add(renameKey(k.account_id, from, l.line.product))
  }
  return out
}

/**
 * Whether a new line and a missing line may be one row edited in MoneyLover (R8): the same app
 * account, the same MoneyLover account or one renamed into it (`renames`, I6), the same note,
 * category and event (as written), the same currency, and the same date or the same amount.
 */
function editedFrom(fresh: MlFresh, missing: ImportLine, renames: ReadonlySet<string>): boolean {
  if (fresh.account !== missing.account_id) return false // R8a: another app account
  const named = field(fresh.line.raw, 'Account')
  const was = field(missing.raw, 'Account')
  if (named !== was && !renames.has(renameKey(fresh.account, was, named))) return false
  if (editedContent(fresh.line.raw) !== editedContent(missing.raw)) return false
  const now = keyParts(mlLineKey(fresh.line))
  const then = keyParts(missing.line_key)
  return now.currency === then.currency && (now.date === then.date || now.amount === then.amount)
}

/** The two name the same MoneyLover account. */
const sameAccount = (fresh: MlFresh, missing: ImportLine) =>
  field(fresh.line.raw, 'Account') === field(missing.raw, 'Account')

/**
 * Every missing line each new line may be the edit of (R8), by the new line's ref, those of its
 * own MoneyLover account first, then by id; a new line with none is left out. `renames`: from
 * `renamesOf`. A new line that `editedPairs` does not pair while it has one waits, with no default.
 */
export function editedCandidates(
  fresh: readonly MlFresh[],
  missing: readonly ImportLine[],
  renames: ReadonlySet<string>,
): Map<string, ImportLine[]> {
  const out = new Map<string, ImportLine[]>()
  const lines = [...missing].sort((a, b) => compareText(a.id, b.id))
  for (const f of fresh) {
    const fits = lines.filter((m) => editedFrom(f, m, renames))
    fits.sort((a, b) => Number(sameAccount(f, b)) - Number(sameAccount(f, a)))
    if (fits.length > 0) out.set(f.ref, fits)
  }
  return out
}

/** Of the fits, those of the same MoneyLover account when there is one, else all. */
function best<T>(fits: readonly T[], same: (x: T) => boolean): T[] {
  const named = fits.filter(same)
  return named.length > 0 ? named : [...fits]
}

/**
 * R8: before matching, a new line and a missing line of the same app account and MoneyLover
 * account (or one renamed into it, `renames` from `renamesOf`, I6), with the same note, category
 * and event and the same date or the same amount. Among a line's candidates, those of its own
 * MoneyLover account come first. A pair is made only when each side has the other as its one best
 * candidate; several such pairs on one line give none (they wait, `editedCandidates`). A missing
 * line recorded `skipped` pairs too (R8b). It runs in an older export too, where its pairs wait
 * (`olderExports`).
 */
export function editedPairs(
  fresh: readonly MlFresh[],
  missing: readonly ImportLine[],
  renames: ReadonlySet<string>,
): Map<string, ImportLine> {
  const candidates = editedCandidates(fresh, missing, renames)
  const byRef = new Map(fresh.map((f) => [f.ref, f]))
  const fitting = new Map<string, MlFresh[]>() // missing line → the new lines it fits
  for (const [ref, lines] of candidates) {
    for (const m of lines) {
      const list = fitting.get(m.id)
      if (list) list.push(byRef.get(ref)!)
      else fitting.set(m.id, [byRef.get(ref)!])
    }
  }
  const out = new Map<string, ImportLine>()
  for (const [ref, lines] of candidates) {
    const f = byRef.get(ref)!
    const mine = best(lines, (m) => sameAccount(f, m))
    if (mine.length !== 1) continue
    const m = mine[0]!
    const theirs = best(fitting.get(m.id)!, (g) => sameAccount(g, m))
    if (theirs.length === 1 && theirs[0]!.ref === ref) out.set(ref, m)
  }
  return out
}

/**
 * D6 (R8 with R16): the new lines of an export `olderExports` names that are the earlier form of a
 * line recorded `replaced` since (the same app account, key and content, Exclude Report included,
 * as `keyMoneyLover` tells a row come back to a replaced line): such a row is that line seen
 * before, never a new row beside the edited one. One new line per replaced line, in file order.
 * Asked before `editedPairs`, which then pairs only the new lines it left.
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
  accounts: Set<string> // the app accounts of its keyed lines and of the lines it left staging as
  names: Set<string> // its MoneyLover accounts, keyed, folded or left
  folded: Set<string> // its MoneyLover accounts no keyed line has: asked or ignored
  first: string
  last: string
  until: string // the last day it judges: its last date, or in an older export the newest recorded day
  left: Set<string> // the import lines its lines left staging as (`left_lines`)
  older: boolean
}

/**
 * Each MoneyLover export in review. Its dates are those of all its staged lines and of the
 * recorded lines its lines left staging as at an earlier Import (`left_lines`), so an Import that
 * took some of its lines changes neither its accounts nor its dates. Its app accounts are those of
 * its keyed lines (`keys`) and of those left lines: a folded account (asked or ignored), whose
 * rows were not keyed, holds no app account and judges nothing. Older (R16): its last date is
 * before the newest day of the live recorded lines of its app accounts, `replaced` ones left out
 * (an R8 edit's old date says nothing of how new an export is).
 */
function exportsOf(
  files: readonly StagedFile[],
  lines: readonly StagedLine[],
  recorded: readonly ImportLine[],
  keys: MlKeys,
): Export[] {
  const byId = new Map(recorded.filter(isLive).map((l) => [l.id as string, l]))
  const out: Export[] = []
  for (const file of files) {
    if (!isMoneyLoverFile(file)) continue
    const accounts = new Set<string>()
    const names = new Set<string>()
    const keyedNames = new Set<string>()
    const days: string[] = []
    for (const l of lines) {
      if (l.file_id !== file.id || l.line.source !== MONEYLOVER_SOURCE || l.line.date === null) continue
      days.push(l.line.date)
      names.add(l.line.product)
      const k = keys.keyed.get(l.ref)
      if (k === undefined) continue
      accounts.add(k.account_id)
      keyedNames.add(l.line.product)
      // I6: a row paired with a line of another MoneyLover account holds that account, renamed.
      const from = k.recorded === null ? null : field(k.recorded.raw, 'Account')
      if (from !== null && from !== l.line.product) {
        names.add(from)
        keyedNames.add(from)
      }
    }
    const left = new Set<string>(file.left_lines ?? [])
    for (const id of left) {
      const line = byId.get(id)
      if (line === undefined) continue
      accounts.add(line.account_id)
      names.add(field(line.raw, 'Account'))
      keyedNames.add(field(line.raw, 'Account'))
      days.push(dayOf(line))
    }
    if (days.length === 0) continue
    days.sort()
    const folded = new Set([...names].filter((n) => !keyedNames.has(n)))
    const last = days[days.length - 1]!
    let newest = ''
    for (const line of byId.values()) {
      if (line.state === 'replaced' || !accounts.has(line.account_id)) continue
      const day = dayOf(line)
      if (day > newest) newest = day
    }
    const older = last < newest
    out.push({ file, accounts, names, folded, first: days[0]!, last, until: older ? newest : last, left, older })
  }
  return out
}

/**
 * R16: the MoneyLover exports in review older than the lines recorded of their app accounts (see
 * `exportsOf`). In such an export nothing is asked (`missingOutcome`), a row seen before changes
 * nothing (`seenOutcome`), and an R8 pair and every new row wait, never ticked: whether it is older
 * may be wrong (its newest row moved to an earlier day), so it never writes on its own.
 */
export function olderExports(
  files: readonly StagedFile[],
  lines: readonly StagedLine[],
  recorded: readonly ImportLine[],
  keys: MlKeys,
): Set<UUID> {
  return new Set(exportsOf(files, lines, recorded, keys).flatMap((e) => (e.older ? [e.file.id] : [])))
}

/** Of `exports`, the newest (latest `added_at`, then id) for which `holds` is true. */
function newestOf(exports: readonly Export[], holds: (e: Export) => boolean): Export | undefined {
  let found: Export | undefined
  for (const e of exports) {
    if (!holds(e)) continue
    const newer =
      found === undefined ||
      e.file.added_at.getTime() > found.file.added_at.getTime() ||
      (e.file.added_at.getTime() === found.file.added_at.getTime() &&
        compareText(e.file.id, found.file.id) > 0)
    if (newer) found = e
  }
  return found
}

/**
 * Which recorded lines count as missing (R16, R17), and from which export: its id, or null. The
 * export that judges a line is the newest one in review holding its MoneyLover account
 * (`raw.Account`): keyed, folded, left, or renamed (a row of the export paired with a line of that
 * account, `renamesOf`, I6); a line of an account no export holds is never missing, though another
 * account on its app account is in the export. A line counts as missing when it lies within that export's
 * dates (in an older export up to the newest recorded day, so that R8 pairs a row moved off the
 * newest day, I2). Never missing: a line of a MoneyLover account the export holds folded (asked or
 * ignored), a line that export's lines left staging as at an earlier Import (it holds it), a
 * `replaced` line (it names the line that replaced it), a tombstone or another source's line. A
 * `skipped` line can be missing (R8b pairs it). Asked of the recorded lines no staged row was
 * paired with (`missingLines`); `keys` are those of the staged lines, folded ones having none.
 */
export function missingWindow(
  files: readonly StagedFile[],
  lines: readonly StagedLine[],
  recorded: readonly ImportLine[],
  keys: MlKeys,
): (line: ImportLine) => UUID | null {
  const exports = exportsOf(files, lines, recorded, keys)
  return (line) => {
    if (!isLive(line) || line.state === 'replaced') return null
    const name = field(line.raw, 'Account')
    const e = newestOf(exports, (x) => x.names.has(name))
    if (e === undefined || !e.accounts.has(line.account_id)) return null
    if (e.folded.has(name) || e.left.has(line.id)) return null
    const day = dayOf(line)
    return e.first <= day && day <= e.until ? e.file.id : null
  }
}

/**
 * The recorded lines missing from the export: those of the keys a staged row met that no row
 * took (`MlKeys.unpaired`), and every line of a key no staged row met, each as `judge` finds it
 * (`missingWindow`). In the order of `recorded`.
 */
export function missingLines(
  keys: MlKeys,
  recorded: readonly ImportLine[],
  judge: (line: ImportLine) => UUID | null,
): ImportLine[] {
  const groupOf = (account: string, key: string) => JSON.stringify([account, key])
  const met = new Set([...keys.keyed.values()].map((k) => groupOf(k.account_id, k.line_key)))
  const unpaired = new Set(keys.unpaired.map((l) => l.id as string))
  return recorded.filter(
    (l) =>
      (unpaired.has(l.id) || !met.has(groupOf(l.account_id, l.line_key))) && judge(l) !== null,
  )
}

export type MlMissing = { kind: 'stays' } | { kind: 'ask' } | { kind: 'kept' } // R13, R14, R14 kept

/**
 * What a line missing from the export does (R13, R14, O5, R16). `row`: its live transaction (null
 * when there is none); `statementLines`: the statement-source lines that hold it; `present`: the
 * recorded lines a staged row of this export was paired with (`MlKeyed.recorded`; those naming
 * another row are passed over); `older`: the export that judges it (`missingWindow`) is one
 * `olderExports` names. `present` and `older` are required, so that no caller forgets them.
 * - An older export asks nothing (R16): `stays`.
 * - A line that augmented (`joined`), or holds no row of its own (`skipped`, `replaced`): `stays`,
 *   nothing asked (R13).
 * - A line that made its row (`imported`): `stays` when a live statement line holds the row (O5,
 *   the bank's row), when a line still in the export holds it too (the other side of a transfer Add
 *   made, a covering line, or a line a second device recorded for it), or when the row is gone
 *   already; `kept` when its log keeps R14's "Keep it", not undone; else `ask` ("No longer in
 *   MoneyLover: delete the row it made" or "Keep it").
 */
export function missingOutcome(
  line: ImportLine,
  row: Transaction | null,
  statementLines: readonly ImportLine[],
  present: readonly ImportLine[],
  older: boolean,
): MlMissing {
  if (older || line.state !== 'imported') return { kind: 'stays' }
  if (row === null || row.deleted_at_utc !== null) return { kind: 'stays' }
  if (bankHolds(row.id, statementLines)) return { kind: 'stays' }
  if (present.some((other) => other.id !== line.id && holdsRow(other, row.id))) {
    return { kind: 'stays' }
  }
  return keptByPavel(line) ? { kind: 'kept' } : { kind: 'ask' }
}

// ---------- rows a sync between two devices left wrong (E1, I5) ----------

/**
 * I3 (E1): the live rows a MoneyLover Add made that nothing holds: a row whose id is the
 * `importTransactionId` of a live MoneyLover line (any state: a `replaced` line's own row too),
 * held by no live, non-`replaced` MoneyLover line (`holdsRow`; a line replaced by an ignored
 * change still holds it, `ignoredChanges`) and by no live statement line
 * (`statementLines`, O5). Two devices that recorded one line id for different rows leave one
 * behind after a sync; the review lists each for deletion, unticked (`MoneyLoverOutcome` `stray`).
 * In the order of `rows`.
 */
export function strayRows(
  recorded: readonly ImportLine[],
  rows: readonly Transaction[],
  statementLines: ReadonlyMap<UUID, readonly ImportLine[]>,
): Transaction[] {
  const live = recorded.filter(isLive)
  const made = new Set<string>(
    live.map((l) => importTransactionId([{ id: l.id, line_at: l.line_at_utc }])),
  )
  const held = new Set<string>()
  const ignored = ignoredChanges(recorded)
  for (const l of live) {
    if (l.state === 'replaced' && !ignored.has(l.id)) continue
    if (l.transaction_id !== null) held.add(l.transaction_id)
    const covers = ((l.written ?? {}) as WrittenFields).covers
    if (Array.isArray(covers)) for (const c of covers) if (c?.transaction_id) held.add(c.transaction_id)
  }
  return rows.filter(
    (t) =>
      t.deleted_at_utc === null &&
      made.has(t.id) &&
      !held.has(t.id) &&
      !bankHolds(t.id, statementLines.get(t.id) ?? []),
  )
}

/**
 * I5: the live rows of `rows` a leg of which two or more live, non-`replaced` MoneyLover lines hold
 * (their `written.leg` or their own account, or a `covers` entry), other than one split: `joined`
 * lines that all hold the leg as their transaction (§3.3, "each leg has at most one claim group").
 * A sync between two devices that recorded different lines for one row leaves such a row; the
 * review shows it as a conflict and writes through none of its lines. A deleted row is none: its
 * lines read R9 or stay. By row, its lines in id order.
 */
export function heldTwice(
  recorded: readonly ImportLine[],
  rows: readonly Transaction[],
): Map<UUID, ImportLine[]> {
  const live = new Set<string>(rows.filter((t) => t.deleted_at_utc === null).map((t) => t.id))
  const legs = new Map<string, { row: UUID; line: ImportLine; covers: boolean }[]>()
  const hold = (row: UUID, leg: string, line: ImportLine, covers: boolean) => {
    const key = JSON.stringify([row, leg])
    const list = legs.get(key)
    if (list) list.push({ row, line, covers })
    else legs.set(key, [{ row, line, covers }])
  }
  for (const line of recorded) {
    if (!isLive(line) || line.state === 'replaced') continue
    const written = (line.written ?? {}) as WrittenFields
    if (line.transaction_id !== null) {
      hold(line.transaction_id, typeof written.leg === 'string' ? written.leg : line.account_id, line, false)
    }
    if (Array.isArray(written.covers)) {
      for (const c of written.covers) {
        if (typeof c?.transaction_id === 'string' && typeof c.leg === 'string') {
          hold(c.transaction_id, c.leg, line, true)
        }
      }
    }
  }
  const out = new Map<UUID, ImportLine[]>()
  for (const holders of legs.values()) {
    if (holders.length < 2 || !live.has(holders[0]!.row)) continue
    if (holders.every((h) => !h.covers && h.line.state === 'joined')) continue // one split
    const row = holders[0]!.row
    const lines = new Map((out.get(row) ?? []).map((l) => [l.id as string, l]))
    for (const h of holders) lines.set(h.line.id, h.line)
    out.set(row, [...lines.values()].sort((a, b) => compareText(a.id, b.id)))
  }
  return out
}
