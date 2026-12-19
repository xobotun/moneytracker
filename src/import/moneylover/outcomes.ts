// What each outcome of a MoneyLover line writes (docs/plans/2026-12-19-moneylover-import-design.md
// §3.3, §3.5, §6, §7, §8 R2, R5, R8): the patch of each row of the app (`{}` writes nothing) and
// what each line records as written (`written`, its baseline), worked out once, through the note
// (`noteWrite`, `joinedNote`), the parts (`splitOutcome`) and the bank's lone-leg patch. The review
// (Task 16) puts the result on the line's `ml.outcome`; the commit plan (Task 17) only wraps it.
// A MoneyLover line writes a row's note and its category parts only (MLOVER-06.2); the one
// exception is R8's update of a row the line's own Add made, which writes its amount and time.
// Pure.
//
// The baseline. A line holds a leg (§3.3): its record names it (`leg`), and a covers line's other
// rows each have their own entry (`covers`). What a line wrote on a row is its record when it
// holds that leg of that row, else that row's covers entry (`baselineOn`); a line recorded on
// another row wrote nothing here. `WriteLine.recorded` is the line's recorded line: its own on a
// re-import, or the line it replaces (R8, R8a), so its record carries over.
//
// The record is only read, never trusted blindly: a field the row no longer holds is Pavel's edit
// (`noteWrite`, `partsHold`), and a record his edit broke is carried as it was, so the edit is
// told on every later import too.

import { moneyAmount, sumMoney, type MoneyAmount } from '../../db/MoneyAmount'
import { momentFromWallSeconds, wallOf } from '../../db/LocalMoment'
import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import type { CategoryPart, ImportLine, Transaction } from '../../db/types'
import type {
  TransactionCreateInput,
  TransactionUpdateInput,
} from '../../db/repositories/TransactionsRepository'
import { sameNumber } from '../../db/repositories/transactionRules'
import { compareText } from '../bridges'
import { isTransfer, loneLegPatch, withSideAmount, writtenOf } from '../reviewPatch'
import type { MoneyLoverChoice, ParsedLine, WrittenFields } from '../types'
import { joinedNote, mlNote, noteWrite, type NoteWrite } from './notes'
import { sideOfNote } from './reader'
import { partsHold, splitOutcome, type SplitOutcome } from './splits'

/** One MoneyLover line a write goes through. */
export interface WriteLine {
  ref: string
  line: ParsedLine
  /** Its MoneyLover category mapped (`ml_category` rule): undefined, unmapped; null, "No category". */
  category: ShortId | null | undefined
  /** Its recorded line: its own on a re-import, or the one it replaces (R8, R8a); null when none. */
  recorded: ImportLine | null
}

export interface WriteContext {
  resolve: (id: ShortId) => ShortId | null // tag ids through merges (`tagResolver`)
  feeCategory: ShortId | null
  feePart: CategoryPart | null // the fee part a statement line's `written.fee_part` names on the row
}

/** Why an augment waits (`splitOutcome`'s waiting kinds). */
export type WriteWaits = Exclude<SplitOutcome['kind'], 'parts' | 'single'>

type Side = 'from' | 'to'
const KEY = { from: 'amount__from', to: 'amount__to' } as const

const negated = (m: MoneyAmount) => moneyAmount(-m.value, m.scale, m.currency)
const abs = (m: MoneyAmount) => (m.value < 0 ? negated(m) : m)
const minus = (a: MoneyAmount, b: MoneyAmount) => sumMoney([a, negated(b)], a.currency)
const idOf = (id: ShortId, resolve: WriteContext['resolve']) => resolve(id) ?? id

// ---------- what a line wrote, and what MoneyLover said then ----------

/** A recorded line's leg: its record's, else its own account (a line recorded before §3.3). */
function legOf(recorded: ImportLine): ShortId {
  return writtenOf(recorded).leg ?? recorded.account_id
}

/**
 * What `recorded` wrote on `leg` of the row `rowId`: its record when it holds that leg of that row
 * (without `covers`), else that row's `covers` entry; null when it wrote nothing there.
 */
function baselineOn(recorded: ImportLine | null, rowId: UUID, leg: ShortId): WrittenFields | null {
  if (recorded === null) return null
  const { covers, ...own } = writtenOf(recorded)
  if (recorded.transaction_id === rowId && (own.leg ?? recorded.account_id) === leg) return own
  return covers?.find((c) => c.transaction_id === rowId && c.leg === leg)?.written ?? null
}

