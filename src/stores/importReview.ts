import { computed, ref, shallowRef, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  getAppliedRatesRepository,
  getDatabase,
  getImportLinesRepository,
  getImportRulesRepository,
  getImportStagingRepository,
  getRateService,
  getTransactionsRepository,
  initStagingDatabase,
} from '@/db/init'
import { balanceAndRowsBefore, balanceBefore, sumsAfter } from '@/db/balances'
import type { SqlExecutor } from '@/db/Database'
import { momentAt, momentFromWallSeconds, wallOf, type LocalMoment } from '@/db/LocalMoment'
import { moneyAmount, sumMoney, type MoneyAmount } from '@/db/MoneyAmount'
import type { ShortId } from '@/db/shortId'
import { newId, type UUID } from '@/db/uuid'
import type { Account, CategoryPart, ImportLine, ImportRule, Transaction } from '@/db/types'
import type { ImportedSoFar } from '@/db/repositories/ImportLinesRepository'
import { ruleId, type ImportRuleInput } from '@/db/repositories/ImportRulesRepository'
import type {
  ChoiceUpdate,
  ImportStagingRepository,
  KeptFile,
  StagedGroup,
} from '@/db/repositories/ImportStagingRepository'
import type {
  NewTagInput,
  TransactionCreateInput,
  TransactionUpdateInput,
} from '@/db/repositories/TransactionsRepository'
import { addDays, todayLocal } from '@/money/dates'
import { RateHistory } from '@/money/rateHistory'
import { ACCOUNT_REASON, ofStatement, statementOf } from '@/import/accounts'
import { autoSummary } from '@/import/autoSummary'
import { netOf, pocketsNamedByMoves, recordedFieldsOf } from '@/import/bridges'
import { writeCommit, type CommitScope } from '@/import/commit'
import {
  leavingRefs,
  leftAs,
  planCommit,
  RowTakenTwiceError,
  type CommitUnit,
} from '@/import/commitPlan'
import { type SameEntry } from '@/import/alreadyNote'
import { readStatement, type ReadResult } from '@/import/detect'
import { dataFingerprint } from '@/import/fingerprint'
import { applyBulk, editWith, type BulkFields, type BulkSkip } from '@/import/bulkEdit'
import { FEE_STAND_IN, keptEditFor, mainCategoryOf, withoutKeptEdit } from '@/import/keptEdit'
import { deviceZone } from '@/db/SyncedSettingKey'
import { zoneName } from '@/format/zoneName'
import { chooseZone, hasTimeOfDay, lineAt, lineKeyOf } from '@/import/keys'
import { forEachYielding, yieldNow } from '@/import/yieldToMain'
import { guessMerchant } from '@/import/memory'
import type { LoneLeg } from '@/import/pairs'
import { compareText } from '@/import/bridges'
import {
  allAsIsRefs,
  balanceInstants,
  balanceKey,
  balancesAfter,
  buildReview,
  importable,
  inheritedEdit,
  leads,
  INTEREST_FEE,
  missingPocketStatements,
  partViews,
  PICK_DAYS,
  REOPEN_WORDS,
  reviewWithHolds,
  ROW_NOT_ADDED,
  rowsOf,
  tickedRefs,
  type ChoiceAt,
  type ReviewHolds,
  type ReviewSnapshot,
} from '@/import/review'
import {
  currentPartKey,
  identitiesOf,
  resolvedAnswers,
  setupOf,
  tagResolver,
} from '@/import/reviewSetup'
import { sameIdentity, type FileIdentity } from '@/import/identity'
import { partWords, recordedRefusal, splitOf } from '@/import/oneStatement'
import { foldKeyOf, memberKey, partKeyOf, ruleKeyOf, sameAnswer } from '@/import/parts'
import { isTransfer, patched, rowChange, sideOf, type RowChange } from '@/import/reviewPatch'
import { accountSide, planTransaction, type Planned } from '@/import/revolutPlan'
import { fileTypeOf } from '@/import/fileType'
import { saveFile } from '@/import/saveFile'
import { undoBlockedIn, undoImport } from '@/import/undo'
import { DEFAULT_TOLERANCES } from '@/import/tolerances'
import { loadZoneLookup } from '@/import/zones'
import { moneyLoverAnswerRefusal, moneyLoverPartRule } from '@/import/moneylover/accounts'
import { planMoneyLoverCommit } from '@/import/moneylover/commitPlan'
import { legKey } from '@/import/moneylover/match'
import {
  buildMoneyLoverReview,
  joinReviews,
  moneyLoverRowRefusal,
  type MoneyLoverReviewBuilt,
} from '@/import/moneylover/review'
import { readMoneyLoverSnapshot } from '@/import/moneylover/snapshot'
import { supersede } from '@/import/moneylover/supersede'
import {
  isMoneyLoverFile,
  MONEYLOVER_SOURCE,
  type MoneyLoverCommit,
  type MoneyLoverCorrection,
  type MoneyLoverOffer,
  type MoneyLoverOutcome,
} from '@/import/moneylover/types'
import {
  STATEMENT_SOURCES,
  type CommitResult,
  type CompletedByLine,
  type Decision,
  type FeePart,
  type FeeSlot,
  type FileFormat,
  type KeptEdit,
  type KeptLineChoice,
  type KeptPartAnswer,
  type LineChoice,
  type Missing,
  type MoneyLoverChoice,
  type MoneyLoverMode,
  type ParsedLine,
  type PartAnswer,
  type PartKey,
  type PartView,
  type PromptKey,
  type Proposal,
  type Review,
  type ReviewLine,
  type StagedAnswers,
  type StagedFile,
  type StagedLine,
  type StagedTag,
} from '@/import/types'
import { useAccountsStore } from './accounts'
import { useTagsStore } from './tags'
import { useTimeSettingsStore } from './timeSettings'
import { useTransactionsStore } from './transactions'

// The import's review in progress (import design §5, §9, §12; engine plan Task 19): it reads
// dropped files, keeps the review in the staging database (a second SQLite database on this
// device, never synced), builds the review over a snapshot of both databases, takes Pavel's
// answers and decisions, and commits through `planCommit` and `writeCommit`.
//
// Write-through: every action writes to staging (or commits) first, then reads a fresh snapshot
// and builds the review again (`setTicked` alone patches the held review: a tick changes nothing
// else). A failed write rethrows and leaves the state as it was. Actions run one at a time
// (`exclusive`), so each one reads the choices the one before it wrote. Every read and every
// lazy load (pdf.js, the zone lookup) happens outside any database transaction, and no read
// spans the two databases.
//
// A row decision (`decide`: "add", "Pick one of my rows…", a transfer linked) is worked out over a
// fresh review before anything is stored (R3): one the review would refuse, or one that would take
// a row another line holds, writes nothing and throws (`DecisionRefusedError`, `RowTakenTwiceError`).
//
// Another tab (or the installed app beside a browser tab) writes the same two databases unheard
// (the final review's I1). So a choice write applies its change to the choice as staged now
// (`writeChoices`, `ImportStagingRepository.updateChoices`), never to the held copy: a tick or an
// edit never drops a pick, an edit or an account staged elsewhere. And every commit builds the
// review again first and compares each line with what this tab showed (`shownFor`, `unlike`: its
// proposal, and its choices but the tick): Import selected, Import all as is and Ignore selected
// hold back a line unlike it (`asShown`, `changedSince`), and Save now refuses one ("…: this line
// changed since you opened it."), never overriding a pick made in another tab.
//
// A kept edit holds a whole transaction, amounts included, made for the grouping its line had
// when the dialog opened: one line, a "Combine into one" group (design §9.8) or a pair. So it is
// never carried to another grouping (the final review's P-1 and N1, and its third pass, (a)):
// Keep for import stamps beside it the lines it was made for (`LineChoice.edit_refs`, the review
// line's refs the dialog showed), and the review uses it only for a review line of exactly those
// lines (`keptEditFor`), whatever changed the grouping since (Ignore selected showing a group
// apart, a line imported or removed, another tab); so does this store's dialog draft. The other
// lines of a kept edit's text follow it in the review as guesses (MATCH-14.12): nothing is written
// on them.
// Combine and Split up take the kept edits of the lines they regroup out (`regrouped`), and so
// do Remove file and Undo for an edit made with a line of a file no longer on the device
// (`removeFile`, `restoreIn`, `withoutKeptEdit`); Keep for import and
// Save now keep an edit only while staging still has its line in the group this tab showed
// (`keepEdit`).
//
// Undo of the last Import (design §9.6, `undo.ts`): `undoStamp` names the Import whose record
// staging keeps (`last_commit`; Import selected, Import all as is, Save now and Ignore selected
// each replace it), and `canUndo` and `undoBlocked` say whether it can still be undone, read again
// (its summary only) with every refresh and after every transaction write the transactions store
// hears of. `undoLast(stamp)` undoes that Import only, and reads it once more inside its own
// write, so a change the store was not told of (a sync) still refuses it.

export type ImportPhase = 'empty' | 'accounts' | 'review' | 'result'

/**
 * An Import that failed after writing some of its batches (STAGE-16.10): its stamp, the lines its
 * written batches took and the lines it planned. Kept in staging under `failed_import`.
 */
export interface FailedImport {
  stamp: string
  written: number
  planned: number
}

/** A file in review (design §12): its lines, its parts and their answers, and what the file list says of it. */
export interface StagedFileView extends StagedFile {
  lines: number
  parts: PartView[]
  /** The zone its times are read in, said when it is an assumption the device's own zone contradicts; null otherwise. */
  zone_note: string | null
  /**
   * A Revolut statement's pockets that no savings statement in the review covers: those its Deposit
   * lines name (`missingPocketStatements`), then those only its Current transfers name
   * (`pocketsNamedByMoves`, STMT-02.15).
   */
  missing_pockets: string[]
  /**
   * Why the file could not be read (`ReadResult.error`), kept for this session only: it may
   * quote the statement, so it is shown on screen only, never logged, stored or sent. After a
   * reload only the file's note ("Not readable") is left.
   */
  error: string | null
  /** Whose statement it is (`fileIdentities`, MTKR-324): a CSV's is its account PDF's; null when unknown. */
  identity: FileIdentity | null
  /**
   * Whose statement the account question takes it for (`FileIdentities.foldIdentity`): its
   * identity, or a savings statement's that does not say, that of the files it is tied to
   * (STMT-03.29). Never kept with a rule.
   */
  fold_identity: FileIdentity | null
  /** The files of the review that show the same account's lines (`fileIdentities`), in file order. */
  tied: UUID[]
  /**
   * The files of the review that are the same statement in another format (`FileIdentities.twins`,
   * MTKR-364): their same part is one account's. In file order.
   */
  twins: UUID[]
  /**
   * Its holders' names as the statement writes them, joined by " & " (a CSV: its account PDF's),
   * for telling two people's files apart on screen (`fileLabels`); null when unknown.
   */
  holder: string | null
  /**
   * A MoneyLover export's MoneyLover accounts among its lines in review ("6 accounts"); absent on
   * a bank statement. Its `parts` are empty: its account question is `moneyloverParts`.
   */
  ml_accounts?: number
}

/**
 * One answer to the account question and the parts it answers: one part of one file, or the
 * parts of several files that the question asks about together.
 */
export interface PartAnswerGroup {
  parts: readonly { fileId: UUID; part: PartKey }[]
  answer: PartAnswer
}

/**
 * A rule as staging keeps it until the next Import saves it: a part rule also names the file
 * parts it answers (`stagedFrom`), so answering one of them again replaces only its own rule.
 * Staging only: saving keeps the rule's own fields (`ImportRulesRepository.saveIn`).
 */
export type StagedPartRule = ImportRuleInput & {
  from?: string[]
  /** Kept from a CSV's balance, not answered: Undo of the Import that saves it takes it back (MTKR-337). */
  balance?: true
  /**
   * The saved rules this Current rule retires (also in `replaces`): the rules kept under the
   * Current account the file had before it was changed by hand (MTKR-358).
   */
  retires?: UUID[]
}

/** A file's part as a staged rule names it (`StagedPartRule.from`). */
export const stagedFrom = (fileId: UUID, part: PartKey): string => `${fileId}\n${part}`

/** A file kept on the device (design §12.1); `waiting`: its lines still staged. */
export interface DeviceFileView {
  id: UUID
  name: string
  format: FileFormat
  period: { from: string; to: string } | null
  size: number
  imported_at: Date | null
  waiting: number
  /**
   * The file's note, the one the file list shows (`StagedFile.note`): "Not readable" for a file
   * a reader recognised but could not read, "Not recognised" for one no reader knows, or a
   * parser's note; null when there is none. Kept with the file, so it outlives the review.
   */
  note: string | null
}

/**
 * A decision the review refuses (R3): `decide` stores nothing and throws this, its message the
 * review's own reason; `ref` names the line the decision was for.
 */
export class DecisionRefusedError extends Error {
  constructor(
    readonly ref: string,
    reason: string,
  ) {
    super(reason)
    this.name = 'DecisionRefusedError'
  }
}

/** Two of Pavel's own choices that give one row to two lines (`RowTakenTwiceError`): the row and the lines. */
export interface RowTakenTwice {
  transaction_id: UUID
  refs: string[]
}

/** What Import would write on one of Pavel's rows for a pick (`pickPreview`), as it is and after. */
export interface PickPreview {
  transaction_id: UUID
  /** The side of the row the lines' account is on: `from` when money leaves it. */
  side: 'from' | 'to'
  /** The row's amount on that side. */
  amount: { before: MoneyAmount; after: MoneyAmount }
  /** A transfer's other side, another account's; null when the row is no transfer. */
  far: { before: MoneyAmount; after: MoneyAmount } | null
  /** The row's moment. */
  at: { before: LocalMoment; after: LocalMoment }
  /**
   * A MoneyLover line's pick (MLOVER-06.2): the row's note and category parts as they are and
   * after, which is all a MoneyLover line writes on a row of the app; absent for a bank line.
   */
  ml?: {
    note: { before: string | null; after: string | null }
    categories: { before: CategoryPart[]; after: CategoryPart[] }
  }
}

/**
 * A MoneyLover account's answer refused (MLOVER-02.4: its rows are recorded under another account,
 * `moneyLoverAnswerRefusal`'s words), or "No category" given to a MoneyLover category that is no
 * transfer category (MLOVER-09.1): nothing was written.
 */
export class MoneyLoverAnswerRefusedError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'MoneyLoverAnswerRefusedError'
  }
}

/** Why "No category" is refused for a MoneyLover category that no export learned as a transfer one. */
export const ML_NO_CATEGORY_REFUSAL = 'Only a transfer category can have no category.'
/** Why a line's choice is refused when the line left the review meanwhile (another tab, an Import). */
export const LINE_GONE = 'This line is no longer in the review.'
/** Why a pocket or an account is refused for a MoneyLover line: its MoneyLover account's answer gives it. */
export const ML_OWN_ACCOUNT =
  "A MoneyLover line takes its account from its MoneyLover account's answer."
/** Why a merchant to make is refused for a MoneyLover line, which never writes one (MLOVER-06.2). */
export const ML_NO_MERCHANT = 'A MoneyLover line never sets a merchant.'
/** Why a zone is refused for a MoneyLover export: its rows have dates only. */
export const ML_NO_ZONE = 'A MoneyLover export has dates only: it has no time zone to set.'
/** Why the bank's account question refuses a MoneyLover account (`answerMoneyLoverPart` answers it). */
export const ML_OWN_QUESTION = 'A MoneyLover account is answered in its own question.'
/** Why a bank line's choice is refused for a MoneyLover line (a pending row's, Import again). */
export const ML_NOT_THIS_CHOICE = 'A MoneyLover line has no such choice.'
/** Why a MoneyLover offer is refused: the review built again no longer offers it (another tab, an Import). */
export const ML_OFFER_GONE = 'This choice is no longer offered: the review changed meanwhile.'
/** Why a row decision is refused for a row no longer in MoneyLover, a stray row or a row held twice. */
export const ML_OFFERS_ONLY = 'This row takes only the choices offered beside it.'
/** Why `correctToMoneyLover` makes nothing: the result offers no such correction (any more). */
export const ML_CORRECTION_GONE = "MoneyLover's balance for this account is no longer offered."
/** The note of a correction made from MoneyLover's balance (MLOVER-08.1). */
export const ML_CORRECTION_NOTE = "MoneyLover's balance"

/** What the last Import did (`result`): its summary, with the corrections MoneyLover's balance offers marked once made. */
export type ImportResultView = Omit<CommitResult, 'ml_corrections'> & {
  ml_corrections?: MoneyLoverCorrection[]
}

export interface AllAsIsCounts {
  /** The review lines "Import all as is" takes. */
  total: number
  /** Of those, the waiting lines Pavel ticked. */
  waitingTicked: number
  /** The waiting lines it leaves in the review. */
  waitingLeft: number
  /** Of those, the ones that lack something a transaction needs. */
  incompleteLeft: number
}

/**
 * What Keep for import and Save now do besides keeping the edit. The other staged lines of the
 * text need nothing: the review has them follow the edit as a guess (MATCH-14.12).
 */
export interface KeepAlso {
  /** Stage a text rule, saved with the next Import. */
  always: boolean
}

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
/** An instant after every row: `balanceBefore` it is an account's whole balance. */
const END_OF_TIME = new Date('9999-12-31T00:00:00.000Z')
const TOL = DEFAULT_TOLERANCES

/** The staging half of a snapshot: the review's files, lines and staged values. */
interface StagingRead {
  files: readonly StagedFile[]
  lines: readonly StagedLine[]
  rules: readonly ImportRuleInput[]
  newTags: readonly StagedTag[]
  /** The lines this review's Imports took with a choice of Pavel's (`kept_lines`); absent: none. */
  kept?: readonly KeptLineChoice[]
  /**
   * The MoneyLover exports in review, their staged lines and the choices of the review lines of
   * recorded MoneyLover lines with no staged line (`ml_missing`), kept apart from `files` and
   * `lines`, which the bank's review reads (MLOVER-06.2); absent with no MoneyLover export staged.
   */
  moneylover?: {
    files: readonly StagedFile[]
    lines: readonly StagedLine[]
    missingChoices: ReadonlyMap<string, LineChoice>
  }
}

/**
 * The grouping a transaction dialog opened on (`madeOn`, taken when it opens, `dialogLineOf`): the
 * staged line a kept edit is made on (the first line of its review line, which keeps it), the
 * group it was in, and the lines of the review line the dialog showed, which the edit is made for
 * (`LineChoice.edit_refs`). Every Keep for import and Save now pressed in that dialog is made on
 * it (`keepEdit`): a refusal never moves it to the grouping as it is now, so a second press from
 * the same dialog is refused the same way until Pavel opens the line again (the final review's m1).
 */
export interface MadeOn {
  ref: string
  group: StagedGroup
  refs: string[]
}

/** A rate the review asked for that the applied rates lack on its day. */
interface RateMiss {
  day: string
  from: string
  to: string
}

const reasonOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** The file a staged line's ref names: refs are `<file id>:<position>`. */
const fileOf = (ref: string) => ref.slice(0, ref.lastIndexOf(':'))

/** Why Combine and Split up refuse a MoneyLover line: its splits and covers are the review's own. */
export const ML_NOT_COMBINED =
  'Lines of a MoneyLover export are split and covered by the review itself.'

/**
 * The refs of the MoneyLover lines among `lines` that wait quietly (`MoneyLoverLineView.fold`:
 * account ignored, account asked, waits for the bank's statement): they count as waiting nowhere
 * (MLOVER-07.1).
 */
export function foldedRefsOf(lines: readonly ReviewLine[]): Set<string> {
  return new Set(lines.flatMap((l) => (l.ml !== undefined && l.ml.fold !== null ? l.refs : [])))
}

/** A MoneyLover account whose Add answer is only the question's pre-pick (`suggested`), not Pavel's or a rule's. */
const addPrePicked = (p: PartView): boolean =>
  p.answer_source === 'suggested' &&
  p.answer !== null &&
  'account_id' in p.answer &&
  p.answer.mode === 'add'

/**
 * A ref of a MoneyLover review line with no staged line (`missingRef`, `strayRef`, `twiceRef`:
 * `<file id>:missing-…`, `:stray-…`, `:twice-…`): its choice is kept in `ml_missing`. A staged
 * line's ref is `<file id>:<position>`.
 */
const isUnstagedRef = (ref: string) =>
  /^(missing|stray|twice)-/.test(ref.slice(ref.lastIndexOf(':') + 1))
/** What names the same missing line, stray row or row held twice under any export: the ref without its file. */
const unstagedKey = (ref: string) => ref.slice(ref.lastIndexOf(':') + 1)

/** `now` with each of `set`'s keys put in (an undefined value takes the key out); undefined when nothing is left. */
/** Whether two offers set the same keys to the same values (a key set to undefined takes it back) on the same lines. */
function sameOffer(a: MoneyLoverOffer, b: MoneyLoverOffer): boolean {
  const keys = (o: MoneyLoverChoice) => Object.keys(o).sort()
  const [ka, kb] = [keys(a.set), keys(b.set)]
  const value = (o: MoneyLoverChoice, k: string) =>
    JSON.stringify((o as Record<string, unknown>)[k]) ?? 'undefined'
  return (
    JSON.stringify(ka) === JSON.stringify(kb) &&
    ka.every((k) => value(a.set, k) === value(b.set, k)) &&
    JSON.stringify([...a.refs].sort()) === JSON.stringify([...b.refs].sort())
  )
}

function mergedMl(
  now: MoneyLoverChoice | undefined,
  set: MoneyLoverChoice,
): MoneyLoverChoice | undefined {
  const next: Record<string, unknown> = { ...now }
  for (const [key, value] of Object.entries(set)) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return Object.keys(next).length === 0 ? undefined : (next as MoneyLoverChoice)
}

/** Whether a MoneyLover outcome writes on the row `id` (an augment, a cover, an update, its other side, a stray row deleted). */
function writesRow(o: MoneyLoverOutcome | null | undefined, id: string): boolean {
  if (o === null || o === undefined) return false
  switch (o.kind) {
    case 'augment':
    case 'update':
    case 'other_side':
    case 'stray':
      return o.transaction_id === id
    case 'cover':
      return o.rows.some((r) => r.transaction_id === id)
    default:
      return false
  }
}

/** The legs (`legKey`) a MoneyLover outcome holds on rows of the app, the line on `account`. */
function legsOf(o: MoneyLoverOutcome | null | undefined, account: ShortId | null): string[] {
  if (o === null || o === undefined) return []
  switch (o.kind) {
    case 'augment':
      return [legKey(o.transaction_id, o.leg)]
    case 'cover':
      return o.rows.map((r) => legKey(r.transaction_id, r.leg))
    case 'update':
    case 'other_side':
      return account === null ? [] : [legKey(o.transaction_id, account)]
    default:
      return []
  }
}

/** The tag ids a write names. */
function tagIdsOf(x: TransactionCreateInput | TransactionUpdateInput): string[] {
  return [
    ...(x.categories ?? []).map((c) => c.category_id),
    ...(x.tags ?? []),
    x.merchant_id,
    x.location_id,
    x.journey_id,
  ].filter((id): id is ShortId => typeof id === 'string')
}

/** Two amounts of one currency are the same number, whatever their scales. */
function sameAmount(a: MoneyAmount, b: MoneyAmount): boolean {
  const scale = Math.max(a.scale, b.scale)
  return (
    a.currency === b.currency &&
    BigInt(a.value) * 10n ** BigInt(scale - a.scale) ===
      BigInt(b.value) * 10n ** BigInt(scale - b.scale)
  )
}

/** The bank's half of a review: its lines without the MoneyLover ones (`joinReviews`). */
function bankHalf(r: Review): Review {
  return r.lines.some((l) => l.ml !== undefined)
    ? { ...r, lines: r.lines.filter((l) => l.ml === undefined) }
    : r
}

/**
 * `${account}|${day}` of each staged statement line of the bank review `bank` not recorded and not
 * dropped, its day read in `homeZone` (`MoneyLoverSnapshot.stagedStatement`): a MoneyLover line of
 * that account within the review's fold window of such a day waits for the statement's Import
 * (moneylover design §4 "One review", `waitsForStagedStatement`). Each line by its own keyed
 * account, so both sides of a pair count.
 */
function stagedStatementOf(s: ReviewSnapshot, bank: Review, homeZone: string): Set<string> {
  const { keys } = setupOf(s)
  const out = new Set<string>()
  for (const l of bank.lines) {
    if (l.recorded !== null || l.group === 'dropped') continue
    for (const ref of [...l.refs, ...l.merged]) {
      const k = l.key !== null && l.key.ref === ref ? l.key : keys.keyed.get(ref)
      if (k === undefined) continue
      out.add(`${k.account_id}|${wallOf(momentAt(k.line_at, homeZone)).day}`)
    }
  }
  return out
}

/** `rowsOf` with the rows the MoneyLover slice read (`MoneyLoverSnapshot.rows`): every row a line of either may write on. */
function rowsIn(s: ReviewSnapshot): Map<string, Transaction> {
  const rows = rowsOf(s)
  for (const t of s.moneylover?.rows ?? [])
    if (t.deleted_at_utc === null && !rows.has(t.id)) rows.set(t.id, t)
  return rows
}

function atOrNull(line: ParsedLine, zone: string): Date | null {
  try {
    return lineAt(line, zone)
  } catch {
    return null
  }
}

function keyOrNull(line: ParsedLine, zone: string): string | null {
  try {
    return lineKeyOf(line, zone)
  } catch {
    return null
  }
}

/**
 * The line's day at the bank: its Started day, else its date, else its Completed day. Takes a
 * parsed line, or the parsed fields a recorded line keeps (`LineFields`).
 */
export function dayOfLine(line: Pick<ParsedLine, 'started' | 'date' | 'completed'>): string | null {
  return (line.started ?? line.date ?? line.completed)?.slice(0, 10) ?? null
}

/**
 * The transaction a statement line makes on its own, with nothing guessed (`draftInputOf`): its
 * account side on both sides (out of `account` when money left, else into it; none when it has
 * no account yet), its moment in `zone` (a line dated by day only: noon; one with no time of day,
 * `hasTimeOfDay`, is a date only), the bank's summary, no category, merchant or place.
 */
function lineAlone(
  line: ParsedLine,
  account: ShortId | null,
  zone: string,
  fileZone: string,
): TransactionCreateInput {
  const side = accountSide(line)
  const size = moneyAmount(Math.abs(side.value), side.scale, side.currency)
  const outgoing = side.value < 0 || (side.value === 0 && line.kind === 'charge')
  const at = line.started === null ? null : atOrNull(line, fileZone)
  return {
    account_id__from: outgoing ? account : null,
    account_id__to: outgoing ? null : account,
    amount__from: size,
    amount__to: size,
    transaction_at:
      at === null
        ? momentFromWallSeconds(dayOfLine(line) ?? todayLocal(), '12:00:00', zone)
        : momentAt(at, zone),
    transaction_at_source: at !== null && hasTimeOfDay(line, at) ? 'bank' : 'date',
    date_override: null,
    tags: [],
    categories: [],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: autoSummary(line),
  }
}

/** The day a row is listed under (`listForImport`'s): its own wall clock's day. */
const rowDay = (t: Transaction) => wallOf(t.transaction_at).day

/**
 * The live rules overlaid by the staged ones (staged on this device, saved with the next Import):
 * a staged rule replaces the live rule of the same question (`ruleId`) and is the newest, and the
 * live rules it `replaces` (an answer changed in the account question) no longer count.
 */
