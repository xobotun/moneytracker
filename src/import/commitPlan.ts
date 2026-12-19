// What an Import writes (design §9.3–§9.5, §9.7, §14), worked out from the review before anything
// is written: one unit per review line Import takes (its transaction writes, the lines it records
// with their decisions, the tags it needs made), the lines that leave staging without being
// recorded, and the even batches the units go in. Pure; `writeCommit` (commit.ts) writes them.
//
// The units execute the review's proposals as `review.ts` and `reviewPatch.ts` worked them out
// (the fee in its own part, the parts in proportion, the time made more precise). A patch is
// worked out again here only with the review's own functions, where one Import joins lines on one
// row (`bridgePatch`, `inTurn`: each over the row as the lines before leave it), and for what each
// leg of a pair added to a transfer of Pavel's wrote (`pairOnto`, the same computation as the
// review's write).

import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type { CategoryPart, ImportLine, ImportLineState, Transaction } from '../db/types'
import type { ImportLineWrite } from '../db/repositories/ImportLinesRepository'
import type {
  BulkWrite,
  NewTagInput,
  TransactionCreateInput,
  TransactionUpdateInput,
} from '../db/repositories/TransactionsRepository'
import { sameNumber } from '../db/repositories/transactionRules'
import { decisionFor } from './decisionLog'
import { choiceOnLine, feeSlotOf, keptEditFor } from './keptEdit'
import { endsWithHold, holdRowsOf, rawOf } from './keys'
import { buildReview, importable, type ReviewSnapshot } from './review'
import {
  addOptionsFor,
  addPatch,
  bankOptionsOf,
  bridgePatch,
  completionOver,
  inTurn,
  isTransfer,
  lineFeeSlot,
  pairOnto,
  patched,
  sideOf,
  writtenOf,
} from './reviewPatch'
import { compareText, mergedLine, resolvedAnswers, setupOf } from './reviewSetup'
import { feeOf } from './revolutPlan'
import type {
  DecisionRecord,
  KeyedLine,
  LineChoice,
  ParsedLine,
  Review,
  ReviewLine,
  WrittenFields,
} from './types'

/** The most lines one batch of an Import writes (Pavel: "Make it ~150-300, maybe?", design §14). */
export const MAX_BATCH = 300

/**
 * `lines` in n = ⌈lines / maxBatch⌉ batches of ⌈lines / n⌉ lines, the last one the rest (Pavel: "If
 * there are 302 lines to be imported, I'd rather have two similarly-sized batches, than one of
 * 300 items, and one of 2."): 302 → [151, 151].
 */
export function batchSizes(lines: number, maxBatch = MAX_BATCH): number[] {
  if (lines <= 0) return []
  const n = Math.ceil(lines / maxBatch)
  const size = Math.ceil(lines / n)
  const out: number[] = []
  for (let left = lines; left > 0; left -= size) out.push(Math.min(size, left))
  return out
}

/**
 * What one review line's Import writes, in one batch: its transaction writes, the lines it
 * records (its own, and the pending rows a completion or a revert ends), and the new tags those
 * writes name. `refs`: the staged lines that leave staging once it is written (its own and the
 * lines shown as it, `ReviewLine.merged`).
 */
export interface CommitUnit {
  refs: string[]
  writes: BulkWrite[]
  records: ImportLineWrite[]
  newTags: NewTagInput[]
  /** Recorded lines this unit tombstones (MLOVER-03.8): Undo puts them back live. */
  forgets?: UUID[]
  outcome: 'created' | 'pair' | 'added' | 'completed' | 'ignored' | 'deleted' | 'recorded'
}

/**
 * Two of Pavel's own choices give one side of one transaction to two lines (two picks of one row,
 * a pick of a row another line of the account takes): the commit is refused, naming the lines. A
 * conflict the app made itself never refuses a commit (`planCommit` gives such lines one unit);
 * a tick on the app's own proposal is not such a choice.
 */
export class RowTakenTwiceError extends Error {
  constructor(
    readonly transactionId: UUID,
    readonly refs: string[],
  ) {
    super(
      `Lines ${refs.join(', ')} are each given transaction ${transactionId}; take one of these choices back.`,
    )
    this.name = 'RowTakenTwiceError'
  }
}

/**
 * The units in batches: each filled up to the even size `batchSizes` gives without splitting a
 * unit (a unit counts its `refs`); if a batch then passes `maxBatch`, one more batch is added and
 * the units spread again. A unit bigger than `maxBatch` alone is a batch of its own.
 */
export function batchesOf(units: readonly CommitUnit[], maxBatch = MAX_BATCH): CommitUnit[][] {
  if (units.length === 0) return []
  const size = (u: CommitUnit) => u.refs.length
  const total = units.reduce((n, u) => n + size(u), 0)
  for (let n = Math.max(1, Math.ceil(total / maxBatch)); ; n++) {
    const target = Math.ceil(total / n)
    const batches: CommitUnit[][] = []
    let current: CommitUnit[] = []
    let lines = 0
    for (const u of units) {
      if (current.length > 0 && lines >= target) {
        batches.push(current)
        current = []
        lines = 0
      }
      current.push(u)
      lines += size(u)
    }
    batches.push(current)
    const fits = batches.every(
      (b) => b.length === 1 || b.reduce((x, u) => x + size(u), 0) <= maxBatch,
    )
    // With a target of one line every batch is one unit, which always fits.
    if (fits || target <= 1) return batches
  }
}

