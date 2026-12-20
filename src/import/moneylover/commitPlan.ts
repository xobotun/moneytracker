// What an Import writes for the MoneyLover lines of the review (docs/plans/2026-12-19-moneylover-
// import-design.md §3.3, §3.5, §8, §10): one commit unit per review line Import takes, in the shape
// the bank's units have (`CommitUnit`, src/import/commitPlan.ts), so `writeCommit`, Undo and the
// decision log take them as they are. It works out no write of its own: each line's outcome
// (`MoneyLoverLineView.outcome`, Task 15's writers through the review) already holds every patch
// and what each line records as written; this module only wraps it into writes and records.
// Pure.
//
// A line's identity (id, key, occurrence, moment) is its keyed line (`MoneyLoverLineView.keys`,
// the head's being `ReviewLine.key`); its `raw` is `rawOf` its staged line, so a later export pairs
// and compares against the reader's own column names (T15 C1).
//
// A leg has at most one claim group (Review Focus 3): two units that claim one leg of one row are
// refused when either is Pavel's choice (`RowTakenTwiceError`), and otherwise the later one is held
// back, its lines left staged for the next review. One unit may claim two legs of one row: both
// sides of a transfer augmented in one build are one outcome (T15's contract).

import type { UUID } from '../../db/uuid'
import type { ImportLine, ImportLineState } from '../../db/types'
import type { ImportLineWrite } from '../../db/repositories/ImportLinesRepository'
import type {
  BulkWrite,
  TransactionUpdateInput,
} from '../../db/repositories/TransactionsRepository'
import { compareText } from '../bridges'
import type { CommitScope } from '../commit'
import { RowTakenTwiceError, type CommitUnit } from '../commitPlan'
import { decisionFor } from '../decisionLog'
import { rawOf } from '../keys'
import type { ReviewSnapshot } from '../reviewSetup'
import type {
  DecisionRecord,
  KeyedLine,
  Review,
  ReviewLine,
  StagedLine,
  WrittenFields,
} from '../types'
import type { MoneyLoverCommit, MoneyLoverLineView, MoneyLoverReplace } from './types'

type Chosen = DecisionRecord['chosen']
type Proposed = DecisionRecord['proposed']['outcome']

/**
 * What the decision log says the app proposed (`DecisionRecord.proposed.outcome`), from the
 * review's `ml.proposed`: a write onto a row of the app is an add, an update of a row a line holds
 * is the line recorded again, a missing line asks with no default.
 */
const PROPOSED: Record<MoneyLoverLineView['proposed'], Proposed> = {
  augment: 'add',
  cover: 'add',
  other_side: 'add',
  update: 'record',
  create: 'create',
  skip: 'ignore',
  missing: 'wait',
  stray: 'delete',
  wait: 'wait',
  seen: 'record',
}

/**
 * The unit each outcome makes, as the Import's result counts it (store contract GAP-17): a write
 * onto a row of the app is an add; a lone leg given its other side, or a transfer made from a send
 * and a receive row, a transfer between Pavel's accounts (`pair`, as the bank counts both); a
 * missing line kept counts as ignored, a row deleted as deleted.
 */
export const ML_UNIT_OUTCOME = {
  augment: 'added',
  cover: 'added',
  update: 'added',
  other_side: 'pair',
  create: 'created',
  create_transfer: 'pair',
  skip: 'ignored',
  missing_delete: 'deleted',
  missing_keep: 'ignored',
  stray: 'deleted',
} as const satisfies Record<string, CommitUnit['outcome']>

const isEmptyPatch = (patch: TransactionUpdateInput) =>
  Object.values(patch).every((v) => v === undefined)
const json = (w: WrittenFields): Record<string, unknown> => ({ ...w })
const isLive = (l: ImportLine) => l.deleted_at_utc === null

/** A recorded line written again: its fields kept, `over` put in, no record of its own unless given. */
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