/** The first record among `lines` that wrote on `leg` of the row: a group's lines all record the same (B2). */
function firstBaseline(
  lines: readonly (ImportLine | null)[],
  rowId: UUID,
  leg: ShortId,
): WrittenFields | null {
  for (const line of lines) {
    const baseline = baselineOn(line, rowId, leg)
    if (baseline !== null) return baseline
  }
  return null
}

/** A column of a line's `raw`, by the reader's own column name (`MONEYLOVER_COLUMNS`). */
function rawText(raw: Record<string, unknown>, column: string): string {
  const value = raw[column]
  return typeof value === 'string' ? value : ''
}

/** A recorded line's note as last seen (`raw.Note`), by `mlNote`'s rule (MoneyLover's transfer wording is none). */
function noteLastSeen(recorded: ImportLine): string | null {
  const note = rawText(recorded.raw, 'Note').trim()
  return note === '' || sideOfNote(note) !== null ? null : note
}

/** The Amount column as written ("-12.50"), as units at its own scale; null when it is no number. */
function decimalOf(text: string): { units: bigint; scale: number } | null {
  const m = /^\s*([+-]?)(\d+)(?:\.(\d+))?\s*$/.exec(text)
  if (m === null) return null
  const fraction = m[3] ?? ''
  const units = BigInt(m[2]! + fraction)
  return { units: m[1] === '-' ? -units : units, scale: fraction.length }
}

/** Whether `text` (a decimal as written) is worth `amount`, signs compared too. */
function sameAmount(text: string, amount: MoneyAmount): boolean {
  const d = decimalOf(text)
  if (d === null) return false
  const scale = Math.max(d.scale, amount.scale)
  return (
    d.units * 10n ** BigInt(scale - d.scale) ===
    BigInt(amount.value) * 10n ** BigInt(scale - amount.scale)
  )
}

/**
 * Whether the line is new to this leg of the row, or MoneyLover changed its category or amount
 * since its recorded line last saw it (`raw`, by the reader's column names): only then may a
 * category or a split be worked out again (R5, R6). An unchanged group whose parts Pavel edited
 * must not wait (`splitOutcome` would say `waits_his_split`).
 */
function changedSince(l: WriteLine, rowId: UUID, leg: ShortId): boolean {
  const was = l.recorded
  if (was === null || baselineOn(was, rowId, leg) === null) return true
  if (rawText(was.raw, 'Category') !== rawText(l.line.raw, 'Category')) return true
  return !sameAmount(rawText(was.raw, 'Amount'), l.line.amount)
}

// ---------- the leg and the row ----------

/** The side of the row that holds `leg`, in `currency`; null when the leg is gone (Pavel moved the row) or in another currency. */
function legSide(row: Transaction, leg: ShortId, currency: string): Side | null {
  const side: Side | null =
    row.account_id__from === leg ? 'from' : row.account_id__to === leg ? 'to' : null
  return side !== null && row[KEY[side]].currency === currency ? side : null
}

/** The row's total a split's notes are read against (S7): the leg's side, else the side money leaves. */
function totalOf(row: Transaction, leg: ShortId): MoneyAmount {
  if (row.account_id__to === leg) return row.amount__to
  if (row.account_id__from === leg || row.account_id__from !== null) return row.amount__from
  return row.amount__to
}

/** The row's own part that is the bank's fee part (`feePart`'s category, through merges), as `splitOutcome` finds it. */
function feePartOf(row: Transaction, ctx: WriteContext): CategoryPart | undefined {
  const fee = ctx.feePart
  if (fee === null || fee.category_id === null) return undefined
  const id = idOf(fee.category_id, ctx.resolve)
  return row.categories.find(
    (c) => c.category_id !== null && idOf(c.category_id, ctx.resolve) === id,
  )
}

/** Whether two parts lists hold the same categories (through merges) at the same amounts on both sides. */
function sameParts(
  a: readonly CategoryPart[],
  b: readonly CategoryPart[],
  resolve: WriteContext['resolve'],
): boolean {
  const key = (id: ShortId | null) => (id === null ? null : idOf(id, resolve))
  const money = (x: MoneyAmount, y: MoneyAmount) => x.currency === y.currency && sameNumber(x, y)
  return (
    a.length === b.length &&
    b.every((p) =>
      a.some(
        (q) =>
          key(q.category_id) === key(p.category_id) &&
          money(q.amount__from, p.amount__from) &&
          money(q.amount__to, p.amount__to),
      ),
    )
  )
}

