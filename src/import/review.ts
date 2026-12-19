// The review (design §5 steps 5–7, §9): every staged line classified, guessed and planned, with
// what importing it would do. Pure over a snapshot the store reads (Task 19): no database, no
// network, no lazy load; the store rebuilds it after every change.
//
// In order: 0.00 lines are dropped; a part answered "ignore" leaves its lines out; every other
// line gets its account (reviewSetup.ts), is keyed, and the lines of one review that are one bank
// line become one, as do a hold's pending lines and its completed line; each is looked up in the table of lines (seen, bridged, changed, the completed
// or reverted version of a pending row); the rest pair into own transfers (each matched to Pavel's
// transfer rows first, `matchPair`), are guessed, matched to Pavel's rows, or else become new
// transactions (`planTransaction`). Pavel's decisions and kept
// edits come on top, and a row is given to at most one line.
//
// Nothing here proposes an incomplete transaction by default: a line that lacks something waits,
// and "Import all as is" (`allAsIsRefs`) takes a line as complete by `missing.length === 0`.

import { momentAt, wallOf } from '../db/LocalMoment'
import { moneyAmount, sumMoney, type MoneyAmount } from '../db/MoneyAmount'
import { sameNumber } from '../db/repositories/transactionRules'
import type { ShortId } from '../db/shortId'
import { nameBasedId, type UUID } from '../db/uuid'
import type { CategoryPart, ImportLine, Tag, Transaction } from '../db/types'
import type {
  TransactionCreateInput,
  TransactionUpdateInput,
} from '../db/repositories/TransactionsRepository'
import { currencySymbol, decimalString } from '../format/currency'
import { autoSummary } from './autoSummary'
import { balancesAfter, balancesBefore, balancesBeforeWith, checkInstants } from './balanceCheck'
import { compareText, recordedFieldsOf } from './bridges'
import { choiceFor, feeSlotOf, keptEditFor, mainCategoryOf } from './keptEdit'
import {
  hasTimeOfDay,
  endsWithHold,
  importTransactionId,
  isSyntheticTime,
  keyedOn,
  type HoldCandidate,
  type Recorded,
} from './keys'
import {
  givenRow,
  matchLines,
  matchPair,
  type MatchContext,
  type MatchLine,
  type MatchResult,
} from './match'
import {
  alikeness,
  guessLine,
  legOf,
  mainCategory,
  type AlikeLine,
  type MemoryContext,
} from './memory'
import {
  identifierIn,
  loneLegFor,
  pairTransfers,
  type LoneLeg,
  type Pair,
  type PairLine,
} from './pairs'
import {
  inProportion,
  inTurn,
  isTransfer,
  pairOnto,
  onLineSide,
  onSide,
  withNote,
  heldFeePart,
  recordedFeeOf,
  sideOf,
  addOptionsFor,
  addPatch,
  bankOptionsOf,
  bridgePatch,
  completePatch,
  completionOver,
  created,
  editedSince,
  farBelowFee,
  feeChangePatch,
  lineFeeSlot,
  loneLegPatch,
  patched,
  writtenOf,
} from './reviewPatch'
import {
  accountSide,
  feeOf,
  planTransaction,
  type PlanContext,
  type Planned,
  type WaitingPart,
} from './revolutPlan'
import {
  mergedLine,
  resolvedAnswers,
  setupOf,
  type ReviewSnapshot,
  type Staged,
} from './reviewSetup'
import { DEFAULT_TOLERANCES, tolerancesFor } from './tolerances'
import { zoneFor } from './zones'
import { SAVINGS_BALANCE_MODELS } from './revolutSavings'
import {
  GROUP_ORDER,
  type Candidate,
  type CreateFees,
  type Decision,
  type FeePart,
  type FeeSlot,
  type Guess,
  type GuessSource,
  type KeptEdit,
  type KeyedLine,
  type LineChoice,
  type Missing,
  type ParsedLine,
  type PromptKey,
  type Proposal,
  type Review,
  type ReviewGroup,
  type ReviewLine,
  type StagedFile,
  type StagedLine,
  type StagedTag,
  type WaitReason,
} from './types'

export type { ReviewSnapshot } from './reviewSetup'
export { balanceKey, partViews, reviewKeys } from './reviewSetup'
export { balancesAfter, balancesBefore }

/** How far "Pick one of my rows…" looks around a line's day (design §18 leaves it to the builder). */
export const PICK_DAYS = 14

/** Why the review refuses a row decision of Pavel's on a row taken (`ReviewHolds.refused`); each reason is said after the line's why. */
export const ROW_TAKEN = 'The row you chose is taken by another line.'
/** A row decision on a row deleted since, or not among Pavel's rows the review read (`ReviewHolds.refused`). */
const ROW_GONE = 'The row you chose is no longer there.'
/** A row decision on a row whose leg on the line's account goes the other way (`ReviewHolds.refused`). */
const rowOtherSide = (line: ParsedLine) =>
  sideOf(line) === 'from'
    ? 'The row you chose puts money into the account; this line takes money out.'
    : 'The row you chose takes money out of the account; this line puts money in.'
/**
 * A row decision on a line the review gives no row (`ReviewHolds.refused`): a line under Seen
 * before is imported again as a transaction of its own (`importAgain`), or not at all.
 */
const IGNORED_ADDS_NO_ROW =
  'An ignored line adds to no row: undo its Ignore, or import it as a transaction of its own.'
const SEEN_ADDS_NO_ROW =
  'A line seen before adds to no row: import it again as a transaction of its own.'
/** A row decision the review takes no other way, as the line is shown now. */
export const ROW_NOT_ADDED = 'This line cannot add to the row you chose.'

/**
 * What a line may lack and still be proposed, its transaction shown: a category (an expense's or
 * an income's, MTKR-291), a fee or interest-fee part's answer, and a kept edit to open again.
 * Still, it goes in with none of them missing (`importable`): the app makes no category itself
 * (STAGE-08.19). A line lacking anything else (a rate, an account, a cash account) has no proposal.
 */
export const CATEGORY_MISSING: ReadonlySet<Missing> = new Set([
  'category',
  'fee_category',
  'tax_category',
  'fee_part',
  'fee_fit',
])
/**
 * What the import calls an interest line's fee part (its `tax` slot): a Fee, as the bank's CSV
 * labels it, the tax withheld; the PDF has no such column (STAGE-07.9).
 */
export const INTEREST_FEE = 'the fee on interest (tax withheld)'

/** A first-time question (STAGE-07.1) as the page asks it above the review. */
export function promptQuestion(prompt: PromptKey): string {
  switch (prompt.kind) {
    case 'cash':
      return `Which cash account do ATM withdrawals in ${prompt.currency} go to?`
    case 'fee':
      return 'Which category do fees go to?'
    case 'tax':
      return `Which category does ${INTEREST_FEE} go to?`
    case 'ml_category':
      return `Which category is MoneyLover's "${prompt.name}"?`
  }
}

/**
 * The first-time questions a line lacking `missing` waits for, in the order the review asks them;
 * `currency` is the one its cash question names (the purchase currency of a withdrawal).
 */
export function questionsFor(missing: readonly Missing[], currency: string): PromptKey[] {
  const out: PromptKey[] = []
  if (missing.includes('fee_category')) out.push({ kind: 'fee' })
  if (missing.includes('tax_category')) out.push({ kind: 'tax' })
  if (missing.includes('cash_account')) out.push({ kind: 'cash', currency })
  return out
}

/**
 * What a line that waits for first-time questions says of them (STAGE-07.8): each in the words the
 * page asks it above the review, and that one answer there frees every line waiting for it, so a
 * line whose category is set is not taken for one still lacking it (MTKR-306). '' for none.
 */
export function waitingForWords(
  questions: readonly PromptKey[],
  where: 'review' | 'result' = 'review',
): string {
  if (questions.length === 0) return ''
  const asked = questions.map((q) => `“${promptQuestion(q)}”`)
  // The result page draws no question (MTKR-315): a line opened from it points back to the review.
  if (where === 'result') {
    const list =
      asked.length === 1
        ? asked[0]
        : `${asked.slice(0, -1).join(', ')} and ${asked[asked.length - 1]}`
    return `Waits for ${asked.length === 1 ? 'a question' : 'questions'} asked in the review, not on this page: ${list} Go back to the review to answer ${asked.length === 1 ? 'it' : 'them'}; one answer there frees every line that waits for ${asked.length === 1 ? 'it' : 'them'}.`
  }
  if (asked.length === 1)
    return `Waits for the question above the review: ${asked[0]} One answer there frees every line that waits for it.`
  const listed = `${asked.slice(0, -1).join(', ')} and ${asked[asked.length - 1]}`
  return `Waits for the questions above the review: ${listed} One answer to each frees every line that waits for it.`
}

/**
 * What the transaction dialog names a fee or interest-fee part by while it waits on its question,
 * a part of its own with no category (MTKR-312, STAGE-08.17).
 */
export function waitingPartName(slot: FeeSlot): string {
  return slot === 'fee'
    ? 'Fee, no category yet'
    : `${INTEREST_FEE.replace(/^the f/, 'F')}, no category yet`
}

/**
 * Why a line whose kept edit must be opened again waits (MTKR-312): `fee_part`, an edit made
 * before the dialog showed the fee part; `fee_fit`, an edit with no category whose amounts the
 * plan's fee part does not fit. Said after "Not saved:" and as the line's why.
 */
export const REOPEN_WORDS: Readonly<Record<'fee_part' | 'fee_fit', string>> = {
  fee_part: 'open this line again: its fee part was not shown when it was edited.',
  fee_fit:
    'open this line again and make its parts add up: its fee part does not fit the amounts you typed.',
}

/** What the dialog says under the amount of a line opened again for its fee part (MTKR-312). */
export const REOPENED_HINT: Readonly<Record<'fee_part' | 'fee_fit', string>> = {
  fee_part: 'Kept before its fee part was shown: check its parts, then keep it again.',
  fee_fit: 'Its fee part does not fit the amounts typed: make the parts add up, then keep it again.',
}

const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * The words a line that adds to or completes a row appends while it lacks `missing`: the
 * questions it waits for (`waitingForWords`), the fee's when the review names none; with a space
 * before them, '' when it lacks nothing.
 */
function lackingWords(missing: readonly Missing[]): string {
  if (missing.length === 0) return ''
  const questions = questionsFor(missing, '')
  return ` ${waitingForWords(questions.length > 0 ? questions : [{ kind: 'fee' }])}`
}

/** The groups "Import all as is" takes whole. */
const AS_IS: ReadonlySet<ReviewGroup> = new Set(['new', 'pair', 'completes', 'adds'])

// ---------- the instants and the pockets the store asks about ----------

/**
 * The instants the review reads balances at (`ReviewSnapshot.balances`, `balanceBefore`): for
 * every file and product, the instant of its first line that prints a balance and the instant just
 * past its last one, for every account in that currency (the balance checks before and after
 * Import), and the instant of the file's first balance (the account ranking's continuing balance).
 */
export function balanceInstants(
  s: Omit<ReviewSnapshot, 'balances'>,
): { account_id: ShortId; at: Date }[] {
  return checkInstants(s)
}

/**
 * The pockets a Revolut statement's lines name with no savings statement of theirs among the
 * files (design §12): the files step asks for them. Only pockets of a product a savings statement
 * covers (Deposit) count; in the order the lines first name them.
 */
export function missingPocketStatements(
  files: readonly StagedFile[],
  lines: readonly StagedLine[],
): string[] {
  const formats = new Map(files.map((f) => [f.id as string, f.format]))
  const covered = new Set<string>()
  const named: string[] = []
  for (const l of lines) {
    const format = formats.get(l.file_id)
    if (format === undefined || l.line.pocket === null) continue
    if (format === 'revolut-savings-pdf') covered.add(l.line.pocket)
    else if (
      (format === 'revolut-csv' || format === 'revolut-pdf') &&
      l.line.product in SAVINGS_BALANCE_MODELS &&
      !named.includes(l.line.pocket)
    ) {
      named.push(l.line.pocket)
    }
  }
  return named.filter((p) => !covered.has(p))
}

// ---------- what Import selected and Import all as is take ----------

/**
 * A line Import can write: something to do, not locked, and nothing missing. The app never fills
 * a category itself (MTKR-291, STAGE-08.19): an expense or an income with no category waits until
 * one is given, ticked or not, as a fee or interest-fee part waits on its question (MTKR-312,
 * STAGE-08.17) and a line missing its rate, an account or a cash account does (the commit,
 * `planCommit`, asks the same).
 */
export function importable(l: ReviewLine): boolean {
  return l.proposal !== null && !l.locked && l.missing.length === 0
}

/**
 * "Import all as is" (design §9.5): every row of New, Transfer pairs, Completes and Adds to your
 * row, every bridged line, and the ticked rows of Waits and Seen before. A line counts as complete
 * by `missing.length === 0`, never by having an input: a line missing its rate has one.
 */
export function allAsIsRefs(review: Review): string[] {
  return review.lines
    .filter(
      (l) =>
        (l.bridged && l.proposal !== null) ||
        (AS_IS.has(l.group) && l.missing.length === 0 && l.proposal !== null) ||
        ((l.group === 'waits' || l.group === 'seen') && l.ticked && importable(l)),
    )
    .flatMap((l) => l.refs)
}

/** "Import selected": the ticked rows Import can write, and every bridged line, which goes without a tick. */
export function tickedRefs(review: { readonly lines: readonly ReviewLine[] }): string[] {
  return review.lines
    .filter((l) => (l.bridged && l.proposal !== null) || (l.ticked && importable(l)))
    .flatMap((l) => l.refs)
}

// ---------- words ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayText = (day: string) =>
  `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`
/** An amount for the screen: its sign, its digits as stored, the currency's symbol. */
function money(m: MoneyAmount): string {
  const digits = decimalString(Math.abs(m.value), m.scale)
  return `${m.value < 0 ? '−' : ''}${digits} ${currencySymbol(m.currency) ?? m.currency}`
}
/** How a moment `it` started from `from`, in seconds: "it started 28 s earlier" (MATCH-12.14). */
function startedApart(it: Date, from: Date): string {
  const seconds = Math.round((from.getTime() - it.getTime()) / 1000)
  return `it started ${Math.abs(seconds)} s ${seconds > 0 ? 'earlier' : 'later'}`
}
const rowDay = (t: Transaction) => wallOf(t.transaction_at).day
const rowTime = (t: Transaction) => wallOf(t.transaction_at).time
/** The row's (or a transaction's to create) amount on the account as the account saw it: negative when it left. */
function legOn(
  t: Pick<Transaction, 'account_id__from' | 'account_id__to' | 'amount__from' | 'amount__to'>,
  account: ShortId | null,
): MoneyAmount {
  if (account !== null && t.account_id__from === account && t.account_id__to !== account) {
    return { ...t.amount__from, value: -t.amount__from.value }
  }
  if (account !== null && t.account_id__to === account) return t.amount__to
  return t.account_id__from !== null
    ? { ...t.amount__from, value: -t.amount__from.value }
    : t.amount__to
}
/** "at 18:30" on the line's own day, else "of 9 Nov"; a row with a date only (no time to name): "of 9 Nov". */
const where = (t: Transaction, day: string) =>
  rowDay(t) === day && t.transaction_at_source !== 'date'
    ? `at ${rowTime(t)}`
    : `of ${dayText(rowDay(t))}`
const DEFAULT_ADD = (t: Transaction, day: string) =>
  `Default: adds the bank's data to your row ${where(t, day)}`
const DEFAULT_SEPARATE = 'Default: two separate transactions'
/** No guess: what the memory says when it found nothing to go on. */
const NO_SOURCE: GuessSource = {
  kind: 'examples',
  count: 0,
  agreeing: 0,
  streak: false,
  line_ids: [],
}
/** Stands in for the fee category to find out whether a patch puts the fee into a part of its own. */
const FEE_PROBE = '\u0000fee' as ShortId

// ---------- the choices a text's lines follow ----------

/** A line whose choice the other lines of its text may follow (MATCH-14.12): what it is like, and when. */
export interface ChoiceAt {
  ref: string
  like: AlikeLine
  at: number
}

/**
 * Whether the choice `a` leads `b` for a line like `like` at `at` (MATCH-14.14): the more alike by
 * MATCH-14.2's weights (`alikeness`), then the nearer in time, then the first by ref.
 */
export function leads(
  like: AlikeLine & { amount: MoneyAmount },
  at: number,
  a: ChoiceAt,
  b: ChoiceAt,
): boolean {
  const scoreA = alikeness(like, a.like, DEFAULT_TOLERANCES.memory)
  const scoreB = alikeness(like, b.like, DEFAULT_TOLERANCES.memory)
  if (scoreA !== scoreB) return scoreA > scoreB
  const gapA = Math.abs(a.at - at)
  const gapB = Math.abs(b.at - at)
  if (gapA !== gapB) return gapA < gapB
  return compareText(a.ref, b.ref) < 0
}

// ---------- the review ----------

/** What became of an open line's pending, lone-leg or matching search. */
interface Settled {
  match: MatchResult | null
  lone: LoneLeg | null
}

/**
 * Pavel's rows a review of `s` may write to, by id: the live rows around its lines, those it may
 * refund, the pick lists' and the lone legs', and the rows its recorded lines point to.
 */
export function rowsOf(s: ReviewSnapshot): Map<string, Transaction> {
  const rows = new Map<string, Transaction>()
  const lists = [s.transactions, s.around, s.refundable, ...s.pickable.values()]
  for (const list of lists) for (const t of list) if (t.deleted_at_utc === null) rows.set(t.id, t)
  for (const leg of s.loneLegs)
    if (leg.transaction.deleted_at_utc === null) rows.set(leg.transaction.id, leg.transaction)
  for (const [id, t] of s.linked) rows.set(id, t)
  return rows
}

/**
 * How a review gives Pavel's rows to its lines (`reviewWithHolds`; R3): the store asks it before it
 * stores a row decision ("add", "Pick one of my rows…", a transfer linked), so a decision the review
 * would refuse, or one that would take a row from another line, is never stored.
 */
export interface ReviewHolds {
  /**
   * By account, then by row (its transaction id), the line the row is given to on that account: a
   * decision's, a pair's (on both its accounts), a match's (a line Pavel kept an edit of too, while
   * the row is still its), and a pending row's completing or reverted line's. One line per row and
   * account.
   */
  rows: ReadonlyMap<string, ReadonlyMap<string, string>>
  /** The line each lone first leg (Task 13) is given to as its other side, by the leg's transaction id. */
  legs: ReadonlyMap<string, string>
  /**
   * The lines whose row decision the review does not take, each with the reason it gives: the row
   * is taken (`ROW_TAKEN`), gone, or on the other side of the line; or the line is shown as one
   * that adds to no row (under Seen before), or adds to another row.
   */
  refused: ReadonlyMap<string, string>
}

