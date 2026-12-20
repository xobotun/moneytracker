// The MoneyLover review (docs/plans/2026-12-19-moneylover-import-design.md §4–§9; build plan Task
// 16): every staged MoneyLover line as a review line of the bank's shape, with what the page shows
// beside it (`MoneyLoverLineView`) and what Import writes (`ml.outcome`, worked out by
// outcomes.ts). The order is design §5's:
//  1. the parts' answers (accounts.ts): an ignored or asked account folds its lines;
//  2. keys and occurrences (keys.ts);
//  3. a line within `proposeDays` of a staged statement line of its account folds (§4);
//  4. seen lines and R8 pairs (reimport.ts), before any matching;
//  5. Pavel's row decisions, then one-to-one matching (match.ts);
//  6. groups among the lines and legs left (groups.ts, M6a with them);
//  7. transfers (transfers.ts);
//  8. the unmatched lines by mode (`unmatchedOutcome`);
//  9. the recorded lines missing from the export, the rows a sync left with no line (stray) and
//     the rows two lines hold (reimport.ts).
// A line that waits has no outcome and no proposal: nothing is written for it until Pavel decides
// or its question is answered. Pure.

import type { MoneyAmount } from '../../db/MoneyAmount'
import { moneyAmount } from '../../db/MoneyAmount'
import { wallOf } from '../../db/LocalMoment'
import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import { nameBasedId } from '../../db/uuid'
import type { Account, CategoryPart, ImportLine, ImportRule, Transaction } from '../../db/types'
import type {
  TransactionCreateInput,
  TransactionUpdateInput,
} from '../../db/repositories/TransactionsRepository'
import { compareText } from '../bridges'
import { aligned, compareDecimals, decimalOf, minus, parseDecimal, type Decimal } from '../decimals'
import { keptEditFor } from '../keptEdit'
import { importLineId, importTransactionId } from '../keys'
import { partKeyOf } from '../parts'
import { PICK_DAYS } from '../review'
import { created, isTransfer, patched, writtenOf } from '../reviewPatch'
import { resolvedAnswers, tagResolver, type ReviewSnapshot } from '../reviewSetup'
import { DEFAULT_TOLERANCES, ML_TOLERANCES } from '../tolerances'
import {
  STATEMENT_SOURCES,
  type Candidate,
  type Decision,
  type KeyedLine,
  type LineChoice,
  type Missing,
  type MoneyLoverChoice,
  type MoneyLoverMode,
  type ParsedLine,
  type PartView,
  type PromptKey,
  type Proposal,
  type Review,
  type ReviewGroup,
  type ReviewLine,
  type StagedFile,
  type StagedLine,
  type WaitReason,
  type WrittenFields,
} from '../types'
import { zoneFor, type ZoneContext } from '../zones'
import { moneyLoverParts } from './accounts'
import { findGroups, splitHint, type FreeLeg, type GroupLine, type MlGroup } from './groups'
import { keyMoneyLover, mlLineAt, type MlKeyed, type MlKeys } from './keys'
import {
  heldLegs,
  ignoredChanges,
  legKey,
  matchMoneyLover,
  unmatchedOutcome,
  waitsForStagedStatement,
  type MlMatch,
  type MlMatchLine,
} from './match'
import { joinedNote, mlNote, noteWrite } from './notes'
import { unitScale } from './numbers'
import {
  augmentWrite,
  coverWrite,
  createWritten,
  otherSideWrite,
  updateWrite,
  type KeptLine,
  type WriteContext,
  type WriteLine,
  type WriteWaits,
} from './outcomes'
import {
  earlierForms,
  editedCandidates,
  editedPairs,
  heldTwice,
  missingLines,
  missingOutcome,
  missingWindow,
  olderExports,
  renamesOf,
  seenOutcome,
  strayRows,
  type MlFresh,
  type MlSeen,
} from './reimport'
import { addInput, transferOutcomes, type MlTransfer, type TransferSide } from './transfers'
import {
  MONEYLOVER_SOURCE,
  type MoneyLoverCompare,
  type MoneyLoverFold,
  type MoneyLoverLineView,
  type MoneyLoverOffer,
  type MoneyLoverOutcome,
  type MoneyLoverReplace,
  type MoneyLoverReview,
} from './types'
import {
  FOLD_WORDS,
  ML_WORDS,
  oneChargeWords,
  coversRowsWords,
  aloneWords,
  REFUSAL,
  WHY,
  changedWords,
  coversWords,
  groupOrRowWords,
  otherSideWords,
  partnerWords,
  proposalWhy,
  rowOrGroupWords,
  rowWords,
  unitWords,
  useFieldWords,
  type GroupWords,
} from './words'

// ---------- the shapes this module hands out ----------

/**
 * A MoneyLover line's view with the keyed line of every ref of its review line (`keys`, the
 * head's equal to `ReviewLine.key`; empty on a missing, stray or held-twice line and on a line
 * whose account is folded): the commit records each line of a split, a transfer made of two rows
 * or an update under its own id (Task 17's contract).
 */
export type MlLineView = MoneyLoverLineView & { keys: Record<string, KeyedLine> }
export type MlReviewLine = ReviewLine & { ml: MlLineView }

/** What `buildMoneyLoverReview` gives: the review, and why Pavel's stored row decisions did not stand. */
export interface MoneyLoverReviewBuilt extends MoneyLoverReview {
  lines: MlReviewLine[]
  /** By ref: why the line's stored row decision did not stand (`moneyLoverRowRefusal`). */
  refused: ReadonlyMap<string, string>
  /**
   * The legs (`legKey`) recorded MoneyLover lines hold, less those held only by lines missing from
   * the export (`heldLegs`, S2): what "Pick one of my rows…" leaves out (the store's `pickableFor`).
   */
  held: ReadonlySet<string>
}

/** The ref of the review line of a recorded line missing from the export (R14), under its judging export. */
export const missingRef = (fileId: UUID, lineId: UUID) => `${fileId}:missing-${lineId}`
/** The ref of the review line of a row a MoneyLover Add made that no line holds (`strayRows`). */
export const strayRef = (fileId: UUID, rowId: UUID) => `${fileId}:stray-${rowId}`
/** The ref of the review line of a row two MoneyLover lines hold (`heldTwice`). */
export const twiceRef = (fileId: UUID, rowId: UUID) => `${fileId}:twice-${rowId}`

// ---------- small helpers ----------

const ADD = (transaction_id: UUID): Decision => ({
  kind: 'add',
  transaction_id,
  use_bank_amount: false,
})
const PICK = (transaction_id: UUID): Decision => ({ kind: 'pick', transaction_id })
const SEPARATE: Decision = { kind: 'separate' }
const IGNORE: Decision = { kind: 'ignore' }

const DAY_MS = 86_400_000
const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS)
const rowDay = (row: Transaction) => wallOf(row.transaction_at).day
const absDecimal = (d: Decimal): Decimal => (d.value < 0n ? { value: -d.value, scale: d.scale } : d)
const absOf = (m: MoneyAmount): Decimal => absDecimal(decimalOf(m))
const isEmptyPatch = (patch: TransactionUpdateInput) =>
  Object.values(patch).every((v) => v === undefined)
const isLiveMl = (l: ImportLine) => l.source === MONEYLOVER_SOURCE && l.deleted_at_utc === null

/** A field of a line's `raw` by the reader's column name. */
function rawText(raw: Record<string, unknown>, column: string): string {
  const value = raw[column]
  return typeof value === 'string' ? value : ''
}

/** A recorded line's day: its moment is its date at 12:00 UTC (design §3.2). */
const dayOfRecorded = (l: ImportLine) => l.line_at_utc.toISOString().slice(0, 10)

/** A recorded line's leg (§3.3): its record's, else its own account. */
const legOfRecorded = (l: ImportLine): ShortId => writtenOf(l).leg ?? l.account_id

/** What a recorded line said when last seen (`raw`, by the reader's column names). */
function lastSeen(l: ImportLine): {
  category: string
  note: string
  amount: MoneyAmount
  date: string
} {
  const currency = l.line_key.split('|')[3] ?? rawText(l.raw, 'Currency')
  const d = parseDecimal(rawText(l.raw, 'Amount').trim())
  const amount =
    d === null ? moneyAmount(0, 2, currency) : moneyAmount(Number(d.value), d.scale, currency)
  return {
    category: rawText(l.raw, 'Category'),
    note: rawText(l.raw, 'Note'),
    amount,
    date: dayOfRecorded(l),
  }
}

/** The row's amount on `leg`, signed as that account saw it (negative when the money left it). */
function legAmount(row: Transaction, leg: ShortId): MoneyAmount {
  if (row.account_id__to === leg && row.account_id__from !== leg) return row.amount__to
  if (row.account_id__from === leg) return { ...row.amount__from, value: -row.amount__from.value }
  return row.account_id__from !== null
    ? { ...row.amount__from, value: -row.amount__from.value }
    : row.amount__to
}

/** The side a signed amount takes: an outgoing line the row's `from` side, an incoming one its `to`. */
const sideOf = (m: MoneyAmount): 'from' | 'to' | null =>
  m.value < 0 ? 'from' : m.value > 0 ? 'to' : null

/** Whether the row has a leg on `account` on the side and in the currency of `amount`. */
function hasLeg(row: Transaction, account: ShortId, amount: MoneyAmount): boolean {
  const side = sideOf(amount)
  if (side === null) return false
  const acc = side === 'from' ? row.account_id__from : row.account_id__to
  const amt = side === 'from' ? row.amount__from : row.amount__to
  return acc === account && amt.currency === amount.currency
}

/** One minor unit of amounts compared (numbers.ts), as a decimal. */
function minorUnit(currency: string, scales: readonly number[]): Decimal {
  return { value: BigInt(ML_TOLERANCES.minorUnits), scale: unitScale(currency, scales) }
}

/** |a − b| ≤ one minor unit. */
function withinUnit(a: Decimal, b: Decimal, currency: string): boolean {
  const off = absDecimal(minus(a, b))
  return compareDecimals(off, minorUnit(currency, [a.scale, b.scale])) <= 0
}

function sumOf(ds: readonly Decimal[]): Decimal {
  return ds.reduce<Decimal>(
    (acc, d) => {
      const [x, y, scale] = aligned(acc, d)
      return { value: x + y, scale }
    },
    { value: 0n, scale: 0 },
  )
}

/** The row's single category (its parts but the bank's fee part, all of one category), or undefined. */
function singleCategory(
  row: Transaction,
  fee: CategoryPart | null,
  resolve: (id: ShortId) => ShortId | null,
): ShortId | null | undefined {
  const feeId = fee?.category_id == null ? null : (resolve(fee.category_id) ?? fee.category_id)
  const ids = row.categories
    .map((c) => (c.category_id === null ? null : (resolve(c.category_id) ?? c.category_id)))
    .filter((id) => feeId === null || id !== feeId)
  if (ids.length === 0) return undefined
  return ids.every((id) => id === ids[0]) ? ids[0] : undefined
}

/** The total a group's notes are read against (S7, as outcomes.ts reads it). */
function totalOf(row: Transaction, leg: ShortId): MoneyAmount {
  if (row.account_id__to === leg) return row.amount__to
  return row.account_id__from !== null ? row.amount__from : row.amount__to
}

/** The keyed line without the matching's own fields: what the commit records a line under. */
function keyedLine(k: MlKeyed): KeyedLine {
  return {
    ref: k.ref,
    account_id: k.account_id,
    source: k.source,
    line_key: k.line_key,
    occurrence: k.occurrence,
    id: k.id,
    line_at: k.line_at,
    text_match: k.text_match,
    bridges: k.bridges,
  }
}

/** The ML choice keys that change what a line writes or how it waits. */
function hasMlChoice(c: MoneyLoverChoice | undefined): boolean {
  if (c === undefined) return false
  return (
    c.note !== undefined ||
    c.category !== undefined ||
    c.split !== undefined ||
    c.covers !== undefined ||
    c.missing !== undefined ||
    c.update !== undefined ||
    c.order !== undefined ||
    c.partner !== undefined ||
    c.update_fields !== undefined ||
    c.join !== undefined ||
    c.alone !== undefined
  )
}

// ---------- the line as this module follows it ----------

interface Item {
  ref: string
  staged: StagedLine
  line: ParsedLine
  file: StagedFile
  order: number
  part: PartView | null
  account: ShortId | null
  mode: MoneyLoverMode | 'ignore' | null
  choice: LineChoice | null
  day: string
  /** Its MoneyLover category mapped: a live app category, null "No category", undefined unanswered or deleted since. */
  category: ShortId | null | undefined
  key: MlKeyed | null
  fold: MoneyLoverFold | null
  older: boolean
  adjustment: boolean
  // ---- re-import ----
  seen: MlSeen | null
  readded: boolean
  uncertain: boolean
  earlier: ImportLine | null // D6: the replaced line it is the earlier form of
  r8: ImportLine | null // the missing line R8 pairs it with
  r8Candidates: ImportLine[] | null // several missing lines fit, none paired
  replaces: UUID[] // the old lines it takes the place of (R8, R8a, S2)
  /** R8 on a row the old line's Add made and no statement line holds: waits for "Changed in MoneyLover". */
  r8Update: Transaction | null
  // ---- decisions and matching ----
  claim: Claim | null
  match: MlMatch | null
  appMatch: MlMatch | null // the matching's verdict without Pavel's decision, for the decision log
  m6a: MlGroup | null
  transfer: MlTransfer | null
}

/** A row decision of Pavel's: what it claims. */
interface Claim {
  kind: 'one' | 'split' | 'partial' | 'cover' | 'link' | 'forced'
  row: Transaction // the head row for a cover
  leg: ShortId
  covers?: { row: Transaction; leg: ShortId }[]
}

/** A review line before its ticks: everything but `ticked`, with what the shaper needs. */
interface Shown {
  ref: string
  refs: string[]
  items: Item[]
  group: ReviewGroup
  reason: WaitReason | null
  why: string
  default_text: string | null
  choices: Decision[]
  preselected: Decision | null
  candidates: Candidate[]
  missing: Missing[]
  highlight: boolean
  account_id: ShortId | null
  recorded: ImportLine | null
  transaction_deleted: boolean
  preview: Transaction | null
  fold: MoneyLoverFold | null
  mode: MoneyLoverLineView['mode']
  missing_line: UUID | null
  compare: MoneyLoverCompare[]
  offers: MoneyLoverOffer[]
  waits_on: PromptKey[]
  outcome: MoneyLoverOutcome | null
  proposed: MoneyLoverLineView['proposed']
  by: 'app' | 'pavel'
  /** Ticked when nothing says otherwise. */
  ticks: boolean
  /** The choice the tick is read from (a staged line's, or `missingChoices`). */
  tickChoice: LineChoice | null
  /** A new row that waits only for its MoneyLover categories (`MoneyLoverLineView.waits_to_create`). */
  waits_to_create?: true
}

// ---------- the review ----------

/** Empty when `s.moneylover` is absent. Pure: the store calls it after the bank review. */
export function buildMoneyLoverReview(s: ReviewSnapshot): MoneyLoverReviewBuilt {
  const ml = s.moneylover
  if (ml === undefined) {
    return {
      lines: [],
      prompts: [],
      suggestions: new Map(),
      transferCategories: new Set(),
      parts: new Map(),
      refused: new Map(),
      held: new Set(),
    }
  }
  return new Builder(s).build()
}

/** The bank review with the MoneyLover lines after its own: counts summed (a folded line counts in no group), prompts and new_tags joined, `before` the bank's. */
export function joinReviews(bank: Review, ml: MoneyLoverReview): Review {
  const counts = { ...bank.counts }
  for (const l of ml.lines) if (l.ml?.fold == null) counts[l.group] += 1
  const prompts = [...bank.prompts]
  for (const p of ml.prompts) {
    if (!prompts.some((q) => JSON.stringify(q) === JSON.stringify(p))) prompts.push(p)
  }
  return {
    lines: [...bank.lines, ...ml.lines],
    counts,
    prompts,
    before: bank.before,
    new_tags: bank.new_tags,
  }
}

/** Why the line `ref`'s stored row decision did not stand in `ml` (the leg taken, another account, gone); null when it did. */
export function moneyLoverRowRefusal(ref: string, ml: MoneyLoverReview): string | null {
  return (ml as Partial<MoneyLoverReviewBuilt>).refused?.get(ref) ?? null
}

class Builder {
  readonly ml: NonNullable<ReviewSnapshot['moneylover']>
  readonly resolve: (id: ShortId) => ShortId | null
  readonly feeCategory: ShortId | null
  readonly accounts: Map<string, Account>
  readonly rows = new Map<string, Transaction>()
  readonly parts: Map<UUID, PartView[]>
  readonly categoryRules = new Map<string, ImportRule>()
  readonly zones = new Map<string, ZoneContext>()
  readonly mapped = new Set<ShortId>()