function rulesWithStaged(
  live: readonly ImportRule[],
  staged: readonly ImportRuleInput[],
): ImportRule[] {
  const byId = new Map<string, ImportRule>(live.map((r) => [r.id, r]))
  for (const s of staged) for (const id of s.replaces ?? []) byId.delete(id)
  const now = new Date()
  for (const s of staged) {
    const id = ruleId(s)
    const kept = byId.get(id)
    byId.set(id, {
      id,
      source: s.source,
      account_id: s.account_id,
      pattern: s.pattern,
      outcome: s.outcome,
      created_at_utc: kept?.created_at_utc ?? now,
      updated_at_utc: now,
      deleted_at_utc: null,
    })
  }
  return [...byId.values()]
}

/** The answers the rules give (`cash`, `fee`, `tax`), the newest rule of each question winning. */
function answersOf(rules: readonly ImportRule[]): StagedAnswers {
  const out: StagedAnswers = { cash: {}, fee: null, tax: null }
  const ordered = rules
    .filter((r) => r.deleted_at_utc === null)
    .sort((a, b) => a.updated_at_utc.getTime() - b.updated_at_utc.getTime())
  for (const r of ordered) {
    const p = r.pattern
    const { account_id, category_id } = r.outcome
    if (p.type === 'cash' && account_id) out.cash[p.currency] = account_id
    else if (p.type === 'fee' && category_id) out.fee = category_id
    else if (p.type === 'tax' && category_id) out.tax = category_id
  }
  return out
}

/** The rule a first-time question's answer is kept as (design §11.1). */
function promptRule(prompt: PromptKey, id: ShortId): ImportRuleInput {
  const base = { source: null, account_id: null }
  switch (prompt.kind) {
    case 'cash':
      return {
        ...base,
        pattern: { type: 'cash', currency: prompt.currency },
        outcome: { account_id: id },
      }
    case 'fee':
      return { ...base, pattern: { type: 'fee' }, outcome: { category_id: id } }
    case 'tax':
      return { ...base, pattern: { type: 'tax' }, outcome: { category_id: id } }
    case 'ml_category':
      return {
        source: 'moneylover-csv',
        account_id: null,
        pattern: { type: 'ml_category', name: prompt.name },
        outcome: { category_id: id },
      }
  }
}

/** What a bulk edit did: the lines it changed, and the lines it left as they were, by reason (`bulkEdit`). */
export interface BulkEditResult {
  changed: number
  skipped: Record<BulkSkip, number>
}

/**
 * `later`: the action hands the page back once its choice is written and patched into the held
 * review; the review is built again soon after, once for a burst of actions (STAGE-20.2).
 */
export interface SettleOption {
  later?: boolean
}

/** A choice with `patch` applied, `undefined` values taking keys out; null when nothing is left. */
function withChoice(choice: LineChoice | null, patch: Partial<LineChoice>): LineChoice | null {
  const next: Record<string, unknown> = { ...choice }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return Object.keys(next).length === 0 ? null : (next as LineChoice)
}

/** `patch` as a change of the choice as staged now (`ChoiceUpdate.update`, `withChoice`). */
const patchOf =
  (patch: Partial<LineChoice>) =>
  (choice: LineChoice | null): LineChoice | null =>
    withChoice(choice, patch)

/**
 * `choice` with `patch` applied by Combine or Split up, which put the line in another group: its
 * kept edit goes, with the tick keeping it gave (an untick stays), since an edit made for one
 * grouping, its amounts above all, does not carry to another (the final review's P-1). Pavel sees
 * the line as the review proposes it and can keep an edit again. A line with no kept edit only
 * takes `patch`.
 */
function regrouped(choice: LineChoice | null, patch: Partial<LineChoice>): LineChoice | null {
  return withChoice(withoutKeptEdit(choice), patch)
}

/** Whether two "Combine into one" groups (`StagedGroup`) are one: the same first line and lines. */
function sameGroup(a: StagedGroup | undefined, b: StagedGroup | undefined): boolean {
  if (a === undefined || b === undefined || a.combine !== b.combine) return false
  if (a.refs.length !== b.refs.length) return false
  const theirs = new Set(b.refs)
  return a.refs.every((ref) => theirs.has(ref))
}

/** Why Keep for import and Save now keep nothing for a line regrouped since the dialog opened (`keepEdit`). */
export const NOT_KEPT_REGROUPED = 'Not kept: this line was combined or split since you opened it.'

/** What a line still lacks before it can be imported, in words (`importable` says whether it can). */
const MISSING_WORDS: Record<Missing, string> = {
  category: 'a category',
  fee_category: 'the category for fees',
  tax_category: `the category for ${INTEREST_FEE}`,
  cash_account: 'the cash account',
  account: 'an account',
  rate: 'the amount that arrived',
  fee_part: 'its fee part shown again',
  fee_fit: 'a fee part that fits its amounts',
  ml_category: 'the MoneyLover category',
}
function notYet(line: ReviewLine): string {
  // A line locked only for what it lacks (`incomplete`: an add onto a row of Pavel's whose fee or
  // tax question is open, MTKR-317) says what it lacks; one locked for a choice asks for it.
  if (line.proposal === null || (line.locked && line.reason !== 'incomplete'))
    return 'pick one of its choices first.'
  // A kept edit to open again (MTKR-312): its parts cannot be told from a choice yet.
  for (const m of ['fee_part', 'fee_fit'] as const)
    if (line.missing.includes(m)) return REOPEN_WORDS[m]
  // A part waiting on a first-time question is never saved without its category (MTKR-312).
  if (line.missing.includes('tax_category'))
    return `answer which category ${INTEREST_FEE} goes to first.`
  if (line.missing.includes('fee_category')) return 'answer which category fees go to first.'
  return `it still lacks ${line.missing.map((m) => MISSING_WORDS[m]).join(' and ')}.`
}

/**
 * What a line's proposal does, to tell whether it changed since Pavel saw it: its action and the
 * row it writes or makes (`create` and `revive`: the transaction's id; `add`, `complete`,
 * `delete`, `record`: the row's; `replace`: the row and the line it is replaced by). A patch's
 * fields are not compared: the patch is worked out over the row as it is now.
 */
function proposalKey(p: Proposal | null): string {
  if (p === null) return 'none'
  switch (p.action) {
    case 'create':
    case 'revive':
      return `${p.action}|${p.id}`
    case 'add':
    case 'complete':
    case 'delete':
      return `${p.action}|${p.transaction_id}`
    case 'record':
      return `record|${p.transaction_id ?? ''}`
    case 'replace':
      return `replace|${p.transaction_id ?? ''}|${p.line_id}`
    case 'ignore':
      return 'ignore'
  }
}

/** `v` as JSON, every object's keys sorted and undefined values left out: equal values, equal text. */
function sortedJson(v: unknown): string {
  const plain = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(plain)
      : x !== null && typeof x === 'object'
        ? Object.fromEntries(
            Object.entries(x as Record<string, unknown>)
              .filter(([, y]) => y !== undefined)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, y]) => [k, plain(y)]),
          )
        : x
  return JSON.stringify(plain(v))
}

/**
 * What a line's staged choice says besides its tick (a decision, an edit, an account, a group, a
 * merchant to make), to tell whether another tab changed it since this tab read it; no choice and
 * a tick alone say the same.
 */
function choiceKey(choice: LineChoice | null): string {
  const { ticked: _ticked, ...rest } = choice ?? {}
  return sortedJson(rest)
}

const linesWord = (n: number) => (n === 1 ? '1 line' : `${n} lines`)

/**
 * What a commit that failed did, in words: how many of the `planned` lines were `written`, how
 * many of those are still in the review (`stuck`: their staging step failed), and what became of
 * the rest.
 */
function failureWords(written: number, planned: number, stuck: number, reason: string): string {
  if (written === 0) return `Nothing was imported: ${reason}`
  const parts = [
    written === planned
      ? `${written === 1 ? 'The line was' : `All ${written} lines were`} imported`
      : `${linesWord(written)} of ${planned} ${written === 1 ? 'was' : 'were'} imported`,
  ]
  if (stuck > 0) {
    parts.push(
      `${stuck === written ? (written === 1 ? 'it' : 'they') : `${stuck} of them`} could not be taken out of the review, where ${stuck === 1 ? 'it shows' : 'they show'} as seen before until the next Import`,
    )
  }
  if (written < planned) {
    const rest = planned - written
    parts.push(
      `the other ${rest === 1 ? 'line was' : `${rest} were`} not imported and ${rest === 1 ? 'stays' : 'stay'} in the review`,
    )
  }
  return `${parts.join('; ')}: ${reason}`
}

/** A row decision: one that gives the line a row of Pavel's. */
const isRowDecision = (
  d: Decision | undefined,
): d is Extract<Decision, { kind: 'add' | 'pick' | 'link_transfer' }> =>
  d !== undefined && (d.kind === 'add' || d.kind === 'pick' || d.kind === 'link_transfer')

/** The rows with a leg on each account, by account, sorted by day. */
function rowsByAccount(
  rows: readonly Transaction[],
): Map<string, { day: string; t: Transaction }[]> {
  const out = new Map<string, { day: string; t: Transaction }[]>()
  for (const t of rows) {
    const day = rowDay(t)
    for (const a of new Set([t.account_id__from, t.account_id__to])) {
      if (a === null) continue
      const list = out.get(a) ?? []
      list.push({ day, t })
      out.set(a, list)
    }
  }
  for (const list of out.values()) list.sort((x, y) => (x.day < y.day ? -1 : x.day > y.day ? 1 : 0))
  return out
}

/** The rows of `list` (sorted by day) dated `from` to `to`, both included. */
function rowsBetween(
  list: readonly { day: string; t: Transaction }[],
  from: string,
  to: string,
): Transaction[] {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid]!.day < from) lo = mid + 1
    else hi = mid
  }
  const out: Transaction[] = []
  for (let i = lo; i < list.length && list[i]!.day <= to; i++) out.push(list[i]!.t)
  return out
}

