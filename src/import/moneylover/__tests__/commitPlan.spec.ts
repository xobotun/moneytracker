import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { CategoryPart, ImportLine, Transaction } from '@/db/types'
import type { ImportLineWrite } from '@/db/repositories/ImportLinesRepository'
import { writeCommit, type CommitScope } from '../../commit'
import type { ReviewSnapshot } from '../../reviewSetup'
import { RowTakenTwiceError, type CommitUnit } from '../../commitPlan'
import { importTransactionId, rawOf } from '../../keys'
import { writtenOf } from '../../reviewPatch'
import type {
  KeyedLine,
  MoneyLoverExtras,
  ParsedLine,
  Review,
  ReviewLine,
  WrittenFields,
} from '../../types'
import { undoImport } from '../../undo'
import type { ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import { closeWorld, newWorld, planned, stage, type World } from '../../__tests__/commitWorld'
import {
  CASH,
  csv,
  csvFile,
  expense,
  FOOD,
  GROCERIES,
  HOUSEHOLD,
  REVOLUT,
  wall,
} from '../../__tests__/reviewFixtures'
import { ML_UNIT_OUTCOME, planMoneyLoverCommit as planWithBank } from '../commitPlan'
import { keyMoneyLover } from '../keys'
import { noteHolds } from '../notes'
import {
  augmentWrite,
  coverWrite,
  createWritten,
  otherSideWrite,
  updateWrite,
  type WriteContext,
  type WriteLine,
} from '../outcomes'
import { missingOutcome, seenOutcome } from '../reimport'
import { partsHold } from '../splits'
import { addInput } from '../transfers'
import type { MoneyLoverLineView, MoneyLoverOutcome, MoneyLoverSnapshot } from '../types'
import { eur, mlFile, mlLine, mlRecorded, mlSnapshot, mlStaged, ML_FILE } from './mlFixtures'

// Task 17: the commit units of the MoneyLover review lines (design §3.3, §3.5, §8, §10). The review
// lines are built by hand in the shape Task 1's types give (Task 16 builds them in the app); their
// keys come from the real keying (`keyMoneyLover`), the end-to-end tests' outcomes from Task 15's
// writers. Every value is made up.

const STAMP = '2026-11-20T10:00:00.000Z'
const ZONE = 'Europe/Berlin'
const CTX: WriteContext = { resolve: (id) => id, feeCategory: null, feePart: null }

/** The planner in an Import with no bank unit, unless `bankRows` names the rows the bank writes. */
const planMoneyLoverCommit = (
  review: Review,
  refs: readonly string[],
  mode: 'import' | 'ignore',
  s: ReviewSnapshot,
  stamp: string,
  scope: CommitScope,
  bankRows: ReadonlySet<string> = new Set(),
) => planWithBank(review, refs, mode, s, stamp, scope, bankRows)

/** A MoneyLover slice of a snapshot. */
function slice(over: Partial<MoneyLoverSnapshot> = {}): MoneyLoverSnapshot {
  return {
    files: [mlFile()],
    lines: [],
    missingChoices: new Map(),
    recorded: [],
    rows: [],
    statementLines: new Map(),
    statementDays: new Map(),
    stagedStatement: new Set(),
    homeZone: ZONE,
    ...over,
  }
}

/** A MoneyLover row's extras: category Meals, no transfer side, no adjustment, `over` put in. */
const extras = (over: Partial<MoneyLoverExtras>): MoneyLoverExtras => ({
  category: 'Meals',
  transfer: null,
  transfer_category: false,
  adjustment: false,
  ...over,
})

interface Item {
  line: ParsedLine
  account: ShortId
}

/** The export's lines staged in `ML_FILE` and keyed against `recorded`, as the review keys them. */
function exportOf(items: readonly Item[], recorded: readonly ImportLine[] = []) {
  const staged = items.map((i) => mlStaged(ML_FILE, i.line))
  const { keyed } = keyMoneyLover(
    items.map((i, n) => ({
      ref: staged[n]!.ref,
      account_id: i.account,
      line: i.line,
      file_order: i.line.position,
    })),
    recorded,
  )
  const s = mlSnapshot({ moneylover: slice({ lines: staged, recorded: [...recorded] }) })
  const ref = (n: number) => staged[n]!.ref
  const key = (n: number) => keyed.get(ref(n))!
  return { staged, keyed, s, ref, key }
}

/** A line recorded by an earlier Import, its id as the keying gives it under `account`. */
function recordedAs(
  line: ParsedLine,
  account: ShortId,
  over: Partial<ImportLine> = {},
): ImportLine {
  const { key } = exportOf([{ line, account }])
  const k = key(0)
  return mlRecorded({
    id: k.id,
    account,
    line_key: k.line_key,
    occurrence: k.occurrence,
    line_at_utc: k.line_at,
    text_match: k.text_match,
    kind: line.kind,
    raw: rawOf(line),
    ...over,
  })
}

/** A MoneyLover review line over `refs`, each keyed (`keys`); Import takes it as it is, ticked. */
function reviewLine(
  refs: string[],
  keyed: ReadonlyMap<string, KeyedLine>,
  view: Partial<MoneyLoverLineView>,
  over: Partial<ReviewLine> = {},
): ReviewLine {
  const keys = Object.fromEntries(
    refs.filter((r) => keyed.has(r)).map((r) => [r, keyed.get(r)!] as const),
  )
  const head = keys[refs[0]!] ?? null
  return {
    ref: refs[0]!,
    refs,
    merged: [],
    group: 'adds',
    reason: null,
    missing: [],
    highlight: false,
    why: '',
    default_text: null,
    choices: [],
    preselected: null,
    candidates: [],
    locked: false,
    ticked: true,
    bridged: false,
    account_id: head?.account_id ?? null,
    key: head,
    proposal: null,
    preview: null,
    guess: null,
    recorded: null,
    transaction_deleted: false,
    ml: {
      account: 'Wallet',
      mode: 'augment',
      missing_line: null,
      fold: null,
      compare: [],
      offers: [],
      waits_on: [],
      outcome: null,
      proposed: view.outcome?.kind ?? 'wait',
      by: 'app',
      keys,
      ...view,
    },
    ...over,
  }
}

function reviewOf(lines: ReviewLine[]): Review {
  return {
    lines,
    counts: { waits: 0, new: 0, pair: 0, completes: 0, adds: 0, seen: 0, dropped: 0 },
    prompts: [],
    before: [],
    new_tags: [],
  }
}

/** The record a unit writes for line `k`. */
const recordOf = (u: CommitUnit, id: UUID) => u.records.find((r) => r.id === id)!

/** A recorded line as the table holds it once `write` is recorded over it (its log appended). */
const logged = (line: ImportLine, write: ImportLineWrite): ImportLine => ({
  ...line,
  decision: { records: [...(line.decision?.records ?? []), ...write.decision] },
})

const lunch = mlLine({ position: 1, text: 'Lunch', amount: eur(-1250) })
const bread = mlLine({
  position: 2,
  text: 'Bread',
  amount: eur(-3010),
  ml: extras({ category: 'Groceries' }),
})
const soap = mlLine({
  position: 3,
  text: 'Soap',
  amount: eur(-1520),
  ml: extras({ category: 'Household' }),
})
const row = expense(-1250, '2026-11-10 13:00:00')

describe('Task 17 decision table', () => {
  it('MLOVER-06.1 an augment whose patch is empty writes nothing and records each line joined on the row, with its written', () => {
    const e = exportOf([{ line: lunch, account: REVOLUT }])
    const written: WrittenFields = { leg: REVOLUT }
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(0)],
      patch: {},
      written: { [e.ref(0)]: written },
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(plan.units).toHaveLength(1)
    const [u] = plan.units
    expect(u!.writes).toEqual([])
    expect(u!.outcome).toBe('added')
    expect(u!.refs).toEqual([e.ref(0)])
    expect(u!.records).toHaveLength(1)
    const r = u!.records[0]!
    expect(r).toMatchObject({
      id: e.key(0).id,
      source: 'moneylover-csv',
      account_id: REVOLUT,
      line_key: e.key(0).line_key,
      occurrence: 1,
      line_at_utc: new Date('2026-11-10T12:00:00.000Z'),
      state: 'joined',
      replaced_by: null,
      transaction_id: row.id,
      text_match: e.key(0).text_match,
      kind: lunch.kind,
      raw: rawOf(lunch),
      written: { leg: REVOLUT },
    })
    expect(r.decision).toHaveLength(1)
    expect(r.decision[0]!.at).toBe(STAMP)
    expect(r.decision[0]!.proposed.outcome).toBe('add')
    expect(r.decision[0]!.chosen).toEqual({ outcome: 'add', transaction_id: row.id, by: 'app' })
    expect(plan.left).toEqual({ [e.ref(0)]: [e.key(0).id] })
    expect(plan.leaving).toEqual([])
  })

  it('MLOVER-06.1 an augment with a patch is one update, each line joined with its written', () => {
    const e = exportOf([{ line: lunch, account: REVOLUT }])
    const written: WrittenFields = { leg: REVOLUT, description__user: 'Lunch' }
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(0)],
      patch: { description__user: 'Lunch' },
      written: { [e.ref(0)]: written },
    }
    // A pick of Pavel's: the app proposed nothing (it waited), he chose.
    const line = reviewLine([e.ref(0)], e.keyed, { outcome, proposed: 'wait', by: 'pavel' })
    const plan = planMoneyLoverCommit(reviewOf([line]), [e.ref(0)], 'import', e.s, STAMP, 'review')
    const [u] = plan.units
    expect(u!.writes).toEqual([{ op: 'update', id: row.id, patch: { description__user: 'Lunch' } }])
    expect(u!.records).toHaveLength(1)
    expect(u!.records[0]).toMatchObject({ state: 'joined', transaction_id: row.id, written })
    expect(u!.records[0]!.decision[0]!.proposed.outcome).toBe('wait')
    expect(u!.records[0]!.decision[0]!.chosen.by).toBe('pavel')
  })

  it('MLOVER-05.1 an augment of a split records every member joined in the same unit', () => {
    const e = exportOf([
      { line: bread, account: REVOLUT },
      { line: soap, account: REVOLUT },
    ])
    const split = expense(-4530, '2026-11-10 18:00:00')
    const parts: CategoryPart[] = [
      { category_id: GROCERIES, amount__from: eur(3010), amount__to: eur(3010) },
      { category_id: HOUSEHOLD, amount__from: eur(1520), amount__to: eur(1520) },
    ]
    const w: WrittenFields = { leg: REVOLUT, description__user: 'Bread; Soap', categories: parts }
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: split.id,
      leg: REVOLUT,
      refs: [e.ref(0), e.ref(1)],
      patch: { description__user: 'Bread; Soap', categories: parts },
      written: { [e.ref(0)]: w, [e.ref(1)]: w },
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0), e.ref(1)], e.keyed, { outcome })]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(plan.units).toHaveLength(1)
    const [u] = plan.units
    expect(u!.refs).toEqual([e.ref(0), e.ref(1)])
    expect(u!.writes).toEqual([{ op: 'update', id: split.id, patch: outcome.patch }])
    expect(u!.records.map((r) => [r.id, r.state, r.transaction_id, r.raw])).toEqual([
      [e.key(0).id, 'joined', split.id, rawOf(bread)],
      [e.key(1).id, 'joined', split.id, rawOf(soap)],
    ])
    expect(u!.records.every((r) => r.written !== null && r.written['description__user'])).toBe(true)
    expect(plan.left).toEqual({ [e.ref(0)]: [e.key(0).id], [e.ref(1)]: [e.key(1).id] })
  })

  it('MLOVER-05.4 a cover updates each row with a patch and records one line joined on the head, with its covers as given', () => {
    const taxi = mlLine({ position: 1, text: 'Taxi', amount: eur(-3000) })
    const e = exportOf([{ line: taxi, account: REVOLUT }])
    const first = expense(-1800, '2026-11-10 08:00:00')
    const second = expense(-1200, '2026-11-10 08:30:00', { description__user: 'Taxi' })
    const written: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Taxi',
      covers: [{ transaction_id: second.id, leg: REVOLUT, written: { description__user: 'Taxi' } }],
    }
    const outcome: MoneyLoverOutcome = {
      kind: 'cover',
      ref: e.ref(0),
      rows: [
        { transaction_id: first.id, leg: REVOLUT, patch: { description__user: 'Taxi' } },
        { transaction_id: second.id, leg: REVOLUT, patch: {} },
      ],
      written,
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.writes).toEqual([
      { op: 'update', id: first.id, patch: { description__user: 'Taxi' } },
    ])
    expect(u!.records).toHaveLength(1)
    expect(u!.records[0]).toMatchObject({
      id: e.key(0).id,
      state: 'joined',
      transaction_id: first.id,
      written: { ...written },
      raw: rawOf(taxi),
    })
    expect(u!.outcome).toBe('added')
  })

  it('MLOVER-07.3 a create makes its row on its id and records each line imported on it', () => {
    const market = mlLine({ position: 1, text: 'Market', amount: eur(-960) })
    const e = exportOf([{ line: market, account: CASH }])
    const input = addInput(market, CASH, GROCERIES, ZONE)
    const id = importTransactionId([e.key(0)])
    const written = createWritten(input, [{ ref: e.ref(0), leg: CASH }])
    const outcome: MoneyLoverOutcome = { kind: 'create', refs: [e.ref(0)], id, input, written }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome }, { group: 'new' })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.writes).toEqual([{ op: 'create', id, input }])
    expect(u!.outcome).toBe('created')
    expect(u!.records).toHaveLength(1)
    expect(u!.records[0]).toMatchObject({
      id: e.key(0).id,
      account_id: CASH,
      state: 'imported',
      transaction_id: id,
      raw: rawOf(market),
    })
    expect(u!.records[0]!.written).toEqual({ ...written[e.ref(0)] })
    expect(u!.records[0]!.decision[0]!.chosen).toEqual({
      outcome: 'create',
      transaction_id: id,
      by: 'app',
    })
  })

  it('MLOVER-07.4 a lone leg given its other side is one update, the line joined, counted as a transfer made', () => {
    const received = mlLine({
      position: 1,
      text: 'Received from Card',
      amount: eur(10000),
      ml: extras({ transfer: 'receive' }),
    })
    const e = exportOf([{ line: received, account: CASH }])
    const atm = expense(-10000, '2026-11-10 09:00:00', { categories: [] })
    const { patch, written } = otherSideWrite(atm, received, CASH)
    const outcome: MoneyLoverOutcome = {
      kind: 'other_side',
      ref: e.ref(0),
      transaction_id: atm.id,
      patch,
      written,
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.writes).toEqual([{ op: 'update', id: atm.id, patch }])
    expect(u!.records).toHaveLength(1)
    expect(u!.records[0]).toMatchObject({
      state: 'joined',
      transaction_id: atm.id,
      written: { leg: CASH },
      raw: rawOf(received),
    })
    expect(u!.outcome).toBe('pair')
  })

  it('MLOVER-06.4 an update with a group records the staged lines with their new raw and written, and each group line again with its new written and no record of its own', () => {
    const was = mlLine({ ...bread, raw: undefined, text: 'Bread' })
    const parts: CategoryPart[] = [
      { category_id: GROCERIES, amount__from: eur(3010), amount__to: eur(3010) },
      { category_id: HOUSEHOLD, amount__from: eur(1520), amount__to: eur(1520) },
    ]
    const before: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Bread; Soap',
      categories: parts,
    }
    const split = expense(-4530, '2026-11-10 18:00:00', {
      description__user: 'Bread; Soap',
      categories: parts,
    })
    const aRec = recordedAs(was, REVOLUT, {
      state: 'joined',
      transaction_id: split.id,
      written: { ...before },
    })
    const bRec = recordedAs(soap, REVOLUT, {
      state: 'joined',
      transaction_id: split.id,
      written: { ...before },
    })
    const rye = mlLine({ ...bread, raw: undefined, text: 'Rye bread' })
    const e = exportOf([{ line: rye, account: REVOLUT }], [aRec, bRec])
    expect(e.key(0).id).toBe(aRec.id)
    const after: WrittenFields = { ...before, description__user: 'Rye bread; Soap' }
    const outcome: MoneyLoverOutcome = {
      kind: 'update',
      refs: [e.ref(0)],
      transaction_id: split.id,
      patch: { description__user: 'Rye bread; Soap' },
      written: { [e.ref(0)]: after },
      group: [{ line_id: bRec.id, written: after }],
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome }, { recorded: aRec })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(plan.units).toHaveLength(1)
    const [u] = plan.units
    expect(u!.writes).toEqual([
      { op: 'update', id: split.id, patch: { description__user: 'Rye bread; Soap' } },
    ])
    expect(u!.outcome).toBe('added')
    const a = recordOf(u!, aRec.id)
    expect(a).toMatchObject({ state: 'joined', raw: rawOf(rye), written: { ...after } })
    expect(a.decision).toHaveLength(1)
    expect(a.decision[0]!.chosen.outcome).toBe('record')
    const b = recordOf(u!, bRec.id)
    const { created_at_utc: _c, updated_at_utc: _u, deleted_at_utc: _d, ...bFields } = bRec
    expect(b).toEqual({ ...bFields, written: { ...after }, decision: [] })
  })

  it('MLOVER-06.4 an augment with a group writes the kept lines again with their new written, no record of their own', () => {
    const e = exportOf([{ line: bread, account: REVOLUT }])
    const kept = recordedAs(soap, REVOLUT, { state: 'joined', transaction_id: row.id })
    const s = mlSnapshot({ moneylover: slice({ lines: e.staged, recorded: [kept] }) })
    const w: WrittenFields = { leg: REVOLUT, description__user: 'Bread; Soap' }
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(0)],
      patch: { description__user: 'Bread; Soap' },
      written: { [e.ref(0)]: w },
      group: [{ line_id: kept.id, written: w }],
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome })]),
      [e.ref(0)],
      'import',
      s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.records.map((r) => r.id)).toEqual([e.key(0).id, kept.id])
    expect(recordOf(u!, kept.id)).toMatchObject({
      state: 'joined',
      written: { ...w },
      raw: kept.raw,
      decision: [],
    })
  })

  it('MLOVER-03.5 an update that replaces a line records the old one replaced by the new one in the same unit, and the new one stays imported on the row its Add made', () => {
    const old = mlLine({ position: 1, text: 'Lunch', amount: eur(-1240), date: '2026-11-04' })
    const made = expense(-1240, '2026-11-04 12:00:00', { account_id__from: CASH })
    const oldRec = recordedAs(old, CASH, {
      state: 'imported',
      transaction_id: made.id,
      written: { leg: CASH, amount__from: eur(1240), amount__to: eur(1240) },
    })
    const edited = mlLine({ position: 1, text: 'Lunch', amount: eur(-1420), date: '2026-11-04' })
    const e = exportOf([{ line: edited, account: CASH }], [oldRec])
    expect(e.key(0).id).not.toBe(oldRec.id)
    const written: WrittenFields = { leg: CASH, amount__from: eur(1420), amount__to: eur(1420) }
    const outcome: MoneyLoverOutcome = {
      kind: 'update',
      refs: [e.ref(0)],
      transaction_id: made.id,
      patch: { amount__from: eur(1420), amount__to: eur(1420) },
      written: { [e.ref(0)]: written },
      group: [],
      replaces: [{ line_id: oldRec.id, by: e.ref(0) }],
    }
    const line = reviewLine([e.ref(0)], e.keyed, { outcome, proposed: 'wait', by: 'pavel' })
    const plan = planMoneyLoverCommit(reviewOf([line]), [e.ref(0)], 'import', e.s, STAMP, 'review')
    expect(plan.units).toHaveLength(1)
    const [u] = plan.units
    expect(recordOf(u!, e.key(0).id)).toMatchObject({
      state: 'imported',
      transaction_id: made.id,
      replaced_by: null,
      raw: rawOf(edited),
    })
    const was = recordOf(u!, oldRec.id)
    expect(was).toMatchObject({
      state: 'replaced',
      replaced_by: e.key(0).id,
      transaction_id: made.id,
      raw: oldRec.raw,
      decision: [],
    })
    expect(plan.left[e.ref(0)]).toEqual([e.key(0).id, oldRec.id])
  })

  it('MLOVER-03.5 an augment that replaces a line it augmented records the old one replaced and the new one joined', () => {
    const old = mlLine({ position: 1, text: 'Lunch', amount: eur(-1240) })
    const oldRec = recordedAs(old, REVOLUT, {
      state: 'joined',
      transaction_id: row.id,
      written: { leg: REVOLUT, description__user: 'Lunch' },
    })
    const e = exportOf([{ line: lunch, account: REVOLUT }], [oldRec])
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(0)],
      patch: {},
      written: { [e.ref(0)]: { leg: REVOLUT, description__user: 'Lunch' } },
      replaces: [{ line_id: oldRec.id, by: e.ref(0) }],
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.writes).toEqual([])
    expect(recordOf(u!, e.key(0).id).state).toBe('joined')
    expect(recordOf(u!, oldRec.id)).toMatchObject({
      state: 'replaced',
      replaced_by: e.key(0).id,
      transaction_id: row.id,
    })
  })

  it('MLOVER-03.8 a skip that forgets the old line writes nothing, records the new one skipped and forgets the old one', () => {
    const was = mlLine({ position: 1, text: 'Snack', amount: eur(-900), date: '2026-11-12' })
    const oldRec = recordedAs(was, CASH, { state: 'skipped', transaction_id: null })
    const now = mlLine({ position: 1, text: 'Snack', amount: eur(-950), date: '2026-11-12' })
    const e = exportOf([{ line: now, account: CASH }], [oldRec])
    const outcome: MoneyLoverOutcome = { kind: 'skip', ref: e.ref(0), forgets: oldRec.id }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome }, { group: 'seen' })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.writes).toEqual([])
    expect(u!.forgets).toEqual([oldRec.id])
    expect(u!.records).toHaveLength(1)
    expect(u!.records[0]).toMatchObject({
      id: e.key(0).id,
      state: 'skipped',
      transaction_id: null,
      raw: rawOf(now),
    })
    expect(u!.outcome).toBe('ignored')
    expect(plan.left[e.ref(0)]).toEqual([e.key(0).id, oldRec.id])
  })

  it('MLOVER-03.5 a skip that replaces the old line of a row an Add made records the new one skipped and the old one replaced by it, its row untouched', () => {
    const was = mlLine({ position: 1, text: 'Bus', amount: eur(-240), date: '2026-11-04' })
    const row = expense(-240, '2026-11-04 12:00:00', {
      account_id__from: CASH,
      transaction_at_source: 'date',
    })
    const oldRec = recordedAs(was, CASH, { state: 'imported', transaction_id: row.id })
    const now = mlLine({ position: 1, text: 'Bus', amount: eur(-280), date: '2026-11-04' })
    const e = exportOf([{ line: now, account: CASH }], [oldRec])
    const outcome: MoneyLoverOutcome = {
      kind: 'skip',
      ref: e.ref(0),
      replaces: [{ line_id: oldRec.id, by: e.ref(0) }],
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome, by: 'pavel' }, { group: 'seen' })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.writes).toEqual([])
    expect(u!.forgets).toBeUndefined()
    expect(recordOf(u!, e.key(0).id)).toMatchObject({ state: 'skipped', transaction_id: null })
    expect(recordOf(u!, oldRec.id)).toMatchObject({
      state: 'replaced',
      replaced_by: e.key(0).id,
      transaction_id: row.id,
    })
    expect(plan.left[e.ref(0)]).toEqual([e.key(0).id])
  })

  it('MLOVER-08.1 a skip writes nothing and records the line skipped, with no transaction', () => {
    const adjust = mlLine({
      position: 1,
      text: 'Adjust Balance',
      amount: eur(320),
      ml: extras({ adjustment: true }),
    })
    const e = exportOf([{ line: adjust, account: CASH }])
    const outcome: MoneyLoverOutcome = { kind: 'skip', ref: e.ref(0) }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0)], e.keyed, { outcome }, { group: 'new' })]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.writes).toEqual([])
    expect(u!.forgets).toBeUndefined()
    expect(u!.records[0]).toMatchObject({
      state: 'skipped',
      transaction_id: null,
      written: null,
      raw: rawOf(adjust),
    })
    expect(u!.records[0]!.decision[0]!.proposed.outcome).toBe('ignore')
    expect(u!.records[0]!.decision[0]!.chosen).toEqual({
      outcome: 'ignore',
      transaction_id: null,
      by: 'app',
    })
    // Skipped by an earlier Import: never recorded again, it only leaves the review.
    const before = recordedAs(adjust, CASH, { state: 'skipped', transaction_id: null })
    const again = exportOf([{ line: adjust, account: CASH }], [before])
    const second = planMoneyLoverCommit(
      reviewOf([
        reviewLine([again.ref(0)], again.keyed, {
          outcome: { kind: 'skip', ref: again.ref(0) },
        }),
      ]),
      [again.ref(0)],
      'import',
      again.s,
      STAMP,
      'review',
    )
    expect(second.units.map((x) => [x.refs, x.records])).toEqual([[[again.ref(0)], []]])
    expect(second.left).toEqual({ [again.ref(0)]: [before.id] })
  })

  /** A recorded Add line missing from the export, and its review line under the export. */
  function missing(remove: boolean) {
    const market = mlLine({ position: 4, text: 'Market', amount: eur(-800), date: '2026-11-08' })
    const made = expense(-800, '2026-11-08 12:00:00', { account_id__from: CASH })
    const line = recordedAs(market, CASH, {
      state: 'imported',
      transaction_id: made.id,
      written: { leg: CASH, description__user: 'Market' },
    })
    const s = mlSnapshot({ moneylover: slice({ recorded: [line] }) })
    const ref = `${ML_FILE}:missing-${line.id}`
    const outcome: MoneyLoverOutcome = { kind: 'missing', line_ids: [line.id], delete: remove }
    const review = reviewOf([
      reviewLine(
        [ref],
        new Map(),
        // The record says what Task 13 reads whatever the review line says: no default was
        // proposed, the reason is `ml_missing`, the choice is Pavel's.
        { outcome, missing_line: line.id, mode: 'add', proposed: 'missing', by: 'app' },
        { group: 'waits', reason: null, recorded: line, account_id: CASH },
      ),
    ])
    return {
      line,
      made,
      ref,
      plan: planMoneyLoverCommit(review, [ref], 'import', s, STAMP, 'review'),
    }
  }

  it('MLOVER-03.4 a missing line deleted deletes its row and is recorded again with a record chosen delete', () => {
    const { line, made, ref, plan } = missing(true)
    const [u] = plan.units
    expect(u!.refs).toEqual([ref])
    expect(u!.writes).toEqual([{ op: 'delete', id: made.id }])
    expect(u!.outcome).toBe('deleted')
    const {
      created_at_utc: _c,
      updated_at_utc: _u,
      deleted_at_utc: _d,
      decision: _l,
      ...fields
    } = line
    const again = recordOf(u!, line.id)
    expect(again).toMatchObject(fields)
    expect(again.decision).toHaveLength(1)
    expect(again.decision[0]!.proposed).toMatchObject({ outcome: 'wait', reason: 'ml_missing' })
    expect(again.decision[0]!.chosen).toEqual({
      outcome: 'delete',
      transaction_id: made.id,
      by: 'pavel',
    })
    expect(plan.left).toEqual({ [ref]: [] })
    expect(plan.leaving).toEqual([])
    // Task 13 reads the record: the row is back in MoneyLover later, so it comes in again.
    const market = mlLine({ position: 4, text: 'Market', amount: eur(-800), date: '2026-11-08' })
    expect(seenOutcome(market, logged(line, again), null, (id) => id, null, false)).toEqual({
      kind: 'readded',
    })
  })

  it('MLOVER-03.4 a missing line kept writes nothing and is recorded again, proposed wait for ml_missing, chosen record by Pavel', () => {
    const { line, made, plan } = missing(false)
    const [u] = plan.units
    expect(u!.writes).toEqual([])
    expect(u!.outcome).toBe('ignored')
    const again = recordOf(u!, line.id)
    expect(again).toMatchObject({ state: 'imported', transaction_id: made.id, raw: line.raw })
    expect(again.decision[0]!.proposed).toMatchObject({ outcome: 'wait', reason: 'ml_missing' })
    expect(again.decision[0]!.chosen).toEqual({
      outcome: 'record',
      transaction_id: made.id,
      by: 'pavel',
    })
    // Task 13 reads the record: Keep it is not asked again.
    expect(missingOutcome(line, made, [], [], false)).toEqual({ kind: 'ask' })
    expect(missingOutcome(logged(line, again), made, [], [], false)).toEqual({ kind: 'kept' })
  })

  it('MLOVER-07.1 a folded or a waiting line among the refs makes no unit and never leaves', () => {
    const later = mlLine({ position: 2, text: 'Dinner', amount: eur(-2200), date: '2026-11-14' })
    const tea = mlLine({ position: 3, text: 'Tea', amount: eur(-450), date: '2026-11-14' })
    const e = exportOf([
      { line: lunch, account: REVOLUT },
      { line: later, account: REVOLUT },
      { line: tea, account: REVOLUT },
    ])
    // A folded line, one that waits with no outcome, and one that waits on its category question
    // with an outcome, each ticked as if Pavel had ticked it.
    const outcome = (n: number): MoneyLoverOutcome => ({
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(n)],
      patch: { description__user: 'x' },
      written: { [e.ref(n)]: { leg: REVOLUT } },
    })
    const review = reviewOf([
      reviewLine(
        [e.ref(0)],
        e.keyed,
        { fold: 'waits_for_statement', outcome: outcome(0) },
        { group: 'waits', reason: 'ml_folded' },
      ),
      reviewLine(
        [e.ref(1)],
        e.keyed,
        { outcome: null },
        { group: 'waits', reason: 'ml_unmatched', missing: ['ml_category'] },
      ),
      reviewLine(
        [e.ref(2)],
        e.keyed,
        { outcome: outcome(2) },
        { group: 'waits', reason: 'ml_group', missing: ['ml_category'] },
      ),
    ])
    const all = [e.ref(0), e.ref(1), e.ref(2)]
    for (const mode of ['import', 'ignore'] as const) {
      const plan = planMoneyLoverCommit(
        review,
        all,
        mode,
        e.s,
        STAMP,
        mode === 'import' ? 'review' : 'ignored',
      )
      expect(plan.units.filter((u) => u.refs.includes(e.ref(0)))).toEqual([])
      expect(plan.leaving).toEqual([])
    }
    const plan = planMoneyLoverCommit(review, all, 'import', e.s, STAMP, 'review')
    expect(plan).toEqual({ units: [], left: {}, leaving: [] })
  })

  it('MLOVER-02.3 Ignore selected over an augment writes nothing and records the line skipped, a line recorded already never again', () => {
    const seenRec = recordedAs(bread, REVOLUT, { state: 'joined', transaction_id: row.id })
    const e = exportOf(
      [
        { line: lunch, account: REVOLUT },
        { line: bread, account: REVOLUT },
      ],
      [seenRec],
    )
    const augment: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(0)],
      patch: { description__user: 'Lunch' },
      written: { [e.ref(0)]: { leg: REVOLUT, description__user: 'Lunch' } },
    }
    const review = reviewOf([
      reviewLine([e.ref(0)], e.keyed, { outcome: augment }),
      reviewLine(
        [e.ref(1)],
        e.keyed,
        { outcome: null, proposed: 'seen' },
        { group: 'seen', recorded: seenRec },
      ),
    ])
    const plan = planMoneyLoverCommit(review, [e.ref(0), e.ref(1)], 'ignore', e.s, STAMP, 'ignored')
    expect(plan.units).toHaveLength(2)
    const [u, seen] = plan.units
    expect(u!.writes).toEqual([])
    expect(u!.outcome).toBe('ignored')
    expect(u!.records).toHaveLength(1)
    expect(u!.records[0]).toMatchObject({
      id: e.key(0).id,
      state: 'skipped',
      transaction_id: null,
      written: null,
      raw: rawOf(lunch),
    })
    expect(u!.records[0]!.decision[0]!.chosen).toEqual({
      outcome: 'ignore',
      transaction_id: null,
      by: 'pavel',
    })
    expect(seen!.records).toEqual([])
    expect(plan.leaving).toEqual([])
    expect(plan.left).toEqual({ [e.ref(0)]: [e.key(0).id], [e.ref(1)]: [seenRec.id] })
  })

  it('MLOVER-04.4 two lines Pavel picked onto one leg are refused, naming both', () => {
    const other = mlLine({ position: 2, text: 'Lunch with Ann', amount: eur(-1250) })
    const e = exportOf([
      { line: lunch, account: REVOLUT },
      { line: other, account: REVOLUT },
    ])
    const onto = (n: number): MoneyLoverOutcome => ({
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(n)],
      patch: {},
      written: { [e.ref(n)]: { leg: REVOLUT } },
    })
    const lines = (byFirst: 'app' | 'pavel') =>
      reviewOf([
        reviewLine([e.ref(0)], e.keyed, { outcome: onto(0), by: byFirst }),
        reviewLine([e.ref(1)], e.keyed, { outcome: onto(1), proposed: 'wait', by: 'pavel' }),
      ])
    for (const by of ['pavel', 'app'] as const) {
      const plan = () =>
        planMoneyLoverCommit(lines(by), [e.ref(0), e.ref(1)], 'import', e.s, STAMP, 'review')
      expect(plan).toThrow(RowTakenTwiceError)
      expect(plan).toThrow(
        expect.objectContaining({
          refs: [e.ref(0), e.ref(1)].sort(),
          transactionId: row.id,
        }) as unknown as Error,
      )
    }
  })

  it('MLOVER-03.3 a seen line not ticked leaves with an Import of the whole review, its left entry naming its recorded line', () => {
    const seenRec = recordedAs(lunch, REVOLUT, { state: 'joined', transaction_id: row.id })
    const e = exportOf([{ line: lunch, account: REVOLUT }], [seenRec])
    const review = reviewOf([
      reviewLine(
        [e.ref(0)],
        e.keyed,
        { outcome: null, proposed: 'seen' },
        { group: 'seen', ticked: false, recorded: seenRec },
      ),
    ])
    const plan = planMoneyLoverCommit(review, [], 'import', e.s, STAMP, 'review')
    expect(plan.units).toEqual([])
    expect(plan.leaving).toEqual([e.ref(0)])
    expect(plan.left).toEqual({ [e.ref(0)]: [seenRec.id] })
    // Save now and Ignore selected take no other line out of the review.
    expect(planMoneyLoverCommit(review, [], 'import', e.s, STAMP, 'lines').leaving).toEqual([])
    // Ticked, it has nothing to write all the same: it leaves too, never staying staged for good.
    const ticked = reviewOf([{ ...review.lines[0]!, ticked: true }])
    const plan2 = planMoneyLoverCommit(ticked, [e.ref(0)], 'import', e.s, STAMP, 'review')
    expect(plan2.units).toEqual([])
    expect(plan2.leaving).toEqual([e.ref(0)])
  })
})