/**
 * The kept edit a review line takes over from a line it now shows in place of (STAGE-06.9;
 * stories-build design §2.6, §4.5): another line became the shown one, and Pavel's edit was
 * kept on the line it replaced. Only a line shown alone with no edit of its own made for it
 * (`keptEditFor`) takes one, from, in order:
 * - its own choice, an edit carried to it when the file of the line it showed as was removed
 *   (`edit_refs: []`: the lines it was made for are gone; the store's `removeFile` writes it);
 * - a line shown as it (`ReviewLine.merged`: a pending line of its hold, a copy in another file, a
 *   PDF line of its CSV line) whose edit was made for that line alone, or carried to it.
 * An edit made for other lines (a group, a pair) is none: `choiceFor` drops it, as always (R5).
 * `carried`: the edit came with a removed file's line. Null when the line takes none.
 */
export function inheritedEdit(
  line: Pick<ReviewLine, 'ref' | 'refs' | 'merged'>,
  choiceOf: (ref: string) => LineChoice | null,
): { from: string; edit: KeptEdit; carried: boolean } | null {
  if (line.refs.length !== 1 || line.refs[0] !== line.ref) return null
  if (keptEditFor(choiceOf(line.ref), line.ref, line.refs) !== undefined) return null
  const carriedOn = (ref: string): KeptEdit | undefined => {
    const c = choiceOf(ref)
    return c?.edit !== undefined && c.edit_refs?.length === 0 ? c.edit : undefined
  }
  const own = carriedOn(line.ref)
  if (own !== undefined) return { from: line.ref, edit: own, carried: true }
  for (const ref of line.merged) {
    const made = keptEditFor(choiceOf(ref), ref, [ref])
    if (made !== undefined) return { from: ref, edit: made, carried: false }
    const carried = carriedOn(ref)
    if (carried !== undefined) return { from: ref, edit: carried, carried: true }
  }
  return null
}

export function buildReview(s: ReviewSnapshot): Review {
  return reviewWithHolds(s).review
}

export interface ReviewOptions {
  /**
   * Whether the review looks only at each line's candidates among Pavel's rows (MTKR-356; the
   * default). `false` loops over every row: the same review, for the equivalence spec to compare.
   */
  indexed?: boolean
}