  items: Item[] = []
  byRef = new Map<string, Item>()
  byLine = new Map<ParsedLine, Item>()
  keys: MlKeys = { keyed: new Map(), unpaired: [], uncertain: new Set() }
  missing: ImportLine[] = []
  missingIds = new Set<UUID>()
  takenFor = new Map<string, string>() // missing line id → the ref that replaces it (R8, S2)
  judge: (line: ImportLine) => UUID | null = () => null
  older = new Set<UUID>()
  held = new Set<string>()
  twice = new Map<UUID, ImportLine[]>()
  twiceLines = new Set<string>()
  claimed = new Set<string>() // legs Pavel's decisions take (one-to-one, splits, covers)
  reserved = new Set<string>() // legs of partial splits: no match takes them, a group may
  matchTaken = new Set<string>() // legs the matching gave a line
  groups: MlGroup[] = []
  wholeGroups = new Map<string, MlGroup>() // by head ref
  groupsOf = new Map<string, MlGroup[]>() // by ref
  contestedLeg = new Set<string>() // legs no proposal on which is preselected
  rowOrGroup = new Map<MlGroup, string[]>() // a grouping only its members' own rows compete with: those members
  refused = new Map<string, string>()
  shown: Shown[] = []
  handled = new Set<string>()

  constructor(readonly s: ReviewSnapshot) {
    this.ml = s.moneylover!
    this.resolve = tagResolver(s.tags)
    this.feeCategory = resolvedAnswers(s.answers, this.resolve).fee
    this.accounts = new Map(s.accounts.map((a) => [a.id as string, a]))
    for (const row of this.ml.rows) if (row.deleted_at_utc === null) this.rows.set(row.id, row)
    this.parts = moneyLoverParts(s)
    for (const rule of s.rules) {
      if (rule.deleted_at_utc !== null || rule.pattern.type !== 'ml_category') continue
      this.categoryRules.set(rule.pattern.name, rule)
    }
    for (const views of this.parts.values()) {
      for (const p of views) {
        if (p.answer !== null && 'account_id' in p.answer) this.mapped.add(p.answer.account_id)
      }
    }
  }

  // ---------- reads ----------

  /** A MoneyLover category mapped: a live app category, null "No category", undefined unanswered or deleted since. */
  categoryOf(name: string): ShortId | null | undefined {
    const rule = this.categoryRules.get(name)
    if (rule === undefined) return undefined
    const id = rule.outcome.category_id
    if (id === undefined) return null
    return this.resolve(id) ?? undefined
  }

  /** The fee part the row's statement line names (`written.fee_part`), as a part. */
  feePartOf(row: Transaction): CategoryPart | null {
    for (const l of this.ml.statementLines.get(row.id) ?? []) {
      const fee = writtenOf(l).fee_part
      if (fee !== undefined)
        return {
          category_id: fee.category_id,
          amount__from: fee.amount__from,
          amount__to: fee.amount__to,
        }
    }
    return null
  }

  wctx(row: Transaction): WriteContext {
    return { resolve: this.resolve, feeCategory: this.feeCategory, feePart: this.feePartOf(row) }
  }

  /** Whether a live statement line holds the row (O5: the bank's row). */
  bankHolds(row: Transaction): boolean {
    return (this.ml.statementLines.get(row.id) ?? []).some(
      (l) =>
        l.deleted_at_utc === null &&
        (STATEMENT_SOURCES as readonly string[]).includes(l.source) &&
        l.transaction_id === row.id,
    )
  }

  zoneOf(item: Item): string {
    let ctx = this.zones.get(item.file.id)
    if (ctx === undefined) {
      ctx = {
        rows: this.ml.rows,
        journeys: this.s.journeys,
        statementZone: item.file.zone || this.ml.homeZone,
        zoneAt: this.s.zoneAt,
        tolerances: DEFAULT_TOLERANCES,
      }
      this.zones.set(item.file.id, ctx)
    }
    return zoneFor(mlLineAt(item.line), ctx).value
  }

  accountName(id: ShortId | null): string {
    return id === null ? '' : (this.accounts.get(id)?.name ?? '')
  }

  /** The live MoneyLover line holding a leg, other than `except`, for the words of a refusal. */
  holderOf(key: string, except: ReadonlySet<string> = new Set()): ImportLine | null {
    const ignored = ignoredChanges(this.ml.recorded)
    for (const l of this.ml.recorded) {
      if (!isLiveMl(l) || this.missingIds.has(l.id) || except.has(l.id)) continue
      if (l.state === 'replaced' && !ignored.has(l.id)) continue
      if (l.transaction_id !== null && legKey(l.transaction_id, legOfRecorded(l)) === key) return l
      for (const c of writtenOf(l).covers ?? [])
        if (legKey(c.transaction_id, c.leg) === key) return l
    }
    return null
  }

  /** The leg of `row` a decision of `item` takes: on its own account, else on another mapped account (M6). */
  legFor(row: Transaction, item: Item): ShortId | null {
    if (item.account !== null && hasLeg(row, item.account, item.line.amount)) return item.account
    for (const account of this.mapped) {
      if (hasLeg(row, account, item.line.amount)) return account
    }
    return null
  }

  /**
   * The recorded line a replacing line's write reads as its baseline (`WriteLine.recorded`): the
   * one line it replaces (its own old line, R8; the row moved to another account, R8a). A line
   * taking the place of several (a split merged into one row in MoneyLover, even when R8 paired it
   * with one of them) is new to the row: no baseline, so the row's note and parts stay its own,
   * MoneyLover's offered as on a first import, never rewritten as one member's edit.
   */
  replacedLine(x: Item): ImportLine | null {
    if (x.replaces.length !== 1) return null
    return this.ml.recorded.find((l) => l.id === x.replaces[0]) ?? null
  }

  /** By leg, the missing lines (not replaced, not skipped) that hold it: their transaction's leg and their `covers`. */
  missingHolders(): Map<string, ImportLine[]> {
    if (this.missingByLeg !== null) return this.missingByLeg
    const out = new Map<string, ImportLine[]>()
    for (const l of this.missing) {
      if (l.state === 'replaced' || l.state === 'skipped') continue
      if (l.transaction_id !== null) push(out, legKey(l.transaction_id, legOfRecorded(l)), l)
      for (const c of writtenOf(l).covers ?? []) push(out, legKey(c.transaction_id, c.leg), l)
    }
    this.missingByLeg = out
    return out
  }
  private missingByLeg: Map<string, ImportLine[]> | null = null

  /**
   * What keeps `item` off a leg held only by missing lines (S2): a holder another line takes the
   * place of (R8 paired it with the edited row's own line, or Pavel's decision or a split took it),
   * with that line's ref; null when the item may take the leg. The line that takes the leg replaces
   * every free holder of it in its own outcome (`replacing`), so no old line goes on holding it
   * beside the new one (T18 seeds 385, 832; a split merged into one row in MoneyLover, Q1).
   */
  missingBlocker(item: Item | null, key: string): { holder: ImportLine; by: string } | null {
    for (const h of this.missingHolders().get(key) ?? []) {
      const by = this.takenFor.get(h.id)
      if (by !== undefined && by !== item?.ref) return { holder: h, by }
    }
    return null
  }

  /** The words of a refusal for a leg a blocker keeps: the line that takes its place, as it is now. */
  blockedWords(blocker: { holder: ImportLine; by: string }): string {
    const by = this.byRef.get(blocker.by)
    return by === undefined ? REFUSAL.takenBy(null, null) : REFUSAL.takenBy(by.line.text, by.day)
  }

  /**
   * Whether a split's members may take a leg held only by missing lines: each holder is one a
   * member takes the place of already, or a free one, given to the head; a holder another line
   * takes the place of keeps them off (it is returned).
   */
  splitBlocker(members: readonly Item[], key: string): { holder: ImportLine; by: string } | null {
    const refs = new Set(members.map((m) => m.ref))
    const holders = this.missingHolders().get(key) ?? []
    for (const h of holders) {
      const by = this.takenFor.get(h.id)
      if (by !== undefined && !refs.has(by)) return { holder: h, by }
    }
    const head = members[0]!
    for (const h of holders) {
      if (this.takenFor.has(h.id)) continue
      head.replaces.push(h.id)
      this.takenFor.set(h.id, head.ref)
      push(this.splitGiven, head, h.id)
    }
    return null
  }
  /** The missing lines `splitBlocker` gave split members: given back when the split loses its leg. */
  private splitGiven = new Map<Item, UUID[]>()

  // ---------- 1–3: items, keys, folds ----------

  collect(): void {
    const ml = this.ml
    const files = new Map(ml.files.map((f, i) => [f.id as string, { f, i }]))
    for (const staged of ml.lines) {
      const at = files.get(staged.file_id)
      const line = staged.line
      if (at === undefined || line.source !== MONEYLOVER_SOURCE || line.date === null) continue
      const part = this.parts.get(at.f.id)?.find((p) => p.key === partKeyOf(line)) ?? null
      const answer = part?.answer ?? null
      let account: ShortId | null = null
      let mode: Item['mode'] = null
      let fold: MoneyLoverFold | null = null
      if (answer === null || 'line_by_line' in answer) fold = 'account_asked'
      else if ('ignore' in answer) {
        fold = 'account_ignored'
        mode = 'ignore'
      } else {
        account = answer.account_id
        mode = answer.mode ?? 'augment'
      }
      const item: Item = {
        ref: staged.ref,
        staged,
        line,
        file: at.f,
        order: at.i * 1_000_000 + line.position,
        part,
        account,
        mode,
        choice: staged.choice,
        day: line.date,
        category: this.categoryOf(line.ml?.category ?? ''),
        key: null,
        fold,
        older: false,
        adjustment: line.ml?.adjustment === true,
        seen: null,
        readded: false,
        uncertain: false,
        earlier: null,
        r8: null,
        r8Candidates: null,
        replaces: [],
        r8Update: null,
        claim: null,
        match: null,
        appMatch: null,
        m6a: null,
        transfer: null,
      }
      this.items.push(item)
    }
    this.items.sort((a, b) => a.order - b.order || compareText(a.ref, b.ref))
    for (const item of this.items) {
      this.byRef.set(item.ref, item)
      this.byLine.set(item.line, item)
    }
  }

  private leftSets = new Map<string, ReadonlySet<string>>()
  /** The recorded lines `file` left staging as at an earlier Import: its rows already (`MlKeyInput.left`). */
  leftOf(file: StagedFile): ReadonlySet<string> {
    let set = this.leftSets.get(file.id)
    if (set === undefined) {
      set = new Set<string>(file.left_lines ?? [])
      this.leftSets.set(file.id, set)
    }
    return set
  }

  keyAll(): void {
    const inputs = this.items
      .filter((i) => i.account !== null)
      .map((i) => ({
        ref: i.ref,
        account_id: i.account!,
        line: i.line,
        file_order: i.line.position,
        left: this.leftOf(i.file),
      }))
    const keys = keyMoneyLover(inputs, this.ml.recorded)
    // R12 "It is a new row": the line takes a new occurrence of its key; the line it was paired
    // with by order is missing.
    const keyed = new Map(keys.keyed)
    const unpaired = [...keys.unpaired]
    for (const ref of keys.uncertain) {
      const item = this.byRef.get(ref)
      const k = keyed.get(ref)
      if (item?.choice?.ml?.order !== 'new' || k === undefined || k.recorded === null) continue
      const taken = new Set<number>()
      for (const l of this.ml.recorded) {
        if (isLiveMl(l) && l.account_id === k.account_id && l.line_key === k.line_key)
          taken.add(l.occurrence)
      }
      for (const o of keyed.values()) {
        if (o.account_id === k.account_id && o.line_key === k.line_key) taken.add(o.occurrence)
      }
      let n = 1
      while (taken.has(n)) n++
      unpaired.push(k.recorded)
      keyed.set(ref, {
        ...k,
        occurrence: n,
        id: importLineId(MONEYLOVER_SOURCE, k.account_id, k.line_key, n),
        paired: null,
        recorded: null,
      })
    }
    this.keys = { keyed, unpaired, uncertain: keys.uncertain }
    for (const item of this.items) item.key = this.keys.keyed.get(item.ref) ?? null
  }

  reimportContext(): void {
    const ml = this.ml
    const keyedStaged = ml.lines.filter((l) => this.keys.keyed.has(l.ref))
    this.older = olderExports(ml.files, keyedStaged, ml.recorded, this.keys)
    this.judge = missingWindow(ml.files, keyedStaged, ml.recorded, this.keys)
    this.missing = missingLines(this.keys, ml.recorded, this.judge)
    this.missingIds = new Set(this.missing.map((l) => l.id))
    this.held = heldLegs(ml.recorded, this.missingIds)
    this.twice = heldTwice(ml.recorded, ml.rows)
    // `heldTwice` takes joined lines that all hold one leg as one split; they are one only when
    // they add up to it (a sync can leave two lines of one key on one row, T18 seed 61).
    for (const [row, lines] of splitsNotAddingUp(ml.recorded, this.rows)) {
      if (!this.twice.has(row)) this.twice.set(row, lines)
    }
    for (const lines of this.twice.values()) for (const l of lines) this.twiceLines.add(l.id)
    for (const item of this.items) {
      item.older = this.older.has(item.file.id)
      if (item.key === null || item.fold !== null) continue
      if (waitsForStagedStatement({ account: item.account!, day: item.day }, ml.stagedStatement)) {
        item.fold = 'waits_for_statement'
      }
    }
  }

  // ---------- 4: seen lines and R8 ----------

  seenAndEdited(): void {
    const renames = renamesOf(
      this.ml.lines.filter((l) => this.keys.keyed.has(l.ref)),
      this.keys,
    )
    for (const item of this.items) {
      const rec = item.key?.recorded ?? null
      if (rec === null) continue
      if (this.keys.uncertain.has(item.ref) && item.choice?.ml?.order !== 'take') {
        item.uncertain = true
        continue
      }
      const row = rec.transaction_id === null ? null : (this.rows.get(rec.transaction_id) ?? null)
      const seen = seenOutcome(
        item.line,
        rec,
        row,
        this.resolve,
        row === null ? null : this.feePartOf(row),
        item.older,
      )
      if (seen.kind === 'readded') item.readded = true
      else item.seen = seen
    }
    const asFresh = (i: Item): MlFresh => ({ ref: i.ref, line: i.line, account: i.account! })
    const fresh = this.items.filter((i) => i.key !== null && i.key.recorded === null)
    const earlier = earlierForms(fresh.filter((i) => i.older).map(asFresh), this.ml.recorded)
    for (const [ref, line] of earlier) this.byRef.get(ref)!.earlier = line
    const open = fresh.filter((i) => i.earlier === null)
    const pairs = editedPairs(open.map(asFresh), this.missing, renames)
    const candidates = editedCandidates(open.map(asFresh), this.missing, renames)
    for (const item of open) {
      const old = pairs.get(item.ref)
      if (old !== undefined) {
        item.r8 = old
        this.takenFor.set(old.id, item.ref)
        continue
      }
      const fits = candidates.get(item.ref)
      // Several old lines fit: a line Add made, or one ignored, must not come in again by itself.
      if (fits !== undefined && fits.some((l) => l.state !== 'joined')) item.r8Candidates = fits
    }
    // What each R8 pair does (MLOVER-03.5–03.8).
    for (const item of open) {
      const old = item.r8
      if (old === null || old.state === 'skipped') continue
      item.replaces = [old.id]
      if (old.state !== 'imported' || old.transaction_id === null) continue
      const row = this.rows.get(old.transaction_id)
      if (row === undefined) continue // its row is gone: the line comes in afresh
      if (this.bankHolds(row)) {
        // MLOVER-03.6: the bank's amount wins; the line takes the row as an augment would.
        item.claim = { kind: 'forced', row, leg: legOfRecorded(old) }
      } else item.r8Update = row
    }
  }

  // ---------- 5: Pavel's decisions ----------

  /** Whether `item` is a fresh line a decision or the matching may give a row. */
  open(item: Item): boolean {
    return (
      item.key !== null &&
      item.fold === null &&
      item.seen === null &&
      !item.uncertain &&
      item.earlier === null &&
      !(item.r8 !== null && item.r8.state === 'skipped') &&
      item.r8Update === null
    )
  }

  refuse(item: Item, why: string): void {
    this.refused.set(item.ref, why)
  }