/**
 * The staged lines that leave staging at Import without being recorded (they count in
 * `not_again`): the lines seen before that are not ticked (never a bridged one: it goes in with
 * Import; nor one Pavel chose to ignore and then unticked, design §9.5), the dropped ones, and the lines shown as them (copies, and the PDF and savings lines of
 * a CSV line that leaves); and the lines shown as a committed line, should `committed` lack them.
 */
export function leavingRefs(
  review: Review,
  snapshot: ReviewSnapshot,
  committed: readonly string[],
): string[] {
  const done = new Set(committed)
  const staged = new Set(snapshot.lines.map((l) => l.ref))
  const out = new Set<string>()
  for (const l of review.lines) {
    // A line Pavel chose to ignore and then unticked is neither imported nor ignored: it stays.
    const leaves =
      l.group === 'dropped' ||
      (l.group === 'seen' && !l.bridged && !l.ticked && l.proposal?.action !== 'ignore')
    if (leaves) for (const r of [...l.refs, ...l.merged]) out.add(r)
    else if (l.refs.some((r) => done.has(r))) for (const r of l.merged) out.add(r)
  }
  return [...out].filter((r) => !done.has(r) && staged.has(r))
}

/**
 * The import lines each staged line among `refs` leaves staging as (design §9.4, 2026-12-01): its
 * own (by its key), the recorded line the table holds for it (seen, changed, or seen through a
 * bridge), and those of the line it is shown as (a copy's or a bridged lesser's line). The commit
 * keeps them with each line's file (`StagedFile.left_lines`), so a pending line still staged from
 * the file never pairs with a completed line of its own file once that line has left.
 */
export function leftAs(snapshot: ReviewSnapshot, refs: readonly string[]): Record<string, UUID[]> {
  const { keys } = setupOf(snapshot)
  const idsOf = (ref: string): UUID[] => {
    const found = keys.found.get(ref)
    const row =
      found?.kind === 'seen' || found?.kind === 'changed' || found?.kind === 'bridged'
        ? found.row
        : null
    return [keys.keyed.get(ref)?.id, row?.id].filter((id): id is UUID => id !== undefined)
  }
  const out: Record<string, UUID[]> = {}
  for (const ref of refs) {
    const shownAs = keys.bridged.get(ref) ?? keys.copies.get(ref)
    out[ref] = [...new Set([...idsOf(ref), ...(shownAs === undefined ? [] : idsOf(shownAs))])]
  }
  return out
}

// ---------- the units ----------

type Chosen = DecisionRecord['chosen']
type FeePart = NonNullable<WrittenFields['fee_part']>

const sameMoney = (a: MoneyAmount, b: MoneyAmount) => a.currency === b.currency && sameNumber(a, b)
const negatedMoney = (m: MoneyAmount): MoneyAmount => moneyAmount(-m.value, m.scale, m.currency)

/** A decision of Pavel's on the line, beyond giving it an account: it is his choice then. */
function decidedByPavel(choice: LineChoice | null): boolean {
  if (choice === null) return false
  const d = choice.decision
  return (
    (d !== undefined && d.kind !== 'pocket' && d.kind !== 'account') ||
    choice.edit !== undefined ||
    choice.combine !== undefined ||
    choice.create_merchant === true
  )
}

/** The snapshot as the app sees it without Pavel's decisions: what it proposed by itself. */
function withoutDecisions(s: ReviewSnapshot): ReviewSnapshot {
  return {
    ...s,
    lines: s.lines.map((l) => {
      if (!decidedByPavel(l.choice)) return l
      const c = l.choice!
      const kept: LineChoice = {}
      if (c.account_id !== undefined) kept.account_id = c.account_id
      if (c.decision?.kind === 'pocket' || c.decision?.kind === 'account')
        kept.decision = c.decision
      return { ...l, choice: Object.keys(kept).length > 0 ? kept : null }
    }),
  }
}

/** The tag ids a write names. */
function namedIds(x: TransactionCreateInput | TransactionUpdateInput): string[] {
  return [
    ...(x.categories ?? []).map((c) => c.category_id),
    ...(x.tags ?? []),
    x.merchant_id,
    x.location_id,
    x.journey_id,
  ].filter((id): id is ShortId => typeof id === 'string')
}

/** The tags a new tag names: its parent, and its details' merchant and default category. */
function tagRefs(t: NewTagInput): string[] {
  const d = t.input.details
  return [t.input.parent_id, d?.merchant_id, d?.default_category_id].filter(
    (id): id is ShortId => typeof id === 'string',
  )
}

/**
 * Whether a part holds the line's fee as the line's writes shape it: the fee where money leaves
 * (money going out); minus the tax on the side the money arrives (an interest line's tax withheld);
 * 0 where the money arrives and the fee paid on the way (any other fee of money in), at the paying
 * total's rate when that side is in another currency (MATCH-07.12).
 */
function holdsFee(c: CategoryPart, line: ParsedLine): boolean {
  const fee = feeOf(line)
  if (sideOf(line) === 'from') return sameMoney(c.amount__from, fee)
  if (lineFeeSlot(line) === 'tax') return sameMoney(c.amount__to, negatedMoney(fee))
  return (
    c.amount__to.value === 0 &&
    (c.amount__from.currency === fee.currency
      ? sameNumber(c.amount__from, fee)
      : c.amount__from.value > 0)
  )
}

/**
 * The fee part a write put (a part in one of `ids` holding the line's fee, `holdsFee`), money
 * going out or coming in (MTKR-325), unless the row had it so already: a part Pavel made himself,
 * or the other account's line wrote, stays theirs.
 */