export const useImportStore = defineStore('import', () => {
  const accountsStore = useAccountsStore()
  const tagsStore = useTagsStore()
  const transactionsStore = useTransactionsStore()

  /** True once `load()` has read the review. */
  const loaded = ref(false)
  /** True while a `load()` of a store that already holds a review runs: the page shows the held review meanwhile (STAGE-11.9). */
  const refreshing = ref(false)
  /** Why the last load, commit or Undo failed; null when it did not. Never a file's read error. */
  const error = ref<string | null>(null)
  /**
   * `error` when an Undo said it (`undoLast`: refused, or undone with its lines not put back), null
   * when the store's last word is another's. The page says it where the Undo's own place may be
   * gone (its toast, its result screen); a failed Import is said by the action bar or the dialog.
   */
  const undoError = ref<string | null>(null)
  /** What an Undo that went through has to tell (not a failure): shown as an ordinary note. */
  const undoNote = ref<string | null>(null)
  /**
   * How many saved rules the staged answers retire when the Import goes in (a CSV alone's Current
   * changed by hand, MTKR-358): the page says so beside the question.
   */
  const retiringRules = ref(0)
  /** Sets `error`, and `undoError` with it when an Undo says it. */
  function say(words: string | null, ofUndo = false): void {
    error.value = words
    undoNote.value = null
    undoError.value = ofUndo ? words : null
    failureReason.value = null // only the commit that failed sets it again, after its words
  }
  /** The snapshot the held review was built from; `planCommit` takes this pair. */
  const snapshot = shallowRef<ReviewSnapshot | null>(null)
  const review = shallowRef<Review | null>(null)
  /** The files in review: not imported yet, or with lines still staged. */
  const files = shallowRef<readonly StagedFileView[]>([])
  /** The staged lines as parsed, with Pavel's choices: the bank statements' (a MoneyLover export's are `moneyloverStaged`). */
  const staged = shallowRef<readonly StagedLine[]>([])
  /** The MoneyLover exports' staged lines as parsed, with Pavel's choices (store contract G1). */
  const moneyloverStaged = shallowRef<readonly StagedLine[]>([])
  /**
   * The MoneyLover half of the held review as `buildMoneyLoverReview` gave it (its lines are in
   * `review`, after the bank's): its parts, its category suggestions, its learned transfer
   * categories, and why Pavel's stored row decisions did not stand (`refused`); null with no
   * MoneyLover export in review.
   */
  const mlReview = shallowRef<MoneyLoverReviewBuilt | null>(null)
  /**
   * What the last Import did; set until dismissed. In memory only: a reload loses it, the
   * corrections a MoneyLover Import offers (`ml_corrections`, MLOVER-08.1) with it.
   */
  const result = shallowRef<ImportResultView | null>(null)
  /** Per account, what has been imported so far. */
  const importedSoFar = shallowRef<readonly ImportedSoFar[]>([])
  /** The live import rules (the rules list). */
  const rules = shallowRef<readonly ImportRule[]>([])
  /** Every file kept on this device, newest first. */
  const deviceFiles = shallowRef<readonly DeviceFileView[]>([])
  /** The names `receiveShared` last staged and those already kept; cleared by the next drop or answer. */
  /** For each file of the last drop found already in review, the name of the staged file with its bytes. */
  const sameAs = shallowRef<SameEntry[]>([])
  const received = shallowRef<{ added: string[]; already: string[] } | null>(null)
  /**
   * The lines a commit refused because the row they write was deleted while it wrote: they stay
   * staged, unticked (a tick was consent to the proposal shown). A line stays named until a later
   * commit takes it (an Import, or Ignore selected, which keeps it in the review as ignored
   * earlier; `commit`) or it leaves staging (Discard; `holdReview`): dismissing the result, a commit
   * that does not take it and an Undo that does not put it back keep it (`lineMark`).
   */
  const refused = shallowRef<readonly string[]>([])
  /** The lines of the last Import refused for giving one row to two of them (`RowTakenTwiceError`); null otherwise. */
  const takenTwice = shallowRef<RowTakenTwice | null>(null)
  /**
   * The last Import (Import selected, Import all as is) that failed after writing some of its
   * batches (STAGE-16.10): its stamp, how many of its lines those batches took (`written`, above 0)
   * and how many it planned (`planned`), the counts its error words (`failureWords`). Kept in
   * staging (`failed_import`) and read with every refresh, so a reload still has it. The page offers
   * that Import's Undo beside the error while `stamp` is `undoStamp`. Only a commit that writes
   * replaces or clears it, so a retry that writes nothing leaves it (that Import stays the one Undo
   * takes, STAGE-16.4); its Undo and Discard clear it too.
   */
  const lastFailure = shallowRef<FailedImport | null>(null)
  /**
   * Why the last commit that failed did (`failureWords` puts it after its counts), for this session
   * only: the page says the counts once, in the failed Import's section, and the bar says this.
   */
  const failureReason = ref<{ reason: string; written: number; stuck: boolean } | null>(null)
  /** Holds `failed` as `lastFailure` and keeps it in staging; a staging write that fails is only reported. */
  async function keepFailure(failed: FailedImport | null): Promise<void> {
    lastFailure.value = failed
    try {
      await staging().setValue('failed_import', failed)
      unkept = null
    } catch (e) {
      // What the page shows stays what this session set: `refreshAll` must not read the older
      // staged value over it (STAGE-16.10). A reload loses it with the write.
      unkept = { value: failed }
      console.warn('Could not keep the failed import for a reload.', e)
    }
  }
  /** The failure `keepFailure` could not write to staging (`value` null: its clearing), until a write succeeds. */
  let unkept: { value: FailedImport | null } | null = null
  /**
   * The lines an Import left staged because their proposal changed since Pavel saw it (a row he
   * picked or a line adds to was deleted or changed elsewhere, or by a sync): "changed since you
   * looked". Kept like `refused`. The Import unticks them in staging, whatever their new default,
   * so each comes back unticked until Pavel ticks it.
   */
  const changedSince = shallowRef<readonly string[]>([])
  /** What the shown result's balance checks were read over (the Import's files and lines); `recheckBalances` reads it again. */
  let afterInputs: StagingRead | null = null
  /** The lines `asShown` held back in the commit running now; read by `commit`. */
  let heldBack: string[] = []
  /**
   * The last Import's record as last read (`checkUndo`): its stamp, and why it cannot be undone
   * (`undoBlockedIn`), null when it can; null when there is none.
   */
  const lastImport = shallowRef<{ stamp: string; blocked: string | null } | null>(null)

  /** Each staged line by ref (a MoneyLover export's too), and the review line each ref is shown in. */
  let stagedByRef = new Map<string, StagedLine>()
  let lineOfRef = new Map<string, ReviewLine>()
  /**
   * The refs the held review shows of recorded MoneyLover lines with no staged line (a line
   * missing from the export, a stray row, a row held twice), with their choices (`ml_missing`):
   * shown, so a mark on one stays and a choice another tab made on one is told (store contract G13).
   */
  let unstagedChoices = new Map<string, LineChoice | null>()
  /** Every ref of a MoneyLover line: its staged lines' and its review lines'. */
  let mlRefs = new Set<string>()
  /** How the held review gives Pavel's rows to its lines (`reviewWithHolds`); a tick changes none of it. */
  let holds: ReviewHolds | null = null
  /** The recorded lines the held review was built over, by id. */
  let recordedById = new Map<string, ImportLine>()
  /** Read errors of the files this session read (`StagedFileView.error`), by file id. */
  const readErrors = new Map<string, string>()
  let askedToPersist = false
  let rateHistory: RateHistory | null = null
  const askedRates = new Set<string>()
  let zoneLookup: ((lat: number, lon: number) => string) | null = null

  // ---------- one action at a time ----------

  let queue: Promise<unknown> = Promise.resolve()
  /** Runs `fn` once every action before it has finished. */
  function exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = queue.then(fn)
    queue = run.catch(() => {})
    return run
  }

  const staging = () => getImportStagingRepository()
  const choiceOf = (ref: string): LineChoice | null =>
    stagedByRef.get(ref)?.choice ?? unstagedChoices.get(ref) ?? null
  /** The line `ref` is in the held review: a staged line, or a MoneyLover review line with no staged line. */
  const isShown = (ref: string) => stagedByRef.has(ref) || unstagedChoices.has(ref)
  /** The ref of the review line `ref` is shown in (a combined group's first line, the line a copy shows as); `ref` itself when none. */
  const lineRef = (ref: string) => lineOfRef.get(ref)?.ref ?? ref
  /** The group the staged line `ref` is in as this tab read staging (`StagedGroup`). */
  const heldGroupOf = (ref: string): StagedGroup => {
    const combine = choiceOf(ref)?.combine ?? null
    if (combine === null) return { combine, refs: [ref] }
    return {
      combine,
      refs: staged.value.filter((l) => l.choice?.combine === combine).map((l) => l.ref),
    }
  }
  /**
   * The line an edit for the review line holding `ref` is made on (its first line, which keeps
   * it), that line's group as this tab shows it now (`heldGroupOf`) and the review line's lines:
   * what `keepEdit` compares staging with. A dialog takes it when it opens (`MadeOn`).
   */
  const madeOn = (ref: string): MadeOn => {
    const own = lineRef(ref)
    return { ref: own, group: heldGroupOf(own), refs: [...(lineOfRef.get(own)?.refs ?? [own])] }
  }
  /**
   * Pavel's kept edit of the review line holding `ref`, when it was made for exactly that line's
   * lines (`keptEditFor`): the edit the review uses for it; none otherwise.
   */
  const keptEditOf = (ref: string): KeptEdit | undefined => {
    const l = lineOfRef.get(ref)
    return l === undefined ? undefined : keptEditFor(choiceOf(l.ref), l.ref, l.refs)
  }

  // ---------- the snapshot ----------

  async function readStaging(): Promise<StagingRead> {
    const repo = staging()
    const [stagedFiles, lines, stagedRules, newTags, kept] = await Promise.all([
      repo.files(),
      repo.lines(),
      repo.value<ImportRuleInput[]>('rules'),
      repo.value<StagedTag[]>('new_tags'),
      repo.value<KeptLineChoice[]>('kept_lines'),
    ])
    retiringRules.value = new Set(
      ((stagedRules ?? []) as StagedPartRule[]).flatMap((r) => r.retires ?? []),
    ).size
    const read: StagingRead = {
      files: stagedFiles,
      lines,
      rules: stagedRules ?? [],
      newTags: newTags ?? [],
      kept: kept ?? [],
    }
    // A MoneyLover export's lines are no bank statement's: the bank's review never reads them
    // (MLOVER-06.2). Their slice is read only while such an export is in review.
    const ml = new Set<string>(stagedFiles.filter(isMoneyLoverFile).map((f) => f.id))
    if (ml.size === 0) return read
    const missing = (await repo.value<Record<string, LineChoice>>('ml_missing')) ?? {}
    return {
      ...read,
      files: stagedFiles.filter((f) => !ml.has(f.id)),
      lines: lines.filter((l) => !ml.has(l.file_id)),
      moneylover: {
        files: stagedFiles.filter((f) => ml.has(f.id)),
        lines: lines.filter((l) => ml.has(l.file_id)),
        missingChoices: new Map(Object.entries(missing)),
      },
    }
  }

  async function rateHistoryNow(): Promise<RateHistory> {
    rateHistory ??= RateHistory.fromApplied(await getAppliedRatesRepository().listAll())
    return rateHistory
  }

  async function zoneAtNow(): Promise<((lat: number, lon: number) => string) | null> {
    if (zoneLookup === null) {
      try {
        zoneLookup = await loadZoneLookup()
      } catch {
        // Not loaded: the zone comes from the rows' own zones; tried again next time.
      }
    }
    return zoneLookup
  }

  /**
   * The app's half of a snapshot over `st` (design §5 steps 5–7): the rules (the staged ones
   * over the live), the lines recorded with the staged keys and around the files' period, the
   * balances the checks and the account ranking read, the rows around the period, the memory's
   * examples, the lone legs, the rows each line may pick, and the transactions the recorded
   * lines point to; with a MoneyLover export in review, its slice (`readMoneyLoverSnapshot`), its
   * `stagedStatement` still empty. Reads the app's database only, each read on its own.
   */
  async function readSnapshot(
    st: StagingRead,
    misses: Map<string, RateMiss>,
  ): Promise<ReviewSnapshot> {
    const importLines = getImportLinesRepository()
    const transactions = getTransactionsRepository()
    const accounts = toRaw(accountsStore.accounts) as Account[]
    const tags = toRaw(tagsStore.tags)
    const accountIds = accounts.filter((a) => a.deleted_at_utc === null).map((a) => a.id)
    const zoneOfFile = new Map(st.files.map((f) => [f.id as string, f.zone]))
    const lines = st.lines.filter((l) => zoneOfFile.has(l.file_id))

    const [liveRules, history, zoneAt] = await Promise.all([
      getImportRulesRepository().list(),
      rateHistoryNow(),
      zoneAtNow(),
    ])
    const allRules = rulesWithStaged(liveRules, st.rules)
    const today = todayLocal()
    const rateOn = (day: string, from: string, to: string): number | null => {
      if (from === to) return 1
      if (day <= today && !history.hasOwn(day, from, to))
        misses.set(`${day}|${from}|${to}`, { day, from, to })
      return history.tableFor(day).convert(1, from, to)
    }

    // The lines recorded under the staged keys (any account, any time), and around the period.
    const keysBySource = new Map<string, Set<string>>()
    let minAt: number | null = null
    let maxAt: number | null = null
    let firstDay: string | null = null
    await forEachYielding(lines, (l) => {
      const zone = zoneOfFile.get(l.file_id)!
      const key = keyOrNull(l.line, zone)
      if (key !== null)
        keysBySource.set(l.line.source, (keysBySource.get(l.line.source) ?? new Set()).add(key))
      const at = atOrNull(l.line, zone)?.getTime() ?? null
      if (at !== null) {
        minAt = minAt === null ? at : Math.min(minAt, at)
        maxAt = maxAt === null ? at : Math.max(maxAt, at)
      }
      const day = dayOfLine(l.line)
      if (day !== null && (firstDay === null || day < firstDay)) firstDay = day
    })
    const byKeys = (
      await Promise.all(
        [...keysBySource].map(([source, keys]) => importLines.forKeys(source, [...keys])),
      )
    ).flat()
    // A day more on each side than `pendingDays`: line moments and the days around them meet at midnight.
    const reach = (TOL.pendingDays + 1) * DAY_MS
    const inPeriod =
      minAt === null || maxAt === null
        ? []
        : // MoneyLover lines are not the bank's record (MLOVER-06.2).
          (
            await importLines.inPeriod(accountIds, new Date(minAt - reach), new Date(maxAt + reach))
          ).filter((l) => l.source !== 'moneylover-csv')
    const recordedById = new Map<string, ImportLine>()
    for (const r of [...byKeys, ...inPeriod]) recordedById.set(r.id, r)
    const recorded = [...recordedById.values()]

    // Pavel's rows: one read from the earliest day any list needs, filtered for each.
    const back = Math.max(TOL.refundDays, TOL.transferDays, PICK_DAYS)
    const rows =
      firstDay === null
        ? []
        : await transactions.listForImport(accountIds, addDays(firstDay, -back))
    const refundFrom = firstDay === null ? '' : addDays(firstDay, -TOL.refundDays)
    const transferFrom = firstDay === null ? '' : addDays(firstDay, -TOL.transferDays)
    const refundable = rows.filter((t) => rowDay(t) >= refundFrom)
    const periodRows = rows.filter((t) => rowDay(t) >= transferFrom)
    const zoneReach = TOL.typedZoneHours * HOUR_MS
    const around =
      minAt === null || maxAt === null
        ? []
        : await transactions.rowsAround(new Date(minAt - zoneReach), new Date(maxAt + zoneReach))
    const legReach = (TOL.transferDays + 1) * DAY_MS
    const legRows =
      minAt === null || maxAt === null
        ? []
        : await transactions.rowsAround(new Date(minAt - legReach), new Date(maxAt + legReach))
    const claimed = await importLines.claimedTransactionIds(accountIds)

    const base: Omit<ReviewSnapshot, 'balances'> = {
      files: st.files,
      lines,
      answers: answersOf(allRules),
      newTags: st.newTags,
      recorded,
      claimed,
      rules: allRules,
      examples: [],
      kept: st.kept ?? [],
      transactions: periodRows,
      refundable,
      excepted: await importLines.exceptionTransactionIds(),
      around,
      loneLegs: [],
      linked: new Map(),
      accounts,
      tags,
      details: toRaw(tagsStore.detailsById),
      journeys: toRaw(tagsStore.journeyDatesById),
      zoneAt,
      rateOn,
      pickable: new Map(),
    }
    const db = getDatabase()
    const read = await Promise.all(
      balanceInstants(base).map(
        async ({ account_id, at }) =>
          [balanceKey(account_id, at), await balanceAndRowsBefore(db, account_id, at)] as const,
      ),
    )
    const balances = new Map(read.map(([key, b]) => [key, b.balance]))
    // The accounts with no row before an instant: a CSV alone's opening continues none (MTKR-330).
    const unrecorded = new Set(read.flatMap(([key, b]) => (b.rows ? [] : [key])))
    const partial: ReviewSnapshot = { ...base, balances, unrecorded }

    // What needs each line's account and key: the memory's examples, the rows to pick from.
    const { keys, rules: resolved } = setupOf(partial)
    const lineByRef = new Map(lines.map((l) => [l.ref, l.line]))
    const stepContext = { rules: resolved, tags, details: base.details, accounts, tolerances: TOL }
    const textMatches = new Set<string>()
    const merchantIds = new Set<ShortId>()
    const pickable = new Map<string, Transaction[]>()
    const byAccount = rowsByAccount(rows)
    await forEachYielding(keys.keyed.values(), (k) => {
      const line = lineByRef.get(k.ref)!
      textMatches.add(k.text_match)
      const merchant = guessMerchant(
        {
          ref: k.ref,
          source: line.source,
          account_id: k.account_id,
          kind: line.kind,
          amount: accountSide(line),
          text: line.text,
          text_match: k.text_match,
          at: k.line_at,
          reference: line.pdf?.reference ?? null,
        },
        stepContext,
      )
      if (merchant) merchantIds.add(merchant.value)
      const day = dayOfLine(line)
      if (day !== null) {
        pickable.set(
          k.ref,
          rowsBetween(
            byAccount.get(k.account_id) ?? [],
            addDays(day, -PICK_DAYS),
            addDays(day, PICK_DAYS),
          ),
        )
      }
    })
    const examples = await importLines.examples([...textMatches], [...merchantIds])

    // The one-leg rows of Pavel's accounts around the period that a statement line made.
    const oneLeg = legRows.filter(
      (t) => (t.account_id__from === null) !== (t.account_id__to === null),
    )
    const legById = new Map(oneLeg.map((t) => [t.id as string, t]))
    const legLines = (await importLines.forTransactions(oneLeg.map((t) => t.id))).filter(
      (l) => l.transaction_id !== null,
    )
    const isStatement = (l: ImportLine) =>
      (STATEMENT_SOURCES as readonly string[]).includes(l.source)
    const heldByStatement = new Set(legLines.filter(isStatement).map((l) => l.transaction_id))
    // A MoneyLover line counts only when it is a transfer row it added itself (`imported`: a
    // plain row would meet any bank line of the opposite amount) and no statement line holds it: a `joined` one augmented a bank-made row, and a statement line that took the
    // row over stands instead (MLOVER-07.5, 03.6).
    const loneLegs: LoneLeg[] = legLines
      .filter(
        (l) =>
          isStatement(l) ||
          (l.source === 'moneylover-csv' &&
            l.kind === 'transfer' &&
            l.state === 'imported' &&
            !heldByStatement.has(l.transaction_id)),
      )
      .flatMap((l) => {
        const t = legById.get(l.transaction_id!)
        return t ? [{ transaction: t, line: l }] : []
      })

    // The live transactions the recorded lines point to: the rows read already, then the rest by id.
    const known = new Map<string, Transaction>()
    for (const t of [...rows, ...around, ...legRows]) known.set(t.id, t)
    for (const e of examples) known.set(e.transaction.id, e.transaction)
    const linked = new Map<UUID, Transaction>()
    const unread = new Set<UUID>()
    for (const r of recorded) {
      if (r.transaction_id === null) continue
      const t = known.get(r.transaction_id)
      if (t) linked.set(r.transaction_id, t)
      else unread.add(r.transaction_id)
    }
    for (const id of unread) {
      const t = await transactions.findById(id)
      if (t) linked.set(id, t)
    }

    const full: ReviewSnapshot = { ...partial, examples, loneLegs, linked, pickable }
    if (st.moneylover === undefined) return full
    // The MoneyLover slice (moneylover design §4): its own reads, the home zone read now (another
    // tab or a sync may have changed it). `stagedStatement` needs the bank's review: `rebuild`
    // fills it once that is built.
    const time = useTimeSettingsStore()
    await time.hydrate()
    const slice = await readMoneyLoverSnapshot(
      { importLines, transactions },
      { ...st.moneylover, accounts, homeZone: time.effectiveHomeZone },
    )
    return { ...full, moneylover: { ...slice, stagedStatement: new Set() } }
  }

  // ---------- the held review ----------

  /** Each file in review as the file list shows it. */
  function fileViews(s: ReviewSnapshot): StagedFileView[] {
    const parts = partViews(s, s.rules)
    const { identity, tied, foldIdentity, twins } = identitiesOf(s)
    const holdersOf = (f: StagedFile): string[] => f.hints.holders ?? []
    const holderOf = (f: StagedFile): string | null => {
      const own = holdersOf(f)
      if (own.length > 0) return own.join(' & ')
      if (f.format !== 'revolut-csv') return null
      // A CSV names no one: its account PDF's holders, when its PDFs agree.
      const named = [
        ...new Set(
          (tied.get(f.id) ?? [])
            .map((id) => s.files.find((x) => x.id === id))
            .filter((x) => x?.format === 'revolut-pdf' && holdersOf(x).length > 0)
            .map((x) => holdersOf(x!).join(' & ')),
        ),
      ]
      return named.length === 1 ? named[0]! : null
    }
    const formatOf = new Map(s.files.map((f) => [f.id as string, f.format]))
    const savingsLines = s.lines.filter((l) => formatOf.get(l.file_id) === 'revolut-savings-pdf')
    const linesOf = new Map<string, StagedLine[]>()
    for (const l of s.lines) {
      const list = linesOf.get(l.file_id)
      if (list) list.push(l)
      else linesOf.set(l.file_id, [l])
    }
    /** A statement's pockets that no savings statement covers: by its Deposit lines, then its transfers. */
    const missingPockets = (own: readonly StagedLine[], savings: readonly StagedLine[]) => {
      const known = [...new Set([...own, ...savings].flatMap((l) => l.line.pocket ?? []))]
      return [
        ...missingPocketStatements(s.files, [...own, ...savings]),
        ...pocketsNamedByMoves(
          own.map((l) => l.line),
          known,
        ),
      ]
    }
    const device = deviceZone()
    const bank = s.files.map((f): StagedFileView => {
      const own = linesOf.get(f.id) ?? []
      const statement = f.format === 'revolut-csv' || f.format === 'revolut-pdf'
      return {
        ...f,
        lines: own.length,
        parts: parts.get(f.id) ?? [],
        zone_note:
          f.format === 'revolut-csv' &&
          f.zone_source === 'default' &&
          device !== null &&
          device !== f.zone
            ? `Times are read as ${zoneName(f.zone)} time: no earlier import of these lines says otherwise, and this device is set to ${zoneName(device)} time.`
            : null,
        missing_pockets: statement ? missingPockets(own, savingsLines) : [],
        error: readErrors.get(f.id) ?? null,
        identity: identity.get(f.id) ?? null,
        fold_identity: foldIdentity.get(f.id) ?? null,
        tied: tied.get(f.id) ?? [],
        twins: twins.get(f.id) ?? [],
        holder: holderOf(f),
      }
    })
    const ml = s.moneylover
    if (ml === undefined || ml.files.length === 0) return bank
    // A MoneyLover export: its lines and accounts; none of a statement's answering, pockets or
    // identity (its account question is `moneyloverParts`).
    const mlLinesOf = new Map<string, StagedLine[]>()
    for (const l of ml.lines) mlLinesOf.set(l.file_id, [...(mlLinesOf.get(l.file_id) ?? []), l])
    const exports = ml.files.map((f): StagedFileView => {
      const own = mlLinesOf.get(f.id) ?? []
      return {
        ...f,
        lines: own.length,
        parts: [],
        ml_accounts: new Set(own.map((l) => l.line.product)).size,
        zone_note: null,
        missing_pockets: [],
        error: readErrors.get(f.id) ?? null,
        identity: null,
        fold_identity: null,
        tied: [],
        twins: [],
        holder: null,
      }
    })
    // In the order they were dropped, as staging lists them.
    return [...bank, ...exports].sort(
      (a, b) => a.added_at.getTime() - b.added_at.getTime() || compareText(a.id, b.id),
    )
  }

  /**
   * Holds the snapshot and the review built over it: `r` the bank's review joined with the
   * MoneyLover one (`ml`, null with no MoneyLover export in review), `h` how the bank's review gives
   * Pavel's rows to its lines (the bank's `rowRefusal` reads it; the MoneyLover review holds its own
   * legs).
   */
  function holdReview(
    s: ReviewSnapshot,
    r: Review,
    h: ReviewHolds | null = holds,
    ml: MoneyLoverReviewBuilt | null = mlReview.value,
  ): void {
    snapshot.value = s
    review.value = r
    holds = h
    mlReview.value = ml
    staged.value = s.lines
    const mlLines = s.moneylover?.lines ?? []
    moneyloverStaged.value = mlLines
    stagedByRef = new Map([...s.lines, ...mlLines].map((l) => [l.ref, l]))
    const index = new Map<string, ReviewLine>()
    for (const l of r.lines)
      for (const ref of [l.ref, ...l.refs, ...l.merged]) if (!index.has(ref)) index.set(ref, l)
    lineOfRef = index
    // The review lines of recorded MoneyLover lines with no staged line: their choices are kept in
    // `ml_missing`, by ref.
    const unstaged = new Map<string, LineChoice | null>()
    const own = new Set<string>(mlLines.map((l) => l.ref))
    const missing = s.moneylover?.missingChoices
    for (const l of r.lines) {
      if (l.ml === undefined) continue
      for (const ref of [l.ref, ...l.refs]) {
        own.add(ref)
        if (!stagedByRef.has(ref)) unstaged.set(ref, missing?.get(ref) ?? null)
      }
    }
    unstagedChoices = unstaged
    mlRefs = own
    recordedById = new Map(s.recorded.map((l) => [l.id as string, l]))
    // A line named as changed or refused stays named while it is in the review (a commit that
    // writes it, such as Ignore selected, which keeps it staged, drops its mark: `commit`).
    const staysStaged = (list: readonly string[]) => list.filter(isShown)
    if (changedSince.value.some((ref) => !isShown(ref)))
      changedSince.value = staysStaged(changedSince.value)
    if (refused.value.some((ref) => !isShown(ref))) refused.value = staysStaged(refused.value)
  }

  /**
   * The review over `s`: the bank's (`reviewWithHolds`, its lines and holds as they are with no
   * MoneyLover export) and, with a MoneyLover export in review, the MoneyLover review after it
   * (`buildMoneyLoverReview`, `joinReviews`) over the snapshot with the staged statement lines the
   * bank's review shows (`stagedStatementOf`), which it gives back as the snapshot to hold.
   */
  async function built(s: ReviewSnapshot): Promise<{
    snapshot: ReviewSnapshot
    review: Review
    holds: ReviewHolds
    ml: MoneyLoverReviewBuilt | null
  }> {
    const { review: bank, holds: h } = reviewWithHolds(s)
    await yieldNow()
    const slice = s.moneylover
    if (slice === undefined) return { snapshot: s, review: bank, holds: h, ml: null }
    const full: ReviewSnapshot = {
      ...s,
      moneylover: { ...slice, stagedStatement: stagedStatementOf(s, bank, slice.homeZone) },
    }
    const ml = buildMoneyLoverReview(full)
    await yieldNow()
    return { snapshot: full, review: joinReviews(bank, ml), holds: h, ml }
  }

  /** Reads a fresh snapshot, builds the review over it and holds both. */
  async function rebuild(): Promise<void> {
    const st = await readStaging()
    // Whatever was asked to be built later is built by this one, which has read staging: a read
    // that failed leaves the request standing, for the next `settled` to try again.
    rebuildWanted = false
    const misses = new Map<string, RateMiss>()
    const read = await readSnapshot(st, misses)
    await yieldNow()
    let { snapshot: s, review: r, holds: h, ml } = await built(read)
    // A choice kept for a line with no staged line follows the line to the export that shows it now.
    const moved = await rehostMissing(s, r)
    if (moved !== null) ({ snapshot: s, review: r, holds: h, ml } = await built(moved))
    // The tags the proposals name (a merchant Pavel ticked) are staged, so their ids
    // stay the same in every rebuild until the Import makes them.
    const held = new Set<string>(st.newTags.map((t) => t.id))
    const fresh = r.new_tags.filter((t) => !held.has(t.id))
    if (fresh.length > 0) await staging().setValue('new_tags', [...st.newTags, ...fresh])
    holdReview(s, r, h, ml)
    files.value = fileViews(s)
    askForRates(misses)
  }

  /**
   * The choices `ml_missing` keeps of review lines with no staged line that the review `r` shows
   * under another export (store contract GAP-7). A missing line's ref names the export that judges
   * it, and a stray row's or a row held twice's the newest export that holds its account, so a newer
   * export, Remove file or an Undo moves the line to another ref (the same line or row: its
   * `unstagedKey`). Each choice moves to the ref the line is shown by now. Where that ref holds one
   * of its own already (a write under the old ref that raced the move), the line's own stays, and
   * comes back unticked when the two differ: an untick is never lost, and a tick is consent to the
   * choice shown, so the next Import needs a fresh one. Moved by this build rather than by the staging write that
   * moved the line, since only the review knows which export shows it now (its accounts' answers);
   * until then the choice waits under its old ref, which no line shows. The choices left under an
   * export taken off the device go after the build that moved the others (`forgetMissingOf`), unless
   * the move failed (`missingMoveFailed`). Read and written in one transaction of the staging
   * database (another tab may move or write them too). Gives `s` with the choices as kept now; null
   * when nothing moved, or when the write failed (the next build tries again).
   */
  async function rehostMissing(s: ReviewSnapshot, r: Review): Promise<ReviewSnapshot | null> {
    missingMoveFailed = false
    const ml = s.moneylover
    if (ml === undefined || ml.missingChoices.size === 0) return null
    const shownAs = new Map<string, string>()
    for (const l of r.lines) {
      if (l.ml === undefined) continue
      for (const ref of l.refs) if (isUnstagedRef(ref)) shownAs.set(unstagedKey(ref), ref)
    }
    const moves = new Map<string, string>()
    for (const ref of ml.missingChoices.keys()) {
      const to = shownAs.get(unstagedKey(ref))
      if (to !== undefined && to !== ref) moves.set(ref, to)
    }
    if (moves.size === 0) return null
    const repo = staging()
    try {
      const kept = await repo.transaction(async (tx) => {
        const now = (await repo.readValueIn<Record<string, LineChoice>>(tx, 'ml_missing')) ?? {}
        const next = new Map(Object.entries(now))
        for (const [from, to] of moves) {
          const choice = next.get(from)
          if (choice === undefined) continue
          next.delete(from)
          const own = next.get(to)
          if (own === undefined) next.set(to, choice)
          else if (sortedJson(own) !== sortedJson(choice)) next.set(to, { ...own, ticked: false })
        }
        await repo.valueIn(tx, 'ml_missing', next.size === 0 ? null : Object.fromEntries(next))
        return next
      })
      return { ...s, moneylover: { ...ml, missingChoices: kept } }
    } catch (e) {
      missingMoveFailed = true
      console.warn('Could not move the choices of the rows no longer in MoneyLover.', e)
      return null
    }
  }
  /** The last build's move of `ml_missing` choices failed: what it would have moved still waits under the old refs. */
  let missingMoveFailed = false

  /**
   * Forgets the `ml_missing` choices still kept under the exports `ids`, taken off the device
   * (Remove file, an older export a newer one replaced): run after the build that moved those
   * whose line another export shows now (`rehostMissing`), so only the ones no line shows go.
   * Nothing is forgotten when that move failed: the choices wait for the next build to move them.
   * One transaction of the staging database; a failure is only reported (a choice no line shows
   * does nothing).
   */
  async function forgetMissingOf(ids: readonly string[]): Promise<void> {
    if (ids.length === 0 || missingMoveFailed) return
    const gone = new Set(ids)
    const repo = staging()
    try {
      await repo.transaction(async (tx) => {
        const now = (await repo.readValueIn<Record<string, LineChoice>>(tx, 'ml_missing')) ?? {}
        const left = Object.entries(now).filter(([ref]) => !gone.has(fileOf(ref)))
        if (left.length === Object.keys(now).length) return
        await repo.valueIn(tx, 'ml_missing', left.length === 0 ? null : Object.fromEntries(left))
      })
    } catch (e) {
      console.warn('Could not forget the choices kept for a removed MoneyLover export.', e)
    }
  }

  // ---------- building the review later (STAGE-20.2, STAGE-20.3) ----------

  /** How long the page is quiet before a review asked for later is built, and the longest a burst of actions delays it. */
  const REBUILD_QUIET_MS = 300
  const REBUILD_MAX_WAIT_MS = 3000
  let rebuildWanted = false
  let rebuildTimer: ReturnType<typeof setTimeout> | null = null
  let rebuildWantedSince = 0

  /**
   * Asks for the review to be built again soon instead of now: an action that has written its
   * choice and patched the held review (`patchHeld`) hands the page back at once, and the build,
   * which reads everything again and takes most of a second on a big import, runs once the actions
   * after it have been taken, in the queue (`exclusive`), one build for a burst of them. Every
   * build made meanwhile satisfies the request (`rebuild` clears it); `settled` runs it at once.
   */
  function rebuildLater(): void {
    const now = performance.now()
    if (!rebuildWanted) rebuildWantedSince = now
    rebuildWanted = true
    if (rebuildTimer !== null) clearTimeout(rebuildTimer)
    const wait = Math.max(
      0,
      Math.min(REBUILD_QUIET_MS, rebuildWantedSince + REBUILD_MAX_WAIT_MS - now),
    )
    rebuildTimer = setTimeout(() => {
      rebuildTimer = null
      settled().catch((e: unknown) => {
        console.warn('Could not build the import review again.', e)
        say(
          `Could not update the review after your last change (${reasonOf(e)}). It tries again with the next change.`,
        )
      })
    }, wait)
  }

  /** Resolves once the review asked for later (`rebuildLater`) is built, and every action before it is done. */
  function settled(): Promise<void> {
    if (rebuildTimer !== null) {
      clearTimeout(rebuildTimer)
      rebuildTimer = null
    }
    return exclusive(async () => {
      if (rebuildWanted) await rebuild()
    })
  }

  /**
   * Gives the review lines holding the staged lines in `changes` their new choices in the held
   * snapshot, and ticks or unticks the review lines as the review does for a choice that ticks
   * (`ticked`): the first of the patch a full build would make over them, which `rebuildLater`
   * completes. False when a line seen before is among them, whose proposal a tick can change:
   * nothing is patched then and the caller builds the review now.
   */
  function patchHeld(changes: ReadonlyMap<string, LineChoice | null>, ticked: boolean): boolean {
    const s = snapshot.value
    const r = review.value
    if (s === null || r === null) return true
    if (r.lines.some((l) => changes.has(l.ref) && l.group === 'seen')) return false
    // A MoneyLover line takes a tick only while it does not wait (folded, or no outcome yet).
    const takes = (l: ReviewLine) =>
      l.ml !== undefined
        ? l.ml.fold === null && l.ml.outcome !== null
        : !l.locked && l.group !== 'dropped'
    const next: Review = {
      ...r,
      lines: r.lines.map((l) =>
        changes.has(l.ref) ? { ...l, ticked: takes(l) ? ticked : false } : l,
      ),
    }
    holdReview(withChoices(s, changes), next)
    return true
  }

  async function readRules(): Promise<void> {
    rules.value = await getImportRulesRepository().list()
  }

  async function readDeviceFiles(): Promise<void> {
    const kept = await staging().keptFiles()
    deviceFiles.value = kept.map((f: KeptFile) => ({
      id: f.id,
      name: f.name,
      format: f.format,
      period: f.period,
      size: f.size,
      imported_at: f.imported_at,
      waiting: f.staged_lines,
      note: f.note,
    }))
  }

  /**
   * Reads the last Import's record (its summary) and whether it can still be undone (design §9.6):
   * a row or line it names that the app's database does not hold (that database replaced since)
   * is no longer there to take back, so Undo is not offered for it.
   */
  async function checkUndo(): Promise<void> {
    const last = await staging().lastCommitSummary()
    lastImport.value =
      last === null
        ? null
        : {
            stamp: last.stamp,
            blocked: await undoBlockedIn(getDatabase(), last, { missingBlocks: true }),
          }
  }

  /**
   * Rebuilds the review and re-reads what sits beside it: the kept files, the rules, what is
   * imported so far, and whether the last Import can be undone.
   */
  async function refreshAll(): Promise<void> {
    await readRules()
    lastFailure.value =
      unkept !== null ? unkept.value : await staging().value<FailedImport>('failed_import')
    await rebuild()
    await readDeviceFiles()
    importedSoFar.value = await getImportLinesRepository().newestPerAccount()
    await checkUndo()
  }

  // A transaction written anywhere in the app may be one the last Import wrote: Undo is checked
  // again, after the actions queued before it.
  watch(
    () => transactionsStore.revision,
    () => {
      if (!loaded.value) return
      exclusive(checkUndo).catch((e: unknown) =>
        console.warn('Could not check whether the last import can be undone.', e),
      )
    },
  )

  // ---------- rates the review lacks, asked in the background ----------

  /**
   * Asks the RateService for the days the review found no rate of their own on, in the
   * background, one `ensureMany` per pair, each day once per load; when rows were written,
   * the rates are read again and the review is built again.
   */
  function askForRates(misses: ReadonlyMap<string, RateMiss>): void {
    const byPair = new Map<string, { pair: [string, string]; days: string[] }>()
    for (const [key, m] of misses) {
      if (askedRates.has(key)) continue
      askedRates.add(key)
      const pairKey = `${m.from}|${m.to}`
      const entry = byPair.get(pairKey) ?? { pair: [m.from, m.to], days: [] }
      entry.days.push(m.day)
      byPair.set(pairKey, entry)
    }
    if (byPair.size > 0) void fetchRates([...byPair.values()])
  }

  async function fetchRates(
    asks: readonly { pair: [string, string]; days: string[] }[],
  ): Promise<void> {
    try {
      const service = getRateService()
      const results = await Promise.allSettled(
        asks.map((a) => service.ensureMany(a.days, [a.pair])),
      )
      let written = 0
      for (const r of results) {
        if (r.status === 'fulfilled') written += r.value
        else console.warn('Could not fetch the exchange rates the import needs.', r.reason)
      }
      if (written > 0) {
        rateHistory = null
        await exclusive(rebuild)
      }
    } catch (e) {
      console.warn('Could not read the exchange rates the import needs.', e)
    }
  }

  // ---------- derived state ----------

  /**
   * Every MoneyLover export's parts, its accounts each answered or asked (MLOVER-02), in file order.
   * An Add answer's `add_count` (MLOVER-02.6) is the rows it would create: those "Import all as is"
   * takes now (ticked or not, `allAsIsRefs`) and those that only wait for their MoneyLover category
   * (`add_need_category` of them, `waits_to_create`: a proposal waiting for a category too is no
   * row Import creates once it is answered), since the count warns before many rows are made. Each
   * line of a row made from two lines counts on its own account.
   */
  const moneyloverParts = computed<readonly PartView[]>(() => {
    const ml = mlReview.value
    const s = snapshot.value
    const r = review.value
    if (ml === null || s?.moneylover === undefined || r === null) return []
    const byRef = new Map(s.moneylover.lines.map((l) => [l.ref, l]))
    const taken = new Set(allAsIsRefs(r))
    const counts = new Map<string, number>()
    const needing = new Map<string, number>()
    for (const l of r.lines) {
      const ml = l.ml
      if (ml === undefined) continue
      // A row an Add would create: planned now, or waiting only for its MoneyLover category.
      const creates = ml.outcome?.kind === 'create' && l.refs.some((ref) => taken.has(ref))
      const needsCategory =
        ml.mode === 'add' && ml.fold === null && ml.outcome === null && ml.waits_to_create === true
      if (!creates && !needsCategory) continue
      for (const ref of l.refs) {
        const staged = byRef.get(ref)
        if (staged === undefined) continue
        const at = `${staged.file_id}\n${partKeyOf(staged.line)}`
        counts.set(at, (counts.get(at) ?? 0) + 1)
        if (needsCategory) needing.set(at, (needing.get(at) ?? 0) + 1)
      }
    }
    return s.moneylover.files.flatMap((f) =>
      (ml.parts.get(f.id) ?? []).map((p) => {
        if (p.add_count === undefined) return p
        const at = `${f.id}\n${p.key}`
        return { ...p, add_count: counts.get(at) ?? 0, add_need_category: needing.get(at) ?? 0 }
      }),
    )
  })
  /** MoneyLover category → the app category the review pre-fills for it (MLOVER-09.1). */
  const mlCategorySuggestions = computed<ReadonlyMap<string, ShortId>>(
    () => mlReview.value?.suggestions ?? new Map(),
  )
  /** The transfer categories the staged MoneyLover exports learned: "No category" may answer these. */
  const mlTransferCategories = computed<ReadonlySet<string>>(
    () => mlReview.value?.transferCategories ?? new Set(),
  )
  /** The refs of the MoneyLover lines that wait quietly (`foldedRefsOf`): counted as waiting nowhere. */
  const foldedRefs = computed<ReadonlySet<string>>(() => foldedRefsOf(review.value?.lines ?? []))

  const phase = computed<ImportPhase>(() => {
    if (result.value !== null) return 'result'
    if (files.value.some((f) => f.parts.some((p) => p.answer === null))) return 'accounts'
    // A MoneyLover account with no answer (two answers that disagree), whose lines wait folded
    // until it is answered (store contract G2), or whose Add is only pre-picked, not answered by
    // Pavel or a rule: an Add creates rows, so it is asked before anything is imported. A pre-picked
    // Augment or Ignore goes straight to the review (MLOVER-02.2).
    if (moneyloverParts.value.some((p) => p.answer === null || addPrePicked(p))) return 'accounts'
    if (files.value.length > 0) return 'review'
    return 'empty'
  })

  const prompts = computed<readonly PromptKey[]>(() => review.value?.prompts ?? [])

  /** The stamp of the Import whose record staging keeps, the one `undoLast` takes; null when none. */
  const undoStamp = computed(() => lastImport.value?.stamp ?? null)
  /** The last Import can be undone: nothing changed the rows it wrote since (design §9.6). */
  const canUndo = computed(() => lastImport.value !== null && lastImport.value.blocked === null)
  /** Why the last Import can no longer be undone; null when it can, or when there is none. */
  const undoBlocked = computed(() => lastImport.value?.blocked ?? null)

  /** The answers in force: the live rules' with the staged ones over them, tag ids followed through merges. */
  const answers = computed<StagedAnswers>(() => {
    const s = snapshot.value
    if (s === null) return { cash: {}, fee: null, tax: null }
    return resolvedAnswers(s.answers, tagResolver(s.tags))
  })

  /**
   * The tags the review stages for an Import to make, which the app does not hold yet: a merchant
   * the bank text names that Pavel asked to make with the line. The proposals name
   * them by these ids, the same in every rebuild until an Import makes them.
   */
  const newTags = computed<readonly StagedTag[]>(() => {
    const s = snapshot.value
    if (s === null) return []
    const held = new Set<string>(s.tags.map((t) => t.id))
    const byId = new Map<string, StagedTag>()
    for (const t of [...s.newTags, ...(review.value?.new_tags ?? [])]) {
      if (!held.has(t.id) && !byId.has(t.id)) byId.set(t.id, t)
    }
    return [...byId.values()]
  })

  const allAsIsCounts = computed<AllAsIsCounts>(() => {
    const r = review.value
    if (r === null) return { total: 0, waitingTicked: 0, waitingLeft: 0, incompleteLeft: 0 }
    const taken = new Set(allAsIsRefs(r))
    const takes = (l: ReviewLine) => l.refs.some((ref) => taken.has(ref))
    const went = r.lines.filter(takes)
    // A folded MoneyLover line waits quietly: no Import is said to leave it (MLOVER-07.1).
    const left = r.lines.filter((l) => l.group === 'waits' && !takes(l) && l.ml?.fold == null)
    return {
      total: went.length,
      waitingTicked: went.filter((l) => l.group === 'waits').length,
      waitingLeft: left.length,
      incompleteLeft: left.filter((l) => l.missing.length > 0).length,
    }
  })

  // ---------- reading files ----------

  /**
   * Asks the browser once to keep this site's storage: staging may hold a file's only copy. Fired,
   * never awaited: Firefox asks Pavel first, and the drop must not wait for his answer. A refusal,
   * a failure or no such API changes nothing: the files stay staged all the same.
   */
  function askToPersist(): void {
    if (askedToPersist) return
    askedToPersist = true
    const storage = typeof navigator === 'undefined' ? undefined : navigator.storage
    if (!storage || typeof storage.persist !== 'function') return
    void Promise.resolve()
      .then(() => storage.persist())
      .then((kept) =>
        console.info(
          kept
            ? 'The browser keeps the import files on this device.'
            : 'The browser may clear the import files on this device when it runs short of space.',
        ),
      )
      .catch((e: unknown) => console.info('Could not ask the browser to keep the import files.', e))
  }

  /**
   * The zone a CSV's wall clocks are read in (design §7.1): among the home zone, this device's
   * zone and the zones of Pavel's rows in the file's period, the one under which most of its
   * completed lines are already recorded (at least 3, or at least 1 while none is recorded under
   * the home zone: a home-zone change, TZ-16.3; `chooseZone`); the home zone otherwise.
   * Other formats are dated by day: the home zone. The home zone is read from the database at
   * each file (another tab or a sync may have changed it), never from a copy held since the start.
   */
  async function zoneOf(
    read: ReadResult,
  ): Promise<{ zone: string; source: 'default' | 'overlap' }> {
    const time = useTimeSettingsStore()
    await time.hydrate()
    const home = time.effectiveHomeZone
    const fallback = { zone: home, source: 'default' as const }
    if (read.format !== 'revolut-csv') return fallback
    const completed = read.lines.filter((l) => l.state === 'completed')
    const ats = completed
      .map((l) => atOrNull(l, home)?.getTime())
      .filter((t): t is number => t !== undefined)
    if (ats.length === 0) return fallback
    const rows = await getTransactionsRepository().rowsAround(
      new Date(Math.min(...ats) - DAY_MS),
      new Date(Math.max(...ats) + DAY_MS),
    )
    const device = deviceZone()
    const candidates = [
      ...new Set([home, ...(device ? [device] : []), ...rows.map((t) => t.transaction_at.zone)]),
    ]
    const keys = new Set<string>()
    for (const zone of candidates) {
      for (const l of completed) {
        const key = keyOrNull(l, zone)
        if (key !== null) keys.add(key)
      }
    }
    const recorded = await getImportLinesRepository().forKeys('revolut-csv', [...keys])
    try {
      return chooseZone(read.lines, candidates, new Set(recorded.map((r) => r.line_key)), home)
    } catch {
      return fallback
    }
  }

  /**
   * The data fingerprints of files by content hash (`dataFingerprint`; the bytes never change, so a
   * fingerprint is a pure function of the hash). Bounded; emptied when the staging is.
   */
  const printOfContent = new Map<string, string | null>()
  const PRINTS_KEPT = 200

  function rememberPrint(hash: string, print: string | null): void {
    printOfContent.set(hash, print)
    if (printOfContent.size > PRINTS_KEPT)
      printOfContent.delete(printOfContent.keys().next().value!)
  }

  /** A staged file's fingerprint: the cache's, else its kept bytes read again. */
  async function fingerprintOfStaged(
    repo: ImportStagingRepository,
    file: StagedFile,
  ): Promise<string | null> {
    if (printOfContent.has(file.content_hash)) return printOfContent.get(file.content_hash) ?? null
    const bytes = await repo.content(file.id)
    if (bytes === null) return null
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    const again = await readStatement({ name: file.name, bytes: buffer as ArrayBuffer })
    const print = dataFingerprint(again)
    // A read that failed (pdf.js not loading) says nothing about the file: tried again next time.
    if (again.error === null) rememberPrint(file.content_hash, print)
    return print
  }

  /**
   * The newest MoneyLover export wins, per MoneyLover account (MLOVER-01.3, moneylover design §4):
   * in `tx`, a transaction of the staging database, each MoneyLover export in review, in the order
   * dropped (`added_at`), takes out of the review the lines that the exports before it hold of its
   * accounts (`supersede`), each choice moving to the same line of the newer export where that line
   * holds none; an older export left with no line that no Import read leaves the device (its edits
   * made with its lines going as Remove file takes them, `withoutKeptEdit`). So no account's lines
   * of two exports are ever staged together: not after a drop (an export kept on the device keeps
   * its first `added_at`), nor after an Undo that puts an older export's lines back. Read and
   * written in `tx`, so a choice another tab made on an older line is carried as staged now. Gives
   * the files it took off the device.
   */
  async function supersedeAllIn(tx: SqlExecutor): Promise<UUID[]> {
    const repo = staging()
    const dropped: UUID[] = []
    const order = (await repo.filesIn(tx)).filter(isMoneyLoverFile).map((f) => f.id)
    for (const id of order) {
      if (dropped.includes(id)) continue
      const exports = (await repo.filesIn(tx)).filter(isMoneyLoverFile)
      const newer = exports.find((f) => f.id === id)
      if (newer === undefined) continue
      const lines = await repo.linesIn(tx)
      const exportOf = (file: StagedFile) => ({
        file,
        lines: lines.filter((l) => l.file_id === file.id),
      })
      const { remove, carry, dropFiles } = supersede(
        exports.filter((f) => f.id !== id).map(exportOf),
        exportOf(newer),
      )
      await repo.updateChoicesIn(
        tx,
        carry.map((c) => ({ ref: c.ref, update: (now) => now ?? c.choice })),
      )
      await repo.removeLinesIn(tx, remove)
      for (const file of dropFiles) await repo.removeFileIn(tx, file, withoutKeptEdit)
      dropped.push(...dropFiles)
    }
    return dropped
  }

  /**
   * Reads each file (`readStatement`, outside any transaction), names in `already` a file whose
   * bytes are in review (or come twice in this drop), and stages the rest with their bytes, the
   * period of their lines and their zone, every file of the drop in one transaction of the
   * staging database: a drop is staged whole or not at all. A MoneyLover export takes the lines of
   * older exports out in that transaction (`supersedeAllIn`). `linked_to` stays empty: no plan or
   * design text says what a file is linked to.
   */
  async function stageFiles(
    list: readonly File[],
  ): Promise<{ added: string[]; already: string[] }> {
    const read = await Promise.all(
      list.map(async (file) => {
        const bytes = await file.arrayBuffer()
        return { file, bytes, result: await readStatement({ name: file.name, bytes }) }
      }),
    )
    const repo = staging()
    const already: string[] = []
    const fresh: typeof read = []
    const hashes = new Map<string, string>()
    const prints = new Map<string, string>()
    const same: SameEntry[] = []
    // Files in review that a drop's file may equal by data (STMT-01.15): only those of its format,
    // account hints and period are looked at, and each one's fingerprint is worked out once per
    // content (`printOfContent`), so a drop reads a staged file again only the first time.
    let candidates: Awaited<ReturnType<typeof repo.inReview>> | null = null
    for (const r of read) {
      const hash = r.result.content_hash
      const byBytes = hashes.get(hash) ?? (await repo.nameOfContent(hash))
      if (byBytes !== null) {
        already.push(r.file.name)
        same.push({ name: r.file.name, as: byBytes, by: 'bytes' })
        continue
      }
      const print = dataFingerprint(r.result)
      if (r.result.error === null) rememberPrint(hash, print)
      let byData: string | null = null
      if (print !== null) {
        byData = prints.get(print) ?? null
        if (byData === null) {
          candidates ??= await repo.inReview()
          for (const { file: c, period } of candidates) {
            if (c.format !== r.result.format) continue
            if (
              c.hints.iban !== r.result.hints.iban ||
              c.hints.currency !== r.result.hints.currency
            )
              continue
            if (period?.from !== r.result.period?.from || period?.to !== r.result.period?.to)
              continue
            if ((await fingerprintOfStaged(repo, c)) === print) {
              byData = c.name
              break
            }
          }
        }
      }
      if (byData !== null) {
        already.push(r.file.name)
        same.push({ name: r.file.name, as: byData, by: 'data' })
        continue
      }
      hashes.set(hash, r.file.name)
      if (print !== null) prints.set(print, r.file.name)
      fresh.push(r)
    }
    sameAs.value = same
    if (fresh.length === 0) return { added: [], already }

    const zones: { zone: string; source: 'default' | 'overlap' }[] = []
    for (const r of fresh) zones.push(await zoneOf(r.result))
    const now = Date.now()
    /** The older MoneyLover exports a newer one of this drop took off the device. */
    const dropped: UUID[] = []
    const ids = await repo.transaction(async (tx) => {
      const out: UUID[] = []
      for (const [i, { file, bytes, result }] of fresh.entries()) {
        const staged: StagedFile = {
          id: newId(),
          name: file.name,
          format: result.format,
          content_hash: result.content_hash,
          // One millisecond apart: the files list in the order they were dropped.
          added_at: new Date(now + i),
          zone: zones[i]!.zone,
          zone_source: zones[i]!.source,
          answers: {},
          hints: result.hints,
          linked_to: null,
          note: result.note,
        }
        out.push(
          await repo.addFileIn(tx, staged, result.lines, new Uint8Array(bytes), result.period),
        )
      }
      // A newer MoneyLover export takes the older ones' lines of its accounts out, in this same
      // transaction (MLOVER-01.3).
      if (fresh.some((r) => r.result.format === MONEYLOVER_SOURCE))
        dropped.push(...(await supersedeAllIn(tx)))
      return out
    })
    for (const [i, { result }] of fresh.entries()) {
      if (result.error !== null) readErrors.set(ids[i]!, result.error)
      else readErrors.delete(ids[i]!)
    }
    for (const id of dropped) readErrors.delete(id)
    askToPersist()
    await rebuild()
    await forgetMissingOf(dropped)
    await readDeviceFiles()
    return { added: fresh.map((r) => r.file.name), already }
  }

  // ---------- committing ----------

  /**
   * The part answers each file whose lines `refs` take out of staging keeps (design §11.2;
   * `StagedFile.kept_answers`, with their source), by file id: those its parts are given now other
   * than Pavel's own (on the file already), a rule's, the ranking's, and the line-by-line reading
   * of a pocket product's lines naming no pocket, where they are not kept so already. Each rests
   * on the file's lines, and once some leave staging the rest may no longer show it (a line naming
   * no pocket is read line by line only beside a line that names one), so the review would ask
   * again about a part already answered. A kept answer stands in only where the part's own
   * answering gives none (`fileParts`). `writeCommit` keeps them with the lines that leave, batch
   * by batch: a batch refused keeps none, and Undo gives the files back the kept answers they had.
   * A part with no answer stays unanswered. A CSV alone's other parts keep the account its Current
   * has (`via`, `currentAccountOf`), whose statement answered them: a Current answered by hand with
   * another account later says they were another statement's (MTKR-338, STMT-03.27).
   */
  function partAnswersKept(
    refs: readonly string[],
  ): Record<string, Record<PartKey, KeptPartAnswer>> {
    const ids = new Set(refs.map(fileOf))
    const out: Record<string, Record<PartKey, KeptPartAnswer>> = {}
    for (const f of files.value) {
      if (!ids.has(f.id)) continue
      const kept: Record<PartKey, KeptPartAnswer> = {}
      const current = currentKeyOf(f)
      const via = current === null ? null : currentAccountOf(f, f.answers)
      for (const p of f.parts) {
        if (
          p.answer === null ||
          p.answer_source === 'asked' ||
          p.answer_source === 'kept' ||
          p.answer_source === 'suggested'
        )
          continue
        const next: KeptPartAnswer = {
          answer: p.answer,
          source: p.answer_source,
          ...(via === null || p.key === current ? {} : { via }),
        }
        if (JSON.stringify(f.kept_answers?.[p.key]) === JSON.stringify(next)) continue
        kept[p.key] = next
      }
      if (Object.keys(kept).length > 0) out[f.id] = kept
    }
    return out
  }

  /**
   * Ticks or unticks the review lines holding `refs` in one write (`setTicked`), and patches the
   * held review rather than building it again: a tick changes nothing else, but on a line seen
   * before, whose proposal it can change (one whose earlier source was ignored). A MoneyLover
   * review line with no staged line (a line missing from the export, a stray row) keeps its tick in
   * `ml_missing`, on each of its refs (MLOVER-03.4, store contract G5): so does the untick of such a
   * line an Import holds back as changed, and the next Import needs a fresh tick.
   */
  async function writeTicks(refs: readonly string[], ticked: boolean): Promise<void> {
    const s = snapshot.value
    const r = review.value
    if (s === null || r === null) return
    const targets = new Map<string, ReviewLine>()
    for (const ref of refs) {
      const l = lineOfRef.get(ref)
      if (l === undefined) continue
      if (unstagedChoices.has(l.ref)) for (const own of l.refs) targets.set(own, l)
      else targets.set(l.ref, l)
    }
    if (targets.size === 0) return
    // Staging ticks the choice as staged now (a decision another tab staged since stays); the held
    // copy is patched from the held choice, so it stays the one this tab's review was built from.
    await writeChoices([...targets.keys()].map((ref) => ({ ref, update: patchOf({ ticked }) })))
    const changes = [...targets.keys()].map((ref) => ({
      ref,
      choice: withChoice(choiceOf(ref), { ticked }),
    }))
    if ([...targets.values()].some((l) => l.group === 'seen')) {
      await rebuild()
      return
    }
    patchHeld(new Map(changes.map((c) => [c.ref, c.choice])), ticked)
  }

  /**
   * Plans the lines `pick` takes over the held review and its snapshot (every caller builds it
   * again just before, and `pick` holds back what changed: `asShown`), writes them
   * (`writeCommit`, one stamp minted now), re-reads what the batches wrote, and builds the review
   * again. `scope` (`CommitScope`): with `review` (Import selected, Import all as is) the lines not
   * offered (seen before and unticked, dropped) leave staging too and the files left with no line
   * are marked imported; with `lines` (Save now) only the committed lines leave, and only their
   * files are marked; with `ignored` (Ignore selected) as `lines`, but the lines stay staged,
   * unticked, shown as ignored earlier. `withResult`: works out the summary and its balance checks
   * over the files and lines that Import read. Gives the summary (null without `withResult`) and
   * the Import's stamp, the one Undo takes it back by (`undoLast`); null when it wrote no unit.
   */
  async function commit(
    mode: 'import' | 'ignore',
    pick: (r: Review) => string[],
    o: { scope: CommitScope; withResult: boolean },
  ): Promise<{ summary: CommitResult | null; stamp: string | null }> {
    const stamp = new Date().toISOString()
    const s = snapshot.value
    const r = review.value
    // The MoneyLover half `r` was built with: its parts' answers, which MoneyLover's balance reads.
    const mlBuilt = mlReview.value
    if (s === null || r === null) throw new Error('The import is not loaded yet.')
    // Never one statement's lines on two accounts (MTKR-364): the account question asks before it
    // comes to this, so this only stops answers it never saw, such as the user's answers in
    // staging that disagree (the question shows them open: its answers count here too).
    const split =
      mode === 'import'
        ? splitOf(
            files.value.map((f) => ({
              ...f,
              parts: f.parts.map((p) => ({ ...p, answer: p.answer ?? f.answers[p.key] ?? null })),
            })),
            accountName,
          )
        : null
    if (split !== null) throw new Error(split)
    takenTwice.value = null
    // The lines the button takes; `asShown` gives in `heldBack` those it holds back as changed.
    // They are named, and unticked (in staging and in the held review) whatever their new default
    // until Pavel ticks them, whether the plan then goes ahead or refuses the Import. The lines
    // named before keep their marks until a commit writes them or they leave staging (`holdReview`).
    heldBack = []
    const picked = pick(r)
    const unseen = heldBack
    if (unseen.length > 0) {
      changedSince.value = [...new Set([...changedSince.value, ...unseen])]
      await writeTicks(unseen, false)
    }
    // The bank's lines are planned by the bank's planner over the bank's half of the review, the
    // MoneyLover lines by their own (MLOVER-06.2), into one Import. Ignore selected leaves the
    // MoneyLover lines out: a MoneyLover line is ignored by its own offer (store contract G4).
    const bankReview = bankHalf(r)
    const mlOf = new Set<string>([
      ...(s.moneylover?.lines ?? []).map((l) => l.ref),
      ...r.lines.flatMap((l) => (l.ml === undefined ? [] : [l.ref, ...l.refs])),
    ])
    const isMl = (ref: string) => mlOf.has(ref)
    let units: CommitUnit[]
    let ml: MoneyLoverCommit = { units: [], left: {}, leaving: [] }
    try {
      units = planCommit(
        bankReview,
        picked.filter((ref) => !isMl(ref)),
        mode,
        s,
        stamp,
      )
      if (mode === 'import' && s.moneylover !== undefined) {
        // A row a bank unit writes or records a line on is left to the next review, which meets it
        // as the bank left it: neither planner sees the other's patch (T17's review, I1).
        const bankRows = new Set<string>(
          units.flatMap((u) => [
            ...u.writes.map((w) => w.id as string),
            ...u.records.flatMap((rec) =>
              rec.transaction_id === null ? [] : [rec.transaction_id],
            ),
          ]),
        )
        ml = planMoneyLoverCommit(r, picked.filter(isMl), 'import', s, stamp, o.scope, bankRows)
      }
    } catch (e) {
      if (e instanceof RowTakenTwiceError)
        takenTwice.value = { transaction_id: e.transactionId, refs: e.refs }
      throw e
    }
    // A line ignored already records nothing more: Ignore selected leaves it out, so a commit of
    // nothing new never replaces the Undo of the Ignore before. Its tick goes all the same (a
    // staging write, no Undo record), so the next Import selected never takes it. A unit that
    // only forgets lines (MLOVER-03.8) writes something all the same.
    if (mode === 'ignore') {
      const records = (u: CommitUnit) =>
        u.records.length > 0 || u.writes.length > 0 || (u.forgets?.length ?? 0) > 0
      const already = units.filter((u) => !records(u)).flatMap((u) => u.refs)
      units = units.filter(records)
      if (already.length > 0) await writeTicks(already, false)
    }
    // A kept edit of a MoneyLover line that makes a tag goes in with the tag (T17's planner names none).
    withKeptTags(ml.units, s, r)
    units = [...units, ...ml.units]
    // Ignore selected or Save now with nothing to write writes nothing: a commit would save the
    // staged rules and mark the files with no line imported.
    if (units.length === 0 && o.scope !== 'review') return { summary: null, stamp: null }
    const committed = units.flatMap((u) => u.refs)
    const bankCommitted = committed.filter((ref) => !isMl(ref))
    // Import selected and Import all as is take the lines not offered out too; Save now takes only
    // the lines it commits out of staging, and Ignore selected commits its lines but keeps them
    // staged as ignored earlier (a unit's refs hold the lines shown as it). The MoneyLover planner
    // gives its own (`MoneyLoverCommit.leaving`, `left`: a missing line's ref leaves as nothing).
    const bankLeaving = o.scope === 'review' ? leavingRefs(bankReview, s, bankCommitted) : []
    const leaving = [...bankLeaving, ...ml.leaving]
    const left = { ...leftAs(s, [...bankCommitted, ...bankLeaving]), ...ml.left }
    const kept = partAnswersKept([...committed, ...leaving])
    // Every commit saves the staged rules: `writeCommit` clears them in its last step. With them go
    // the rules of the Currents their balance answered in the files it takes lines from, where
    // none is staged already (`balanceRules`, MTKR-330): the question may never have been asked.
    const toSave = (await staging().value<StagedPartRule[]>('rules')) ?? []
    const stagedIds = new Set(toSave.map(ruleId))
    const stagedRules = [
      ...toSave,
      ...(
        await keptBalanceRules(
          new Set([...committed, ...leaving].map(fileOf)),
          await getImportRulesRepository().list(),
        )
      ).filter((r) => !stagedIds.has(ruleId(r))),
    ]
    // An Import that writes nothing (every line it picked was held back as changed since Pavel
    // looked) would replace the record of the failed Import with an empty one, and that Import's
    // Undo would go (STAGE-16.10): it writes nothing at all, and the staged rules wait for the
    // next commit. Lines seen before that are staged wait too: they leave with the next Import
    // that writes (STAGE-08.16).
    const standing = lastFailure.value ?? (await staging().value<FailedImport>('failed_import'))
    const keepsRecord =
      units.length === 0 &&
      o.scope === 'review' &&
      standing !== null &&
      standing.written < standing.planned &&
      standing.stamp === (await staging().lastCommitSummary())?.stamp
    // The choices of the MoneyLover review lines this Import takes that have no staged line (a
    // missing line kept or its row deleted) are done with (MLOVER-03.4). They are taken out of
    // `ml_missing` before the app's database is written, so no Undo of this Import ever finds one
    // still chosen (a tab closed after the write, a staging write that failed): a failure here
    // writes nothing. Those of a unit the write did not take go back afterwards.
    const mlStaged = new Set((s.moneylover?.lines ?? []).map((l) => l.ref))
    const unstagedOf = (list: readonly CommitUnit[]) =>
      list.flatMap((u) => u.refs).filter((ref) => isMl(ref) && !mlStaged.has(ref))
    let taken: Record<string, LineChoice> = {}
    try {
      if (!keepsRecord) taken = await takeMissingChoices(unstagedOf(units))
    } catch (e) {
      throw new Error(
        `Nothing was imported: the choices on the rows no longer in MoneyLover could not be updated (${reasonOf(e)}).`,
      )
    }
    const { written, error: failed } = keepsRecord
      ? { written: [], error: null }
      : await writeCommit(
          {
            transactions: getTransactionsRepository(),
            lines: getImportLinesRepository(),
            rules: getImportRulesRepository(),
            staging: staging(),
          },
          units,
          { rules: stagedRules, leaving, left, kept },
          stamp,
          o.scope,
        )
    const notTaken = new Set(unstagedOf(written))
    const back = Object.entries(taken).filter(([ref]) => !notTaken.has(ref))
    if (back.length > 0) {
      try {
        await putBackMissingChoices(Object.fromEntries(back))
      } catch (e) {
        console.warn('Could not keep the choices of the MoneyLover lines the import left.', e)
      }
    }
    // What the batches wrote is in the database, also when a later batch failed.
    if (written.length > 0)
      await transactionsStore.wroteMany(written.some((u) => u.newTags.length > 0))
    // A commit that wrote is the last one Undo takes: it replaces the failed Import kept for its Undo,
    // with itself when it is an Import (Import selected, Import all as is) that failed. Save now says
    // its failure in the dialog, and Ignore selected imported nothing. One that wrote nothing leaves
    // it: that Import is still the one Undo takes (STAGE-16.4).
    if (written.length > 0) {
      const lines = written.reduce((n, u) => n + u.refs.length, 0)
      const planned = units.reduce((n, u) => n + u.refs.length, 0)
      await keepFailure(
        failed !== null && o.scope === 'review' ? { stamp, written: lines, planned } : null,
      )
    }
    const wrote = new Set(written)
    // A line written loses its mark: one Ignore selected keeps in the review too (`ignored`).
    const wroteRefs = new Set(written.flatMap((u) => u.refs))
    const unmarked = (list: readonly string[]) => list.filter((ref) => !wroteRefs.has(ref))
    if (changedSince.value.some((ref) => wroteRefs.has(ref)))
      changedSince.value = unmarked(changedSince.value)
    if (refused.value.some((ref) => wroteRefs.has(ref))) refused.value = unmarked(refused.value)
    if (failed === null) {
      const refusedNow = units.filter((u) => !wrote.has(u)).flatMap((u) => u.refs)
      if (refusedNow.length > 0) {
        refused.value = [...new Set([...refused.value, ...refusedNow])]
        // A tick was consent to the proposal shown: a line refused comes back unticked. The
        // Import itself is written; a failure here leaves the tick, the line named all the same.
        try {
          await writeChoices(
            [...new Set(refusedNow.map(lineRef))].map((ref) => ({
              ref,
              update: patchOf({ ticked: false }),
            })),
          )
        } catch (e) {
          console.warn('Could not untick the lines the import refused.', e)
        }
      }
    }

    if (failed !== null) {
      const writtenRefs = written.flatMap((u) => u.refs)
      try {
        await refreshAll()
      } catch {
        // The commit's own error is the one to show.
      }
      // A batch written whose staging step failed keeps its lines staged: they are recorded, so
      // the review shows them as seen before, and the next Import takes them out.
      const stuck = writtenRefs.filter((ref) => stagedByRef.has(ref)).length
      say(failureWords(writtenRefs.length, committed.length, stuck, failed.message))
      if (failed.message !== '')
        failureReason.value = {
          reason: failed.message,
          written: writtenRefs.length,
          stuck: stuck > 0,
        }
      throw failed
    }

    let summary: CommitResult | null = null
    if (o.withResult) {
      // The balance checks after Import read the app again over the files and lines this Import read.
      afterInputs = {
        files: s.files,
        lines: s.lines,
        rules: [],
        newTags: [...s.newTags, ...r.new_tags],
      }
      const after = await readSnapshot(afterInputs, new Map())
      const counted = (...outcomes: CommitUnit['outcome'][]) =>
        written.filter((u) => outcomes.includes(u.outcome)).length
      // A row a MoneyLover line deleted (a missing line's, a stray row) is a deleted row, never a
      // pending row of the bank's (`completed`).
      const mlUnits = new Set(ml.units)
      const mlDeleted = written.filter((u) => mlUnits.has(u) && u.outcome === 'deleted').length
      // What each add changed of Pavel's own amounts on his row (the rows as the review read them).
      const before = rowsIn(s)
      const changeOf = (u: CommitUnit): RowChange => {
        const changes = u.writes.flatMap((w) => {
          const row = w.op === 'update' ? before.get(w.id) : undefined
          return row === undefined || w.op !== 'update' ? [] : [rowChange(row, w.patch)]
        })
        const total = changes.some((c) => c.total)
        return {
          total,
          parts: !total && changes.some((c) => c.parts),
          time: changes.some((c) => c.time),
        }
      }
      // Pavel's rows a unit writes over. A pair that added to a transfer of his, one with both
      // sides before the write, counts as a row of his that got the bank's data, not as a transfer
      // between his accounts; a lone first leg it made a transfer (one side before) stays a pair.
      // A unit whose rows an earlier unit already counted is not counted again.
      const hisRows = (u: CommitUnit) =>
        u.writes.flatMap((w) => (w.op === 'update' && before.has(w.id) ? [w.id] : []))
      const addsToTransfer = (u: CommitUnit) => {
        const rows = hisRows(u)
        return (
          u.outcome === 'pair' && rows.length > 0 && rows.every((id) => isTransfer(before.get(id)!))
        )
      }
      const countedRows = new Set<string>()
      const addUnits = written.filter((u) => {
        if (u.outcome !== 'added' && u.outcome !== 'recorded' && !addsToTransfer(u)) return false
        const rows = hisRows(u)
        const again = rows.length > 0 && rows.every((id) => countedRows.has(id))
        rows.forEach((id) => countedRows.add(id))
        return !again
      })
      const pairAdds = written.filter(addsToTransfer).length
      // A MoneyLover line brings MoneyLover's note or category, never the bank's data: its rows are
      // counted apart (`ml_added`, by row: a cover writes several), a category change as such
      // (never "the fee became a part of its own"), and a line that wrote nothing as matched.
      const bankAdds = addUnits.filter((u) => !mlUnits.has(u))
      const mlAdds = addUnits.filter((u) => mlUnits.has(u))
      const mlRows = new Map<string, boolean>() // row → its categories changed
      for (const u of mlAdds) {
        for (const w of u.writes) {
          const row = w.op === 'update' ? before.get(w.id) : undefined
          if (row === undefined || w.op !== 'update') continue
          const parts = rowChange(row, w.patch).parts
          mlRows.set(w.id, (mlRows.get(w.id) ?? false) || parts)
        }
      }
      // The MoneyLover planner writes no empty patch: a unit with no write changed nothing.
      const mlMatched = mlAdds.filter((u) => u.writes.length === 0).length
      const adds = bankAdds.map(changeOf)
      const writtenRefs = written.flatMap((u) => u.refs)
      summary = {
        stamp,
        lines: writtenRefs.length,
        files: new Set([...writtenRefs, ...leaving].map(fileOf)).size,
        created: counted('created'),
        pairs: counted('pair') - pairAdds,
        added: bankAdds.length,
        added_total: adds.filter((c) => c.total).length,
        added_parts: adds.filter((c) => c.parts).length,
        added_time: adds.filter((c) => c.time).length,
        ...(mlAdds.length === 0
          ? {}
          : {
              ml_added: mlRows.size,
              ml_added_parts: [...mlRows.values()].filter(Boolean).length,
              ml_matched: mlMatched,
            }),
        completed: counted('completed', 'deleted') - mlDeleted,
        deleted: mlDeleted,
        ignored: counted('ignored'),
        not_again: leaving.length,
        still_waiting: 0,
        after: balancesAfter(after, buildReview(after)),
      }
      // MoneyLover's balance of an Add account this Import skipped an adjustment row on (MLOVER-08.1).
      if (mlBuilt !== null && written.some((u) => mlUnits.has(u))) {
        try {
          const offered = await mlCorrectionsOf(
            written.filter((u) => mlUnits.has(u)),
            r,
            s,
            mlBuilt,
          )
          if (offered.length > 0) summary.ml_corrections = offered
        } catch (e) {
          // The Import stands: only the offer is lost (a correction can still be added by hand).
          console.warn("Could not compare the accounts' balances with MoneyLover's.", e)
        }
      }
    }
    if (mode === 'import') {
      try {
        await rememberChoices(written, s, new Set([...committed, ...leaving]))
      } catch (e) {
        // What follows the lines taken is a guess: the Import itself stands.
        console.warn('Could not keep the choices the import took for the lines left.', e)
      }
    }
    await refreshAll()
    if (summary !== null) {
      // A folded MoneyLover line waits quietly: it is not counted as waiting (store contract G3).
      const folded = foldedRefs.value
      summary.still_waiting =
        staged.value.length + moneyloverStaged.value.filter((l) => !folded.has(l.ref)).length
      // A commit that kept the failed Import's record shows no result: the review stays, with the
      // lines held back named, and the failed Import's Undo beside its error.
      if (!keepsRecord) result.value = summary
    }
    return { summary, stamp: written.length > 0 ? stamp : null }
  }

  // ---------- writing choices ----------

  /**
   * Writes the lines' choices in one staging transaction, each `update` applied to the choice as
   * staged now (`updateChoices`), never to the held copy: another tab's pick, edit or account on
   * the line stays (the final review's I1). The choice of a MoneyLover review line with no staged
   * line goes into `ml_missing` the same way, in the same transaction (`updateMissingChoices`,
   * store contract G5).
   */
  async function writeChoices(updates: readonly ChoiceUpdate[]): Promise<void> {
    const missing = updates.filter((u) => isUnstagedRef(u.ref))
    if (missing.length === 0) {
      await staging().updateChoices(updates)
      return
    }
    const repo = staging()
    await repo.transaction(async (tx) => {
      await repo.updateChoicesIn(
        tx,
        updates.filter((u) => !isUnstagedRef(u.ref)),
      )
      await repo.updateMissingChoicesIn(tx, missing)
    })
  }

  /**
   * Takes the choices of `refs` (MoneyLover review lines with no staged line) out of `ml_missing`,
   * read and written in one transaction of the staging database (another tab's choices of other
   * lines stay), and gives those it took.
   */
  async function takeMissingChoices(refs: readonly string[]): Promise<Record<string, LineChoice>> {
    if (refs.length === 0) return {}
    const gone = new Set(refs)
    const repo = staging()
    return repo.transaction(async (tx) => {
      const now = (await repo.readValueIn<Record<string, LineChoice>>(tx, 'ml_missing')) ?? {}
      const taken = Object.fromEntries(Object.entries(now).filter(([ref]) => gone.has(ref)))
      if (Object.keys(taken).length === 0) return {}
      const left = Object.fromEntries(Object.entries(now).filter(([ref]) => !gone.has(ref)))
      await repo.valueIn(tx, 'ml_missing', Object.keys(left).length === 0 ? null : left)
      return taken
    })
  }

  /** Puts `choices` back into `ml_missing` where no choice of the line is kept now (another tab's stays). */
  async function putBackMissingChoices(choices: Record<string, LineChoice>): Promise<void> {
    const repo = staging()
    await repo.transaction(async (tx) => {
      const now = (await repo.readValueIn<Record<string, LineChoice>>(tx, 'ml_missing')) ?? {}
      await repo.valueIn(tx, 'ml_missing', { ...choices, ...now })
    })
  }

  /**
   * Gives each MoneyLover unit the new tags its writes name, each after the tags it names (its
   * parent, its details' merchant and default category): MoneyLover's planner makes none of its
   * own (T17). The pool is `planCommit`'s: the tags the import stages to make (`new_tags`, which
   * the dialog offers, `r.new_tags`), every staged MoneyLover line's kept edit's tags, and the unit's
   * own lines' kept edits' (`KeptEdit.newTags`, a category or a merchant typed in the dialog of an
   * Add line), which win. In place: the commit tells its MoneyLover units by identity.
   */
  function withKeptTags(units: readonly CommitUnit[], s: ReviewSnapshot, r: Review): void {
    if (units.length === 0) return
    const lines = s.moneylover?.lines ?? []
    const choiceAt = new Map(lines.map((l) => [l.ref, l.choice]))
    const staged = new Map<string, NewTagInput>()
    for (const t of [...s.newTags, ...r.new_tags])
      if (!staged.has(t.id)) staged.set(t.id, { id: t.id, input: { kind: t.kind, name: t.name } })
    for (const l of lines) for (const t of l.choice?.edit?.newTags ?? []) staged.set(t.id, t)
    for (const u of units) {
      const pool = new Map(staged)
      for (const ref of u.refs)
        for (const t of choiceAt.get(ref)?.edit?.newTags ?? []) pool.set(t.id, t)
      if (pool.size === 0) continue
      const out = new Map<string, NewTagInput>(u.newTags.map((t) => [t.id as string, t]))
      const seen = new Set<string>(out.keys())
      const visit = (id: string) => {
        const t = pool.get(id)
        if (t === undefined || seen.has(id)) return
        seen.add(id)
        const d = t.input.details
        for (const named of [t.input.parent_id, d?.merchant_id, d?.default_category_id])
          if (typeof named === 'string') visit(named)
        out.set(id, t)
      }
      for (const w of u.writes) {
        const named =
          w.op === 'create' ? tagIdsOf(w.input) : w.op === 'update' ? tagIdsOf(w.patch) : []
        for (const id of named) visit(id)
      }
      u.newTags = [...out.values()]
    }
  }

  /**
   * The corrections an Import of MoneyLover lines offers (MLOVER-08.1, ruling F14). For each app
   * account answered Add on which `written` (this Import's MoneyLover units) skipped a balance
   * adjustment row: MoneyLover's balance at the end of the export's last day, in the home zone, when
   * the app's balance then (`balanceBefore` the next day) differs from it. MoneyLover's balance is
   * the sum of every row of every MoneyLover account answered Add onto that account, adjustments
   * included: answered in the review `built` (an answer, a rule, a pre-pick), or by a rule for one
   * whose lines all left the review with an earlier Import. The rows are read again from the
   * export's kept bytes, since an earlier Import may have taken some of its staged lines. Each
   * MoneyLover account counts once, from the newest export in review that holds it. None when one
   * of them is in no export in review, when the export has rows it could not read, when they come
   * from two exports, or when the export starts after the earliest line recorded from them (R17:
   * an export of some dates only). Read outside any transaction; the app after the write.
   */
  async function mlCorrectionsOf(
    written: readonly CommitUnit[],
    r: Review,
    s: ReviewSnapshot,
    built: MoneyLoverReviewBuilt,
  ): Promise<MoneyLoverCorrection[]> {
    const ml = s.moneylover
    if (ml === undefined) return []
    const skipped = new Set(written.filter((u) => u.outcome === 'ignored').flatMap((u) => u.refs))
    const adjustments = new Set(
      ml.lines.filter((l) => l.line.ml?.adjustment === true).map((l) => l.ref),
    )
    const accounts = new Set<ShortId>()
    for (const l of r.lines) {
      if (l.ml?.outcome?.kind !== 'skip' || l.ml.mode !== 'add' || l.account_id === null) continue
      if (l.refs.some((ref) => skipped.has(ref) && adjustments.has(ref))) accounts.add(l.account_id)
    }
    if (accounts.size === 0) return []
    const addKeys = new Map<ShortId, Set<string>>()
    const addKey = (account: ShortId, key: string) =>
      addKeys.set(account, (addKeys.get(account) ?? new Set()).add(key))
    const viewed = new Set<string>()
    for (const views of built.parts.values()) {
      for (const p of views) {
        viewed.add(p.key)
        if (p.answer !== null && 'account_id' in p.answer && p.answer.mode === 'add')
          addKey(p.answer.account_id, p.key)
      }
    }
    for (const rule of s.rules) {
      const { pattern, outcome } = rule
      if (rule.deleted_at_utc !== null || rule.source !== MONEYLOVER_SOURCE) continue
      if (pattern.type !== 'part' || viewed.has(pattern.part)) continue
      if (outcome.account_id !== undefined && outcome.mode === 'add')
        addKey(outcome.account_id, pattern.part)
    }
    // The exports in review, newest first, each read again from its bytes once.
    const exports = [...ml.files].sort(
      (a, b) => b.added_at.getTime() - a.added_at.getTime() || compareText(b.id, a.id),
    )
    const reads = new Map<string, ReadResult | null>()
    const readOf = async (f: StagedFile): Promise<ReadResult | null> => {
      if (reads.has(f.id)) return reads.get(f.id)!
      const bytes = await staging().content(f.id)
      let read: ReadResult | null = null
      if (bytes !== null) {
        const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
        read = await readStatement({ name: f.name, bytes: buffer as ArrayBuffer })
        if (read.error !== null || read.format !== MONEYLOVER_SOURCE) read = null
      }
      reads.set(f.id, read)
      return read
    }
    const recordedKey = (l: ImportLine) =>
      `${MONEYLOVER_SOURCE}|${typeof l.raw['Account'] === 'string' ? l.raw['Account'] : ''}|${l.line_key.split('|')[3] ?? ''}|`
    const out: MoneyLoverCorrection[] = []
    for (const account of accounts) {
      const keys = addKeys.get(account) ?? new Set<string>()
      const currency = s.accounts.find((a) => a.id === account)?.balance.currency
      if (currency === undefined || keys.size === 0) continue
      const rows: ParsedLine[] = []
      const from = new Map<string, NonNullable<ReadResult['period']>>()
      // Every part's rows, each read whole: a part no export in review holds (its rule's account
      // was imported from an export since gone), or an export with rows it could not read (they
      // may be this account's), gives no balance.
      let whole = true
      for (const key of keys) {
        let found = false
        for (const f of exports) {
          const read = await readOf(f)
          const own = read?.lines.filter((l) => partKeyOf(l) === key) ?? []
          if (own.length === 0 || read?.period == null) continue
          if (read.note !== null) whole = false
          rows.push(...own)
          from.set(f.id, read.period)
          found = true
          break
        }
        if (!found) whole = false
      }
      if (!whole || from.size !== 1 || rows.some((l) => l.amount.currency !== currency)) continue
      const period = [...from.values()][0]!
      const earliest = ml.recorded
        .filter(
          (l) =>
            l.deleted_at_utc === null &&
            l.source === MONEYLOVER_SOURCE &&
            l.account_id === account &&
            keys.has(recordedKey(l)),
        )
        .map((l) => l.line_at_utc.toISOString().slice(0, 10))
        .sort()[0]
      if (earliest !== undefined && earliest < period.from) continue
      const amount = sumMoney(
        rows.map((l) => l.amount),
        currency,
      )
      // The app's balance at the end of the export's last day in the statement's order (each row
      // by the day it happened where it happened): the whole of it less what the later days change.
      const db = getDatabase()
      const full = await balanceBefore(db, account, END_OF_TIME)
      const later = (await sumsAfter(db, period.to)).get(account)
      const app =
        later === undefined
          ? full
          : sumMoney([full, moneyAmount(-later.value, later.scale, later.currency)], currency)
      if (sameAmount(app, amount)) continue
      out.push({
        account_id: account,
        amount,
        at: await correctionMoment(account, period.to, ml.homeZone),
      })
    }
    return out
  }

  /**
   * Where a correction to MoneyLover's balance at the end of the day `last` goes (MLOVER-08.1):
   * just after the account's last row dated `last` or before (a transaction's leg or a correction),
   * in the statement's order (the day it happened where it happened, then its instant): one
   * millisecond after it, in its zone. So every row of those days comes before the correction,
   * whatever its zone, and every row of a later day after it. With no such row, the end of `last`
   * in the home zone.
   */
  async function correctionMoment(
    account: ShortId,
    last: string,
    homeZone: string,
  ): Promise<LocalMoment> {
    const [row] = await getDatabase().exec<{ day: string; local: string; zone: string }>(
      `SELECT day, local, zone FROM (
         SELECT substr(transaction_at_local, 1, 10) AS day, julianday(transaction_at_local) AS jd,
                transaction_at_local AS local, transaction_at_zone AS zone
         FROM transactions
         WHERE deleted_at_utc IS NULL AND (account_id__from = ?1 OR account_id__to = ?1)
         UNION ALL
         SELECT substr(corrected_at_local, 1, 10), julianday(corrected_at_local),
                corrected_at_local, corrected_at_zone
         FROM balance_corrections WHERE deleted_at_utc IS NULL AND account_id = ?1
       ) WHERE day <= ?2 ORDER BY day DESC, jd DESC LIMIT 1`,
      [account, last],
    )
    if (row === undefined) return momentFromWallSeconds(last, '23:59:59', homeZone)
    const at = new Date(row.local)
    const after = momentAt(new Date(at.getTime() + 1), row.zone)
    // A row at the last millisecond of its day: the correction takes its very moment, which still
    // puts it after the row (at one moment the transactions come before a correction).
    return wallOf(after).day === row.day ? after : momentAt(at, row.zone)
  }

  /** Changes the staged rules in `tx`, a transaction of the staging database. */
  async function stageRulesIn(
    tx: SqlExecutor,
    change: (current: ImportRuleInput[]) => ImportRuleInput[],
  ): Promise<void> {
    const current = (await staging().readValueIn<ImportRuleInput[]>(tx, 'rules')) ?? []
    await staging().valueIn(tx, 'rules', change(current))
  }

  /**
   * The account a kept edit answers for a line that waits for one (`no_pocket`, `no_account`,
   * MTKR-353, STAGE-03.11): the edit's account on the line's own side (out of it from, into it to),
   * when it is one of the pockets or accounts the line offers; null otherwise (the line stays
   * locked, STAGE-03.12).
   */
  function answeredAccount(ref: string, edit: KeptEdit): ShortId | null {
    const line = lineOfRef.get(ref)
    const parsed = stagedByRef.get(ref)?.line
    if (line === undefined || parsed === undefined || !line.locked) return null
    if (line.reason !== 'no_pocket' && line.reason !== 'no_account') return null
    const named =
      sideOf(parsed) === 'from' ? edit.input.account_id__from : edit.input.account_id__to
    if (named === null || named === undefined) return null
    const offered = line.choices.some(
      (c) => (c.kind === 'pocket' || c.kind === 'account') && c.account_id === named,
    )
    return offered ? named : null
  }

  /**
   * Keeps the edit for its line, ticked; with `always`, stages a text rule for the line's text
   * giving the edit's merchant and main category (none when it would give nothing). One
   * transaction of the staging database, writing this line's choice alone: the other lines of the
   * text follow the edit in the review as guesses (MATCH-14.12, MATCH-14.16), nothing is written
   * on them.
   *
   * The edit is made on `on`, the line and the group the dialog opened on (by default as this tab
   * holds them now), and is stamped with the lines of the review line the dialog showed
   * (`LineChoice.edit_refs`): the review uses it only for a review line of exactly those lines.
   * It is kept only while staging still has that line in that group: another tab combined it with
   * other lines or split its group since, and nothing is kept, no rule either; the review is built
   * again and it throws `NOT_KEPT_REGROUPED` (the final review's N1). A line no longer staged is
   * passed over, as before.
   */
  async function keepEdit(
    ref: string,
    edit: KeptEdit,
    also: KeepAlso,
    on: MadeOn = madeOn(ref),
    later = false,
  ): Promise<string> {
    const target = lineRef(ref)
    const rule = also.always ? alwaysRule(target, edit) : null
    const kept = withFollows(target, edit, on.refs)
    const account = answeredAccount(target, kept)
    const repo = staging()
    const done = await repo.transaction(async (tx) => {
      const now = await repo.groupsIn(tx, [on.ref])
      const own = now.get(on.ref)
      if (own !== undefined && !sameGroup(own, on.group)) return false
      await repo.updateChoicesIn(tx, [
        {
          ref: target,
          update: patchOf({
            edit: kept,
            edit_refs: on.refs,
            ticked: true,
            ...(account !== null ? { account_id: account } : {}),
          }),
        },
      ])
      if (rule !== null) {
        const id = ruleId(rule)
        await stageRulesIn(tx, (current) => [...current.filter((x) => ruleId(x) !== id), rule])
      }
      return true
    })
    // `later`: the choice is in the held review at once and the build follows (STAGE-20.2); a rule
    // staged with it, a line seen before or a refusal, which show in the review, build it now.
    // An answered account unlocks the line, which only a full build shows (MTKR-353).
    if (done && later && rule === null && account === null) {
      const held = withChoice(choiceOf(target), { edit: kept, edit_refs: on.refs, ticked: true })
      if (patchHeld(new Map([[target, held]]), true)) {
        rebuildLater()
        return target
      }
    }
    await rebuild()
    if (!done) throw new Error(NOT_KEPT_REGROUPED)
    return target
  }

  /**
   * Keeps in staging (`kept_lines`) the lines `written` took with a kept edit of their own, made for
   * the line alone, whose main category or merchant was Pavel's choice (not one it followed,
   * `KeptEdit.follows`): the lines of their text left in the review go on following them,
   * whatever their dates (MATCH-14.12). Once no line of `s` is left (`gone`: the lines that left
   * staging) the review is over and nothing is kept: staging empties the list itself whenever its
   * last line goes (Remove file, an Import's staging step, Discard).
   */
  async function rememberChoices(
    written: readonly CommitUnit[],
    s: ReviewSnapshot,
    gone: ReadonlySet<string>,
  ): Promise<void> {
    const skip = feeAndTax()
    const choices: KeptLineChoice[] = []
    for (const u of written) {
      const record = u.records[0]
      if (u.outcome !== 'created' || u.records.length !== 1 || record === undefined) continue
      const ref = u.refs[0]!
      const edit = keptEditFor(s.lines.find((l) => l.ref === ref)?.choice ?? null, ref, [ref])
      if (edit === undefined || edit.exception === true) continue
      const category =
        edit.follows?.category === undefined && mainCategoryOf(edit.input, skip) !== null
      const merchant =
        edit.follows?.merchant === undefined && (edit.input.merchant_id ?? null) !== null
      if (category || merchant) choices.push({ line_id: record.id, category, merchant })
    }
    // With no line left the review is over: the commit's staging step emptied the list.
    const left = s.lines.some((l) => !gone.has(l.ref))
    if (!left || choices.length === 0) return
    const repo = staging()
    await repo.transaction(async (tx) => {
      // Another tab may have emptied staging since: a review that is over keeps nothing.
      if ((await tx.exec('SELECT 1 FROM import_staged_lines LIMIT 1')).length === 0) return
      const ids = new Set<string>(choices.map((c) => c.line_id))
      const now = (await repo.readValueIn<KeptLineChoice[]>(tx, 'kept_lines')) ?? []
      await repo.valueIn(tx, 'kept_lines', [...now.filter((c) => !ids.has(c.line_id)), ...choices])
    })
  }

  /** The fee's and the tax's categories as answered now: never a main category of an edit. */
  function feeAndTax(): Set<string> {
    const s = snapshot.value
    if (s === null) return new Set()
    const a = resolvedAnswers(s.answers, tagResolver(s.tags))
    return new Set<string>([a.fee, a.tax].filter((x): x is ShortId => x !== null))
  }

  /**
   * `edit`, made for the line `ref` alone, with what it keeps as the guess the line followed from
   * another line's choice (`KeptEdit.follows`, MATCH-14.17): its main category, its merchant, when
   * still the ones the review gave the line from that choice. Those go on following it; a note
   * kept alone, say, is no choice of a category. Any `follows` the edit came with is replaced.
   */
  function withFollows(ref: string, edit: KeptEdit, refs: readonly string[]): KeptEdit {
    const { follows: _was, ...plain } = edit
    const g = lineOfRef.get(ref)?.guess ?? null
    if (refs.length !== 1 || g === null) return plain
    const follows: NonNullable<KeptEdit['follows']> = {}
    const category = g.category
    if (
      category?.source.kind === 'staged_choice' &&
      category.value !== null &&
      mainCategoryOf(edit.input, feeAndTax()) === category.value
    )
      follows.category = category.value
    const merchant = g.merchant
    if (
      merchant.source.kind === 'staged_choice' &&
      merchant.value !== null &&
      (edit.input.merchant_id ?? null) === merchant.value
    )
      follows.merchant = merchant.value
    return Object.keys(follows).length === 0 ? plain : { ...plain, follows }
  }

  /** What a line like the staged line `ref` is, for choosing the choice it follows; null when it has no key. */
  function choiceAtOf(ref: string): (ChoiceAt & { like: { amount: MoneyAmount } }) | null {
    const k = lineOfRef.get(ref)?.key ?? null
    const line = stagedByRef.get(ref)?.line
    // A MoneyLover line's note is no bank text: no line follows its choices.
    if (k === null || line === undefined || mlRefs.has(ref)) return null
    return {
      ref,
      like: {
        amount: accountSide(line),
        account_id: k.account_id,
        source: line.source,
        kind: line.kind,
      },
      at: k.line_at.getTime(),
    }
  }

  /**
   * How many other lines of the line `ref`'s text follow it once `edit` is kept (MATCH-14.18): the
   * lines whose own transaction would take its main category as a guess (or, the edit giving none,
   * its merchant), each against the choice it follows now (`leads`). 0 when the edit gives
   * neither, and for a line that is not alone.
   */
  function followersOf(ref: string, edit: KeptEdit): number {
    const s = snapshot.value
    const r = review.value
    const own = lineOfRef.get(ref)
    const mine = choiceAtOf(lineRef(ref))
    if (s === null || r === null || own === undefined || mine === null || own.refs.length !== 1)
      return 0
    // An exception is followed by no line (STAGE-04.18).
    if (edit.exception === true) return 0
    const field: 'category' | 'merchant' | null =
      mainCategoryOf(edit.input, feeAndTax()) !== null
        ? 'category'
        : (edit.input.merchant_id ?? null) !== null
          ? 'merchant'
          : null
    if (field === null) return 0
    const byLineId = new Map<string, string>(
      r.lines.flatMap((l) => (l.key === null ? [] : [[l.key.id as string, l.ref] as const])),
    )
    const exampleOf = new Map(s.examples.map((e) => [e.line.id as string, e]))
    /** The choice a line follows now, by its import line's id: a staged line, or one an Import of this review took. */
    const choiceById = (id: string): ChoiceAt | null => {
      const staged = byLineId.get(id)
      if (staged !== undefined) return choiceAtOf(staged)
      const e = exampleOf.get(id)
      if (e === undefined) return null
      const t = e.transaction
      const leg =
        t.account_id__from === e.line.account_id
          ? { ...t.amount__from, value: -t.amount__from.value }
          : t.amount__to
      return {
        ref: `~${id}`,
        like: {
          amount: leg,
          account_id: e.line.account_id,
          source: e.line.source,
          kind: e.line.kind,
        },
        at: e.line.line_at_utc.getTime(),
      }
    }
    let n = 0
    for (const l of r.lines) {
      if (l.ref === own.ref || l.refs.length !== 1 || l.key?.text_match !== own.key?.text_match)
        continue
      if (l.proposal?.action !== 'create' && l.proposal?.action !== 'revive') continue
      const kept = keptEditOf(l.ref)
      if (kept !== undefined && kept.follows?.[field] === undefined) continue
      const g = l.guess
      if (g === null) continue
      const now = field === 'category' ? g.category : g.merchant
      // A vote for none from the memory is no guess of its own here (MATCH-14.12).
      const free =
        field === 'category'
          ? g.category === null || g.category.value === null
          : g.merchant.value === null &&
            g.merchant.source.kind !== 'rule' &&
            choiceOf(l.ref)?.create_merchant !== true
      const followed = now?.source.kind === 'staged_choice' ? now.source.line_id : null
      if (!free && followed === null) continue
      if (followed === own.key?.id) {
        n += 1
        continue
      }
      const at = choiceAtOf(l.ref)
      if (at === null) continue
      const current = followed === null ? null : choiceById(followed)
      if (current === null || leads(at.like, at.at, mine, current)) n += 1
    }
    return n
  }

  /**
   * What an "Always" rule would give for `edit` (STAGE-04.9): its main category
   * and its merchant, as the edit names them; null for one it has none of. The dialog's label and
   * `alwaysRule` both take it from here.
   */
  function ruleGivenBy(edit: KeptEdit): { category: ShortId | null; merchant: ShortId | null } {
    const s = snapshot.value
    if (s === null) return { category: null, merchant: null }
    const a = resolvedAnswers(s.answers, tagResolver(s.tags))
    const skip = new Set<string>([a.fee, a.tax].filter((x): x is ShortId => x !== null))
    return {
      category: mainCategoryOf(edit.input, skip),
      merchant: edit.input.merchant_id ?? null,
    }
  }

  /** "Always": the text rule for the line `ref`'s text that the edit gives; null when it gives nothing. */
  function alwaysRule(ref: string, edit: KeptEdit): ImportRuleInput | null {
    const s = snapshot.value
    const line = stagedByRef.get(ref)?.line
    // The app never learns a text rule from a MoneyLover note.
    if (s === null || line === undefined || mlRefs.has(ref)) return null
    const resolve = tagResolver(s.tags)
    const { category, merchant } = ruleGivenBy(edit)
    if (category === null && merchant === null) return null
    return {
      source: null,
      account_id: null,
      pattern: { type: 'text', text: line.text, prefix: false, kind: null, sign: null },
      outcome: {
        ...(merchant !== null ? { merchant_id: resolve(merchant) ?? merchant } : {}),
        ...(category !== null ? { category_id: resolve(category) ?? category } : {}),
      },
    }
  }

  async function setAccountOf(ref: string, accountId: ShortId | null): Promise<void> {
    // A MoneyLover line's account is its MoneyLover account's answer (G10): nothing is written.
    if (mlRefs.has(ref)) throw new DecisionRefusedError(ref, ML_OWN_ACCOUNT)
    await writeChoices([
      {
        ref,
        update: (now) => {
          const legacy = now?.decision?.kind === 'pocket' || now?.decision?.kind === 'account'
          return withChoice(now, {
            account_id: accountId ?? undefined,
            ...(legacy ? { decision: undefined } : {}),
          })
        },
      },
    ])
    await rebuild()
  }

  // ---------- actions ----------

  /**
   * Opens the staging database and builds the review. The tags and accounts are read only when
   * their app-wide stores have not loaded them yet (they follow their own writes and the sync's
   * refresh; reading them again would set the budgets' recompute off). A store that already holds
   * a review is only refreshed: `refreshing` is true until the call has finished, and the actions
   * queued meanwhile run after it (STAGE-11.9).
   */
  let refreshes = 0
  function load(): Promise<void> {
    const refresh = loaded.value
    if (refresh) refreshes += 1
    refreshing.value = refreshes > 0
    return exclusive(async () => {
      try {
        await initStagingDatabase()
        if (!tagsStore.loaded || !accountsStore.loaded)
          await Promise.all([tagsStore.load(), accountsStore.load()])
        rateHistory = null
        // A rate missed while offline is asked again after a load, as the budgets ask theirs.
        askedRates.clear()
        await refreshAll()
        say(null)
        loaded.value = true
      } catch (e) {
        say(`Could not read the import (${reasonOf(e)}).`)
        throw e
      } finally {
        if (refresh) refreshes -= 1
        refreshing.value = refreshes > 0
      }
    })
  }

  function addFiles(list: readonly File[]): Promise<{ added: string[]; already: string[] }> {
    return exclusive(async () => {
      const names = await stageFiles(list)
      received.value = null
      return names
    })
  }

  /** Files another app shared to this one ("Send to", design §12.1), staged as a drop stages them. */
  function receiveShared(list: readonly File[]): Promise<{ added: string[]; already: string[] }> {
    return exclusive(async () => {
      const names = await stageFiles(list)
      received.value = names
      return names
    })
  }

  /**
   * Takes the file off the device with its lines still in review; the lines recorded and the
   * transactions stay. A kept edit of another file's line that was made with one of its lines (a
   * group or a pair across the two files) goes, in the same staging transaction, with the tick
   * keeping it gave (`withoutKeptEdit`): it can never be used again, and the lines left are
   * proposed afresh, as after Split up.
   *
   * A line of the file shown alone with Pavel's edit, whose lines in other files show as it (a copy
   * in another export, its pending line, its PDF line), hands the edit to them first
   * (`carriedOnRemoval`, STAGE-06.9): the one that becomes the shown line waits, asking whether to
   * keep the edit or take the bank's line, instead of proposing without it. Written before the
   * removal, so a removal that fails leaves a copy the shown line's own edit still overrides.
   */
  function removeFile(id: UUID): Promise<void> {
    return exclusive(async () => {
      // The carry reads the review as staging has it now: an edit another tab kept since this tab
      // last read is carried too, never dropped without a word (STAGE-06.9).
      await rebuild()
      const carried = carriedOnRemoval(id)
      if (carried.length > 0) await writeChoices(carried)
      await staging().removeFile(id, withoutKeptEdit)
      readErrors.delete(id)
      await rebuild()
      // The choices kept for its rows no longer in MoneyLover that no other export shows (GAP-7).
      await forgetMissingOf([id])
      await readDeviceFiles()
    })
  }

  /**
   * The edits Remove file of `id` hands on (STAGE-06.9), each as an edit made for lines no longer
   * staged (`edit_refs: []`), onto a line that holds no edit of its own:
   * - a review line of the file shown alone with an edit of its own made for it, or one carried to
   *   it: its edit, onto each line of another file shown as it;
   * - a review line of another file that takes over the edit of a line of the file
   *   (`inheritedEdit`: the pending line of its hold, its copy): that edit, onto the line itself.
   * The review then makes the line shown in the end wait (`inheritedEdit`); the empty `edit_refs`
   * names no removed line, so neither this removal nor Undo's restore takes it out as made with a
   * line gone (`withoutKeptEdit`).
   */
  function carriedOnRemoval(id: UUID): ChoiceUpdate[] {
    const r = review.value
    if (r === null) return []
    const inFile = (ref: string) => stagedByRef.get(ref)?.file_id === id
    const carry = (ref: string, edit: KeptEdit): ChoiceUpdate => ({
      ref,
      update: (now) =>
        now?.edit !== undefined && now.edit_refs?.length !== 0
          ? now
          : withChoice(now, { edit, edit_refs: [] }),
    })
    const out: ChoiceUpdate[] = []
    for (const l of r.lines) {
      if (l.refs.length !== 1) continue
      if (!inFile(l.ref)) {
        const inherited = inheritedEdit(l, choiceOf)
        if (inherited !== null && inFile(inherited.from)) out.push(carry(l.ref, inherited.edit))
        continue
      }
      const own = choiceOf(l.ref)
      const edit =
        keptEditFor(own, l.ref, l.refs) ?? (own?.edit_refs?.length === 0 ? own.edit : undefined)
      if (edit === undefined) continue
      for (const ref of l.merged) if (!inFile(ref)) out.push(carry(ref, edit))
    }
    return out
  }

  /** The kept bytes as a File under the original name, saved by the browser (`saveFile`). */
  async function downloadFile(id: UUID): Promise<File> {
    const repo = staging()
    const kept = await repo.download(id)
    if (kept === null) throw new Error('This file is no longer on this device.')
    const format =
      deviceFiles.value.find((f) => f.id === id)?.format ??
      (await repo.keptFiles()).find((f) => f.id === id)?.format ??
      null
    const file = new File([kept.bytes as Uint8Array<ArrayBuffer>], kept.name, {
      type: fileTypeOf(format, kept.name),
    })
    saveFile(file)
    return file
  }

  /** Answers the account question for a part of a file, staged as a part rule saved with the Import. */
  function answerPart(fileId: UUID, part: PartKey, answer: PartAnswer): Promise<void> {
    return answerParts([{ parts: [{ fileId, part }], answer }])
  }

  /**
   * The key of a CSV alone's Current part, whose balance speaks for the file (a product whose
   * balance is read per line, STMT-03.22), from its parts or its answers; null for any other file.
   */
  function currentKeyOf(file: StagedFileView): PartKey | null {
    if (file.format !== 'revolut-csv' || file.identity !== null) return null
    return currentPartKey(file.format, [
      ...file.parts.map((p) => p.key),
      ...Object.keys(file.answers),
      ...Object.keys(file.kept_answers ?? {}),
    ])
  }

  /**
   * The Current account of a CSV alone, which its other parts' rules are kept with as their
   * statement (`via`, MTKR-330): its Current's answer in `answers` (the answers given now over the
   * file's), else the one the review gives it (its balance, a rule), else the one kept when an
   * Import took its lines. Null for any other file, or a Current with no account.
   */
  function currentAccountOf(
    file: StagedFileView,
    answers: Record<PartKey, PartAnswer>,
  ): ShortId | null {
    const key = currentKeyOf(file)
    if (key === null) return null
    const given =
      answers[key] ??
      file.parts.find((p) => p.key === key)?.answer ??
      file.kept_answers?.[key]?.answer ??
      null
    return given !== null && 'account_id' in given ? given.account_id : null
  }

  /**
   * The rule an answer to a file's part keeps (STMT-03.23): for the part's question (`ruleKeyOf`),
   * the file's own statement and the answer, naming the part it answers (`from`). The statement is
   * the file's `identity`; for a CSV alone, which has none, its Current account (`via`,
   * `currentAccountOf` over `answers`) on any part but its Current (MTKR-330). It `replaces` the
   * saved rules of its question and statement that answer otherwise; for a CSV alone's other parts
   * also the rules of the statement its Current account vouches for (`ofStatement` over
   * `statementOf`, worked out from the Current given in `answers`, not the review's last build),
   * so a change holds the month after; for a CSV alone's Current, whose statement is not known, only
   * those that differ between an account and ignoring.
   */
  function partRuleOf(
    file: StagedFileView,
    part: PartKey,
    answer: { account_id: ShortId } | { ignore: true },
    live: readonly ImportRule[],
    answers: Record<PartKey, PartAnswer> = file.answers,
  ): StagedPartRule {
    const key = ruleKeyOf(part)
    const source = key.slice(0, key.indexOf('|'))
    const identity = file.identity
    const current = currentKeyOf(file)
    const via = part === current ? null : currentAccountOf(file, answers)
    const rule: StagedPartRule = {
      // A family's rule (`revolut|…`) is for any of its sources.
      source: (STATEMENT_SOURCES as readonly string[]).includes(source) ? source : null,
      account_id: null,
      pattern: {
        type: 'part',
        part: key,
        ...(identity === null ? {} : { identity }),
        ...(via === null ? {} : { via }),
      },
      outcome: 'account_id' in answer ? { account_id: answer.account_id } : { ignore: true },
      from: [stagedFrom(file.id, part)],
    }
    const ignores = (o: ImportRuleInput['outcome']) => o.ignore === true
    const sameAnswer = (o: ImportRuleInput['outcome']) =>
      ignores(o) === ignores(rule.outcome) && o.account_id === rule.outcome.account_id
    // The statement a CSV alone of this Current account is (STMT-03.22): its rules kept for the
    // identity of the Current rules naming the account answer the CSV's parts too.
    const statement = via === null || current === null ? null : statementOf(live, current, via)
    const replaces = live
      .filter(
        (r) =>
          r.pattern.type === 'part' &&
          ruleKeyOf(r.pattern.part) === key &&
          r.id !== ruleId(rule) &&
          ((sameIdentity(r.pattern.identity ?? null, identity) &&
            (r.pattern.via ?? null) === via &&
            (identity !== null || via !== null || ignores(r.outcome) !== ignores(rule.outcome))) ||
            (statement !== null &&
              r.pattern.via === undefined &&
              ofStatement(r, statement) &&
              !sameAnswer(r.outcome))),
      )
      .map((r) => r.id)
    return replaces.length > 0 ? { ...rule, replaces } : rule
  }

  /**
   * The saved rules a CSV alone's Current answered by hand retires (MTKR-358, STMT-03.30): when the
   * account it had changes to another or to "Ignore", the part rules of the file's own questions
   * kept under the old account (`via`) may have been learnt from a statement that was not that
   * account's, so they go and the app learns again from the new answers. A Current changed twice
   * keeps what the first change retired, except the rules of an account it is back to. Pockets
   * answered under the new account (another `via`) or for no statement are never touched.
   */
  function retiredByCurrent(
    file: StagedFileView,
    answer: { account_id: ShortId } | { ignore: true },
    live: readonly ImportRule[],
    staged: readonly StagedPartRule[],
  ): UUID[] {
    const next = 'account_id' in answer ? answer.account_id : null
    const before = currentAccountOf(file, file.answers)
    const questions = new Set(
      [
        ...file.parts.map((p) => p.key),
        ...Object.keys(file.answers),
        ...Object.keys(file.kept_answers ?? {}),
      ].map(ruleKeyOf),
    )
    // A Current already answered by hand in this review (its rule is staged) says what the file
    // was before only through what that answer retired: the account it showed is not an old one.
    const stagedCurrent = staged.filter((r) =>
      r.from?.includes(stagedFrom(file.id, currentKeyOf(file)!)),
    )
    const was = new Set(stagedCurrent.flatMap((r) => r.retires ?? []))
    // A Current answered by hand already (here or before an Import) is not a vouched one: what it
    // showed before is no old account, and its own rules are not contaminated (M2 of the review).
    const old = file.answers[currentKeyOf(file)!] === undefined ? before : null
    return live
      .filter(
        (r) =>
          r.pattern.type === 'part' &&
          r.pattern.via !== undefined &&
          r.pattern.via !== next &&
          questions.has(ruleKeyOf(r.pattern.part)) &&
          ((old !== null && r.pattern.via === old) || was.has(r.id)),
      )
      .map((r) => r.id)
  }

  /**
   * The rules the parts of `fileIds` that their balance answered keep, as an answer's
   * (`partRuleOf`; MTKR-330, STMT-03.23): a Current answered by its balance is never asked, and
   * would otherwise keep none, so a CSV alone of that account would never be vouched for by a rule
   * (STMT-03.22) and its pockets would be asked each month. None where a rule of the part's question
   * already names the account for the file's statement (the ranking gives it "Your rule"): nothing
   * is written again month after month. The balance only fills a gap: none where the rule would
   * replace a rule the user gave (`replaces`), nor for a part whose opening is exactly 0.00
   * (`PartView.zero_opening`), which any emptied account continues.
   */
  function balanceRules(
    fileIds: ReadonlySet<string>,
    live: readonly ImportRule[],
  ): StagedPartRule[] {
    return files.value.flatMap((file) =>
      !fileIds.has(file.id)
        ? []
        : file.parts.flatMap((p) => {
            if (p.answer_source !== 'balance' || p.answer === null || !('account_id' in p.answer))
              return []
            if (p.zero_opening) return []
            const account = p.answer.account_id
            const ruled = p.ranked.some(
              (r) => r.account_id === account && r.reasons.includes(ACCOUNT_REASON.rule),
            )
            if (ruled) return []
            const rule = partRuleOf(file, p.key, { account_id: account }, live)
            return rule.replaces === undefined ? [{ ...rule, balance: true as const }] : []
          }),
    )
  }

  /**
   * `balanceRules`, but none Pavel deleted in the rules list: a balance never brings back a rule
   * he removed; an answer he gives in the question still may (MTKR-330).
   */
  async function keptBalanceRules(
    fileIds: ReadonlySet<string>,
    live: readonly ImportRule[],
  ): Promise<StagedPartRule[]> {
    const rules = balanceRules(fileIds, live)
    const stamps = await getImportRulesRepository().deletedStampsAmong(rules.map((r) => ruleId(r)))
    // A tombstone an Undo wrote (remembered with its stamp) is not Pavel's deletion (MTKR-337).
    const undone = (await staging().value<Record<string, string>>('undone_rules')) ?? {}
    return rules.filter((r) => {
      const stamp = stamps.get(ruleId(r))
      return stamp === undefined || undone[ruleId(r)] === stamp
    })
  }

  /** An account's name for the words of a refusal. */
  const accountName = (id: ShortId): string => accountsStore.byId.get(id)?.name ?? id

  /**
   * The answers `answerParts` is given, each also for the same part of the files that are its
   * file's statement in another format (`StagedFileView.twins`, MTKR-364): a CSV's Current
   * answered moves its PDF's too, so one statement's lines never go to two accounts. Throws,
   * writing nothing, when one statement's part is given two answers, or an account other than the
   * ones its lines are recorded under already (`recordedRefusal`), in plain words.
   */
  function oneStatementAnswers(groups: readonly PartAnswerGroup[]): PartAnswerGroup[] {
    const fileOfId = (id: UUID) => files.value.find((f) => f.id === id)
    // Each part answered, with the file whose answer brought it (itself, or its twin's).
    const given = new Map<string, { answer: PartAnswer; from: UUID }>()
    const out = groups.map((g) => {
      const parts: { fileId: UUID; part: PartKey; from: UUID }[] = g.parts.map((p) => ({
        ...p,
        from: p.fileId,
      }))
      for (const { fileId, part } of g.parts) {
        for (const twinId of fileOfId(fileId)?.twins ?? []) {
          const same = fileOfId(twinId)?.parts.find(
            (p) =>
              foldKeyOf(p.key) === foldKeyOf(part) &&
              !(p.answer !== null && 'line_by_line' in p.answer),
          )
          if (same && !parts.some((x) => x.fileId === twinId && x.part === same.key))
            parts.push({ fileId: twinId, part: same.key, from: fileId })
        }
      }
      for (const { fileId, part, from } of parts) {
        const key = memberKey(fileId, part)
        const was = given.get(key)
        if (was !== undefined && !sameAnswer(was.answer, g.answer)) {
          const names = [...new Set([was.from, from])].map((id) => fileOfId(id)?.name ?? id)
          throw new Error(
            names.length > 1
              ? `${names.join(' and ')} are one statement: its ${partWords(part)} lines go to one account, not two.`
              : `${names[0]}'s ${partWords(part)} lines go to one account, not two.`,
          )
        }
        given.set(key, { answer: g.answer, from })
      }
      return { ...g, parts: parts.map(({ fileId, part }) => ({ fileId, part })) }
    })
    for (const g of out) {
      for (const { fileId, part } of g.parts) {
        const file = fileOfId(fileId)
        const view = file?.parts.find((p) => p.key === part)
        const words = file && view ? recordedRefusal(file.name, view, g.answer, accountName) : null
        if (words !== null) throw new Error(words)
      }
    }
    return out
  }

  /**
   * Answers the account question for many parts at once ("Review <n> lines"), each staged as its
   * part rule saved with the Import: every file's answers and the rules in one staging
   * transaction, then one build of the review (STMT-03.14).
   *
   * Each part's rule is one per question (`ruleKeyOf`: a Revolut CSV's and PDF's part is one) and
   * is kept for its own file's statement (`StagedFileView.identity`, MTKR-324), never another
   * file's of its group: a savings statement's holder never goes on a CSV's or PDF's rule. A staged
   * rule records the file parts it answers (`StagedPartRule.from`): answering a part again takes it
   * off the rule staged for it before, which goes once it answers no part, so two different answers
   * for one statement's parts both stay and the next import asks (STMT-03.23).
   *
   * An answer that differs from a saved rule of its question and statement (the rule that answered
   * or suggested the part) replaces it: the staged rule `replaces` it, and the Import that saves
   * the new rule removes the old one in the same transaction (`saveIn`), so a part changed to
   * "Ignore these lines" stays ignored (STMT-03.6). A CSV alone's other parts are kept with its
   * Current account as their statement (`via`, MTKR-330): staged again when its Current is
   * answered, so they follow it, and they replace that statement's rules (`partRuleOf`). For a
   * rule of no statement (a CSV alone's Current), only a change between an account and ignoring
   * replaces: another account answered there is kept beside the first, so the personal and the
   * joint account can both have a Current.
   *
   * A Current part of the files answered here that its balance answered keeps its rule too, staged
   * in the same step, where the balance fills a gap (`keptBalanceRules`, MTKR-330, STMT-03.23): a
   * CSV alone is then vouched for by it the month after (STMT-03.22).
   */
  function answerParts(asked: readonly PartAnswerGroup[]): Promise<void> {
    return exclusive(async () => {
      // A MoneyLover account has its own question and rule (`answerMoneyLoverPart`, G10).
      const ml = asked.some((g) =>
        g.parts.some(({ fileId }) => {
          const f = files.value.find((x) => x.id === fileId)
          return f !== undefined && isMoneyLoverFile(f)
        }),
      )
      if (ml) throw new Error(ML_OWN_QUESTION)
      const groups = oneStatementAnswers(asked)
      const live = await getImportRulesRepository().list()
      const answersOf = new Map<UUID, Record<PartKey, PartAnswer>>()
      const answered = new Set<string>()
      const rules: StagedPartRule[] = []
      const add = (rule: StagedPartRule) => {
        const same = rules.find((r) => ruleId(r) === ruleId(rule))
        if (same) same.from = [...(same.from ?? []), ...(rule.from ?? [])]
        else rules.push(rule)
      }
      const given: { file: StagedFileView; part: PartKey }[] = []
      for (const { parts, answer } of groups) {
        for (const { fileId, part } of parts) {
          const file = files.value.find((f) => f.id === fileId)
          if (file === undefined) throw new Error('This file is not in the review.')
          answersOf.set(fileId, { ...(answersOf.get(fileId) ?? file.answers), [part]: answer })
          answered.add(stagedFrom(fileId, part))
          given.push({ file, part })
        }
      }
      // A CSV alone's other answers are kept with its Current account as their statement: given
      // before its Current, or with another, their staged rules follow the Current given now.
      for (const [fileId, answers] of answersOf) {
        const file = files.value.find((f) => f.id === fileId)!
        if (currentKeyOf(file) === null) continue
        for (const part of Object.keys(answers)) {
          if (answered.has(stagedFrom(fileId, part))) continue
          answered.add(stagedFrom(fileId, part))
          given.push({ file, part })
        }
      }
      const stagedNow = (await staging().value<StagedPartRule[]>('rules')) ?? []
      for (const { file, part } of given) {
        const answer = answersOf.get(file.id)![part]!
        if (!('account_id' in answer) && !('ignore' in answer)) continue
        const rule = partRuleOf(file, part, answer, live, answersOf.get(file.id))
        const retires =
          part === currentKeyOf(file) ? retiredByCurrent(file, answer, live, stagedNow) : []
        add(
          retires.length === 0
            ? rule
            : {
                ...rule,
                replaces: [...new Set([...(rule.replaces ?? []), ...retires])],
                retires,
              },
        )
      }
      for (const rule of await keptBalanceRules(new Set(answersOf.keys()), live)) {
        if (rule.from!.some((f) => answered.has(f))) continue
        for (const f of rule.from!) answered.add(f)
        add(rule)
      }
      const restaged = (current: StagedPartRule[]): StagedPartRule[] => {
        const kept = current.flatMap((x): StagedPartRule[] => {
          const old = x.pattern
          if (old.type !== 'part') return [x]
          // Staged before rules named their parts: replaced by a rule of its question and statement.
          if (x.from === undefined)
            return rules.some(
              (r) =>
                r.pattern.type === 'part' &&
                ruleKeyOf(old.part) === r.pattern.part &&
                sameIdentity(old.identity ?? null, r.pattern.identity ?? null),
            )
              ? []
              : [x]
          const left = x.from.filter((f) => !answered.has(f))
          if (left.length === x.from.length) return [x]
          return left.length > 0 ? [{ ...x, from: left }] : []
        })
        for (const r of rules) {
          const i = kept.findIndex((k) => ruleId(k) === ruleId(r))
          const was = kept[i]
          if (was === undefined) kept.push(r)
          else {
            const replaces = [...new Set([...(was.replaces ?? []), ...(r.replaces ?? [])])]
            const { balance: _b, ...rest } = was
            const retires = [...new Set([...(was.retires ?? []), ...(r.retires ?? [])])]
            kept[i] = {
              ...rest,
              from: [...new Set([...(was.from ?? []), ...(r.from ?? [])])],
              ...(replaces.length > 0 ? { replaces } : {}),
              ...(retires.length > 0 ? { retires } : {}),
              // An answer given over a rule kept from the balance makes it the user's.
              ...(was.balance === true && r.balance === true ? { balance: true as const } : {}),
            }
          }
        }
        return kept
      }
      // The files' answers and their rules in one transaction: a reload never finds one without the other.
      const repo = staging()
      await repo.transaction(async (tx) => {
        for (const [fileId, answers] of answersOf) await repo.updateFileIn(tx, fileId, { answers })
        await stageRulesIn(tx, restaged)
      })
      received.value = null
      await rebuild()
    })
  }

  /** The zone a file's times are read in, typed by Pavel: its lines are keyed again. */
  function setZone(fileId: UUID, zone: string): Promise<void> {
    return exclusive(async () => {
      // A MoneyLover row is a date only (its date at 12:00 UTC): no zone reads it again (G10).
      const f = files.value.find((x) => x.id === fileId)
      if (f !== undefined && isMoneyLoverFile(f)) throw new Error(ML_NO_ZONE)
      await staging().updateFile(fileId, { zone, zone_source: 'typed' })
      await rebuild()
    })
  }

  /** Answers a first-time question (design §11.1), staged as its rule and saved with the Import. */
  function answerPrompt(prompt: PromptKey, id: ShortId): Promise<void> {
    return exclusive(async () => {
      const rule = promptRule(prompt, id)
      const key = ruleId(rule)
      const repo = staging()
      await repo.transaction((tx) =>
        stageRulesIn(tx, (current) => [...current.filter((x) => ruleId(x) !== key), rule]),
      )
      received.value = null
      await rebuild()
    })
  }

  /**
   * Answers a MoneyLover account (MLOVER-02.1, 02.7): an app account with Augment or Add, or
   * Ignore. The file's staged answer and the rule it keeps (`moneyLoverPartRule`, saved with the
   * next Import) in one transaction of the staging database, then one build of the review. An
   * answer given again takes the rule staged for the one before out, whatever it answered (another
   * account, Ignore), so the Import saves the last answer only; one rule kept for a mode, whose id
   * leaves the mode out, keeps its id. The rule `replaces` the saved rules of that MoneyLover
   * account with another answer (Ignore changed to an account). An account other than the ones its
   * rows are recorded under already is refused, nothing written (MLOVER-02.4):
   * `MoneyLoverAnswerRefusedError` in `moneyLoverAnswerRefusal`'s words.
   */
  function answerMoneyLoverPart(
    fileId: UUID,
    part: PartKey,
    answer: { account_id: ShortId; mode: MoneyLoverMode } | { ignore: true },
  ): Promise<void> {
    return exclusive(async () => {
      const file = files.value.find((f) => f.id === fileId)
      if (file === undefined || !isMoneyLoverFile(file))
        throw new Error('This file is not in the review.')
      const view = mlReview.value?.parts.get(fileId)?.find((p) => p.key === part)
      if (view === undefined) throw new Error('This MoneyLover account is not in the review.')
      const refusal = moneyLoverAnswerRefusal(file.name, view, answer, accountName)
      if (refusal !== null) throw new MoneyLoverAnswerRefusedError(refusal)
      const rule = moneyLoverPartRule(part, answer, await getImportRulesRepository().list())
      const ofPart = (x: ImportRuleInput) =>
        x.source === MONEYLOVER_SOURCE && x.pattern.type === 'part' && x.pattern.part === part
      const repo = staging()
      await repo.transaction(async (tx) => {
        const now = (await repo.filesIn(tx)).find((f) => f.id === fileId)
        if (now === undefined) throw new Error('This file is not in the review.')
        await repo.updateFileIn(tx, fileId, { answers: { ...now.answers, [part]: answer } })
        await stageRulesIn(tx, (current) => [...current.filter((x) => !ofPart(x)), rule])
      })
      received.value = null
      await rebuild()
    })
  }

  /**
   * Answers the MoneyLover category question (MLOVER-09.1): `name` → the app category
   * `categoryId`, staged as its rule (`ml_category`, saved with the next Import), which frees the
   * lines that wait on it. `null`, "No category", only for a transfer category an export learned
   * (`mlTransferCategories`), kept as a rule with no category; for any other it is refused,
   * nothing written (`MoneyLoverAnswerRefusedError`, `ML_NO_CATEGORY_REFUSAL`).
   */
  function answerMoneyLoverCategory(name: string, categoryId: ShortId | null): Promise<void> {
    return exclusive(async () => {
      if (categoryId === null && !mlTransferCategories.value.has(name))
        throw new MoneyLoverAnswerRefusedError(ML_NO_CATEGORY_REFUSAL)
      const rule: ImportRuleInput =
        categoryId === null
          ? {
              source: MONEYLOVER_SOURCE,
              account_id: null,
              pattern: { type: 'ml_category', name },
              outcome: {},
            }
          : promptRule({ kind: 'ml_category', name }, categoryId)
      const key = ruleId(rule)
      const repo = staging()
      await repo.transaction((tx) =>
        stageRulesIn(tx, (current) => [...current.filter((x) => ruleId(x) !== key), rule]),
      )
      received.value = null
      await rebuild()
    })
  }

  /**
   * One of a MoneyLover line's offers taken (`MoneyLoverOffer`: "Use MoneyLover's", "Keep both",
   * "Keep mine", "Changed in MoneyLover", "No longer in MoneyLover: delete the row it made", "Keep
   * it", …; MLOVER-03.4, 06.1): its `set` merged into `LineChoice.ml` of each of its lines, key by
   * key (another choice of the line, made here or in another tab, stays), ticked. The choice of a
   * line with no staged line (a missing line) goes into `ml_missing`. Over the review built again
   * first: a line no longer shown (an Import, a newer export, another tab) is refused, nothing
   * written (`DecisionRefusedError`, "This line is no longer in the review."), and so is a staged
   * line taken out of staging before the write; an offer the review built again no longer makes
   * on those lines (a stale offer: another tab took a row or a group meanwhile) is refused the same
   * way, `ML_OFFER_GONE`, as a stale tick is; then the review is built again.
   */
  function decideMoneyLover(offer: MoneyLoverOffer): Promise<void> {
    return exclusive(async () => {
      await rebuild()
      for (const ref of offer.refs)
        if (!isShown(ref) || !mlRefs.has(ref)) throw new DecisionRefusedError(ref, LINE_GONE)
      const offered = (review.value?.lines ?? []).some(
        (l) => l.ml !== undefined && l.ml.offers.some((o) => sameOffer(o, offer)),
      )
      if (!offered) throw new DecisionRefusedError(offer.refs[0] ?? '', ML_OFFER_GONE)
      const update = (now: LineChoice | null): LineChoice | null =>
        withChoice(now, { ml: mergedMl(now?.ml, offer.set), ticked: true })
      const staged = offer.refs.filter((ref) => !isUnstagedRef(ref))
      const repo = staging()
      await repo.transaction(async (tx) => {
        const there = await repo.groupsIn(tx, staged)
        const gone = staged.find((ref) => !there.has(ref))
        if (gone !== undefined) throw new DecisionRefusedError(gone, LINE_GONE)
        await repo.updateChoicesIn(
          tx,
          staged.map((ref) => ({ ref, update })),
        )
        await repo.updateMissingChoicesIn(
          tx,
          offer.refs.filter(isUnstagedRef).map((ref) => ({ ref, update })),
        )
      })
      await rebuild()
    })
  }

  /**
   * Makes the correction the last Import's result offers for `accountId` (`ml_corrections`,
   * MLOVER-08.1): the account holds MoneyLover's balance at the end of the export's last day,
   * through the transactions store (`createCorrection`); the offer is marked `done`, and the
   * result's balance checks are read again. No such offer (gone with the result, made already):
   * nothing is made, `ML_CORRECTION_GONE`. The correction is no write of that Import: its Undo stays
   * offered and leaves the correction.
   */
  function correctToMoneyLover(accountId: ShortId): Promise<void> {
    return exclusive(async () => {
      const shown = result.value
      const offer = shown?.ml_corrections?.find(
        (c) => c.account_id === accountId && c.done !== true,
      )
      if (shown === null || offer === undefined) throw new Error(ML_CORRECTION_GONE)
      await transactionsStore.createCorrection({
        account_id: accountId,
        balance: offer.amount,
        corrected_at: offer.at,
        note: ML_CORRECTION_NOTE,
      })
      if (result.value === shown)
        result.value = {
          ...shown,
          ml_corrections: (shown.ml_corrections ?? []).map((c) =>
            c.account_id === accountId ? { ...c, done: true as const } : c,
          ),
        }
      try {
        await recheckNow()
      } catch (e) {
        throw new Error(
          `The correction is made, but the balances could not be checked again (${reasonOf(e)}).`,
        )
      }
    })
  }

  /**
   * Ticks or unticks the lines in one write; the held review is patched, not built again.
   *
   * A MoneyLover line with no staged line (a row no longer in MoneyLover, a stray row) is named by
   * the export that shows it, which a newer export in another tab changes (its choice moves with
   * it, `rehostMissing`). Its tick is written over the review built again, only under the ref that
   * review shows the line by, never under an old one, which the move would drop. A line shown now
   * under another export takes an untick there; a tick only while its choice is the one this tab
   * showed (a tick is consent to the choice shown). Otherwise, or for a line no longer shown at
   * all, it is refused, nothing written (`DecisionRefusedError`, "This line is no longer in the
   * review.", as `decideMoneyLover`).
   */
  function setTicked(refs: readonly string[], ticked: boolean): Promise<void> {
    return exclusive(async () => {
      if (!refs.some(isUnstagedRef)) {
        await writeTicks(refs, ticked)
        return
      }
      const shown = new Map(refs.filter(isUnstagedRef).map((ref) => [ref, choiceOf(ref)]))
      await rebuild()
      const shownAs = new Map([...unstagedChoices.keys()].map((ref) => [unstagedKey(ref), ref]))
      const now = refs.map((ref) => {
        if (!isUnstagedRef(ref) || isShown(ref)) return ref
        const to = shownAs.get(unstagedKey(ref))
        if (to === undefined || (ticked && choiceKey(choiceOf(to)) !== choiceKey(shown.get(ref)!)))
          throw new DecisionRefusedError(ref, LINE_GONE)
        return to
      })
      await writeTicks(now, ticked)
    })
  }

  /**
   * Pavel's decision on a line, kept on the line the review shows it as (a combined group's on its
   * first line), which it ticks. A pocket or an account goes to `setLineAccount`.
   *
   * A row decision is worked out first over the review built again from the rows as they are now
   * (as Import is: a row changed since, by Pavel or a sync, is never decided from a stale copy), and
   * stored only when the review takes it (`rowRefusal`); refused, nothing is written (staging, the
   * tick and the marks stay as they were) and it throws: `RowTakenTwiceError` when another line
   * holds the row, else `DecisionRefusedError` with the review's reason. Never `takenTwice` or
   * `error`: those speak of the last Import.
   */
  function decide(ref: string, decision: Decision, options: SettleOption = {}): Promise<void> {
    return exclusive(async () => {
      if (decision.kind === 'pocket' || decision.kind === 'account') {
        await setAccountOf(ref, decision.account_id)
        return
      }
      if (mlRefs.has(ref)) {
        await decideMoneyLoverLine(ref, decision)
        return
      }
      if (await keptInherited(ref, decision)) return
      if (isRowDecision(decision)) await rebuild()
      const line = lineOfRef.get(ref)
      // Gone meanwhile (Discard in another tab, an Import): nothing to decide on.
      if (line === undefined)
        throw new DecisionRefusedError(ref, 'This line is no longer in the review.')
      const target = lineRef(ref)
      const s = snapshot.value
      if (isRowDecision(decision) && s !== null) {
        // Over the review just built again: the choice as staged now, with the decision stored.
        const choice = withChoice(choiceOf(target), { decision, ticked: true })
        const after = reviewWithHolds(withChoices(s, new Map([[target, choice]])))
        const refusal = rowRefusal(target, ownRefs([line]), line.account_id, decision, after)
        if (refusal !== null) throw refusal
      }
      await writeChoices([{ ref: target, update: patchOf({ decision, ticked: true }) }])
      // `later`: a decision that is no row decision is in the held review at once, the build follows.
      if (options.later === true && !isRowDecision(decision)) {
        const held = withChoice(choiceOf(target), { decision, ticked: true })
        if (patchHeld(new Map([[target, held]]), true)) {
          rebuildLater()
          return
        }
      }
      await rebuild()
    })
  }

  /**
   * `decide` on a MoneyLover line (MLOVER-04.2, 05.1, 07.2, 07.6). The review reads a decision
   * from each of the line's own staged lines, so one about the shown line as a whole ("add" onto a
   * row, which confirms a split when each of its lines decides it; Ignore; "Add as a new row"; a
   * new transfer) is stored on each of its staged lines, ticked; a pick, or a transfer linked, on
   * the line `ref` alone. Over the review built again first (the rows as they are now); a row
   * decision is stored only when the review built with it takes it (`mlRowRefusal`):
   * `RowTakenTwiceError` when it takes the row from another MoneyLover line, else
   * `DecisionRefusedError` with the review's words; nothing is written then. A line with no staged
   * line takes only its offers (`decideMoneyLover`), and a bank line's own choices (a pending row's,
   * Import again) are refused. Then the review is built again at once, never later: only a build
   * shows a MoneyLover line's new outcome.
   */
  async function decideMoneyLoverLine(ref: string, decision: Decision): Promise<void> {
    if (isUnstagedRef(ref)) throw new DecisionRefusedError(ref, ML_OFFERS_ONLY)
    const whole =
      decision.kind === 'add' ||
      decision.kind === 'ignore' ||
      decision.kind === 'separate' ||
      decision.kind === 'new_transfer'
    if (!whole && decision.kind !== 'pick' && decision.kind !== 'link_transfer')
      throw new DecisionRefusedError(ref, ML_NOT_THIS_CHOICE)
    await rebuild()
    const line = lineOfRef.get(ref)
    const s = snapshot.value
    if (line?.ml === undefined || s === null || !stagedByRef.has(ref))
      throw new DecisionRefusedError(ref, LINE_GONE)
    const targets = whole ? line.refs.filter((r) => stagedByRef.has(r)) : [ref]
    if (isRowDecision(decision)) {
      const { error } = mlRowRefusal(ref, targets, line, decision, s)
      if (error !== null) throw error
    }
    await writeChoices(
      targets.map((r) => ({ ref: r, update: patchOf({ decision, ticked: true }) })),
    )
    await rebuild()
  }

  /**
   * Whether the MoneyLover review takes the row decision `decision` stored on its lines `targets`
   * (of the shown line `line`, decided as `ref`): the review built over `s` with it stored
   * (`trial`), against the held one. A bank line's hold is no obstacle (MLOVER-04.4).
   * - `RowTakenTwiceError`, naming `ref` and the other line, when it takes the row from another
   *   MoneyLover line: one that wrote on that row and no longer does, whether it matched the row (a
   *   decision outranks a match, which the review would drop without a word) or decided it (the
   *   review refuses both claims of one leg).
   * - Else `DecisionRefusedError` with the review's words for a line of `targets` it refuses
   *   (`moneyLoverRowRefusal`: the row gone, on another account or side, held by a line recorded
   *   before, a line seen before, a split adding up to more than the row). A line of a split that
   *   does not add up yet is not refused: it waits for the others.
   */
  function mlRowRefusal(
    ref: string,
    targets: readonly string[],
    line: ReviewLine,
    decision: Extract<Decision, { kind: 'add' | 'pick' | 'link_transfer' }>,
    s: ReviewSnapshot,
  ): { error: Error | null; trial: MoneyLoverReviewBuilt } {
    const id = decision.transaction_id
    const changes = new Map(
      targets.map((r) => [r, withChoice(choiceOf(r), { decision, ticked: true })] as const),
    )
    const trial = buildMoneyLoverReview(withChoices(s, changes))
    const before = mlReview.value
    const own = new Set(line.refs)
    const twice = (other: string) => new RowTakenTwiceError(id, [ref, other].sort(compareText))
    for (const h of before?.lines ?? []) {
      if (h.refs.some((r) => own.has(r)) || !writesRow(h.ml.outcome, id)) continue
      const now = trial.lines.find((l) => l.refs.includes(h.ref))
      if (!writesRow(now?.ml.outcome, id)) return { error: twice(h.ref), trial }
    }
    for (const r of [ref, ...targets]) {
      const reason = moneyLoverRowRefusal(r, trial)
      if (reason !== null) return { error: new DecisionRefusedError(ref, reason), trial }
    }
    return { error: null, trial }
  }

  /**
   * "Keep mine" on a line that waits because it shows in place of a line Pavel kept an edit of
   * (`inheritedEdit`, STAGE-06.9): the edit is kept on this line itself, made for it alone and
   * ticked, as Keep for import would keep it, so the review, the dialog and the commit (its new
   * tags among them) use it as his edit of this line. The edit stays stored where it was. True
   * when it did so; false for any other decision, or a line that no longer waits so.
   */
  async function keptInherited(ref: string, decision: Decision): Promise<boolean> {
    if (decision.kind !== 'update_pending' || decision.overwrite || decision.transaction_id)
      return false
    // A completion of a recorded pending row Pavel edited proposes its update, so it takes "Keep
    // mine" as its decision; a line waiting on an inherited edit proposes nothing until he answers.
    const waitsSo = (l: ReviewLine | undefined): l is ReviewLine =>
      l !== undefined && l.reason === 'pending_edited' && l.proposal === null
    if (!waitsSo(lineOfRef.get(ref))) return false
    await rebuild()
    const line = lineOfRef.get(ref)
    if (!waitsSo(line)) return false
    const inherited = inheritedEdit(line, choiceOf)
    if (inherited === null) return false
    const target = line.ref
    await writeChoices([
      {
        ref: target,
        // An edit of its own kept since (in another tab) stays.
        update: (now) =>
          keptEditFor(now, target, [target]) !== undefined
            ? now
            : withChoice(now, {
                edit: inherited.edit,
                edit_refs: [target],
                ticked: true,
                // An earlier answer goes; another decision (Import again) stays.
                ...(now?.decision?.kind === 'update_pending' ? { decision: undefined } : {}),
              }),
      },
    ])
    await rebuild()
    return true
  }

  /**
   * The snapshot `s` with `changes` (ref → choice) in place of those staged lines' choices: a bank
   * statement's or a MoneyLover export's line, and a MoneyLover review line with no staged line
   * (its choice in `MoneyLoverSnapshot.missingChoices`).
   */
  function withChoices(
    s: ReviewSnapshot,
    changes: ReadonlyMap<string, LineChoice | null>,
  ): ReviewSnapshot {
    const patch = (l: StagedLine) =>
      changes.has(l.ref) ? { ...l, choice: changes.get(l.ref)! } : l
    const lines = s.lines.map(patch)
    const ml = s.moneylover
    if (ml === undefined) return { ...s, lines }
    const staged = new Set([...s.lines, ...ml.lines].map((l) => l.ref))
    const missingChoices = new Map(ml.missingChoices)
    for (const [ref, choice] of changes) {
      if (staged.has(ref)) continue
      if (choice === null) missingChoices.delete(ref)
      else missingChoices.set(ref, choice)
    }
    return { ...s, lines, moneylover: { ...ml, lines: ml.lines.map(patch), missingChoices } }
  }

  /** Every ref the review lines show: their own, their members, the lines merged into them. */
  const ownRefs = (lines: readonly ReviewLine[]) =>
    new Set(lines.flatMap((l) => [l.ref, ...l.refs, ...l.merged]))

  /**
   * Why `decide` refuses the row decision `decision` of the review line `target` (R3), whose refs
   * are `own` on `account`; `after`: the review built with it stored, and how it gives the rows.
   * Null when the review takes it: the line then adds to that row. First, another line of the held
   * review holds that row on an account the decision takes it on (the line's own, and the far one
   * of a pair adding to a transfer of Pavel's): `RowTakenTwiceError`, naming both lines. The review
   * gives rows to decisions first, in staging's order, so without this a decision would take the
   * row from a line that matched it on its own, from one Pavel kept an edit of, or from a decision
   * staged after it, and that line would silently become something else. A lone first leg is held
   * whatever its account. Then the review built with it does not take the decision:
   * `DecisionRefusedError`, its message the review's own reason (`ReviewHolds.refused`: the row
   * taken, gone or on the other side of the line; a line under Seen before, which adds to no row);
   * a line it shows adding to no such row all the same is refused too (`ROW_NOT_ADDED`), so a
   * decision the review drops is never stored. `pickPreview` asks the same.
   */
  function rowRefusal(
    target: string,
    own: ReadonlySet<string>,
    account: ShortId | null,
    decision: Extract<Decision, { kind: 'add' | 'pick' | 'link_transfer' }>,
    after: { review: Review; holds: ReviewHolds },
  ): Error | null {
    const now = holds
    if (now === null) return null
    const id = decision.transaction_id
    // The accounts the decision takes the row on: the line's own, and those the review gives it.
    const accounts = new Set<string>(account === null ? [] : [account])
    for (const [a, byRow] of after.holds.rows) if (byRow.get(id) === target) accounts.add(a)
    const holders = [...accounts].map((a) => now.rows.get(a)?.get(id))
    if (decision.kind === 'link_transfer') holders.push(now.legs.get(id))
    const holder = holders.find((h) => h !== undefined && !own.has(h))
    if (holder !== undefined) return new RowTakenTwiceError(id, [target, holder].sort(compareText))
    const reason = after.holds.refused.get(target)
    if (reason !== undefined) return new DecisionRefusedError(target, reason)
    const p = after.review.lines.find((l) => l.ref === target)?.proposal ?? null
    const adds = p?.action === 'add' && p.transaction_id === id
    return adds ? null : new DecisionRefusedError(target, ROW_NOT_ADDED)
  }

  /**
   * The account Pavel gives a line that names none (a pocket, or an account; design §11.3), kept
   * as `LineChoice.account_id` beside any decision; null takes it back.
   */
  function setLineAccount(ref: string, accountId: ShortId | null): Promise<void> {
    return exclusive(() => setAccountOf(ref, accountId))
  }

  /**
   * "Keep for import": the edit is kept for the line, ticked, until the Import. `on`: the grouping
   * the dialog opened on (`MadeOn`); absent, the line as this tab holds it when pressed.
   */
  function keep(
    ref: string,
    edit: KeptEdit,
    also: KeepAlso,
    on?: MadeOn,
    options: SettleOption = {},
  ): Promise<void> {
    return exclusive(async () => {
      await keepEdit(ref, edit, also, on, options.later === true)
    })
  }

  /**
   * The bulk edit (MTKR-350, STAGE-02.7 to 02.12): `fields` set on every line of `refs` that is a
   * new transaction of its own and can take all of them, each kept as the edit the dialog's Keep
   * for import keeps (`keepEdit`: the line's own draft with the fields changed, ticked). Any other
   * line is left as it is and counted by reason. One transaction of the staging database writes
   * every line's choice; the held review is patched and built again once (STAGE-20.2), at once
   * unless `later`. A line another tab regrouped since the page read it is left as it is too.
   */
  function bulkEdit(
    refs: readonly string[],
    fields: BulkFields,
    options: SettleOption = {},
  ): Promise<BulkEditResult> {
    return exclusive(async () => {
      const result: BulkEditResult = {
        changed: 0,
        skipped: { not_own: 0, category: 0, merchant: 0, account: 0 },
      }
      const skip = feeAndTax()
      const currencyOf = (id: ShortId) => accountsStore.byId.get(id)?.balance.currency ?? null
      const plans = new Map<string, { edit: KeptEdit; group: StagedGroup }>()
      for (const ref of new Set(refs.map(lineRef))) {
        const l = lineOfRef.get(ref)
        // A MoneyLover line is no new transaction of a statement's: never edited in bulk (G12).
        const own =
          l !== undefined &&
          l.ml === undefined &&
          (l.group === 'new' ||
            (l.group === 'waits' && (l.reason === null || l.reason === 'incomplete'))) &&
          !l.locked &&
          l.refs.length === 1 &&
          l.merged.length === 0
        const draft = own ? dialogInputOf(l.ref) : null
        if (l === undefined || draft === null) {
          result.skipped.not_own++
          continue
        }
        const made = applyBulk(draft.input, fields, { own: l.account_id, skip, currencyOf })
        if ('skip' in made) {
          result.skipped[made.skip]++
          continue
        }
        const edit = withFollows(
          l.ref,
          editWith(keptEditOf(l.ref), made.input, draft.feeSlots),
          l.refs,
        )
        plans.set(l.ref, { edit, group: heldGroupOf(l.ref) })
      }
      if (plans.size === 0) return result
      const repo = staging()
      const written = await repo.transaction(async (tx) => {
        const now = await repo.groupsIn(tx, [...plans.keys()])
        const taken = [...plans].filter(([ref, p]) => sameGroup(now.get(ref), p.group))
        await repo.updateChoicesIn(
          tx,
          taken.map(([ref, p]) => ({
            ref,
            update: patchOf({ edit: p.edit, edit_refs: [ref], ticked: true }),
          })),
        )
        return taken.map(([ref]) => ref)
      })
      result.changed = written.length
      result.skipped.not_own += plans.size - written.length
      if (written.length === 0) return result
      const changes = new Map(
        written.map((ref) => [
          ref,
          withChoice(choiceOf(ref), { edit: plans.get(ref)!.edit, edit_refs: [ref], ticked: true }),
        ]),
      )
      if (options.later === true && patchHeld(changes, true)) rebuildLater()
      else await rebuild()
      return result
    })
  }

  /**
   * "Save now": keeps the edit (none: the line's own proposal goes in, nothing kept), then imports
   * this line at once through the same commit path. Gives the commit's stamp, which its Undo takes
   * (`undoLast`); null when nothing was written. A line that cannot go in yet is refused: "Kept for
   * import, but not saved: …" with an edit (kept all the same), "Not saved: …" without one.
   *
   * The review is built again first, and the line compared with what the dialog opened on (the held
   * review, as `importSelected` compares, `unlike`), so a Save now never plans over a stale copy (a
   * second tab): a line gone meanwhile (imported or discarded elsewhere) throws "This line is no
   * longer in the review." and keeps nothing; a line whose proposal or choices changed (a pick made
   * in another tab) is refused, "…: this line changed since you opened it.", never overridden: Pavel
   * opens it again. Every refusal throws; none returns null. An edit whose line another tab
   * combined or split since the dialog opened (`on`, the grouping it opened on, `MadeOn`; absent,
   * the line as this tab holds it when pressed) keeps nothing and throws `NOT_KEPT_REGROUPED`
   * (`keepEdit`), on every press from that dialog.
   */
  function saveNow(
    ref: string,
    edit: KeptEdit | null,
    also: KeepAlso,
    openedOn?: MadeOn,
  ): Promise<string | null> {
    return exclusive(async () => {
      say(null)
      const opened = lineOfRef.get(ref)
      // The grouping the dialog's edit was made on, taken before the review is built again.
      const on = openedOn ?? madeOn(ref)
      const shown = shownFor()
      await rebuild()
      const now = lineOfRef.get(ref)
      if (opened === undefined || now === undefined)
        throw new Error('This line is no longer in the review.')
      if (now.ref !== opened.ref || unlike(now, shown)) {
        // An edit is kept all the same (P6: a refused Save now has kept it), over the choice as
        // staged now, so the other tab's pick stays; never on a line regrouped since (N1).
        if (edit !== null) await keepEdit(ref, edit, also, on)
        const said = edit === null ? 'Not saved' : 'Kept for import, but not saved'
        throw new Error(`${said}: this line changed since you opened it.`)
      }
      // No edit: the line goes in as its own proposal, and nothing is kept (an untouched dialog).
      const target = edit === null ? lineRef(ref) : await keepEdit(ref, edit, also, on)
      const line = lineOfRef.get(target)
      if (line === undefined) throw new Error('This line is no longer in the review.')
      if (!importable(line)) {
        // An untouched Save now kept nothing: it says only that nothing was saved.
        const said = edit === null ? 'Not saved' : 'Kept for import, but not saved'
        throw new Error(`${said}: ${notYet(line)}`)
      }
      return (await commit('import', () => line.refs, { scope: 'lines', withResult: false })).stamp
    })
  }

  /** Whether the merchant the line's text names (`Guess.new_merchant`) is made with its new transaction. */
  function setCreateMerchant(ref: string, on: boolean): Promise<void> {
    return exclusive(async () => {
      if (mlRefs.has(ref)) throw new DecisionRefusedError(ref, ML_NO_MERCHANT)
      const target = lineRef(ref)
      await writeChoices([
        { ref: target, update: patchOf({ create_merchant: on ? true : undefined }) },
      ])
      await rebuild()
    })
  }

  /**
   * The choices "Combine into one" stores for the lines holding `refs` (`combine`), by ref, their
   * kept edits taken out (`regrouped`), and the group's first line; throws for lines of more than
   * one account, or fewer than two lines.
   */
  function combination(refs: readonly string[]): {
    head: string
    changes: Map<string, LineChoice | null>
  } {
    const lines = refs.map((ref) => lineOfRef.get(ref))
    const accounts = new Set(lines.map((l) => l?.account_id ?? null))
    if (lines.some((l) => l === undefined) || accounts.size !== 1 || accounts.has(null)) {
      throw new Error('Combine lines of one account only')
    }
    const members = [...new Set(lines.flatMap((l) => l!.refs))]
    if (members.length < 2) throw new Error('Combine two lines or more')
    const head = lineRef(refs[0]!)
    const ordered = [head, ...members.filter((m) => m !== head)]
    return {
      head,
      changes: new Map(ordered.map((ref) => [ref, regrouped(choiceOf(ref), { combine: head })])),
    }
  }

  /**
   * "Combine into one" (design §9.8): lines of one account, the group named by the first. The
   * kept edits of the lines it regroups go (`regrouped`): the group is proposed as one of their sum.
   * A MoneyLover line is refused, writing nothing (`ML_NOT_COMBINED`).
   */
  function combine(refs: readonly string[]): Promise<void> {
    return exclusive(async () => {
      if (refs.some((ref) => mlRefs.has(ref))) throw new Error(ML_NOT_COMBINED)
      const { head, changes } = combination(refs)
      await writeChoices(
        [...changes.keys()].map((ref) => ({
          ref,
          update: (now) => regrouped(now, { combine: head }),
        })),
      )
      await rebuild()
    })
  }

  /**
   * "Split up": the group's lines are lines of their own again; a row the group was given goes with
   * it, and so does an edit kept for the group (`regrouped`): each line is proposed on its own. A
   * line another tab took out of the group since is left as it is. A MoneyLover line is refused,
   * writing nothing (`ML_NOT_COMBINED`).
   */
  function uncombine(ref: string): Promise<void> {
    return exclusive(async () => {
      if (mlRefs.has(ref)) throw new Error(ML_NOT_COMBINED)
      const head = choiceOf(ref)?.combine ?? lineRef(ref)
      const members = staged.value.filter((l) => l.choice?.combine === head).map((l) => l.ref)
      if (members.length === 0) return
      await writeChoices(
        members.map((m) => ({
          ref: m,
          update: (now) => {
            if (now?.combine !== head) return now
            const dropRow = m === head && isRowDecision(now.decision)
            return regrouped(now, {
              combine: undefined,
              ...(dropRow ? { decision: undefined } : {}),
            })
          },
        })),
      )
      await rebuild()
    })
  }

  /**
   * `input` with a line's fee and interest-fee parts shown as parts of their own (MTKR-312,
   * STAGE-08.17): in the answer's category once it is given, else under the part's stand-in
   * (`FEE_STAND_IN`), which the dialog draws as a part with no category. Parts of one category add
   * up (the dialog keys a part by its category).
   */
  function withFeeParts(
    input: TransactionCreateInput,
    fees: readonly FeePart[],
  ): TransactionCreateInput {
    if (fees.length === 0) return input
    const a = answers.value
    const parts: CategoryPart[] = [...input.categories]
    for (const f of fees) {
      const id = (f.slot === 'fee' ? a.fee : a.tax) ?? FEE_STAND_IN[f.slot]
      const i = parts.findIndex((c) => c.category_id === id)
      const same = parts[i]
      if (same === undefined)
        parts.push({ category_id: id, amount__from: f.from, amount__to: f.to })
      else
        parts[i] = {
          category_id: id,
          amount__from: sumMoney([same.amount__from, f.from], f.from.currency),
          amount__to: sumMoney([same.amount__to, f.to], f.to.currency),
        }
    }
    return { ...input, categories: parts }
  }

  /**
   * The plan the review makes of the line `l` on its own, for a line with no create proposal
   * (`planTransaction` over its account, guesses and the answers in force); null with no account
   * or no guess.
   */
  function planAlone(l: ReviewLine): Planned | null {
    const s = snapshot.value
    const staged = stagedByRef.get(l.ref)
    if (s === null || staged === undefined || l.key === null || l.guess === null) return null
    const a = answers.value
    const currencyOf = (id: ShortId) =>
      s.accounts.find((x) => x.id === id)?.balance.currency ?? null
    return planTransaction(
      {
        kind: 'single',
        line: staged.line,
        account_id: l.key.account_id,
        at: l.key.line_at,
        timed: hasTimeOfDay(staged.line, l.key.line_at),
      },
      l.guess,
      {
        fee: a.fee,
        tax: a.tax,
        cash: a.cash,
        zone: l.guess.zone.value,
        rateOn: s.rateOn,
        currencyOf,
      },
    )
  }

  /** A review line's create proposal, when it proposes a transaction of its own. */
  const ownProposal = (l: ReviewLine) =>
    l.proposal !== null && (l.proposal.action === 'create' || l.proposal.action === 'revive')
      ? l.proposal
      : null

  /**
   * The transaction the review line holding `ref` would write as one of its own, in the shape the
   * dialog's draft takes (page Task P6): Pavel's kept edit, when made for this line's lines
   * (`keptEditOf`; one made for another grouping is not shown); else its create proposal's input;
   * else the plan the review makes of it (`planTransaction` over its account, guesses and the
   * answers in force), its main part with no category when nothing gave one (MTKR-291), the far
   * side at 0 with no rate for its day; else, with no account or no plan (an ATM line with no cash account),
   * the line alone (`lineAlone`). A line that adds to a row of Pavel's gets the transaction it
   * would be on its own ("Two separate transactions"); its `preview` shows the row.
   *
   * A fee or interest-fee part is always a part of its own (MTKR-312, STAGE-08.17): one waiting on
   * its question under its stand-in (`withFeeParts`), the kept edit's waiting ones in the answer's
   * category once given. An edit kept with no category of its own (its parts all have none, a
   * note kept alone, say) opens with the parts the review plans, and so does one to open again
   * (`fee_part`, `fee_fit`).
   * Null when the review holds no such line.
   */
  function draftInputOf(ref: string): TransactionCreateInput | null {
    return dialogInputOf(ref)?.input ?? null
  }

  /**
   * The fee slots the dialog shows the line holding `ref` with as parts of their own (MTKR-312):
   * its plan's, answered or not, less one waiting on its question that is not shown. Keep for
   * import records them on the edit (`KeptEdit.fee_slots`).
   */
  function feeSlotsOf(ref: string): FeeSlot[] {
    return dialogInputOf(ref)?.feeSlots ?? []
  }

  /** What `draftInputOf` gives, with the fee slots it shows as parts of their own (`feeSlotsOf`). */
  function dialogInputOf(
    ref: string,
  ): { input: TransactionCreateInput; feeSlots: FeeSlot[] } | null {
    const s = snapshot.value
    const l = lineOfRef.get(ref)
    if (s === null || l === undefined) return null
    const own = ownProposal(l)
    // A MoneyLover line is planned by its own review: only the row its Add makes is a transaction
    // of its own (the bank's planner never reads a MoneyLover line).
    if (l.ml !== undefined && own === null) return null
    const edit = keptEditOf(l.ref)
    if (own !== null) {
      const feeSlots = [...(own.fee_slots ?? [])]
      const proposed = withFeeParts(own.input, own.waiting ?? [])
      if (edit === undefined) return { input: proposed, feeSlots }
      // An edit that follows another line's choice opens with what it follows now (MATCH-14.17);
      // one to open again, with the parts the review plans under its other fields.
      if (edit.follows !== undefined || l.missing.some((m) => m === 'fee_part' || m === 'fee_fit'))
        return { input: proposed, feeSlots }
      const noCategory =
        (edit.waiting ?? []).length === 0 &&
        edit.input.categories.every((c) => c.category_id === null)
      if (noCategory && feeSlots.length > 0)
        return { input: { ...edit.input, categories: proposed.categories }, feeSlots }
      return { input: withFeeParts(edit.input, edit.waiting ?? []), feeSlots }
    }
    const planned = planAlone(l)
    const a = answers.value
    const answered = (slot: FeeSlot) => (slot === 'fee' ? a.fee : a.tax) !== null
    const planSlots = planned === null ? [] : [...new Set(planned.fees.map((f) => f.slot))]
    if (edit !== undefined) {
      // A slot still waiting is shown only as the edit's own waiting part.
      const waits = new Set((edit.waiting ?? []).map((w) => w.slot))
      const feeSlots = planSlots.filter((slot) => answered(slot) || waits.has(slot))
      return { input: withFeeParts(edit.input, edit.waiting ?? []), feeSlots }
    }
    const staged = stagedByRef.get(l.ref)
    if (staged === undefined) return null
    const fileZone =
      s.files.find((f) => f.id === staged.file_id)?.zone ?? useTimeSettingsStore().effectiveHomeZone
    // The plan's main part with no category is a part of its own (MTKR-291): the fee parts that
    // wait are shown beside it.
    if (planned !== null && planned.input !== null)
      return { input: withFeeParts(planned.input, planned.waiting), feeSlots: planSlots }
    return {
      input: lineAlone(staged.line, l.account_id, l.guess?.zone.value ?? fileZone, fileZone),
      feeSlots: [],
    }
  }

  /** Pavel's rows the review was built over, by id (`rowsOf`, and the rows the MoneyLover slice read). */
  const rowsNow = computed(() =>
    snapshot.value === null ? new Map<string, Transaction>() : rowsIn(snapshot.value),
  )
  /**
   * What the review line `line` changes of Pavel's own row it adds to (`rowChange`): its total,
   * only its parts (the fee split off), its time; null for a line that adds to no row. The page
   * never says "nothing of yours changes" when something does.
   */
  function rowChangeOf(line: ReviewLine): RowChange | null {
    const p = line.proposal
    if (p?.action !== 'add') return null
    const row = rowsNow.value.get(p.transaction_id)
    return row === undefined ? null : rowChange(row, p.patch)
  }

  /**
   * What the page words a `completed_by` choice with (design §9.4): the completed line it names,
   * staged in this review (`{ ref }`), or recorded by an earlier Import (`{ line_id }`, one of the
   * recorded lines the review was built over); null when the review holds no such line. A
   * recorded line is read from the fields it keeps (`raw.parsed`), its amount in its account's
   * currency.
   */
  function completedByLine(choice: { ref: string } | { line_id: UUID }): CompletedByLine | null {
    if ('ref' in choice) {
      const line = stagedByRef.get(choice.ref)?.line
      if (line === undefined) return null
      return {
        ref: choice.ref,
        line_id: null,
        account_id: lineOfRef.get(choice.ref)?.account_id ?? null,
        day: dayOfLine(line),
        time: line.started?.slice(11) ?? null,
        amount: accountSide(line),
        text: line.text,
      }
    }
    const row = recordedById.get(choice.line_id)
    if (row === undefined) return null
    const fields = recordedFieldsOf(row)
    const net = fields === null ? null : netOf(row.source, fields)
    const raw = (key: string) => (typeof row.raw[key] === 'string' ? row.raw[key] : null)
    const currency =
      snapshot.value?.accounts.find((a) => a.id === row.account_id)?.balance.currency ??
      raw('Currency')
    return {
      ref: null,
      line_id: row.id,
      account_id: row.account_id,
      day: fields === null ? null : dayOfLine(fields),
      time: fields?.started?.slice(11) ?? null,
      amount:
        net === null || currency === null
          ? null
          : moneyAmount(Number(net.value), net.scale, currency),
      text: fields?.text ?? raw('Description') ?? '',
    }
  }

  /**
   * What Import would write on Pavel's row `transactionId` if the lines holding `refs` picked it
   * ("Pick one of my rows…", design §9.3): the row's amount on the lines' side, a transfer's far
   * side, and its moment, as they are and after. Worked out by the review itself, never by a copy of
   * its rules: the review is built over a copy of the held snapshot with the pick decided (and, for
   * lines of several review lines, combined into one as `combine` would store them), and the line's
   * add proposal is applied to the row (`patched`): the pick's options (`bankOptionsOf`,
   * `addOptionsFor`: the bank's amount, and its time when the line has a time of day), the fee in
   * its part, and a transfer's far side following the price unless a line of that account bounds it
   * (`addPatch`). Writes nothing. Null when `decide` would refuse the pick (`rowRefusal`), the lines
   * cannot be combined, or the review gives the lines no add to that row. Builds a review: ask it
   * for the row Pavel chose, not for every row listed.
   */
  function pickPreview(refs: readonly string[], transactionId: UUID): PickPreview | null {
    const s = snapshot.value
    const lines = refs.map((ref) => lineOfRef.get(ref))
    if (s === null || lines.length === 0 || lines.some((l) => l === undefined)) return null
    if (refs.some((ref) => mlRefs.has(ref))) return mlPickPreview(refs, transactionId, s)
    const shown = [...new Set(lines as ReviewLine[])]
    const account = shown[0]!.account_id
    if (account === null) return null
    // One review line (a pair's or a group's refs among them) is picked as it is; several are
    // combined first, as "Pick one of my rows…" on a selection does.
    let group: ReturnType<typeof combination> = { head: shown[0]!.ref, changes: new Map() }
    if (shown.length > 1) {
      try {
        group = combination(refs)
      } catch {
        return null
      }
    }
    const { head, changes } = group
    const decision = { kind: 'pick', transaction_id: transactionId } as const
    const choice = changes.has(head) ? changes.get(head)! : choiceOf(head)
    changes.set(head, withChoice(choice, { decision, ticked: true }))
    const built = reviewWithHolds(withChoices(s, changes))
    if (rowRefusal(head, ownRefs(shown), account, decision, built) !== null) return null
    const p = built.review.lines.find((l) => l.ref === head)?.proposal ?? null
    const row = rowIn(s, transactionId)
    if (p?.action !== 'add' || p.transaction_id !== transactionId || row === null) return null
    const after = patched(row, p.patch)
    const side = row.account_id__from === account ? 'from' : 'to'
    const mine = side === 'from' ? 'amount__from' : 'amount__to'
    const far = side === 'from' ? 'amount__to' : 'amount__from'
    return {
      transaction_id: transactionId,
      side,
      amount: { before: row[mine], after: after[mine] },
      far: isTransfer(row) ? { before: row[far], after: after[far] } : null,
      at: { before: row.transaction_at, after: after.transaction_at },
    }
  }

  /**
   * `pickPreview` for a MoneyLover line (MLOVER-06.2): what its pick would write on the row, worked
   * out by the MoneyLover review built with it decided (`mlRowRefusal`), as the augment's patch
   * applied to the row: a note and category parts, never its amount or its moment, which stay as
   * they are (`amount`, `far` and `at` before equal after). Null when `decide` would refuse it, for
   * several review lines or a bank line among them (a split is decided line by line, never picked),
   * and for a line with no staged line.
   */
  function mlPickPreview(
    refs: readonly string[],
    transactionId: UUID,
    s: ReviewSnapshot,
  ): PickPreview | null {
    const shown = [...new Set(refs.map((ref) => lineOfRef.get(ref)))]
    const line = shown[0]
    const ref = refs[0]!
    if (shown.length !== 1 || line?.ml === undefined || !stagedByRef.has(ref)) return null
    const decision = { kind: 'pick', transaction_id: transactionId } as const
    const { error, trial } = mlRowRefusal(ref, [ref], line, decision, s)
    if (error !== null) return null
    const o = trial.lines.find((l) => l.refs.includes(ref))?.ml.outcome ?? null
    const row = s.moneylover?.rows.find((t) => t.id === transactionId && t.deleted_at_utc === null)
    if (o?.kind !== 'augment' || o.transaction_id !== transactionId || row === undefined)
      return null
    const after = patched(row, o.patch)
    const side = row.account_id__from === o.leg ? 'from' : 'to'
    const mine = side === 'from' ? 'amount__from' : 'amount__to'
    const far = side === 'from' ? 'amount__to' : 'amount__from'
    return {
      transaction_id: transactionId,
      side,
      amount: { before: row[mine], after: after[mine] },
      far: isTransfer(row) ? { before: row[far], after: after[far] } : null,
      at: { before: row.transaction_at, after: after.transaction_at },
      ml: {
        note: { before: row.description__user, after: after.description__user },
        categories: { before: row.categories, after: after.categories },
      },
    }
  }

  /**
   * `pickableFor` of a MoneyLover line (MLOVER-04.4): the live rows of the MoneyLover slice with a
   * leg on the line's account in its currency, dated within `PICK_DAYS` of a day of its lines, less
   * the legs other MoneyLover lines hold: those lines recorded before hold (`held`, less the ones
   * only missing lines hold) and those the other lines of this review write. No `claimed` filter:
   * a bank line's hold is no obstacle.
   */
  function mlPickable(ref: string, s: ReviewSnapshot): Transaction[] {
    const line = lineOfRef.get(ref)
    const account = line?.account_id ?? null
    const rows = s.moneylover?.rows ?? []
    if (line?.ml === undefined || account === null) return []
    const own = line.refs.flatMap((r) => stagedByRef.get(r) ?? [])
    const currency = own[0]?.line.currency
    const days = own.flatMap((l) => (l.line.date === null ? [] : [l.line.date]))
    if (currency === undefined || days.length === 0) return []
    const held = new Set(mlReview.value?.held ?? [])
    for (const l of review.value?.lines ?? []) {
      if (l.ml === undefined || l.refs.some((r) => line.refs.includes(r))) continue
      for (const leg of legsOf(l.ml.outcome, l.account_id)) held.add(leg)
    }
    const near = (t: Transaction) =>
      days.some((d) => {
        const day = rowDay(t)
        return day >= addDays(d, -PICK_DAYS) && day <= addDays(d, PICK_DAYS)
      })
    const onAccount = (t: Transaction) =>
      (t.account_id__from === account && t.amount__from.currency === currency) ||
      (t.account_id__to === account && t.amount__to.currency === currency)
    return rows.filter(
      (t) =>
        t.deleted_at_utc === null && onAccount(t) && near(t) && !held.has(legKey(t.id, account)),
    )
  }

  /** Pavel's live row `id` among those the snapshot read; null when it read none. */
  function rowIn(s: ReviewSnapshot, id: string): Transaction | null {
    const lists = [...s.pickable.values(), s.transactions, s.around, s.refundable]
    for (const list of lists) {
      const t = list.find((x) => x.id === id && x.deleted_at_utc === null)
      if (t) return t
    }
    return s.linked.get(id as UUID) ?? null
  }

  /** Pavel's rows of the lines' account within `PICK_DAYS` of their days, newest first, for "Pick one of my rows…". */
  function pickableFor(refs: readonly string[]): Transaction[] {
    const s = snapshot.value
    if (s === null) return []
    const out = new Map<string, Transaction>()
    for (const ref of refs) {
      if (mlRefs.has(ref)) {
        for (const t of mlPickable(ref, s)) out.set(t.id, t)
        continue
      }
      const account = lineOfRef.get(ref)?.account_id ?? null
      const members = lineOfRef.get(ref)?.refs ?? [ref]
      for (const m of new Set([ref, ...members])) {
        for (const t of s.pickable.get(m) ?? []) {
          if (t.deleted_at_utc !== null) continue
          if (account !== null && s.claimed.get(account)?.has(t.id)) continue
          out.set(t.id, t)
        }
      }
    }
    const at = (t: Transaction) => new Date(t.transaction_at.local).getTime()
    return [...out.values()].sort((a, b) => at(b) - at(a) || (a.id < b.id ? 1 : -1))
  }

  /**
   * What Pavel was shown before a commit builds the review again: each staged line's proposal
   * (`proposalKey` of its review line) and its staged choice as held (`choiceKey`), and the lines
   * the button would have taken then (`pick` over the held review; none without one).
   */
  interface Shown {
    proposals: ReadonlyMap<string, string>
    choices: ReadonlyMap<string, string>
    taken: ReadonlySet<string>
  }
  function shownFor(pick: (r: Review) => string[] = () => []): Shown {
    const proposals = new Map<string, string>()
    const held = review.value
    for (const l of held?.lines ?? []) {
      for (const ref of [...l.refs, ...l.merged]) proposals.set(ref, proposalKey(l.proposal))
    }
    const choices = new Map<string, string>()
    for (const [ref, l] of stagedByRef) choices.set(ref, choiceKey(l.choice))
    for (const [ref, choice] of unstagedChoices) choices.set(ref, choiceKey(choice))
    return { proposals, choices, taken: new Set(held === null ? [] : pick(held)) }
  }

  /**
   * The review line `l`, of the review built again, is not as Pavel was shown it (`shown`): its
   * proposal is another (another action, or another row), or a choice of its lines changed since
   * this tab read them (a pick, an edit, an account another tab staged; a tick aside). This tab's
   * own choice writes build the review again or patch the held copy, so only another tab's (or a
   * sync's, through the rows) can make a line unlike what it showed.
   */
  function unlike(l: ReviewLine, shown: Shown): boolean {
    const now = proposalKey(l.proposal)
    return (
      l.refs.some((ref) => shown.proposals.get(ref) !== now) ||
      [...l.refs, ...l.merged].some((ref) => shown.choices.get(ref) !== choiceKey(choiceOf(ref)))
    )
  }

  /**
   * `pick` over the review built at Import, without the lines Pavel was not shown going in: one
   * unlike what he saw (`unlike`: another proposal, or a choice another tab staged since), and one
   * the button would not have taken in the review he saw (a waiting line the rebuild made New,
   * ticked by default, or complete). They stay staged and are named in `changedSince` (`heldBack`,
   * which `commit` adds there), so he sees them before they go in.
   */
  function asShown(pick: (r: Review) => string[], shown: Shown) {
    return (r: Review): string[] => {
      const wanted = new Set(pick(r))
      const taken: string[] = []
      const changed: string[] = []
      for (const l of r.lines) {
        const refs = l.refs.filter((ref) => wanted.has(ref))
        if (refs.length === 0) continue
        const unseen = unlike(l, shown) || refs.some((ref) => !shown.taken.has(ref))
        if (unseen) changed.push(...l.refs)
        else taken.push(...refs)
      }
      heldBack = changed
      return taken
    }
  }

  /** "Import selected": the ticked lines (and every bridged line). */
  function importSelected(): Promise<CommitResult> {
    return exclusive(async () => {
      say(null)
      // Planned over the rows as they are now: a row Pavel or a sync changed since the review is
      // never patched from a stale copy, and a line whose proposal changed waits to be seen.
      const shown = shownFor(tickedRefs)
      await rebuild()
      return (
        await commit('import', asShown(tickedRefs, shown), {
          scope: 'review',
          withResult: true,
        })
      ).summary!
    })
  }

  /** "Import all as is": every complete line that does not wait, and the waiting lines ticked. */
  function importAllAsIs(): Promise<CommitResult> {
    return exclusive(async () => {
      say(null)
      const shown = shownFor(allAsIsRefs)
      await rebuild()
      return (
        await commit('import', asShown(allAsIsRefs, shown), {
          scope: 'review',
          withResult: true,
        })
      ).summary!
    })
  }

  /**
   * "Ignore selected": the ticked lines are recorded as ignored, so a later statement does not
   * offer them, and stay in the review unticked (design §9.5; the commit's `ignored` scope): under
   * Seen before as ignored earlier, where they can be ticked and imported (each as a transaction
   * of its own), until the next Import selected or Discard takes them out. A line ignored already
   * is left out (it records nothing more) and unticked. Gives the commit's stamp, which its Undo takes
   * (`undoLast`; `undoStamp` right after); null when nothing was ignored, and then the Undo of the
   * Ignore before stays. Planned, as Import selected is, over the review built again: a line no
   * longer as it was shown (imported or changed in another tab) is not ignored, and one whose
   * proposal or choices changed is held back as changed since Pavel looked (`asShown`).
   */
  function ignoreSelected(): Promise<string | null> {
    return exclusive(async () => {
      say(null)
      // A MoneyLover line is ignored by its own offer, never by Ignore selected (store contract
      // G4): it stays staged and ticked.
      const pick = (r: Review) =>
        r.lines.filter((l) => l.ticked && l.ml === undefined).flatMap((l) => l.refs)
      const shown = shownFor(pick)
      await rebuild()
      return (await commit('ignore', asShown(pick, shown), { scope: 'ignored', withResult: false }))
        .stamp
    })
  }

  /** "Discard" (design §9.5): every staged line, and the files no Import has read, leave the device; nothing is recorded. */
  function discard(): Promise<void> {
    return exclusive(async () => {
      await staging().clear()
      printOfContent.clear()
      readErrors.clear()
      result.value = null
      undoError.value = null // what an Undo said is about a review that is gone
      failureReason.value = null
      lastFailure.value = null // `clear` took it out of staging with the other values
      unkept = null
      refused.value = []
      changedSince.value = []
      takenTwice.value = null
      await rebuild()
      await readDeviceFiles()
    })
  }

  /**
   * "Undo this import" (design §9.6): takes back what the Import stamped `stamp` (Import selected,
   * Import all as is, Save now, Ignore selected; `CommitResult.stamp`, `undoStamp`) did, while it
   * is the last one and nothing has changed those rows since (`undoImport`), and puts its lines
   * back into the review; the page returns to the review (`result` null). A refused or failed Undo
   * (another Import since, a row changed, an incomplete record) changes nothing, says why in
   * `error` (and `undoError`) and rethrows. Should only putting the lines back fail, the import is
   * undone all the same, and `error` (and `undoError`) says to drop its files again.
   */
  function undoLast(stamp: string): Promise<void> {
    return exclusive(async () => {
      say(null)
      let outcome: Awaited<ReturnType<typeof undoImport>>
      try {
        outcome = await undoImport(
          {
            transactions: getTransactionsRepository(),
            lines: getImportLinesRepository(),
            rules: getImportRulesRepository(),
            staging: staging(),
          },
          stamp,
          new Date().toISOString(),
        )
      } catch (e) {
        say(`Nothing was undone: ${reasonOf(e)}`, true)
        try {
          await checkUndo()
        } catch {
          // The Undo's own error is the one to show.
        }
        throw e
      }
      await transactionsStore.wroteMany(false)
      result.value = null
      if (lastFailure.value?.stamp === stamp) await keepFailure(null)
      // The marks stay: the lines named as changed or refused were never written, so Undo puts
      // none of them back (a line written or leaving staging leaves its mark: `commit`, `holdReview`).
      takenTwice.value = null
      // Said after the review is read again: the page drops a note when the phase moves, and the
      // restored lines moving it from empty to review must not take the note this Undo makes.
      let note: string | null = null
      if (outcome.stagingError !== null) {
        note = `The import is undone, but its lines could not be put back into the review (${outcome.stagingError.message}): drop its files again to review them.`
      } else {
        // A file removed since cannot come back without its bytes: its lines stay out of the
        // review (`restoreIn`), which is said instead of left unnoticed.
        const onDevice = new Set((await staging().files()).map((f) => f.id as string))
        const gone = outcome.undone.lines.filter((l) => !onDevice.has(l.file_id)).length
        if (gone > 0) {
          note = `The import is undone, but ${gone} ${gone === 1 ? 'line' : 'lines'} could not be put back into the review, since ${gone === 1 ? 'its file was' : 'their files were'} removed: drop ${gone === 1 ? 'that file' : 'those files'} again to review ${gone === 1 ? 'its' : 'their'} ${gone === 1 ? 'line' : 'lines'}.`
        }
      }
      let news: string | null = null
      if (note === null && outcome.rulesRemoved > 0) {
        const n = outcome.rulesRemoved
        news = `The import is undone. ${n === 1 ? 'The rule' : `${n} rules`} it kept from a CSV's balance ${n === 1 ? 'was' : 'were'} removed too; the answers you gave stay.`
      }
      // An older MoneyLover export's lines put back beside a newer export's of the same accounts:
      // the newer one wins again (MLOVER-01.3), or the same rows would be offered twice.
      let dropped: UUID[] = []
      if (outcome.undone.lines.some((l) => l.line.source === MONEYLOVER_SOURCE)) {
        try {
          dropped = await staging().transaction((tx) => supersedeAllIn(tx))
          for (const id of dropped) readErrors.delete(id)
        } catch (e) {
          note ??= `The import is undone, but an older MoneyLover export's lines could not be taken out of the review again (${reasonOf(e)}): remove the older export before you import.`
        }
      }
      try {
        await refreshAll()
        await forgetMissingOf(dropped)
      } finally {
        if (note !== null) say(note, true)
        else if (news !== null) undoNote.value = news
      }
    })
  }

  /**
   * Works the balance checks of the shown result out again, over the files and lines its Import
   * read, against the app as it is now (after rows were changed, such as an income turned into a
   * correction). Nothing else of the result changes. Does nothing without a result; a result
   * replaced meanwhile (Undo, another Import) is left alone.
   */
  function recheckBalances(): Promise<void> {
    return exclusive(recheckNow)
  }

  /** `recheckBalances`' work, run by an action that holds the queue already (`correctToMoneyLover`). */
  async function recheckNow(): Promise<void> {
    const shown = result.value
    const inputs = afterInputs
    if (shown === null || inputs === null) return
    const after = await readSnapshot(inputs, new Map())
    if (result.value !== shown) return
    result.value = { ...shown, after: balancesAfter(after, buildReview(after)) }
  }

  /**
   * Leaves the result for the review ("Review the lines that wait") or the start: the lines named
   * as refused or changed since Pavel looked stay named (`lineMark`) until a commit writes them or
   * they leave staging.
   */
  function dismissResult(): void {
    result.value = null
  }

  /**
   * How the review line holding `ref` (any of its lines) is named after the last Import:
   * `changed_since`, its proposal changed since Pavel saw it (`changedSince`); `refused`, its row
   * was deleted while the Import wrote (`refused`); null otherwise.
   */
  function lineMark(ref: string): 'changed_since' | 'refused' | null {
    const refs = lineOfRef.get(ref)?.refs ?? [ref]
    if (refs.some((r) => changedSince.value.includes(r))) return 'changed_since'
    if (refs.some((r) => refused.value.includes(r))) return 'refused'
    return null
  }

  /** Saves a rule stated by hand (the rules list) at once. */
  function saveRule(rule: ImportRuleInput): Promise<void> {
    return exclusive(async () => {
      const stamp = new Date().toISOString()
      await getDatabase().transaction((tx) => getImportRulesRepository().saveIn(tx, [rule], stamp))
      await readRules()
      await rebuild()
    })
  }

  function removeRule(id: UUID): Promise<void> {
    return exclusive(async () => {
      await getImportRulesRepository().remove(id)
      await readRules()
      await rebuild()
    })
  }

  return {
    loaded,
    refreshing,
    error,
    undoError,
    phase,
    files,
    review,
    prompts,
    answers,
    staged,
    moneyloverStaged,
    moneyloverParts,
    mlCategorySuggestions,
    mlTransferCategories,
    foldedRefs,
    result,
    importedSoFar,
    rules,
    deviceFiles,
    received,
    sameAs,
    refused,
    changedSince,
    takenTwice,
    lastFailure,
    failureReason,
    allAsIsCounts,
    newTags,
    undoStamp,
    canUndo,
    undoBlocked,
    load,
    addFiles,
    receiveShared,
    removeFile,
    downloadFile,
    answerPart,
    answerParts,
    setZone,
    answerPrompt,
    answerMoneyLoverPart,
    answerMoneyLoverCategory,
    decideMoneyLover,
    correctToMoneyLover,
    setTicked,
    decide,
    setLineAccount,
    keep,
    saveNow,
    settled,
    madeOn,
    setCreateMerchant,
    combine,
    pickableFor,
    pickPreview,
    completedByLine,
    rowChangeOf,
    draftInputOf,
    feeSlotsOf,
    bulkEdit,
    followersOf,
    ruleGivenBy,
    uncombine,
    importSelected,
    importAllAsIs,
    ignoreSelected,
    discard,
    undoLast,
    recheckBalances,
    dismissResult,
    lineMark,
    saveRule,
    removeRule,
    retiringRules,
    undoNote,
  }
})