/** The review over `s` (`buildReview`), and how it gives Pavel's rows to its lines (`ReviewHolds`). */
export function reviewWithHolds(
  s: ReviewSnapshot,
  options: ReviewOptions = {},
): { review: Review; holds: ReviewHolds } {
  const indexed = options.indexed !== false
  const { resolve, rules, keys } = setupOf(s)
  const answers = resolvedAnswers(s.answers, resolve)
  const feeCategory = answers.fee
  const accountsById = new Map(s.accounts.map((a) => [a.id as string, a]))
  const currencyOf = (a: ShortId): string | null => accountsById.get(a)?.balance.currency ?? null
  const accountName = (a: ShortId | null) => (a === null ? '' : (accountsById.get(a)?.name ?? ''))
  const stagedByRef = new Map<string, Staged>(keys.staged.map((x) => [x.ref, x]))
  const choiceOf = (ref: string): LineChoice | null => stagedByRef.get(ref)?.choice ?? null
  /**
   * Pavel's kept edit of the line `ref` when it was made for exactly the lines `refs` its review
   * line holds (`keptEditFor`: the line alone, a combined group, a pair); else none.
   */
  const editOf = (ref: string, refs: readonly string[] = [ref]) =>
    keptEditFor(choiceOf(ref), ref, refs)
  /** The choice of the line `ref` that its review line of `refs` is planned by: without an edit made for other lines (`choiceFor`). */
  const plannedChoiceOf = (ref: string, refs: readonly string[] = [ref]) =>
    choiceFor(choiceOf(ref), ref, refs)
  /** Pavel answered "Update it" (`update_pending`, overwrite) on the line `ref`: the bank's line, his edit left unused. */
  const tookBank = (ref: string) => {
    const d = choiceOf(ref)?.decision
    return d?.kind === 'update_pending' && d.overwrite
  }

  // Rows of Pavel's by id, and whether a recorded line's transaction is live.
  const rows = rowsOf(s)
  const live = (id: UUID | null): id is UUID => id !== null && s.linked.has(id)

  // ---- tags the proposals name: a new merchant Pavel ticked ----
  const newTags: StagedTag[] = []
  const seed = [...s.files].map((f) => f.id as string).sort(compareText)[0] ?? ''
  const takenIds = new Set<string>([...s.tags.map((t) => t.id), ...s.newTags.map((t) => t.id)])
  const namedTag = (kind: StagedTag['kind'], name: string): ShortId => {
    const wanted = name.trim().toLowerCase()
    const same = (t: { kind: string; name: string }) =>
      t.kind === kind && t.name.trim().toLowerCase() === wanted
    const existing = s.tags
      .filter((t) => same(t) && t.deleted_at_utc === null && t.merged_into_id === null)
      .sort((a, b) => compareText(a.id, b.id))[0]
    if (existing) return existing.id
    for (const t of [...s.newTags, ...newTags]) {
      if (!same(t)) continue
      const id = resolve(t.id)
      if (id !== null) return id
    }
    const id = mintShortId(`${kind}|${wanted}|${seed}`, takenIds)
    takenIds.add(id)
    newTags.push({ id, kind, name })
    return id
  }

  // ---- guesses and plans ----
  const memory: MemoryContext = {
    rules,
    examples: s.examples,
    tags: s.tags,
    details: s.details,
    accounts: s.accounts,
    refundable: s.refundable,
    excepted: s.excepted,
    tolerances: DEFAULT_TOLERANCES,
  }
  const lineOf = (ref: string): ParsedLine => lines.get(ref)!
  const keyOf = (ref: string): KeyedLine => keys.keyed.get(ref)!
  const evidence = new Map<string, ReturnType<typeof identifierIn>>()
  const evidenceOf = (ref: string) => {
    if (!evidence.has(ref)) {
      const line = lineOf(ref)
      const found = identifierIn(line.text, line.pdf?.iban ?? null, rules)
      evidence.set(ref, found && found.account_id !== keyOf(ref).account_id ? found : null)
    }
    return evidence.get(ref)!
  }
  // ---- a choice of Pavel's followed by the other lines of its text (MATCH-14.12 to MATCH-14.17) ----
  interface StagedChoice extends ChoiceAt {
    category: ShortId | null
    merchant: ShortId | null
    source: GuessSource
  }
  let choicesByText: Map<string, StagedChoice[]> | null = null
  /**
   * The choices of each `text_match`: the staged lines whose kept edit, made for the line alone,
   * gives a main category (`mainCategoryOf`) or a merchant of Pavel's (not one it
   * kept as followed, `KeptEdit.follows`), and the lines this review's Imports took with such an
   * edit (`ReviewSnapshot.kept`), read as their transactions are now. A line shown as another
   * (`shownAs`), in a "Combine into one" group or ignored, or whose text reads as nothing, gives
   * none; a deleted tag is none, a merged one its live end. An edit a shown line takes over from a
   * line it now shows in place of (`inheritedEdit`, STAGE-06.9: a CSV line dropped after its PDF
   * line was edited, a completed line after its pending one) is that shown line's choice while it
   * waits on it, until "Update it" leaves the edit unused (MTKR-306). Worked out once per review.
   */
  const stagedChoices = (): Map<string, StagedChoice[]> => {
    if (choicesByText !== null) return choicesByText
    const byText = new Map<string, StagedChoice[]>()
    const add = (text: string, c: StagedChoice) => {
      if (c.category === null && c.merchant === null) return
      byText.set(text, [...(byText.get(text) ?? []), c])
    }
    const skip = new Set<string>([answers.fee, answers.tax].filter((x): x is ShortId => x !== null))
    const live = (id: ShortId | null | undefined) => (id ? resolve(id) : null)
    const inherited = (ref: string): KeptEdit | undefined =>
      shownAs.has(ref) || tookBank(ref)
        ? undefined
        : inheritedEdit({ ref, refs: [ref], merged: mergedOf([ref]) }, choiceOf)?.edit
    for (const x of keys.staged) {
      const k = keys.keyed.get(x.ref)
      const edit = keptEditFor(x.choice, x.ref, [x.ref]) ?? inherited(x.ref)
      if (k === undefined || edit === undefined || shownAs.has(x.ref) || k.text_match === '')
        continue
      // An exception teaches no other line (STAGE-04.18).
      if (edit.exception === true) continue
      if (x.choice?.combine !== undefined || x.choice?.decision?.kind === 'ignore') continue
      add(k.text_match, {
        ref: x.ref,
        like: {
          amount: accountSide(x.line),
          account_id: k.account_id,
          source: x.line.source,
          kind: x.line.kind,
        },
        at: k.line_at.getTime(),
        category:
          edit.follows?.category === undefined ? live(mainCategoryOf(edit.input, skip)) : null,
        merchant: edit.follows?.merchant === undefined ? live(edit.input.merchant_id) : null,
        source: {
          kind: 'staged_choice',
          line_id: k.id,
          day: x.line.started?.slice(0, 10) ?? x.line.date ?? '',
        },
      })
    }
    // A line an Import of this review took leads its text until no line is left (MATCH-14.12);
    // one staged again (its Import undone) leads as a staged line.
    const stagedIds = new Set<string>([...keys.keyed.values()].map((k) => k.id))
    const exampleOf = new Map(s.examples.map((e) => [e.line.id as string, e]))
    for (const kept of s.kept ?? []) {
      const e = exampleOf.get(kept.line_id)
      if (e === undefined || stagedIds.has(kept.line_id) || e.line.text_match === '') continue
      if (e.line.deleted_at_utc !== null || e.transaction.deleted_at_utc !== null) continue
      const main = kept.category ? live(mainCategory(e.transaction)) : null
      add(e.line.text_match, {
        ref: `~${e.line.id}`,
        like: {
          amount: legOf(e),
          account_id: e.line.account_id,
          source: e.line.source,
          kind: e.line.kind,
        },
        at: e.line.line_at_utc.getTime(),
        category: main,
        merchant: kept.merchant ? live(e.transaction.merchant_id) : null,
        source: {
          kind: 'staged_choice',
          line_id: e.line.id,
          day: wallOf(e.transaction.transaction_at).day,
        },
      })
    }
    return (choicesByText = byText)
  }
  /**
   * The choice of its text the line `ref` follows for `field` (`leads`: the most alike, then the
   * nearest in time, then the first by ref); null when none gives it.
   */
  const followedChoice = (
    ref: string,
    k: KeyedLine,
    line: ParsedLine,
    field: 'category' | 'merchant',
  ): StagedChoice | null => {
    const all = stagedChoices().get(k.text_match)
    if (all === undefined) return null
    const like = {
      amount: accountSide(line),
      account_id: k.account_id,
      source: line.source,
      kind: line.kind,
    }
    let best: StagedChoice | null = null
    for (const c of all) {
      if (c.ref === ref || c[field] === null) continue
      if (best === null || leads(like, k.line_at.getTime(), c, best)) best = c
    }
    return best
  }
  /**
   * The memory's guess with what Pavel chose on another line of its text where the memory found
   * nothing (MATCH-14.12, MATCH-14.13): never over a guess of its own (a rule, the examples, the
   * payment it refunds, a merchant's default category, a rule giving no merchant), no merchant
   * where he ticked "Create merchant", and on a line with a kept edit of its own only the fields
   * the edit kept as followed (`KeptEdit.follows`, MATCH-14.17). A vote for none (earlier lines
   * that went in with no category, MATCH-08.5) counts as nothing found here: a choice in this
   * review is followed over it, and with none to follow the vote stands (the coordinator's call of
   * 2026-12-15 on MTKR-291).
   */
  const withStagedChoice = (ref: string, k: KeyedLine, line: ParsedLine, g: Guess): Guess => {
    const own = choiceOf(ref)
    const edit = own?.edit
    const follows = edit?.follows
    if (edit !== undefined && follows === undefined) return g
    let out = g
    const noneFound = g.category === null || g.category.value === null
    if (edit === undefined ? noneFound : follows!.category !== undefined) {
      const c = followedChoice(ref, k, line, 'category')
      if (c !== null) out = { ...out, category: { value: c.category!, source: c.source } }
      else if (edit !== undefined) out = { ...out, category: null }
    }
    const mayFollow =
      edit === undefined
        ? g.merchant.value === null && g.merchant.source.kind !== 'rule' && !own?.create_merchant
        : follows!.merchant !== undefined
    if (mayFollow) {
      const c = followedChoice(ref, k, line, 'merchant')
      if (c !== null)
        out = { ...out, merchant: { value: c.merchant, source: c.source }, new_merchant: null }
      else if (edit !== undefined) out = { ...out, merchant: { value: null, source: NO_SOURCE } }
    }
    return out
  }

  const guesses = new Map<string, Guess>()
  const guessOf = (ref: string): Guess => {
    const known = guesses.get(ref)
    if (known) return known
    const k = keyOf(ref)
    const line = lineOf(ref)
    const file = stagedByRef.get(ref)!.file
    const g = guessLine(
      {
        ref,
        source: line.source,
        account_id: k.account_id,
        kind: line.kind,
        amount: accountSide(line),
        text: line.text,
        text_match: k.text_match,
        at: k.line_at,
        reference: line.pdf?.reference ?? null,
      },
      memory,
    )
    const ev = evidenceOf(ref)
    const guess: Guess = {
      ...g,
      other_account: ev
        ? { value: ev.account_id, source: { kind: 'identifier', rule_id: ev.rule_id } }
        : g.other_account,
      zone: zoneFor(k.line_at, {
        rows: s.around,
        journeys: s.journeys,
        statementZone: file.zone,
        zoneAt: s.zoneAt,
        tolerances: DEFAULT_TOLERANCES,
      }),
    }
    guesses.set(ref, guess)
    return guess
  }
  /**
   * The guess a line's own transaction is planned by (`planOne`): the memory's, with what Pavel
   * chose on another line of its text where the memory found nothing (`withStagedChoice`). Only
   * there: matching, an add's patch onto his row and a pair's category read the memory's alone
   * (`guessOf`), so a choice on one line never moves another line to a row of his.
   */
  const followedGuesses = new Map<string, Guess>()
  const followedGuessOf = (ref: string): Guess => {
    const known = followedGuesses.get(ref)
    if (known) return known
    const remembered = guessOf(ref)
    const guess = withStagedChoice(ref, keyOf(ref), lineOf(ref), remembered)
    followedGuesses.set(ref, guess)
    return guess
  }
  const planContext = (guess: Guess): PlanContext => ({
    fee: answers.fee,
    tax: answers.tax,
    cash: answers.cash,
    zone: guess.zone.value,
    rateOn: s.rateOn,
    currencyOf,
  })
  /**
   * A line's own transaction. `plain`: never a transfer, though the line names another account of
   * Pavel's ("Two separate transactions" where a transfer of his fits it, call 343).
   */
  const planOne = (
    ref: string,
    line = lineOf(ref),
    plain = false,
  ): { planned: Planned; guess: Guess } => {
    const named = followedGuessOf(ref)
    const guess: Guess =
      plain && named.other_account.value !== null
        ? { ...named, other_account: { value: null, source: NO_SOURCE } }
        : named
    const unit = {
      kind: 'single' as const,
      line,
      account_id: keyOf(ref).account_id,
      at: keyOf(ref).line_at,
      timed: hasTimeOfDay(line, keyOf(ref).line_at),
    }
    return { planned: planTransaction(unit, guess, planContext(guess)), guess }
  }

  // ---- a create proposal: the plan, Pavel's kept edit ----
  interface Created {
    proposal: Proposal | null
    missing: Missing[]
    input: TransactionCreateInput | null
    edited: boolean
  }
  /**
   * The parts and the fee and interest-fee parts a kept edit leaves waiting on their question
   * (MTKR-312, STAGE-08.17), or why the line must be opened again. An edit with no category of its
   * own (its parts all have none) whose dialog did not show a fee part the plan has
   * (`KeptEdit.fee_slots`) made no choice about it: such fee parts wait as planned beside one part
   * with no category of what they leave of the edit's totals, unless they do not fit the edit's
   * currencies (`fee_fit`; `fee_part` for an edit kept before); a line that is all fee (a Charge)
   * has its one fee part take the edit's amounts, whatever their currencies. A fee part the dialog
   * showed and Pavel took into another part stays there: the line goes in as he kept it.
   * Otherwise the edit's own waiting parts wait, and its other parts are Pavel's, never changed. A fee part of the plan whose slot the dialog did not show
   * (`KeptEdit.fee_slots`; none for an edit kept before) must be among the edit's parts, in a
   * category, with its amounts, as an older edit kept it once its question was answered; else the
   * line waits to be opened again (`fee_part`).
   */
  const feesOfEdit = (
    edit: KeptEdit,
    kept: { input: TransactionCreateInput; waiting: WaitingPart[] },
    planned: Planned,
  ): {
    categories: CategoryPart[]
    waiting: WaitingPart[]
    reopen: 'fee_part' | 'fee_fit' | null
  } => {
    const own: WaitingPart[] = [...(edit.waiting ?? []), ...kept.waiting]
    const input = kept.input
    const parts = input.categories
    const shown = new Set<FeeSlot>(edit.fee_slots ?? [])
    if (own.length === 0 && edit.input.categories.every((c) => c.category_id === null)) {
      if (planned.fees.length === 0) return { categories: parts, waiting: [], reopen: null }
      // A line that is all fee (a Charge): its one fee part takes the amounts the edit kept.
      const plan = planned.input
      const only = planned.fees.length === 1 ? planned.fees[0]! : null
      if (
        plan !== null &&
        only !== null &&
        sameMoney(plan.amount__from, only.from) &&
        sameMoney(plan.amount__to, only.to)
      )
        return {
          categories: [],
          waiting: [{ slot: only.slot, from: input.amount__from, to: input.amount__to }],
          reopen: null,
        }
      // A fee part the dialog showed and Pavel removed is in his part now (STAGE-08.17).
      const unshown = planned.fees.filter((p) => !shown.has(p.slot))
      if (unshown.length === 0) return { categories: parts, waiting: [], reopen: null }
      const fits = unshown.every(
        (p) =>
          p.from.currency === input.amount__from.currency &&
          p.to.currency === input.amount__to.currency,
      )
      if (!fits)
        return {
          categories: parts,
          waiting: [],
          reopen: edit.fee_slots === undefined ? 'fee_part' : 'fee_fit',
        }
      const rest = (side: 'from' | 'to'): MoneyAmount => {
        const total = side === 'from' ? input.amount__from : input.amount__to
        return minus(total, sumMoney(unshown.map((p) => p[side]), total.currency))
      }
      const main: CategoryPart = {
        category_id: null,
        amount__from: rest('from'),
        amount__to: rest('to'),
      }
      const none = main.amount__from.value === 0 && main.amount__to.value === 0
      return { categories: none ? [] : [main], waiting: unshown, reopen: null }
    }
    for (const p of planned.fees) {
      if (shown.has(p.slot) || own.some((o) => o.slot === p.slot)) continue
      const held = parts.some(
        (c) =>
          c.category_id !== null &&
          sameMoney(c.amount__from, p.from) &&
          sameMoney(c.amount__to, p.to),
      )
      if (!held) return { categories: parts, waiting: [], reopen: 'fee_part' }
    }
    return { categories: parts, waiting: own, reopen: null }
  }
  /**
   * The parts in `waiting` whose fee question is answered, in the answer's category; the rest go
   * on waiting (MTKR-312).
   */
  const answeredOf = (
    waiting: readonly WaitingPart[],
  ): { parts: CategoryPart[]; waiting: WaitingPart[] } => {
    const parts: CategoryPart[] = []
    const still: WaitingPart[] = []
    for (const p of waiting) {
      const id = p.slot === 'fee' ? answers.fee : answers.tax
      if (id === null) still.push(p)
      else parts.push({ category_id: id, amount__from: p.from, amount__to: p.to })
    }
    return { parts, waiting: still }
  }
  /** The fee's and the tax's categories as answered: never a main category of an edit. */
  const feeAndTax = (): Set<string> =>
    new Set([answers.fee, answers.tax].filter((x): x is ShortId => x !== null))
  /**
   * The plan's parts with its main part in `main`, at the plan's amounts (what its fee parts
   * leave of its totals), beside its fee parts: answered ones in their answer, the rest waiting.
   * Null for a plan with no transaction.
   */
  const withMainOf = (
    planned: Planned,
    main: ShortId,
  ): { categories: CategoryPart[]; waiting: WaitingPart[] } | null => {
    const plan = planned.input
    if (plan === null) return null
    const rest = (side: 'from' | 'to'): MoneyAmount => {
      const total = side === 'from' ? plan.amount__from : plan.amount__to
      const fees = planned.fees.map((p) => p[side])
      return fees.length === 0 ? total : minus(total, sumMoney(fees, total.currency))
    }
    const part = { category_id: main, amount__from: rest('from'), amount__to: rest('to') }
    const none = part.amount__from.value === 0 && part.amount__to.value === 0
    const answered = answeredOf(planned.fees)
    return {
      categories: mergeParts([...(none ? [] : [part]), ...answered.parts]),
      waiting: answered.waiting,
    }
  }
  /**
   * `revive`: the line's own deleted transaction comes back on its id. A proposal is made while the
   * line lacks nothing but categories (`CATEGORY_MISSING`), so its transaction shows; it goes in
   * only once nothing is missing (`importable`).
   */
  const createFrom = (
    id: UUID,
    planned: Planned,
    guess: Guess,
    choice: LineChoice | null,
    o: { revive?: boolean } = {},
  ): Created => {
    let input = planned.input
    let missing: Missing[] = [...planned.missing]
    let waiting = planned.waiting
    const edited = choice?.edit !== undefined
    if (choice?.edit) {
      // What the edit kept as followed takes what the line follows now (MATCH-14.17): a category
      // none gives any more is one the line lacks; a merchant, the plan's (the guess followed now).
      const f = choice.edit.follows
      const now = guess.category?.source.kind === 'staged_choice' ? guess.category.value : null
      const follow = (id: ShortId): ShortId | null => {
        if (f?.category !== undefined && id === f.category) return now === null ? null : resolve(now)
        if (f?.merchant !== undefined && id === f.merchant) return null
        return resolve(id)
      }
      const kept = applyEdit(
        planned.input,
        choice.edit.input,
        f === undefined ? resolve : follow,
        planned.fees,
      )
      input = kept.input
      const fees = feesOfEdit(choice.edit, kept, planned)
      if (fees.reopen !== null) {
        // The edit's parts cannot be told from a choice that left the fee out (MTKR-312): the
        // line shows the plan's parts under the edit's other fields, and waits to be opened again.
        // Its main category is never in doubt: the plan's main part takes it (STAGE-08.18).
        const main = mainCategoryOf(choice.edit.input, feeAndTax())
        const mainId = main === null ? null : (f === undefined ? resolve : follow)(main)
        const shaped = mainId === null ? null : withMainOf(planned, mainId)
        input = { ...input, categories: shaped?.categories ?? planned.input?.categories ?? [] }
        waiting = shaped?.waiting ?? planned.waiting
        missing = [...missingOf(input, waiting), fees.reopen]
      } else {
        // A fee part waiting on its question takes the answer once given (STAGE-08.17).
        const answered = answeredOf(fees.waiting)
        input = { ...input, categories: mergeParts([...fees.categories, ...answered.parts]) }
        waiting = answered.waiting
        missing = missingOf(input, waiting)
      }
    } else if (
      input !== null &&
      choice?.create_merchant &&
      guess.new_merchant !== null &&
      (input.merchant_id ?? null) === null
    ) {
      input = { ...input, merchant_id: namedTag('merchant', guess.new_merchant) }
    }
    const blocked = missing.some((m) => !CATEGORY_MISSING.has(m))
    const proposed = input !== null && !blocked ? input : null
    // For the dialog: the fee parts that wait, kept out of the input, and the plan's fee slots.
    const feeSlots = [...new Set(planned.fees.map((p) => p.slot))]
    const fees: CreateFees = {
      ...(waiting.length > 0 ? { waiting: [...waiting] } : {}),
      ...(feeSlots.length > 0 ? { fee_slots: feeSlots } : {}),
    }
    const action: 'create' | 'revive' = o.revive ? 'revive' : 'create'
    return {
      proposal: proposed === null ? null : ({ action, id, input: proposed, ...fees } as Proposal),
      missing,
      input: proposed ?? input,
      edited,
    }
  }

  // ---- the fee in a part of its own, on a row of Pavel's (design §9.3) ----
  /** The fee part a recorded line wrote, while the row still holds it as written (`heldFeePart`). */
  const writtenFeeOf = (row: ImportLine, t: Transaction, line: ParsedLine): ShortId | null =>
    heldFeePart(writtenOf(row), t, line, resolve)
  /** A fee part the recorded line wrote that the row no longer holds as written: Pavel's now. */
  const feeMovedOn = (row: ImportLine, t: Transaction, line: ParsedLine): boolean =>
    writtenOf(row).fee_part !== undefined && writtenFeeOf(row, t, line) === null
  /**
   * A patch onto a row of Pavel's that may put the line's fee into a part of its own. On a row that
   * exists nothing stands in for the fee: with the fee category not answered, a line whose fee
   * needs a part of its own lacks `fee_category`, and the line is locked until it is answered, so
   * neither a tick nor Import all as is takes it (`importable`). Pavel's typing what left the
   * account into a category still wants the fee sorted out (design §9.3); no row is an exception
   * (MTKR-291). `slot`: the question the fee waits on (`lineFeeSlot`), `tax` for an interest line's
   * tax withheld, which takes the tax category and lacks `tax_category` (MTKR-317).
   */
  const withFeePart = <T extends TransactionUpdateInput | null>(
    make: (fee: ShortId | null) => T,
    slot: FeeSlot = 'fee',
  ): { patch: T; missing: Missing[] } => {
    const answer = slot === 'tax' ? answers.tax : feeCategory
    if (answer !== null) return { patch: make(answer), missing: [] }
    const patch = make(null)
    const probe = make(FEE_PROBE)
    const ownPart = probe?.categories?.some((c) => c.category_id === FEE_PROBE) ?? false
    return { patch, missing: ownPart ? [slot === 'tax' ? 'tax_category' : 'fee_category'] : [] }
  }

  /**
   * Why a line of money in waits on a transfer whose far side is smaller than its fee (MATCH-07.13,
   * MATCH-07.14): what that side holds against the fee, then what Pavel can do (`then`).
   */
  const farShortWords = (after: Transaction, line: ParsedLine, then: string): string =>
    ` Your transfer's other side holds ${money(after.amount__from)}, less than the bank's fee of ${money(feeOf(line))}, which cannot come out of it: ${then}`

  // ---- rows given to a line, one line per row ----
  const takenRows = new Map<string, Map<string, string>>() // account → row → the ref it went to
  const holderOf = (account: ShortId, id: string) => takenRows.get(account)?.get(id) ?? null
  const take = (account: ShortId, id: string, ref: string) => {
    const m = takenRows.get(account) ?? new Map<string, string>()
    m.set(id, ref)
    takenRows.set(account, m)
  }
  const claimedBy = (account: ShortId, id: string) =>
    s.claimed.get(account)?.has(id as UUID) ?? false
  /**
   * The pending rows' transactions taken by their completing (or reverted) lines, by the pending
   * row's account (`<account>|<transaction>`), the side the completion writes: a line naming no
   * pocket may complete a pending row on another pocket account it is looked up under (MATCH-12.17,
   * MTKR-362). A transaction taken so is held only on that account: on a transfer the other
   * account's own line may still add to its side (2026-12-01, R1 fix round 1), or complete its own
   * pending row there (MATCH-12.15).
   */
  const takenPending = new Map<string, { id: string; ref: string; account: ShortId }>()
  const takePending = (pending: ImportLine, ref: string) =>
    takenPending.set(`${pending.account_id}|${pending.transaction_id}`, {
      id: pending.transaction_id!,
      ref,
      account: pending.account_id,
    })
  /** The line that takes the pending row's transaction `id` on `account`, if any. */
  const pendingTakerOn = (account: ShortId, id: string) => takenPending.get(`${account}|${id}`)?.ref
  /**
   * Whether a line takes the pending row's transaction `id` on `account`. Since the hold is on the
   * pending row's own account, whose record claims the transaction there, this repeats `claimedBy`
   * over the snapshot's claims (MTKR-362); it stays as the hold the review itself makes.
   */
  const pendingTakenOn = (account: ShortId, id: string) => pendingTakerOn(account, id) !== undefined
  /**
   * The line `ref` as a line of `row`'s account (`keyedOn`): the pending row it completes or
   * reverts, or the row it was recorded as, which a line naming no pocket may find on another
   * account (`lookUp`). Its account and key on the review line, so it is shown, held and recorded
   * on that account (MATCH-12.17, MATCH-12.18). A line of the review keyed there with the same key
   * and occurrence keeps that id: the line stays keyed under its own account then, so two lines
   * never share one record.
   */
  let keyedIds: Set<string> | null = null
  const onRowOf = (ref: string, row: ImportLine) => {
    const own = keyOf(ref)
    const key = keyedOn(own, row.account_id)
    if (key === own) return { account_id: own.account_id, key: own }
    keyedIds ??= new Set([...keys.keyed.values()].map((o) => o.id))
    return keyedIds.has(key.id)
      ? { account_id: own.account_id, key: own }
      : { account_id: key.account_id, key }
  }
  /**
   * A line of the far account recorded on the transaction (live, on the side opposite `account`):
   * it holds its own bank line, so it bounds that side (2026-12-01, R1 fix round 1).
   */
  const farLineOn = (t: Transaction, account: ShortId): boolean => {
    if (!isTransfer(t)) return false
    const far = t.account_id__from === account ? t.account_id__to : t.account_id__from
    return s.recorded.some(
      (r) => r.deleted_at_utc === null && r.transaction_id === t.id && r.account_id === far,
    )
  }
  /**
   * The category of the fee part the far account's recorded line wrote on the transaction, while it
   * holds that part as written; null when there is none, so a fee part there is Pavel's own, which
   * follows the bank's fee (MATCH-06.16).
   */
  const farFeeOn = (t: Transaction, account: ShortId): ShortId | null => {
    if (!isTransfer(t)) return null
    const far = t.account_id__from === account ? t.account_id__to : t.account_id__from
    for (const r of s.recorded) {
      if (r.deleted_at_utc !== null || r.transaction_id !== t.id || r.account_id !== far) continue
      const part = writtenOf(r).fee_part
      const id = part === undefined ? null : resolve(part.category_id)
      const now = id === null ? undefined : t.categories.find((c) => c.category_id === id)
      if (
        part !== undefined &&
        now !== undefined &&
        sameMoney(now.amount__from, part.amount__from) &&
        sameMoney(now.amount__to, part.amount__to)
      ) {
        return id
      }
    }
    return null
  }
  /**
   * A transfer patch made as if no line of the far account were in this Import, and the one made
   * as if one were (`farBound`): when a line of the far account the Import takes writes that
   * transfer too, the bounded one is the line's (`boundByFar`, below).
   */
  const bounded = new Map<string, TransactionUpdateInput | null>()
  /**
   * How each single line that adds to a row of Pavel's, or completes its pending row there, would
   * write that row as other lines leave it: the sides of one transfer one Import joins preview what
   * they write together (`joinedPreviews`).
   */
  const readd = new Map<string, (row: Transaction) => TransactionUpdateInput>()

  const out: { order: number; line: ReviewLine }[] = []
  const orderOf = (ref: string) => stagedByRef.get(ref)?.order ?? Number.MAX_SAFE_INTEGER
  const mergedOf = (refs: readonly string[]) => refs.flatMap((r) => shownHere.get(r) ?? [])
  const make = (ref: string, o: Partial<ReviewLine> & Pick<ReviewLine, 'group'>): ReviewLine => {
    const k = keys.keyed.get(ref) ?? null
    const refs = o.refs ?? [ref]
    return {
      ref,
      reason: null,
      missing: [],
      highlight: false,
      why: '',
      default_text: null,
      choices: [],
      preselected: null,
      candidates: [],
      locked: false,
      ticked: false,
      bridged: false,
      account_id: k?.account_id ?? null,
      key: k,
      proposal: null,
      preview: null,
      guess: null,
      recorded: null,
      transaction_deleted: false,
      ...o,
      refs,
      merged: mergedOf(refs),
    }
  }
  /** Ticks: offered groups and decisions are ticked unless Pavel unticked them; the rest only when he ticked them. */
  const push = (line: ReviewLine, decided = false) => {
    const choice = choiceOf(line.ref)
    let ticked: boolean
    if (line.locked || line.group === 'dropped') ticked = false
    else if (choice?.ticked !== undefined) ticked = choice.ticked
    else ticked = decided || AS_IS.has(line.group)
    out.push({ order: orderOf(line.ref), line: { ...line, ticked } })
  }

  // ---- the pick list and the choices every line is offered ----
  const pickChoices = (ref: string, account: ShortId | null): Decision[] => {
    if (account === null) return []
    const line = lines.get(ref)
    const pickable = s.pickable.get(ref) ?? []
    if (!indexed)
      return pickable
        .filter((t) => t.deleted_at_utc === null && !claimedBy(account, t.id))
        .filter((t) => line === undefined || onLineSide(t, line, account))
        .filter((t) => (holderOf(account, t.id) ?? ref) === ref)
        .map((t): Decision => ({ kind: 'pick', transaction_id: t.id }))
    if (pickable.length === 0) return []
    // What each row is checked against is worked out once, not per row (MTKR-356): the account's
    // claims and holds, and the side the line is on.
    const claims = s.claimed.get(account)
    const holds = takenRows.get(account)
    const side = line === undefined ? null : sideOf(line)
    const picks: Decision[] = []
    for (const t of pickable) {
      if (t.deleted_at_utc !== null || claims?.has(t.id as UUID)) continue
      if (side !== null && !onSide(t, side, account)) continue
      if ((holds?.get(t.id) ?? ref) !== ref) continue
      picks.push({ kind: 'pick', transaction_id: t.id })
    }
    return picks
  }
  const candidateChoices = (ref: string, account: ShortId, candidates: readonly Candidate[]) => {
    const free = candidates.filter((c) => (holderOf(account, c.transaction.id) ?? ref) === ref)
    const add: Decision[] = free.map((c) =>
      isTransfer(c.transaction)
        ? { kind: 'link_transfer', transaction_id: c.transaction.id }
        : { kind: 'add', transaction_id: c.transaction.id, use_bank_amount: false },
    )
    const bank: Decision[] = free
      .filter((c) => !c.exact_amount && !isTransfer(c.transaction))
      .map((c) => ({ kind: 'add', transaction_id: c.transaction.id, use_bank_amount: true }))
    return { free, add, bank }
  }
  /**
   * Ignore is offered on a line naming no pocket only when its file answered a pocket it is
   * recorded under (the first by id, Task 18); a line with no account at all cannot be recorded.
   */
  const canIgnore = (ref: string) => {
    const fate = keys.fates.get(ref)
    if (fate?.kind === 'no_pocket') return fate.pockets.length > 0
    return fate?.kind !== 'no_account'
  }
  const accountChoices = (ref: string): Decision[] => {
    const x = stagedByRef.get(ref)!
    const fate = keys.fates.get(ref)
    const pockets = fate?.kind === 'no_pocket' ? fate.pockets : []
    const others = s.accounts
      .filter(
        (a) =>
          a.deleted_at_utc === null &&
          a.archived_at_utc === null &&
          a.balance.currency === x.line.currency &&
          !pockets.includes(a.id),
      )
      .map((a) => a.id)
    return [
      ...pockets.map((id): Decision => ({ kind: 'pocket', account_id: id })),
      ...others.map((id): Decision => ({ kind: 'account', account_id: id })),
    ]
  }
  const choicesOf = (
    ref: string,
    account: ShortId | null,
    o: {
      candidates?: readonly Candidate[]
      separate?: boolean
      /**
       * The line's own transaction is a transfer (a pair, a line naming another account): where a
       * transfer of Pavel's is among the candidates, "A new transfer, not my row" comes before
       * "Two separate transactions", which then makes an expense and an income (call 343).
       */
      newTransfer?: boolean
      lone?: UUID | null
      pending?: Decision[]
      keep?: Decision[]
      ignore?: boolean
    },
  ): Decision[] => {
    const c = account === null ? null : candidateChoices(ref, account, o.candidates ?? [])
    const newTransfer =
      o.separate === true &&
      o.newTransfer === true &&
      (o.candidates ?? []).some((x) => isTransfer(x.transaction))
    return [
      ...(c?.add ?? []),
      ...(c?.bank ?? []),
      ...(newTransfer ? [{ kind: 'new_transfer' } as Decision] : []),
      ...(o.separate ? [{ kind: 'separate' } as Decision] : []),
      ...pickChoices(ref, account),
      ...(o.ignore !== false && canIgnore(ref) ? [{ kind: 'ignore' } as Decision] : []),
      ...(o.lone ? [{ kind: 'link_transfer', transaction_id: o.lone } as Decision] : []),
      ...(o.keep ?? []),
      ...(o.pending ?? []),
    ]
  }

  // ---------- 1. lines with no account, and lines left out ----------
  // What the table of lines holds for each line (`ReviewKeys.found`); a bridged lesser is told below.
  const lookedUp = new Map(keys.found)
  // Staged lines of one hold are one payment (design §9.4, 2026-12-01): a pending line shows as
  // the completed line of its hold not recorded yet (`ReviewKeys.held`), which carries the
  // proposal, and leaves with it; one whose completed line is recorded is recorded replaced by it
  // (`ReviewKeys.replacedBy`); one several completed lines may be waits until Pavel says which
  // (`ReviewKeys.maybeHeld`, `completed_by`).
  const sameCandidate = (c: HoldCandidate, d: Decision) =>
    d.kind === 'completed_by' &&
    ('ref' in d ? 'ref' in c && c.ref === d.ref : 'line' in c && c.line.id === d.line_id)
  const chosenCandidate = (ref: string): HoldCandidate | null => {
    const d = choiceOf(ref)?.decision
    return d === undefined
      ? null
      : ((keys.maybeHeld.get(ref) ?? []).find((c) => sameCandidate(c, d)) ?? null)
  }
  const heldBy = new Map<string, string>(keys.held)
  const replacedBy = new Map<string, ImportLine>(keys.replacedBy)
  for (const ref of keys.maybeHeld.keys()) {
    const c = chosenCandidate(ref)
    if (c === null) continue
    if ('ref' in c) heldBy.set(ref, c.ref)
    else replacedBy.set(ref, c.line)
  }
  // The lines of one review that are one bank line (a CSV line and its PDF line) show as one,
  // the CSV's key and time with the PDF's extras, unless the CSV line was recorded already: the
  // PDF line then shows on its own and adds what it has to that row (design §7.2). A copy of a
  // line in a second file of the same source shows as that line. The lesser of a pending line
  // that shows as its completed line follows it there.
  const shownAs = new Map<string, string>([...keys.copies, ...heldBy])
  for (const [lesser, primary] of keys.bridged) {
    const r = lookedUp.get(primary)
    if (heldBy.has(primary)) shownAs.set(lesser, primary)
    else if (r?.kind === 'seen' || r?.kind === 'changed' || r?.kind === 'bridged') {
      const own = lookedUp.get(lesser)
      if (own === undefined || own.kind === 'new')
        lookedUp.set(lesser, { kind: 'bridged', row: r.row })
    } else shownAs.set(lesser, primary)
  }
  /** The line a staged line shows as, through a chain (a PDF pending line → its CSV pending line → the completed one). */
  const shownLine = (ref: string): string => {
    const seen = new Set<string>()
    let at = ref
    while (shownAs.has(at) && !seen.has(at)) {
      seen.add(at)
      at = shownAs.get(at)!
    }
    return at
  }
  const shownHere = new Map<string, string[]>()
  for (const from of shownAs.keys()) {
    const to = shownLine(from)
    shownHere.set(to, [...(shownHere.get(to) ?? []), from])
  }
  const lines = new Map<string, ParsedLine>()
  for (const ref of keys.keyed.keys()) {
    if (shownAs.has(ref)) continue
    // Only the line's own bridged lessers add to it; a pending line of its hold adds nothing.
    const lessers = (shownHere.get(ref) ?? []).filter((r) => keys.bridged.get(r) === ref)
    lines.set(
      ref,
      mergedLine(
        stagedByRef.get(ref)!.line,
        lessers.map((r) => stagedByRef.get(r)!.line),
      ),
    )
  }

  for (const x of keys.staged) {
    if (shownAs.has(x.ref)) continue
    const fate = keys.fates.get(x.ref)!
    const found = lookedUp.get(x.ref)
    const unassigned =
      fate.kind === 'no_account' ||
      (fate.kind === 'no_pocket' &&
        (found === undefined || !['seen', 'changed', 'bridged'].includes(found.kind)))
    if (fate.kind === 'zero') {
      push(make(x.ref, { group: 'dropped', why: '0.00: nothing moved.', account_id: null }))
    } else if (fate.kind === 'ignored_part') {
      push(make(x.ref, { group: 'seen', why: 'Ignored by your rule.', account_id: null }))
    } else if (
      unassigned &&
      fate.kind === 'no_pocket' &&
      fate.provisional !== null &&
      x.choice?.decision?.kind === 'ignore'
    ) {
      // Ignored by Pavel: recorded under the pocket account it is keyed under.
      push(
        make(x.ref, {
          group: 'seen',
          why: 'Ignored by you.',
          proposal: { action: 'ignore' },
          choices: [{ kind: 'ignore' }, ...accountChoices(x.ref)],
        }),
        true,
      )
    } else if (unassigned) {
      const noPocket = fate.kind === 'no_pocket'
      const names = noPocket ? fate.pockets.map(accountName).filter((n) => n !== '') : []
      push(
        make(x.ref, {
          group: 'waits',
          reason: noPocket ? 'no_pocket' : 'no_account',
          missing: ['account'],
          locked: true,
          account_id: null,
          key: null,
          why: noPocket
            ? `Names no pocket${names.length > 0 ? `: ${names.join(' or ')}?` : '.'}`
            : 'Which account is it?',
          choices: [
            ...pickChoices(x.ref, null),
            ...(canIgnore(x.ref) ? [{ kind: 'ignore' } as Decision] : []),
            ...accountChoices(x.ref),
          ],
        }),
      )
    }
  }

  // ---------- 2. what the table of lines already holds ----------
  /** A decision that sends a completing line elsewhere: a transaction of its own, a row of Pavel's, or ignored. */
  const elsewhere = (choice: LineChoice | null) => {
    const kind = choice?.decision?.kind
    return (
      kind === 'separate' ||
      kind === 'new_transfer' ||
      kind === 'ignore' ||
      kind === 'add' ||
      kind === 'pick' ||
      kind === 'link_transfer'
    )
  }
  /**
   * Whether Pavel's kept edit `edit` holds another amount on the line `ref`'s account than the
   * bank's line, and the words that say it: " (it holds −12.40 €)", or nothing.
   */
  const editHolds = (ref: string, edit: KeptEdit) => {
    const theirs = legOn(edit.input, keyOf(ref).account_id)
    const bank = accountSide(lineOf(ref))
    const differs = theirs.currency !== bank.currency || !sameNumber(theirs, bank)
    return { differs, holds: differs ? ` (it holds ${money(theirs)})` : '' }
  }
  const open: string[] = [] // lines no row of the table has, to pair, match or create
  const ambiguous: { ref: string; found: Extract<Recorded, { kind: 'pending_ambiguous' }> }[] = []
  /** A line seen before whose transaction is gone, or that was ignored: offered again by hand. */
  const importAgain = (
    ref: string,
    row: ImportLine,
    why: string,
    o: { bridged?: boolean; deleted: boolean; revive?: boolean },
  ) => {
    const choice = choiceOf(ref)
    const decided = choice?.decision?.kind === 'import_again'
    const { planned, guess } = planOne(ref)
    // The row's own deleted transaction comes back (revive); a completion of a deleted pending
    // row is a transaction of its own.
    const revive = o.deleted && o.revive !== false && row.transaction_id !== null
    const id = revive ? row.transaction_id! : importTransactionId([keyOf(ref)])
    const made = createFrom(id, planned, guess, plannedChoiceOf(ref), { revive })
    const again: Decision[] = [{ kind: 'import_again' }]
    // An edit of Pavel's this line takes over from a line it shows in place of (`inheritedEdit`,
    // STAGE-06.9): asked about before the line is imported again, never left unused silently.
    const inherited = inheritedEdit({ ref, refs: [ref], merged: mergedOf([ref]) }, choiceOf)
    if (inherited !== null && !tookBank(ref)) {
      const { differs, holds } = editHolds(ref, inherited.edit)
      push(
        make(ref, {
          group: 'waits',
          reason: 'pending_edited',
          locked: true,
          highlight: differs,
          recorded: row,
          transaction_deleted: o.deleted,
          why: `${why} You kept an edit of this line ${inherited.carried ? 'in a file you removed since' : 'in another file'}${holds}: keep your edit, or update it with the bank's line?`,
          choices: [
            { kind: 'update_pending', overwrite: false },
            { kind: 'update_pending', overwrite: true },
            ...again,
          ],
          guess,
        }),
      )
      return
    }
    if (decided) {
      // Imported again by Pavel: a new transaction like any, waiting for what it lacks.
      pushCreate(ref, made, guess, why, {
        decided: true,
        choices: again,
        extra: { recorded: row, transaction_deleted: o.deleted },
      })
      return
    }
    const asIgnored = o.bridged && !choice?.ticked
    push(
      make(ref, {
        group: 'seen',
        why,
        recorded: row,
        transaction_deleted: o.deleted,
        bridged: asIgnored === true,
        choices: again,
        guess,
        missing: made.missing,
        // A line whose earlier source was ignored is recorded ignored too, without a tick, so a
        // later export sees it; ticked, it is imported.
        proposal: asIgnored ? { action: 'ignore' } : made.proposal,
        preview: made.input && made.proposal ? created(id, made.input) : null,
      }),
    )
  }

  for (const [ref, found] of lookedUp) {
    if (shownAs.has(ref)) continue
    const fate = keys.fates.get(ref)!
    if (fate.kind === 'no_pocket' && !['seen', 'changed', 'bridged'].includes(found.kind)) continue
    const line = lineOf(ref)
    const choice = choiceOf(ref)
    const k = keyOf(ref)
    switch (found.kind) {
      case 'seen': {
        const row = found.row
        if (row.transaction_id === null)
          importAgain(ref, row, 'Ignored earlier.', { deleted: false })
        else if (!live(row.transaction_id)) {
          importAgain(ref, row, 'Seen before; its transaction was deleted.', { deleted: true })
        } else push(make(ref, { group: 'seen', why: 'Seen before.', recorded: row }))
        break
      }
      case 'changed': {
        const row = found.row
        if (row.transaction_id === null) {
          importAgain(ref, row, 'Ignored earlier.', { deleted: false })
          break
        }
        if (!live(row.transaction_id)) {
          importAgain(ref, row, 'Seen before; its transaction was deleted.', { deleted: true })
          break
        }
        const t = s.linked.get(row.transaction_id)!
        const written = writtenOf(row)
        const keep = choice?.decision?.kind === 'update_pending' && !choice.decision.overwrite
        // The question the fee waits on is the line's own: an interest line's tax withheld waits
        // on the tax category (MTKR-325).
        // `farFee` only while no far line of this Import is said to bound the transfer (MATCH-06.16).
        const changedFee = (farBound: boolean, farFee?: ShortId | null) =>
          withFeePart(
            (fee) =>
              feeChangePatch(
                line,
                t,
                written,
                fee,
                resolve,
                farBound,
                recordedFeeOf(row, line),
                farFee,
              ),
            lineFeeSlot(line),
          )
        const { patch, missing } =
          found.fields.includes('fee') && !keep
            ? changedFee(farLineOn(t, row.account_id), farFeeOn(t, row.account_id))
            : { patch: null, missing: [] as Missing[] }
        if (found.fields.includes('fee') && !keep) bounded.set(ref, changedFee(true).patch)
        const off = editedSince(
          { amount__from: written.amount__from, amount__to: written.amount__to },
          t,
          line,
          resolve,
        ).amount
        // A transfer whose far side is smaller than the new fee (MATCH-07.14): nothing splits and
        // the line waits, highlighted, until Pavel corrects that side or decides.
        const short =
          choice?.decision?.kind !== 'update_pending' &&
          patch !== null &&
          farBelowFee(line, patched(t, patch))
        const locked = missing.length > 0 || short
        const what = found.fields.map((f) => (f === 'fee' ? 'fee' : 'balance')).join(' and ')
        push(
          make(ref, {
            ...onRowOf(ref, row),
            group: 'waits',
            reason: off || short ? 'amount_differs' : 'changed',
            highlight: off || short,
            missing,
            locked,
            recorded: row,
            why:
              (off
                ? `Seen before; your row holds ${money(legOn(t, row.account_id))}, the bank's ${money(accountSide(line))}: more than the fee explains.`
                : `Seen before; the bank changed its ${what}.`) +
              (short
                ? farShortWords(patched(t, patch), line, 'correct that side, or decide.')
                : '') +
              lackingWords(missing),
            default_text: locked
              ? null
              : patch === null
                ? 'Default: records the line again; your row stays'
                : "Default: records the bank's new fee",
            choices: [
              { kind: 'update_pending', overwrite: true },
              { kind: 'update_pending', overwrite: false },
            ],
            preselected: { kind: 'update_pending', overwrite: true },
            proposal: { action: 'record', transaction_id: row.transaction_id, patch },
            preview: patched(t, patch),
          }),
          choice?.decision?.kind === 'update_pending',
        )
        break
      }
      case 'bridged': {
        const row = found.row
        if (row.transaction_id === null) {
          importAgain(ref, row, 'Ignored earlier, in another statement of this account.', {
            deleted: false,
            bridged: true,
          })
          break
        }
        if (!live(row.transaction_id)) {
          importAgain(
            ref,
            row,
            'Seen before in another statement of this account; its transaction was deleted.',
            { deleted: true },
          )
          break
        }
        const t = s.linked.get(row.transaction_id)!
        const patch = bridgePatch(line, k.line_at, row, t, feeCategory)
        push(
          make(ref, {
            group: 'seen',
            bridged: true,
            recorded: row,
            why: 'Seen before in another statement of this account.',
            default_text: 'Default: adds what this statement has to your row',
            proposal: { action: 'add', transaction_id: t.id, patch },
            preview: patched(t, patch),
          }),
        )
        break
      }
      case 'completes': {
        const pending = found.pending
        const tid = pending.transaction_id
        if (elsewhere(choice)) {
          open.push(ref) // Pavel chose another fate for it than completing its pending row.
          break
        }
        if (!live(tid)) {
          completeDeleted(ref, pending)
          break
        }
        takePending(pending, ref)
        completion(ref, pending, s.linked.get(tid)!)
        break
      }
      case 'pending_reverted': {
        const pending = found.pending
        const tid = pending.transaction_id
        if (!live(tid)) {
          push(
            make(ref, {
              group: 'dropped',
              why: "Reverted; your pending row's transaction is already deleted.",
              recorded: pending,
            }),
          )
          break
        }
        takePending(pending, ref)
        reverted(ref, pending, s.linked.get(tid)!, [tid])
        break
      }
      case 'pending_ambiguous':
        ambiguous.push({ ref, found })
        break
      case 'new':
        if (line.state === 'reverted') {
          push(make(ref, { group: 'dropped', why: 'Reverted at the bank.' }))
        } else if (replacedBy.has(ref) && !notReplaced(ref)) replacedLine(ref, replacedBy.get(ref)!)
        else if (keys.maybeHeld.has(ref) && !replacedBy.has(ref) && !ownPayment(ref))
          pendingCompleted(ref, keys.maybeHeld.get(ref)!)
        else open.push(ref) // also Pavel's "Two separate transactions" (`ownPayment`)
        break
    }
  }

  /**
   * Whether every completed line a pending line may be started near it, not at its second
   * (MATCH-12.14): only the moments speak for them, so it may be a payment of its own.
   */
  function onlyNear(ref: string): boolean {
    return (keys.maybeHeld.get(ref) ?? []).every((c) => startedNear(ref, c) !== null)
  }
  /** A pending line Pavel made a transaction of its own ("Two separate transactions", `onlyNear`). */
  function ownPayment(ref: string): boolean {
    return choiceOf(ref)?.decision?.kind === 'separate' && onlyNear(ref)
  }

  /**
   * The choices of a pending line several completed lines may be: each of them, "Two separate
   * transactions" where only the moments speak for them (`onlyNear`), and Ignore.
   */
  function completedByChoices(ref: string, candidates: readonly HoldCandidate[]): Decision[] {
    return [
      ...candidates.map(
        (c): Decision =>
          'ref' in c
            ? { kind: 'completed_by', ref: c.ref }
            : { kind: 'completed_by', line_id: c.line.id },
      ),
      ...(onlyNear(ref) ? [{ kind: 'separate' } as Decision] : []),
      { kind: 'ignore' },
    ]
  }

  /**
   * A pending line that one of several completed lines, staged or recorded, may complete (design
   * §9.4, 2026-12-01): one payment, so it is never imported by itself. It waits, locked, until
   * Pavel says which completed line it is (it then shows as that line's, or is recorded replaced
   * by it) or ignores it; where only the moments speak for them (`onlyNear`), he may also make it
   * a transaction of its own.
   */
  function pendingCompleted(ref: string, candidates: readonly HoldCandidate[]) {
    const choices = completedByChoices(ref, candidates)
    if (choiceOf(ref)?.decision?.kind === 'ignore') {
      push(
        make(ref, {
          group: 'seen',
          why: 'Ignored by you.',
          proposal: { action: 'ignore' },
          choices,
        }),
        true,
      )
      return
    }
    // One completed line started near it, not at its second (MATCH-12.14), is said so.
    const near = candidates.length === 1 ? startedNear(ref, candidates[0]!) : null
    push(
      make(ref, {
        group: 'waits',
        reason: 'pending_completed',
        locked: true,
        why:
          candidates.length > 1
            ? `Pending at the bank; ${candidates.length} completed lines may be it.`
            : near !== null
              ? `Pending at the bank; a completed line may be it: ${near}.`
              : 'Pending at the bank; a completed line may be it, but its text differs.',
        choices,
      }),
    )
  }

  /**
   * How the completed line `c` started from the staged pending line `ref` ("it started 28 s
   * later"), when both have a Started time and they differ; else null.
   */
  function startedNear(ref: string, c: HoldCandidate): string | null {
    if (lineOf(ref).started === null) return null
    const started = 'ref' in c ? lineOf(c.ref).started : recordedFieldsOf(c.line)?.started
    if (started === null || started === undefined) return null
    const at = 'ref' in c ? keyOf(c.ref).line_at : c.line.line_at_utc
    const from = keyOf(ref).line_at
    return at.getTime() === from.getTime() ? null : startedApart(at, from)
  }

  /**
   * Pavel stopped the pairing of a pending line with its one recorded completed line: "Two
   * separate transactions" (it is imported as a transaction of its own) or Ignore. Either sends it
   * on as an open line, decided.
   */
  function notReplaced(ref: string): boolean {
    const d = choiceOf(ref)?.decision
    return !keys.maybeHeld.has(ref) && (d?.kind === 'separate' || d?.kind === 'ignore')
  }

  /**
   * A pending line whose completed line is recorded (design §9.4, 2026-12-01): seen before through
   * it, it goes in with Import without a tick and is recorded replaced by it, so it never comes
   * back; with Pavel's `completed_by`, the line he named. Paired by the app, it offers "Two
   * separate transactions" and Ignore, so Pavel can stop a wrong pairing.
   */
  function replacedLine(ref: string, row: ImportLine) {
    const candidates = keys.maybeHeld.get(ref)
    // Pavel kept an edit of this line (its own, or one Remove file carried to it or to a line shown
    // as it: `inheritedEdit`), paired by the app with a completed line recorded since: recorded
    // replaced, the edit would go unused without a word (STAGE-06.9). It waits, locked, until he
    // says: "Update it" records it with its completed line, as a line with no edit is; "Two
    // separate transactions" keeps his edit as a second transaction beside the completed line's
    // row, which the question names.
    const answered = tookBank(ref)
    const edited =
      editOf(ref) !== undefined ||
      inheritedEdit({ ref, refs: [ref], merged: mergedOf([ref]) }, choiceOf) !== null
    if (candidates === undefined && edited && !answered) {
      const t = row.transaction_id === null ? undefined : s.linked.get(row.transaction_id)
      const yours =
        t === undefined
          ? ''
          : ` as your row ${money(legOn(t, keyOf(ref).account_id))} ${where(t, dayOfLine(ref))}`
      push(
        make(ref, {
          group: 'waits',
          reason: 'pending_edited',
          locked: true,
          recorded: row,
          why:
            row.transaction_id === null
              ? 'Pending at the bank; its completed line was ignored earlier, and you kept an edit of this line: record it ignored with its completed line (your edit is not used), or keep your edit as a transaction of its own (two separate transactions)?'
              : `Pending at the bank; its completed line was imported earlier${yours}, and you kept an edit of this line: update it with ${t === undefined ? 'the completed line' : 'that row'} (your edit is not used), or keep your edit as a second transaction beside ${t === undefined ? 'it' : 'that row'} (two separate transactions)?`,
          choices: [
            { kind: 'update_pending', overwrite: true },
            { kind: 'separate' },
            { kind: 'ignore' },
          ],
        }),
      )
      return
    }
    push(
      make(ref, {
        group: 'seen',
        bridged: true,
        recorded: row,
        why:
          row.transaction_id === null
            ? 'Pending at the bank; its completed line was ignored earlier.'
            : 'Pending at the bank; its completed line was imported earlier.',
        default_text: 'Default: records it with its completed line',
        choices: candidates
          ? completedByChoices(ref, candidates)
          : [{ kind: 'separate' }, { kind: 'ignore' }],
        proposal: { action: 'replace', transaction_id: row.transaction_id, line_id: row.id },
      }),
      candidates !== undefined || answered,
    )
  }

  function completeDeleted(ref: string, pending: ImportLine) {
    importAgain(ref, pending, 'Completes a pending row whose transaction was deleted.', {
      deleted: true,
      revive: false,
    })
  }

  /**
   * A completed line of a pending row (design §9.4): it completes it, or waits when Pavel edited
   * what it wrote. It writes the pending row's account's side, as that account's line
   * (`onRowOf`, MATCH-12.17).
   */
  function completion(ref: string, pending: ImportLine, t: Transaction, candidates: UUID[] = []) {
    const line = lineOf(ref)
    const account = pending.account_id
    const choice = choiceOf(ref)
    const decision = choice?.decision
    const e = editedSince(writtenOf(pending), t, line, resolve)
    const decided = decision?.kind === 'update_pending'
    // A fee part the pending line wrote that the row no longer holds as written: Pavel moved or
    // resized it, and which of his parts holds the fee now the app cannot tell. His row stays, the
    // bank's own fields filled; no update that would split the fee again is offered.
    const feeMoved =
      writtenOf(pending).fee_part !== undefined && writtenFeeOf(pending, t, line) === null
    const keepAmount = feeMoved || (decided && !decision.overwrite && e.amount)
    const writtenFee = writtenFeeOf(pending, t, line)
    // `farFee` only while no far line of this Import is said to bound the transfer (MATCH-06.16).
    const completed = (farBound: boolean, farFee?: ShortId | null) =>
      withFeePart(
        (fee) =>
          completePatch(
            line,
            t,
            fee,
            keepAmount,
            writtenFee,
            writtenOf(pending),
            farBound,
            recordedFeeOf(pending, line),
            farFee,
          ),
        lineFeeSlot(line),
      )
    const { patch, missing } = feeMoved
      ? { patch: completePatch(line, t, null, true), missing: [] as Missing[] }
      : completed(farLineOn(t, account), farFeeOn(t, account))
    if (!feeMoved) bounded.set(ref, completed(true).patch)
    // Over the transfer as the far account's line of this Import leaves it (MATCH-12.15,
    // MATCH-12.16).
    readd.set(ref, (row) =>
      keepAmount
        ? patch
        : withFeePart(
            (fee) => completionOver(line, row, t, pending, fee, resolve),
            lineFeeSlot(line),
          ).patch,
    )
    // A transfer whose far side is smaller than the line's fee (MATCH-07.14): nothing splits and
    // the line waits, highlighted, until Pavel corrects that side or decides.
    const short = !decided && !feeMoved && farBelowFee(line, patched(t, patch))
    const update: Decision = {
      kind: 'update_pending',
      overwrite: true,
      ...(candidates.length > 1 ? { transaction_id: t.id } : {}),
    }
    const keep: Decision = {
      kind: 'update_pending',
      overwrite: false,
      ...(candidates.length > 1 ? { transaction_id: t.id } : {}),
    }
    const edited = (e.edited || feeMoved) && !decided
    const lacking = missing.length > 0
    push(
      make(ref, {
        ...onRowOf(ref, pending),
        group: edited || lacking || short ? 'waits' : 'completes',
        reason: edited
          ? 'pending_edited'
          : lacking
            ? 'incomplete'
            : short
              ? 'amount_differs'
              : null,
        missing,
        locked: lacking || short,
        highlight: e.amount || short,
        recorded: pending,
        why:
          (feeMoved
            ? `Completed now at ${money(accountSide(line))}; you moved or changed the fee part, so your row stays as you have it.`
            : edited
              ? `Completed now at ${money(accountSide(line))}; you edited your row since${e.amount ? ` (it holds ${money(legOn(t, account))})` : ''}.`
              : `Completes your pending row of ${dayText(rowDay(t))}.`) +
          (short ? farShortWords(patched(t, patch), line, 'correct that side, or decide.') : '') +
          lackingWords(missing),
        default_text:
          lacking || short
            ? null
            : feeMoved
              ? "Default: keeps your row as you have it, with the bank's details"
              : edited
                ? "Default: updates your row with the bank's amount"
                : "Default: completes your pending row with the bank's amount",
        preselected: edited ? (feeMoved ? keep : update) : null,
        choices: choicesOf(ref, keyOf(ref).account_id, {
          separate: true,
          keep: feeMoved ? [keep] : [update, keep],
        }),
        candidates: [pendingCandidate(t, line)],
        guess: guessOf(ref),
        proposal: { action: 'complete', transaction_id: t.id, patch },
        preview: patched(t, patch),
      }),
      decided,
    )
  }

  /** A reverted line of a pending row: it proposes deleting the row's transaction, or "Keep it" (ignore). */
  function reverted(ref: string, pending: ImportLine, t: Transaction, candidates: UUID[]) {
    const choice = choiceOf(ref)
    const decision = choice?.decision
    const many = candidates.length > 1
    const del: Decision = { kind: 'delete_pending', ...(many ? { transaction_id: t.id } : {}) }
    if (decision?.kind === 'ignore') {
      push(
        make(ref, {
          ...onRowOf(ref, pending),
          group: 'seen',
          why: 'Ignored by you: your pending row stays.',
          recorded: pending,
          proposal: { action: 'ignore' },
          choices: [del, { kind: 'ignore' }],
        }),
        true,
      )
      return
    }
    const decided = decision?.kind === 'delete_pending'
    push(
      make(ref, {
        ...onRowOf(ref, pending),
        group: decided ? 'completes' : 'waits',
        reason: decided ? null : 'pending_reverted',
        recorded: pending,
        why: `Reverted at the bank: your pending row ${money(legOn(t, pending.account_id))} of ${dayText(rowDay(t))} is not a payment.`,
        default_text: 'Default: deletes your pending row',
        preselected: decided ? null : del,
        choices: [del, { kind: 'ignore' }],
        candidates: [pendingCandidate(t, lineOf(ref))],
        proposal: { action: 'delete', transaction_id: t.id },
        preview: t,
      }),
      decided,
    )
  }

  function pendingCandidate(t: Transaction, line: ParsedLine): Candidate {
    return {
      transaction: t,
      score: 0,
      gap_seconds: null,
      day_offset: 0,
      exact_amount: sameNumber(legOn(t, null), accountSide(line)),
      reasons: ['pending at an earlier import'],
    }
  }

  // ---------- 3. lines that may complete one of several pending rows ----------
  // Such a line is never a new transaction by itself (Task 11): it waits until Pavel says which
  // pending row it is, or that it is a transaction of its own. His decisions take their rows
  // first, in staging's order; then a row only one waiting line wants becomes that line's default,
  // and a row several want is no line's, so the order the lines are staged in changes nothing.
  type Ambiguous = (typeof ambiguous)[number]
  const optionsOf = ({ ref, found }: Ambiguous) =>
    found.pending.filter(
      (p) => live(p.transaction_id) && (pendingTakerOn(p.account_id, p.transaction_id) ?? ref) === ref,
    )
  const waitingAmbiguous: Ambiguous[] = []
  for (const item of [...ambiguous].sort((a, b) => orderOf(a.ref) - orderOf(b.ref))) {
    const { ref, found } = item
    const choice = choiceOf(ref)
    const decision = choice?.decision
    if (decision?.kind === 'ignore') {
      push(
        make(ref, {
          group: 'seen',
          why: 'Ignored by you.',
          proposal: { action: 'ignore' },
          choices: [{ kind: 'ignore' }],
        }),
        true,
      )
      continue
    }
    if (elsewhere(choice)) {
      open.push(ref) // a transaction of its own, or a row of Pavel's
      continue
    }
    if (decision?.kind === 'import_again' && !found.reverted) {
      // Imported again by Pavel, as a line seen before is: what it was found as stays on it.
      const { planned, guess } = planOne(ref)
      const made = createFrom(
        importTransactionId([keyOf(ref)]),
        planned,
        guess,
        plannedChoiceOf(ref),
      )
      const deleted = found.pending.every((p) => !live(p.transaction_id))
      pushCreate(ref, made, guess, 'Imported again, as you chose.', {
        decided: true,
        choices: [{ kind: 'import_again' }, ...choicesOf(ref, keyOf(ref).account_id, {})],
        extra: { recorded: found.pending[0] ?? null, transaction_deleted: deleted },
      })
      continue
    }
    const options = optionsOf(item)
    const named =
      decision && (decision.kind === 'update_pending' || decision.kind === 'delete_pending')
        ? options.find(
            (p) =>
              p.transaction_id ===
              (decision.transaction_id ?? (options.length === 1 ? p.transaction_id : null)),
          )
        : undefined
    if (named) {
      const ids = options.map((p) => p.transaction_id!)
      takePending(named, ref)
      const t = s.linked.get(named.transaction_id!)!
      if (found.reverted) reverted(ref, named, t, ids)
      else completion(ref, named, t, ids)
      continue
    }
    waitingAmbiguous.push(item)
  }
  // A transaction wanted on the pending row's account: on a transfer each account's line wants its
  // own side's pending row (MATCH-12.15), the pending row's account whatever the line is keyed
  // under (MATCH-12.17).
  const wantedKey = (p: ImportLine) => `${p.account_id}|${p.transaction_id}`
  const wanted = new Map<string, number>()
  for (const item of waitingAmbiguous) {
    for (const p of optionsOf(item)) {
      const key = wantedKey(p)
      wanted.set(key, (wanted.get(key) ?? 0) + 1)
    }
  }
  for (const item of waitingAmbiguous) {
    const { ref, found } = item
    const line = lineOf(ref)
    const options = optionsOf(item)
    if (options.length === 0) {
      const deleted = found.pending.every((p) => !live(p.transaction_id))
      if (found.reverted) {
        push(
          make(ref, {
            group: 'dropped',
            why: deleted
              ? "Reverted; your pending row's transaction is already deleted."
              : 'Reverted at the bank.',
          }),
        )
        continue
      }
      // Its pending rows were deleted (Pavel's, or a twin's undo) or went to other lines: it waits.
      push(
        make(ref, {
          group: 'waits',
          reason: 'ambiguous',
          locked: true,
          why: deleted
            ? 'Completes a pending row whose transaction was deleted.'
            : 'The pending rows it may complete went to other lines.',
          choices: deleted
            ? [{ kind: 'import_again' }, ...choicesOf(ref, keyOf(ref).account_id, {})]
            : choicesOf(ref, keyOf(ref).account_id, { separate: true }),
          guess: guessOf(ref),
          transaction_deleted: deleted,
          recorded: found.pending[0] ?? null,
        }),
      )
      continue
    }
    // A row other waiting lines want too is no line's default.
    const sole = options.length === 1 && wanted.get(wantedKey(options[0]!)) === 1
    const one = sole ? options[0]! : null
    if (one) takePending(one, ref)
    const t = one ? s.linked.get(one.transaction_id!)! : null
    // A pending row whose fee part Pavel moved is completed keeping his row (`completion`).
    const pendingChoices: Decision[] = options.map((p) =>
      found.reverted
        ? { kind: 'delete_pending', transaction_id: p.transaction_id! }
        : {
            kind: 'update_pending',
            overwrite: !feeMovedOn(p, s.linked.get(p.transaction_id!)!, line),
            transaction_id: p.transaction_id!,
          },
    )
    const completed =
      t && !found.reverted
        ? feeMovedOn(one!, t, line)
          ? { patch: completePatch(line, t, null, true), missing: [] as Missing[] }
          : withFeePart(
              (fee) =>
                completePatch(
                  line,
                  t,
                  fee,
                  false,
                  writtenFeeOf(one!, t, line),
                  writtenOf(one!),
                  farLineOn(t, one!.account_id),
                  recordedFeeOf(one!, line),
                  farFeeOn(t, one!.account_id),
                ),
              lineFeeSlot(line),
            )
        : null
    if (t && !found.reverted && !feeMovedOn(one!, t, line)) {
      bounded.set(
        ref,
        withFeePart(
          (fee) =>
            completePatch(
              line,
              t,
              fee,
              false,
              writtenFeeOf(one!, t, line),
              writtenOf(one!),
              true,
              recordedFeeOf(one!, line),
            ),
          lineFeeSlot(line),
        ).patch,
      )
    }
    const patch = completed?.patch ?? null
    // Over the transfer as the far account's line of this Import leaves it (MATCH-12.15,
    // MATCH-12.16).
    if (t && !found.reverted)
      readd.set(ref, (row) =>
        feeMovedOn(one!, t, line)
          ? (patch ?? {})
          : withFeePart(
              (fee) => completionOver(line, row, t, one!, fee, resolve),
              lineFeeSlot(line),
            ).patch,
      )
    // A transfer whose far side is smaller than the line's fee (MATCH-07.14): nothing splits and
    // the line waits, highlighted, until Pavel corrects that side or decides.
    const short =
      t !== null &&
      !found.reverted &&
      choiceOf(ref)?.decision?.kind !== 'update_pending' &&
      farBelowFee(line, patched(t, patch))
    const lacking = (completed?.missing.length ?? 0) > 0
    const contested = options.length === 1 && !sole
    const also = contested ? ', and another line may be it too' : ''
    // Found near its Started second (MATCH-12.14), it says how far apart the two started.
    const which =
      options.length > 1
        ? `${options.length} of your pending rows may be it`
        : found.reason === 'moment'
          ? `your pending row may be it: ${startedApart(options[0]!.line_at_utc, keyOf(ref).line_at)}${also}`
          : `your pending row of that day may be it${found.reverted || contested ? also : ', but its text differs'}`
    push(
      make(ref, {
        ...(one ? onRowOf(ref, one) : {}),
        group: 'waits',
        reason: 'ambiguous',
        missing: completed?.missing ?? [],
        recorded: one,
        locked: one === null || lacking || short,
        highlight: short,
        why:
          (found.reverted
            ? `Reverted at the bank; ${which}.`
            : `${which.charAt(0).toUpperCase()}${which.slice(1)}.`) +
          (short && t
            ? farShortWords(patched(t, patch), line, 'correct that side, or decide.')
            : ''),
        default_text: t
          ? found.reverted
            ? 'Default: deletes your pending row'
            : lacking || short
              ? null
              : feeMovedOn(one!, t, line)
                ? "Default: keeps your row as you have it, with the bank's details"
                : "Default: completes your pending row with the bank's amount"
          : null,
        candidates: options.map((p) => pendingCandidate(s.linked.get(p.transaction_id!)!, line)),
        preselected: one ? pendingChoices[0]! : null,
        choices: found.reverted
          ? [...pendingChoices, { kind: 'ignore' }]
          : choicesOf(ref, keyOf(ref).account_id, { separate: true, pending: pendingChoices }),
        guess: found.reverted ? null : guessOf(ref),
        proposal: t
          ? found.reverted
            ? { action: 'delete', transaction_id: t.id }
            : { action: 'complete', transaction_id: t.id, patch }
          : null,
        preview: t ? patched(t, patch) : null,
      }),
    )
  }

  // ---------- 4. new lines: combined, decided, paired, matched, lone legs, created ----------
  const decisionOf = (ref: string): Decision | null => choiceOf(ref)?.decision ?? null

  // Combined by Pavel (design §9.8): lines of one account sharing a `combine` group.
  const groups = new Map<string, string[]>()
  for (const ref of open) {
    const c = choiceOf(ref)?.combine
    if (c !== undefined) groups.set(c, [...(groups.get(c) ?? []), ref])
  }
  const combined: string[][] = []
  const inCombined = new Set<string>()
  for (const [head, members] of groups) {
    const first = members.includes(head)
      ? head
      : members.sort((a, b) => orderOf(a) - orderOf(b))[0]!
    const account = keyOf(first).account_id
    const same = members
      .filter(
        (r) => keyOf(r).account_id === account && lineOf(r).currency === lineOf(first).currency,
      )
      .sort((a, b) => (a === first ? -1 : b === first ? 1 : orderOf(a) - orderOf(b)))
    if (same.length < 2) continue
    combined.push(same)
    for (const r of same) inCombined.add(r)
  }

  // Pavel's decisions take their rows first, in staging's order; a second one on a row is refused.
  const refused = new Set<string>()
  const refusedWhy = new Map<string, string>() // the reason each refused decision is given (`ReviewHolds`)
  const decided = new Map<string, Decision>()
  const rowDecision = (d: Decision | null): d is Extract<Decision, { transaction_id: UUID }> =>
    d !== null && (d.kind === 'add' || d.kind === 'pick' || d.kind === 'link_transfer')
  const loneById = new Map(s.loneLegs.map((l) => [l.transaction.id as string, l]))
  const takenLegs = new Map<string, string>() // a lone leg's transaction → the ref it went to
  const heads = [...open.filter((r) => !inCombined.has(r)), ...combined.map((g) => g[0]!)].sort(
    (a, b) => orderOf(a) - orderOf(b),
  )
  for (const ref of heads) {
    const d = decisionOf(ref)
    if (d === null) continue
    if (!rowDecision(d)) {
      if (
        d.kind === 'ignore' ||
        d.kind === 'separate' ||
        d.kind === 'new_transfer' ||
        d.kind === 'import_again'
      )
        decided.set(ref, d)
      continue
    }
    const account = keyOf(ref).account_id
    const lone = loneById.get(d.transaction_id)
    const row = rows.get(d.transaction_id)
    let why: string | null
    if (d.kind === 'link_transfer' && lone) {
      why =
        lone.transaction.deleted_at_utc !== null
          ? ROW_GONE
          : takenLegs.has(lone.transaction.id)
            ? ROW_TAKEN
            : null
    } else if (row === undefined) why = ROW_GONE
    else if (!onLineSide(row, lineOf(ref), account)) why = rowOtherSide(lineOf(ref))
    else if (
      holderOf(account, row.id) !== null ||
      claimedBy(account, row.id) ||
      pendingTakenOn(account, row.id)
    )
      why = ROW_TAKEN
    else why = null
    if (why !== null) {
      refused.add(ref)
      refusedWhy.set(ref, why)
      continue
    }
    decided.set(ref, d)
    if (d.kind === 'link_transfer' && lone) takenLegs.set(lone.transaction.id, ref)
    else take(account, d.transaction_id, ref)
  }

  // Own transfers (Task 13) among the lines nothing else decided.
  function dayOfLine(ref: string): string {
    const l = lineOf(ref)
    return l.started !== null ? l.started.slice(0, 10) : (l.date ?? '')
  }
  const pairLineOf = (ref: string): PairLine => {
    const k = keyOf(ref)
    const l = lineOf(ref)
    return {
      ref,
      file_id: stagedByRef.get(ref)!.file.id,
      source: l.source,
      day: dayOfLine(ref),
      account_id: k.account_id,
      product: l.product,
      at: k.line_at,
      timed: l.started !== null && !isSyntheticTime(k.line_at),
      amount: accountSide(l),
      kind: l.kind,
      text: l.text,
      iban: l.pdf?.iban ?? null,
      id: k.id,
      pocket: l.pocket,
    }
  }
  // What matching (Task 14) reads of a line, and the rows it may not give: those decisions took.
  const matchLineOf = (ref: string): MatchLine => {
    const k = keyOf(ref)
    const l = lineOf(ref)
    const purchase = l.pdf?.purchase ?? null
    const timed = l.started !== null && !isSyntheticTime(k.line_at)
    const bookingDated =
      l.source === 'revolut-pdf' &&
      l.state === 'completed' &&
      l.pdf?.card !== null &&
      l.pdf?.card !== undefined
    return {
      ref,
      account_id: k.account_id,
      at: k.line_at,
      timed,
      booking_dated: bookingDated,
      day: dayOfLine(ref),
      amount: accountSide(l),
      fee: feeOf(l),
      purchase,
      kind: l.kind,
      merchant: guessOf(ref).merchant.value,
      city: l.pdf?.city ?? null,
      other_account: evidenceOf(ref)?.account_id ?? null,
      counterpart:
        l.kind === 'atm' ? (answers.cash[purchase?.currency ?? l.currency] ?? null) : null,
    }
  }
  const placeNames = placeNamesOf(s.tags)
  /** Rows a pair the import found lists for itself (below): no single line is given one. */
  const pairListed = new Set<string>()
  const context = (extraClaims: boolean): MatchContext => ({
    claimed: (account, id) =>
      claimedBy(account, id) ||
      (extraClaims && (holderOf(account, id) !== null || pairListed.has(id))) ||
      pendingTakenOn(account, id),
    placeNames,
    isOnline: (id) => s.details.get(id)?.is_online === true,
    tolerances: tolerancesFor,
    indexed,
  })
  /**
   * A transfer of Pavel's from the pair's out account to its in account that the pair may take on
   * its in side (its out side the head's decision took already): a row decision on a pair's head
   * naming one adds the pair to it (2026-12-01, R1).
   */
  const pairTakes = (pair: Pair, id: UUID): boolean => {
    const row = rows.get(id)
    const into = keyOf(pair.in).account_id
    return (
      row !== undefined &&
      row.account_id__from === keyOf(pair.out).account_id &&
      row.account_id__to === into &&
      (holderOf(into, id) ?? pair.out) === pair.out &&
      !claimedBy(into, id)
    )
  }
  /** Rows taken by other lines are out of a pair's reach; those its own head took are its own. */
  const pairContext = (pair: Pair): MatchContext => ({
    ...context(false),
    claimed: (account, id) =>
      claimedBy(account, id) ||
      (holderOf(account, id) ?? pair.out) !== pair.out ||
      pendingTakenOn(account, id),
  })
  /**
   * A pair's fit among Pavel's transfers, on its evidence (MATCH-10.8); the first look passes
   * `null`, so that a pair added to a row only on its evidence, beyond the add window, settles
   * with the pairs that look within `transferDays`, after those within the window took their rows.
   */
  const pairMatchOf = (
    pair: Pair,
    evidence: Pair['evidence'] | null = pair.evidence,
  ): MatchResult =>
    matchPair(
      matchLineOf(pair.out),
      matchLineOf(pair.in),
      s.transactions,
      pairContext(pair),
      evidence,
    )
  // A pair's lines that Pavel decided something for take part when it is the pair's own: ignored,
  // "A new transfer, not my row", "Two separate transactions" or one of his transfers on its head
  // (2026-12-01, R1). Any other decision keeps a line out of the pairs, as does "Two separate
  // transactions" on its head, which splits it (call 343): where no transfer of his fits, its head
  // leaves the pairs, and the other leg may pair again, as before; where one fits, both legs leave
  // and are each a transaction of their own, an expense and an income, his transfer untouched
  // (`splitLegs`). Without them the lines pair again.
  const towardPair = (r: string) => {
    const d = decided.get(r)
    if (
      d === undefined ||
      d.kind === 'ignore' ||
      d.kind === 'separate' ||
      d.kind === 'new_transfer'
    )
      return true
    const row = rowDecision(d) ? rows.get(d.transaction_id) : undefined
    return row !== undefined && isTransfer(row)
  }
  /** The legs of a pair split by "Two separate transactions" where a transfer of Pavel's fits it. */
  const splitLegs = new Set<string>()
  let pairable = open.filter((r) => !inCombined.has(r) && towardPair(r))
  let pairs: Pair[]
  for (;;) {
    pairs = pairTransfers(pairable.map(pairLineOf), rules, s.rateOn, tolerancesFor)
    const leave = new Set<string>()
    for (const pair of pairs) {
      const [dOut, dIn] = [decided.get(pair.out), decided.get(pair.in)]
      if (dOut?.kind === 'ignore' || dIn?.kind === 'ignore') continue
      if (dIn !== undefined) leave.add(pair.in)
      else if (dOut !== undefined && rowDecision(dOut) && !pairTakes(pair, dOut.transaction_id))
        leave.add(pair.out)
      else if (dOut?.kind === 'separate') {
        leave.add(pair.out)
        if (pairMatchOf(pair).kind !== 'none') {
          // The other leg follows its head's choice: never added to his transfer on its own.
          leave.add(pair.in)
          splitLegs.add(pair.out).add(pair.in)
          decided.set(pair.in, dOut)
        }
      }
    }
    if (leave.size === 0) break
    pairable = pairable.filter((r) => !leave.has(r))
  }
  const inPair = new Set(pairs.flatMap((p) => [p.out, p.in]))

  // Pairs and Pavel's transfers (design §8.5, 2026-12-01, R1): a pair is matched to his transfer
  // rows before it is proposed as new. A pair decided onto one of them takes its in side too. The
  // undecided pairs that fit a row in the window a single line is added to settle first; only then
  // do the others look within `transferDays`, at the rows those did not take. Each keeps the row it
  // is given (added to, or proposed while it waits) from every other line, and every row it lists
  // from the single lines. As in matching, a row two pairs may be, or one an earlier pair is still
  // choosing among, is no pair's default: those pairs wait, listing it.
  const pairFates = new Map<Pair, MatchResult>()
  for (const pair of pairs) {
    const d = decided.get(pair.out)
    if (d !== undefined && rowDecision(d))
      take(keyOf(pair.in).account_id, d.transaction_id, pair.out)
  }
  for (const pair of pairs) {
    if (decided.get(pair.out)?.kind !== 'ignore' && decided.get(pair.in)?.kind !== 'ignore') {
      pairFates.set(pair, pairMatchOf(pair, null))
    }
  }
  /** An undecided pair's rows: those it was found to fit. */
  const rowsOfPair = (pair: Pair): Candidate[] => {
    const m = pairFates.get(pair)
    return decided.has(pair.out) || m === undefined || m.kind === 'none' ? [] : m.candidates
  }
  /** `fallback`: the reason of a pair whose row was to be added to, once another wants it too. */
  const settlePairs = (
    these: readonly Pair[],
    fallback: Extract<MatchResult, { kind: 'wait' }>['reason'],
  ) => {
    const earlier = new Set(pairListed)
    const wantedBy = new Map<string, number>()
    for (const pair of these) {
      for (const c of rowsOfPair(pair))
        wantedBy.set(c.transaction.id, (wantedBy.get(c.transaction.id) ?? 0) + 1)
    }
    for (const pair of these) {
      const listed = rowsOfPair(pair)
      if (listed.length === 0) continue
      if (
        listed.some((c) => wantedBy.get(c.transaction.id)! > 1 || earlier.has(c.transaction.id))
      ) {
        const m = pairFates.get(pair)!
        const reason = m.kind === 'wait' ? m.reason : fallback
        pairFates.set(pair, { kind: 'wait', reason, candidates: listed, preselected: null })
      }
      for (const c of listed) pairListed.add(c.transaction.id)
      const given = givenRow(pairFates.get(pair)!)
      if (given !== null)
        for (const r of [pair.out, pair.in]) take(keyOf(r).account_id, given, pair.out)
    }
  }
  const near = (pair: Pair) => {
    const m = pairFates.get(pair)
    return m?.kind === 'wait' && m.reason === 'transfer_suggested'
  }
  settlePairs(
    pairs.filter((pair) => !near(pair)),
    'ambiguous',
  )
  const later = pairs.filter((pair) => near(pair) && !decided.has(pair.out))
  for (const pair of later) pairFates.set(pair, pairMatchOf(pair))
  settlePairs(later, 'transfer_suggested')

  const undecided = open.filter((r) => !inCombined.has(r) && !inPair.has(r) && !decided.has(r))
  const matched = matchLines(undecided.map(matchLineOf), s.transactions, context(true))
  const shown = matchLines(
    open.filter((r) => !inCombined.has(r) && !inPair.has(r) && decided.has(r)).map(matchLineOf),
    s.transactions,
    context(false),
  )
  // Rows the matching gave away are held for their lines.
  for (const ref of undecided) {
    const m = matched.get(ref)
    const id =
      m?.kind === 'add'
        ? m.candidate.transaction.id
        : m?.kind === 'wait' && m.preselected?.kind === 'add'
          ? m.preselected.transaction_id
          : null
    if (id !== null) take(keyOf(ref).account_id, id, ref)
  }
  // A line with no row of its own may be the other side of a lone first leg (Task 13).
  const settled = new Map<string, Settled>()
  for (const ref of undecided) {
    const m = matched.get(ref) ?? null
    let lone: LoneLeg | null = null
    if (m === null || m.kind === 'none') {
      const l = lineOf(ref)
      const legs = s.loneLegs.filter((leg) => !takenLegs.has(leg.transaction.id))
      lone = loneLegFor(pairLineOf(ref), legs, tolerancesFor(l.currency, l.currency), s.rateOn)
      if (lone) takenLegs.set(lone.transaction.id, ref)
    }
    settled.set(ref, { match: m, lone })
  }

  // ---- building the open lines ----
  /**
   * The line names another account of Pavel's (its own transaction is a transfer), and a transfer
   * of his between its account and that one is among `candidates`: "A new transfer, not my row"
   * is offered beside "Two separate transactions", which then makes it an expense or an income of
   * its own (call 343, Pavel's option c).
   */
  const transferFits = (ref: string, candidates: readonly Candidate[]): boolean => {
    const other = guessOf(ref).other_account.value
    const account = keyOf(ref).account_id
    return (
      other !== null &&
      candidates.some((c) => {
        const t = c.transaction
        return (
          isTransfer(t) &&
          (t.account_id__from === account || t.account_id__to === account) &&
          (t.account_id__from === other || t.account_id__to === other)
        )
      })
    )
  }
  /** `plain`: never a transfer (`planOne`). */
  const singleCreate = (
    ref: string,
    why: string,
    o: {
      decided?: boolean
      candidates?: Candidate[]
      note?: string
      plain?: boolean
      choices?: Decision[]
    } = {},
  ) => {
    const { planned, guess } = planOne(ref, lineOf(ref), o.plain === true)
    const made = createFrom(importTransactionId([keyOf(ref)]), planned, guess, plannedChoiceOf(ref))
    pushCreate(ref, made, guess, why, o)
  }

  /** A create proposal's line: New or a Transfer pair when complete, else it waits for what it lacks. */
  function pushCreate(
    ref: string,
    made: Created,
    guess: Guess,
    why: string,
    o: {
      decided?: boolean
      candidates?: Candidate[]
      refs?: string[]
      pair?: boolean
      defaultText?: string
      note?: string
      choices?: Decision[]
      extra?: Partial<ReviewLine>
    },
  ) {
    const account = keyOf(ref).account_id
    const complete = made.missing.length === 0 && made.proposal !== null
    const rate = made.missing.includes('rate')
    const blocked = made.missing.some((m) => !CATEGORY_MISSING.has(m))
    const reason: WaitReason | null = complete ? null : rate ? 'no_rate' : 'incomplete'
    const l = lineOf(ref)
    const input = made.input
    const far =
      input && input.amount__to.currency !== input.amount__from.currency
        ? input.amount__to.currency
        : l.currency
    // A kept edit to open again first (MTKR-312), then what it lacks of its own (a rate, a
    // category, an account), then the first-time questions it waits for (STAGE-07.8).
    const reopen = made.missing.find((m) => m === 'fee_part' || m === 'fee_fit')
    const whyIncomplete = [
      reopen === undefined ? '' : capitalised(REOPEN_WORDS[reopen]),
      rate
        ? `No rate for ${dayText(dayOfLine(ref))}: type the amount that arrived in ${far}.`
        : made.missing.includes('category')
          ? 'No category yet.'
          : made.missing.includes('account')
            ? 'No account yet.'
            : '',
      waitingForWords(questionsFor(made.missing, l.pdf?.purchase?.currency ?? l.currency)),
    ]
      .filter((s) => s !== '')
      .join(' ')
    const base = o.defaultText ?? 'Default: a new transaction'
    push(
      make(ref, {
        refs: o.refs,
        group: complete ? (o.pair ? 'pair' : 'new') : 'waits',
        reason,
        missing: made.missing,
        locked: blocked && !rate,
        why: (complete ? why : whyIncomplete) + (o.note ?? ''),
        // A line that lacks a category goes in only once given one (STAGE-08.19): no default.
        default_text: complete ? base : blocked || made.missing.includes('category') ? null : base,
        choices:
          o.choices ??
          choicesOf(ref, account, {
            candidates: o.candidates,
            separate: o.pair === true,
            newTransfer: o.pair === true,
          }),
        candidates: o.candidates ?? [],
        guess,
        proposal: made.proposal,
        preview:
          made.input && made.proposal
            ? created((made.proposal as { id: UUID }).id, made.input)
            : null,
        ...o.extra,
      }),
      o.decided === true || made.edited,
    )
  }
  /**
   * What a line adds to a row of Pavel's (`addPatch`), the fee in its own part (`withFeePart`), and
   * the note of an edit Pavel kept of the line when he chose to add it to his row instead.
   */
  const addTo = (
    ref: string,
    t: Transaction,
    o: {
      bankAmount: boolean
      bankTime: boolean
      line?: ParsedLine
      refs?: readonly string[]
      farBound?: boolean
    },
  ) => {
    const line = o.line ?? lineOf(ref)
    return withFeePart(
      (fee) =>
        addPatch(
          line,
          t,
          addOptionsFor(line, keyOf(ref).line_at, {
            merchant: guessOf(ref).merchant.value,
            feeCategory: fee,
            bankAmount: o.bankAmount,
            bankTime: o.bankTime,
            note: editOf(ref, o.refs)?.input.description__user ?? null,
            farBound: o.farBound ?? farLineOn(t, keyOf(ref).account_id),
            // A far line in the same Import (`farBound` given) may put a fee part not recorded yet.
            ...(o.farBound === undefined ? { farFee: farFeeOn(t, keyOf(ref).account_id) } : {}),
          }),
        ),
      lineFeeSlot(line),
    )
  }
  const pushAdd = (
    ref: string,
    t: Transaction,
    o: {
      bankAmount: boolean
      bankTime: boolean
      line?: ParsedLine
      refs?: string[]
      group?: ReviewGroup
      reason?: WaitReason | null
      why: string
      defaultText: string | null
      candidates: Candidate[]
      preselected?: Decision | null
      decided: boolean
      highlightChange?: boolean
    },
  ) => {
    const guess = guessOf(ref)
    const { patch, missing } = addTo(ref, t, o)
    // Joined with the far account's own line, that line bounds its side.
    if (o.refs === undefined)
      readd.set(ref, (row) => addTo(ref, row, { ...o, farBound: true }).patch)
    if (o.bankAmount) bounded.set(ref, addTo(ref, t, { ...o, farBound: true }).patch)
    const after = patched(t, patch)
    // A transfer whose far side is smaller than the line's fee (MTKR-327): the fee cannot come out
    // of it, so nothing splits and the line waits, highlighted, until Pavel corrects that side or
    // decides (a pick sets it to what was paid, MATCH-10.7).
    const line = o.line ?? lineOf(ref)
    const short = !o.decided && farBelowFee(line, after)
    const highlight =
      short ||
      (o.highlightChange === true &&
        (after.amount__from.value !== t.amount__from.value ||
          after.amount__to.value !== t.amount__to.value ||
          after.amount__from.scale !== t.amount__from.scale))
    // With the fee category not answered, the add waits like a new transaction lacking it.
    const lacking = missing.length > 0
    const waiting = lacking || short
    const shortWords = short
      ? farShortWords(
          after,
          line,
          "correct that side, or pick your row to take the bank's amounts.",
        )
      : ''
    push(
      make(ref, {
        refs: o.refs,
        group: waiting ? 'waits' : (o.group ?? (isTransfer(t) ? 'pair' : 'adds')),
        reason: lacking
          ? (o.reason ?? 'incomplete')
          : short
            ? (o.reason ?? 'amount_differs')
            : (o.reason ?? null),
        missing,
        locked: waiting,
        highlight,
        why: o.why + shortWords + lackingWords(missing),
        default_text: waiting ? null : o.defaultText,
        candidates: o.candidates,
        preselected: o.preselected ?? null,
        choices: choicesOf(ref, keyOf(ref).account_id, {
          candidates: o.candidates,
          separate: true,
          newTransfer: transferFits(ref, o.candidates),
        }),
        guess,
        proposal: { action: 'add', transaction_id: t.id, patch },
        preview: after,
      }),
      o.decided,
    )
  }
  const reasonsText = (c: Candidate) => c.reasons.join(', ')
  const addWhy = (ref: string, t: Transaction, c: Candidate | null) =>
    `Your row ${money(legOn(t, keyOf(ref).account_id))} ${where(t, dayOfLine(ref))}${c && c.reasons.length > 0 ? `: ${reasonsText(c)}` : ''}.`

  // Combined groups.
  for (const members of combined) {
    const head = members[0]!
    const line = sumLine(members.map(lineOf))
    const d = decided.get(head) ?? null
    if (d?.kind === 'ignore') {
      push(
        make(head, {
          refs: members,
          group: 'seen',
          why: 'Ignored by you.',
          proposal: { action: 'ignore' },
        }),
        true,
      )
      continue
    }
    if (d?.kind === 'pick' || d?.kind === 'add') {
      const t = rows.get(d.transaction_id)!
      pushAdd(head, t, {
        bankAmount: true,
        bankTime: true,
        line,
        refs: members,
        group: 'adds',
        why: `${members.length} lines combined, added to your row ${money(legOn(t, keyOf(head).account_id))} ${where(t, dayOfLine(head))}.`,
        defaultText: DEFAULT_ADD(t, dayOfLine(head)),
        candidates: [],
        decided: true,
        highlightChange: true,
      })
      continue
    }
    const { planned, guess } = planOne(head, line)
    const made = createFrom(
      importTransactionId(members.map(keyOf)),
      planned,
      guess,
      plannedChoiceOf(head, members),
    )
    if (made.input && made.proposal && 'input' in made.proposal && !made.edited) {
      const summary = { ...autoSummary(line), text: members.map((r) => lineOf(r).text).join('\n') }
      made.proposal.input = { ...made.proposal.input, description__auto: summary }
      made.input = made.proposal.input
    }
    pushCreate(head, made, guess, `${members.length} lines combined into one.`, {
      refs: members,
      decided: true,
    })
  }

  // Pairs.
  for (const pair of pairs) {
    const out = pair.out
    const into = pair.in
    const ignoredBy = [out, into].find((r) => decided.get(r)?.kind === 'ignore')
    if (ignoredBy) {
      push(
        make(out, {
          refs: [out, into],
          group: 'seen',
          why: 'Ignored by you.',
          proposal: { action: 'ignore' },
        }),
        true,
      )
      continue
    }
    // Its category: the memory's for either line (a rule, the lines of its text before, MATCH-08.5),
    // the out line's first, else none: a move between Pavel's own accounts needs none, and nothing
    // is asked (MTKR-291). A rule on the in line beats the out line's earlier moves voting for none.
    let guess = guessOf(out)
    const other = guessOf(into).category
    if (
      other !== null &&
      (guess.category === null || (guess.category.value === null && other.source.kind === 'rule'))
    )
      guess = { ...guess, category: other }
    const from = keyOf(out).account_id
    const to = keyOf(into).account_id
    const day = dayOfLine(out)
    const move = `A move between your accounts: ${accountName(from)} → ${accountName(to)}`
    const note = refused.has(out) ? ` ${refusedWhy.get(out)}` : ''
    const d = decided.get(out) ?? null
    const fate = pairFates.get(pair) ?? { kind: 'none' }
    const candidates = fate.kind === 'none' ? [] : fate.candidates
    const yours = (t: Transaction) => `your transfer ${money(legOn(t, from))} ${where(t, day)}`
    if (d !== null && rowDecision(d)) {
      // Pavel's own choice of a transfer of his: the pair adds to it.
      const t = rows.get(d.transaction_id)!
      pushPairAdd(pair, t, guess, {
        ...bankOptionsOf(d),
        decided: true,
        candidates,
        why:
          d.kind === 'pick'
            ? `${move}; your pick: ${yours(t)} takes the bank's amounts and time.`
            : `${move}; added to ${yours(t)}, as you chose.`,
      })
      continue
    }
    const edit = editOf(out, [out, into])
    if (d === null && fate.kind !== 'none' && edit) {
      // Pavel kept an edit of a move one of his transfers is: which stands is his to say, never silently.
      const first = candidates[0]!.transaction
      push(
        make(out, {
          refs: [out, into],
          group: 'waits',
          reason: 'edit_and_row',
          locked: true,
          why: `You kept an edit of this move, and ${yours(first)} is the same move: add the bank's data to your transfer, or keep yours as a transaction of its own?${note}`,
          candidates,
          choices: choicesOf(out, from, { candidates, separate: true, newTransfer: true }),
          guess,
        }),
      )
      continue
    }
    if (d === null && fate.kind === 'add') {
      const c = fate.candidate
      pushPairAdd(pair, c.transaction, guess, {
        bankAmount: false,
        bankTime: false,
        decided: false,
        candidates,
        why: `${move}; ${yours(c.transaction)} is it${c.reasons.length > 0 ? `: ${reasonsText(c)}` : ''}.${note}`,
      })
      continue
    }
    if (d === null && fate.kind === 'wait') {
      const given = givenRow(fate)
      if (given !== null) {
        const t = rows.get(given)!
        pushPairAdd(pair, t, guess, {
          bankAmount: false,
          bankTime: false,
          decided: false,
          candidates,
          reason: fate.reason,
          preselected: { kind: 'link_transfer', transaction_id: t.id },
          why: `${move}; looks like your transfer of ${dayText(rowDay(t))} (${money(legOn(t, from))}). The same move?${note}`,
        })
      } else {
        const listed = candidates
          .map((c) => `${money(legOn(c.transaction, from))} ${where(c.transaction, day)}`)
          .join(' and ')
        push(
          make(out, {
            refs: [out, into],
            group: 'waits',
            reason: fate.reason,
            locked: true,
            why: `${move}; ${candidates.length === 1 ? `your transfer ${listed} fits, and another move too` : `${candidates.length === 2 ? 'two' : candidates.length} of your transfers fit: ${listed}`}.${note}`,
            candidates,
            choices: choicesOf(out, from, { candidates, separate: true, newTransfer: true }),
            guess,
          }),
        )
      }
      continue
    }
    // A transfer of its own: no transfer of Pavel's fits, or he chose "A new transfer, not my row".
    // A savings statement's move gives a date only: paired with the Current line that names its
    // pocket, the transfer takes that line's time, whichever way the money went (MATCH-08.8), as a
    // savings line shown as its CSV line does.
    const timedLeg = (ref: string) => hasTimeOfDay(lineOf(ref), keyOf(ref).line_at)
    const clock = pair.evidence === 'pocket_name' && !timedLeg(out) && timedLeg(into) ? into : out
    const planned = planTransaction(
      {
        kind: 'pair',
        out: lineOf(out),
        in: lineOf(into),
        from,
        to,
        at: keyOf(clock).line_at,
        timed: timedLeg(clock),
      },
      guess,
      planContext(guess),
    )
    const made = createFrom(
      importTransactionId([keyOf(out), keyOf(into)]),
      planned,
      guess,
      plannedChoiceOf(out, [out, into]),
    )
    pushCreate(
      out,
      made,
      guess,
      d?.kind === 'new_transfer' ? `${move}; a transfer of its own, as you chose.` : `${move}.`,
      {
        refs: [out, into],
        pair: true,
        decided: d?.kind === 'new_transfer',
        candidates,
        note,
        defaultText: `Default: one transfer from ${accountName(from)} to ${accountName(to)}`,
      },
    )
  }

  /**
   * The two legs of a pair added to a transfer of Pavel's as one (`pairOnto`, design §8.5,
   * 2026-12-01, R1): "Adds to your row", or waiting with it proposed; the fee in its own part
   * on the side money leaves (`withFeePart`), the note of an edit he kept on the out leg.
   */
  function pushPairAdd(
    pair: Pair,
    t: Transaction,
    guess: Guess,
    o: {
      bankAmount: boolean
      bankTime: boolean
      decided: boolean
      candidates: Candidate[]
      reason?: WaitReason
      preselected?: Decision
      why: string
    },
  ) {
    const { out, in: into } = pair
    const from = keyOf(out).account_id
    const legs: Parameters<typeof pairOnto>[1] = [
      { line: lineOf(out), at: keyOf(out).line_at },
      { line: lineOf(into), at: keyOf(into).line_at },
    ]
    const note = editOf(out, [out, into])?.input.description__user ?? null
    const { patch, missing } = withFeePart(
      (fee) =>
        pairOnto(t, legs, {
          merchant: guess.merchant.value,
          feeCategory: fee,
          bankAmount: o.bankAmount,
          bankTime: o.bankTime,
          note,
        }).patch,
    )
    const after = patched(t, patch)
    const lacking = missing.length > 0
    push(
      make(out, {
        refs: [out, into],
        group: lacking || o.reason !== undefined ? 'waits' : 'adds',
        reason: o.reason ?? (lacking ? 'incomplete' : null),
        missing,
        locked: lacking,
        highlight:
          o.bankAmount &&
          (!sameNumber(after.amount__from, t.amount__from) ||
            !sameNumber(after.amount__to, t.amount__to)),
        why: o.why + lackingWords(missing),
        default_text: lacking
          ? null
          : `Default: adds the bank's data to your transfer ${where(t, dayOfLine(out))}`,
        candidates: o.candidates,
        preselected: o.preselected ?? null,
        choices: choicesOf(out, from, {
          candidates: o.candidates,
          separate: true,
          newTransfer: true,
        }),
        guess,
        proposal: { action: 'add', transaction_id: t.id, patch },
        preview: after,
      }),
      o.decided,
    )
  }

  // Decided and undecided single lines.
  for (const ref of open) {
    if (inCombined.has(ref) || inPair.has(ref)) continue
    const d = decided.get(ref) ?? null
    const day = dayOfLine(ref)
    const account = keyOf(ref).account_id
    if (d !== null) {
      const listed = shown.get(ref)
      const candidates = listed && listed.kind !== 'none' ? listed.candidates : []
      if (d.kind === 'ignore') {
        push(
          make(ref, {
            group: 'seen',
            why: 'Ignored by you.',
            proposal: { action: 'ignore' },
            candidates,
            choices: choicesOf(ref, account, {
              candidates,
              separate: true,
              newTransfer: transferFits(ref, candidates),
            }),
          }),
          true,
        )
      } else if (d.kind === 'separate' || d.kind === 'new_transfer' || d.kind === 'import_again') {
        // Where a transfer of Pavel's fits (a leg of a pair split, or a line naming the other
        // account), both choices stay offered, and "Two separate transactions" is no transfer.
        const fits = splitLegs.has(ref) || transferFits(ref, candidates)
        singleCreate(
          ref,
          d.kind === 'separate'
            ? 'Two separate transactions, as you chose.'
            : d.kind === 'new_transfer'
              ? 'A transfer of its own, as you chose.'
              : 'Imported again, as you chose.',
          {
            decided: true,
            candidates,
            plain: d.kind === 'separate' && fits,
            choices:
              fits && d.kind !== 'import_again'
                ? choicesOf(ref, account, {
                    candidates,
                    separate: true,
                    newTransfer: transferFits(ref, candidates),
                  })
                : undefined,
          },
        )
      } else if (d.kind === 'link_transfer' && loneById.has(d.transaction_id)) {
        pushLone(ref, loneById.get(d.transaction_id)!, true)
      } else if (rowDecision(d)) {
        const t = rows.get(d.transaction_id)!
        const pick = d.kind === 'pick'
        pushAdd(ref, t, {
          ...bankOptionsOf(d),
          why: pick
            ? `Your pick: your row ${money(legOn(t, account))} ${where(t, day)} takes the bank's amount and time.`
            : addWhy(ref, t, candidates.find((c) => c.transaction.id === t.id) ?? null),
          defaultText: DEFAULT_ADD(t, day),
          candidates,
          decided: true,
          highlightChange: pick,
        })
      }
      continue
    }
    const { match, lone } = settled.get(ref) ?? { match: null, lone: null }
    const note = refused.has(ref) ? ` ${refusedWhy.get(ref)}` : ''
    // A kept edit of the line this one now shows in place of: asked about, never dropped silently
    // (STAGE-06.9). "Update it" (`update_pending`, overwrite) takes the bank's line as it is; the
    // store keeps "Keep mine" as the edit kept on this line itself.
    const inherited = inheritedEdit({ ref, refs: [ref], merged: mergedOf([ref]) }, choiceOf)
    if (inherited !== null && !tookBank(ref)) {
      pushInherited(ref, inherited, note)
      continue
    }
    const edit = editOf(ref)
    const rowFound =
      match?.kind === 'add' ||
      (match?.kind === 'wait' &&
        (match.preselected?.kind === 'add' || match.preselected?.kind === 'link_transfer')) ||
      lone !== null
    if (edit && rowFound) {
      // Pavel kept an edit of a line one of his rows is: which stands is his to say, never silently.
      const candidates =
        match && match.kind !== 'none'
          ? match.candidates
          : [
              {
                transaction: lone!.transaction,
                score: 0,
                gap_seconds: null,
                day_offset: 0,
                exact_amount: true,
                reasons: ['the other side of a move between your accounts'],
              },
            ]
      const first = candidates[0]!.transaction
      push(
        make(ref, {
          group: 'waits',
          reason: 'edit_and_row',
          locked: true,
          why: `You kept an edit of this line, and your row ${money(legOn(first, account))} ${where(first, day)} is the same payment: add the bank's data to your row, or keep yours as a transaction of its own?${note}`,
          candidates,
          choices: choicesOf(ref, account, {
            candidates: match && match.kind !== 'none' ? candidates : [],
            separate: true,
            newTransfer: transferFits(ref, candidates),
            lone: lone?.transaction.id ?? null,
          }),
          guess: guessOf(ref),
        }),
      )
      continue
    }
    if (match?.kind === 'add') {
      const t = match.candidate.transaction
      pushAdd(ref, t, {
        bankAmount: false,
        bankTime: false,
        why: addWhy(ref, t, match.candidate) + note,
        defaultText: isTransfer(t)
          ? `Default: adds the bank's data to your transfer ${where(t, day)}`
          : DEFAULT_ADD(t, day),
        candidates: match.candidates,
        decided: false,
      })
    } else if (match?.kind === 'wait') {
      pushWait(ref, match, note)
    } else if (lone) {
      pushLone(ref, lone, false)
    } else {
      singleCreate(
        ref,
        lineOf(ref).state === 'pending'
          ? 'Pending at the bank; no row of yours is this payment.'
          : 'No row of yours is this payment.',
        { note },
      )
    }
  }

  /**
   * A line that shows in place of a line Pavel kept an edit of (`inheritedEdit`, STAGE-06.9): it
   * waits, locked with no default, as a completion of a pending row he edited does (design §9.4):
   * "Keep mine" keeps his edit, "Update it" takes the bank's line; the line's own choices follow.
   */
  function pushInherited(
    ref: string,
    inherited: NonNullable<ReturnType<typeof inheritedEdit>>,
    note: string,
  ) {
    const account = keyOf(ref).account_id
    const line = lineOf(ref)
    const { differs, holds } = editHolds(ref, inherited.edit)
    const wasPending =
      !inherited.carried &&
      line.state !== 'pending' &&
      stagedByRef.get(inherited.from)?.line.state === 'pending'
    const why = wasPending
      ? `Completed at the bank; you kept an edit of it while it was pending${holds}: keep your edit, or update it with the bank's completed line?`
      : `You kept an edit of this line ${inherited.carried ? 'in a file you removed since' : 'in another file'}${holds}: keep your edit, or update it with the bank's line?`
    push(
      make(ref, {
        group: 'waits',
        reason: 'pending_edited',
        locked: true,
        highlight: differs,
        why: why + note,
        choices: [
          { kind: 'update_pending', overwrite: false },
          { kind: 'update_pending', overwrite: true },
          ...choicesOf(ref, account, {}),
        ],
        guess: guessOf(ref),
      }),
    )
  }

  function pushLone(ref: string, leg: LoneLeg, decidedByPavel: boolean) {
    const line = lineOf(ref)
    const account = keyOf(ref).account_id
    const t = leg.transaction
    const patch = loneLegPatch(line, account, t)
    // A row a savings statement made has a date only: the Current line that completes it brings
    // the time (MATCH-08.8, MATCH-08.10).
    if (
      leg.line.source === 'revolut-savings-pdf' &&
      t.transaction_at_source === 'date' &&
      hasTimeOfDay(line, keyOf(ref).line_at)
    ) {
      patch.transaction_at = momentAt(keyOf(ref).line_at, t.transaction_at.zone)
      patch.transaction_at_source = 'bank'
    }
    // The note of an edit Pavel kept of the line, when he links it to the leg instead.
    const note = editOf(ref)?.input.description__user
    if (note) patch.description__auto = withNote(t.description__auto ?? autoSummary(line), note)
    const what = t.account_id__to === null ? 'expense' : 'income'
    const candidate: Candidate = {
      transaction: t,
      score: 0,
      gap_seconds: null,
      day_offset: 0,
      exact_amount: true,
      reasons: ['the other side of a move between your accounts'],
    }
    const link: Decision = { kind: 'link_transfer', transaction_id: t.id }
    push(
      make(ref, {
        group: decidedByPavel ? 'pair' : 'waits',
        reason: decidedByPavel ? null : 'lone_leg',
        why: `Looks like the other side of your ${what} of ${dayText(rowDay(t))} on ${accountName(t.account_id__from ?? t.account_id__to)}.`,
        default_text: `Default: turns your ${what} of ${dayText(rowDay(t))} into a transfer`,
        candidates: [candidate],
        preselected: decidedByPavel ? null : link,
        choices: choicesOf(ref, account, { separate: true, lone: t.id }),
        guess: guessOf(ref),
        proposal: { action: 'add', transaction_id: t.id, patch },
        preview: patched(t, patch),
      }),
      decidedByPavel,
    )
  }

  function pushWait(ref: string, match: Extract<MatchResult, { kind: 'wait' }>, note: string) {
    const account = keyOf(ref).account_id
    const day = dayOfLine(ref)
    const line = lineOf(ref)
    const first = match.candidates[0]
    const t = first?.transaction ?? null
    let preselected = match.preselected
    if (preselected?.kind === 'add' && match.reason === 'transfer_suggested') {
      preselected = { kind: 'link_transfer', transaction_id: preselected.transaction_id }
    }
    const why = (() => {
      const yours = t ? money(legOn(t, account)) : ''
      switch (match.reason) {
        case 'ambiguous': {
          const listed = match.candidates
            .map((c) => `${money(legOn(c.transaction, account))} ${where(c.transaction, day)}`)
            .join(' and ')
          return match.candidates.length === 1
            ? `Your row ${listed} fits, and another line too.`
            : `${match.candidates.length === 2 ? 'Two' : match.candidates.length} of your rows fit: ${listed}.`
        }
        case 'near_day':
          return `Nothing on ${dayText(day)}; your row ${yours} is on ${dayText(rowDay(t!))}.`
        case 'booking_date':
          return `Booked on ${dayText(day)}; your row ${yours} is ${where(t!, day)}${first ? `: ${reasonsText(first)}` : ''}.`
        case 'foreign_amount_differs':
          return `Same payment, but the amount on the account differs: yours ${yours}, the bank's ${money(accountSide(line))}.`
        case 'foreign_likely':
          return `Your row ${yours} paid in another currency ${where(t!, day)} is near the bank's ${money(accountSide(line))}.`
        case 'same_day_far':
          return `Your row ${yours} on this day is ${where(t!, day)}${first ? `, ${reasonsText(first)}` : ''}.`
        case 'now_time':
          return `Your row ${yours} took the time it was typed at, ${rowTime(t!)}.`
        case 'hour_off':
          return `Probably the same payment, the till's clock is an hour off: your row ${yours} ${where(t!, day)}.`
        case 'transfer_suggested':
          return `Looks like your transfer of ${dayText(rowDay(t!))} (${yours}). The same money, or someone else's?`
      }
    })()
    const defaultText =
      preselected === null
        ? null
        : preselected.kind === 'separate'
          ? DEFAULT_SEPARATE
          : preselected.kind === 'link_transfer'
            ? `Default: adds the bank's data to your transfer ${where(rows.get(preselected.transaction_id)!, day)}`
            : DEFAULT_ADD(rows.get((preselected as { transaction_id: UUID }).transaction_id)!, day)
    if (preselected?.kind === 'separate') {
      // "Two separate transactions" is a new transaction of its own, which may itself lack something.
      const { planned, guess } = planOne(ref, line, transferFits(ref, match.candidates))
      const made = createFrom(
        importTransactionId([keyOf(ref)]),
        planned,
        guess,
        plannedChoiceOf(ref),
      )
      const blocked = made.missing.some((m) => !CATEGORY_MISSING.has(m))
      push(
        make(ref, {
          group: 'waits',
          reason: match.reason,
          missing: made.missing,
          locked: blocked && !made.missing.includes('rate'),
          // A transaction of its own that lacks a category goes in only once given one (STAGE-08.19).
          why: why + (made.missing.includes('category') ? ' No category yet.' : '') + note,
          default_text:
            made.missing.length === 0
              ? defaultText
              : blocked || made.missing.includes('category')
                ? null
                : defaultText,
          candidates: match.candidates,
          preselected,
          choices: choicesOf(ref, account, {
            candidates: match.candidates,
            separate: true,
            newTransfer: transferFits(ref, match.candidates),
          }),
          guess,
          proposal: made.proposal,
          preview:
            made.input && made.proposal
              ? created((made.proposal as { id: UUID }).id, made.input)
              : null,
        }),
      )
      return
    }
    const target =
      preselected?.kind === 'add' || preselected?.kind === 'link_transfer'
        ? (rows.get(preselected.transaction_id) ?? null)
        : null
    const guess = guessOf(ref)
    const added = target ? addTo(ref, target, { bankAmount: false, bankTime: false }) : null
    if (target)
      readd.set(
        ref,
        (row) => addTo(ref, row, { bankAmount: false, bankTime: false, farBound: true }).patch,
      )
    const patch = added?.patch ?? null
    const lacking = (added?.missing.length ?? 0) > 0
    push(
      make(ref, {
        group: 'waits',
        reason: match.reason,
        missing: added?.missing ?? [],
        locked: target === null || lacking,
        why: why + note + lackingWords(added?.missing ?? []),
        default_text: lacking ? null : defaultText,
        candidates: match.candidates,
        preselected,
        choices: choicesOf(ref, account, {
          candidates: match.candidates,
          separate: true,
          newTransfer: transferFits(ref, match.candidates),
        }),
        guess,
        proposal: target ? { action: 'add', transaction_id: target.id, patch: patch! } : null,
        preview: target ? patched(target, patch) : null,
      }),
    )
  }

  /**
   * Lines Import selected takes together that write the sides of one transfer of Pavel's (his
   * typed transfer's two legs, which did not pair, or each account's completed line of its own
   * pending leg, MATCH-12.15): one Import joins them into one write, the side money leaves first,
   * each later side's add or completion worked out over the row as the sides before leave it
   * (`planCommit`). Each of them previews that joined write (2026-12-01, R1), so a leg never shows
   * the row as if the other leg's write were not there. Lines taken alone keep their own preview.
   */
  function joinedPreviews(shown: readonly ReviewLine[]): Map<string, Transaction> {
    const going = new Set(tickedRefs({ lines: shown }))
    const writers = new Map<string, ReviewLine[]>()
    for (const l of shown) {
      const p = l.proposal
      if (p === null || !l.refs.some((r) => going.has(r))) continue
      if (p.action !== 'add' && p.action !== 'complete' && p.action !== 'record') continue
      if (p.transaction_id === null || (l.bridged && p.action === 'add')) continue
      writers.set(p.transaction_id, [...(writers.get(p.transaction_id) ?? []), l])
    }
    const previews = new Map<string, Transaction>()
    const leaves = (l: ReviewLine) => sideOf(lineOf(l.ref)) === 'from'
    // The account each writes on: a completion's is its pending row's (`onRowOf`, MATCH-12.17).
    const sideKey = (l: ReviewLine) =>
      `${(l.key ?? keyOf(l.ref)).account_id}|${sideOf(lineOf(l.ref))}`
    for (const [id, group] of writers) {
      const row = rows.get(id)
      if (row === undefined || group.length < 2 || !isTransfer(row)) continue
      const [base, ...later] = [...group].sort((a, b) => Number(leaves(b)) - Number(leaves(a)))
      if (later.some((l) => !readd.has(l.ref)) || new Set(group.map(sideKey)).size !== group.length)
        continue
      const basePatch = (base!.proposal as { patch: TransactionUpdateInput | null }).patch ?? {}
      const preview = patched(
        row,
        inTurn(
          row,
          basePatch,
          later.map((l) => readd.get(l.ref)!),
        ).patch,
      )
      for (const l of group) previews.set(l.ref, preview)
    }
    return previews
  }

  /**
   * A line whose patch moves a transfer's far side (a completion or a changed fee that the far
   * side follows, "Use the bank's amount") takes the patch made as if that side were bounded when
   * a line of the far account in this review adds to the same transfer without waiting (Transfer
   * pair, Adds to your row), ticked or not: that line holds its own side, from its own bank line
   * (2026-12-01, R1 fix round 1). A far line that only waits (a suggested transfer, which may be
   * unrelated, design §8.5) bounds nothing (R1 fix round 2).
   */
  function boundByFar(shown: ReviewLine[]): ReviewLine[] {
    const writes = (l: ReviewLine, id: string) => {
      const p = l.proposal
      return p !== null && 'transaction_id' in p && p.transaction_id === id
    }
    return shown.map((l) => {
      const alt = bounded.get(l.ref)
      const p = l.proposal
      if (alt === undefined || alt === null || p === null) return l
      if (p.action !== 'add' && p.action !== 'complete' && p.action !== 'record') return l
      const t = p.transaction_id === null ? undefined : rows.get(p.transaction_id)
      if (t === undefined || !isTransfer(t)) return l
      // The account the line writes on: a completion's is its pending row's (MATCH-12.17).
      const account = (l.key ?? keyOf(l.ref)).account_id
      const far = t.account_id__from === account ? t.account_id__to : t.account_id__from
      const farLine = shown.some(
        (o) => o !== l && o.account_id === far && o.group !== 'waits' && writes(o, t.id),
      )
      return farLine ? { ...l, proposal: { ...p, patch: alt }, preview: patched(t, alt) } : l
    })
  }

  /**
   * A pending line seen through a bridge whose hold another line of this review ends (its
   * completion, or an accepted revert): imported with that line, it is recorded replaced by it and
   * writes nothing (`endsWithHold`, `planCommit`'s join); imported alone, it adds what its
   * statement has to the row. Its default says both, whatever is ticked.
   */
  function endedHolds(shown: ReviewLine[]): ReviewLine[] {
    return shown.map((l) => {
      const p = l.proposal
      const line = lines.get(l.ref)
      if (!l.bridged || p?.action !== 'add' || line === undefined) return l
      const ender = shown.find((e) => {
        const q = e.proposal
        return (
          e !== l &&
          (q?.action === 'complete' || q?.action === 'delete') &&
          q.transaction_id === p.transaction_id &&
          endsWithHold(line, l.recorded, e.recorded, s.recorded)
        )
      })
      if (ender === undefined) return l
      const by = ender.proposal?.action === 'complete' ? 'its completed line' : 'the reverted line'
      return {
        ...l,
        default_text: `Default: imported with ${by}, recorded as replaced by it; alone, adds what this statement has to your row`,
      }
    })
  }

  // ---------- the review ----------
  const sorted = boundByFar(
    out
      .sort(
        (a, b) =>
          GROUP_ORDER.indexOf(a.line.group) - GROUP_ORDER.indexOf(b.line.group) ||
          a.order - b.order,
      )
      .map((x) => x.line),
  )
  const joined = joinedPreviews(sorted)
  const reviewLines = endedHolds(
    sorted.map((l) => (joined.has(l.ref) ? { ...l, preview: joined.get(l.ref)! } : l)),
  )
  const counts = Object.fromEntries(GROUP_ORDER.map((g) => [g, 0])) as Record<ReviewGroup, number>
  for (const l of reviewLines) counts[l.group] += 1
  const prompts: PromptKey[] = []
  const prompt = (p: PromptKey) => {
    if (!prompts.some((q) => JSON.stringify(q) === JSON.stringify(p))) prompts.push(p)
  }
  for (const l of reviewLines) {
    if (l.missing.includes('fee_category')) prompt({ kind: 'fee' })
    if (l.missing.includes('tax_category')) prompt({ kind: 'tax' })
    if (l.missing.includes('cash_account')) {
      const line = lines.get(l.ref) ?? stagedByRef.get(l.ref)?.line
      if (line) prompt({ kind: 'cash', currency: line.pdf?.purchase?.currency ?? line.currency })
    }
  }
  const heldRows = new Map([...takenRows].map(([account, byRow]) => [account, new Map(byRow)]))
  for (const { id, ref, account } of takenPending.values()) {
    const byRow = heldRows.get(account) ?? new Map<string, string>()
    if (!byRow.has(id)) byRow.set(id, ref)
    heldRows.set(account, byRow)
  }
  // Row decisions the review took no other way: a line shown under Seen before (`importAgain`, a
  // transaction of its own, or nothing), or as adding to another row, never adds to the one chosen.
  for (const x of keys.staged) {
    const d = x.choice?.decision ?? null
    if (!rowDecision(d) || refusedWhy.has(x.ref)) continue
    const shown = reviewLines.find((l) => l.ref === x.ref)
    if (shown === undefined) continue
    const p = shown.proposal
    if (p !== null && p.action === 'add' && p.transaction_id === d.transaction_id) continue
    refusedWhy.set(
      x.ref,
      shown.group !== 'seen'
        ? ROW_NOT_ADDED
        : shown.recorded?.transaction_id === null
          ? IGNORED_ADDS_NO_ROW
          : SEEN_ADDS_NO_ROW,
    )
  }
  return {
    review: {
      lines: reviewLines,
      counts,
      prompts,
      before: balancesBeforeWith(s, keys),
      new_tags: newTags,
    },
    holds: { rows: heldRows, legs: takenLegs, refused: refusedWhy },
  }
}