function feePartPut(
  after: readonly CategoryPart[],
  before: readonly CategoryPart[],
  line: ParsedLine,
  ids: ReadonlySet<string>,
): FeePart | undefined {
  const fee = feeOf(line)
  if (fee.value === 0) return undefined
  // A part with no category (a transfer's, MTKR-291) is never a fee part.
  const part = after.find(
    (c): c is FeePart => c.category_id !== null && ids.has(c.category_id) && holdsFee(c, line),
  )
  if (part === undefined) return undefined
  const had = before.find((c) => c.category_id === part.category_id)
  if (
    had &&
    sameMoney(had.amount__from, part.amount__from) &&
    sameMoney(had.amount__to, part.amount__to)
  ) {
    return undefined
  }
  return {
    category_id: part.category_id,
    amount__from: part.amount__from,
    amount__to: part.amount__to,
  }
}

/**
 * What a create wrote: the amounts, the time, the merchant, the summary and the fee part. A leg of
 * a pair (`ownSide`) wrote only its own side's amount: the other side is the other leg's, from
 * its own bank line, and never follows this one (2026-12-01, R1 fix round 0).
 */
function writtenByInput(
  input: TransactionCreateInput,
  line: ParsedLine,
  feeIds: ReadonlySet<string>,
  ownSide = false,
  inLegPutsFee = false,
): WrittenFields {
  const side = sideOf(line)
  const w: WrittenFields = {
    ...(!ownSide || side === 'from' ? { amount__from: input.amount__from } : {}),
    ...(!ownSide || side === 'to' ? { amount__to: input.amount__to } : {}),
    transaction_at: { local: input.transaction_at.local, zone: input.transaction_at.zone },
  }
  if (input.merchant_id) w.merchant_id = input.merchant_id
  if (input.description__auto !== undefined) w.description__auto = input.description__auto
  // A pair's transfer holds its out leg's fee part (`shapePair`); the in leg wrote none, unless the
  // out leg brought no fee and the in leg's own fee split off (`inLegPutsFee`, MATCH-06.17).
  const fee =
    ownSide && side === 'to' && !inLegPutsFee
      ? undefined
      : feePartPut(input.categories, [], line, feeIds)
  if (fee) w.fee_part = fee
  return w
}

/** What a patch wrote, the fee part aside: each field it sets. */
function writtenByPatch(patch: TransactionUpdateInput): WrittenFields {
  const w: WrittenFields = {}
  if (patch.amount__from) w.amount__from = patch.amount__from
  if (patch.amount__to) w.amount__to = patch.amount__to
  if (patch.transaction_at) {
    w.transaction_at = { local: patch.transaction_at.local, zone: patch.transaction_at.zone }
  }
  if ('merchant_id' in patch) w.merchant_id = patch.merchant_id ?? null
  if ('description__auto' in patch) w.description__auto = patch.description__auto ?? null
  return w
}

/**
 * What a line wrote that takes over a recorded row's place (a completed line its pending row's, a
 * seen line recorded again its own): what that row wrote, then what the patch sets; the fee part
 * the patch put, else the one written before while the row as patched still holds it as written.
 */
function writtenOver(
  prior: Record<string, unknown>,
  priorFee: FeePart | undefined,
  patch: TransactionUpdateInput,
  row: Transaction | undefined,
  line: ParsedLine,
  feeIds: ReadonlySet<string>,
  resolve: (id: ShortId) => ShortId | null,
): Record<string, unknown> {
  const w: Record<string, unknown> = { ...prior, ...writtenByPatch(patch) }
  delete w.fee_part
  const before = row?.categories ?? []
  const after = patch.categories ?? before
  let fee = patch.categories ? feePartPut(after, before, line, feeIds) : undefined
  if (fee === undefined && priorFee !== undefined) {
    const id = resolve(priorFee.category_id)
    // A fee category deleted since matches no part, not one with no category (MTKR-291).
    const now = id === null ? undefined : after.find((c) => c.category_id === id)
    if (
      id !== null &&
      now &&
      sameMoney(now.amount__from, priorFee.amount__from) &&
      sameMoney(now.amount__to, priorFee.amount__to)
    ) {
      fee = { ...priorFee, category_id: id }
    }
  }
  if (fee) w.fee_part = fee
  return w
}

const json = (w: WrittenFields): Record<string, unknown> => ({ ...w })

/** The row of a recorded line, as the commit writes it again. */
function rowWrite(row: ImportLine, over: Partial<ImportLineWrite>): ImportLineWrite {
  return {
    id: row.id,
    source: row.source,
    account_id: row.account_id,
    line_key: row.line_key,
    occurrence: row.occurrence,
    line_at_utc: row.line_at_utc,
    state: row.state,
    replaced_by: row.replaced_by,
    transaction_id: row.transaction_id,
    text_match: row.text_match,
    kind: row.kind,
    raw: row.raw,
    written: row.written,
    decision: [],
    ...over,
  }
}

/**
 * The units Import (`mode` 'import') or Ignore selected ('ignore') makes of the review lines that
 * hold one of `refs`: each executes its line's proposal (`create` and `revive`, `add`, `complete`,
 * `record`, `ignore`, `delete`), recorded with `rawOf` its line (with what the lines shown as it
 * add, `mergedLine`), what it wrote (`written`) and its decision (`decisionFor`) at `stamp`. A
 * line Import cannot write (`importable`: one missing its rate, an account or a cash account, or
 * locked) makes none. Ignore never records a line again that is recorded already. A pair added
 * to a transfer of Pavel's (one line of two legs, design §8.5) records each leg with what it
 * wrote on its own side (`pairOnto`), never the other leg's fields.
 *
 * One row, one unit: a line seen through a bridge (`ReviewLine.bridged`) that writes a row another
 * line of the Import writes joins that line's unit. A pending line whose hold the other line
 * completes (or, its revert accepted, deletes) is recorded `replaced` by it, with no patch of its
 * own; any other has its patch worked out again over the row as the other line leaves it
 * (`bridgePatch`), so no field either sets is lost; over a row the other line deletes it stays
 * staged. Lines adding to other sides of one transfer (the two legs of one Pavel typed, which did
 * not pair), or completing each account's own pending leg there, are one unit too, the side money
 * leaves first, each later side's add or completion worked out again over the row as the sides
 * before leave it (`inTurn`, `addPatch`, `addOptionsFor`, `completionOver`; MATCH-12.15,
 * MATCH-12.16). Throws `RowTakenTwiceError` when two lines write one side of one row: only
 * Pavel's own choices do that.
 */