  decisions(): void {
    // Row claims, then which of them stand.
    const byLeg = new Map<string, Item[]>()
    const splitMembers = new Map<string, Item[]>()
    for (const item of this.items) {
      if (!this.open(item) || item.claim !== null) continue
      // "These rows are one charge" taken from a group's offer: the decision add of that row; "Your
      // … alone" taken on a line that is this row or this group: the decision pick of its own row.
      const join = item.choice?.ml?.join
      const alone = item.choice?.ml?.alone
      const d: Decision | undefined =
        item.choice?.decision ??
        (join !== undefined
          ? { kind: 'add', transaction_id: join, use_bank_amount: false }
          : alone !== undefined
            ? PICK(alone)
            : undefined)
      const covers = item.choice?.ml?.covers
      if (covers !== undefined && covers.length > 0 && d?.kind !== 'ignore') {
        const legs: { row: Transaction; leg: ShortId }[] = []
        let why: string | null = null
        for (const id of covers) {
          const row = this.rows.get(id)
          if (row === undefined) why ??= REFUSAL.gone
          else if (!hasLeg(row, item.account!, item.line.amount)) why ??= REFUSAL.otherAccount
          else legs.push({ row, leg: item.account! })
        }
        if (why === null) {
          const sum = sumOf(legs.map((l) => absOf(legAmount(l.row, l.leg))))
          if (compareDecimals(sum, absOf(item.line.amount)) !== 0) why = REFUSAL.coverSum
        }
        if (why === null) {
          for (const l of legs) {
            const key = legKey(l.row.id, l.leg)
            const blocker = this.missingBlocker(item, key)
            if (blocker !== null) {
              why = this.blockedWords(blocker)
              break
            }
            if (this.held.has(key)) {
              const holder = this.holderOf(key)
              why = REFUSAL.heldBy(holder === null ? null : lastSeen(holder))
              break
            }
          }
        }
        if (why !== null) {
          this.refuse(item, why)
          continue
        }
        const sorted = [...legs].sort((a, b) => compareText(a.row.id, b.row.id))
        item.claim = { kind: 'cover', row: sorted[0]!.row, leg: sorted[0]!.leg, covers: sorted }
        for (const l of sorted) push(byLeg, legKey(l.row.id, l.leg), item)
        continue
      }
      if (d === undefined || (d.kind !== 'add' && d.kind !== 'pick')) continue
      const row = this.rows.get(d.transaction_id)
      if (row === undefined) {
        this.refuse(item, REFUSAL.gone)
        continue
      }
      const leg = this.legFor(row, item)
      if (leg === null) {
        const other =
          item.account !== null &&
          (row.account_id__from === item.account || row.account_id__to === item.account)
        this.refuse(
          item,
          other ? REFUSAL.otherSide(item.line.amount.value < 0) : REFUSAL.otherAccount,
        )
        continue
      }
      const key = legKey(row.id, leg)
      const amount = absOf(item.line.amount)
      const total = absOf(legAmount(row, leg))
      const member =
        d.kind === 'add' &&
        compareDecimals(amount, total) < 0 &&
        !withinUnit(amount, total, item.line.amount.currency)
      // A split's members are checked against the leg's missing holders as one group, below.
      const blocker = member ? null : this.missingBlocker(item, key)
      if (blocker !== null) {
        this.refuse(item, this.blockedWords(blocker))
        continue
      }
      if (this.held.has(key)) {
        const holder = this.holderOf(key)
        this.refuse(item, REFUSAL.heldBy(holder === null ? null : lastSeen(holder)))
        continue
      }
      item.claim = { kind: member ? 'split' : 'one', row, leg }
      if (member) push(splitMembers, key, item)
      else push(byLeg, key, item)
    }
    // A split's members: all of them decided onto one leg, adding up to it within one minor unit.
    for (const [key, members] of splitMembers) {
      const first = members[0]!
      const total = absOf(legAmount(first.claim!.row, first.claim!.leg))
      const sum = sumOf(members.map((m) => absOf(m.line.amount)))
      const currency = first.line.amount.currency
      const scales = members.map((m) => m.line.amount.scale)
      const exact =
        members.length >= 2 &&
        members.length <= ML_TOLERANCES.splitMax &&
        (compareDecimals(sum, total) === 0 ||
          compareDecimals(
            absDecimal(minus(sum, total)),
            minorUnit(currency, [total.scale, ...scales]),
          ) <= 0)
      if (exact) {
        // The leg's missing holders: each the old line of a member (R8), or taken by a member that
        // replaces none yet; a holder another line keeps, or more holders than members, refuses.
        const blocker = this.splitBlocker(members, key)
        if (blocker !== null) {
          for (const m of members) {
            this.refuse(m, this.blockedWords(blocker))
            m.claim = null
          }
          continue
        }
        for (const m of members) push(byLeg, key, m)
        continue
      }
      if (compareDecimals(sum, total) > 0) {
        for (const m of members) {
          this.refuse(m, REFUSAL.tooMuch)
          m.claim = null
        }
        continue
      }
      for (const m of members) m.claim = { ...m.claim!, kind: 'partial' }
      this.reserved.add(key)
    }
    // A leg two claims take (two lines, or a line and a split): none of them stands. The store
    // asks before it stores a decision, so it refuses the newer one and the older stays.
    const groupOf = (c: Item) => (c.claim!.kind === 'split' ? 'split' : c.ref)
    const lost = new Set<Item>()
    for (const claimants of byLeg.values()) {
      if (new Set(claimants.map(groupOf)).size <= 1) continue
      for (const c of claimants) {
        const other = claimants.find((o) => groupOf(o) !== groupOf(c))!
        if (!lost.has(c)) this.refuse(c, REFUSAL.takenBy(other.line.text, other.day))
        lost.add(c)
      }
    }
    for (const item of lost) {
      item.claim = null
      // A split that lost its leg gives back the missing lines it was given (S3).
      for (const id of this.splitGiven.get(item) ?? []) {
        item.replaces = item.replaces.filter((x) => x !== id)
        this.takenFor.delete(id)
      }
    }
    // What stands: its legs are Pavel's, and a leg held only by a missing line is replaced (S2).
    for (const item of this.items) {
      const c = item.claim
      if (c === null || c.kind === 'partial') continue
      const legs =
        c.kind === 'cover'
          ? c.covers!.map((l) => legKey(l.row.id, l.leg))
          : [legKey(c.row.id, c.leg)]
      for (const key of legs) this.claimed.add(key)
      this.replacing(item, legs)
    }
    // A row decision on a line seen before or folded takes nothing.
    for (const item of this.items) {
      const d = item.choice?.decision
      if (d === undefined || (d.kind !== 'add' && d.kind !== 'pick') || this.open(item)) continue
      if (item.r8Update !== null || item.uncertain) continue
      this.refuse(item, item.fold !== null ? REFUSAL.folded : REFUSAL.seen)
    }
  }

  /** S2: a line taking a leg held only by missing lines replaces every one of them not yet taken (R8, R8a, Q1). */
  replacing(item: Item, legs: readonly string[]): void {
    for (const key of legs) {
      for (const h of this.missingHolders().get(key) ?? []) {
        if (this.takenFor.has(h.id)) continue
        item.replaces.push(h.id)
        this.takenFor.set(h.id, item.ref)
      }
    }
  }

  // ---------- 5: one-to-one matching ----------

  matchLine(i: Item): MlMatchLine {
    return {
      ref: i.ref,
      account: i.account!,
      day: i.day,
      amount: i.line.amount,
      mode: i.mode as MoneyLoverMode,
      file_order: i.line.position,
      adjustment: i.adjustment,
    }
  }

  /** Legs a missing line holds whose place another line takes (`missingBlocker` for every line but that one). */
  blockedLegs(): Set<string> {
    const out = new Set<string>()
    for (const [key, holders] of this.missingHolders()) {
      if (holders.some((h) => this.takenFor.has(h.id))) out.add(key)
    }
    return out
  }

  matching(): void {
    const rows = this.ml.rows
    const blocked = this.blockedLegs()
    const heldForMatch = new Set([...this.held, ...this.claimed, ...this.reserved, ...blocked])
    const lines = this.items.filter(
      (i) =>
        this.open(i) &&
        i.claim === null &&
        !i.adjustment &&
        i.r8Candidates === null &&
        !this.decidedOtherwise(i),
    )
    // The lines of rows edited in MoneyLover first, each with its old line's legs open to it alone
    // ("may take its old leg", R8); then the rest, those legs and what the first took held.
    const edited = lines.filter((i) => i.r8 !== null)
    const results = new Map<string, MlMatch>()
    const takenFirst = new Set<string>()
    for (const i of edited) {
      const own = new Set(
        [...this.missingHolders()].flatMap(([key, hs]) =>
          // A leg a present line holds too stays held: only missing lines give way.
          hs.some((h) => h.id === i.r8!.id) &&
          !this.held.has(key) &&
          this.missingBlocker(i, key) === null
            ? [key]
            : [],
        ),
      )
      const held = new Set([...heldForMatch, ...takenFirst].filter((k) => !own.has(k)))
      const m = matchMoneyLover([this.matchLine(i)], rows, held, this.mapped).get(i.ref)
      if (m === undefined) continue
      results.set(i.ref, m)
      if (m.kind === 'match') takenFirst.add(legKey(m.transaction_id, m.leg))
    }
    const rest = lines.filter((i) => i.r8 === null)
    for (const [ref, m] of matchMoneyLover(
      rest.map((i) => this.matchLine(i)),
      rows,
      new Set([...heldForMatch, ...takenFirst]),
      this.mapped,
    )) {
      results.set(ref, m)
    }
    for (const i of lines) {
      i.match = results.get(i.ref) ?? { kind: 'none' }
      i.appMatch = i.match
      if (i.match.kind === 'match') {
        const key = legKey(i.match.transaction_id, i.match.leg)
        this.matchTaken.add(key)
        this.replacing(i, [key])
      }
    }
    // What the matching would have given the lines Pavel decided, for the decision log.
    const decided = this.items.filter(
      (i) => this.open(i) && !i.adjustment && (i.claim !== null || this.decidedOtherwise(i)),
    )
    if (decided.length > 0) {
      const app = matchMoneyLover(
        decided.map((i) => this.matchLine(i)),
        rows,
        new Set([...this.held, ...this.matchTaken]),
        this.mapped,
      )
      for (const i of decided) i.appMatch = app.get(i.ref) ?? { kind: 'none' }
    }
  }

  /** A decision that takes no row: Ignore, "Add as a new row", a new transfer. */
  decidedOtherwise(i: Item): boolean {
    const d = i.choice?.decision?.kind
    return d === 'ignore' || d === 'separate' || d === 'new_transfer'
  }

  /** "Add as a new row" or a new transfer. */
  addsAsNew(i: Item): boolean {
    const d = i.choice?.decision?.kind
    return d === 'separate' || d === 'new_transfer'
  }

  // ---------- 6: groups and M6a ----------

  groupLine(i: Item): GroupLine {
    return {
      ref: i.ref,
      account: i.account!,
      day: i.day,
      amount: i.line.amount,
      note: mlNote(i.line),
      file_order: i.line.position,
      transfer: (i.line.ml?.transfer ?? null) !== null,
    }
  }

  grouping(): void {
    // A MoneyLover transfer row groups only with the app's transfers, a plain row only with the
    // app's other rows (`findGroups`, the groups fix of the acceptance re-run).
    const lines = this.items.filter(
      (i) =>
        this.open(i) &&
        !i.adjustment &&
        i.r8Candidates === null &&
        ((i.claim === null &&
          !this.decidedOtherwise(i) &&
          i.match !== null &&
          i.match.kind !== 'match') ||
          i.claim?.kind === 'partial'),
    )
    const taken = new Set([...this.held, ...this.claimed, ...this.matchTaken])
    // A leg whose missing holders another line takes the place of stays out, unless that line is
    // one of the lines a group may hold (an edited row's line, a partial split's member).
    const groupRefs = new Set(lines.map((i) => i.ref))
    const blocked = new Set(
      [...this.blockedLegs()].filter((key) =>
        (this.missingHolders().get(key) ?? []).some((h) => {
          const by = this.takenFor.get(h.id)
          return by !== undefined && !groupRefs.has(by)
        }),
      ),
    )
    const legs: FreeLeg[] = []
    for (const row of this.rows.values()) {
      for (const side of ['from', 'to'] as const) {
        const account = side === 'from' ? row.account_id__from : row.account_id__to
        if (account === null || !this.mapped.has(account)) continue
        if (taken.has(legKey(row.id, account)) || blocked.has(legKey(row.id, account))) continue
        const amount = side === 'from' ? row.amount__from : row.amount__to
        legs.push({
          transaction_id: row.id,
          account,
          day: rowDay(row),
          amount: side === 'from' ? { ...amount, value: -amount.value } : amount,
          merchant_id: row.merchant_id,
          bank_text: this.ml.statementLines.get(row.id)?.[0]?.text_match ?? null,
          transfer: row.account_id__from !== null && row.account_id__to !== null,
        })
      }
    }
    const groupLines = lines.map((i) => this.groupLine(i))
    const found = findGroups(groupLines, legs)
    const all: MlGroup[] = [...found.groups, ...found.contested.flat()]
    // M6a: an exact match whose note names the total of another leg a split with it completes.
    // `splitHint` reads only legs within a day of the line and lines within a day of such a leg:
    // each line is given its own account's, by day, so a dense account costs no more per line.
    const legsByDay = new Map<string, FreeLeg[]>()
    for (const leg of legs) push(legsByDay, `${leg.account}|${dayNumber(leg.day)}`, leg)
    const linesByDay = new Map<string, GroupLine[]>()
    for (const l of groupLines) push(linesByDay, `${l.account}|${dayNumber(l.day)}`, l)
    const around = <T>(map: Map<string, T[]>, account: ShortId, day: number, reach: number) => {
      const out: T[] = []
      for (let d = day - reach; d <= day + reach; d++)
        out.push(...(map.get(`${account}|${d}`) ?? []))
      return out
    }
    for (const i of this.items) {
      if (i.match?.kind !== 'match' || i.claim !== null) continue
      const day = dayNumber(i.day)
      const hint = splitHint(
        { ref: i.ref, transaction_id: i.match.transaction_id },
        this.groupLine(i),
        around(linesByDay, i.account!, day, 2),
        around(legsByDay, i.account!, day, 1),
      )
      if (hint !== null) {
        i.m6a = hint
        all.push(hint)
      }
    }
    this.groups = all
    for (const g of all) for (const ref of refsOfGroup(g)) push(this.groupsOf, ref, g)
    // A proposal's leg in a group, two proposals on one leg: none of them is preselected (I1, T8 call 8).
    const proposedLegs = new Map<string, number>()
    for (const i of this.items) {
      if (i.match?.kind === 'proposed') {
        const key = legKey(i.match.transaction_id, i.match.leg)
        proposedLegs.set(key, (proposedLegs.get(key) ?? 0) + 1)
      }
    }
    const legsOf = new Map<MlGroup, string[]>(all.map((g) => [g, this.legsOfGroup(g)]))
    const groupsOnLeg = new Map<string, number>()
    for (const keys of legsOf.values()) {
      for (const key of keys) groupsOnLeg.set(key, (groupsOnLeg.get(key) ?? 0) + 1)
    }
    for (const [key, n] of proposedLegs)
      if (n > 1 || groupsOnLeg.has(key)) this.contestedLeg.add(key)
    // M11: only another grouping sharing a line or a leg contests a grouping (an M6a hint always
    // names its total, `splitHint`). A member's own one-to-one row outside the grouping (M3–M6,
    // M4, M5a, M6a's match) makes it "this row or this group". A member's row that is the
    // grouping's own (a member near its own charge), or another line's proposal on one of its legs,
    // competes with no grouping: the grouping is shown whole, nothing preselected on that leg
    // (the groups fix of the acceptance re-run). Else each of its lines is shown with every
    // grouping and row it fits, none chosen (I1).
    for (const g of all) {
      const refs = refsOfGroup(g)
      const keys = legsOf.get(g)!
      const rivalled =
        refs.some((ref) => this.groupsOf.get(ref)!.length > 1) ||
        keys.some((key) => groupsOnLeg.get(key)! > 1)
      const alone = refs.filter((ref) => this.rowsBeside(this.byRef.get(ref)!, g).length > 0)
      if (!rivalled && alone.length === 0) {
        this.wholeGroups.set(refs[0]!, g)
        continue
      }
      for (const key of keys) this.contestedLeg.add(key)
      if (!rivalled) this.rowOrGroup.set(g, alone)
    }
  }