// ---------- "Use MoneyLover's category" ----------

type CategoryWrite = { parts: CategoryPart[]; held: boolean } | { waits: WriteWaits }

/**
 * One category over the row (W5, R5, R7, S1a): one part in it over the row's totals, the bank's
 * fee part kept as it is (the same part) and left out of those totals, so the category never takes
 * a second part. Waits on the category question when the category is unmapped, deleted since, or
 * "No category" on a row that is not a transfer (where a part needs a category). Waits on the fee
 * (`waits_fee`) when the category is the fee part's own, since folding the row into the bank's
 * fee part would read as Pavel's edit of the fee (`editedSince`), or when nothing is left of the
 * leg's side beside the fee. `held`: the row holds these parts already (W4).
 */
function categoryParts(
  row: Transaction,
  side: Side,
  category: ShortId | null | undefined,
  ctx: WriteContext,
): CategoryWrite {
  if (category === undefined) return { waits: 'waits_category' }
  const id = category === null ? null : ctx.resolve(category)
  if (id === null && (category !== null || !isTransfer(row))) return { waits: 'waits_category' }
  const fee = feePartOf(row, ctx)
  let parts: CategoryPart[]
  if (fee === undefined) {
    parts = [{ category_id: id, amount__from: row.amount__from, amount__to: row.amount__to }]
  } else {
    if (id !== null && id === idOf(fee.category_id!, ctx.resolve)) return { waits: 'waits_fee' }
    const from = minus(row.amount__from, fee.amount__from)
    const to = minus(row.amount__to, fee.amount__to)
    const near = side === 'from' ? from : to
    const total = row[KEY[side]]
    if (near.value === 0 || near.value < 0 !== total.value < 0) return { waits: 'waits_fee' }
    parts = [{ category_id: id, amount__from: from, amount__to: to }, fee]
  }
  return { parts, held: sameParts(row.categories, parts, ctx.resolve) }
}

// ---------- the parts ----------

/** What the parts do: `patch`, the parts written on the row; `record`, the parts the lines record; none when absent. */
type Settled = { patch?: CategoryPart[]; record?: CategoryPart[] }
/** The parts settled, or why the line waits. */
type PartsWrite = Settled | { waits: WriteWaits }

/** A category write as parts: written unless held; recorded when written, or held by a line that wrote parts before. */
function asParts(r: CategoryWrite, wrote: boolean): PartsWrite {
  if ('waits' in r) return r
  if (!r.held) return { patch: r.parts, record: r.parts }
  return wrote ? { record: r.parts } : {}
}

/**
 * The parts of an augment or an update on `leg` of the row (W4, W5, S1–S6, R5–R7), from the
 * baseline the lines share and Pavel's choice. `others`: members of the group known only as
 * recorded lines (`updateWrite`'s `group`), whose mapped category is unknown here.
 * - The leg gone from the row, or a member in another currency than its side: no parts, the
 *   record carried (a row Pavel moved to another account; `splitOutcome` would throw).
 * - One line: its category is written only when Pavel takes it (W5, R7), or when MoneyLover
 *   changed it and the row still holds the category the line wrote (R5); a changed category on
 *   a row whose parts Pavel edited waits (R6, "Keep mine" by default).
 * - A group: worked out by `splitOutcome` only when it is new to the row or a member changed
 *   (R5, R6), and only when every member is a `WriteLine`; else the record is carried. A group
 *   that is no split (S1a) is one category, as one line.
 */