// ---------- helpers ----------

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'

/**
 * A short id for a tag the review plans, the same in every rebuild (and on every device for the
 * same seed), so a tick kept in staging still points at it; one the tags already hold is skipped.
 */
function mintShortId(seed: string, taken: ReadonlySet<string>): ShortId {
  for (let n = 0; ; n++) {
    let v = BigInt(`0x${nameBasedId('import_new_tag', seed, String(n)).replace(/-/g, '')}`)
    let id = ''
    for (let i = 0; i < 12; i++) {
      id = ALPHABET[Number(v % 62n)]! + id
      v /= 62n
    }
    if (!taken.has(id)) return id as ShortId
  }
}

/** Every name a place goes by: its own and other names, and those of the places it lies within. */
function placeNamesOf(tags: readonly Tag[]): (id: ShortId) => string[] {
  const byId = new Map(tags.map((t) => [t.id as string, t]))
  return (id) => {
    const names: string[] = []
    const seen = new Set<string>()
    for (
      let t = byId.get(id);
      t && !seen.has(t.id);
      t = t.parent_id ? byId.get(t.parent_id) : undefined
    ) {
      seen.add(t.id)
      names.push(t.name, ...t.synonyms, ...t.retired_names)
    }
    return names
  }
}

/** Several lines of one account as one: their amounts and fees added up, the first line's other fields. */
function sumLine(lines: readonly ParsedLine[]): ParsedLine {
  const first = lines[0]!
  const cur = first.currency
  const amount = sumMoney(
    lines.map((l) => l.amount),
    cur,
  )
  const fee = sumMoney(
    lines.map((l) => l.fee),
    cur,
  )
  const pdfFee = lines.some((l) => l.pdf?.fee)
    ? sumMoney(
        lines.map((l) => feeOf(l)),
        cur,
      )
    : null
  return {
    ...first,
    amount,
    fee,
    balance: null,
    pdf: first.pdf ? { ...first.pdf, fee: pdfFee, purchase: null } : null,
  }
}