  /** The rows a member's own one-to-one match names (M6a's match, M3–M6, M4, M5a) outside group `g`. */
  rowsBeside(i: Item, g: MlGroup): UUID[] {
    const m = i.match
    const ids =
      m === null || m.kind === 'none'
        ? []
        : m.kind === 'ambiguous'
          ? m.candidates
          : [m.transaction_id]
    const own: readonly UUID[] = g.kind === 'split' ? [g.transaction_id] : g.transaction_ids
    return ids.filter((id) => !own.includes(id))
  }

  /** The legs a group takes: a split its row's leg; a cover each row's leg on its line's account. */
  legsOfGroup(g: MlGroup): string[] {
    if (g.kind === 'split') return [legKey(g.transaction_id, g.leg)]
    const account = this.byRef.get(g.ref)!.account!
    return g.transaction_ids.map((id) => legKey(id, account))
  }

  // ---------- 7: transfers ----------

  transferIdOf(i: Item): UUID {
    return i.key?.id ?? nameBasedId('moneylover-unkeyed', i.ref)
  }

  transfers(): void {
    const sides: TransferSide[] = []
    const chosen = new Map<UUID, UUID>()
    for (const i of this.items) {
      const partner = i.choice?.ml?.partner
      if (partner !== undefined) chosen.set(this.transferIdOf(i), partner)
      sides.push(this.sideOf(i))
    }
    const out = transferOutcomes(
      sides,
      this.ml.rows,
      (line) => this.zoneOf(this.byLine.get(line)!),
      {
        categoryOf: (line) => this.categoryOf(line.ml?.category ?? ''),
        held: this.held,
        chosen,
      },
    )
    for (const i of this.items) i.transfer = out.get(i.ref) ?? { kind: 'alone' }
  }

  /** The side `transferOutcomes` reads (T12's contract for T16). */
  sideOf(i: Item): TransferSide {
    const base = {
      ref: i.ref,
      id: this.transferIdOf(i),
      line: i.line,
      occurrence: i.key?.occurrence ?? 0,
    }
    const ignored = (): TransferSide => ({
      ...base,
      account: null,
      mode: 'ignore',
      match: { kind: 'none' },
      outcome: 'unmatched',
    })
    if (i.fold === 'account_ignored') return ignored()
    if (i.fold === 'account_asked') {
      return { ...base, account: null, mode: null, match: { kind: 'none' }, outcome: 'unmatched' }
    }
    const own = { ...base, account: i.account, mode: i.mode }
    const matched = (row: UUID, leg: ShortId): TransferSide => ({
      ...own,
      match: { kind: 'match', transaction_id: row, leg, how: 'exact' },
      outcome: 'matched',
    })
    const waits: TransferSide = { ...own, match: i.match ?? { kind: 'none' }, outcome: 'waits' }
    if (i.fold !== null) return waits
    if (i.earlier !== null) return ignored()
    if (i.seen !== null) {
      const rec = i.key!.recorded!
      if (
        rec.state === 'skipped' ||
        rec.transaction_id === null ||
        !this.rows.has(rec.transaction_id)
      )
        return ignored()
      return matched(rec.transaction_id, legOfRecorded(rec))
    }
    if (i.uncertain || i.r8Update !== null || i.r8Candidates !== null) return waits
    if (i.r8?.state === 'skipped') return ignored()
    if (i.choice?.decision?.kind === 'ignore') return ignored()
    const c = i.claim
    if (c !== null) {
      if (c.kind === 'partial') return waits
      return matched(c.row.id, c.leg)
    }
    if (this.decidedOtherwise(i)) return { ...own, match: { kind: 'none' }, outcome: 'unmatched' }
    if (this.groupsOf.has(i.ref)) return waits
    const m = i.match ?? { kind: 'none' }
    if (m.kind === 'match') return i.m6a !== null ? waits : matched(m.transaction_id, m.leg)
    if (m.kind !== 'none') return waits
    if (i.adjustment) return { ...own, match: m, outcome: 'unmatched' }
    if (i.mode === 'augment') {
      const u = unmatchedOutcome(this.matchLine(i), {
        statementDay: this.ml.statementDays.get(i.account!) ?? null,
        category: i.category,
        nearOrCandidate: null,
      })
      return { ...own, match: m, outcome: u.kind === 'ask' ? 'unmatched' : 'waits' }
    }
    return { ...own, match: m, outcome: 'unmatched' }
  }

  // ---------- the review lines ----------

  base(i: Item, over: Partial<Shown> & Pick<Shown, 'group' | 'why'>): Shown {
    return {
      ref: i.ref,
      refs: [i.ref],
      items: [i],
      reason: null,
      default_text: null,
      choices: [],
      preselected: null,
      candidates: [],
      missing: [],
      highlight: false,
      account_id: i.account,
      recorded: i.key?.recorded ?? null,
      transaction_deleted: false,
      preview: null,
      fold: null,
      mode: i.mode,
      missing_line: null,
      compare: [],
      offers: [],
      waits_on: [],
      outcome: null,
      proposed: 'wait',
      by: 'app',
      ticks: false,
      tickChoice: i.choice,
      ...over,
    }
  }

  add(shown: Shown): void {
    for (const r of shown.refs) this.handled.add(r)
    this.shown.push(shown)
  }

  /** Both apps side by side for one row (MLOVER-06.7). */
  compareOf(
    row: Transaction,
    leg: ShortId,
    items: readonly Item[],
    recorded: readonly ImportLine[] = [],
  ): MoneyLoverCompare {
    return {
      transaction_id: row.id,
      app: {
        categories: row.categories.flatMap((c) => (c.category_id === null ? [] : [c.category_id])),
        note: row.description__user,
        amount: legAmount(row, leg),
        when: row.transaction_at,
      },
      moneylover: [
        ...items.map((i) => ({
          ref: i.ref,
          category: i.line.ml?.category ?? '',
          note: i.line.text,
          amount: i.line.amount,
          date: i.day,
        })),
        ...recorded.map((l) => ({ ref: null, ...lastSeen(l) })),
      ],
    }
  }

  candidateOf(i: Item, row: Transaction, reasons: string[]): Candidate {
    const leg = this.legFor(row, i) ?? i.account
    const amount = leg === null ? null : absOf(legAmount(row, leg))
    return {
      transaction: row,
      score: 0,
      gap_seconds: null,
      day_offset: dayNumber(rowDay(row)) - dayNumber(i.day),
      exact_amount: amount !== null && compareDecimals(amount, absOf(i.line.amount)) === 0,
      reasons,
    }
  }

  /** "Pick one of my rows…": Pavel's rows of the line's account and side within `PICK_DAYS`, legs no other MoneyLover row holds; `first` lead. */
  picks(i: Item, first: readonly UUID[] = []): Decision[] {
    const out: Decision[] = first.map(PICK)
    const side = sideOf(i.line.amount)
    if (i.account === null || side === null) return out
    const day = dayNumber(i.day)
    const seen = new Set<string>(first)
    const near: { row: Transaction; away: number }[] = []
    for (let d = day - PICK_DAYS; d <= day + PICK_DAYS; d++) {
      for (const row of this.legIndex().get(
        `${i.account}|${side}|${i.line.amount.currency}|${d}`,
      ) ?? []) {
        const key = legKey(row.id, i.account)
        if (seen.has(row.id) || this.held.has(key) || this.missingBlocker(i, key) !== null) continue
        near.push({ row, away: Math.abs(d - day) })
      }
    }
    near.sort((a, b) => a.away - b.away || compareText(a.row.id, b.row.id))
    for (const { row } of near) out.push(PICK(row.id))
    return out
  }

  /** The lines by the row a decision, a match or a seen line's record gives them: built once. */
  private byRow: Map<string, Item[]> | null = null
  onRows(): Map<string, Item[]> {
    if (this.byRow !== null) return this.byRow
    const index = new Map<string, Item[]>()
    for (const i of this.items) {
      const rows = new Set<string>()
      if (i.claim !== null) rows.add(i.claim.row.id)
      if (i.match?.kind === 'match') rows.add(i.match.transaction_id)
      const rec = i.key?.recorded?.transaction_id
      if (rec != null) rows.add(rec)
      for (const id of rows) push(index, id, i)
    }
    this.byRow = index
    return index
  }

  /** The live rows by `${account}|${side}|${currency}|${day number}`: built once, for the pick lists. */
  private legsByDay: Map<string, Transaction[]> | null = null
  legIndex(): Map<string, Transaction[]> {
    if (this.legsByDay !== null) return this.legsByDay
    const index = new Map<string, Transaction[]>()
    for (const row of this.rows.values()) {
      const day = dayNumber(rowDay(row))
      if (row.account_id__from !== null) {
        push(index, `${row.account_id__from}|from|${row.amount__from.currency}|${day}`, row)
      }
      if (row.account_id__to !== null) {
        push(index, `${row.account_id__to}|to|${row.amount__to.currency}|${day}`, row)
      }
    }
    this.legsByDay = index
    return index
  }

  /** The ml_category questions `items`' categories wait for: unanswered (or deleted since). */
  promptsFor(items: readonly Item[]): PromptKey[] {
    const out: PromptKey[] = []
    for (const i of items) {
      const name = i.line.ml?.category ?? ''
      if (i.category !== undefined) continue
      if (!out.some((p) => p.kind === 'ml_category' && p.name === name))
        out.push({ kind: 'ml_category', name })
    }
    return out
  }

  /** "Use MoneyLover's" and "Keep both" beside his note (W3, R3). */
  noteOffers(
    items: readonly Item[],
    row: Transaction,
    leg: ShortId,
    baseline: WrittenFields | null,
    refs: readonly string[],
    choice: MoneyLoverChoice,
  ): MoneyLoverOffer[] {
    const notes = items.map((i) => mlNote(i.line))
    const note = notes.length === 1 ? notes[0]! : joinedNote(notes, totalOf(row, leg))
    const w = noteWrite(row, note, baseline, choice.note)
    return w.offers.map((o) => ({
      label: o === 'moneylover' ? ML_WORDS.useMoneyLovers : ML_WORDS.keepBoth,
      set: { note: o },
      refs: [...refs],
      chosen: choice.note === o,
    }))
  }

  /** "Use MoneyLover's category" (W5, R7, S1a): one category among the lines, not the row's own already. */
  categoryOffer(
    items: readonly Item[],
    row: Transaction,
    refs: readonly string[],
    choice: MoneyLoverChoice,
  ): MoneyLoverOffer[] {
    const names = new Set(items.map((i) => i.line.ml?.category ?? ''))
    if (names.size !== 1) return []
    const category = items[0]!.category
    if (category !== undefined && category !== null) {
      if (singleCategory(row, this.feePartOf(row), this.resolve) === category) return [] // W4
    }
    if (category === null) return []
    return [
      {
        label: ML_WORDS.useCategory,
        set: { category: true },
        refs: [...refs],
        chosen: choice.category === true,
      },
    ]
  }

  splitOffers(refs: readonly string[], choice: MoneyLoverChoice): MoneyLoverOffer[] {
    return [
      {
        label: ML_WORDS.keepMine,
        set: { split: 'mine' },
        refs: [...refs],
        chosen: choice.split !== 'moneylover',
      },
      {
        label: ML_WORDS.useSplit,
        set: { split: 'moneylover' },
        refs: [...refs],
        chosen: choice.split === 'moneylover',
      },
    ]
  }

  /** The ML choice the line of `items` is planned by: the head's keys first, then the others'. */
  mlChoiceOf(items: readonly Item[]): MoneyLoverChoice {
    const out: MoneyLoverChoice = {}
    for (const i of [...items].reverse()) Object.assign(out, i.choice?.ml ?? {})
    return out
  }

  /** Why a write waits, as the line says it, with what it lacks. */
  waitsOf(
    waits: WriteWaits,
    items: readonly Item[],
    row: Transaction,
  ): { reason: WaitReason; why: string; missing: Missing[]; waits_on: PromptKey[] } {
    switch (waits) {
      case 'waits_his_split':
        return { reason: 'ml_his_split', why: WHY.hisSplit, missing: [], waits_on: [] }
      case 'waits_fee':
        return { reason: 'ml_group', why: WHY.feeTooBig, missing: [], waits_on: [] }
      case 'waits_category': {
        // Unmapped or deleted since: the question. "No category" where a part needs one: the
        // question again, so an answer can give it one (T7 concern 3).
        const asked = this.promptsFor(items)
        const none = items.filter((i) => i.category === null && !isTransfer(row))
        for (const i of none) {
          const name = i.line.ml?.category ?? ''
          if (!asked.some((p) => p.kind === 'ml_category' && p.name === name)) {
            asked.push({ kind: 'ml_category', name })
          }
        }
        const why =
          none.length > 0
            ? WHY.noCategoryPart(none[0]!.line.ml?.category ?? '')
            : WHY.waitsCategory(
                asked.map((p) => (p.kind === 'ml_category' ? p.name : '')).join('”, “'),
              )
        return { reason: 'ml_group', why, missing: ['ml_category'], waits_on: asked }
      }
    }
  }

  // ---- folded ----

  folded(i: Item): void {
    this.add(
      this.base(i, {
        group: 'waits',
        reason: 'ml_folded',
        why: FOLD_WORDS[i.fold!],
        fold: i.fold,
        account_id: i.fold === 'waits_for_statement' ? i.account : null,
        recorded: null,
      }),
    )
  }

  // ---- seen ----

  seenNothing(i: Item, why: string, over: Partial<Shown> = {}): void {
    this.add(this.base(i, { group: 'seen', why, proposed: 'seen', ...over }))
  }

  seenLine(i: Item): void {
    const seen = i.seen!
    const rec = i.key!.recorded!
    if (seen.kind === 'ignored_before') return this.seenNothing(i, WHY.ignoredEarlier)
    if (seen.kind === 'row_deleted') {
      return this.seenNothing(i, WHY.rowDeleted, { transaction_deleted: true })
    }
    const row = rec.transaction_id === null ? undefined : this.rows.get(rec.transaction_id)
    if (row === undefined || i.older)
      return this.seenNothing(i, i.older ? WHY.olderExport : WHY.seen)
    if (this.twice.has(row.id)) return this.seenNothing(i, WHY.heldTwiceLine)
    if ((writtenOf(rec).covers ?? []).length > 0) {
      return seen.kind === 'unchanged' && !hasMlChoice(i.choice?.ml)
        ? this.seenNothing(i, WHY.seen)
        : this.coverSeen(i)
    }
    // Every line of the export on the row, on any leg (B2, I3): a change of one is written
    // through all of them, and an unchanged member is still a member.
    const onRow = this.onRows().get(row.id) ?? []
    const members = onRow.filter(
      (m) =>
        !this.handled.has(m.ref) &&
        m.seen !== null &&
        m.fold === null &&
        m.choice?.decision?.kind !== 'ignore' &&
        m.key?.recorded?.transaction_id === row.id &&
        (writtenOf(m.key.recorded).covers ?? []).length === 0,
    )
    const changed = members.some(
      (m) => (m.seen !== null && m.seen.kind !== 'unchanged') || hasMlChoice(m.choice?.ml),
    )
    // A member of the row that waits quietly (a fold) keeps the row as it is for now.
    const memberIds = new Set(members.map((m) => m.key!.recorded!.id as string))
    const foldedHolder = onRow.some(
      (m) =>
        m.fold !== null &&
        m.key?.recorded != null &&
        !memberIds.has(m.key.recorded.id) &&
        m.key.recorded.transaction_id === row.id,
    )
    if (!changed || foldedHolder) {
      for (const m of members) this.seenNothing(m, WHY.seen)
      return
    }
    this.rowSeen(i, row, members)
  }