function partsWrite(
  row: Transaction,
  leg: ShortId,
  lines: readonly WriteLine[],
  others: number,
  baseline: WrittenFields | null,
  choice: MoneyLoverChoice,
  ctx: WriteContext,
): PartsWrite {
  const carried: PartsWrite =
    baseline?.categories === undefined ? {} : { record: baseline.categories }
  const side = legSide(row, leg, lines[0]!.line.amount.currency)
  if (side === null || lines.some((l) => l.line.amount.currency !== row[KEY[side]].currency)) {
    return carried
  }
  const wrote = baseline?.categories !== undefined
  const changed = lines.some((l) => changedSince(l, row.id, leg))
  const taken = choice.category === true

  /** One category, of one line or of a group that is no split (S1a). */
  const one = (category: ShortId | null | undefined): PartsWrite => {
    if (!taken) {
      if (!wrote || !changed) return carried // W4, W5 offered, R7; R1
      if (!partsHold(baseline!, row, ctx.resolve, ctx.feePart)) {
        if (choice.split === 'mine') return carried
        if (choice.split !== 'moneylover') return { waits: 'waits_his_split' } // R6
      }
    }
    return asParts(categoryParts(row, side, category, ctx), wrote)
  }
  if (lines.length + others === 1) return one(lines[0]!.category)

  if (others > 0 || (baseline !== null && !changed && !taken)) return carried
  const outcome = splitOutcome(
    {
      row,
      leg,
      members: lines.map((l) => ({ ref: l.ref, amount: l.line.amount, category: l.category })),
      feePart: ctx.feePart,
      feeCategory: ctx.feeCategory,
      written: baseline,
      resolve: ctx.resolve,
    },
    choice.split,
  )
  switch (outcome.kind) {
    case 'parts':
      return sameParts(row.categories, outcome.categories, ctx.resolve)
        ? { record: outcome.categories }
        : { patch: outcome.categories, record: outcome.categories }
    case 'single':
      return one(outcome.category_id)
    case 'waits_his_split':
      return choice.split === 'mine' ? carried : { waits: outcome.kind }
    default:
      return { waits: outcome.kind }
  }
}

// ---------- the note, and the record ----------

/** The note several lines write (S7, `joinedNote`), or one line's own. */
function noteOf(row: Transaction, leg: ShortId, notes: readonly (string | null)[]): string | null {
  return notes.length === 1 ? notes[0]! : joinedNote(notes, totalOf(row, leg))
}

/** A member of a group: a staged line, or a line known only as recorded. */
type Member = WriteLine | ImportLine
const isStaged = (m: Member): m is WriteLine => 'ref' in m

/**
 * What the lines' note does on the row (W1–W3, R1–R4): worked out (`noteWrite`) on a first write,
 * on Pavel's choice, or when MoneyLover changed a line's note or a line is new to the row; else
 * the record's note is carried and nothing is written, so a changed category or amount, or rows
 * only reordered in the export, never rewrite the note. `members`: in file order; a line known
 * only as recorded gives its note as last seen.
 */
function noteFor(
  row: Transaction,
  leg: ShortId,
  members: readonly Member[],
  baseline: WrittenFields | null,
  choice: MoneyLoverChoice['note'],
): NoteWrite {
  const changed =
    baseline === null ||
    choice !== undefined ||
    members.some(
      (l) =>
        isStaged(l) &&
        (l.recorded === null ||
          baselineOn(l.recorded, row.id, leg) === null ||
          mlNote(l.line) !== noteLastSeen(l.recorded)),
    )
  if (!changed) {
    const { description__user, description_kept } = baseline
    return {
      description__user: undefined,
      written: {
        ...(description__user === undefined ? {} : { description__user }),
        ...(description_kept === undefined ? {} : { description_kept }),
      },
      offers: [],
      ticked: true,
    }
  }
  const notes = members.map((m) => (isStaged(m) ? mlNote(m.line) : noteLastSeen(m)))
  return noteWrite(row, noteOf(row, leg, notes), baseline, choice)
}

function patchOf(note: NoteWrite, parts: Settled): TransactionUpdateInput {
  return {
    ...(note.description__user === undefined ? {} : { description__user: note.description__user }),
    ...(parts.patch === undefined ? {} : { categories: parts.patch }),
  }
}

/** What every line of the group records of the note and the parts (B2: the whole note and parts list). */
function sharedOf(note: NoteWrite, parts: Settled): WrittenFields {
  return { ...note.written, ...(parts.record === undefined ? {} : { categories: parts.record }) }
}

/** A line's record with the group's note and parts put in place of its own (B2). */
function rewritten(own: WrittenFields, leg: ShortId, shared: WrittenFields): WrittenFields {
  const { description__user: _u, description_kept: _k, categories: _c, ...rest } = own
  return { ...rest, leg, ...shared }
}

const byPosition = (a: WriteLine, b: WriteLine) => a.line.position - b.line.position