/** An old line a `replaces` names, live, and the ref of the line that takes its place. */
interface Replaced {
  line: ImportLine
  by: string
}

/** A line taken by its review line: what it writes and records, and the legs and rows it holds. */
interface Planned {
  l: ReviewLine & { ml: MoneyLoverLineView }
  by: Chosen['by']
  unit: CommitUnit
  /** `${transaction}|${account}`: each leg a line of the unit holds by its own decision (§3.3). */
  legs: Set<string>
  /** Every row the unit writes or records a line on. */
  rows: Set<string>
  /**
   * Lines recorded already whose MoneyLover change Pavel ignored (N2): written again with the
   * export's `raw` only, claiming no leg or row; folded into another unit's write of the same line.
   */
  refresh: ImportLineWrite[]
}

/** Two JSON values equal whatever the order of their keys. */
function sameJson(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(norm)
      : v !== null && typeof v === 'object'
        ? Object.fromEntries(
            Object.keys(v as Record<string, unknown>)
              .sort()
              .map((k) => [k, norm((v as Record<string, unknown>)[k])]),
          )
        : v
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b))
}

/**
 * The units of the MoneyLover review lines among `refs` (`mode` 'ignore': Ignore selected records
 * them skipped), the `left` entry of every MoneyLover ref it commits or takes out, and with `scope`
 * 'review' the lines that leave unrecorded. Throws `RowTakenTwiceError` when Pavel's own choices
 * give one leg to two lines.
 *
 * - Import (`mode` 'import') takes a line with an outcome, not folded, not locked and missing
 *   nothing: a folded line or one that waits makes no unit and never leaves (M14, M17: nothing
 *   synced is written for it).
 * - Each outcome's patch is one `update` of its row (none for `{}`), a create's input a `create` on
 *   its id, a missing line's or a stray row's delete a `delete`. Each line is recorded with the
 *   `written` the outcome gives it and one decision record (`decisionFor`): proposed as `ml.proposed`
 *   says, chosen by `ml.by` (always Pavel's with `mode` 'ignore', and for a missing line).
 * - A line that takes over a recorded line's place on its row (its own recorded line, or a line
 *   it replaces, R8) keeps `imported` when that line made the row (Add), so R14 and the bank's
 *   lone-leg search (O4) still read it as the row's maker; any other line on a row is `joined`.
 * - `replaces`: each old line `replaced` by the line its `by` is recorded as, in the same unit.
 *   `group`: those recorded lines written again with their new `written`, with no record of their
 *   own (B2). `forgets` (R8b): carried on the unit for `writeCommit` to tombstone.
 * - A missing row's lines (R14, every one of `line_ids`) are each written again as they are, with
 *   a record whose reason is `ml_missing`, chosen `delete` (their row deleted) or `record` ("Keep
 *   it"), so none of them is asked again.
 * - Ignore never records a line again that is recorded already.
 * - An outcome is committed whole once one line of its review line is among `refs`: its every
 *   line is recorded and leaves staging (both sides of one transfer are one write). Two review
 *   lines carrying one outcome make one unit. A line two units write, or one unit records and
 *   another forgets, is refused (an `Error`): Undo could not tell which to put back.
 * - `bankRows`: the rows the bank's units of the same Import write. A MoneyLover unit that touches
 *   one is held back, its lines left staged: neither planner sees the other's patch (a category
 *   against the bank's amount, a delete against the bank's add), and the next review meets the row
 *   as the bank left it.
 *
 * `left` (as `leftAs` does for the bank, design §9.4): each staged ref the import lines it leaves
 * staging as: its keyed line's id, the recorded line it is seen as, the lines it replaces or
 * forgets; a missing line's or a stray row's ref `[]` (no staged line: no id goes to its host
 * file's `left_lines`, store contract GAP-6). `leaving`, with `scope` 'review' only: the staged
 * lines seen before that are not ticked, unless Pavel ignored one and then unticked it, and those
 * with nothing to write, ticked or not.
 */