  /** R2–R7 on the row a seen line holds, through every line of the export on it (B2, I3). */
  rowSeen(head: Item, row: Transaction, members: Item[]): void {
    const rec = head.key!.recorded!
    const leg = legOfRecorded(rec)
    const memberIds = new Set(members.map((m) => m.key!.recorded!.id as string))
    const holders = this.ml.recorded.filter(
      (l) =>
        isLiveMl(l) &&
        l.state !== 'replaced' &&
        l.transaction_id === row.id &&
        !memberIds.has(l.id),
    )
    // The lines of the row the export does not hold (missing, or outside its days): their part
    // stays a member, and their record is rewritten with the group's (R13, B2).
    const kept: KeptLine[] = holders
      .filter((l) => legOfRecorded(l) === leg)
      .map((l) => ({ recorded: l, category: this.categoryOf(rawText(l.raw, 'Category')) }))
    const group = [
      ...members.map((m) => m.key!.recorded!),
      ...holders.sort((a, b) => compareText(a.id, b.id)),
    ]
    const lines: WriteLine[] = members.map((m) => {
      const own = legOfRecorded(m.key!.recorded!)
      return {
        ref: m.ref,
        line: m.line,
        category: m.category,
        recorded: m.key!.recorded!,
        ...(own === leg ? {} : { leg: own }),
      }
    })
    const refs = members.map((m) => m.ref)
    const choice = this.mlChoiceOf(members)
    const ctx = this.wctx(row)
    const aug = augmentWrite(row, leg, lines, choice, ctx, kept)
    const onLeg = members.filter((m) => legOfRecorded(m.key!.recorded!) === leg)
    const baseline = writtenOf(rec)
    const changed = members.filter((m) => m.seen !== null && m.seen.kind !== 'unchanged')
    const categoryChanged = changed.some(
      (m) => m.seen!.kind === 'category' || m.seen!.kind === 'note_and_category',
    )
    const noteChanged = changed.some(
      (m) => m.seen!.kind === 'note' || m.seen!.kind === 'note_and_category',
    )
    const offers = [
      ...(noteChanged || choice.note !== undefined
        ? this.noteOffers(members, row, leg, baseline, refs, choice)
        : []),
      ...(categoryChanged && !(baseline.categories !== undefined)
        ? this.categoryOffer(onLeg, row, refs, choice)
        : []),
    ]
    const compare = [
      this.compareOf(
        row,
        leg,
        members,
        kept.map((k) => k.recorded),
      ),
    ]
    const by: Shown['by'] = members.some((m) => hasMlChoice(m.choice?.ml)) ? 'pavel' : 'app'
    if ('waits' in aug) {
      const w = this.waitsOf(aug.waits, members, row)
      const splitOffer = aug.waits === 'waits_his_split' ? this.splitOffers(refs, choice) : []
      return this.add(
        this.base(head, {
          refs,
          items: members,
          group: 'waits',
          ...w,
          offers: [...offers, ...splitOffer],
          compare,
          choices: [IGNORE],
          proposed: 'wait',
          by,
        }),
      )
    }
    const holds = changed.every((m) => {
      const s = m.seen!
      if (s.kind === 'note') return s.holds && s.wrote
      if (s.kind === 'category') return s.holds && s.wrote
      if (s.kind === 'note_and_category')
        return s.note.holds && s.note.wrote && s.category.holds && s.category.wrote
      return true
    })
    const ownChoice =
      choice.note !== undefined || choice.category !== undefined || choice.split !== undefined
    if (holds && !ownChoice && changed.length > 0) {
      const upd = updateWrite(row, lines, group, ctx)
      if (!isEmptyPatch(upd.patch)) {
        const why =
          noteChanged && categoryChanged
            ? WHY.updatesBoth
            : noteChanged
              ? WHY.updatesNote
              : WHY.updatesCategory
        return this.add(
          this.base(head, {
            refs,
            items: members,
            group: 'adds',
            why,
            compare,
            choices: [IGNORE],
            outcome: {
              kind: 'update',
              refs,
              transaction_id: row.id,
              patch: upd.patch,
              written: upd.written,
              group: upd.group,
            },
            proposed: 'update',
            ticks: true,
          }),
        )
      }
    }
    if (isEmptyPatch(aug.patch) && offers.length === 0) {
      for (const m of members) this.seenNothing(m, WHY.seen)
      return
    }
    this.add(
      this.base(head, {
        refs,
        items: members,
        group: 'adds',
        why: WHY.addsToRow,
        compare,
        offers,
        choices: [IGNORE],
        outcome: {
          kind: 'augment',
          transaction_id: row.id,
          leg,
          refs,
          patch: aug.patch,
          written: aug.written,
          ...(aug.group !== undefined ? { group: aug.group } : {}),
        },
        proposed: 'augment',
        by,
        ticks: true,
      }),
    )
  }

  /** A seen line covering several rows: each covered row judged on its own (T13 review M1). */
  coverSeen(i: Item): void {
    const rec = i.key!.recorded!
    const entries = [
      { id: rec.transaction_id!, leg: legOfRecorded(rec) },
      ...(writtenOf(rec).covers ?? []).map((c) => ({ id: c.transaction_id, leg: c.leg })),
    ]
    const rows = entries.flatMap((e) => {
      const row = this.rows.get(e.id)
      return row === undefined ? [] : [{ row, leg: e.leg, feePart: this.feePartOf(row) }]
    })
    if (rows.length === 0) return this.seenNothing(i, WHY.seen)
    const choice = i.choice?.ml ?? {}
    const wl: WriteLine = { ref: i.ref, line: i.line, category: i.category, recorded: rec }
    const r = coverWrite(rows, wl, choice, this.wctx(rows[0]!.row))
    const compare = rows.map((x) => this.compareOf(x.row, x.leg, [i]))
    const categoryChanged = i.seen!.kind === 'category' || i.seen!.kind === 'note_and_category'
    const offers = this.coverOffers(i, rows, choice, categoryChanged)
    if ('waits' in r) {
      const w = this.waitsOf(r.waits, [i], rows[0]!.row)
      return this.add(this.base(i, { group: 'waits', ...w, compare, offers, choices: [IGNORE] }))
    }
    if (r.rows.every((x) => isEmptyPatch(x.patch)) && offers.length === 0)
      return this.seenNothing(i, WHY.seen)
    this.add(
      this.base(i, {
        group: 'adds',
        why: WHY.addsToRow,
        compare,
        offers,
        choices: [IGNORE],
        outcome: { kind: 'cover', ref: i.ref, rows: r.rows, written: r.written },
        proposed: 'cover',
        by: hasMlChoice(i.choice?.ml) ? 'pavel' : 'app',
        ticks: true,
      }),
    )
  }

  coverOffers(
    i: Item,
    rows: readonly { row: Transaction; leg: ShortId }[],
    choice: MoneyLoverChoice,
    category: boolean,
  ): MoneyLoverOffer[] {
    const notes = new Map<string, MoneyLoverOffer>()
    for (const { row, leg } of rows) {
      const baseline = (() => {
        const rec = i.key?.recorded ?? null
        if (rec === null) return null
        const { covers, ...own } = writtenOf(rec)
        if (rec.transaction_id === row.id) return own
        return covers?.find((c) => c.transaction_id === row.id && c.leg === leg)?.written ?? null
      })()
      for (const o of this.noteOffers([i], row, leg, baseline, [i.ref], choice))
        notes.set(o.label, o)
    }
    const out = [...notes.values()]
    // A transfer keeps its own category: a cover of the app's transfers offers none (m1).
    if (category && rows.length > 0 && !rows.some((r) => isTransfer(r.row)))
      out.push(...this.categoryOffer([i], rows[0]!.row, [i.ref], choice))
    return out
  }

  // ---- R12, R8, edited ----

  uncertainLine(i: Item): void {
    const rec = i.key!.recorded!
    const row = rec.transaction_id === null ? undefined : this.rows.get(rec.transaction_id)
    const leg = legOfRecorded(rec)
    const compare: MoneyLoverCompare[] = []
    if (row !== undefined) compare.push(this.compareOf(row, leg, [i]))
    // The missing lines of its key are shown beside it (R12: both rows).
    for (const l of this.missing) {
      if (
        l.account_id !== i.key!.account_id ||
        l.line_key !== i.key!.line_key ||
        l.transaction_id === null
      )
        continue
      const other = this.rows.get(l.transaction_id)
      if (other !== undefined) compare.push(this.compareOf(other, legOfRecorded(l), [], [l]))
    }
    const choice = i.choice?.ml ?? {}
    this.add(
      this.base(i, {
        group: 'waits',
        reason: 'ml_update',
        why: WHY.uncertain,
        compare,
        offers: [
          {
            label: ML_WORDS.takeEarlier,
            set: { order: 'take' },
            refs: [i.ref],
            chosen: choice.order === 'take',
          },
          {
            label: ML_WORDS.newRow,
            set: { order: 'new' },
            refs: [i.ref],
            chosen: choice.order === 'new',
          },
        ],
        choices: [IGNORE],
      }),
    )
  }

  r8bLine(i: Item): void {
    // An ignored change (I1) moves on with the row: the lines the forgotten line replaced now
    // name this one, so they go on holding their row.
    const replaces = this.ml.recorded
      .filter((l) => isLiveMl(l) && l.state === 'replaced' && l.replaced_by === i.r8!.id)
      .map((l) => ({ line_id: l.id, by: i.ref }))
    this.seenNothing(i, WHY.ignoredEarlierChanged, {
      outcome: {
        kind: 'skip',
        ref: i.ref,
        forgets: i.r8!.id,
        ...(replaces.length > 0 ? { replaces } : {}),
      },
      proposed: 'skip',
      ticks: false,
    })
  }

  /**
   * R8 on a row a line's own Add made (MLOVER-03.5): every line of this build edited in MoneyLover
   * whose old line made the row is one review line (both sides of a transfer Add made, I1), and
   * "Changed in MoneyLover", taken, is one update that writes each line's own leg.
   */
  r8UpdateLine(i: Item): void {
    const row = i.r8Update!
    const members = this.items.filter(
      (m) =>
        !this.handled.has(m.ref) &&
        m.r8Update?.id === row.id &&
        m.choice?.decision?.kind !== 'ignore',
    )
    if (i.choice?.decision?.kind === 'ignore' || members.length === 0) {
      const old = i.r8!
      // I1: the old line gives way to this one, ignored; the row stays as it is, still held by the
      // old line (`ignoredChanges`), so it is never offered for deletion while MoneyLover has it.
      const replaces = [{ line_id: old.id, by: i.ref }]
      return this.ignoredByYou(i, {
        compare: [this.compareOf(row, legOfRecorded(old), [i], [old])],
        outcome: { kind: 'skip', ref: i.ref, replaces },
      })
    }
    const refs = members.map((m) => m.ref)
    const head = members[0]!
    const choice = this.mlChoiceOf(members)
    const labels = [
      ...new Set(
        members.map((m) => {
          const was = lastSeen(m.r8!)
          const amountChanged =
            compareDecimals(decimalOf(was.amount), decimalOf(m.line.amount)) !== 0
          return changedWords(
            amountChanged ? { from: was.amount, to: m.line.amount } : null,
            was.date !== m.day ? { from: was.date, to: m.day } : null,
          )
        }),
      ),
    ]
    const offers: MoneyLoverOffer[] = [
      { label: labels.join('; '), set: { update: true }, refs, chosen: choice.update === true },
    ]
    const compare = [
      this.compareOf(
        row,
        legOfRecorded(head.r8!),
        members,
        members.map((m) => m.r8!),
      ),
    ]
    if (choice.update !== true) {
      return this.add(
        this.base(head, {
          refs,
          items: members,
          group: 'waits',
          reason: 'ml_update',
          why: offers[0]!.label,
          compare,
          offers,
          choices: [IGNORE],
          proposed: 'wait',
        }),
      )
    }
    const group = this.ml.recorded.filter(
      (l) => isLiveMl(l) && l.state !== 'replaced' && l.transaction_id === row.id,
    )
    const upd = updateWrite(
      row,
      members.map((m) => ({ ref: m.ref, line: m.line, category: m.category, recorded: m.r8! })),
      group,
      this.wctx(row),
      { line: head.line, use: choice.update_fields ?? [] },
    )
    const fields = [...new Set(upd.conflicts.map((c) => c.field))]
    for (const field of fields) {
      offers.push({
        label: useFieldWords(field),
        set: {
          update: true,
          update_fields: [...new Set([...(choice.update_fields ?? []), field])],
        },
        refs,
        chosen: false,
      })
    }
    for (const f of choice.update_fields ?? []) {
      if (!fields.includes(f)) {
        offers.push({
          label: useFieldWords(f),
          set: { update: true, update_fields: choice.update_fields! },
          refs,
          chosen: true,
        })
      }
    }
    this.add(
      this.base(head, {
        refs,
        items: members,
        group: 'adds',
        why: offers[0]!.label,
        compare,
        offers,
        choices: [IGNORE],
        outcome: {
          kind: 'update',
          refs,
          transaction_id: row.id,
          patch: upd.patch,
          written: upd.written,
          group: upd.group,
          replaces: members.map((m) => ({ line_id: m.r8!.id, by: m.ref })),
        },
        proposed: 'wait',
        by: 'pavel',
        ticks: true,
        preview: patched(row, upd.patch),
      }),
    )
  }

  severalEditedLine(i: Item): void {
    const compare: MoneyLoverCompare[] = []
    for (const l of i.r8Candidates!) {
      const row = l.transaction_id === null ? undefined : this.rows.get(l.transaction_id)
      if (row !== undefined) compare.push(this.compareOf(row, legOfRecorded(l), [i], [l]))
    }
    this.add(
      this.base(i, {
        group: 'waits',
        reason: 'ml_update',
        why: WHY.severalEdited,
        compare,
        choices: [SEPARATE, IGNORE],
      }),
    )
  }

  ignoredByYou(i: Item, over: Partial<Shown> = {}): void {
    this.add(
      this.base(i, {
        group: 'seen',
        why: WHY.ignoredByYou,
        choices: [IGNORE],
        outcome: { kind: 'skip', ref: i.ref },
        proposed: this.appKindOf(i),
        by: 'pavel',
        ticks: true,
        ...over,
      }),
    )
  }

  // ---- what the app proposes without Pavel's choices (the decision log's `proposed`) ----

  appKindOf(i: Item): MoneyLoverLineView['proposed'] {
    if (i.adjustment) return 'skip'
    if (i.r8Update !== null || i.r8Candidates !== null || i.uncertain) return 'wait'
    if (i.claim?.kind === 'forced') return i.older ? 'wait' : 'augment'
    const m = i.appMatch ?? i.match ?? { kind: 'none' }
    if (i.older) return 'wait'
    if (m.kind === 'match') return i.m6a !== null ? 'wait' : 'augment'
    if (m.kind !== 'none') return 'wait'
    if (i.mode === 'add') return i.category === undefined ? 'wait' : 'create'
    return 'wait'
  }

  // ---- one-to-one: an augment of one leg (M1, M2, a pick, a proposal taken) ----

  augmentLine(i: Item, row: Transaction, leg: ShortId, by: Shown['by']): void {
    // Lines of this build that augment the row's other leg are one note group with it (I3).
    const others = (this.onRows().get(row.id) ?? []).filter((o) => {
      if (o === i || this.handled.has(o.ref) || o.older) return false
      const target =
        o.claim !== null && (o.claim.kind === 'one' || o.claim.kind === 'forced')
          ? { row: o.claim.row.id, leg: o.claim.leg }
          : o.claim === null && o.match?.kind === 'match' && o.m6a === null && this.wholeOrNone(o)
            ? { row: o.match.transaction_id, leg: o.match.leg }
            : null
      return target !== null && target.row === row.id && target.leg !== leg
    })
    const items = [i, ...others].sort((a, b) => a.order - b.order)
    const recordedOf = (x: Item) =>
      x.replaces.length > 0 ? this.replacedLine(x) : (x.key?.recorded ?? null)
    const lines: WriteLine[] = items.map((x) => {
      const own =
        x === i ? leg : (x.claim?.leg ?? (x.match as Extract<MlMatch, { kind: 'match' }>).leg)
      return {
        ref: x.ref,
        line: x.line,
        category: x.category,
        recorded: recordedOf(x),
        ...(own === leg ? {} : { leg: own }),
      }
    })
    const head = items[0]!
    const refs = items.map((x) => x.ref)
    const choice = this.mlChoiceOf(items)
    const r = augmentWrite(row, leg, lines, choice, this.wctx(row))
    const baseline = (() => {
      const rec = recordedOf(i)
      if (rec === null) return null
      const { covers: _c, ...own } = writtenOf(rec)
      return rec.transaction_id === row.id ? own : null
    })()
    const offers = [
      ...this.noteOffers(items, row, leg, baseline, refs, choice),
      ...this.categoryOffer([i], row, refs, choice),
    ]
    const compare = [this.compareOf(row, leg, items)]
    const decidedBy =
      items.some((x) => x.claim !== null && x.claim.kind !== 'forced') || hasMlChoice(choice)
        ? 'pavel'
        : by
    if ('waits' in r) {
      const w = this.waitsOf(r.waits, items, row)
      return this.add(
        this.base(head, {
          refs,
          items,
          group: 'waits',
          ...w,
          offers,
          compare,
          candidates: [this.candidateOf(i, row, [])],
          choices: [ADD(row.id), SEPARATE, IGNORE],
          proposed: this.appKindOf(i),
          by: decidedBy,
        }),
      )
    }
    const replaces = replacesOf(items)
    // T5 taken on this row: the line that gives the row its other side goes in with this augment,
    // one outcome, so the row is written once (one row, one unit) and the link is never lost.
    const link = this.linkOn(row)
    let patch = r.patch
    let written = r.written
    if (link !== null) {
      const side = otherSideWrite(patched(row, patch), link.line, link.account!)
      patch = { ...patch, ...side.patch }
      written = { ...written, [link.ref]: side.written }
      compare[0] = this.compareOf(row, leg, [...items, link])
    }
    const all = link === null ? items : [...items, link]
    const allRefs = link === null ? refs : [...refs, link.ref]
    this.add(
      this.base(head, {
        refs: allRefs,
        items: all,
        group: link === null ? 'adds' : 'pair',
        why: link === null ? WHY.addsToRow : WHY.otherSideTaken,
        offers,
        compare,
        candidates: [this.candidateOf(i, row, [])],
        choices: [ADD(row.id), SEPARATE, IGNORE],
        outcome: {
          kind: 'augment',
          transaction_id: row.id,
          leg,
          refs: allRefs,
          patch,
          written,
          ...(replaces.length > 0 ? { replaces } : {}),
        },
        proposed: this.appKindOf(i),
        by: link === null ? decidedBy : 'pavel',
        ticks: true,
        preview: patched(row, patch),
      }),
    )
  }