// ---------- the outcomes ----------

/**
 * A one-to-one augment (W1–W5), or a split (S1–S6) of 2 to 5 lines onto one leg; or why it waits.
 * - The note: one line's `mlNote`, a group's `joinedNote` (S7) in file order, written as
 *   `noteWrite` says against the row and the lines' record (W1–W3, R1–R4), Pavel's `choice.note`
 *   applied.
 * - The parts (`partsWrite`): one line's category only on "Use MoneyLover's category"
 *   (`choice.category`, W5) with the bank's fee part kept; a confirmed split's parts (S1–S4);
 *   "Keep mine" (`choice.split`) keeps his parts (S5).
 * - `written`: each line `{ leg, … }` with the whole note and the whole parts written (B2).
 * Waits as `splitOutcome` says (S4, S5, S6), and also on "Use MoneyLover's category" when the
 * category is unmapped or the bank fee part's own. Nothing but `description__user` and
 * `categories` is ever patched (MLOVER-06.2).
 */
export function augmentWrite(
  row: Transaction,
  leg: ShortId,
  lines: readonly WriteLine[],
  choice: MoneyLoverChoice,
  ctx: WriteContext,
):
  | { patch: TransactionUpdateInput; written: Record<string, WrittenFields> }
  | { waits: WriteWaits } {
  if (lines.length === 0) throw new Error('An augment needs its lines')
  const ordered = [...lines].sort(byPosition)
  const baseline = firstBaseline(
    ordered.map((l) => l.recorded),
    row.id,
    leg,
  )
  const parts = partsWrite(row, leg, ordered, 0, baseline, choice, ctx)
  if ('waits' in parts) return { waits: parts.waits }
  const note = noteFor(row, leg, ordered, baseline, choice.note)
  const shared = sharedOf(note, parts)
  // A line's own record keeps the rest of what it wrote there (a row Add made: amounts, moment).
  const own = (l: WriteLine) => baselineOn(l.recorded, row.id, leg) ?? {}
  return {
    patch: patchOf(note, parts),
    written: Object.fromEntries(ordered.map((l) => [l.ref, rewritten(own(l), leg, shared)])),
  }
}

/**
 * M10 confirmed (S7, MLOVER-05.4): one line over several rows. Its note goes on each row as
 * `noteWrite` says for that row against what the line wrote there (W1–W3; on a re-import R1–R4).
 * The head is the row with the smallest id: `rows` comes back head first, `written` is the head's
 * record with a `covers` entry (leg and record) for each other row. No category is written here:
 * this has no `WriteContext` to keep a fee part or follow a merge, so "Use MoneyLover's category"
 * on a covered row is not written (`choice.category` is not read); a record of parts is carried.
 */
export function coverWrite(
  rows: readonly { row: Transaction; leg: ShortId }[],
  line: WriteLine,
  choice: MoneyLoverChoice,
): {
  rows: { transaction_id: UUID; leg: ShortId; patch: TransactionUpdateInput }[]
  written: WrittenFields
} {
  if (rows.length === 0) throw new Error('A cover needs its rows')
  const note = mlNote(line.line)
  const each = [...rows]
    .sort((a, b) => compareText(a.row.id, b.row.id))
    .map(({ row, leg }) => {
      const baseline = baselineOn(line.recorded, row.id, leg)
      const parts: Settled =
        baseline?.categories === undefined ? {} : { record: baseline.categories }
      const w = noteWrite(row, note, baseline, choice.note)
      return { transaction_id: row.id, leg, patch: patchOf(w, {}), written: sharedOf(w, parts) }
    })
  const [head, ...rest] = each
  return {
    rows: each.map(({ transaction_id, leg, patch }) => ({ transaction_id, leg, patch })),
    written: {
      leg: head!.leg,
      ...head!.written,
      ...(rest.length === 0
        ? {}
        : {
            covers: rest.map(({ transaction_id, leg, written }) => ({
              transaction_id,
              leg,
              written,
            })),
          }),
    },
  }
}

/**
 * What a create's lines record (MLOVER-07.3, 07.4): each its own `leg`, the moment, the note and
 * the whole parts list the input holds, and the amounts: both, or only its own side's when
 * another line of the create holds the other side (a transfer from a send row and a receive row,
 * as a bank pair's legs record, 2026-12-01 R1). A line's leg must be an account of the input.
 */