/**
 * Pavel's kept edit in place of the plan (design §9.5, §12): its fields, except the import's
 * summary, and a time whose wall clock (to the minute) and zone are unchanged, a date only still
 * or still not, stays the line's own, with its seconds and source; one that only picked another
 * zone (the line's instant told there, its source kept: `toKeptEdit`, ruling C4) keeps that moment
 * and the line's source; another is `typed`, or `date` when the edit has a date only ("No exact
 * time"). Tag ids follow merges; a merchant, place or journey that was
 * deleted goes back to the plan's, and a part whose category was deleted keeps its amounts with no
 * category (MTKR-291: a transfer goes in so, an expense or an income waits for one); a part under a
 * fee part's stand-in (`FEE_STAND_IN`) waits on its question (MTKR-312). A typed far amount of a
 * transfer between currencies spreads over the parts that receive, by their paying sides: a fee
 * part keeps 0 on its receiving side (MATCH-07.10). With none receiving yet (no rate for the day),
 * it spreads over the parts that are not one of the plan's fee parts (`fees`: the paying side of
 * one, 0 on the receiving side); with none such, over every part.
 */
function applyEdit(
  planned: TransactionCreateInput | null,
  e: TransactionCreateInput,
  resolve: (id: ShortId) => ShortId | null,
  fees: readonly FeePart[] = [],
): { input: TransactionCreateInput; waiting: WaitingPart[] } {
  let parts = e.categories.map((c) => ({
    ...c,
    category_id: c.category_id === null ? null : resolve(c.category_id),
  }))
  const one = (id: ShortId | null | undefined, fallback: ShortId | null | undefined) => {
    if (id === null || id === undefined) return null
    return resolve(id) ?? fallback ?? null
  }
  const sameMinute =
    planned !== null &&
    e.transaction_at.zone === planned.transaction_at.zone &&
    e.transaction_at.local.slice(0, 16) === planned.transaction_at.local.slice(0, 16)
  const keepsTime =
    sameMinute &&
    (e.transaction_at_source === 'date') === (planned.transaction_at_source === 'date')
  // Only another zone picked: the same instant, the line's own (not a date only) source.
  const keepsInstant =
    planned !== null &&
    !keepsTime &&
    planned.transaction_at_source !== 'date' &&
    e.transaction_at_source === planned.transaction_at_source &&
    new Date(e.transaction_at.local).getTime() === new Date(planned.transaction_at.local).getTime()
  const amountTo = e.amount__to
  if (
    e.account_id__from !== null &&
    e.account_id__to !== null &&
    e.amount__from.currency !== amountTo.currency &&
    amountTo.value !== 0 &&
    parts.length > 0 &&
    !sameSum(
      parts.map((c) => c.amount__to),
      amountTo,
    )
  ) {
    const receives = (c: CategoryPart) => c.amount__to.value !== 0
    const moved = (c: CategoryPart) =>
      !fees.some((f) => f.to.value === 0 && sameMoney(c.amount__from, f.from))
    const takes: (c: CategoryPart) => boolean = parts.some(receives)
      ? receives
      : parts.some(moved)
        ? moved
        : () => true
    const spread = inProportion(
      parts.filter(takes).map((c) => c.amount__from),
      amountTo,
    )
    let next = 0
    parts = parts.map((c) => ({
      ...c,
      amount__to: takes(c)
        ? spread[next++]!
        : moneyAmount(0, c.amount__to.scale, amountTo.currency),
    }))
  }
  // A part under a fee part's stand-in waits on its question, as the dialog keeps it (MTKR-312).
  const waiting: WaitingPart[] = parts.flatMap((c): WaitingPart[] => {
    const slot = c.category_id === null ? null : feeSlotOf(c.category_id)
    return slot === null ? [] : [{ slot, from: c.amount__from, to: c.amount__to }]
  })
  const own = parts.filter((c) => c.category_id === null || feeSlotOf(c.category_id) === null)
  return {
    input: {
      ...e,
      categories: mergeParts(own),
      merchant_id: one(e.merchant_id, planned?.merchant_id),
      location_id: one(e.location_id, planned?.location_id),
      journey_id: one(e.journey_id, planned?.journey_id),
      tags: [...new Set(e.tags.map((t) => resolve(t)).filter((t): t is ShortId => t !== null))],
      description__auto: planned?.description__auto ?? e.description__auto ?? null,
      transaction_at: keepsTime ? planned.transaction_at : e.transaction_at,
      transaction_at_source: keepsTime
        ? (planned.transaction_at_source ?? 'bank')
        : keepsInstant
          ? planned.transaction_at_source
          : e.transaction_at_source === 'date'
          ? 'date'
          : 'typed',
    },
    waiting,
  }
}