  /** The line of this build that takes "its other side" of `row` (T5, `link_transfer` decided and still standing). */
  linkOn(row: Transaction): Item | null {
    if (row.account_id__from !== null && row.account_id__to !== null) return null
    for (const o of this.items) {
      if (this.handled.has(o.ref) || o.account === null) continue
      const d = o.choice?.decision
      const t = o.transfer
      if (
        d?.kind === 'link_transfer' &&
        d.transaction_id === row.id &&
        t?.kind === 'other_side' &&
        t.transaction_id === row.id
      ) {
        return o
      }
    }
    return null
  }

  /** A line of this build that augments `row` one to one (a match or a decision), which a T5 link goes in with. */
  augmenterOf(row: Transaction): { item: Item; leg: ShortId; by: Shown['by'] } | null {
    for (const o of this.onRows().get(row.id) ?? []) {
      if (this.handled.has(o.ref) || o.older || o.fold !== null) continue
      if (o.claim !== null && (o.claim.kind === 'one' || o.claim.kind === 'forced')) {
        return { item: o, leg: o.claim.leg, by: o.claim.kind === 'forced' ? 'app' : 'pavel' }
      }
      if (
        o.claim === null &&
        !this.decidedOtherwise(o) &&
        o.match?.kind === 'match' &&
        o.match.transaction_id === row.id &&
        o.m6a === null &&
        this.wholeOrNone(o)
      ) {
        return { item: o, leg: o.match.leg, by: 'app' }
      }
    }
    return null
  }

  /** Whether a matched line is free to join another line's augment (not in a group shown apart). */
  wholeOrNone(o: Item): boolean {
    return !this.groupsOf.has(o.ref)
  }

  // ---- a new row (M16, "Add as a new row", T6, chain) ----

  createLine(
    items: readonly Item[],
    id: UUID,
    input: TransactionCreateInput,
    legs: readonly { ref: string; leg: ShortId }[],
    opts: {
      ticks: boolean
      by: Shown['by']
      proposed: MoneyLoverLineView['proposed']
      why: string
    },
  ): void {
    const head = items[0]!
    const refs = items.map((x) => x.ref)
    // A kept edit is the row Pavel typed, as long as each line still holds a leg of it: an edit
    // that moved the row off a line's account is not this line's row (its record would name no
    // leg), so the line goes in as derived.
    const kept = keptEditFor(head.choice, head.ref, refs)
    const fits = (e: TransactionCreateInput) =>
      legs.every((l) => e.account_id__from === l.leg || e.account_id__to === l.leg)
    const edit = kept !== undefined && fits(kept.input) ? kept : undefined
    const made = edit?.input ?? input
    const transfer = made.account_id__from !== null && made.account_id__to !== null
    const noCategory = !transfer && made.categories.some((c) => c.category_id === null)
    // The category question, unless a kept edit gave one (F27: "No category" on an expense waits
    // for an edit; an unanswered category for its question).
    const waits_on =
      edit === undefined ? this.promptsFor(items.filter((x) => x.category === undefined)) : []
    const missing: Missing[] = []
    if (waits_on.length > 0) missing.push('ml_category')
    else if (noCategory) missing.push('category')
    const preview = created(id, made)
    if (missing.length > 0 || !opts.ticks) {
      return this.add(
        this.base(head, {
          refs,
          items: [...items],
          group: 'waits',
          reason: 'ml_unmatched',
          why: missing.includes('category')
            ? WHY.needsCategory
            : missing.length > 0
              ? WHY.waitsCategory(
                  (items.find((x) => x.category === undefined) ?? head).line.ml?.category ?? '',
                )
              : opts.why,
          missing,
          waits_on,
          preselected: null,
          choices: [SEPARATE, IGNORE],
          preview,
          proposed: opts.proposed,
          by: opts.by,
          // Answered, the categories make it a new row Import creates (MLOVER-02.6).
          ...(waits_on.length > 0 && opts.ticks ? { waits_to_create: true as const } : {}),
        }),
      )
    }
    const replaces = replacesOf(items)
    this.add(
      this.base(head, {
        refs,
        items: [...items],
        group: 'new',
        why: opts.why,
        choices: [SEPARATE, IGNORE],
        outcome: {
          kind: 'create',
          refs,
          id,
          input: made,
          written: createWritten(made, legs),
          ...(replaces.length > 0 ? { replaces } : {}),
        },
        preview,
        proposed: opts.proposed,
        by: edit !== undefined ? 'pavel' : opts.by,
        ticks: true,
      }),
    )
  }

  ownCreate(i: Item, by: Shown['by']): void {
    const id = importTransactionId([{ id: i.key!.id, line_at: i.key!.line_at }])
    const input = addInput(
      i.line,
      i.account!,
      typeof i.category === 'string' ? i.category : null,
      this.zoneOf(i),
    )
    this.createLine([i], id, input, [{ ref: i.ref, leg: i.account! }], {
      ticks: !i.older || by === 'pavel',
      by,
      proposed: this.appKindOf(i),
      why: i.older && by === 'app' ? WHY.olderExport : WHY.addsAsNew,
    })
  }

  // ---- groups ----

  /** A group shown whole: a split proposed onto a leg (M7, M8), or a line covering rows (M10). */
  wholeGroupLine(g: MlGroup): void {
    if (g.kind === 'covers') {
      const i = this.byRef.get(g.ref)!
      const rows = g.transaction_ids.map((id) => this.rows.get(id)!)
      const choice = i.choice?.ml ?? {}
      return this.add(
        this.base(i, {
          group: 'waits',
          reason: 'ml_group',
          why: coversWords(rows.length),
          offers: [
            {
              label: coversWords(rows.length),
              set: { covers: [...g.transaction_ids] },
              refs: [i.ref],
              // Another line's proposal on one of its rows: nothing preselected there (I1).
              chosen:
                (g.preselected &&
                  !i.older &&
                  !this.legsOfGroup(g).some((key) => this.contestedLeg.has(key))) ||
                sameIds(choice.covers, g.transaction_ids),
            },
          ],
          compare: rows.map((row) => this.compareOf(row, i.account!, [i])),
          candidates: rows.map((row) => this.candidateOf(i, row, [])),
          choices: [SEPARATE, ...this.picks(i), IGNORE],
          proposed: 'wait',
        }),
      )
    }
    const members = g.refs.map((r) => this.byRef.get(r)!)
    const row = this.rows.get(g.transaction_id)!
    const partial = members.some((m) => m.claim?.kind === 'partial')
    const head = members[0]!
    this.add(
      this.base(head, {
        refs: [...g.refs],
        items: members,
        group: 'waits',
        reason: 'ml_group',
        why: partial ? WHY.partOfCharge : WHY.oneCharge,
        highlight: g.off,
        compare: [this.compareOf(row, g.leg, members)],
        candidates: [this.candidateOf(head, row, [])],
        choices: [ADD(row.id), SEPARATE, IGNORE],
        preselected: partial ? ADD(row.id) : null,
        waits_on: this.promptsFor(members),
        proposed: 'wait',
        by: partial ? 'pavel' : 'app',
      }),
    )
  }

  /**
   * "These rows are one charge" as an offer: taken, every member of the split decides that row
   * (`MoneyLoverChoice.join`), so one click settles the split for all its lines.
   */
  joinOffer(
    g: Extract<MlGroup, { kind: 'split' }>,
    row: Transaction,
    choice: MoneyLoverChoice,
    from: Item,
  ): MoneyLoverOffer {
    const partners = g.refs.filter((r) => r !== from.ref).map((r) => this.byRef.get(r)!.line.text)
    return {
      label: oneChargeWords(legAmount(row, g.leg), rowDay(row), partners),
      set: { join: row.id, alone: undefined },
      refs: [...g.refs],
      chosen: choice.join === row.id,
    }
  }

  /**
   * A line in several groupings (M11), or in one that a member's own row competes with ("this row
   * or this group"): shown alone, every option listed, none chosen (I1).
   */
  contestedLine(i: Item): void {
    const groups = this.groupsOf.get(i.ref) ?? []
    const versus = groups.length === 1 ? this.rowOrGroup.get(groups[0]!) : undefined
    const choices: Decision[] = []
    const offers: MoneyLoverOffer[] = []
    const compare: MoneyLoverCompare[] = []
    const candidates: Candidate[] = []
    const seenRows = new Set<string>()
    const withRow = (row: Transaction, leg: ShortId, items: readonly Item[]) => {
      if (seenRows.has(row.id)) return
      seenRows.add(row.id)
      compare.push(this.compareOf(row, leg, items))
      candidates.push(this.candidateOf(i, row, []))
    }
    const choice = i.choice?.ml ?? {}
    for (const g of groups) {
      if (g.kind === 'split') {
        const row = this.rows.get(g.transaction_id)!
        choices.push(ADD(row.id))
        offers.push(this.joinOffer(g, row, choice, i))
        withRow(
          row,
          g.leg,
          g.refs.map((r) => this.byRef.get(r)!),
        )
      } else {
        // Several covers offered on the line: each names its rows, so their buttons differ.
        const covers = groups.filter((x) => x.kind === 'covers').length
        offers.push({
          label:
            covers > 1
              ? coversRowsWords(
                  g.transaction_ids.map((id) => {
                    const row = this.rows.get(id)!
                    return { amount: legAmount(row, i.account!), day: rowDay(row) }
                  }),
                )
              : coversWords(g.transaction_ids.length),
          set: { covers: [...g.transaction_ids] },
          refs: [i.ref],
          chosen: sameIds(choice.covers, g.transaction_ids),
        })
        for (const id of g.transaction_ids) withRow(this.rows.get(id)!, i.account!, [i])
      }
    }
    const m = i.match
    if (m?.kind === 'match' || m?.kind === 'proposed') {
      const row = this.rows.get(m.transaction_id)!
      choices.push(ADD(row.id))
      withRow(row, m.leg, [i])
    } else if (m?.kind === 'ambiguous') {
      for (const id of m.candidates) {
        choices.push(ADD(id))
        withRow(this.rows.get(id)!, i.account!, [i])
      }
    }
    const nearRow = m?.kind === 'near' ? [m.transaction_id] : []
    for (const id of nearRow) withRow(this.rows.get(id)!, i.account!, [i])
    // "This row or this group": the line's own row alone has a button of its own, beside the group's.
    if (versus !== undefined) {
      for (const id of this.rowsBeside(i, groups[0]!)) {
        const row = this.rows.get(id)!
        const leg = this.legFor(row, i) ?? i.account!
        offers.push({
          label: aloneWords(legAmount(row, leg), rowDay(row)),
          set: { alone: row.id, join: undefined },
          refs: [i.ref],
          chosen: choice.alone === row.id,
        })
      }
    }
    const partial = i.claim?.kind === 'partial' ? ADD(i.claim.row.id) : null
    this.add(
      this.base(i, {
        group: 'waits',
        reason: 'ml_group',
        why:
          partial !== null
            ? WHY.partOfCharge
            : versus !== undefined
              ? this.rowOrGroupWhy(i, groups[0]!, versus)
              : WHY.contested,
        choices: dedupe([...choices, ...this.picks(i, nearRow), SEPARATE, IGNORE]),
        preselected: partial,
        offers,
        compare,
        candidates,
        waits_on: this.promptsFor([i]),
        proposed: 'wait',
        by: partial !== null ? 'pavel' : 'app',
      }),
    )
  }

  /** "This row or this group", as the line `i` of grouping `g` says it; `alone`: the members with a row of their own. */
  rowOrGroupWhy(i: Item, g: MlGroup, alone: readonly string[]): string {
    const group: GroupWords =
      g.kind === 'split'
        ? {
            kind: 'split',
            others: g.refs.length - 1,
            day: rowDay(this.rows.get(g.transaction_id)!),
          }
        : { kind: 'covers', rows: g.transaction_ids.length }
    const own = this.rowsBeside(i, g)
    if (own.length > 0)
      return rowOrGroupWords(
        own.map((id) => rowDay(this.rows.get(id)!)),
        group,
      )
    const members = alone.map((ref) => this.byRef.get(ref)!)
    return groupOrRowWords(
      members.map((m) => ({ note: m.line.text, day: m.day })),
      group,
    )
  }

  /** A confirmed split: its members' decisions onto one leg (MLOVER-05.1). */
  splitLine(members: Item[]): void {
    const c = members[0]!.claim!
    const row = c.row
    members.sort((a, b) => a.order - b.order)
    const head = members[0]!
    const refs = members.map((m) => m.ref)
    const recordedOf = (x: Item) => (x.replaces.length > 0 ? this.replacedLine(x) : null)
    const lines: WriteLine[] = members.map((m) => ({
      ref: m.ref,
      line: m.line,
      category: m.category,
      recorded: recordedOf(m),
    }))
    const choice = this.mlChoiceOf(members)
    const r = augmentWrite(row, c.leg, lines, choice, this.wctx(row))
    const compare = [this.compareOf(row, c.leg, members)]
    const offers = [
      ...this.categoryOffer(members, row, refs, choice),
      ...this.unjoinOffer(members, row),
    ]
    if ('waits' in r) {
      const w = this.waitsOf(r.waits, members, row)
      return this.add(
        this.base(head, {
          refs,
          items: members,
          group: 'waits',
          ...w,
          offers: [
            ...offers,
            ...(r.waits === 'waits_his_split' ? this.splitOffers(refs, choice) : []),
          ],
          compare,
          choices: [ADD(row.id), IGNORE],
          proposed: 'wait',
          by: 'pavel',
        }),
      )
    }
    this.add(
      this.base(head, {
        refs,
        items: members,
        group: 'adds',
        why: WHY.oneChargeConfirmed,
        offers: [...offers, ...(choice.split !== undefined ? this.splitOffers(refs, choice) : [])],
        compare,
        choices: [ADD(row.id), IGNORE],
        outcome: {
          kind: 'augment',
          transaction_id: row.id,
          leg: c.leg,
          refs,
          patch: r.patch,
          written: r.written,
          ...(replacesOf(members).length > 0 ? { replaces: replacesOf(members) } : {}),
        },
        proposed: 'wait',
        by: 'pavel',
        ticks: true,
        preview: patched(row, r.patch),
      }),
    )
  }

  /**
   * A split taken from a group's offer ("These rows are one charge", `MoneyLoverChoice.join`)
   * undone: the members' `join` taken back, so the line shows its groupings and rows again, none
   * chosen (the final review's m3). None for a split confirmed by a decision of each line.
   */
  unjoinOffer(members: readonly Item[], row: Transaction): MoneyLoverOffer[] {
    const joined = members.filter((m) => m.choice?.ml?.join === row.id).map((m) => m.ref)
    if (joined.length === 0) return []
    return [{ label: ML_WORDS.notOneCharge, set: { join: undefined }, refs: joined, chosen: false }]
  }