export function createWritten(
  input: TransactionCreateInput,
  lines: readonly { ref: string; leg: ShortId }[],
): Record<string, WrittenFields> {
  const sideOf = (leg: ShortId): Side => {
    if (input.account_id__from === leg) return 'from'
    if (input.account_id__to === leg) return 'to'
    throw new Error(`The account ${leg} is no leg of the transaction made`)
  }
  const shared: WrittenFields = {
    transaction_at: { local: input.transaction_at.local, zone: input.transaction_at.zone },
    ...(input.description__user ? { description__user: input.description__user } : {}),
    categories: input.categories,
  }
  return Object.fromEntries(
    lines.map((l) => {
      const side = sideOf(l.leg)
      const paired = lines.some((o) => o.ref !== l.ref && sideOf(o.leg) !== side)
      const amounts: WrittenFields = paired
        ? { [KEY[side]]: input[KEY[side]] }
        : { amount__from: input.amount__from, amount__to: input.amount__to }
      return [l.ref, { leg: l.leg, ...amounts, ...shared }]
    }),
  )
}

/**
 * T5 (MLOVER-07.4): the line gives a lone leg its other side (`loneLegPatch`: the side the row
 * lacks becomes `account` with what moved, its parts on that side in proportion); the line records
 * that leg. The row must lack a side.
 */
export function otherSideWrite(
  row: Transaction,
  line: ParsedLine,
  account: ShortId,
): { patch: TransactionUpdateInput; written: WrittenFields } {
  if (row.account_id__from !== null && row.account_id__to !== null) {
    throw new Error(`The transaction ${row.id} has both sides already`)
  }
  return { patch: loneLegPatch(line, account, row), written: { leg: account } }
}

/**
 * An update through lines recorded on the row: R2 (a note), R5 (the parts) and, with `r8`, R8
 * taken on a row the line's own Add made. It takes no choice: what waits on Pavel (R3, R6, R7) goes
 * through `augmentWrite` with `WriteLine.recorded` set. A field the row no longer holds as written
 * is not written, and its record is carried (`noteWrite`; parts whose rebuild would wait, or whose
 * leg Pavel moved): the review makes such a line wait first (`augmentWrite` with the same lines
 * says why). Nothing but `description__user` and `categories` is patched, except by R8.
 * - `lines`: the staged lines written through (their record by ref). For a group, pass every
 *   member the export holds, each with its category: a category change rebuilds the parts only
 *   when every member is here.
 * - `group`: the row's recorded lines, in file order (each in the place of its staged line in the
 *   export, the lines missing from it last): a recorded line keeps no file position, so this order
 *   is the joined note's, a staged line taking its recorded line's place and a staged line new to
 *   the group following by position. A line here on this leg that is no `lines[i].recorded` gets
 *   its record rewritten (B2, MLOVER-06.4): the whole new note and parts, the rest of its record
 *   kept; its note counts as last seen (`raw.Note`).
 * - `r8`: the line edited in MoneyLover (date or amount), whose `WriteLine.recorded` is the line it
 *   replaces. What changed in MoneyLover is written: the amount on the leg's side (an expense or
 *   income in one currency both sides, a transfer its own side), the parts in proportion
 *   (`withSideAmount`); a new day at noon in the row's zone, a date only. The new line's record is
 *   the old one's with those values (as on a create). Every other line of `group` on the row, on
 *   any leg (a transfer's other side), takes the new moment where it recorded one and the new
 *   parts where it held the old ones; its own amount stays.
 */
