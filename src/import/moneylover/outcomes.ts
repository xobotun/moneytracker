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
// (`noteWrite`, `partsHold`, R8's amount and moment), and a record his edit broke is carried as it
// was, so the edit is told on every later import too.
//
// The groups. The lines on one leg of a row (a split, B2) share its parts; every line on the row,
// on any leg (the two sides of a transfer), shares its note (the manager's ruling on I3): one
// joined note (S7), recorded alike, rewritten through any of them.

import { moneyAmount, sumMoney, type MoneyAmount } from '../../db/MoneyAmount'
import { momentFromWallSeconds, wallOf, type LocalMoment } from '../../db/LocalMoment'
import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import type { CategoryPart, ImportLine, Transaction } from '../../db/types'
import type {
  TransactionCreateInput,
  TransactionUpdateInput,
} from '../../db/repositories/TransactionsRepository'
import { normalisedParts, sameNumber } from '../../db/repositories/transactionRules'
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
  /**
   * The leg it holds, when another leg of the row than the write's own: the other side of a
   * transfer, whose line shares the row's note (I3) but not its parts. Absent: the write's leg
   * (`augmentWrite`), or the leg its recorded line holds on the row (`updateWrite`).
   */
  leg?: ShortId
}

export interface WriteContext {
  resolve: (id: ShortId) => ShortId | null // tag ids through merges (`tagResolver`)
  feeCategory: ShortId | null
  feePart: CategoryPart | null // the fee part a statement line's `written.fee_part` names on the row
}

/**
 * A line of a split missing from the export (R13: what it wrote stays): its recorded line, its
 * amount and note as last seen, and its MoneyLover category (`raw.Category`) as mapped now.
 */
export interface KeptLine {
  recorded: ImportLine
  category: ShortId | null | undefined
}

/** Why an augment waits (`splitOutcome`'s waiting kinds). */
export type WriteWaits = Exclude<SplitOutcome['kind'], 'parts' | 'single'>

/**
 * A field R8 would write that Pavel changed since the line wrote it (the manager's ruling on I2,
 * as `ml-your-note-vs-moneylover` keeps his note): his value stays and the line is ticked, with
 * "Use MoneyLover's" offered beside both values. `app`: the row's now; `moneylover`: what R8 would
 * write (the leg side's amount; noon of MoneyLover's date in the row's zone, a date only).
 */
export type UpdateConflict =
  | { field: 'amount'; app: MoneyAmount; moneylover: MoneyAmount }
  | { field: 'when'; app: LocalMoment; moneylover: LocalMoment }
/** A field of an R8 conflict, as Pavel's choice names it ("Use MoneyLover's": `MoneyLoverChoice.update_fields`). */
export type UpdateField = NonNullable<MoneyLoverChoice['update_fields']>[number]

type Side = 'from' | 'to'
const KEY = { from: 'amount__from', to: 'amount__to' } as const

const negated = (m: MoneyAmount) => moneyAmount(-m.value, m.scale, m.currency)
const abs = (m: MoneyAmount) => (m.value < 0 ? negated(m) : m)
const minus = (a: MoneyAmount, b: MoneyAmount) => sumMoney([a, negated(b)], a.currency)
const sameMoney = (a: MoneyAmount, b: MoneyAmount) => a.currency === b.currency && sameNumber(a, b)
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

/** The first record among `records` that is not null: a leg's lines all record the same (B2). */
function firstOf(records: readonly (WrittenFields | null)[]): WrittenFields | null {
  return records.find((r) => r !== null) ?? null
}

/**
 * The note group's baseline (I3, review N1): the first of the staged lines' own records (`own`,
 * those on the write's leg first) that carries a note, else the first of all the group's records
 * that does, else the first record. Across legs the lines need not record the same: a line on the
 * other leg that wrote no note (T5's `{ leg }`, a W3 decision, a side decided alone) never hides
 * the note the group wrote, whatever the order.
 */