const minus = (a: MoneyAmount, b: MoneyAmount): MoneyAmount =>
  sumMoney([a, moneyAmount(-b.value, b.scale, b.currency)], a.currency)

/** The same number in the same currency, whatever the scales. */
const sameMoney = (a: MoneyAmount, b: MoneyAmount): boolean =>
  a.currency === b.currency && sameNumber(a, b)

function sameSum(parts: readonly MoneyAmount[], total: MoneyAmount): boolean {
  if (parts.some((p) => p.currency !== total.currency)) return false
  const sum = sumMoney(parts, total.currency)
  const scale = Math.max(sum.scale, total.scale)
  return (
    BigInt(sum.value) * 10n ** BigInt(scale - sum.scale) ===
    BigInt(total.value) * 10n ** BigInt(scale - total.scale)
  )
}

function mergeParts(parts: readonly CategoryPart[]): CategoryPart[] {
  const out: CategoryPart[] = []
  for (const p of parts) {
    const i = out.findIndex((o) => o.category_id === p.category_id)
    if (i < 0) out.push(p)
    else
      out[i] = {
        category_id: p.category_id,
        amount__from: sumMoney([out[i]!.amount__from, p.amount__from], p.amount__from.currency),
        amount__to: sumMoney([out[i]!.amount__to, p.amount__to], p.amount__to.currency),
      }
  }
  return out
}

/**
 * What an edited input still lacks: an account; on an expense or an income, a category, which a
 * part with none, or no part at all while no fee part waits, lacks (a transfer needs none,
 * MTKR-291); the answer a fee or interest-fee part waits on (MTKR-312); or a far amount between two
 * currencies.
 */
function missingOf(input: TransactionCreateInput, waiting: readonly WaitingPart[]): Missing[] {
  const missing: Missing[] = []
  const transfer = input.account_id__from !== null && input.account_id__to !== null
  if (input.account_id__from === null && input.account_id__to === null) missing.push('account')
  if (
    !transfer &&
    ((input.categories.length === 0 && waiting.length === 0) ||
      input.categories.some((c) => c.category_id === null))
  ) {
    missing.push('category')
  }
  if (waiting.some((p) => p.slot === 'fee')) missing.push('fee_category')
  if (waiting.some((p) => p.slot === 'tax')) missing.push('tax_category')
  if (
    input.account_id__from !== null &&
    input.account_id__to !== null &&
    input.amount__from.currency !== input.amount__to.currency &&
    (input.amount__to.value === 0 || input.amount__from.value === 0)
  ) {
    missing.push('rate')
  }
  return missing
}