  /** A confirmed cover: one line over several rows (MLOVER-05.4). */
  coverLine(i: Item): void {
    const c = i.claim!
    const rows = c.covers!.map((x) => ({ row: x.row, leg: x.leg, feePart: this.feePartOf(x.row) }))
    const choice = i.choice?.ml ?? {}
    const recorded = i.replaces.length > 0 ? this.replacedLine(i) : null
    const r = coverWrite(
      rows,
      { ref: i.ref, line: i.line, category: i.category, recorded },
      choice,
      this.wctx(rows[0]!.row),
    )
    const compare = rows.map((x) => this.compareOf(x.row, x.leg, [i]))
    const offers: MoneyLoverOffer[] = [
      {
        label: coversWords(rows.length),
        set: { covers: c.covers!.map((x) => x.row.id) },
        refs: [i.ref],
        chosen: true,
      },
      ...this.coverOffers(i, rows, choice, true),
    ]
    if ('waits' in r) {
      const w = this.waitsOf(r.waits, [i], rows[0]!.row)
      return this.add(
        this.base(i, {
          group: 'waits',
          ...w,
          compare,
          offers,
          choices: [SEPARATE, IGNORE],
          proposed: 'wait',
          by: 'pavel',
        }),
      )
    }
    this.add(
      this.base(i, {
        group: 'adds',
        why: coversWords(rows.length),
        compare,
        offers,
        choices: [SEPARATE, IGNORE],
        outcome: {
          kind: 'cover',
          ref: i.ref,
          rows: r.rows,
          written: r.written,
          ...(i.replaces.length > 0 ? { replaces: replacesOf([i]) } : {}),
        },
        proposed: 'wait',
        by: 'pavel',
        ticks: true,
        preview: this.coverPreview(i, patched(rows[0]!.row, r.rows[0]!.patch)),
      }),
    )
  }

  /**
   * The row a cover's line is drawn as: its head row, written, at MoneyLover's whole amount on the
   * sides in the line's currency, the rows it covers adding up to it (the browser pass: a cover of
   * 200.00 and 100.00 is drawn at MoneyLover's 300.00, not its first row's 200.00). Drawn only.
   */
  coverPreview(i: Item, head: Transaction): Transaction {
    const amount = { ...i.line.amount, value: Math.abs(i.line.amount.value) }
    const at = (m: MoneyAmount) => (m.currency === amount.currency ? amount : m)
    const [from, to] = [at(head.amount__from), at(head.amount__to)]
    return {
      ...head,
      amount__from: from,
      amount__to: to,
      categories:
        head.categories.length === 1
          ? [{ ...head.categories[0]!, amount__from: from, amount__to: to }]
          : head.categories,
    }
  }

  // ---- proposals (M3, M3a, M4, M5, M5a, M6) ----

  proposalLine(i: Item): void {
    const m = i.match!
    const add = i.mode === 'add'
    const base = {
      group: 'waits' as const,
      reason: 'ml_unmatched' as const,
      proposed: 'wait' as const,
    }
    const createOffer = add ? [SEPARATE] : []
    const waits_on = add ? this.promptsFor([i]) : []
    if (m.kind === 'proposed') {
      const row = this.rows.get(m.transaction_id)!
      const contested = this.contestedLeg.has(legKey(row.id, m.leg))
      return this.add(
        this.base(i, {
          ...base,
          why: proposalWhy(
            m.why,
            i.day,
            rowDay(row),
            this.accountName(m.leg),
            1,
            unitWords(i.line.amount.currency, [i.line.amount.scale, legAmount(row, m.leg).scale]),
          ),
          candidates: [this.candidateOf(i, row, [])],
          compare: [this.compareOf(row, m.leg, [i])],
          // An older export preselects nothing (T13 I2 ruling, fix round 1 I3).
          preselected: contested || i.older ? null : ADD(row.id),
          default_text: null,
          choices: dedupe([ADD(row.id), ...createOffer, ...this.picks(i), IGNORE]),
          waits_on,
        }),
      )
    }
    if (m.kind === 'ambiguous') {
      const rows = m.candidates.map((id) => this.rows.get(id)!)
      return this.add(
        this.base(i, {
          ...base,
          why: proposalWhy('ambiguous', i.day, null, null, rows.length),
          candidates: rows.map((row) => this.candidateOf(i, row, [])),
          compare: rows.map((row) => this.compareOf(row, this.legFor(row, i) ?? i.account!, [i])),
          choices: dedupe([
            ...rows.map((row) => ADD(row.id)),
            ...createOffer,
            ...this.picks(i),
            IGNORE,
          ]),
          waits_on,
        }),
      )
    }
    if (m.kind === 'near') {
      const row = this.rows.get(m.transaction_id)!
      return this.add(
        this.base(i, {
          ...base,
          why: proposalWhy('near', i.day, rowDay(row), null, 1),
          candidates: [this.candidateOf(i, row, [])],
          compare: [this.compareOf(row, i.account!, [i])],
          choices: dedupe([...this.picks(i, [row.id]), SEPARATE, IGNORE]),
          waits_on,
        }),
      )
    }
  }

  // ---- transfers ----

  /** A transfer made of two lines (T1, T2, or "Add as a new row" on a T1a side): one row, one review line. */
  pairCreate(
    refs: readonly [string, string],
    id: UUID,
    input: TransactionCreateInput,
    by: Shown['by'],
  ): void {
    const [send, receive] = refs.map((r) => this.byRef.get(r)!) as [Item, Item]
    const older = send.older || receive.older
    this.createLine(
      [send, receive].sort((a, b) => a.order - b.order),
      id,
      input,
      [
        { ref: send.ref, leg: send.account! },
        { ref: receive.ref, leg: receive.account! },
      ],
      {
        ticks: !older || by === 'pavel',
        by,
        proposed: by === 'app' ? 'create' : 'wait',
        why: older ? WHY.olderExport : WHY.addsAsNew,
      },
    )
  }

  /** The line's transfer outcome as its review line (T12's contract for T16); false: handled as any row. */
  transferLine(i: Item, t: MlTransfer): boolean {
    const partnerOf = (ref: string) => this.byRef.get(ref)!
    const waits = (over: Partial<Shown> & Pick<Shown, 'why'>) =>
      this.add(this.base(i, { group: 'waits', reason: 'ml_unmatched', ...over }))
    switch (t.kind) {
      case 'alone':
        return false
      case 'new_transfer':
        this.pairCreate(
          t.refs,
          t.id,
          t.input,
          t.refs.some((r) => this.addsAsNew(partnerOf(r))) ? 'pavel' : 'app',
        )
        return true
      case 'waits_with_partner': {
        const p = partnerOf(t.partner)
        waits({ why: `${WHY.withPartner}, ${rowWords(p.line.text, p.day)}.`, choices: [IGNORE] })
        return true
      }
      case 'route_offers': {
        const p = partnerOf(t.partner)
        // "Add as a new row" on either side makes one transfer of both (MLOVER-07.6).
        if ([i, p].some((x) => this.addsAsNew(x)) && !this.handled.has(p.ref)) {
          this.pairCreate(t.transfer.refs, t.transfer.id, t.transfer.input, 'pavel')
          return true
        }
        const rows = t.transaction_ids.flatMap((id) => {
          const row = this.rows.get(id)
          return row === undefined ? [] : [row]
        })
        waits({
          why: WHY.route,
          candidates: rows.map((row) => this.candidateOf(i, row, [])),
          compare: rows.map((row) => this.compareOf(row, i.account!, [i])),
          choices: dedupe([...this.picks(i, t.transaction_ids), SEPARATE, IGNORE]),
        })
        return true
      }
      case 'other_side': {
        if (this.addsAsNew(i)) {
          this.ownCreate(i, 'pavel')
          return true
        }
        const row = this.rows.get(t.transaction_id)!
        const leg = row.account_id__from ?? row.account_id__to!
        const link: Decision = { kind: 'link_transfer', transaction_id: row.id }
        const d = i.choice?.decision
        const where = otherSideWords(rowDay(row), this.accountName(leg))
        if (d?.kind === 'link_transfer' && d.transaction_id === row.id) {
          // The partner line that fills in the row in this build takes the link with it (I2).
          const partner = this.augmenterOf(row)
          if (partner !== null) {
            this.augmentLine(partner.item, row, partner.leg, partner.by)
            if (this.handled.has(i.ref)) return true
          }
          const w = otherSideWrite(row, i.line, i.account!)
          this.add(
            this.base(i, {
              group: 'pair',
              why: WHY.otherSideTaken,
              compare: [this.compareOf(row, leg, [i])],
              candidates: [this.candidateOf(i, row, [])],
              choices: [link, SEPARATE, IGNORE],
              outcome: {
                kind: 'other_side',
                ref: i.ref,
                transaction_id: row.id,
                patch: w.patch,
                written: w.written,
              },
              proposed: 'wait',
              by: 'pavel',
              ticks: true,
              preview: patched(row, w.patch),
            }),
          )
          return true
        }
        waits({
          why: where,
          compare: [this.compareOf(row, leg, [i])],
          candidates: [this.candidateOf(i, row, [])],
          preselected: i.older ? null : link,
          choices: [link, SEPARATE, IGNORE],
        })
        return true
      }
      case 'partner_leg': {
        if (this.addsAsNew(i)) {
          this.ownCreate(i, 'pavel')
          return true
        }
        const row = this.rows.get(t.transaction_id)
        waits({
          why: t.free ? WHY.partnerLeg : WHY.partnerLegHeld,
          compare: row === undefined ? [] : [this.compareOf(row, t.leg, [i])],
          candidates: row === undefined ? [] : [this.candidateOf(i, row, [])],
          choices: t.free ? dedupe([PICK(t.transaction_id), SEPARATE, IGNORE]) : [SEPARATE, IGNORE],
        })
        return true
      }
      case 'lone':
        // T6: an expense or an income on the Add account; its transfer category answered "No
        // category" waits for an edit that gives it one (F27), unanswered for its question.
        this.createLine([i], t.id, t.input, [{ ref: i.ref, leg: i.account! }], {
          ticks: !i.older || this.addsAsNew(i),
          by: this.addsAsNew(i) ? 'pavel' : 'app',
          proposed: i.older ? 'wait' : 'create',
          why: i.older ? WHY.olderExport : WHY.addsAsNew,
        })
        return true
      case 'chain_offers': {
        if (this.addsAsNew(i)) {
          this.createLine([i], t.row.id, t.row.input, [{ ref: i.ref, leg: i.account! }], {
            ticks: true,
            by: 'pavel',
            proposed: 'wait',
            why: WHY.addsAsNew,
          })
          return true
        }
        const rows = t.transaction_ids.flatMap((id) => {
          const row = this.rows.get(id)
          return row === undefined ? [] : [row]
        })
        waits({
          why: WHY.chain,
          candidates: rows.map((row) => this.candidateOf(i, row, [])),
          compare: rows.map((row) => this.compareOf(row, i.account!, [i])),
          choices: dedupe([...this.picks(i, t.transaction_ids), SEPARATE, IGNORE]),
        })
        return true
      }
      case 'partner_unclear': {
        if (this.addsAsNew(i)) {
          this.ownCreate(i, 'pavel')
          return true
        }
        const choice = i.choice?.ml ?? {}
        const offers = t.candidates.map((ref) => {
          const p = partnerOf(ref)
          const id = this.transferIdOf(p)
          return {
            label: partnerWords(p.line.text, p.line.product, p.day),
            set: { partner: id },
            refs: [i.ref],
            chosen: choice.partner === id,
          }
        })
        waits({
          why: WHY.partnerUnclear,
          offers,
          choices: dedupe([SEPARATE, ...(i.mode === 'augment' ? this.picks(i) : []), IGNORE]),
          waits_on: i.mode === 'add' ? this.promptsFor([i]) : [],
        })
        return true
      }
      case 'same_account': {
        if (this.addsAsNew(i)) {
          this.ownCreate(i, 'pavel')
          return true
        }
        // Both MoneyLover accounts are one account of the app: nothing moves, skipped as M13.
        if (i.older) {
          this.olderLine(i, IGNORE, null, null)
          return true
        }
        this.add(
          this.base(i, {
            group: 'new',
            why: WHY.sameAccount,
            choices: [IGNORE, SEPARATE],
            outcome: { kind: 'skip', ref: i.ref },
            proposed: 'skip',
            ticks: true,
          }),
        )
        return true
      }
    }
  }

  // ---- each line ----

  line(i: Item): void {
    if (this.handled.has(i.ref)) return
    if (i.fold === 'account_ignored' || i.fold === 'account_asked') return this.folded(i)
    if (i.fold === 'waits_for_statement') return this.folded(i)
    if (i.earlier !== null) return this.seenNothing(i, WHY.earlierForm, { recorded: i.earlier })
    const d = i.choice?.decision
    // Ignore, offered on a seen line and on an R12 line: nothing is written to the row, and the
    // MoneyLover state he ignored is remembered (the commit gives the line's record the export's
    // `raw`, N2), so the next export offers that change no more.
    if ((i.seen !== null || i.uncertain) && d?.kind === 'ignore') {
      return this.ignoredByYou(i, {
        why: WHY.ignoredChange,
        proposed: i.seen !== null ? 'seen' : 'wait',
      })
    }
    if (i.seen !== null) return this.seenLine(i)
    if (i.uncertain) return this.uncertainLine(i)
    if (i.r8 !== null && i.r8.state === 'skipped') return this.r8bLine(i)
    if (i.r8Update !== null) return this.r8UpdateLine(i)
    if (d?.kind === 'ignore') return this.ignoredByYou(i)
    if (i.r8Candidates !== null && !this.decidedOtherwise(i) && i.claim === null)
      return this.severalEditedLine(i)
    const c = i.claim
    if (c !== null) {
      switch (c.kind) {
        case 'one':
        case 'forced':
          if (i.older && c.kind === 'forced') return this.olderLine(i, ADD(c.row.id), c.row, c.leg)
          return this.augmentLine(i, c.row, c.leg, c.kind === 'forced' ? 'app' : 'pavel')
        case 'split': {
          const members = (this.onRows().get(c.row.id) ?? []).filter(
            (m) =>
              m.claim?.kind === 'split' &&
              legKey(m.claim.row.id, m.claim.leg) === legKey(c.row.id, c.leg),
          )
          return this.splitLine(members)
        }
        case 'cover':
          return this.coverLine(i)
        case 'partial':
          break // shown with its group below
      }
    }
    const whole = this.wholeGroups.get(i.ref)
    if (whole !== undefined) return this.wholeGroupLine(whole)
    if (this.groupsOf.has(i.ref) || i.m6a !== null) return this.contestedLine(i)
    if (c?.kind === 'partial') return this.contestedLine(i)
    if (i.adjustment) {
      // M13: MoneyLover's balance adjustment is ignored by default, in any mode.
      if (i.older) return this.olderLine(i, IGNORE, null, null)
      return this.add(
        this.base(i, {
          group: 'new',
          why: WHY.adjustment,
          choices: [IGNORE, SEPARATE],
          outcome: { kind: 'skip', ref: i.ref },
          proposed: 'skip',
          ticks: true,
        }),
      )
    }
    if (
      d?.kind === 'link_transfer' &&
      !(i.transfer?.kind === 'other_side' && i.transfer.transaction_id === d.transaction_id)
    ) {
      this.refuse(i, REFUSAL.link)
    }
    if (i.transfer !== null && this.transferLine(i, i.transfer)) return
    if (this.addsAsNew(i)) return this.ownCreate(i, 'pavel')
    const m = i.match ?? { kind: 'none' }
    if (m.kind === 'match') {
      const row = this.rows.get(m.transaction_id)!
      if (i.older) return this.olderLine(i, ADD(row.id), row, m.leg)
      return this.augmentLine(i, row, m.leg, 'app')
    }
    if (m.kind !== 'none') return this.proposalLine(i)
    if (i.mode === 'augment') {
      const u = unmatchedOutcome(this.matchLine(i), {
        statementDay: this.ml.statementDays.get(i.account!) ?? null,
        category: i.category,
        nearOrCandidate: null,
      })
      if (u.kind === 'waits_for_statement') {
        i.fold = 'waits_for_statement'
        return this.folded(i)
      }
      // M15: asked, no default.
      return this.add(
        this.base(i, {
          group: 'waits',
          reason: 'ml_unmatched',
          why: WHY.ask,
          choices: dedupe([SEPARATE, ...this.picks(i), IGNORE]),
        }),
      )
    }
    return this.ownCreate(i, 'app')
  }

  /**
   * A line of an older export that would go in by itself (R16, T13 I2): it waits with nothing
   * preselected, what it would do offered first; a row it would fill in is shown beside it, both
   * apps compared (MLOVER-06.7), so Pavel never decides blind.
   */
  olderLine(i: Item, offered: Decision, row: Transaction | null, leg: ShortId | null): void {
    this.add(
      this.base(i, {
        group: 'waits',
        reason: 'ml_unmatched',
        why: WHY.olderExport,
        choices: dedupe([offered, SEPARATE, IGNORE]),
        ...(row === null || leg === null
          ? {}
          : {
              compare: [this.compareOf(row, leg, [i])],
              candidates: [this.candidateOf(i, row, [])],
            }),
        proposed: 'wait',
      }),
    )
  }