export function planCommit(
  review: Review,
  refs: readonly string[],
  mode: 'import' | 'ignore',
  snapshot: ReviewSnapshot,
  stamp: string,
): CommitUnit[] {
  const wanted = new Set(refs)
  const { resolve, keys } = setupOf(snapshot)
  const answers = resolvedAnswers(snapshot.answers, resolve)
  const stagedByRef = new Map(snapshot.lines.map((l) => [l.ref, l]))
  const choiceOf = (ref: string) => stagedByRef.get(ref)?.choice ?? null
  const recordedIds = new Set(
    snapshot.recorded.filter((r) => r.deleted_at_utc === null).map((r) => r.id as string),
  )

  // Rows of Pavel's by id, as the review read them.
  const rows = new Map<string, Transaction>()
  for (const list of [
    snapshot.transactions,
    snapshot.around,
    snapshot.refundable,
    ...snapshot.pickable.values(),
  ]) {
    for (const t of list) rows.set(t.id, t)
  }
  for (const leg of snapshot.loneLegs) rows.set(leg.transaction.id, leg.transaction)
  for (const [id, t] of snapshot.linked) rows.set(id, t)

  // A fee part is the line's fee in the fee category (MTKR-312, STAGE-08.17), an interest line's
  // tax withheld in the tax category (MTKR-325), or either in the category a fee part recorded
  // before was written in (`more`).
  const feeIds = (line: ParsedLine, more: readonly (string | null)[] = []) =>
    new Set(
      [lineFeeSlot(line) === 'tax' ? answers.tax : answers.fee, ...more].filter(
        (id): id is string => id !== null && id !== undefined,
      ),
    )

  // Tags the units may need made: the review's and the staged ones, and a kept edit's own.
  const tagPool = new Map<string, NewTagInput>()
  for (const t of [...snapshot.newTags, ...review.new_tags]) {
    if (!tagPool.has(t.id)) tagPool.set(t.id, { id: t.id, input: { kind: t.kind, name: t.name } })
  }
  const keptTag = (t: NewTagInput): NewTagInput => {
    const follow = (id: ShortId | null | undefined) => (id ? (resolve(id) ?? id) : id)
    const d = t.input.details
    return {
      id: t.id,
      input: {
        ...t.input,
        ...(t.input.parent_id !== undefined ? { parent_id: follow(t.input.parent_id) } : {}),
        ...(d
          ? {
              details: {
                ...d,
                merchant_id: follow(d.merchant_id) ?? null,
                // A fee part's stand-in is no category: never a default (MTKR-312).
                default_category_id:
                  d.default_category_id && feeSlotOf(d.default_category_id) !== null
                    ? null
                    : (follow(d.default_category_id) ?? null),
              },
            }
          : {}),
      },
    }
  }
  // A tag another line's kept edit makes: a line following that choice names it (MATCH-14.12), and
  // goes in with it though the line that made it is not in this Import. Only the tags a unit's
  // writes name are made, so the pool holding more makes nothing more.
  for (const l of snapshot.lines)
    for (const t of l.choice?.edit?.newTags ?? [])
      if (!tagPool.has(t.id)) tagPool.set(t.id, keptTag(t))
  const newTagsOf = (l: ReviewLine, writes: readonly BulkWrite[]): NewTagInput[] => {
    const pool = new Map(tagPool)
    for (const r of l.refs)
      for (const t of choiceOf(r)?.edit?.newTags ?? []) pool.set(t.id, keptTag(t))
    // Each tag after the tags it names (its parent, its default category), which must exist first.
    const out = new Map<string, NewTagInput>()
    const seen = new Set<string>()
    const visit = (id: string) => {
      const t = pool.get(id)
      if (t === undefined || seen.has(id)) return
      seen.add(id)
      for (const ref of tagRefs(t)) visit(ref)
      out.set(id, t)
    }
    for (const w of writes) {
      for (const id of w.op === 'create'
        ? namedIds(w.input)
        : w.op === 'update'
          ? namedIds(w.patch)
          : [])
        visit(id)
    }
    return [...out.values()]
  }

  // What the app proposed for a line Pavel decided: the review without his decisions. A kept edit
  // made for other lines, or a group fewer than two of the line's lines are in, is no decision of
  // his for this line (`choiceOnLine`).
  const lines = review.lines.filter((l) => l.refs.some((r) => wanted.has(r)))
  const combineOf = (ref: string) => choiceOf(ref)?.combine
  const ownChoice = (l: ReviewLine) =>
    l.refs.some((r) => decidedByPavel(choiceOnLine(choiceOf(r), r, l.refs, combineOf)))
  const separated = (r: string) => choiceOf(r)?.decision?.kind === 'separate'
  const app =
    lines.some(ownChoice) || review.lines.some((l) => l.refs.some(separated))
      ? buildReview(withoutDecisions(snapshot))
      : null
  /**
   * A leg of a pair whose head Pavel split with "Two separate transactions" where a transfer of
   * his fits it (the pair the app proposed lists a row): it follows his choice, so its record says
   * he chose, over what the app proposed for the pair (call 343).
   */
  const splitOff = (l: ReviewLine): boolean =>
    app !== null &&
    l.refs.length === 1 &&
    app.lines.some(
      (a) =>
        a.refs.length === 2 &&
        a.refs.includes(l.refs[0]!) &&
        a.candidates.length > 0 &&
        a.refs.some((r) => r !== l.refs[0] && separated(r)),
    )
  const byPavel = (l: ReviewLine) => ownChoice(l) || splitOff(l)
  const proposedFor = (l: ReviewLine, ref: string): ReviewLine => {
    if (app === null || !byPavel(l)) return l
    return app.lines.find((a) => a.refs.includes(ref) || a.merged.includes(ref)) ?? l
  }

  /**
   * The keyed line `ref` of the review line `l` as `l` is recorded: `ReviewLine.key` for its own
   * ref, which the review moves to the account of a pending row a line naming no pocket completes or
   * reverts there (MATCH-12.17); `ReviewKeys.keyed` otherwise.
   */
  const keyedOf = (l: ReviewLine, ref: string): KeyedLine | undefined =>
    l.key !== null && l.key.ref === ref ? l.key : keys.keyed.get(ref)
  /** The line `ref` with what the lines shown as it add: its raw fields, the PDF's extras. */
  const parsedOf = (l: ReviewLine, ref: string): ParsedLine => {
    const own = stagedByRef.get(ref)!.line
    const lessers = l.merged
      .filter((r) => keys.bridged.get(r) === ref)
      .map((r) => stagedByRef.get(r)!.line)
    return mergedLine(own, lessers)
  }
  const record = (
    l: ReviewLine,
    ref: string,
    k: KeyedLine,
    o: {
      state: ImportLineState
      transaction_id: UUID | null
      written: Record<string, unknown> | null
      chosen: Chosen
    },
  ): ImportLineWrite => {
    const line = parsedOf(l, ref)
    // Pavel's "Never learn from this" box on the kept edit (STAGE-04.18): the line is written as
    // the review holds it, so a line with no mark clears one a revived row still carries.
    const exception = keptEditFor(choiceOf(l.ref), l.ref, l.refs)?.exception === true
    return {
      id: k.id,
      source: k.source,
      account_id: k.account_id,
      line_key: k.line_key,
      occurrence: k.occurrence,
      line_at_utc: k.line_at,
      state: o.state,
      replaced_by: null,
      transaction_id: o.transaction_id,
      text_match: k.text_match,
      kind: line.kind,
      raw: rawOf(line),
      written: o.written,
      decision: [decisionFor(proposedFor(l, ref), o.chosen, stamp)],
      exception,
    }
  }
  /** The pending rows of `pending`'s hold, ended by the line `by` (design §9.4). */
  const replacedBy = (pending: ImportLine, by: UUID): ImportLineWrite[] =>
    holdRowsOf(pending, snapshot.recorded).map((row) =>
      rowWrite(row, { state: 'replaced', replaced_by: by }),
    )

  const unitRefs = (l: ReviewLine) => [...new Set([...l.refs, ...l.merged])]

  function ignoreUnit(l: ReviewLine, by: Chosen['by']): CommitUnit | null {
    const keyed = l.refs.map((r) => [r, keyedOf(l, r)] as const)
    // A line with no account cannot be recorded: it stays in the review.
    if (keyed.every(([, k]) => k === undefined)) return null
    const records = keyed
      .filter(
        (x): x is readonly [string, KeyedLine] => x[1] !== undefined && !recordedIds.has(x[1].id),
      )
      .map(([r, k]) =>
        record(l, r, k, {
          state: 'skipped',
          transaction_id: null,
          written: null,
          chosen: { outcome: 'ignore', transaction_id: null, by },
        }),
      )
    return { refs: unitRefs(l), writes: [], records, newTags: [], outcome: 'ignored' }
  }

  function importUnit(l: ReviewLine, by: Chosen['by']): CommitUnit | null {
    if (!importable(l)) return null
    const p = l.proposal!
    const keyed = l.refs.map((r) => keyedOf(l, r))
    if (keyed.some((k) => k === undefined)) return null
    const members = l.refs.map((r, i) => ({ ref: r, k: keyed[i]!, line: parsedOf(l, r) }))
    const head = members[0]!
    const refs = unitRefs(l)
    const unit = (
      writes: BulkWrite[],
      records: ImportLineWrite[],
      outcome: CommitUnit['outcome'],
    ): CommitUnit => ({
      refs,
      writes,
      records,
      newTags: newTagsOf(l, writes),
      outcome,
    })
    switch (p.action) {
      case 'ignore':
        return ignoreUnit(l, by)
      case 'create':
      case 'revive': {
        // A fee part waiting on its question is never written, nor its stand-in (MTKR-312): such a
        // line is not importable, so this never happens.
        if (
          (p.waiting ?? []).length > 0 ||
          p.input.categories.some(
            (c) => c.category_id !== null && feeSlotOf(c.category_id) !== null,
          )
        )
          throw new Error(`A fee part of ${l.ref} still waits on its question: nothing is written.`)
        // The legs of a pair are on two accounts; the lines of a combined group, on one.
        const pair = new Set(members.map((m) => m.k.account_id)).size > 1
        // A pair's out leg with no fee leaves any fee part to the in leg (`shapePair`).
        const outFree = members.every((m) => sideOf(m.line) !== 'from' || feeOf(m.line).value === 0)
        const records = members.map((m) =>
          record(l, m.ref, m.k, {
            state: m.line.state === 'pending' ? 'pending' : 'imported',
            transaction_id: p.id,
            written: json(writtenByInput(p.input, m.line, feeIds(m.line), pair, outFree)),
            chosen: { outcome: p.action, transaction_id: p.id, by },
          }),
        )
        const combined = choiceOf(l.ref)?.combine !== undefined
        return unit(
          [{ op: 'create', id: p.id, input: p.input }],
          records,
          members.length > 1 && !combined ? 'pair' : 'created',
        )
      }
      case 'add': {
        const row = rows.get(p.transaction_id)
        // The two legs of a pair added to a transfer of Pavel's: each records what it wrote on its
        // own side, worked out as the review worked out the write (`pairOnto`).
        const d = choiceOf(l.ref)?.decision
        const legs =
          row !== undefined &&
          isTransfer(row) &&
          members.length === 2 &&
          members[0]!.k.account_id !== members[1]!.k.account_id
            ? pairOnto(
                row,
                [
                  { line: members[0]!.line, at: members[0]!.k.line_at },
                  { line: members[1]!.line, at: members[1]!.k.line_at },
                ],
                {
                  merchant: l.guess?.merchant.value ?? null,
                  feeCategory: answers.fee,
                  ...bankOptionsOf(
                    d !== undefined &&
                      'transaction_id' in d &&
                      d.transaction_id === p.transaction_id
                      ? d
                      : null,
                  ),
                  note:
                    keptEditFor(choiceOf(l.ref), l.ref, l.refs)?.input.description__user ?? null,
                },
              ).each
            : null
        const records = members.map((m, i) => {
          const own = legs?.[i]?.patch ?? p.patch
          const before = legs?.[i]?.before ?? row
          const fee = own.categories
            ? feePartPut(own.categories, before?.categories ?? [], m.line, feeIds(m.line))
            : undefined
          const written = writtenByPatch(own)
          if (fee) written.fee_part = fee
          return record(l, m.ref, m.k, {
            state: 'joined',
            transaction_id: p.transaction_id,
            written: json(written),
            chosen: { outcome: 'add', transaction_id: p.transaction_id, by },
          })
        })
        const transfer =
          (row !== undefined && isTransfer(row)) ||
          'account_id__from' in p.patch ||
          'account_id__to' in p.patch
        return unit(
          [{ op: 'update', id: p.transaction_id, patch: p.patch }],
          records,
          transfer ? 'pair' : 'added',
        )
      }
      case 'complete': {
        const pending = l.recorded!
        const row = rows.get(p.transaction_id)
        const patch = p.patch ?? {}
        const prior = writtenOf(pending)
        const written = writtenOver(
          json(prior),
          prior.fee_part,
          patch,
          row,
          head.line,
          feeIds(head.line, prior.fee_part ? [resolve(prior.fee_part.category_id)] : []),
          resolve,
        )
        const done = record(l, head.ref, head.k, {
          state: pending.state === 'joined' ? 'joined' : 'imported',
          transaction_id: p.transaction_id,
          written,
          chosen: { outcome: 'complete', transaction_id: p.transaction_id, by },
        })
        return unit(
          [{ op: 'update', id: p.transaction_id, patch }],
          [done, ...replacedBy(pending, head.k.id)],
          'completed',
        )
      }
      case 'record': {
        const seen = l.recorded!
        const row = p.transaction_id === null ? undefined : rows.get(p.transaction_id)
        const prior = writtenOf(seen)
        const written =
          p.patch === null
            ? seen.written
            : writtenOver(
                seen.written ?? {},
                prior.fee_part,
                p.patch,
                row,
                head.line,
                feeIds(head.line, prior.fee_part ? [resolve(prior.fee_part.category_id)] : []),
                resolve,
              )
        const again = {
          ...record(l, head.ref, head.k, {
            state: seen.state,
            transaction_id: seen.transaction_id,
            written,
            chosen: { outcome: 'record', transaction_id: seen.transaction_id, by },
          }),
          replaced_by: seen.replaced_by,
        }
        const writes: BulkWrite[] =
          p.patch === null || p.transaction_id === null
            ? []
            : [{ op: 'update', id: p.transaction_id, patch: p.patch }]
        return unit(writes, [again], 'recorded')
      }
      case 'replace': {
        // A pending line whose completed line is recorded: replaced by that line's row (design §9.4).
        const tx = p.transaction_id
        const own = record(l, head.ref, head.k, {
          state: tx === null ? 'skipped' : 'replaced',
          transaction_id: tx,
          written: null,
          chosen: { outcome: 'replace', transaction_id: tx, by },
        })
        return unit([], [{ ...own, replaced_by: tx === null ? null : p.line_id }], 'recorded')
      }
      case 'delete': {
        const pending = l.recorded!
        const reverted = record(l, head.ref, head.k, {
          state: 'skipped',
          transaction_id: null,
          written: null,
          chosen: { outcome: 'delete', transaction_id: p.transaction_id, by },
        })
        // The pending row is marked so no later line completes it: replaced by the reverted line.
        return unit(
          [{ op: 'delete', id: p.transaction_id }],
          [reverted, ...replacedBy(pending, head.k.id)],
          'deleted',
        )
      }
    }
  }

  interface Planned {
    l: ReviewLine
    unit: CommitUnit
    by: Chosen['by']
  }
  /**
   * The pending lines of a hold staged beside its completed line, shown as that line
   * (`ReviewLine.merged`, `ReviewKeys.held`, or Pavel's `completed_by` among `ReviewKeys.maybeHeld`),
   * recorded as one payment with it (design §9.4,
   * 2026-12-01): `replaced` by the completed line's record, on its transaction, with no write of
   * their own; `skipped` with it when it is ignored. A pending line's own bridged lesser goes into
   * its raw (`parsedOf`), as any bridged lesser does; one recorded already is not recorded twice.
   */
  const withHeld = (u: CommitUnit, l: ReviewLine, by: Chosen['by']): CommitUnit => {
    for (const ref of l.merged) {
      const d = choiceOf(ref)?.decision
      const chosen =
        d?.kind === 'completed_by' &&
        'ref' in d &&
        (keys.maybeHeld.get(ref) ?? []).some((c) => 'ref' in c && c.ref === d.ref)
          ? d.ref
          : undefined
      const done = keys.held.get(ref) ?? chosen
      const k = keys.keyed.get(ref)
      if (done === undefined || !l.refs.includes(done) || k === undefined || keys.bridged.has(ref))
        continue
      const member = u.records.find((r) => r.id === keyedOf(l, done)?.id)
      if (member === undefined || u.records.some((r) => r.id === k.id)) continue
      const tx = member.transaction_id
      const outcome = member.decision[0]?.chosen.outcome ?? (tx === null ? 'ignore' : 'create')
      u.records.push({
        ...record(l, ref, k, {
          state: tx === null ? 'skipped' : 'replaced',
          transaction_id: tx,
          written: null,
          chosen: { outcome, transaction_id: tx, by: chosen !== undefined ? 'pavel' : by },
        }),
        replaced_by: tx === null ? null : member.id,
      })
    }
    return u
  }

  const planned: Planned[] = []
  for (const l of lines) {
    const by: Chosen['by'] =
      mode === 'ignore' || byPavel(l) || ((l.group === 'waits' || l.group === 'seen') && !l.bridged)
        ? 'pavel'
        : 'app'
    const u = mode === 'ignore' ? ignoreUnit(l, by) : importUnit(l, by)
    if (u !== null) planned.push({ l, unit: withHeld(u, l, by), by })
  }

  // ---- one row, one unit: two units writing to one transaction would undo each other's patch ----
  const seenThroughBridge = (p: Planned) => p.l.bridged && p.l.proposal?.action === 'add'
  /**
   * The bridged line `b` joins `base`, which writes the row `id` too: replaced by it when it is a
   * pending line of the hold `base` completes or deletes, else added to the row as `base` leaves
   * it. Over a row `base` deletes or creates it has nothing to add to: it joins nothing and stays
   * staged, to be seen through its bridge again in the next review.
   */
  const join = (base: Planned, b: Planned, id: UUID): void => {
    const action = base.l.proposal?.action
    const head = keyedOf(base.l, base.l.ref)!
    const own = keyedOf(b.l, b.l.ref)!
    const line = parsedOf(b.l, b.l.ref)
    const pending = base.l.recorded
    const seenRow = b.l.recorded
    if (
      (action === 'complete' || action === 'delete') &&
      endsWithHold(line, seenRow, pending, snapshot.recorded)
    ) {
      // The hold another line ends this Import: this pending line is replaced by that line too.
      base.unit.records.push({
        ...record(b.l, b.l.ref, own, {
          state: 'replaced',
          transaction_id: id,
          written: null,
          chosen: { outcome: action, transaction_id: id, by: base.by },
        }),
        replaced_by: head.id,
      })
      base.unit.refs.push(...b.unit.refs.filter((r) => !base.unit.refs.includes(r)))
      return
    }
    const at = base.unit.writes.findIndex((w) => w.id === id)
    const write = base.unit.writes[at]
    const row = rows.get(id)
    if (write?.op !== 'update' || row === undefined || seenRow === null) return
    // What this statement brings, worked out over the row as `base` leaves it.
    const before = patched(row, write.patch)
    const patch = bridgePatch(line, own.line_at, seenRow, before, answers.fee)
    base.unit.writes[at] = { ...write, patch: { ...write.patch, ...patch } }
    const written = writtenByPatch(patch)
    const fee = patch.categories
      ? feePartPut(patch.categories, before.categories, line, feeIds(line))
      : undefined
    if (fee) written.fee_part = fee
    base.unit.records.push(
      record(b.l, b.l.ref, own, {
        state: 'joined',
        transaction_id: id,
        written: json(written),
        chosen: { outcome: 'add', transaction_id: id, by: b.by },
      }),
    )
    base.unit.refs.push(...b.unit.refs.filter((r) => !base.unit.refs.includes(r)))
    for (const t of b.unit.newTags)
      if (!base.unit.newTags.some((n) => n.id === t.id)) base.unit.newTags.push(t)
  }

  /**
   * The account and side the unit's line writes on its row (`<account>|from`, `<account>|to`): a
   * completion's account is its pending row's (`keyedOf`, MATCH-12.17).
   */
  const sideKey = (p: Planned): string =>
    `${keyedOf(p.l, p.l.ref)!.account_id}|${sideOf(parsedOf(p.l, p.l.ref))}`
  /** A unit that adds one line to a row of Pavel's as `addPatch` works it out (not a lone leg made a transfer). */
  const plainAdd = (p: Planned): boolean => {
    const pr = p.l.proposal
    return (
      pr?.action === 'add' &&
      p.l.refs.length === 1 &&
      !('account_id__from' in pr.patch) &&
      !('account_id__to' in pr.patch)
    )
  }
  /**
   * The other side of a transfer: `o`'s add worked out again over the row as `base` leaves it,
   * with the options the review gave it (`addOptionsFor`, `bankOptionsOf`). False when `base`
   * deletes or creates the row: `o` has nothing to add to.
   */
  const joinSide = (base: Planned, o: Planned, id: UUID): boolean => {
    const at = base.unit.writes.findIndex((w) => w.id === id)
    const write = base.unit.writes[at]
    const row = rows.get(id)
    if (write?.op !== 'update' || row === undefined) return false
    const line = parsedOf(o.l, o.l.ref)
    const choice = choiceOf(o.l.ref)
    const d = choice?.decision
    const options = addOptionsFor(line, keys.keyed.get(o.l.ref)!.line_at, {
      merchant: o.l.guess?.merchant.value ?? null,
      feeCategory: answers.fee,
      ...bankOptionsOf(
        d !== undefined && 'transaction_id' in d && d.transaction_id === id ? d : null,
      ),
      note: keptEditFor(choice, o.l.ref, o.l.refs)?.input.description__user ?? null,
      // The base unit's line is the far account's own: it bounds that side.
      farBound: true,
    })
    const joined = inTurn(row, write.patch, [(r) => addPatch(line, r, options)])
    const { patch, before } = joined.each[0]!
    base.unit.writes[at] = { ...write, patch: joined.patch }
    const written = writtenByPatch(patch)
    const fee = patch.categories
      ? feePartPut(patch.categories, before.categories, line, feeIds(line))
      : undefined
    if (fee) written.fee_part = fee
    const [own, ...rest] = o.unit.records
    base.unit.records.push({ ...own!, written: json(written) }, ...rest)
    base.unit.refs.push(...o.unit.refs.filter((r) => !base.unit.refs.includes(r)))
    for (const t of o.unit.newTags)
      if (!base.unit.newTags.some((n) => n.id === t.id)) base.unit.newTags.push(t)
    return true
  }
  /** A unit that completes one line's pending row (`importUnit`'s `complete`). */
  const completes = (p: Planned): boolean =>
    p.l.proposal?.action === 'complete' && p.l.refs.length === 1 && p.l.recorded !== null
  /**
   * The other side of a transfer completed by its own line (MATCH-12.15, MATCH-12.16): `o`'s
   * completion worked out again over the row as `base` leaves it (`completionOver`), and what it
   * wrote recorded over that row, so `base`'s write is neither undone nor read as `o`'s. A
   * completion that keeps Pavel's amounts writes its summary alone, as the review proposed. False
   * when `base` deletes or creates the row: `o` has nothing to complete.
   */
  const completeSide = (base: Planned, o: Planned, id: UUID): boolean => {
    const at = base.unit.writes.findIndex((w) => w.id === id)
    const write = base.unit.writes[at]
    const row = rows.get(id)
    const pending = o.l.recorded
    const p = o.l.proposal
    if (write?.op !== 'update' || row === undefined || pending === null || p?.action !== 'complete')
      return false
    const line = parsedOf(o.l, o.l.ref)
    const before = patched(row, write.patch)
    const proposed = p.patch ?? {}
    const keeps = !(
      'categories' in proposed ||
      'amount__from' in proposed ||
      'amount__to' in proposed
    )
    const prior = writtenOf(pending)
    const patch = keeps
      ? proposed
      : completionOver(
          line,
          before,
          row,
          pending,
          lineFeeSlot(line) === 'tax' ? answers.tax : answers.fee,
          resolve,
        )
    base.unit.writes[at] = { ...write, patch: { ...write.patch, ...patch } }
    const written = writtenOver(
      json(prior),
      prior.fee_part,
      patch,
      before,
      line,
      feeIds(line, prior.fee_part ? [resolve(prior.fee_part.category_id)] : []),
      resolve,
    )
    const [own, ...rest] = o.unit.records
    base.unit.records.push({ ...own!, written }, ...rest)
    base.unit.refs.push(...o.unit.refs.filter((r) => !base.unit.refs.includes(r)))
    for (const t of o.unit.newTags)
      if (!base.unit.newTags.some((n) => n.id === t.id)) base.unit.newTags.push(t)
    return true
  }

  const byRow = new Map<string, Planned[]>()
  for (const p of planned) {
    for (const id of new Set(p.unit.writes.map((w) => w.id as string))) {
      byRow.set(id, [...(byRow.get(id) ?? []), p])
    }
  }
  const gone = new Set<Planned>()
  for (const [id, group] of byRow) {
    if (group.length < 2) continue
    // The side money leaves goes first: the row takes its summary and its moment first, as a
    // pair takes its out line's.
    const leaves = (p: Planned) => sideOf(parsedOf(p.l, p.l.ref)) === 'from'
    const others = group
      .filter((p) => !seenThroughBridge(p))
      .sort((a, b) => Number(leaves(b)) - Number(leaves(a)))
    const base = others[0] ?? group[0]!
    // Lines adding to or completing other sides of one transfer (the two legs of a transfer Pavel
    // typed, each account's own line) are one unit. Two units on one side come only from Pavel's
    // own choices: those are refused.
    const sides = new Set([sideKey(base)])
    for (const o of others.slice(1)) {
      if (!(plainAdd(o) || completes(o)) || sides.has(sideKey(o))) {
        throw new RowTakenTwiceError(id as UUID, [base.l.ref, o.l.ref].sort(compareText))
      }
      sides.add(sideKey(o))
      if (plainAdd(o)) joinSide(base, o, id as UUID)
      else completeSide(base, o, id as UUID)
      gone.add(o) // joined, or held back: its lines stay staged for the next review
    }
    for (const b of group) {
      if (b === base || !seenThroughBridge(b)) continue
      join(base, b, id as UUID)
      gone.add(b) // joined, or held back: its lines stay staged for the next review
    }
  }
  return planned.filter((p) => !gone.has(p)).map((p) => p.unit)
}