function noteBaselineOf(
  own: readonly (WrittenFields | null)[],
  all: readonly (WrittenFields | null)[],
): WrittenFields | null {
  const noted = (r: WrittenFields | null) => r !== null && r.description__user !== undefined
  return own.find(noted) ?? all.find(noted) ?? firstOf(own) ?? firstOf(all)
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

/** A recorded line's amount as last seen (`raw.Amount`, signed as the account saw it), in `currency`; null when it is no number. */
function amountLastSeen(recorded: ImportLine, currency: string): MoneyAmount | null {
  const d = decimalOf(rawText(recorded.raw, 'Amount'))
  if (d === null || d.units > BigInt(Number.MAX_SAFE_INTEGER)) return null
  if (d.units < -BigInt(Number.MAX_SAFE_INTEGER)) return null
  return moneyAmount(Number(d.units), d.scale, currency)
}

/**
 * Whether MoneyLover changed the line's category or amount since its recorded line last saw it
 * (`raw`, by the reader's column names), or the line is new to this leg of the row: only then may
 * a category or a split be worked out again (R5, R6). An unchanged group whose parts Pavel edited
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

/** The row's total a group's notes are read against (S7): the leg's side, else the side money leaves. */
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
  return (
    a.length === b.length &&
    b.every((p) =>
      a.some(
        (q) =>
          key(q.category_id) === key(p.category_id) &&
          sameMoney(q.amount__from, p.amount__from) &&
          sameMoney(q.amount__to, p.amount__to),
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

const carriedParts = (baseline: WrittenFields | null): Settled =>
  baseline?.categories === undefined ? {} : { record: baseline.categories }

/** A category write as parts: written unless held; recorded when written, or held by a line that wrote parts before. */
function asParts(r: CategoryWrite, wrote: boolean): PartsWrite {
  if ('waits' in r) return r
  if (!r.held) return { patch: r.parts, record: r.parts }
  return wrote ? { record: r.parts } : {}
}

/**
 * One category over the row, of one line, of a group that is no split (S1a), or of a cover on one
 * covered row: written only when Pavel takes it (W5, R7), or when MoneyLover changed it and the
 * row still holds the category the line wrote (R5). A changed category on parts Pavel edited since
 * (R6) waits with "Keep mine" by default (a cover keeps his on that row instead: `coverWrite`).
 */
function oneCategory(
  row: Transaction,
  side: Side,
  category: ShortId | null | undefined,
  baseline: WrittenFields | null,
  changed: boolean,
  choice: MoneyLoverChoice,
  ctx: WriteContext,
): PartsWrite {
  const wrote = baseline?.categories !== undefined
  if (choice.category !== true) {
    if (!wrote || !changed) return carriedParts(baseline) // W4, W5 offered, R7; R1
    if (!partsHold(baseline!, row, ctx.resolve, ctx.feePart)) {
      if (choice.split === 'mine') return carriedParts(baseline)
      if (choice.split !== 'moneylover') return { waits: 'waits_his_split' } // R6
    }
  }
  return asParts(categoryParts(row, side, category, ctx), wrote)
}

/**
 * The parts on `leg` of the row (W4, W5, S1–S6, R5–R7), from the baseline its lines share and
 * Pavel's choice. `kept`: members of the split missing from the export, with their category as
 * mapped now (R13: their part stays a member); `unknown`: members known only as recorded lines,
 * whose mapped category is unknown here.
 * - The leg gone from the row, or a member in another currency than its side: no parts, the
 *   record carried (a row Pavel moved to another account; `splitOutcome` would throw).
 * - One member: `oneCategory`.
 * - A group: worked out by `splitOutcome` only when it is new to the row, a member changed or the
 *   category is taken (R5, R6), and only when no member is `unknown`; else the record is carried.
 *   A group that is no split (S1a) is one category, as one line.
 */
function partsWrite(
  row: Transaction,
  leg: ShortId,
  lines: readonly WriteLine[],
  kept: readonly KeptLine[],
  unknown: number,
  baseline: WrittenFields | null,
  choice: MoneyLoverChoice,
  ctx: WriteContext,
): PartsWrite {
  const carried = carriedParts(baseline)
  if (lines.length === 0) return carried
  const currency = lines[0]!.line.amount.currency
  const side = legSide(row, leg, currency)
  if (side === null || lines.some((l) => l.line.amount.currency !== currency)) return carried
  const changed = lines.some((l) => changedSince(l, row.id, leg))
  const taken = choice.category === true
  if (lines.length + kept.length + unknown === 1) {
    return oneCategory(row, side, lines[0]!.category, baseline, changed, choice, ctx)
  }

  if (unknown > 0 || (baseline !== null && !changed && !taken)) return carried
  const members = [
    ...lines.map((l) => ({ ref: l.ref, amount: l.line.amount, category: l.category })),
    ...kept.map((k) => ({
      ref: k.recorded.id as string,
      amount: amountLastSeen(k.recorded, currency),
      category: k.category,
    })),
  ]
  if (members.some((m) => m.amount === null)) return carried
  const outcome = splitOutcome(
    {
      row,
      leg,
      members: members.map((m) => ({ ...m, amount: m.amount! })),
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
      return oneCategory(row, side, outcome.category_id, baseline, changed, choice, ctx)
    case 'waits_his_split':
      return choice.split === 'mine' ? carried : { waits: outcome.kind }
    default:
      return { waits: outcome.kind }
  }
}

// ---------- the note, and the record ----------

/** A member of a note group: a staged line, or a line known only as recorded (its note as last seen). */
type Member = WriteLine | ImportLine
const isStaged = (m: Member): m is WriteLine => 'ref' in m

/** The note several lines write (S7, `joinedNote`), or one line's own. */
function noteOf(row: Transaction, leg: ShortId, notes: readonly (string | null)[]): string | null {
  return notes.length === 1 ? notes[0]! : joinedNote(notes, totalOf(row, leg))
}

/**
 * What the row's note group writes (W1–W3, R1–R4): worked out (`noteWrite`) on a first write, on
 * Pavel's choice, or when MoneyLover changed a staged line's note or a staged line is new to the
 * row (`known` says it is not); else the record's note is carried and nothing is written, so a
 * changed category or amount, or rows only reordered in the export, never rewrite the note.
 * `members`: in file order, on every leg of the row.
 */
function noteFor(
  row: Transaction,
  leg: ShortId,
  members: readonly Member[],
  baseline: WrittenFields | null,
  choice: MoneyLoverChoice['note'],
  known: (l: WriteLine) => boolean,
): NoteWrite {
  const changed =
    baseline === null ||
    choice !== undefined ||
    members.some(
      (m) =>
        isStaged(m) &&
        (m.recorded === null || !known(m) || mlNote(m.line) !== noteLastSeen(m.recorded)),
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

/** What every line on the leg records of the note and the parts (B2: the whole note and parts list). */
function sharedOf(note: NoteWrite, parts: Settled): WrittenFields {
  return { ...note.written, ...(parts.record === undefined ? {} : { categories: parts.record }) }
}

/** A line's record with the group's note and parts put in place of its own (B2). */
function rewritten(own: WrittenFields, leg: ShortId, shared: WrittenFields): WrittenFields {
  const { description__user: _u, description_kept: _k, categories: _c, ...rest } = own
  return { ...rest, leg, ...shared }
}

/**
 * The record of a line on another leg of the row (a transfer's other side, I3): the row's note as
 * the group records it, and the new parts where its own record held the parts the row had, else
 * its own; the rest of its record kept.
 */
function otherLegRecord(
  own: WrittenFields,
  leg: ShortId,
  note: NoteWrite,
  parts: Settled,
  row: Transaction,
  ctx: WriteContext,
): WrittenFields {
  const { description__user: _u, description_kept: _k, categories, ...rest } = own
  const held =
    parts.patch !== undefined &&
    categories !== undefined &&
    partsHold(own, row, ctx.resolve, ctx.feePart)
  const out = held ? parts.patch : categories
  return { ...rest, leg, ...note.written, ...(out === undefined ? {} : { categories: out }) }
}

const byPosition = (a: WriteLine, b: WriteLine) => a.line.position - b.line.position

// ---------- the outcomes ----------

/**
 * A one-to-one augment (W1–W5), or a split (S1–S6) of 2 to 5 lines onto one leg; or why it waits.
 * Also a re-decision on the row its lines hold (R3, R4, R6, R7, with `WriteLine.recorded` set).
 * - `lines`: the lines on `leg`, and the lines that augment the row's other leg in the same build
 *   (`WriteLine.leg` set: the other side of a transfer, I3). Their notes join this one, written
 *   once, and each records it on its own leg; their parts are their leg's own.
 * - `kept`: the split's lines missing from the export (R13), each with its category as mapped
 *   now: its part stays a member when the split is worked out again (M3), and its note as last
 *   seen joins the note, after the staged lines. Its record is rewritten with the group's note
 *   and parts (`group`, returned only when `kept` is given), so it holds what the row holds.
 * - The note: one line's `mlNote`, a group's `joinedNote` (S7) in file order, written as
 *   `noteWrite` says against the row and the lines' record (W1–W3, R1–R4), `choice.note` applied.
 * - The parts (`partsWrite`): one line's category only on "Use MoneyLover's category"
 *   (`choice.category`, W5) with the bank's fee part kept; a confirmed split's parts (S1–S4);
 *   "Keep mine" (`choice.split`) keeps his parts (S5).
 * - `written`: each line its own record, with the whole note and (on `leg`) the whole parts (B2).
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
  kept: readonly KeptLine[] = [],
):
  | {
      patch: TransactionUpdateInput
      written: Record<string, WrittenFields>
      group?: { line_id: UUID; written: WrittenFields }[]
    }
  | { waits: WriteWaits } {
  if (lines.length === 0) throw new Error('An augment needs its lines')
  const legOfLine = (l: WriteLine) => l.leg ?? leg
  const ordered = [...lines].sort(byPosition)
  const own = ordered.filter((l) => legOfLine(l) === leg)
  if (own.length === 0) throw new Error(`An augment needs a line on its leg ${leg}`)
  const ownRecord = (l: WriteLine) => baselineOn(l.recorded, row.id, legOfLine(l))
  const keptRecords = kept.map((k) => baselineOn(k.recorded, row.id, leg))
  const partsBaseline = firstOf([...own.map(ownRecord), ...keptRecords])
  const parts = partsWrite(row, leg, own, kept, 0, partsBaseline, choice, ctx)
  if ('waits' in parts) return { waits: parts.waits }
  const members: Member[] = [...ordered, ...kept.map((k) => k.recorded)]
  const staged = [...own, ...ordered.filter((l) => legOfLine(l) !== leg)].map(ownRecord)
  const noteBaseline = noteBaselineOf(staged, [...staged, ...keptRecords])
  const note = noteFor(row, leg, members, noteBaseline, choice.note, (l) => ownRecord(l) !== null)
  const shared = sharedOf(note, parts)
  const written = Object.fromEntries(
    ordered.map((l) => {
      const mine = ownRecord(l) ?? {}
      const lg = legOfLine(l)
      return [
        l.ref,
        lg === leg ? rewritten(mine, leg, shared) : otherLegRecord(mine, lg, note, parts, row, ctx),
      ]
    }),
  )
  const patch = patchOf(note, parts)
  if (kept.length === 0) return { patch, written }
  // The kept lines' records are rewritten too (B2, review N2), so they hold what the row holds.
  const group = kept.map((k) => ({
    line_id: k.recorded.id,
    written: rewritten(writtenOf(k.recorded), leg, shared),
  }))
  return { patch, written, group }
}

/**
 * M10 confirmed (S7, MLOVER-05.4): one line over several rows. Its note goes on every covered row
 * as `noteWrite` says for that row against what the line wrote there (W1–W3; on a re-import
 * R1–R4). Its category (W5 when taken, R5) goes on each covered row that can take it, as one line
 * puts it (`oneCategory`); a row that cannot (the bank fee part's own category, a fee-only row,
 * "No category" on a row that is not a transfer) keeps its own, and so does a row whose parts
 * Pavel edited since: the cover never waits for one row. A transfer of the app keeps its own
 * category whatever is chosen (a MoneyLover transfer row covers only transfers): two covers of one
 * move, its send and its receive, never write over each other's category (the final review's m1). It waits only while MoneyLover's category
 * has no answer in the category question (unmapped, or deleted since) and a row would take it.
 * A covered row's `feePart` is the bank fee part its own statement line names (`written.fee_part`);
 * absent, `ctx.feePart`. The head is the row with the smallest id: `rows` comes back head first,
 * `written` is the head's record with a `covers` entry (leg and record) for each other row.
 */
export function coverWrite(
  rows: readonly { row: Transaction; leg: ShortId; feePart?: CategoryPart | null }[],
  line: WriteLine,
  choice: MoneyLoverChoice,
  ctx: WriteContext,
):
  | {
      rows: { transaction_id: UUID; leg: ShortId; patch: TransactionUpdateInput }[]
      written: WrittenFields
    }
  | { waits: 'waits_category' } {
  if (rows.length === 0) throw new Error('A cover needs its rows')
  const category = line.category
  const unanswered = category === undefined || (category !== null && ctx.resolve(category) === null)
  const note = mlNote(line.line)
  const each: {
    transaction_id: UUID
    leg: ShortId
    patch: TransactionUpdateInput
    written: WrittenFields
  }[] = []
  const sorted = [...rows].sort((a, b) => compareText(a.row.id, b.row.id))
  for (const { row, leg, feePart } of sorted) {
    const baseline = baselineOn(line.recorded, row.id, leg)
    const side = legSide(row, leg, line.line.amount.currency)
    let parts: Settled = carriedParts(baseline)
    if (side !== null && !isTransfer(row)) {
      const changed = changedSince(line, row.id, leg)
      const own = feePart === undefined ? ctx : { ...ctx, feePart }
      const r = oneCategory(row, side, category, baseline, changed, choice, own)
      // A row that cannot take the category (the fee, "No category", his edited parts) keeps its own.
      if (!('waits' in r)) parts = r
      else if (r.waits === 'waits_category' && unanswered) return { waits: 'waits_category' }
    }
    const w = noteWrite(row, note, baseline, choice.note)
    each.push({
      transaction_id: row.id,
      leg,
      patch: patchOf(w, parts),
      written: sharedOf(w, parts),
    })
  }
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
 * the whole parts list as the repository stores it (`normalisedParts`: no category is one part),
 * and the amounts: both, or only its own side's when another line of the create holds the other
 * side (a transfer from a send row and a receive row, as a bank pair's legs record, 2026-12-01
 * R1). A line's leg must be an account of the input.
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
    categories: normalisedParts(input),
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
 * taken on a row the line's own Add made. It takes no other choice: what waits on Pavel (R3, R6,
 * R7) goes through `augmentWrite` with `WriteLine.recorded` set. A note or parts field the row no
 * longer holds as written is not written, and its record is carried (`noteWrite`; parts whose
 * rebuild would wait, or whose leg Pavel moved): the review makes such a line wait first
 * (`augmentWrite` with the same lines says why). Nothing but `description__user` and `categories`
 * is patched, except by R8.
 * - `lines`: the staged lines written through (their record by ref). For a split, pass every
 *   member the export holds, each with its category: a category change rebuilds the parts only
 *   when every member on the leg is here.
 * - `group`: the row's recorded lines on every leg, in file order (each in the place of its
 *   staged line in the export, the lines missing from it last): a recorded line keeps no file
 *   position, so this order is the joined note's, a staged line taking its recorded line's place
 *   and a staged line new to the group following by position. Each line here that is no
 *   `lines[i].recorded` gets its record rewritten: on the leg, the whole new note and parts (B2,
 *   MLOVER-06.4); on another leg (a transfer's other side, I3), the note, and the new parts where
 *   it held the old ones. Its note counts as last seen (`raw.Note`).
 * - `r8`: the line edited in MoneyLover (date or amount), whose `WriteLine.recorded` is the line
 *   it replaces. Several `lines` (both sides of a transfer an Add made) each write their own leg,
 *   from their own `line`, in one patch (`r8Write`); `use`, the fields Pavel took MoneyLover's value for over his own ("Use
 *   MoneyLover's" on a conflict): pass his `MoneyLoverChoice.update_fields`. What changed in MoneyLover is written while the row still holds
 *   what the old line wrote there: the amount on the leg's side (an expense or income in one
 *   currency both sides, a transfer its own side), the parts in proportion (`withSideAmount`); a
 *   new day at noon in the row's zone, a date only. A field Pavel changed since is a conflict
 *   (`conflicts`, both values): his value stays, the line is ticked, and the record keeps what the
 *   old line wrote, so an unchanged MoneyLover value is not offered again. A row already at
 *   MoneyLover's new value writes nothing and records it (M1). The new line's record is the old
 *   one's with the values it now holds (as on a create). Every other line of `group` on the row,
 *   on any leg, takes the new moment where it recorded one and the new parts where it held the
 *   old ones; its own amount stays.
 * `conflicts` is empty but for R8.
 */
export function updateWrite(
  row: Transaction,
  lines: readonly WriteLine[],
  group: readonly ImportLine[],
  ctx: WriteContext,
  r8?: { line: ParsedLine; use?: readonly UpdateField[] },
): {
  patch: TransactionUpdateInput
  written: Record<string, WrittenFields>
  group: { line_id: UUID; written: WrittenFields }[]
  conflicts: UpdateConflict[]
} {
  if (lines.length === 0) throw new Error('An update needs its lines')
  const onRow = (r: ImportLine | null): r is ImportLine => r !== null && r.transaction_id === row.id
  const first = [...lines.map((l) => l.recorded), ...group].find(onRow)
  if (first === undefined) throw new Error(`An update of ${row.id} needs a line recorded on it`)
  const leg = legOf(first)
  const stagedFor = (g: ImportLine) => lines.find((l) => l.recorded?.id === g.id)
  if (r8 !== undefined) {
    const rest = group.filter((g) => stagedFor(g) === undefined && onRow(g))
    return r8Write(row, leg, [...lines].sort(byPosition), rest, ctx, r8)
  }

  // The members in file order: `group` as given, each staged line in its recorded line's place,
  // then the staged lines new to the group by position.
  const members: Member[] = []
  for (const g of group) {
    const staged = stagedFor(g)
    if (staged !== undefined) members.push(staged)
    else if (onRow(g)) members.push(g)
  }
  members.push(...[...lines].sort(byPosition).filter((l) => !members.includes(l)))
  const legOfMember = (m: Member): ShortId =>
    isStaged(m) ? (m.leg ?? (onRow(m.recorded) ? legOf(m.recorded) : leg)) : legOf(m)
  const recordOf = (m: Member) => baselineOn(isStaged(m) ? m.recorded : m, row.id, legOfMember(m))
  const onLeg = members.filter((m) => legOfMember(m) === leg)
  const partsLines = onLeg.filter(isStaged)
  const unknown = onLeg.length - partsLines.length
  const partsBaseline = firstOf(onLeg.map(recordOf))
  const parts0 = partsWrite(row, leg, partsLines, [], unknown, partsBaseline, {}, ctx)
  const parts: Settled = 'waits' in parts0 ? carriedParts(partsBaseline) : parts0
  const staged = [...partsLines, ...members.filter(isStaged).filter((m) => !partsLines.includes(m))]
  const noteBaseline = noteBaselineOf(staged.map(recordOf), members.map(recordOf))
  const note = noteFor(row, leg, members, noteBaseline, undefined, (l) => recordOf(l) !== null)
  const shared = sharedOf(note, parts)
  const recordFor = (own: WrittenFields, lg: ShortId) =>
    lg === leg ? rewritten(own, leg, shared) : otherLegRecord(own, lg, note, parts, row, ctx)
  return {
    patch: patchOf(note, parts),
    written: Object.fromEntries(
      members.filter(isStaged).map((l) => [l.ref, recordFor(recordOf(l) ?? {}, legOfMember(l))]),
    ),
    group: members
      .filter((m): m is ImportLine => !isStaged(m))
      .map((g) => ({ line_id: g.id, written: recordFor(writtenOf(g), legOf(g)) })),
    conflicts: [],
  }
}

/** The day ('YYYY-MM-DD') of a recorded MoneyLover line: its moment is 12:00 UTC of its date (§3.2). */
const dayOfLine = (recorded: ImportLine) => recorded.line_at_utc.toISOString().slice(0, 10)

/**
 * R8 taken (MLOVER-03.5): see `updateWrite`. Each staged line writes its own leg (fix round 1 of
 * Task 16, I1): a transfer an Add made from a send row and a receive row, both edited in
 * MoneyLover, changes on both sides in one update, each side worked out over the row as the
 * sides before it leave it, so the parts stay in proportion and the transfer stays whole. One
 * line alone is `r8.line`; several lines each read their own `line`.
 */
function r8Write(
  row: Transaction,
  leg: ShortId,
  lines: readonly WriteLine[],
  others: readonly ImportLine[],
  ctx: WriteContext,
  r8: { line: ParsedLine; use?: readonly UpdateField[] },
): ReturnType<typeof updateWrite> {
  const use = new Set(r8.use ?? [])
  const patch: TransactionUpdateInput = {}
  const conflicts: UpdateConflict[] = []
  const records = new Map<string, { record: WrittenFields; base: WrittenFields }>()
  for (const l of lines) {
    const line = lines.length === 1 ? r8.line : l.line
    const own =
      l.recorded !== null && l.recorded.transaction_id === row.id ? legOf(l.recorded) : leg
    const old = baselineOn(l.recorded, row.id, own) !== null ? l.recorded : null
    const base = old === null ? {} : (baselineOn(old, row.id, own) ?? {})
    const record: WrittenFields = { ...base, leg: own }
    records.set(l.ref, { record, base })
    const side = legSide(row, own, line.amount.currency)
    if (side === null) continue
    // The amount, when MoneyLover changed it: over the row as the legs before this one leave it.
    if (old === null || !sameAmount(rawText(old.raw, 'Amount'), line.amount)) {
      const moved = abs(line.amount)
      const amounts = withSideAmount({ ...row, ...patch }, side, moved, null, null)
      const keys = isTransfer(row) ? [KEY[side]] : (['amount__from', 'amount__to'] as const)
      const now = row[KEY[side]]
      const wrote = base[KEY[side]]
      if (sameMoney(now, moved)) {
        for (const k of keys) record[k] = amounts[k] // M1: the row holds it already
      } else if (wrote === undefined || sameMoney(now, wrote) || use.has('amount')) {
        for (const k of keys) record[k] = patch[k] = amounts[k]
        patch.categories = amounts.categories
      } else conflicts.push({ field: 'amount', app: now, moneylover: moved })
    }
    // The moment, when MoneyLover changed the date (one moment for the row, whichever leg moved it).
    const day = line.date
    if (day !== null && (old === null || day !== dayOfLine(old))) {
      const noon = momentFromWallSeconds(day, '12:00:00', row.transaction_at.zone)
      const wrote = base.transaction_at
      const at = row.transaction_at
      const moved = patch.transaction_at
      if (wallOf(at).day === day || (moved !== undefined && wallOf(moved).day === day)) {
        record.transaction_at = { local: noon.local, zone: noon.zone } // M1: on that day already
      } else if (
        wrote === undefined ||
        (wrote.local === at.local && wrote.zone === at.zone) ||
        use.has('when')
      ) {
        patch.transaction_at = noon
        patch.transaction_at_source = 'date'
        record.transaction_at = { local: noon.local, zone: noon.zone }
      } else if (!conflicts.some((c) => c.field === 'when')) {
        conflicts.push({ field: 'when', app: at, moneylover: noon })
      }
    }
  }
  if (patch.categories) {
    for (const { record, base } of records.values()) {
      const held = base.categories === undefined || partsHold(base, row, ctx.resolve, ctx.feePart)
      if (held) record.categories = patch.categories
    }
  }
  const at = patch.transaction_at
  /** Another line's record with the new moment and parts put in, parts only where it held them. */
  const over = (w: WrittenFields): WrittenFields => {
    const out: WrittenFields = { ...w }
    if (at && w.transaction_at !== undefined) {
      out.transaction_at = { local: at.local, zone: at.zone }
    }
    const held = w.categories !== undefined && partsHold(w, row, ctx.resolve, ctx.feePart)
    if (patch.categories && held) out.categories = patch.categories
    return out
  }
  return {
    patch,
    written: Object.fromEntries([...records].map(([ref, { record }]) => [ref, record])),
    group: others.map((g) => ({ line_id: g.id, written: over(writtenOf(g)) })),
    conflicts,
  }
}