  // ---------- 9: missing, stray, held twice ----------

  /** The newest staged export holding one of `accounts` (by its keyed lines). */
  exportFor(accounts: readonly ShortId[]): StagedFile | null {
    let best: StagedFile | null = null
    for (const i of this.items) {
      if (i.key === null || !accounts.includes(i.key.account_id)) continue
      const f = i.file
      if (
        best === null ||
        f.added_at.getTime() > best.added_at.getTime() ||
        (f.added_at.getTime() === best.added_at.getTime() && compareText(f.id, best.id) > 0)
      )
        best = f
    }
    return best
  }

  partOfRecorded(l: ImportLine, fileId: UUID): PartView | null {
    const name = rawText(l.raw, 'Account')
    return this.parts.get(fileId)?.find((p) => p.product === name) ?? null
  }

  missingRows(): void {
    const present = [...this.keys.keyed.values()].flatMap((k) =>
      k.recorded === null ? [] : [k.recorded],
    )
    const byRow = new Map<string, { line: ImportLine; file: UUID }[]>()
    for (const l of this.missing) {
      if (this.takenFor.has(l.id) || this.twiceLines.has(l.id)) continue
      const file = this.judge(l)
      if (file === null) continue
      const row = l.transaction_id === null ? null : (this.rows.get(l.transaction_id) ?? null)
      const verdict = missingOutcome(
        l,
        row,
        row === null ? [] : (this.ml.statementLines.get(row.id) ?? []),
        present,
        this.older.has(file),
      )
      if (verdict.kind !== 'ask') continue
      push(byRow, row!.id, { line: l, file })
    }
    for (const [rowId, entries] of byRow) {
      entries.sort((a, b) => compareText(a.line.id, b.line.id))
      const row = this.rows.get(rowId)!
      const head = entries[0]!
      const refs = entries.map((e) => missingRef(e.file, e.line.id))
      const ref = refs[0]!
      const choice =
        refs.map((r) => this.ml.missingChoices.get(r)).find((c) => c?.ml?.missing !== undefined) ??
        this.ml.missingChoices.get(ref) ??
        null
      const answer = choice?.ml?.missing
      const part = this.partOfRecorded(head.line, head.file)
      const mode =
        part?.answer != null && 'account_id' in part.answer ? (part.answer.mode ?? 'augment') : null
      const offers: MoneyLoverOffer[] = [
        {
          label: ML_WORDS.deleteRow,
          set: { missing: 'delete' },
          refs,
          chosen: answer === 'delete',
        },
        { label: ML_WORDS.keepIt, set: { missing: 'keep' }, refs, chosen: answer === 'keep' },
      ]
      const common = {
        ref,
        refs,
        items: [],
        account_id: head.line.account_id,
        recorded: head.line,
        transaction_deleted: false,
        fold: null,
        mode,
        missing_line: head.line.id,
        compare: [
          this.compareOf(
            row,
            legOfRecorded(head.line),
            [],
            entries.map((e) => e.line),
          ),
        ],
        offers,
        waits_on: [],
        candidates: [],
        missing: [],
        highlight: false,
        default_text: null,
        preselected: null,
        choices: [],
        tickChoice: choice,
        proposed: 'wait' as const,
      }
      if (answer === undefined) {
        this.add({
          ...common,
          group: 'waits',
          reason: 'ml_missing',
          why: WHY.noLonger,
          preview: row,
          outcome: null,
          by: 'app',
          ticks: false,
        })
      } else {
        this.add({
          ...common,
          group: 'seen',
          reason: null,
          why: answer === 'delete' ? WHY.missingDeleted : WHY.missingKept,
          preview: row,
          outcome: {
            kind: 'missing',
            line_ids: entries.map((e) => e.line.id),
            delete: answer === 'delete',
          },
          by: 'pavel',
          ticks: true,
        })
      }
    }
  }

  strayAndTwice(): void {
    const recordedById = new Map(this.ml.recorded.filter(isLiveMl).map((l) => [l.id as string, l]))
    const makers = new Map<string, ImportLine>()
    for (const l of recordedById.values()) {
      makers.set(importTransactionId([{ id: l.id, line_at: l.line_at_utc }]), l)
    }
    for (const row of strayRows(this.ml.recorded, this.ml.rows, this.ml.statementLines)) {
      const maker = makers.get(row.id) ?? null
      const accounts = [row.account_id__from, row.account_id__to].filter(
        (a): a is ShortId => a !== null,
      )
      const file = this.exportFor(maker === null ? accounts : [maker.account_id, ...accounts])
      if (file === null) continue
      const ref = strayRef(file.id, row.id)
      const choice = this.ml.missingChoices.get(ref) ?? null
      const leg = maker === null ? (accounts[0] ?? null) : legOfRecorded(maker)
      this.add({
        ref,
        refs: [ref],
        items: [],
        group: 'waits',
        reason: 'ml_missing',
        why: WHY.stray,
        default_text: null,
        choices: [],
        preselected: null,
        candidates: [],
        missing: [],
        highlight: false,
        account_id: leg,
        recorded: null,
        transaction_deleted: false,
        preview: row,
        fold: null,
        mode: null,
        missing_line: null,
        compare: leg === null ? [] : [this.compareOf(row, leg, [], maker === null ? [] : [maker])],
        offers: [],
        waits_on: [],
        outcome: { kind: 'stray', transaction_id: row.id },
        proposed: 'stray',
        by: 'app',
        ticks: false,
        tickChoice: choice,
      })
    }
    for (const [rowId, lines] of this.twice) {
      const row = this.rows.get(rowId)
      if (row === undefined) continue
      const file = this.exportFor(lines.map((l) => l.account_id))
      if (file === null) continue
      const ref = twiceRef(file.id, rowId)
      this.add({
        ref,
        refs: [ref],
        items: [],
        group: 'seen',
        reason: null,
        why: WHY.heldTwice,
        default_text: null,
        choices: [],
        preselected: null,
        candidates: [],
        missing: [],
        highlight: false,
        account_id: lines[0]!.account_id,
        recorded: null,
        transaction_deleted: false,
        preview: row,
        fold: null,
        mode: null,
        missing_line: null,
        compare: [this.compareOf(row, legOfRecorded(lines[0]!), [], lines)],
        offers: [],
        waits_on: [],
        outcome: null,
        proposed: 'seen',
        by: 'app',
        ticks: false,
        tickChoice: this.ml.missingChoices.get(ref) ?? null,
      })
    }
  }

  // ---------- the shaper ----------

  toLine(x: Shown): MlReviewLine {
    const keys: Record<string, KeyedLine> = {}
    for (const i of x.items) {
      if (i.key !== null && x.fold !== 'account_asked' && x.fold !== 'account_ignored')
        keys[i.ref] = keyedLine(i.key)
    }
    const head = keys[x.ref] ?? null
    const waits = x.group === 'waits'
    const outcome = x.fold !== null ? null : x.outcome
    const proposal =
      outcome === null ? null : proposalOf(outcome, x.recorded?.transaction_id ?? null)
    let ticked = false
    if (x.fold === null && outcome !== null) {
      const t = x.tickChoice?.ticked
      ticked = t !== undefined ? t : x.ticks && !waits
    }
    const view: MlLineView = {
      account:
        x.items[0]?.line.product ?? (x.recorded === null ? '' : rawText(x.recorded.raw, 'Account')),
      mode: x.mode,
      missing_line: x.missing_line,
      fold: x.fold,
      compare: x.compare,
      offers: x.offers,
      waits_on: x.waits_on,
      outcome,
      proposed: x.fold !== null ? 'wait' : x.proposed,
      by: x.by,
      keys,
      ...(x.waits_to_create === true ? { waits_to_create: true as const } : {}),
    }
    return {
      ref: x.ref,
      refs: x.refs,
      merged: [],
      group: x.group,
      reason: x.reason,
      missing: x.missing,
      highlight: x.highlight,
      why: x.why,
      default_text: x.default_text ?? (waits ? null : defaultTextOf(outcome)),
      choices: x.choices,
      preselected: x.preselected,
      candidates: x.candidates,
      locked: x.fold !== null,
      ticked,
      bridged: false,
      account_id: x.account_id,
      key: head,
      proposal,
      preview: x.fold !== null ? null : (x.preview ?? previewOf(outcome, this.rows)),
      guess: null,
      recorded: x.recorded,
      transaction_deleted: x.transaction_deleted,
      ml: view,
    }
  }

  // ---------- also built here ----------

  suggestions(): Map<string, ShortId> {
    const votes = new Map<string, Map<ShortId, number>>()
    for (const i of this.items) {
      if (i.match?.kind !== 'match') continue
      const row = this.rows.get(i.match.transaction_id)
      if (row === undefined || row.categories.length !== 1) continue
      const id = row.categories[0]!.category_id
      const live = id === null ? null : this.resolve(id)
      if (live === null) continue
      const name = i.line.ml?.category ?? ''
      const byId = votes.get(name) ?? new Map<ShortId, number>()
      byId.set(live, (byId.get(live) ?? 0) + 1)
      votes.set(name, byId)
    }
    const out = new Map<string, ShortId>()
    for (const [name, byId] of votes) {
      const sorted = [...byId].sort((a, b) => b[1] - a[1])
      const [top, next] = sorted
      if (top === undefined || top[1] < ML_TOLERANCES.suggestAgree) continue
      if (next !== undefined && next[1] === top[1]) continue
      out.set(name, top[0])
    }
    return out
  }

  partsWithCounts(lines: readonly MlReviewLine[]): Map<UUID, PartView[]> {
    const counts = new Map<string, number>()
    for (const l of lines) {
      if (!l.ticked || l.ml.outcome?.kind !== 'create') continue
      for (const ref of l.refs) {
        const i = this.byRef.get(ref)
        if (i?.part == null) continue
        const at = `${i.file.id}\n${i.part.key}`
        counts.set(at, (counts.get(at) ?? 0) + 1)
      }
    }
    const out = new Map<UUID, PartView[]>()
    for (const [file, views] of this.parts) {
      out.set(
        file,
        views.map((p) =>
          p.answer !== null && 'account_id' in p.answer && p.answer.mode === 'add'
            ? { ...p, add_count: counts.get(`${file}\n${p.key}`) ?? 0 }
            : p,
        ),
      )
    }
    return out
  }

  build(): MoneyLoverReviewBuilt {
    this.collect()
    this.keyAll()
    this.reimportContext()
    this.seenAndEdited()
    this.decisions()
    this.matching()
    this.grouping()
    this.transfers()
    for (const i of this.items) this.line(i)
    this.missingRows()
    this.strayAndTwice()
    const lines = this.shown.map((x) => this.toLine(x))
    const prompts: PromptKey[] = []
    for (const l of lines) {
      if (l.ml.fold !== null) continue
      for (const p of l.ml.waits_on) {
        if (!prompts.some((q) => JSON.stringify(q) === JSON.stringify(p))) prompts.push(p)
      }
    }
    const transferCategories = new Set<string>()
    for (const l of this.ml.lines) {
      if (l.line.ml?.transfer_category === true) transferCategories.add(l.line.ml.category)
    }
    return {
      lines,
      prompts,
      suggestions: this.suggestions(),
      transferCategories,
      parts: this.partsWithCounts(lines),
      refused: this.refused,
      held: this.held,
    }
  }
}

// ---------- module helpers ----------

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** The choices, each kind and row once (the first kept). */
function dedupe(choices: Decision[]): Decision[] {
  const seen = new Set<string>()
  return choices.filter((c) => {
    const k = `${c.kind}|${'transaction_id' in c ? (c.transaction_id ?? '') : ''}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function sameIds(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (a === undefined || a.length !== b.length) return false
  const x = [...a].sort()
  const y = [...b].sort()
  return x.every((v, i) => v === y[i])
}

/** A recorded MoneyLover line's amount, as its key writes it (`ml|<date>|<amount>|<currency>`), without its sign. */
function keyAmount(l: ImportLine): Decimal | null {
  const d = parseDecimal(l.line_key.split('|')[2] ?? '')
  return d === null ? null : absDecimal(d)
}

/**
 * The legs that two or more live joined MoneyLover lines hold as their transaction, which
 * `heldTwice` reads as one split, though their amounts do not add up to the leg within one minor
 * unit (the leg as the lines wrote it: the parts they recorded, else the row's amount now). Such
 * lines are no split (MLOVER-05.1: a split adds up to its row): the row is held twice, a conflict
 * written through none of them (T13 I5). By row, its lines in id order.
 */
function splitsNotAddingUp(
  recorded: readonly ImportLine[],
  rows: ReadonlyMap<string, Transaction>,
): Map<UUID, ImportLine[]> {
  const byLeg = new Map<string, ImportLine[]>()
  for (const l of recorded) {
    if (!isLiveMl(l) || l.state !== 'joined' || l.transaction_id === null) continue
    if (!rows.has(l.transaction_id)) continue
    push(byLeg, legKey(l.transaction_id, legOfRecorded(l)), l)
  }
  const out = new Map<UUID, ImportLine[]>()
  for (const lines of byLeg.values()) {
    if (lines.length < 2) continue
    const row = rows.get(lines[0]!.transaction_id!)!
    const leg = legOfRecorded(lines[0]!)
    const key =
      row.account_id__to === leg && row.account_id__from !== leg ? 'amount__to' : 'amount__from'
    const parts = lines.map((l) => writtenOf(l).categories).find((c) => c !== undefined)
    const total =
      parts === undefined || parts.length === 0
        ? absOf(row[key])
        : sumOf(parts.map((p) => absOf(p[key])))
    const amounts = lines.map(keyAmount)
    if (amounts.some((a) => a === null)) continue
    const sum = sumOf(amounts as Decimal[])
    const off = absDecimal(minus(sum, total))
    const unit = minorUnit(row[key].currency, [total.scale, ...amounts.map((a) => a!.scale)])
    if (compareDecimals(off, unit) <= 0) continue
    const sorted = [...lines].sort((a, b) => compareText(a.id, b.id))
    const held = out.get(row.id) ?? []
    out.set(row.id, [...held, ...sorted])
  }
  return out
}

/** The old lines `items` take the place of (R8, R8a, S2): each with the ref that replaces it. */
function replacesOf(items: readonly Item[]): MoneyLoverReplace[] {
  return items.flatMap((x) => x.replaces.map((line_id) => ({ line_id, by: x.ref })))
}

function refsOfGroup(g: MlGroup): string[] {
  return g.kind === 'split' ? [...g.refs] : [g.ref]
}

/** The bank's proposal shape of an outcome (what `importable` and the page read); `row` is a missing line's. */
function proposalOf(o: MoneyLoverOutcome, row: UUID | null): Proposal {
  switch (o.kind) {
    case 'augment':
    case 'update':
    case 'other_side':
      return { action: 'add', transaction_id: o.transaction_id, patch: o.patch }
    case 'cover':
      return { action: 'add', transaction_id: o.rows[0]!.transaction_id, patch: o.rows[0]!.patch }
    case 'create':
      return { action: 'create', id: o.id, input: o.input }
    case 'skip':
      return { action: 'ignore' }
    case 'missing':
      return o.delete && row !== null
        ? { action: 'delete', transaction_id: row }
        : { action: 'record', transaction_id: row, patch: null }
    case 'stray':
      return { action: 'delete', transaction_id: o.transaction_id }
  }
}

function previewOf(
  o: MoneyLoverOutcome | null,
  rows: ReadonlyMap<string, Transaction>,
): Transaction | null {
  if (o === null) return null
  switch (o.kind) {
    case 'augment':
    case 'update':
    case 'other_side': {
      const row = rows.get(o.transaction_id)
      return row === undefined ? null : patched(row, o.patch)
    }
    case 'cover': {
      const row = rows.get(o.rows[0]!.transaction_id)
      return row === undefined ? null : patched(row, o.rows[0]!.patch)
    }
    case 'create':
      return created(o.id, o.input)
    default:
      return null
  }
}

/** What importing the line without deciding does ("Default: …"); null while it waits. */
function defaultTextOf(o: MoneyLoverOutcome | null): string | null {
  if (o === null) return null
  switch (o.kind) {
    case 'augment':
    case 'other_side':
      // An augment may also carry a T5 link (the row's other side), so the words name both.
      return "Default: adds MoneyLover's note, and the link to the other account where there is one, to your row"
    case 'update':
    case 'cover':
      return "Default: adds MoneyLover's note to your row"
    case 'create':
      return 'Default: adds a new row'
    case 'skip':
      return 'Default: ignored'
    case 'missing':
      return o.delete ? 'Default: deletes the row it made' : 'Default: keeps the row'
    case 'stray':
      return null
  }
}