describe('Task 17: the routes from earlier reviews', () => {
  it('MLOVER-04.4 two lines the app put on one leg: the later one stays staged, nothing refused', () => {
    const other = mlLine({ position: 2, text: 'Lunch with Ann', amount: eur(-1250) })
    const e = exportOf([
      { line: lunch, account: REVOLUT },
      { line: other, account: REVOLUT },
    ])
    const onto = (n: number): MoneyLoverOutcome => ({
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(n)],
      patch: { description__user: `note ${n}` },
      written: { [e.ref(n)]: { leg: REVOLUT } },
    })
    const plan = planMoneyLoverCommit(
      reviewOf([
        reviewLine([e.ref(0)], e.keyed, { outcome: onto(0) }),
        reviewLine([e.ref(1)], e.keyed, { outcome: onto(1) }),
      ]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(plan.units.map((u) => u.refs)).toEqual([[e.ref(0)]])
    expect(Object.keys(plan.left)).toEqual([e.ref(0)])
  })

  it('MLOVER-04.4 two outcomes on two legs of one row: one row, one unit, the later one stays staged', () => {
    const send = mlLine({ position: 1, text: 'Rent', amount: eur(-5000) })
    const receive = mlLine({ position: 2, text: 'Rent share', amount: eur(5000), product: 'Purse' })
    const e = exportOf([
      { line: send, account: REVOLUT },
      { line: receive, account: CASH },
    ])
    const transfer = expense(-5000, '2026-11-10 09:00:00', { account_id__to: CASH })
    const side = (n: number, leg: ShortId): MoneyLoverOutcome => ({
      kind: 'augment',
      transaction_id: transfer.id,
      leg,
      refs: [e.ref(n)],
      patch: { description__user: n === 0 ? 'Rent' : 'Rent share' },
      written: { [e.ref(n)]: { leg } },
    })
    const plan = planMoneyLoverCommit(
      reviewOf([
        reviewLine([e.ref(0)], e.keyed, { outcome: side(0, REVOLUT) }),
        reviewLine([e.ref(1)], e.keyed, { outcome: side(1, CASH), by: 'pavel' }),
      ]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(plan.units.map((u) => u.refs)).toEqual([[e.ref(0)]])
  })

  it('MLOVER-04.4 a cover holds every row it covers: a line Pavel picked onto a covered row is refused', () => {
    const taxi = mlLine({ position: 1, text: 'Taxi', amount: eur(-3000) })
    const ride = mlLine({ position: 2, text: 'Ride', amount: eur(-1200) })
    const e = exportOf([
      { line: taxi, account: REVOLUT },
      { line: ride, account: REVOLUT },
    ])
    const first = expense(-1800, '2026-11-10 08:00:00')
    const second = expense(-1200, '2026-11-10 08:30:00')
    const cover: MoneyLoverOutcome = {
      kind: 'cover',
      ref: e.ref(0),
      rows: [
        { transaction_id: first.id, leg: REVOLUT, patch: { description__user: 'Taxi' } },
        { transaction_id: second.id, leg: REVOLUT, patch: { description__user: 'Taxi' } },
      ],
      written: {
        leg: REVOLUT,
        description__user: 'Taxi',
        covers: [
          { transaction_id: second.id, leg: REVOLUT, written: { description__user: 'Taxi' } },
        ],
      },
    }
    const pick: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: second.id,
      leg: REVOLUT,
      refs: [e.ref(1)],
      patch: {},
      written: { [e.ref(1)]: { leg: REVOLUT } },
    }
    expect(() =>
      planMoneyLoverCommit(
        reviewOf([
          reviewLine([e.ref(0)], e.keyed, { outcome: cover }),
          reviewLine([e.ref(1)], e.keyed, { outcome: pick, proposed: 'wait', by: 'pavel' }),
        ]),
        [e.ref(0), e.ref(1)],
        'import',
        e.s,
        STAMP,
        'review',
      ),
    ).toThrow(
      expect.objectContaining({
        refs: [e.ref(0), e.ref(1)].sort(),
        transactionId: second.id,
      }) as unknown as Error,
    )
  })

  it("MLOVER-03.3 a seen line of an older export, the earlier form of a line replaced since, leaves as that line's id too", () => {
    const old = mlLine({ position: 1, text: 'Lunch', amount: eur(-1240) })
    const replaced = recordedAs(old, REVOLUT, {
      state: 'replaced',
      replaced_by: asUuid('0194b000-0000-7000-8000-000000000099'),
      transaction_id: row.id,
    })
    const e = exportOf([{ line: old, account: REVOLUT }], [replaced])
    expect(e.key(0).id).not.toBe(replaced.id)
    const review = reviewOf([
      reviewLine(
        [e.ref(0)],
        e.keyed,
        { outcome: null, proposed: 'seen' },
        { group: 'seen', ticked: false, recorded: replaced },
      ),
    ])
    const plan = planMoneyLoverCommit(review, [], 'import', e.s, STAMP, 'review')
    expect(plan.leaving).toEqual([e.ref(0)])
    expect(plan.left).toEqual({ [e.ref(0)]: [e.key(0).id, replaced.id] })
  })

  it('MLOVER-03.8 a seen line Pavel chose to ignore and then unticked stays in the review; one the app skips leaves', () => {
    const e = exportOf([{ line: lunch, account: REVOLUT }])
    const seen = (by: 'app' | 'pavel') =>
      reviewOf([
        reviewLine(
          [e.ref(0)],
          e.keyed,
          { outcome: { kind: 'skip', ref: e.ref(0) }, by },
          { group: 'seen', ticked: false },
        ),
      ])
    expect(planMoneyLoverCommit(seen('pavel'), [], 'import', e.s, STAMP, 'review').leaving).toEqual(
      [],
    )
    expect(planMoneyLoverCommit(seen('app'), [], 'import', e.s, STAMP, 'review').leaving).toEqual([
      e.ref(0),
    ])
  })

  it('MLOVER-07.4 both sides of a transfer augmented in one outcome are one unit holding two legs of one row, taken once when two review lines carry it', () => {
    const send = mlLine({
      position: 1,
      text: 'Send to Wallet',
      amount: eur(-5000),
      ml: extras({ transfer: 'send' }),
    })
    const receive = mlLine({
      position: 2,
      text: 'Received from Card',
      amount: eur(5000),
      product: 'Purse',
      ml: extras({ transfer: 'receive' }),
    })
    const e = exportOf([
      { line: send, account: REVOLUT },
      { line: receive, account: CASH },
    ])
    const transfer = expense(-5000, '2026-11-10 09:00:00', {
      account_id__to: CASH,
      categories: [{ category_id: null, amount__from: eur(5000), amount__to: eur(5000) }],
    })
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: transfer.id,
      leg: REVOLUT,
      refs: [e.ref(0), e.ref(1)],
      patch: { description__user: 'Rent' },
      written: {
        [e.ref(0)]: { leg: REVOLUT, description__user: 'Rent' },
        [e.ref(1)]: { leg: CASH, description__user: 'Rent' },
      },
    }
    const plan = planMoneyLoverCommit(
      reviewOf([
        // Pavel picked the transfer for both sides: one choice, not two lines on one leg.
        reviewLine([e.ref(0), e.ref(1)], e.keyed, { outcome, by: 'pavel' }),
        reviewLine([e.ref(1)], e.keyed, { outcome, account: 'Purse', by: 'pavel' }),
      ]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(plan.units).toHaveLength(1)
    const [u] = plan.units
    expect(u!.writes).toEqual([
      { op: 'update', id: transfer.id, patch: { description__user: 'Rent' } },
    ])
    expect(u!.records.map((r) => [r.account_id, r.transaction_id, r.written?.['leg']])).toEqual([
      [REVOLUT, transfer.id, REVOLUT],
      [CASH, transfer.id, CASH],
    ])
    expect(plan.left).toEqual({ [e.ref(0)]: [e.key(0).id], [e.ref(1)]: [e.key(1).id] })

    // Each side on a review line of its own, only the receive side among the refs: the outcome is
    // one write, so both sides go in with it, each under its own key.
    const sides = planMoneyLoverCommit(
      reviewOf([
        reviewLine([e.ref(0)], e.keyed, { outcome, by: 'pavel' }),
        reviewLine([e.ref(1)], e.keyed, { outcome, account: 'Purse', by: 'pavel' }),
      ]),
      [e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(sides.units.map((x) => [x.refs, x.records.map((r) => r.id)])).toEqual([
      [
        [e.ref(1), e.ref(0)],
        [e.key(0).id, e.key(1).id],
      ],
    ])
    expect(sides.left).toEqual({ [e.ref(0)]: [e.key(0).id], [e.ref(1)]: [e.key(1).id] })

    // A side no review line shows but the outcome holds still leaves as its own line.
    const hidden = planMoneyLoverCommit(
      reviewOf([
        reviewLine([e.ref(1)], e.keyed, {
          outcome,
          by: 'pavel',
          keys: { [e.ref(0)]: e.key(0), [e.ref(1)]: e.key(1) },
        }),
      ]),
      [e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(hidden.left).toEqual({ [e.ref(0)]: [e.key(0).id], [e.ref(1)]: [e.key(1).id] })
  })

  it('MLOVER-07.4 the two sides of a transfer between two MoneyLover accounts on one app account, both skipped, claim nothing: no refusal', () => {
    const send = mlLine({ position: 1, text: 'Send to Coin jar', amount: eur(-1000) })
    const receive = mlLine({
      position: 2,
      text: 'Received from Wallet',
      amount: eur(1000),
      product: 'Coin jar',
    })
    const e = exportOf([
      { line: send, account: CASH },
      { line: receive, account: CASH },
    ])
    const plan = planMoneyLoverCommit(
      reviewOf([
        reviewLine([e.ref(0)], e.keyed, { outcome: { kind: 'skip', ref: e.ref(0) }, by: 'pavel' }),
        reviewLine([e.ref(1)], e.keyed, { outcome: { kind: 'skip', ref: e.ref(1) }, by: 'pavel' }),
      ]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(plan.units.map((u) => u.records.map((r) => [r.id, r.state]))).toEqual([
      [[e.key(0).id, 'skipped']],
      [[e.key(1).id, 'skipped']],
    ])
  })

  it('MLOVER-07.4 a transfer made from a send and a receive row is counted as a transfer made, each line imported on it', () => {
    const send = mlLine({
      position: 1,
      text: 'Send to Piggy bank',
      amount: eur(-5000),
      ml: extras({ transfer: 'send' }),
    })
    const receive = mlLine({
      position: 2,
      text: 'Received from Wallet',
      amount: eur(5000),
      product: 'Piggy bank',
      ml: extras({ transfer: 'receive' }),
    })
    const e = exportOf([
      { line: send, account: CASH },
      { line: receive, account: REVOLUT },
    ])
    const input = {
      ...addInput(send, CASH, null, ZONE),
      account_id__to: REVOLUT,
      categories: [{ category_id: null, amount__from: eur(5000), amount__to: eur(5000) }],
    }
    const id = importTransactionId([e.key(0), e.key(1)])
    const written = createWritten(input, [
      { ref: e.ref(0), leg: CASH },
      { ref: e.ref(1), leg: REVOLUT },
    ])
    const outcome: MoneyLoverOutcome = {
      kind: 'create',
      refs: [e.ref(0), e.ref(1)],
      id,
      input,
      written,
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0), e.ref(1)], e.keyed, { outcome }, { group: 'new' })]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(u!.outcome).toBe('pair')
    expect(u!.records.map((r) => [r.id, r.state, r.transaction_id])).toEqual([
      [e.key(0).id, 'imported', id],
      [e.key(1).id, 'imported', id],
    ])
  })

  it('MLOVER-03.4 MLOVER-03.5 a stray row ticked is deleted, nothing recorded, its left entry empty', () => {
    const stray = expense(-1420, '2026-11-04 12:00:00', { account_id__from: CASH })
    const ref = `${ML_FILE}:stray-${stray.id}`
    const outcome: MoneyLoverOutcome = { kind: 'stray', transaction_id: stray.id }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([ref], new Map(), { outcome, by: 'pavel' }, { group: 'waits' })]),
      [ref],
      'import',
      mlSnapshot({ moneylover: slice() }),
      STAMP,
      'review',
    )
    expect(plan.units).toEqual([
      {
        refs: [ref],
        writes: [{ op: 'delete', id: stray.id }],
        records: [],
        newTags: [],
        outcome: 'deleted',
      },
    ])
    expect(plan.left).toEqual({ [ref]: [] })
  })

  it('MLOVER-03.3 every line recorded keeps raw exactly as rawOf its staged line gives it, the reader column names and the parsed fields', () => {
    const e = exportOf([
      { line: bread, account: REVOLUT },
      { line: soap, account: REVOLUT },
      { line: lunch, account: CASH },
    ])
    const id = importTransactionId([e.key(2)])
    const input = addInput(lunch, CASH, FOOD, ZONE)
    const review = reviewOf([
      reviewLine([e.ref(0), e.ref(1)], e.keyed, {
        outcome: {
          kind: 'augment',
          transaction_id: row.id,
          leg: REVOLUT,
          refs: [e.ref(0), e.ref(1)],
          patch: {},
          written: { [e.ref(0)]: { leg: REVOLUT }, [e.ref(1)]: { leg: REVOLUT } },
        },
      }),
      reviewLine([e.ref(2)], e.keyed, {
        outcome: {
          kind: 'create',
          refs: [e.ref(2)],
          id,
          input,
          written: createWritten(input, [{ ref: e.ref(2), leg: CASH }]),
        },
      }),
    ])
    const plan = planMoneyLoverCommit(
      review,
      [e.ref(0), e.ref(1), e.ref(2)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const raws = plan.units.flatMap((u) => u.records.map((r) => r.raw))
    expect(raws).toEqual([rawOf(bread), rawOf(soap), rawOf(lunch)])
    for (const raw of raws) {
      expect(Object.keys(raw)).toEqual([
        'ID',
        'Note',
        'Amount',
        'Category',
        'Account',
        'Currency',
        'Date',
        'Event',
        'Exclude Report',
        'parsed',
      ])
    }
  })

  it('MLOVER-03.8 a line one unit records and another forgets is refused: Undo could not tell which to put back', () => {
    const was = mlLine({ position: 1, text: 'Snack', amount: eur(-900), date: '2026-11-12' })
    const oldRec = recordedAs(was, CASH, { state: 'skipped', transaction_id: null })
    const now = mlLine({ position: 5, text: 'Snack', amount: eur(-950), date: '2026-11-12' })
    const e = exportOf(
      [
        { line: now, account: CASH },
        { line: lunch, account: REVOLUT },
      ],
      [oldRec],
    )
    const review = reviewOf([
      reviewLine([e.ref(0)], e.keyed, {
        outcome: { kind: 'skip', ref: e.ref(0), forgets: oldRec.id },
      }),
      reviewLine([e.ref(1)], e.keyed, {
        outcome: {
          kind: 'augment',
          transaction_id: row.id,
          leg: REVOLUT,
          refs: [e.ref(1)],
          patch: {},
          written: { [e.ref(1)]: { leg: REVOLUT } },
          group: [{ line_id: oldRec.id, written: { leg: REVOLUT } }],
        },
      }),
    ])
    expect(() =>
      planMoneyLoverCommit(review, [e.ref(0), e.ref(1)], 'import', e.s, STAMP, 'review'),
    ).toThrow(`Line ${oldRec.id} would be recorded and forgotten in one Import`)
  })

  it('MLOVER-03.4 a line written again on the row its own Add made stays imported', () => {
    const made = expense(-1250, '2026-11-10 12:00:00', { account_id__from: CASH })
    const own = recordedAs(lunch, CASH, {
      state: 'imported',
      transaction_id: made.id,
      written: { leg: CASH, description__user: 'Lunch' },
    })
    const renamed = mlLine({ ...lunch, raw: undefined, text: 'Lunch at work' })
    const e = exportOf([{ line: renamed, account: CASH }], [own])
    expect(e.key(0).id).toBe(own.id)
    const plan = planMoneyLoverCommit(
      reviewOf([
        reviewLine(
          [e.ref(0)],
          e.keyed,
          {
            outcome: {
              kind: 'update',
              refs: [e.ref(0)],
              transaction_id: made.id,
              patch: { description__user: 'Lunch at work' },
              written: { [e.ref(0)]: { leg: CASH, description__user: 'Lunch at work' } },
              group: [],
            },
          },
          { recorded: own },
        ),
      ]),
      [e.ref(0)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(recordOf(plan.units[0]!, own.id).state).toBe('imported')
  })

  it('MLOVER-10.1 each outcome makes the unit the result counts', () => {
    expect(ML_UNIT_OUTCOME).toEqual({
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
    })
  })
})

describe('Task 17 review round 1', () => {
  /** Plans `line` alone, then with `row` among the rows the bank writes in the same Import. */
  function withBank(line: ReviewLine, s: ReviewSnapshot, row: UUID) {
    const alone = planMoneyLoverCommit(reviewOf([line]), line.refs, 'import', s, STAMP, 'review')
    const beside = planMoneyLoverCommit(
      reviewOf([line]),
      line.refs,
      'import',
      s,
      STAMP,
      'review',
      new Set([row as string, 'another-row-of-the-bank']),
    )
    return { alone, beside }
  }

  it("MLOVER-06.6 MoneyLover's category on a row the bank writes in the same Import is held back, its line left staged", () => {
    const e = exportOf([{ line: lunch, account: REVOLUT }])
    const parts: CategoryPart[] = [
      { category_id: FOOD, amount__from: eur(1250), amount__to: eur(1250) },
    ]
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: row.id,
      leg: REVOLUT,
      refs: [e.ref(0)],
      patch: { description__user: 'Lunch', categories: parts },
      written: { [e.ref(0)]: { leg: REVOLUT, description__user: 'Lunch', categories: parts } },
    }
    const line = reviewLine([e.ref(0)], e.keyed, { outcome, by: 'pavel' })
    const { alone, beside } = withBank(line, e.s, row.id)
    expect(alone.units).toHaveLength(1)
    expect(beside).toEqual({ units: [], left: {}, leaving: [] })
  })

  it('MLOVER-05.4 a cover one of whose rows the bank writes is held back whole', () => {
    const taxi = mlLine({ position: 1, text: 'Taxi', amount: eur(-3000) })
    const e = exportOf([{ line: taxi, account: REVOLUT }])
    const first = expense(-1800, '2026-11-10 08:00:00')
    const second = expense(-1200, '2026-11-10 08:30:00')
    const outcome: MoneyLoverOutcome = {
      kind: 'cover',
      ref: e.ref(0),
      rows: [
        { transaction_id: first.id, leg: REVOLUT, patch: { description__user: 'Taxi' } },
        { transaction_id: second.id, leg: REVOLUT, patch: {} },
      ],
      written: {
        leg: REVOLUT,
        description__user: 'Taxi',
        covers: [{ transaction_id: second.id, leg: REVOLUT, written: {} }],
      },
    }
    const { alone, beside } = withBank(reviewLine([e.ref(0)], e.keyed, { outcome }), e.s, second.id)
    expect(alone.units).toHaveLength(1)
    expect(beside.units).toEqual([])
  })

  it("MLOVER-03.5 MLOVER-03.6 an R8 update of the amount and the time on a row the bank writes in the same Import is held back: the bank's amount wins", () => {
    const old = mlLine({ position: 1, text: 'Lunch', amount: eur(-1240), date: '2026-11-04' })
    const made = expense(-1240, '2026-11-04 12:00:00', { account_id__from: CASH })
    const oldRec = recordedAs(old, CASH, {
      state: 'imported',
      transaction_id: made.id,
      written: { leg: CASH, amount__from: eur(1240), amount__to: eur(1240) },
    })
    const edited = mlLine({ position: 1, text: 'Lunch', amount: eur(-1420), date: '2026-11-05' })
    const e = exportOf([{ line: edited, account: CASH }], [oldRec])
    const outcome: MoneyLoverOutcome = {
      kind: 'update',
      refs: [e.ref(0)],
      transaction_id: made.id,
      patch: {
        amount__from: eur(1420),
        amount__to: eur(1420),
        transaction_at: wall('2026-11-05 12:00:00'),
        transaction_at_source: 'date',
      },
      written: { [e.ref(0)]: { leg: CASH, amount__from: eur(1420), amount__to: eur(1420) } },
      group: [],
      replaces: [{ line_id: oldRec.id, by: e.ref(0) }],
    }
    const line = reviewLine([e.ref(0)], e.keyed, { outcome, proposed: 'wait', by: 'pavel' })
    const { alone, beside } = withBank(line, e.s, made.id)
    expect(alone.units).toHaveLength(1)
    expect(beside.units).toEqual([])
  })

  it('MLOVER-07.4 a lone leg given its other side, on a row the bank writes in the same Import, is held back', () => {
    const received = mlLine({
      position: 1,
      text: 'Received from Card',
      amount: eur(10000),
      ml: extras({ transfer: 'receive' }),
    })
    const e = exportOf([{ line: received, account: CASH }])
    const atm = expense(-10000, '2026-11-10 09:00:00', { categories: [] })
    const { patch, written } = otherSideWrite(atm, received, CASH)
    const outcome: MoneyLoverOutcome = {
      kind: 'other_side',
      ref: e.ref(0),
      transaction_id: atm.id,
      patch,
      written,
    }
    const { alone, beside } = withBank(reviewLine([e.ref(0)], e.keyed, { outcome }), e.s, atm.id)
    expect(alone.units).toHaveLength(1)
    expect(beside.units).toEqual([])
  })

  it('MLOVER-03.4 MLOVER-03.6 the row of a missing line answered Delete, which the bank adds to in the same Import, is not deleted: the line stays to be asked', () => {
    const market = mlLine({ position: 4, text: 'Market', amount: eur(-800), date: '2026-11-08' })
    const made = expense(-800, '2026-11-08 12:00:00', { account_id__from: CASH })
    const gone = recordedAs(market, CASH, { state: 'imported', transaction_id: made.id })
    const s = mlSnapshot({ moneylover: slice({ recorded: [gone] }) })
    const ref = `${ML_FILE}:missing-${gone.id}`
    const line = reviewLine(
      [ref],
      new Map(),
      {
        outcome: { kind: 'missing', line_ids: [gone.id], delete: true },
        missing_line: gone.id,
        proposed: 'wait',
        by: 'pavel',
      },
      { group: 'waits', reason: 'ml_missing', recorded: gone },
    )
    const { alone, beside } = withBank(line, s, made.id)
    expect(alone.units.map((u) => u.writes)).toEqual([[{ op: 'delete', id: made.id }]])
    expect(beside).toEqual({ units: [], left: {}, leaving: [] })
  })

  it('MLOVER-03.4 a stray row the bank writes in the same Import is not deleted', () => {
    const stray = expense(-1420, '2026-11-04 12:00:00', { account_id__from: CASH })
    const ref = `${ML_FILE}:stray-${stray.id}`
    const line = reviewLine(
      [ref],
      new Map(),
      { outcome: { kind: 'stray', transaction_id: stray.id }, by: 'pavel' },
      { group: 'waits' },
    )
    const { alone, beside } = withBank(line, mlSnapshot({ moneylover: slice() }), stray.id)
    expect(alone.units).toHaveLength(1)
    expect(beside.units).toEqual([])
  })

  it('MLOVER-04.4 a MoneyLover unit held back for the bank claims nothing: another line may take the same leg in that Import', () => {
    const other = mlLine({ position: 2, text: 'Lunch with Ann', amount: eur(-1250) })
    const e = exportOf([
      { line: lunch, account: REVOLUT },
      { line: other, account: REVOLUT },
    ])
    const second = expense(-1250, '2026-11-10 14:00:00')
    const onto = (n: number, tx: UUID): MoneyLoverOutcome => ({
      kind: 'augment',
      transaction_id: tx,
      leg: REVOLUT,
      refs: [e.ref(n)],
      patch: {},
      written: { [e.ref(n)]: { leg: REVOLUT } },
    })
    // A cover over both rows, held back for the bank's write of `second`; then Pavel's pick of row.
    const cover: MoneyLoverOutcome = {
      kind: 'cover',
      ref: e.ref(0),
      rows: [
        { transaction_id: row.id, leg: REVOLUT, patch: {} },
        { transaction_id: second.id, leg: REVOLUT, patch: {} },
      ],
      written: {
        leg: REVOLUT,
        covers: [{ transaction_id: second.id, leg: REVOLUT, written: {} }],
      },
    }
    const plan = planMoneyLoverCommit(
      reviewOf([
        reviewLine([e.ref(0)], e.keyed, { outcome: cover, by: 'pavel' }),
        reviewLine([e.ref(1)], e.keyed, { outcome: onto(1, row.id), by: 'pavel' }),
      ]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
      new Set([second.id as string]),
    )
    expect(plan.units.map((u) => u.refs)).toEqual([[e.ref(1)]])
  })

  it('MLOVER-03.4 a transfer Add made from two lines, both missing: Keep it records the answer on each, so neither is asked again', () => {
    const send = mlLine({ position: 1, text: 'Send to Piggy bank', amount: eur(-5000) })
    const receive = mlLine({ position: 2, text: 'Received from Wallet', amount: eur(5000) })
    const made = expense(-5000, '2026-11-10 12:00:00', {
      account_id__from: CASH,
      account_id__to: REVOLUT,
    })
    const out = recordedAs(send, CASH, { state: 'imported', transaction_id: made.id })
    const into = recordedAs(receive, REVOLUT, { state: 'imported', transaction_id: made.id })
    const s = mlSnapshot({ moneylover: slice({ recorded: [out, into] }) })
    const ref = `${ML_FILE}:missing-${out.id}`
    const plan = (remove: boolean) =>
      planMoneyLoverCommit(
        reviewOf([
          reviewLine(
            [ref],
            new Map(),
            {
              outcome: { kind: 'missing', line_ids: [out.id, into.id], delete: remove },
              missing_line: out.id,
              proposed: 'wait',
              by: 'pavel',
            },
            { group: 'waits', reason: 'ml_missing', recorded: out },
          ),
        ]),
        [ref],
        'import',
        s,
        STAMP,
        'review',
      )

    const kept = plan(false)
    expect(kept.units).toHaveLength(1)
    const [k] = kept.units
    expect(k!.writes).toEqual([])
    expect(k!.records.map((r) => r.id)).toEqual([out.id, into.id])
    for (const line of [out, into]) {
      const again = recordOf(k!, line.id)
      expect(again).toMatchObject({ state: 'imported', transaction_id: made.id, raw: line.raw })
      expect(again.decision[0]!.chosen).toEqual({
        outcome: 'record',
        transaction_id: made.id,
        by: 'pavel',
      })
      expect(missingOutcome(logged(line, again), made, [], [], false)).toEqual({ kind: 'kept' })
    }
    expect(kept.left).toEqual({ [ref]: [] })

    // A line gone since (a sync tombstoned it) is passed over; with none left, nothing is planned.
    const onlyOut = planMoneyLoverCommit(
      reviewOf([
        reviewLine(
          [ref],
          new Map(),
          {
            outcome: { kind: 'missing', line_ids: [out.id, into.id], delete: true },
            missing_line: out.id,
            by: 'pavel',
          },
          { group: 'waits', recorded: out },
        ),
      ]),
      [ref],
      'import',
      mlSnapshot({
        moneylover: slice({ recorded: [out, { ...into, deleted_at_utc: new Date() }] }),
      }),
      STAMP,
      'review',
    )
    expect(onlyOut.units.map((u) => [u.records.map((r) => r.id), u.writes])).toEqual([
      [[out.id], [{ op: 'delete', id: made.id }]],
    ])
    const none = planMoneyLoverCommit(
      reviewOf([
        reviewLine(
          [ref],
          new Map(),
          { outcome: { kind: 'missing', line_ids: [out.id, into.id], delete: true }, by: 'pavel' },
          { group: 'waits' },
        ),
      ]),
      [ref],
      'import',
      mlSnapshot({ moneylover: slice() }),
      STAMP,
      'review',
    )
    expect(none).toEqual({ units: [], left: {}, leaving: [] })

    // Delete: one delete of the row, each line's record chosen delete, so both come back together.
    const deleted = plan(true)
    const [d] = deleted.units
    expect(d!.writes).toEqual([{ op: 'delete', id: made.id }])
    for (const [line, parsed] of [
      [out, send],
      [into, receive],
    ] as const) {
      const again = recordOf(d!, line.id)
      expect(again.decision[0]!.chosen.outcome).toBe('delete')
      expect(seenOutcome(parsed, logged(line, again), null, (id) => id, null, false)).toEqual({
        kind: 'readded',
      })
    }
  })

  it('MLOVER-03.5 a split whose members were both edited in MoneyLover: each old line replaced by the new line that takes its place, in one unit', () => {
    const breadWas = mlLine({ ...bread, raw: undefined, date: '2026-11-09' })
    const soapWas = mlLine({ ...soap, raw: undefined, date: '2026-11-09' })
    const split = expense(-4530, '2026-11-10 18:00:00')
    const aRec = recordedAs(breadWas, REVOLUT, { state: 'joined', transaction_id: split.id })
    const bRec = recordedAs(soapWas, REVOLUT, { state: 'joined', transaction_id: split.id })
    const e = exportOf(
      [
        { line: bread, account: REVOLUT },
        { line: soap, account: REVOLUT },
      ],
      [aRec, bRec],
    )
    expect([e.key(0).id, e.key(1).id]).not.toContain(aRec.id)
    const w: WrittenFields = { leg: REVOLUT }
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: split.id,
      leg: REVOLUT,
      refs: [e.ref(0), e.ref(1)],
      patch: {},
      written: { [e.ref(0)]: w, [e.ref(1)]: w },
      replaces: [
        { line_id: bRec.id, by: e.ref(1) },
        { line_id: aRec.id, by: e.ref(0) },
      ],
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0), e.ref(1)], e.keyed, { outcome })]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    expect(plan.units).toHaveLength(1)
    const [u] = plan.units
    expect(recordOf(u!, aRec.id)).toMatchObject({ state: 'replaced', replaced_by: e.key(0).id })
    expect(recordOf(u!, bRec.id)).toMatchObject({ state: 'replaced', replaced_by: e.key(1).id })
    expect(recordOf(u!, aRec.id).decision).toEqual([])
    expect(plan.left).toEqual({
      [e.ref(0)]: [e.key(0).id, aRec.id],
      [e.ref(1)]: [e.key(1).id, bRec.id],
    })
  })

  it('MLOVER-03.5 the line taking the place of a line its Add made stays imported, its fellow line taking the place of an augmenting one is joined', () => {
    const cash = mlLine({ position: 1, text: 'Lunch', amount: eur(-1240), date: '2026-11-04' })
    const card = mlLine({ position: 2, text: 'Snack', amount: eur(-300), date: '2026-11-04' })
    const made = expense(-1540, '2026-11-04 12:00:00', { account_id__from: CASH })
    const madeRec = recordedAs(cash, CASH, { state: 'imported', transaction_id: made.id })
    const joinedRec = recordedAs(card, CASH, { state: 'joined', transaction_id: made.id })
    const cashNow = mlLine({ ...cash, raw: undefined, amount: eur(-1250) })
    const cardNow = mlLine({ ...card, raw: undefined, amount: eur(-290) })
    const e = exportOf(
      [
        { line: cashNow, account: CASH },
        { line: cardNow, account: CASH },
      ],
      [madeRec, joinedRec],
    )
    const outcome: MoneyLoverOutcome = {
      kind: 'update',
      refs: [e.ref(0), e.ref(1)],
      transaction_id: made.id,
      patch: {},
      written: { [e.ref(0)]: { leg: CASH }, [e.ref(1)]: { leg: CASH } },
      group: [],
      replaces: [
        { line_id: madeRec.id, by: e.ref(0) },
        { line_id: joinedRec.id, by: e.ref(1) },
      ],
    }
    const plan = planMoneyLoverCommit(
      reviewOf([reviewLine([e.ref(0), e.ref(1)], e.keyed, { outcome })]),
      [e.ref(0), e.ref(1)],
      'import',
      e.s,
      STAMP,
      'review',
    )
    const [u] = plan.units
    expect(recordOf(u!, e.key(0).id).state).toBe('imported')
    expect(recordOf(u!, e.key(1).id).state).toBe('joined')
  })

  it('MLOVER-03.5 an old line named twice, by one outcome or by two units, or replaced by no line of its outcome, is refused', () => {
    const old = mlLine({ position: 1, text: 'Lunch', amount: eur(-1240) })
    const oldRec = recordedAs(old, REVOLUT, { state: 'joined', transaction_id: row.id })
    const other = mlLine({ position: 2, text: 'Lunch with Ann', amount: eur(-1250) })
    const e = exportOf(
      [
        { line: lunch, account: REVOLUT },
        { line: other, account: REVOLUT },
      ],
      [oldRec],
    )
    const second = expense(-1250, '2026-11-10 14:00:00')
    const onto = (
      n: number,
      tx: UUID,
      replaces: { line_id: UUID; by: string }[],
    ): MoneyLoverOutcome => ({
      kind: 'augment',
      transaction_id: tx,
      leg: REVOLUT,
      refs: [e.ref(n)],
      patch: {},
      written: { [e.ref(n)]: { leg: REVOLUT } },
      replaces,
    })
    const plan = (lines: ReviewLine[]) =>
      planMoneyLoverCommit(reviewOf(lines), [e.ref(0), e.ref(1)], 'import', e.s, STAMP, 'review')
    const named = { line_id: oldRec.id, by: e.ref(0) }
    expect(() =>
      plan([reviewLine([e.ref(0)], e.keyed, { outcome: onto(0, row.id, [named, named]) })]),
    ).toThrow(`Line ${oldRec.id} is replaced twice`)
    expect(() =>
      plan([
        reviewLine([e.ref(0)], e.keyed, {
          outcome: onto(0, row.id, [{ line_id: oldRec.id, by: e.ref(1) }]),
        }),
      ]),
    ).toThrow(`Line ${oldRec.id} is replaced by ${e.ref(1)}, which is no line of its outcome`)
    expect(() =>
      plan([
        reviewLine([e.ref(0)], e.keyed, { outcome: onto(0, row.id, [named]) }),
        reviewLine([e.ref(1)], e.keyed, {
          outcome: onto(1, second.id, [{ line_id: oldRec.id, by: e.ref(1) }]),
        }),
      ]),
    ).toThrow(`Line ${oldRec.id} would be written by two units of one Import`)
    // A skipped line is forgotten (R8b), never replaced: a `replaced` line holds a transaction.
    const skippedRec = recordedAs(old, REVOLUT, { state: 'skipped', transaction_id: null })
    const e2 = exportOf([{ line: lunch, account: REVOLUT }], [skippedRec])
    expect(() =>
      planMoneyLoverCommit(
        reviewOf([
          reviewLine([e2.ref(0)], e2.keyed, {
            outcome: {
              kind: 'augment',
              transaction_id: row.id,
              leg: REVOLUT,
              refs: [e2.ref(0)],
              patch: {},
              written: { [e2.ref(0)]: { leg: REVOLUT } },
              replaces: [{ line_id: skippedRec.id, by: e2.ref(0) }],
            },
          }),
        ]),
        [e2.ref(0)],
        'import',
        e2.s,
        STAMP,
        'review',
      ),
    ).toThrow(`The skipped line ${skippedRec.id} is forgotten, never replaced (R8b)`)
  })
})

// ---------- end to end: Task 15's writes, writeCommit and undoImport over the two databases ----------

const SEEDED = '2026-11-15T09:00:00.000Z'
const UNDONE = '2026-11-20T10:05:00.000Z'

describe('Task 17 end to end', () => {
  let w: World
  beforeEach(async () => {
    w = await newWorld()
  })
  afterEach(async () => {
    await closeWorld(w)
  })

  async function seedRow(t: Transaction): Promise<void> {
    const { id, created_at_utc: _c, updated_at_utc: _u, deleted_at_utc: _d, ...input } = t
    await w.transactions.writeBatch([{ op: 'create', id, input }], [], SEEDED)
  }
  async function seedLines(lines: readonly ImportLine[]): Promise<void> {
    const writes: ImportLineWrite[] = lines.map((l) => {
      const {
        created_at_utc: _c,
        updated_at_utc: _u,
        deleted_at_utc: _d,
        decision: _l,
        ...rest
      } = l
      return { ...rest, decision: [] }
    })
    await w.lines.recordIn(w.db, writes, SEEDED)
  }
  const lineRow = async (id: UUID) =>
    (await w.db.exec<Record<string, unknown>>('SELECT * FROM import_lines WHERE id = ?', [id]))[0]
  const txRow = async (id: UUID) =>
    (await w.db.exec<Record<string, unknown>>('SELECT * FROM transactions WHERE id = ?', [id]))[0]
  const storedLines = async (ids: readonly UUID[]) => {
    const byId = new Map((await w.lines.storedIn(w.db, ids)).map((l) => [l.id as string, l]))
    return ids.map((id) => byId.get(id)!)
  }
  /** Every live MoneyLover line the table holds. */
  const mlRecordedNow = async (): Promise<ImportLine[]> => {
    const ids = (
      await w.db.exec<{ id: UUID }>(
        "SELECT id FROM import_lines WHERE source = 'moneylover-csv' AND deleted_at_utc IS NULL",
      )
    ).map((r) => r.id)
    return w.lines.storedIn(w.db, ids)
  }
  /** The staged lines of the export, keyed as the review keys them against what is recorded now. */
  async function stagedNow(accounts: ReadonlyMap<string, ShortId>) {
    const lines = await w.staging.lines()
    const recordedNow = await mlRecordedNow()
    const { keyed } = keyMoneyLover(
      lines.map((l) => ({
        ref: l.ref,
        account_id: accounts.get(l.line.text)!,
        line: l.line,
        file_order: l.line.position,
      })),
      recordedNow,
    )
    const byText = (text: string) => lines.find((l) => l.line.text === text)!
    return { lines, recordedNow, keyed, byText }
  }
  const PICKED = (fields: Record<string, unknown> | undefined) => ({
    description__user: fields?.['description__user'],
    categories: fields?.['categories'],
    deleted_at_utc: fields?.['deleted_at_utc'],
  })
  const LINE = (fields: Record<string, unknown> | undefined) => ({
    state: fields?.['state'],
    transaction_id: fields?.['transaction_id'],
    replaced_by: fields?.['replaced_by'],
    written: fields?.['written'],
    raw: fields?.['raw'],
    deleted_at_utc: fields?.['deleted_at_utc'],
  })

  it('MLOVER-10.1 Undo puts back notes and parts, deletes the rows it added, brings back a row it deleted and a tombstoned line, and puts back rewritten baselines', async () => {
    const parts: CategoryPart[] = [
      { category_id: GROCERIES, amount__from: eur(3010), amount__to: eur(3010) },
      { category_id: HOUSEHOLD, amount__from: eur(1520), amount__to: eur(1520) },
    ]
    const plain = expense(-1250, '2026-11-10 13:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000001'),
    })
    const split = expense(-4530, '2026-11-10 18:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000002'),
      description__user: 'Bread; Soap',
      categories: parts,
    })
    const added = expense(-800, '2026-11-08 12:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000003'),
      account_id__from: CASH,
      transaction_at: wall('2026-11-08 12:00:00'),
      transaction_at_source: 'date',
      description__user: 'Market',
    })
    for (const t of [plain, split, added]) await seedRow(t)

    // What the earlier Imports recorded: a split on `split`, an Add of `added`, a Snack ignored.
    const groupWritten: WrittenFields = {
      leg: REVOLUT,
      description__user: 'Bread; Soap',
      categories: parts,
    }
    const breadWas = mlLine({
      position: 1,
      text: 'Bread',
      amount: eur(-3010),
      ml: extras({ category: 'Groceries' }),
    })
    const soapWas = mlLine({
      position: 2,
      text: 'Soap',
      amount: eur(-1520),
      ml: extras({ category: 'Household' }),
    })
    const market = mlLine({ position: 3, text: 'Market', amount: eur(-800), date: '2026-11-08' })
    const snackWas = mlLine({ position: 4, text: 'Snack', amount: eur(-900), date: '2026-11-12' })
    const aRec = recordedAs(breadWas, REVOLUT, {
      state: 'joined',
      transaction_id: split.id,
      written: { ...groupWritten },
    })
    const bRec = recordedAs(soapWas, REVOLUT, {
      state: 'joined',
      transaction_id: split.id,
      written: { ...groupWritten },
    })
    const mRec = recordedAs(market, CASH, {
      state: 'imported',
      transaction_id: added.id,
      written: { leg: CASH, description__user: 'Market' },
    })
    const oRec = recordedAs(snackWas, CASH, { state: 'skipped', transaction_id: null })
    await seedLines([aRec, bRec, mRec, oRec])

    // The new export: Lunch fills in `plain`, Bread is now Rye bread, Soap and Market are gone,
    // Snack changed its amount, Coffee is new on Cash.
    const lunchNow = mlLine({ position: 1, text: 'Lunch', amount: eur(-1250) })
    const rye = mlLine({
      position: 2,
      text: 'Rye bread',
      amount: eur(-3010),
      ml: extras({ category: 'Groceries' }),
    })
    const snack = mlLine({ position: 3, text: 'Snack', amount: eur(-950), date: '2026-11-12' })
    const coffee = mlLine({ position: 4, text: 'Coffee', amount: eur(-320), date: '2026-11-13' })
    await stage(w, mlFile(), [lunchNow, rye, snack, coffee])
    const accounts = new Map<string, ShortId>([
      ['Lunch', REVOLUT],
      ['Rye bread', REVOLUT],
      ['Snack', CASH],
      ['Coffee', CASH],
    ])
    const { lines, recordedNow, keyed, byText } = await stagedNow(accounts)
    expect(keyed.get(byText('Rye bread').ref)!.id).toBe(aRec.id)

    const wl = (
      text: string,
      category: ShortId | null,
      recorded: ImportLine | null,
    ): WriteLine => ({
      ref: byText(text).ref,
      line: byText(text).line,
      category,
      recorded,
    })
    const lunchWrite = augmentWrite(
      plain,
      REVOLUT,
      [wl('Lunch', FOOD, null)],
      { category: true },
      CTX,
    )
    if ('waits' in lunchWrite) throw new Error('Lunch waits')
    const ryeWrite = updateWrite(split, [wl('Rye bread', GROCERIES, aRec)], [aRec, bRec], CTX)
    expect(ryeWrite.group.map((g) => g.line_id)).toEqual([bRec.id])
    const coffeeKey = keyed.get(byText('Coffee').ref)!
    const coffeeInput = addInput(byText('Coffee').line, CASH, GROCERIES, ZONE)
    const coffeeId = importTransactionId([coffeeKey])
    const missingRef = `${ML_FILE}:missing-${mRec.id}`

    const review = reviewOf([
      reviewLine([byText('Lunch').ref], keyed, {
        outcome: {
          kind: 'augment',
          transaction_id: plain.id,
          leg: REVOLUT,
          refs: [byText('Lunch').ref],
          ...lunchWrite,
        },
      }),
      reviewLine(
        [byText('Rye bread').ref],
        keyed,
        {
          outcome: {
            kind: 'update',
            refs: [byText('Rye bread').ref],
            transaction_id: split.id,
            patch: ryeWrite.patch,
            written: ryeWrite.written,
            group: ryeWrite.group,
          },
        },
        { recorded: aRec },
      ),
      reviewLine([byText('Snack').ref], keyed, {
        outcome: { kind: 'skip', ref: byText('Snack').ref, forgets: oRec.id },
      }),
      reviewLine(
        [byText('Coffee').ref],
        keyed,
        {
          outcome: {
            kind: 'create',
            refs: [byText('Coffee').ref],
            id: coffeeId,
            input: coffeeInput,
            written: createWritten(coffeeInput, [{ ref: byText('Coffee').ref, leg: CASH }]),
          },
        },
        { group: 'new' },
      ),
      reviewLine(
        [missingRef],
        new Map(),
        {
          outcome: { kind: 'missing', line_ids: [mRec.id], delete: true },
          missing_line: mRec.id,
          by: 'pavel',
        },
        { group: 'waits', reason: 'ml_missing', recorded: mRec },
      ),
    ])
    const s = mlSnapshot({ moneylover: slice({ lines, recorded: recordedNow }) })
    const before = {
      plain: PICKED(await txRow(plain.id)),
      split: PICKED(await txRow(split.id)),
      added: await txRow(added.id),
      lines: await Promise.all(
        [aRec, bRec, mRec, oRec].map(async (l) => LINE(await lineRow(l.id))),
      ),
    }

    const plan = planMoneyLoverCommit(
      review,
      review.lines.flatMap((l) => l.refs),
      'import',
      s,
      STAMP,
      'review',
    )
    const out = await writeCommit(
      w.deps,
      plan.units,
      { rules: [], leaving: plan.leaving, left: plan.left },
      STAMP,
      'review',
    )
    expect(out.error).toBeNull()
    expect(out.written).toHaveLength(5)

    // What the Import wrote.
    expect(PICKED(await txRow(plain.id))).toMatchObject({ description__user: 'Lunch' })
    expect((await txRow(plain.id))!['categories']).toContain(FOOD)
    expect((await txRow(split.id))!['description__user']).toBe('Rye bread; Soap')
    expect((await txRow(added.id))!['deleted_at_utc']).toBe(STAMP)
    expect((await txRow(coffeeId))!['deleted_at_utc']).toBeNull()
    const [bNow, oNow, mNow] = await storedLines([bRec.id, oRec.id, mRec.id])
    expect(writtenOf(bNow!).description__user).toBe('Rye bread; Soap')
    expect(oNow!.deleted_at_utc).not.toBeNull()
    const mLog = mNow!.decision!.records
    expect(mLog[mLog.length - 1]!.chosen.outcome).toBe('delete')
    expect(await w.staging.lines()).toEqual([])

    const undone = await undoImport(w.deps, STAMP, UNDONE)
    expect(undone.stagingError).toBeNull()

    expect(PICKED(await txRow(plain.id))).toEqual(before.plain)
    expect(PICKED(await txRow(split.id))).toEqual(before.split)
    expect((await txRow(coffeeId))!['deleted_at_utc']).not.toBeNull()
    const { updated_at_utc: _u, ...addedBack } = (await txRow(added.id))!
    const { updated_at_utc: _was, ...addedBefore } = before.added!
    expect(addedBack).toEqual(addedBefore)
    expect(
      await Promise.all([aRec, bRec, mRec, oRec].map(async (l) => LINE(await lineRow(l.id)))),
    ).toEqual(before.lines)
    // The lines it recorded new are forgotten; the staged lines are back in the review.
    const lunchId = keyed.get(byText('Lunch').ref)!.id
    expect((await lineRow(lunchId))!['deleted_at_utc']).toBe(UNDONE)
    expect((await w.staging.lines()).map((l) => l.ref).sort()).toEqual(
      lines.map((l) => l.ref).sort(),
    )
  })

  it('MLOVER-06.4 a later Import over a rewritten group reads no edit', async () => {
    const split = expense(-4530, '2026-11-10 18:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000011'),
    })
    await seedRow(split)
    const categories = new Map<string, ShortId>([
      ['Groceries', GROCERIES],
      ['Household', HOUSEHOLD],
    ])
    const accounts = new Map<string, ShortId>([
      ['Bread', REVOLUT],
      ['Rye bread', REVOLUT],
      ['Soap', REVOLUT],
    ])
    const writeLine = (
      l: { ref: string; line: ParsedLine },
      recorded: ImportLine | null,
    ): WriteLine => ({
      ref: l.ref,
      line: l.line,
      category: categories.get(l.line.ml!.category),
      recorded,
    })
    const importOf = async (review: Review, stamp: string) => {
      const s = mlSnapshot({
        moneylover: slice({ lines: await w.staging.lines(), recorded: await mlRecordedNow() }),
      })
      const plan = planMoneyLoverCommit(
        review,
        review.lines.filter((l) => l.ticked).flatMap((l) => l.refs),
        'import',
        s,
        stamp,
        'review',
      )
      const out = await writeCommit(
        w.deps,
        plan.units,
        { rules: [], leaving: plan.leaving, left: plan.left },
        stamp,
        'review',
      )
      expect(out.error).toBeNull()
      return plan
    }

    // Import 1: the split, confirmed.
    const bread1 = mlLine({
      position: 1,
      text: 'Bread',
      amount: eur(-3010),
      ml: extras({ category: 'Groceries' }),
    })
    const soap1 = mlLine({
      position: 2,
      text: 'Soap',
      amount: eur(-1520),
      ml: extras({ category: 'Household' }),
    })
    await stage(w, mlFile(), [bread1, soap1])
    {
      const { keyed, byText } = await stagedNow(accounts)
      const both = [byText('Bread'), byText('Soap')]
      const write = augmentWrite(
        split,
        REVOLUT,
        both.map((l) => writeLine(l, null)),
        {},
        CTX,
      )
      if ('waits' in write) throw new Error(`The split waits: ${write.waits}`)
      expect(write.patch.description__user).toBe('Bread; Soap')
      const refs = both.map((l) => l.ref)
      await importOf(
        reviewOf([
          reviewLine(refs, keyed, {
            outcome: { kind: 'augment', transaction_id: split.id, leg: REVOLUT, refs, ...write },
            by: 'pavel',
          }),
        ]),
        '2026-11-20T10:00:00.000Z',
      )
    }

    // Import 2: a newer export, Bread renamed Rye bread; Soap unchanged, seen before.
    const file2 = mlFile({ id: asUuid('0194a000-0000-7000-8000-0000000000b2') })
    const rye = mlLine({
      position: 1,
      text: 'Rye bread',
      amount: eur(-3010),
      ml: extras({ category: 'Groceries' }),
    })
    const soap2 = mlLine({
      position: 2,
      text: 'Soap',
      amount: eur(-1520),
      ml: extras({ category: 'Household' }),
    })
    await stage(w, file2, [rye, soap2])
    {
      const { keyed, byText, recordedNow } = await stagedNow(accounts)
      const [aRec, bRec] = [byText('Rye bread'), byText('Soap')].map(
        (l) => recordedNow.find((r) => r.id === keyed.get(l.ref)!.id)!,
      )
      const row2 = (await w.transactions.findById(split.id))!
      const write = updateWrite(row2, [writeLine(byText('Rye bread'), aRec!)], [aRec!, bRec!], CTX)
      expect(write.patch.description__user).toBe('Rye bread; Soap')
      const ref = byText('Rye bread').ref
      const plan = await importOf(
        reviewOf([
          reviewLine(
            [ref],
            keyed,
            {
              outcome: { kind: 'update', refs: [ref], transaction_id: split.id, ...write },
            },
            { recorded: aRec! },
          ),
          reviewLine(
            [byText('Soap').ref],
            keyed,
            { outcome: null, proposed: 'seen' },
            { group: 'seen', ticked: false, recorded: bRec! },
          ),
        ]),
        '2026-11-21T10:00:00.000Z',
      )
      expect(plan.leaving).toEqual([byText('Soap').ref])
      expect(plan.left[byText('Soap').ref]).toEqual([bRec!.id])
      // The export keeps what its lines left as (T13's `missingWindow` reads it): nothing of it
      // is missing at the next build.
      const [held] = await w.stagingDb.exec<{ left_lines: string }>(
        'SELECT left_lines FROM import_staged_files WHERE id = ?',
        [file2.id],
      )
      expect(JSON.parse(held!.left_lines)).toEqual(expect.arrayContaining([aRec!.id, bRec!.id]))
    }

    // A later Import: Soap's note changes in MoneyLover. Read back from the database, the group's
    // record holds the row as it is, so the change is MoneyLover's, never Pavel's edit.
    const rowNow = (await w.transactions.findById(split.id))!
    expect(rowNow.description__user).toBe('Rye bread; Soap')
    const recordedNow = await mlRecordedNow()
    const aNow = recordedNow.find((r) => r.raw['Note'] === 'Rye bread')!
    const bNow = recordedNow.find((r) => r.raw['Note'] === 'Soap')!
    expect(noteHolds(writtenOf(bNow), rowNow)).toBe(true)
    expect(partsHold(writtenOf(bNow), rowNow, CTX.resolve, null)).toBe(true)
    const soap3 = mlLine({
      position: 2,
      text: 'Soap powder',
      amount: eur(-1520),
      ml: extras({ category: 'Household' }),
    })
    const later = updateWrite(
      rowNow,
      [writeLine({ ref: 'later:2', line: soap3 }, bNow)],
      [aNow, bNow],
      CTX,
    )
    expect(later.patch.description__user).toBe('Rye bread; Soap powder')
    // Task 13's reading of the changed row: MoneyLover's note change, the row still holding it (R2).
    expect(seenOutcome(soap3, bNow, rowNow, CTX.resolve, null, false)).toEqual({
      kind: 'note',
      holds: true,
      wrote: true,
    })
  })
})