export function planMoneyLoverCommit(
  review: Review,
  refs: readonly string[],
  mode: 'import' | 'ignore',
  s: ReviewSnapshot,
  stamp: string,
  scope: CommitScope,
  bankRows: ReadonlySet<string>,
): MoneyLoverCommit {
  const ml = s.moneylover
  const wanted = new Set(refs)
  const staged = new Map<string, StagedLine>((ml?.lines ?? []).map((l) => [l.ref, l]))
  const recorded = new Map<string, ImportLine>(
    (ml?.recorded ?? []).filter(isLive).map((r) => [r.id as string, r]),
  )
  const lines = review.lines.filter(
    (l): l is ReviewLine & { ml: MoneyLoverLineView } => l.ml !== undefined,
  )

  // Every keyed line the review gives, for an outcome whose lines another review line shows too.
  const keyed = new Map<string, KeyedLine>()
  for (const l of lines) {
    for (const [ref, k] of Object.entries(l.ml.keys)) if (!keyed.has(ref)) keyed.set(ref, k)
    if (l.key !== null && !keyed.has(l.key.ref)) keyed.set(l.key.ref, l.key)
  }
  const keyOf = (l: ReviewLine & { ml: MoneyLoverLineView }, ref: string): KeyedLine => {
    const k =
      l.ml.keys[ref] ?? (l.key !== null && l.key.ref === ref ? l.key : undefined) ?? keyed.get(ref)
    if (k === undefined) throw new Error(`MoneyLover line ${ref} has no key in the review`)
    return k
  }
  /** The staged lines a line's unit takes: its own, its outcome's, and those shown as it. */
  const unitRefsOf = (l: ReviewLine & { ml: MoneyLoverLineView }): string[] => {
    const o = mode === 'ignore' ? null : l.ml.outcome
    const own =
      o === null
        ? []
        : o.kind === 'augment' || o.kind === 'update' || o.kind === 'create'
          ? o.refs
          : o.kind === 'cover' || o.kind === 'other_side' || o.kind === 'skip'
            ? [o.ref]
            : []
    return [...new Set([...l.refs, ...own, ...l.merged])]
  }
  const stagedOf = (ref: string): StagedLine => {
    const line = staged.get(ref)
    if (line === undefined) throw new Error(`MoneyLover line ${ref} is not staged`)
    return line
  }
  /** The decision record of a line of `l`: `decisionFor`, its proposed outcome from `ml.proposed`. */
  const decisionOf = (
    l: ReviewLine & { ml: MoneyLoverLineView },
    chosen: Chosen,
    missing = false,
  ): DecisionRecord => {
    const r = decisionFor(l, chosen, stamp)
    return {
      ...r,
      proposed: missing
        ? { ...r.proposed, outcome: 'wait', reason: 'ml_missing' }
        : { ...r.proposed, outcome: PROPOSED[l.ml.proposed] },
    }
  }
  const record = (
    l: ReviewLine & { ml: MoneyLoverLineView },
    ref: string,
    o: {
      state: ImportLineState
      transaction_id: UUID | null
      written: WrittenFields | null
      chosen: Chosen
    },
  ): ImportLineWrite => {
    const k = keyOf(l, ref)
    const line = stagedOf(ref).line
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
      written: o.written === null ? null : json(o.written),
      decision: [decisionOf(l, o.chosen)],
    }
  }
  const writtenFor = (written: Record<string, WrittenFields>, ref: string): WrittenFields => {
    const w = written[ref]
    if (w === undefined) throw new Error(`The outcome of ${ref} gives it nothing it wrote`)
    return w
  }
  /**
   * `joined`, or `imported` when the line takes over the place of a line that made `transaction`
   * (Add): its own recorded line, or a line it replaces (R8: the O4 and R14 readers read it).
   */
  const stateOn = (
    l: ReviewLine & { ml: MoneyLoverLineView },
    ref: string,
    transaction: UUID,
    replaced: readonly Replaced[] = [],
  ): ImportLineState => {
    const own = recorded.get(keyOf(l, ref).id)
    const made = [own, ...replaced.filter((r) => r.by === ref).map((r) => r.line)].some(
      (r) => r !== undefined && r.state === 'imported' && r.transaction_id === transaction,
    )
    return made ? 'imported' : 'joined'
  }
  /**
   * The live old lines a `replaces` names, each with the ref that takes its place; one gone since
   * (a sync) is passed over. Refused: a `by` that is no line of the outcome, an old line named twice,
   * and a skipped line, which R8b forgets instead (a `replaced` line holds a transaction).
   */
  const replacedOf = (
    replaces: readonly MoneyLoverReplace[] | undefined,
    outcomeRefs: readonly string[],
  ): Replaced[] => {
    const named = new Set<string>()
    const out: Replaced[] = []
    for (const r of replaces ?? []) {
      if (!outcomeRefs.includes(r.by)) {
        throw new Error(`Line ${r.line_id} is replaced by ${r.by}, which is no line of its outcome`)
      }
      if (named.has(r.line_id)) throw new Error(`Line ${r.line_id} is replaced twice`)
      named.add(r.line_id)
      const old = recorded.get(r.line_id)
      if (old === undefined) continue
      if (old.state === 'skipped') {
        throw new Error(`The skipped line ${r.line_id} is forgotten, never replaced (R8b)`)
      }
      out.push({ line: old, by: r.by })
    }
    return out
  }
  /** The `group` lines written again with their new `written`, no record of their own (B2). */
  const regrouped = (
    group: readonly { line_id: UUID; written: WrittenFields }[] | undefined,
    taken: ReadonlySet<string>,
  ): ImportLineWrite[] =>
    (group ?? []).flatMap((g) => {
      const row = recorded.get(g.line_id)
      return row === undefined || taken.has(g.line_id)
        ? []
        : [rowWrite(row, { written: json(g.written) })]
    })
  const update = (id: UUID, patch: TransactionUpdateInput): BulkWrite[] =>
    isEmptyPatch(patch) ? [] : [{ op: 'update', id, patch }]
  /**
   * N2: a line recorded already that Pavel ignores keeps the MoneyLover state he ignored: its
   * record written again with the export's `raw` (`rawOf`), its state, row and `written` as they
   * are, no record of its own. So the next review reads that state as seen and offers nothing,
   * until MoneyLover changes the line again. None when the `raw` is the same.
   */
  const refreshed = (
    l: ReviewLine & { ml: MoneyLoverLineView },
    ref: string,
  ): ImportLineWrite[] => {
    const k = l.ml.keys[ref] ?? (l.key !== null && l.key.ref === ref ? l.key : undefined)
    const line = k === undefined ? undefined : recorded.get(k.id)
    if (line === undefined || !staged.has(ref)) return []
    const raw = rawOf(stagedOf(ref).line)
    return sameJson(line.raw, raw) ? [] : [rowWrite(line, { raw })]
  }
  /** The leg a line's own record holds; none for a skipped line (two skipped sides claim nothing). */
  const legOf = (r: ImportLineWrite): string | null => {
    if (r.transaction_id === null) return null
    const leg = (r.written as WrittenFields | null)?.leg ?? r.account_id
    return `${r.transaction_id}|${leg}`
  }

  /**
   * A line's writes and records with the replaced and group lines of its outcome, and what it
   * holds: the legs of its own records (and a cover's other rows), every row it touches.
   */
  const planned = (
    l: ReviewLine & { ml: MoneyLoverLineView },
    by: Chosen['by'],
    own: ImportLineWrite[],
    writes: BulkWrite[],
    outcome: CommitUnit['outcome'],
    more: {
      replaced?: readonly Replaced[]
      group?: { line_id: UUID; written: WrittenFields }[]
      forgets?: UUID
      refresh?: ImportLineWrite[]
    } = {},
  ): Planned => {
    const records = [...own]
    for (const r of more.replaced ?? []) {
      records.push(rowWrite(r.line, { state: 'replaced', replaced_by: keyOf(l, r.by).id }))
    }
    records.push(...regrouped(more.group, new Set(records.map((r) => r.id as string))))
    const legs = new Set<string>()
    const rows = new Set<string>(writes.map((w) => w.id as string))
    for (const r of own) {
      const leg = legOf(r)
      if (leg !== null) legs.add(leg)
      if (r.transaction_id !== null) rows.add(r.transaction_id)
      for (const c of (r.written as WrittenFields | null)?.covers ?? []) {
        legs.add(`${c.transaction_id}|${c.leg}`)
        rows.add(c.transaction_id)
      }
    }
    return {
      l,
      by,
      legs,
      rows,
      refresh: more.refresh ?? [],
      unit: {
        refs: unitRefsOf(l),
        writes,
        records,
        newTags: [],
        ...(more.forgets === undefined ? {} : { forgets: [more.forgets] }),
        outcome,
      },
    }
  }

  function ignoreUnit(l: ReviewLine & { ml: MoneyLoverLineView }): Planned | null {
    // A folded line records nothing (M14, M17); a missing line or a stray row has no line to ignore.
    if (l.ml.fold !== null) return null
    const own = l.refs.filter((r) => staged.has(r))
    if (own.length === 0) return null
    const records = own
      .filter((r) => !recorded.has(keyOf(l, r).id))
      .map((r) =>
        record(l, r, {
          state: 'skipped',
          transaction_id: null,
          written: null,
          chosen: { outcome: 'ignore', transaction_id: null, by: 'pavel' },
        }),
      )
    return planned(l, 'pavel', records, [], ML_UNIT_OUTCOME.skip, {
      refresh: own.flatMap((r) => refreshed(l, r)),
    })
  }

  function importUnit(l: ReviewLine & { ml: MoneyLoverLineView }): Planned | null {
    const o = l.ml.outcome
    if (o === null || l.ml.fold !== null || l.locked || l.missing.length > 0) return null
    const by = l.ml.by
    switch (o.kind) {
      case 'augment':
      case 'update': {
        const replaced = replacedOf(o.replaces, o.refs)
        const outcome = o.kind === 'augment' ? 'add' : 'record'
        const own = o.refs.map((ref) =>
          record(l, ref, {
            state: stateOn(l, ref, o.transaction_id, replaced),
            transaction_id: o.transaction_id,
            written: writtenFor(o.written, ref),
            chosen: { outcome, transaction_id: o.transaction_id, by },
          }),
        )
        return planned(l, by, own, update(o.transaction_id, o.patch), ML_UNIT_OUTCOME[o.kind], {
          replaced,
          group: o.group,
        })
      }
      case 'cover': {
        const head = o.rows[0]
        if (head === undefined) throw new Error(`The cover of ${o.ref} names no row`)
        const replaced = replacedOf(o.replaces, [o.ref])
        const own = [
          record(l, o.ref, {
            state: stateOn(l, o.ref, head.transaction_id, replaced),
            transaction_id: head.transaction_id,
            written: o.written,
            chosen: { outcome: 'add', transaction_id: head.transaction_id, by },
          }),
        ]
        const writes = o.rows.flatMap((r) => update(r.transaction_id, r.patch))
        return planned(l, by, own, writes, ML_UNIT_OUTCOME.cover, { replaced })
      }
      case 'create': {
        const replaced = replacedOf(o.replaces, o.refs)
        const own = o.refs.map((ref) =>
          record(l, ref, {
            state: 'imported',
            transaction_id: o.id,
            written: writtenFor(o.written, ref),
            chosen: { outcome: 'create', transaction_id: o.id, by },
          }),
        )
        const legs = new Set(o.refs.map((ref) => o.written[ref]?.leg ?? keyOf(l, ref).account_id))
        return planned(
          l,
          by,
          own,
          [{ op: 'create', id: o.id, input: o.input }],
          legs.size > 1 ? ML_UNIT_OUTCOME.create_transfer : ML_UNIT_OUTCOME.create,
          { replaced },
        )
      }
      case 'other_side': {
        const own = [
          record(l, o.ref, {
            state: stateOn(l, o.ref, o.transaction_id),
            transaction_id: o.transaction_id,
            written: o.written,
            chosen: { outcome: 'add', transaction_id: o.transaction_id, by },
          }),
        ]
        return planned(l, by, own, update(o.transaction_id, o.patch), ML_UNIT_OUTCOME.other_side)
      }
      case 'skip': {
        const k = keyOf(l, o.ref)
        const own = recorded.has(k.id)
          ? []
          : [
              record(l, o.ref, {
                state: 'skipped',
                transaction_id: null,
                written: null,
                chosen: { outcome: 'ignore', transaction_id: null, by },
              }),
            ]
        // I1: the old line of an R8 change ignored, or (R8b) the lines the forgotten line replaced.
        const replaced = own.length === 0 ? [] : replacedOf(o.replaces, [o.ref])
        return planned(l, by, own, [], ML_UNIT_OUTCOME.skip, {
          replaced,
          forgets: o.forgets,
          refresh: refreshed(l, o.ref),
        })
      }
      case 'missing': {
        // Each line of the row, the head first; one gone since (a sync, another tab) is passed over.
        const lines = [...new Set(o.line_ids)].flatMap((id) => recorded.get(id) ?? [])
        if (lines.length === 0) return null
        const again = lines.map((line) =>
          rowWrite(line, {
            decision: [
              decisionOf(
                l,
                {
                  outcome: o.delete ? 'delete' : 'record',
                  transaction_id: line.transaction_id,
                  by: 'pavel',
                },
                true,
              ),
            ],
          }),
        )
        const rows = [...new Set(lines.flatMap((line) => line.transaction_id ?? []))]
        const writes: BulkWrite[] = o.delete ? rows.map((id) => ({ op: 'delete', id })) : []
        return planned(
          l,
          'pavel',
          again,
          writes,
          o.delete ? ML_UNIT_OUTCOME.missing_delete : ML_UNIT_OUTCOME.missing_keep,
        )
      }
      case 'stray':
        return planned(l, by, [], [{ op: 'delete', id: o.transaction_id }], ML_UNIT_OUTCOME.stray)
    }
  }

  // ---- the units, one per outcome, each leg with one claim group ----
  const taken: Planned[] = []
  const takenRefs = new Set<string>()
  const legOwner = new Map<string, Planned>()
  const rowOwner = new Set<string>()
  for (const l of lines) {
    if (!l.refs.some((r) => wanted.has(r))) continue
    // The same outcome on a second review line (both sides of one transfer) is taken once; an
    // outcome another unit holds some of the lines of is held back.
    if (unitRefsOf(l).some((r) => takenRefs.has(r))) continue
    const p = mode === 'ignore' ? ignoreUnit(l) : importUnit(l)
    if (p === null) continue
    // A row the bank writes in this Import: the line meets it again once the bank has written it.
    if ([...p.rows].some((r) => bankRows.has(r))) continue
    const clash = [...p.legs].find((leg) => legOwner.has(leg))
    if (clash !== undefined) {
      const other = legOwner.get(clash)!
      if (p.by === 'pavel' || other.by === 'pavel') {
        throw new RowTakenTwiceError(
          clash.slice(0, clash.indexOf('|')) as UUID,
          [other.l.ref, p.l.ref].sort(compareText),
        )
      }
      continue // the app's own conflict: the later line stays staged for the next review
    }
    // One row, one unit: a second unit's patch would undo the first's.
    if ([...p.rows].some((r) => rowOwner.has(r))) continue
    taken.push(p)
    for (const r of p.unit.refs) takenRefs.add(r)
    for (const leg of p.legs) legOwner.set(leg, p)
    for (const r of p.rows) rowOwner.add(r)
  }

  // ---- an ignored change remembered (N2): the line's raw, in whichever unit writes the line ----
  const recordsById = new Map<string, { p: Planned; i: number }>()
  for (const p of taken) p.unit.records.forEach((r, i) => recordsById.set(r.id, { p, i }))
  for (const p of taken) {
    for (const r of p.refresh) {
      const at = recordsById.get(r.id)
      if (at === undefined) {
        p.unit.records.push(r)
        recordsById.set(r.id, { p, i: p.unit.records.length - 1 })
      } else {
        at.p.unit.records[at.i] = { ...at.p.unit.records[at.i]!, raw: r.raw }
      }
    }
  }

  // ---- each line written once, never recorded and forgotten in one Import ----
  const writer = new Map<string, Planned>()
  for (const p of taken) {
    for (const r of p.unit.records) {
      const other = writer.get(r.id)
      if (other !== undefined && other !== p) {
        throw new Error(`Line ${r.id} would be written by two units of one Import`)
      }
      writer.set(r.id, p)
    }
  }
  for (const p of taken) {
    const both = (p.unit.forgets ?? []).find((id) => writer.has(id))
    if (both !== undefined) {
      throw new Error(`Line ${both} would be recorded and forgotten in one Import`)
    }
  }

  // ---- the lines that leave unrecorded (Import of the whole review only) ----
  const leaving = new Set<string>()
  if (scope === 'review') {
    for (const l of lines) {
      if (l.ml.fold !== null) continue
      const o = l.ml.outcome
      // A line Pavel chose to ignore and then unticked is neither imported nor ignored: it stays.
      const ignoredByHim = o?.kind === 'skip' && l.ml.by === 'pavel'
      // A seen line with nothing to write leaves ticked or not: a tick could never take it.
      const leaves = l.group === 'seen' && (!l.ticked || o === null) && !ignoredByHim
      const out = leaves
        ? [...l.refs, ...l.merged]
        : l.refs.some((r) => takenRefs.has(r))
          ? l.merged
          : []
      for (const r of out) if (!takenRefs.has(r) && staged.has(r)) leaving.add(r)
    }
  }

  // ---- what each line leaves staging as (`left_lines`) ----
  // Each ref by the line whose unit took it, else the first review line showing it.
  const lineOf = new Map<string, ReviewLine & { ml: MoneyLoverLineView }>()
  for (const p of taken) for (const r of p.unit.refs) if (!lineOf.has(r)) lineOf.set(r, p.l)
  for (const l of lines)
    for (const r of [...l.refs, ...l.merged]) if (!lineOf.has(r)) lineOf.set(r, l)
  const left: Record<string, UUID[]> = {}
  for (const ref of [...takenRefs, ...leaving]) {
    const l = lineOf.get(ref)
    if (!staged.has(ref) || l === undefined) {
      left[ref] = [] // a missing line or a stray row: no staged line, nothing its file left as
      continue
    }
    const o = l.ml.outcome
    const ids: (UUID | undefined)[] = []
    const add = (r: string) => {
      ids.push(l.ml.keys[r]?.id ?? keyed.get(r)?.id)
      if (r === l.ref) ids.push(l.recorded?.id)
    }
    add(ref)
    // A line shown as another (a copy) leaves as that line too.
    if (l.merged.includes(ref)) add(l.ref)
    if (o !== null && (o.kind === 'augment' || o.kind === 'update' || o.kind === 'create')) {
      for (const r of o.replaces ?? []) if (r.by === ref) ids.push(r.line_id)
    }
    if (o?.kind === 'skip' && o.ref === ref) ids.push(o.forgets)
    left[ref] = [...new Set(ids.filter((id): id is UUID => id !== undefined))]
  }

  return { units: taken.map((p) => p.unit), left, leaving: [...leaving] }
}