export function updateWrite(
  row: Transaction,
  lines: readonly WriteLine[],
  group: readonly ImportLine[],
  ctx: WriteContext,
  r8?: { line: ParsedLine },
): {
  patch: TransactionUpdateInput
  written: Record<string, WrittenFields>
  group: { line_id: UUID; written: WrittenFields }[]
} {
  if (lines.length === 0) throw new Error('An update needs its lines')
  const onRow = [...lines.map((l) => l.recorded), ...group].find(
    (r): r is ImportLine => r !== null && r.transaction_id === row.id,
  )
  if (onRow === undefined) throw new Error(`An update of ${row.id} needs a line recorded on it`)
  const leg = legOf(onRow)
  const stagedFor = (g: ImportLine) => lines.find((l) => l.recorded?.id === g.id)
  if (r8 !== undefined) {
    const rest = group.filter((g) => stagedFor(g) === undefined && g.transaction_id === row.id)
    return r8Write(row, leg, [...lines].sort(byPosition), rest, ctx, r8.line)
  }

  // The members in file order: `group` as given, each staged line in its recorded line's place,
  // then the staged lines new to the group by position.
  const members: Member[] = []
  for (const g of group) {
    const staged = stagedFor(g)
    if (staged !== undefined) members.push(staged)
    else if (baselineOn(g, row.id, leg) !== null) members.push(g)
  }
  members.push(...[...lines].sort(byPosition).filter((l) => !members.includes(l)))
  const ordered = members.filter(isStaged)
  const others = members.filter((m): m is ImportLine => !isStaged(m))
  const baseline = firstBaseline(
    members.map((m) => (isStaged(m) ? m.recorded : m)),
    row.id,
    leg,
  )

  const ownOf = (l: WriteLine) => baselineOn(l.recorded, row.id, leg) ?? {}
  const parts0 = partsWrite(row, leg, ordered, others.length, baseline, {}, ctx)
  const parts: Settled =
    'waits' in parts0
      ? baseline?.categories === undefined
        ? {}
        : { record: baseline.categories }
      : parts0
  const note = noteFor(row, leg, members, baseline, undefined)
  const shared = sharedOf(note, parts)
  return {
    patch: patchOf(note, parts),
    written: Object.fromEntries(ordered.map((l) => [l.ref, rewritten(ownOf(l), leg, shared)])),
    group: others.map((g) => ({ line_id: g.id, written: rewritten(writtenOf(g), leg, shared) })),
  }
}

/** The day ('YYYY-MM-DD') of a recorded MoneyLover line: its moment is 12:00 UTC of its date (§3.2). */
const dayOfLine = (recorded: ImportLine) => recorded.line_at_utc.toISOString().slice(0, 10)

/** R8 taken (MLOVER-03.5): see `updateWrite`. */
function r8Write(
  row: Transaction,
  leg: ShortId,
  lines: readonly WriteLine[],
  others: readonly ImportLine[],
  ctx: WriteContext,
  line: ParsedLine,
): ReturnType<typeof updateWrite> {
  const old = lines.find((l) => baselineOn(l.recorded, row.id, leg) !== null)?.recorded ?? null
  const side = legSide(row, leg, line.amount.currency)
  const patch: TransactionUpdateInput = {}
  if (side !== null) {
    const moved = abs(line.amount)
    const amountChanged = old === null || !sameAmount(rawText(old.raw, 'Amount'), line.amount)
    if (amountChanged && !sameNumber(row[KEY[side]], moved)) {
      const amounts = withSideAmount(row, side, moved, null, null)
      if (isTransfer(row)) patch[KEY[side]] = amounts[KEY[side]]
      else {
        patch.amount__from = amounts.amount__from
        patch.amount__to = amounts.amount__to
      }
      patch.categories = amounts.categories
    }
    const day = line.date
    const dayChanged = old === null || day !== dayOfLine(old)
    if (day !== null && dayChanged && wallOf(row.transaction_at).day !== day) {
      patch.transaction_at = momentFromWallSeconds(day, '12:00:00', row.transaction_at.zone)
      patch.transaction_at_source = 'date'
    }
  }
  const at = patch.transaction_at
  /** A record with what the patch set put in, parts only where it held them. */
  const over = (w: WrittenFields, own: boolean): WrittenFields => {
    const out: WrittenFields = { ...w }
    if (own && patch.amount__from) out.amount__from = patch.amount__from
    if (own && patch.amount__to) out.amount__to = patch.amount__to
    if (at && (own || w.transaction_at !== undefined)) {
      out.transaction_at = { local: at.local, zone: at.zone }
    }
    const held = w.categories === undefined ? own : partsHold(w, row, ctx.resolve, ctx.feePart)
    if (patch.categories && held) out.categories = patch.categories
    return out
  }
  const base = old === null ? {} : (baselineOn(old, row.id, leg) ?? {})
  const record = { ...over(base, true), leg }
  return {
    patch,
    written: Object.fromEntries(lines.map((l) => [l.ref, record])),
    group: others.map((g) => ({ line_id: g.id, written: over(writtenOf(g), false) })),
  }
}