describe('Task 17 end to end, journeys, each undone', () => {
  let w: World
  beforeEach(async () => {
    w = await newWorld()
  })
  afterEach(async () => {
    await closeWorld(w)
  })

  async function seedRow(t: Transaction): Promise<void> {
    const { id, created_at_utc: _c, updated_at_utc: _u, deleted_at_utc: _d, ...input } = t
    await w.transactions.writeBatch([{ op: 'create', id, input }], [], SEEDED)
  }
  async function seedLines(lines: readonly ImportLine[]): Promise<void> {
    const writes: ImportLineWrite[] = lines.map((l) => {
      const {
        created_at_utc: _c,
        updated_at_utc: _u,
        deleted_at_utc: _d,
        decision: _l,
        ...rest
      } = l
      return { ...rest, decision: [] }
    })
    await w.lines.recordIn(w.db, writes, SEEDED)
  }
  const lineRow = async (id: UUID) =>
    (await w.db.exec<Record<string, unknown>>('SELECT * FROM import_lines WHERE id = ?', [id]))[0]
  const txRow = async (id: UUID) =>
    (await w.db.exec<Record<string, unknown>>('SELECT * FROM transactions WHERE id = ?', [id]))[0]
  const LINE = (f: Record<string, unknown> | undefined) => ({
    state: f?.['state'],
    transaction_id: f?.['transaction_id'],
    replaced_by: f?.['replaced_by'],
    written: f?.['written'],
    raw: f?.['raw'],
    deleted_at_utc: f?.['deleted_at_utc'],
  })
  const ROW = (f: Record<string, unknown> | undefined) => ({
    amount_value__from: f?.['amount_value__from'],
    amount_value__to: f?.['amount_value__to'],
    description__user: f?.['description__user'],
    categories: f?.['categories'],
    transaction_at_local: f?.['transaction_at_local'],
    deleted_at_utc: f?.['deleted_at_utc'],
  })
  const mlRecordedNow = async (): Promise<ImportLine[]> => {
    const ids = (
      await w.db.exec<{ id: UUID }>(
        "SELECT id FROM import_lines WHERE source = 'moneylover-csv' AND deleted_at_utc IS NULL",
      )
    ).map((r) => r.id)
    return w.lines.storedIn(w.db, ids)
  }
  /** The staged MoneyLover lines keyed against what is recorded now; `accountOf` names each one's account. */
  async function keyedNow(accountOf: (text: string) => ShortId) {
    const lines = (await w.staging.lines()).filter((l) => l.line.source === 'moneylover-csv')
    const recorded = await mlRecordedNow()
    const { keyed } = keyMoneyLover(
      lines.map((l) => ({
        ref: l.ref,
        account_id: accountOf(l.line.text),
        line: l.line,
        file_order: l.line.position,
      })),
      recorded,
    )
    const byText = (text: string) => lines.find((l) => l.line.text === text)!
    return { lines, recorded, keyed, byText }
  }
  const wl = (
    l: { ref: string; line: ParsedLine },
    category: ShortId | null,
    recorded: ImportLine | null = null,
  ): WriteLine => ({ ref: l.ref, line: l.line, category, recorded })

  /** Plans the ML review for `refs`, merges `bank` units if any, writes them in one Import. */
  async function importReview(
    review: Review,
    refs: string[],
    stamp = STAMP,
    bank?: { units: CommitUnit[]; leaving: string[]; left: Record<string, UUID[]> },
  ) {
    const s = mlSnapshot({
      moneylover: slice({
        lines: (await w.staging.lines()).filter((l) => l.line.source === 'moneylover-csv'),
        recorded: await mlRecordedNow(),
      }),
    })
    const plan = planMoneyLoverCommit(review, refs, 'import', s, stamp, 'review')
    const out = await writeCommit(
      w.deps,
      [...(bank?.units ?? []), ...plan.units],
      {
        rules: [],
        leaving: [...(bank?.leaving ?? []), ...plan.leaving],
        left: { ...bank?.left, ...plan.left },
      },
      stamp,
      'review',
    )
    expect(out.error).toBeNull()
    return { plan, out }
  }
  const undo = async () => {
    const undone = await undoImport(w.deps, STAMP, UNDONE)
    expect(undone.stagingError).toBeNull()
  }
  const stagedRefs = async () => (await w.staging.lines()).map((l) => l.ref).sort()

  it('MLOVER-05.1 MLOVER-10.1 a split confirmed puts one joined note and its parts on the row, and Undo brings the row, the staged lines and the lines table back', async () => {
    const split = expense(-4530, '2026-11-10 18:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000021'),
    })
    await seedRow(split)
    await stage(w, mlFile(), [bread, soap])
    const accounts = () => REVOLUT
    const { keyed, byText } = await keyedNow(accounts)
    const both = [byText('Bread'), byText('Soap')]
    const write = augmentWrite(
      split,
      REVOLUT,
      [wl(both[0]!, GROCERIES), wl(both[1]!, HOUSEHOLD)],
      {},
      CTX,
    )
    if ('waits' in write) throw new Error(`waits ${write.waits}`)
    const refs = both.map((l) => l.ref)
    const before = ROW(await txRow(split.id))
    const review = reviewOf([
      reviewLine(refs, keyed, {
        outcome: { kind: 'augment', transaction_id: split.id, leg: REVOLUT, refs, ...write },
        by: 'pavel',
      }),
    ])
    await importReview(review, refs)

    const after = ROW(await txRow(split.id))
    expect(after.description__user).toBe('Bread; Soap')
    expect(after.categories).not.toEqual(before.categories)
    for (const l of both) {
      const rec = LINE(await lineRow(keyed.get(l.ref)!.id))
      expect(rec).toMatchObject({ state: 'joined', transaction_id: split.id, deleted_at_utc: null })
    }
    expect(await w.staging.lines()).toEqual([])

    await undo()
    expect(ROW(await txRow(split.id))).toEqual(before)
    for (const l of both) {
      expect((await lineRow(keyed.get(l.ref)!.id))!['deleted_at_utc']).toBe(UNDONE)
    }
    expect(await stagedRefs()).toEqual(refs.sort())
  })

  it('MLOVER-05.4 MLOVER-10.1 a cover over three charges writes the note on each row and one line on the head, and Undo puts every row back and forgets the line', async () => {
    const rows = [
      expense(-1000, '2026-11-10 08:00:00', { id: asUuid('0194c100-0000-7000-8000-000000000031') }),
      expense(-2000, '2026-11-10 08:10:00', { id: asUuid('0194c100-0000-7000-8000-000000000032') }),
      expense(-1500, '2026-11-10 08:20:00', { id: asUuid('0194c100-0000-7000-8000-000000000033') }),
    ]
    for (const r of rows) await seedRow(r)
    const taxi = mlLine({ position: 1, text: 'Taxi', amount: eur(-4500) })
    await stage(w, mlFile(), [taxi])
    const { keyed, byText } = await keyedNow(() => REVOLUT)
    const line = byText('Taxi')
    const cover = coverWrite(
      rows.map((row) => ({ row, leg: REVOLUT })),
      wl(line, GROCERIES),
      {},
      CTX,
    )
    if ('waits' in cover) throw new Error(`waits ${cover.waits}`)
    expect(cover.rows).toHaveLength(3)
    const before = rows.map(async (r) => ROW(await txRow(r.id)))
    const was = await Promise.all(before)
    await importReview(
      reviewOf([
        reviewLine([line.ref], keyed, {
          outcome: { kind: 'cover', ref: line.ref, rows: cover.rows, written: cover.written },
          by: 'pavel',
        }),
      ]),
      [line.ref],
    )
    for (const r of rows) expect((await txRow(r.id))!['description__user']).toBe('Taxi')
    const head = cover.rows[0]!.transaction_id
    const rec = LINE(await lineRow(keyed.get(line.ref)!.id))
    expect(rec).toMatchObject({ state: 'joined', transaction_id: head, deleted_at_utc: null })
    expect(JSON.parse(rec.written as string).covers).toHaveLength(2)

    await undo()
    expect(await Promise.all(rows.map(async (r) => ROW(await txRow(r.id))))).toEqual(was)
    expect((await lineRow(keyed.get(line.ref)!.id))!['deleted_at_utc']).toBe(UNDONE)
    expect(await stagedRefs()).toEqual([line.ref])
  })

  it('MLOVER-03.5 MLOVER-10.1 an R8 edit changes the row, records the old line replaced by the new one imported, and Undo puts the old line and the amount back', async () => {
    const made = expense(-1240, '2026-11-04 12:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000041'),
      account_id__from: CASH,
      transaction_at_source: 'date',
    })
    await seedRow(made)
    const old = mlLine({ position: 1, text: 'Lunch', amount: eur(-1240), date: '2026-11-04' })
    const oldRec = recordedAs(old, CASH, {
      state: 'imported',
      transaction_id: made.id,
      written: { leg: CASH, amount__from: eur(1240), amount__to: eur(1240) },
    })
    await seedLines([oldRec])
    const edited = mlLine({ position: 1, text: 'Lunch', amount: eur(-1420), date: '2026-11-04' })
    await stage(w, mlFile(), [edited])
    const { keyed, byText } = await keyedNow(() => CASH)
    const line = byText('Lunch')
    const newId = keyed.get(line.ref)!.id
    expect(newId).not.toBe(oldRec.id)
    const write = updateWrite(made, [wl(line, GROCERIES, oldRec)], [oldRec], CTX, {
      line: line.line,
    })
    expect(write.conflicts).toEqual([])
    const beforeRow = ROW(await txRow(made.id))
    const beforeOld = LINE(await lineRow(oldRec.id))
    await importReview(
      reviewOf([
        reviewLine(
          [line.ref],
          keyed,
          {
            outcome: {
              kind: 'update',
              refs: [line.ref],
              transaction_id: made.id,
              patch: write.patch,
              written: write.written,
              group: write.group,
              replaces: [{ line_id: oldRec.id, by: line.ref }],
            },
            by: 'pavel',
          },
          { recorded: oldRec },
        ),
      ]),
      [line.ref],
    )
    expect((await txRow(made.id))!['amount_value__from']).toBe(1420)
    expect(LINE(await lineRow(oldRec.id))).toMatchObject({
      state: 'replaced',
      replaced_by: newId,
      transaction_id: made.id,
    })
    expect(LINE(await lineRow(newId))).toMatchObject({
      state: 'imported',
      transaction_id: made.id,
      deleted_at_utc: null,
    })

    await undo()
    expect(ROW(await txRow(made.id))).toEqual(beforeRow)
    expect(LINE(await lineRow(oldRec.id))).toEqual(beforeOld)
    expect((await lineRow(newId))!['deleted_at_utc']).toBe(UNDONE)
    expect(await stagedRefs()).toEqual([line.ref])
  })

  it('MLOVER-03.8 MLOVER-10.1 a skipped line edited in MoneyLover (R8b) forgets the old line and records the new one skipped; Undo brings the old one back', async () => {
    const was = mlLine({ position: 1, text: 'Snack', amount: eur(-900), date: '2026-11-12' })
    const oldRec = recordedAs(was, CASH, { state: 'skipped', transaction_id: null })
    await seedLines([oldRec])
    const now = mlLine({ position: 1, text: 'Snack', amount: eur(-950), date: '2026-11-12' })
    await stage(w, mlFile(), [now])
    const { keyed, byText } = await keyedNow(() => CASH)
    const line = byText('Snack')
    const newId = keyed.get(line.ref)!.id
    expect(newId).not.toBe(oldRec.id)
    const rowsBefore = (
      await w.db.exec<{ n: number }>('SELECT COUNT(*) AS n FROM transactions')
    )[0]!.n
    const beforeOld = LINE(await lineRow(oldRec.id))
    await importReview(
      reviewOf([
        reviewLine(
          [line.ref],
          keyed,
          { outcome: { kind: 'skip', ref: line.ref, forgets: oldRec.id } },
          { group: 'seen' },
        ),
      ]),
      [line.ref],
    )
    expect((await lineRow(oldRec.id))!['deleted_at_utc']).toBe(STAMP)
    expect(LINE(await lineRow(newId))).toMatchObject({
      state: 'skipped',
      transaction_id: null,
      deleted_at_utc: null,
    })
    expect((await w.db.exec<{ n: number }>('SELECT COUNT(*) AS n FROM transactions'))[0]!.n).toBe(
      rowsBefore,
    )

    await undo()
    expect(LINE(await lineRow(oldRec.id))).toEqual(beforeOld)
    expect((await lineRow(newId))!['deleted_at_utc']).toBe(UNDONE)
    expect(await stagedRefs()).toEqual([line.ref])
  })

  it('MLOVER-03.4 a stray row is deleted when its line is ticked, kept when it is not, and Undo brings the deleted one back', async () => {
    const gone = expense(-1420, '2026-11-04 12:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000051'),
      account_id__from: CASH,
    })
    const kept = expense(-990, '2026-11-05 12:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000052'),
      account_id__from: CASH,
    })
    await seedRow(gone)
    await seedRow(kept)
    await stage(w, mlFile(), [lunch])
    const goneRef = `${ML_FILE}:stray-${gone.id}`
    const keptRef = `${ML_FILE}:stray-${kept.id}`
    const review = reviewOf(
      [goneRef, keptRef].map((ref, n) =>
        reviewLine(
          [ref],
          new Map(),
          { outcome: { kind: 'stray', transaction_id: (n === 0 ? gone : kept).id }, by: 'pavel' },
          { group: 'waits', ticked: n === 0 },
        ),
      ),
    )
    const ticked = review.lines.filter((l) => l.ticked).flatMap((l) => l.refs)
    expect(ticked).toEqual([goneRef])
    const beforeGone = ROW(await txRow(gone.id))
    const beforeKept = ROW(await txRow(kept.id))
    await importReview(review, ticked)
    expect((await txRow(gone.id))!['deleted_at_utc']).toBe(STAMP)
    expect(ROW(await txRow(kept.id))).toEqual(beforeKept)

    await undo()
    expect(ROW(await txRow(gone.id))).toEqual(beforeGone)
    expect(ROW(await txRow(kept.id))).toEqual(beforeKept)
  })

  it('MLOVER-07.4 MLOVER-10.1 both sides of a transfer augmented are one unit: one note, two lines each on its own leg, and Undo forgets both', async () => {
    const transfer = expense(-5000, '2026-11-10 09:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000061'),
      account_id__to: CASH,
      categories: [{ category_id: null, amount__from: eur(5000), amount__to: eur(5000) }],
    })
    await seedRow(transfer)
    const send = mlLine({
      position: 1,
      text: 'Send to Wallet',
      amount: eur(-5000),
      ml: extras({ transfer: 'send' }),
    })
    const receive = mlLine({
      position: 2,
      text: 'Received from Card',
      amount: eur(5000),
      product: 'Purse',
      ml: extras({ transfer: 'receive' }),
    })
    await stage(w, mlFile(), [send, receive])
    const { keyed, byText } = await keyedNow((t) => (t === 'Send to Wallet' ? REVOLUT : CASH))
    const refs = [byText('Send to Wallet').ref, byText('Received from Card').ref]
    const before = ROW(await txRow(transfer.id))
    const outcome: MoneyLoverOutcome = {
      kind: 'augment',
      transaction_id: transfer.id,
      leg: REVOLUT,
      refs,
      patch: { description__user: 'Rent' },
      written: {
        [refs[0]!]: { leg: REVOLUT, description__user: 'Rent' },
        [refs[1]!]: { leg: CASH, description__user: 'Rent' },
      },
    }
    // The review shows each side on a line of its own; Import takes the outcome once.
    const { out } = await importReview(
      reviewOf([
        reviewLine([refs[0]!], keyed, { outcome, by: 'pavel' }),
        reviewLine([refs[1]!], keyed, { outcome, account: 'Purse', by: 'pavel' }),
      ]),
      refs,
    )
    expect(out.written).toHaveLength(1)
    expect((await txRow(transfer.id))!['description__user']).toBe('Rent')
    const sendRec = LINE(await lineRow(keyed.get(refs[0]!)!.id))
    const recvRec = LINE(await lineRow(keyed.get(refs[1]!)!.id))
    expect(sendRec).toMatchObject({ state: 'joined', transaction_id: transfer.id })
    expect(recvRec).toMatchObject({ state: 'joined', transaction_id: transfer.id })
    expect(JSON.parse(sendRec.written as string).leg).toBe(REVOLUT)
    expect(JSON.parse(recvRec.written as string).leg).toBe(CASH)

    await undo()
    expect(ROW(await txRow(transfer.id))).toEqual(before)
    for (const r of refs) expect((await lineRow(keyed.get(r)!.id))!['deleted_at_utc']).toBe(UNDONE)
    expect(await stagedRefs()).toEqual([...refs].sort())
  })

  it('MLOVER-10.1 a bank statement and a MoneyLover export in one Import touch different rows, are written together, and Undo takes back both', async () => {
    const corner: ImportRuleInput = {
      source: null,
      account_id: null,
      pattern: { type: 'text', text: 'Corner Shop', prefix: false, kind: null, sign: null },
      outcome: { category_id: GROCERIES },
    }
    await w.rules.saveIn(w.db, [corner], SEEDED)
    const mine = expense(-1250, '2026-11-10 13:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000071'),
      account_id__from: CASH,
    })
    await seedRow(mine)
    // The bank half: planned over the bank's lines alone, as the bank's review builds them.
    await stage(w, csvFile(), [csv(0, '2026-11-07 10:00:00', -777, 'Corner Shop')])
    const bank = await planned(w)
    expect(bank.units).toHaveLength(1)
    // Then the MoneyLover export is staged beside it.
    await stage(w, mlFile(), [lunch])
    const { keyed, byText } = await keyedNow(() => CASH)
    const line = byText('Lunch')
    const write = augmentWrite(mine, CASH, [wl(line, FOOD)], { category: true }, CTX)
    if ('waits' in write) throw new Error(`waits ${write.waits}`)
    const beforeMine = ROW(await txRow(mine.id))
    const rowsBefore = (
      await w.db.exec<{ n: number }>('SELECT COUNT(*) AS n FROM transactions')
    )[0]!.n
    const bankRefs = bank.units.flatMap((u) => u.refs)

    const { out } = await importReview(
      reviewOf([
        reviewLine([line.ref], keyed, {
          outcome: {
            kind: 'augment',
            transaction_id: mine.id,
            leg: CASH,
            refs: [line.ref],
            ...write,
          },
        }),
      ]),
      [line.ref],
      STAMP,
      { units: bank.units, leaving: bank.extras.leaving, left: bank.extras.left },
    )
    expect(out.written).toHaveLength(2)
    expect((await txRow(mine.id))!['description__user']).toBe('Lunch')
    expect((await w.db.exec<{ n: number }>('SELECT COUNT(*) AS n FROM transactions'))[0]!.n).toBe(
      rowsBefore + 1,
    )
    expect(await w.staging.lines()).toEqual([])
    const bankLines = await w.db.exec<{ id: UUID }>(
      "SELECT id FROM import_lines WHERE source = 'revolut-csv' AND deleted_at_utc IS NULL",
    )
    expect(bankLines).toHaveLength(1)

    await undo()
    expect(
      (
        await w.db.exec<{ n: number }>(
          'SELECT COUNT(*) AS n FROM transactions WHERE deleted_at_utc IS NULL',
        )
      )[0]!.n,
    ).toBe(rowsBefore)
    expect(ROW(await txRow(mine.id))).toEqual(beforeMine)
    expect((await lineRow(keyed.get(line.ref)!.id))!['deleted_at_utc']).toBe(UNDONE)
    expect(
      (
        await w.db.exec<{ n: number }>(
          "SELECT COUNT(*) AS n FROM import_lines WHERE source = 'revolut-csv' AND deleted_at_utc IS NULL",
        )
      )[0]!.n,
    ).toBe(0)
    expect(await stagedRefs()).toEqual([...bankRefs, line.ref].sort())
  })

  it("MLOVER-06.6 MLOVER-03.6 a bank line and a MoneyLover line on one row in one Import: the bank's is written, MoneyLover's stays staged to meet the row as the bank left it", async () => {
    const mine = expense(-1250, '2026-11-03 13:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000081'),
    })
    await seedRow(mine)
    // The bank half: its line four days later, picked onto the row with "Use the bank's amount".
    await stage(w, csvFile(), [csv(0, '2026-11-07 10:00:00', -1280, 'Corner Shop')])
    const bankRef = (await w.staging.lines())[0]!.ref
    await w.stagingDb.transaction((tx) =>
      w.staging.setChoicesIn(tx, [
        {
          ref: bankRef,
          choice: {
            decision: { kind: 'add', transaction_id: mine.id, use_bank_amount: true },
            ticked: true,
          },
        },
      ]),
    )
    const bank = await planned(w)
    expect(bank.units.map((u) => u.writes.map((x) => [x.op, x.id]))).toEqual([
      [['update', mine.id]],
    ])
    const bankRows = new Set(bank.units.flatMap((u) => u.writes.map((x) => x.id as string)))
    // The MoneyLover half: Lunch on the row's day, "Use MoneyLover's category" taken.
    const lunch3 = mlLine({ position: 1, text: 'Lunch', amount: eur(-1250), date: '2026-11-03' })
    await stage(w, mlFile(), [lunch3])
    const { keyed, byText, lines, recorded } = await keyedNow(() => REVOLUT)
    const line = byText('Lunch')
    const write = augmentWrite(mine, REVOLUT, [wl(line, FOOD)], { category: true }, CTX)
    if ('waits' in write) throw new Error(`waits ${write.waits}`)
    const review = reviewOf([
      reviewLine([line.ref], keyed, {
        outcome: {
          kind: 'augment',
          transaction_id: mine.id,
          leg: REVOLUT,
          refs: [line.ref],
          ...write,
        },
        by: 'pavel',
      }),
    ])
    const s = mlSnapshot({ moneylover: slice({ lines, recorded }) })
    const plan = planWithBank(review, [line.ref], 'import', s, STAMP, 'review', bankRows)
    expect(plan.units).toEqual([])

    const out = await writeCommit(
      w.deps,
      [...bank.units, ...plan.units],
      {
        rules: [],
        leaving: [...bank.extras.leaving, ...plan.leaving],
        left: { ...bank.extras.left, ...plan.left },
      },
      STAMP,
      'review',
    )
    expect(out.error).toBeNull()
    const row2 = (await w.transactions.findById(mine.id))!
    expect(row2.amount__from).toEqual(eur(1280))
    expect(row2.categories.map((c) => c.category_id)).toEqual([GROCERIES])
    expect(row2.description__user).toBeNull()
    expect(await stagedRefs()).toEqual([line.ref])
    expect(await mlRecordedNow()).toEqual([])
  })

  it('MLOVER-03.5 MLOVER-10.1 a split whose members were both edited in MoneyLover replaces both old lines in one Import, and Undo puts both back', async () => {
    const split = expense(-4530, '2026-11-10 18:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000082'),
    })
    await seedRow(split)
    const breadWas = mlLine({ ...bread, raw: undefined, date: '2026-11-09' })
    const soapWas = mlLine({ ...soap, raw: undefined, date: '2026-11-09' })
    const aRec = recordedAs(breadWas, REVOLUT, {
      state: 'joined',
      transaction_id: split.id,
      written: { leg: REVOLUT },
    })
    const bRec = recordedAs(soapWas, REVOLUT, {
      state: 'joined',
      transaction_id: split.id,
      written: { leg: REVOLUT },
    })
    await seedLines([aRec, bRec])
    await stage(w, mlFile(), [bread, soap])
    const { keyed, byText } = await keyedNow(() => REVOLUT)
    const [a, b] = [byText('Bread'), byText('Soap')]
    const before = await Promise.all([aRec, bRec].map(async (l) => LINE(await lineRow(l.id))))
    await importReview(
      reviewOf([
        reviewLine([a!.ref, b!.ref], keyed, {
          outcome: {
            kind: 'augment',
            transaction_id: split.id,
            leg: REVOLUT,
            refs: [a!.ref, b!.ref],
            patch: {},
            written: { [a!.ref]: { leg: REVOLUT }, [b!.ref]: { leg: REVOLUT } },
            replaces: [
              { line_id: aRec.id, by: a!.ref },
              { line_id: bRec.id, by: b!.ref },
            ],
          },
          by: 'pavel',
        }),
      ]),
      [a!.ref, b!.ref],
    )
    const [aId, bId] = [keyed.get(a!.ref)!.id, keyed.get(b!.ref)!.id]
    expect(LINE(await lineRow(aRec.id))).toMatchObject({ state: 'replaced', replaced_by: aId })
    expect(LINE(await lineRow(bRec.id))).toMatchObject({ state: 'replaced', replaced_by: bId })
    expect(LINE(await lineRow(aId))).toMatchObject({ state: 'joined', transaction_id: split.id })

    await undo()
    expect(await Promise.all([aRec, bRec].map(async (l) => LINE(await lineRow(l.id))))).toEqual(
      before,
    )
    expect((await lineRow(aId))!['deleted_at_utc']).toBe(UNDONE)
    expect((await lineRow(bId))!['deleted_at_utc']).toBe(UNDONE)
    expect(await stagedRefs()).toEqual([a!.ref, b!.ref].sort())
  })

  it('MLOVER-03.4 MLOVER-10.1 a transfer Add made from two lines, both missing, deleted: one delete, a record on each line, and Undo brings the row and both lines back', async () => {
    const made = expense(-5000, '2026-11-10 12:00:00', {
      id: asUuid('0194c100-0000-7000-8000-000000000083'),
      account_id__from: CASH,
      account_id__to: REVOLUT,
      categories: [{ category_id: null, amount__from: eur(5000), amount__to: eur(5000) }],
    })
    await seedRow(made)
    const send = mlLine({ position: 1, text: 'Send to Piggy bank', amount: eur(-5000) })
    const receive = mlLine({ position: 2, text: 'Received from Wallet', amount: eur(5000) })
    const out = recordedAs(send, CASH, { state: 'imported', transaction_id: made.id })
    const into = recordedAs(receive, REVOLUT, { state: 'imported', transaction_id: made.id })
    await seedLines([out, into])
    // The newer export holds another row only: the missing review line sits under it.
    await stage(w, mlFile(), [lunch])
    const ref = `${ML_FILE}:missing-${out.id}`
    const beforeRow = ROW(await txRow(made.id))
    const before = await Promise.all([out, into].map(async (l) => LINE(await lineRow(l.id))))
    await importReview(
      reviewOf([
        reviewLine(
          [ref],
          new Map(),
          {
            outcome: { kind: 'missing', line_ids: [out.id, into.id], delete: true },
            missing_line: out.id,
            proposed: 'wait',
            by: 'pavel',
          },
          { group: 'waits', reason: 'ml_missing', recorded: out },
        ),
      ]),
      [ref],
    )
    expect((await txRow(made.id))!['deleted_at_utc']).toBe(STAMP)
    for (const l of [out, into]) {
      const log = JSON.parse(String((await lineRow(l.id))!['decision'])) as {
        records: { chosen: { outcome: string } }[]
      }
      expect(log.records.map((r) => r.chosen.outcome)).toEqual(['delete'])
    }

    await undo()
    expect(ROW(await txRow(made.id))).toEqual(beforeRow)
    expect(await Promise.all([out, into].map(async (l) => LINE(await lineRow(l.id))))).toEqual(
      before,
    )
  })
})
