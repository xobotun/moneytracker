// What the review and its balance checks share (design §5 steps 5–7, §11.2): the snapshot the
// store reads, tag ids followed through merges, each file part's answer, each staged line's
// account, the lines' keys, and the lines of one review that are one bank line. Pure.

import type { MoneyAmount } from '../db/MoneyAmount'
import { mergeChainEnd } from '../db/mergeChain'
import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type {
  Account,
  ImportLine,
  ImportRule,
  Tag,
  TagDetailValues,
  Transaction,
} from '../db/types'
import type { ImportExample } from '../db/repositories/ImportLinesRepository'
import type { JourneyDates } from '../db/repositories/TagDetailsRepository'
import { answerPart, loneCsvVerdict, openingBalance, partRulesFor, rankAccounts } from './accounts'
import { bridgeInReview, bridgesOf, compareText } from './bridges'
import { readerOf } from './detect'
import { fileIdentities, type FileIdentities } from './identity'
import {
  assignOccurrences,
  lineAt,
  lineKeyOf,
  lookUpReview,
  pocketAccountsOf,
  pocketEnders,
  type HoldCandidate,
  type KeyInput,
  type Recorded,
} from './keys'
import type { LoneLeg } from './pairs'
import {
  disagreeing,
  marksMeet,
  marksOf,
  matchedOn,
  recordedOn,
  recordedStatements,
  type LineMark,
} from './oneStatement'
import { foldKeyOf, isLineByLine, partKeyOf, partsOf, type PartShape } from './parts'
import type { MoneyLoverSnapshot } from './moneylover/types'
import { DEFAULT_TOLERANCES } from './tolerances'
import { accountSide, feeOf } from './revolutPlan'
import type {
  KeyedLine,
  KeptLineChoice,
  LineChoice,
  ParsedLine,
  PartAnswer,
  PartKey,
  PartView,
  StagedAnswers,
  StagedFile,
  StagedLine,
  StagedTag,
} from './types'

/**
 * Everything the review is built from, read by the store (Task 19) outside any database
 * transaction: staging's files, lines and answers, and the app's rows around the files' period.
 */
export interface ReviewSnapshot {
  /** The MoneyLover slice (`MoneyLoverSnapshot`): absent with no MoneyLover file in review. */
  moneylover?: MoneyLoverSnapshot
  files: readonly StagedFile[]
  lines: readonly StagedLine[]
  answers: StagedAnswers
  newTags: readonly StagedTag[]
  /**
   * `forKeys` of the staged keys, plus `inPeriod` of the involved accounts from the files' first
   * day − `pendingDays` (a booking-dated line completes a hold started up to that many days before
   * it) to their last day + `pendingDays` (a completed line recorded up to that many days after a
   * staged pending line's start may be its hold's, design §9.4, 2026-12-01).
   */
  recorded: readonly ImportLine[]
  /** `claimedTransactionIds`: per account, the rows its statement lines claimed. */
  claimed: ReadonlyMap<ShortId, ReadonlySet<UUID>>
  rules: readonly ImportRule[]
  examples: readonly ImportExample[]
  /**
   * The lines this review's Imports took with a choice of Pavel's (staging's `kept_lines`,
   * MATCH-14.12), found among `examples` by id. Absent: none.
   */
  kept?: readonly KeptLineChoice[]
  /** `listForImport` from the files' first day − `transferDays`. */
  transactions: readonly Transaction[]
  /** `listForImport` from the files' first day − `refundDays`: the payments a refund may name. */
  refundable: readonly Transaction[]
  /** `exceptionTransactionIds`: the transactions of every live exception line (STAGE-04.18). Absent: none. */
  excepted?: ReadonlySet<UUID>
  /** `rowsAround` the files' period ± `typedZoneHours`. */
  around: readonly Transaction[]
  loneLegs: readonly LoneLeg[]
  /**
   * The live transactions the `recorded` lines point to (`transaction_id`), wherever they are
   * dated. A recorded line whose transaction is not here has a deleted one: `lookUp` cannot see a
   * transaction's liveness, and the period's lists cannot prove a deletion (a row moved or picked
   * days away is still live).
   */
  linked: ReadonlyMap<UUID, Transaction>
  accounts: readonly Account[]
  tags: readonly Tag[]
  details: ReadonlyMap<ShortId, TagDetailValues>
  /** The tags store's `journeyDatesById`. */
  journeys: ReadonlyMap<ShortId, Pick<JourneyDates, 'start' | 'end'>>
  zoneAt: ((lat: number, lon: number) => string) | null
  rateOn(day: string, from: string, to: string): number | null
  /** `${account_id}|${ISO}` → `balanceBefore`, for the instants `balanceInstants` names (`balanceKey`). */
  balances: ReadonlyMap<string, MoneyAmount>
  /**
   * The keys of `balances` whose account has no row (transaction or correction) before the
   * instant: its 0.00 there is no balance a CSV alone's opening continues (MTKR-330). Absent: none.
   */
  unrecorded?: ReadonlySet<string>
  /** ref → Pavel's rows of its account within `PICK_DAYS` of its day, for "Pick one of my rows…". */
  pickable: ReadonlyMap<string, readonly Transaction[]>
}

/** The key of `ReviewSnapshot.balances`: an account's balance just before an instant. */
export function balanceKey(account: ShortId, at: Date): string {
  return `${account}|${at.toISOString()}`
}

// ---------- tag ids through merges ----------

/**
 * Where a tag id leads now: through the merge chain (`mergeChainEnd`) to a live tag; null when
 * that tag is deleted or the chain goes round; the id itself when the tags table does not hold
 * it (a tag still to be created). Staging is another database, so a tag merge does not rewrite
 * the ids it holds (kept edits, staged rules and tags, the stored answers).
 */
export function tagResolver(
  tags: readonly Pick<Tag, 'id' | 'merged_into_id' | 'deleted_at_utc'>[],
): (id: ShortId) => ShortId | null {
  const byId = new Map(tags.map((t) => [t.id as string, t]))
  return (id) => {
    if (!byId.has(id)) return id
    const end = mergeChainEnd(id, (x) => byId.get(x)?.merged_into_id ?? null)
    const tag = end === null ? undefined : byId.get(end)
    return tag && tag.deleted_at_utc === null ? tag.id : null
  }
}

/** The rules with their merchant and category followed through merges (a deleted one stays, so the memory skips the rule). */
export function resolvedRules<R extends Pick<ImportRule, 'outcome'>>(
  rules: readonly R[],
  resolve: (id: ShortId) => ShortId | null,
): R[] {
  return rules.map((rule) => {
    const o = rule.outcome
    const merchant = o.merchant_id ? (resolve(o.merchant_id) ?? o.merchant_id) : o.merchant_id
    const category = o.category_id ? (resolve(o.category_id) ?? o.category_id) : o.category_id
    if (merchant === o.merchant_id && category === o.category_id) return rule
    return {
      ...rule,
      outcome: {
        ...o,
        ...(o.merchant_id !== undefined ? { merchant_id: merchant } : {}),
        ...(o.category_id !== undefined ? { category_id: category! } : {}),
      },
    }
  })
}

/**
 * The answers with the fee and tax categories followed through merges; a deleted one is asked
 * again. Nothing else is kept: an answer to the former question about moves between Pavel's own
 * accounts is no longer applied (MATCH-08.5).
 */
export function resolvedAnswers(
  answers: StagedAnswers,
  resolve: (id: ShortId) => ShortId | null,
): StagedAnswers {
  const category = (id: ShortId | null | undefined) =>
    id === null || id === undefined ? null : resolve(id)
  return {
    cash: answers.cash,
    fee: category(answers.fee),
    tax: category(answers.tax),
  }
}

// ---------- each line, and its file part's answer ----------

export interface Staged {
  ref: string
  file: StagedFile
  line: ParsedLine
  choice: LineChoice | null
  order: number
}

/** The staged lines of the files in review, in staging's order. */
export function stagedOf(s: ReviewSnapshot): Staged[] {
  const files = new Map(s.files.map((f) => [f.id as string, f]))
  const out: Staged[] = []
  s.lines.forEach((l, order) => {
    const file = files.get(l.file_id)
    if (file) out.push({ ref: l.ref, file, line: l.line, choice: l.choice, order })
  })
  return out
}

/** A 0.00 line (`Closing transaction`): nothing moved, no fee. A charge (Amount 0.00, the charge in Fee) is not one. */
export function isZeroLine(line: ParsedLine): boolean {
  return accountSide(line).value === 0 && feeOf(line).value === 0
}

/** A file's lines and parts, with each part's answer: Pavel's, else the ranking's (`answerPart`). */
export interface FileParts {
  shapes: PartShape[]
  views: PartView[]
  answers: Record<PartKey, PartAnswer>
}

function keyOrNull(line: ParsedLine, zone: string): string | null {
  try {
    return lineKeyOf(line, zone)
  } catch {
    return null
  }
}

function atOrNull(line: ParsedLine, zone: string): Date | null {
  try {
    return lineAt(line, zone)
  } catch {
    return null
  }
}

/** The line of a file's per-line product whose balance the file's `first_balance` hint is. */
export function firstBalanceLine(
  file: StagedFile,
  lines: readonly ParsedLine[],
): ParsedLine | null {
  const after = file.hints.first_balance
  const models = readerOf(file.format)?.balance_models ?? {}
  if (!after) return null
  return (
    lines.find(
      (l) =>
        models[l.product] === 'per_line' &&
        l.balance !== null &&
        l.balance.currency === after.currency &&
        l.balance.value * 10 ** after.scale === after.value * 10 ** l.balance.scale,
    ) ?? null
  )
}

/**
 * The key of a file's Current part among `keys`: the first whose product's balance is read per line
 * (STMT-03.22), null when none is. The review reads a CSV alone's Current answer under it and the
 * store keeps the CSV's other rules with that answer's account (`via`), so both take this one.
 */
export function currentPartKey(format: string, keys: readonly PartKey[]): PartKey | null {
  const models = readerOf(format)?.balance_models ?? {}
  return keys.find((k) => models[k.split('|')[1] ?? ''] === 'per_line') ?? null
}

/** The accounts the per-line part's opening may continue: those of its currency whose balance is known then. */
function liveAccountsIn(s: ReviewSnapshot, currency: string): Account[] {
  return s.accounts.filter(
    (a) =>
      a.deleted_at_utc === null && a.archived_at_utc === null && a.balance.currency === currency,
  )
}

/**
 * Each file's parts and their answers (design §11.2): Pavel's answer in the file when he gave
 * one ("asked"), else `answerPart`, which answers a pocket product's lines naming no pocket
 * `line_by_line` and the rest from the ranking (lines recorded under an account, an identifier,
 * a balance that continues, a part rule; a CSV alone's part rules only once its opening balance,
 * or the answer Pavel gave its Current, vouched for it, `loneCsvVerdict`, STMT-03.22); when that
 * gives none, the answer kept on the file when
 * an Import took some of its lines ("kept", `StagedFile.kept_answers`): once those lines left
 * staging, a line naming no pocket may have no pocket line left beside it to be read line by line.
 * Such a CSV no longer reads its balance, but a Current Pavel answers still vouches for it, and a
 * rule's answer kept under another Current account (`KeptPartAnswer.via`) then no longer counts:
 * its parts follow the Current given now, or are asked (MTKR-338, STMT-03.27).
 */
export function fileParts(
  s: ReviewSnapshot,
  staged: readonly Staged[],
  rules: readonly ImportRule[],
): Map<string, FileParts> {
  const out = new Map<string, FileParts>()
  const { identity, twins } = identitiesOf(s)
  // One statement, one account (MTKR-364): where the lines of each part are recorded already, in
  // either format, and what each part's answering says of its statement, for `oneStatement` below.
  const byId = new Map(s.files.map((f) => [f.id as string, f]))
  const statement = new Map<string, StatementPart[]>()
  // A line naming no pocket that completed a pocket's pending row is recorded on the pocket's
  // account (MATCH-12.17): no evidence of the account of the lines naming no pocket (MATCH-12.20).
  const movedToPocket = pocketEnders(s.recorded)
  const byAccount = recordedStatements(s.recorded, (id) => s.linked.has(id))
  const byAccountNoPocket = recordedStatements(
    s.recorded.filter((r) => !movedToPocket.has(r.id)),
    (id) => s.linked.has(id),
  )
  for (const file of s.files) {
    const lines = staged.filter((x) => x.file.id === file.id).map((x) => x.line)
    const shapes = partsOf(file.id, lines)
    const first = firstBalanceLine(file, lines)
    const reader = readerOf(file.format)
    const own_identity = identity.get(file.id) ?? null
    // A CSV that does not say whose it is (no PDF of it in the review) is told by its balance;
    // one some of whose lines an Import already took was settled then, and its parts keep the
    // answering they had (their kept answers, STMT-03.11), until its Current is answered by hand.
    const unsaid = file.format === 'revolut-csv' && own_identity === null
    const settled = Object.keys(file.kept_answers ?? {}).length > 0
    const alone = unsaid && !settled
    const anchor = first && reader ? partKeyOf(first) : null
    const continuing: ShortId[] = []
    const empty: ShortId[] = []
    let zero = false
    if (first && reader) {
      const opening = openingBalance(file.hints, [first], { feeOnTop: reader.fee_on_top })
      zero = opening !== null && opening.value === 0
      const at = atOrNull(first, file.zone)
      if (opening && at) {
        for (const a of liveAccountsIn(s, first.currency)) {
          const key = balanceKey(a.id, at)
          if (alone && s.unrecorded?.has(key)) {
            empty.push(a.id)
            continue
          }
          const b = s.balances.get(key)
          if (
            b &&
            b.currency === opening.currency &&
            b.value * 10 ** opening.scale === opening.value * 10 ** b.scale
          ) {
            continuing.push(a.id)
          }
        }
      }
    }
    // A Current the user answered says whose the CSV is, whatever its balance, also once an Import
    // took some of its lines (STMT-03.27).
    const current = unsaid
      ? currentPartKey(file.format, [
          ...shapes.map((p) => p.key),
          ...Object.keys(file.answers),
          ...Object.keys(file.kept_answers ?? {}),
        ])
      : null
    const givenAnswer = current === null ? undefined : file.answers[current]
    const given =
      current !== null && givenAnswer !== undefined ? { key: current, answer: givenAnswer } : null
    // A rule's answer kept under another Current account (`via`) was that account's statement's:
    // once the Current is answered by hand, only those kept under its account still count (none
    // under "Ignore these lines"). One kept with no account (while the CSV's PDF was in the review,
    // or before kept answers named it) counts under the account of the Current's own kept answer.
    const givenAccount =
      given !== null && 'account_id' in given.answer ? given.answer.account_id : null
    const keptCurrent = current === null ? undefined : file.kept_answers?.[current]?.answer
    const keptCurrentAccount =
      keptCurrent !== undefined && 'account_id' in keptCurrent ? keptCurrent.account_id : undefined
    const kept_answers = Object.fromEntries(
      Object.entries(file.kept_answers ?? {}).filter(
        ([key, k]) =>
          given === null ||
          key === current ||
          k.source !== 'rule' ||
          (givenAccount !== null && (k.via ?? keptCurrentAccount) === givenAccount),
      ),
    )
    const lone =
      alone || given !== null
        ? loneCsvVerdict({
            rules,
            anchor,
            continues: continuing,
            empty,
            zero,
            ...(given === null ? {} : { given }),
          })
        : undefined
    const views: PartView[] = []
    const answers: Record<PartKey, PartAnswer> = {}
    // The lines its statement's other files left staging at an Import of this review: its own
    // are other bank lines, even a twin of the same key.
    const left = new Set((twins.get(file.id) ?? []).flatMap((id) => byId.get(id)?.left_lines ?? []))
    // A CSV with its PDF that its opening and a rule place on an account, as if it were alone
    // (STMT-03.22): where its rules for its statement name another, the rules disagree.
    const placed =
      file.format === 'revolut-csv' && own_identity !== null && anchor !== null
        ? loneCsvVerdict({ rules, anchor, continues: continuing, empty: [], zero })
        : null
    const parts: StatementPart[] = []
    for (const part of shapes) {
      const partLines = lines.filter((l) => partKeyOf(l) === part.key)
      const keys = new Set(
        partLines.map((l) => keyOrNull(l, file.zone)).filter((k): k is string => k !== null),
      )
      const recorded = [
        ...new Set(
          s.recorded
            .filter(
              (r) =>
                r.deleted_at_utc === null &&
                r.source === partLines[0]?.source &&
                keys.has(r.line_key) &&
                (part.pocket !== null || !movedToPocket.has(r.id)),
            )
            .map((r) => r.account_id),
        ),
      ]
      // Its lines recorded already in either format of its statement (`recordedOn`), and the
      // accounts holding any one of its lines (`matchedOn`).
      const held = part.pocket === null ? byAccountNoPocket : byAccount
      const recorded_on = recordedOn(partLines, held, left)
      const matched = matchedOn(partLines, held)
      const ranked = rankAccounts({
        hints: file.hints,
        part,
        recorded: [...new Set([...recorded, ...recorded_on, ...matched])],
        continues: part.key === anchor ? continuing : [],
        rules,
        accounts: s.accounts,
        identity: own_identity,
        lone,
      })
      const given = file.answers[part.key]
      const own: Pick<PartView, 'answer' | 'answer_source'> = given
        ? { answer: given, answer_source: 'asked' }
        : answerPart(part, shapes, ranked, rules, own_identity, lone)
      const kept = kept_answers[part.key]
      const answered: Pick<PartView, 'answer' | 'answer_source'> =
        own.answer === null && kept !== undefined
          ? { answer: kept.answer, answer_source: 'kept' }
          : own
      if (answered.answer) answers[part.key] = answered.answer
      // Its balance cannot tell whose the CSV is: no part of it is pre-picked (STMT-03.22).
      const cannot_tell = lone?.kind === 'cannot_tell'
      const zero_opening = zero && part.key === anchor
      views.push({
        ...part,
        ...answered,
        ranked,
        ...(cannot_tell ? { cannot_tell } : {}),
        ...(zero_opening ? { zero_opening } : {}),
      })
      parts.push({
        index: views.length - 1,
        recorded_on,
        matched,
        marks: partLines.flatMap(marksOf),
        placed:
          part.key === anchor && placed?.kind === 'vouched' && given === undefined
            ? [placed.account_id]
            : [],
        ruled: partRulesFor(rules, part.key, own_identity, lone).answering.flatMap(
          (r) => r.outcome.account_id ?? [],
        ),
      })
    }
    statement.set(file.id, parts)
    // A part whose lines all left staging keeps the answer the file holds for it, Pavel's, else the
    // one kept when an Import took its lines: a line of the file naming no pocket is still looked
    // up under, and offered, the pockets the file answered. It has no view: the account question
    // shows the parts of the lines still staged.
    for (const [key, answer] of Object.entries(file.answers)) {
      if (!(key in answers)) answers[key] = answer
    }
    for (const [key, kept] of Object.entries(kept_answers)) {
      if (!(key in answers)) answers[key] = kept.answer
    }
    out.set(file.id, { shapes, views, answers })
  }
  oneStatement(out, s.files, twins, statement)
  return out
}

/** What `fileParts` keeps of a part for `oneStatement`: its view's place, and `disagreeing`'s inputs. */
interface StatementPart {
  index: number
  recorded_on: ShortId[]
  /** The accounts holding one of its lines already (`matchedOn`). */
  matched: ShortId[]
  /** Its lines' marks (`marksOf`), which another file's same lines meet (`marksMeet`). */
  marks: LineMark[]
  placed: ShortId[]
  ruled: ShortId[]
}

/**
 * The same part of the files that are one statement in two formats (`FileIdentities.twins`) is
 * one account's, and so is a part whose lines are recorded already (MTKR-364): a line and its twin
 * on two accounts would be two rows. A single line of it that another account holds, or that
 * another file of the review answered otherwise has, names that account too (`matchedOn`, the
 * marks of `marksOf`). Answers that disagree (`disagreeing`) answer none of them:
 * the part is asked, naming them (`PartView.conflict`), in every file of the statement; each part
 * whose lines are recorded already names where (`PartView.recorded_on`), which an answer must be
 * one of. A part read line by line is left as it is.
 */
function oneStatement(
  out: Map<string, FileParts>,
  files: readonly StagedFile[],
  twins: ReadonlyMap<UUID, UUID[]>,
  statement: ReadonlyMap<string, StatementPart[]>,
): void {
  // The accounts other files of the review gave their same lines (`marksMeet`), as each file
  // answered on its own: one of them answered with another account makes the part asked.
  const byBridge = new Map<string, { fileId: string; account: ShortId; mark: LineMark }[]>()
  for (const [fileId, parts] of statement) {
    for (const part of parts) {
      const answer = out.get(fileId)!.views[part.index]!.answer
      if (answer === null || !('account_id' in answer)) continue
      for (const mark of part.marks)
        byBridge.set(mark.stmt, [
          ...(byBridge.get(mark.stmt) ?? []),
          { fileId, account: answer.account_id, mark },
        ])
    }
  }
  const stagedMatches = (fileId: string, part: StatementPart): ShortId[] => [
    ...new Set(
      part.marks.flatMap((mark) =>
        (byBridge.get(mark.stmt) ?? [])
          .filter((m) => m.fileId !== fileId && marksMeet(mark, m.mark))
          .map((m) => m.account),
      ),
    ),
  ]
  const matchedOf = new Map<StatementPart, ShortId[]>()
  for (const [fileId, parts] of statement)
    for (const part of parts)
      matchedOf.set(part, [...new Set([...part.matched, ...stagedMatches(fileId, part)])])
  const done = new Set<string>()
  for (const file of files) {
    if (done.has(file.id)) continue
    const group = [file.id, ...(twins.get(file.id) ?? [])].filter((id) => out.has(id))
    for (const id of group) done.add(id)
    const byFold = new Map<string, { fileId: string; part: StatementPart }[]>()
    for (const fileId of group) {
      for (const part of statement.get(fileId) ?? []) {
        const view = out.get(fileId)!.views[part.index]!
        if (view.answer !== null && 'line_by_line' in view.answer) continue
        const fold = foldKeyOf(view.key)
        byFold.set(fold, [...(byFold.get(fold) ?? []), { fileId, part }])
      }
    }
    for (const members of byFold.values()) {
      const views = members.map((m) => out.get(m.fileId)!.views[m.part.index]!)
      const all = (pick: (p: StatementPart) => ShortId[]) => [
        ...new Set(members.flatMap((m) => pick(m.part))),
      ]
      const recorded = all((p) => p.recorded_on).sort()
      const conflict = disagreeing(
        views,
        recorded,
        all((p) => p.placed),
        all((p) => p.ruled),
        all((p) => matchedOf.get(p) ?? []),
      )
      members.forEach((m, i) => {
        const parts = out.get(m.fileId)!
        const view = views[i]!
        let next: PartView = recorded.length > 0 ? { ...view, recorded_on: recorded } : view
        if (conflict !== null) {
          next = { ...next, answer: null, answer_source: null, conflict }
          delete parts.answers[view.key]
        }
        parts.views[m.part.index] = next
      })
    }
  }
}

// ---------- each line's account ----------

/** What a staged line's account is, before it is keyed. */
export type Fate =
  | { kind: 'zero' }
  | { kind: 'ignored_part' }
  | { kind: 'account'; account: ShortId; by: 'part' | 'savings' | 'decision' }
  /**
   * A pocket product's line naming no pocket that nothing assigns yet. `provisional`: the first
   * account by id its file answered for a pocket of the line's product and currency, which it is
   * keyed and looked up under (where an Ignore records it, Task 18); null when there is none.
   */
  | { kind: 'no_pocket'; provisional: ShortId | null; pockets: ShortId[] }
  | { kind: 'no_account' }

/** The account Pavel gave a line with none of its own: `account_id`, or a pocket or account decision written before it existed. */
function decidedAccount(choice: LineChoice | null): ShortId | null {
  if (choice?.account_id) return choice.account_id
  const d = choice?.decision
  return d && (d.kind === 'pocket' || d.kind === 'account') ? d.account_id : null
}

/**
 * Each staged line's account (design §11.2, §11.3): a 0.00 line has none; a part answered
 * "ignore" leaves its lines out; a part answered with an account gives it. A pocket product's
 * line naming no pocket takes Pavel's pocket or account decision, else the pocket whose savings
 * statement in the review holds it (the one pocket account whose savings line `bridgeInReview`
 * pairs with it, tried under each), else it waits. A line of a part not answered yet takes Pavel's
 * account decision, else it waits.
 */
export function fatesOf(
  s: ReviewSnapshot,
  staged: readonly Staged[],
  parts: ReadonlyMap<string, FileParts>,
): Map<string, Fate> {
  const fates = new Map<string, Fate>()
  const unassigned: Staged[] = []
  for (const x of staged) {
    if (isZeroLine(x.line)) {
      fates.set(x.ref, { kind: 'zero' })
      continue
    }
    const answers = parts.get(x.file.id)?.answers ?? {}
    const answer = answers[partKeyOf(x.line)]
    const decided = decidedAccount(x.choice)
    if (answer && 'ignore' in answer) fates.set(x.ref, { kind: 'ignored_part' })
    else if (answer && 'account_id' in answer) {
      fates.set(x.ref, { kind: 'account', account: answer.account_id, by: 'part' })
    } else if (decided) fates.set(x.ref, { kind: 'account', account: decided, by: 'decision' })
    else if (answer && 'line_by_line' in answer) unassigned.push(x)
    else fates.set(x.ref, { kind: 'no_account' })
  }
  if (unassigned.length === 0) return fates

  // A savings statement in the review names the pocket: try the line under each pocket account a
  // savings line is keyed under, and keep the one whose savings line pairs with it.
  const known = staged.filter((x) => fates.get(x.ref)?.kind === 'account')
  const { keyed } = assignOccurrences(known.map((x) => keyInput(x, fates)))
  const lines = new Map<string, ParsedLine>(staged.map((x) => [x.ref, x.line]))
  const savingsAccounts = [
    ...new Set(keyed.filter((k) => k.source === 'revolut-savings-pdf').map((k) => k.account_id)),
  ]
  const currencyOf = new Map(s.accounts.map((a) => [a.id as string, a.balance.currency]))
  for (const x of unassigned) {
    const at = atOrNull(x.line, x.file.zone)
    const claims: ShortId[] = []
    if (at) {
      for (const account of savingsAccounts) {
        if (currencyOf.get(account) !== x.line.currency) continue
        const trial: KeyedLine = {
          ref: x.ref,
          account_id: account,
          source: x.line.source,
          line_key: '',
          occurrence: 1,
          id: '' as UUID,
          line_at: at,
          text_match: '',
          bridges: bridgesOf(x.line, x.file.zone),
        }
        const same = bridgeInReview([...keyed, trial], lines)
        for (const [ref, to] of same) {
          if (to === x.ref && lines.get(ref)?.source === 'revolut-savings-pdf') {
            claims.push(account)
            break
          }
        }
      }
    }
    const pockets = pocketAccountsOf(parts.get(x.file.id)?.answers ?? {}, x.line)
    fates.set(
      x.ref,
      claims.length === 1
        ? { kind: 'account', account: claims[0]!, by: 'savings' }
        : { kind: 'no_pocket', provisional: pockets[0] ?? null, pockets },
    )
  }
  return fates
}

/** The account a line is keyed under: its own, or a no-pocket line's provisional one; null when none. */
export function keyAccountOf(fate: Fate | undefined): ShortId | null {
  if (fate?.kind === 'account') return fate.account
  if (fate?.kind === 'no_pocket') return fate.provisional
  return null
}

function keyInput(x: Staged, fates: ReadonlyMap<string, Fate>): KeyInput {
  return {
    ref: x.ref,
    file_id: x.file.id,
    account_id: keyAccountOf(fates.get(x.ref))!,
    line: x.line,
    zone: x.file.zone,
  }
}

// ---------- keys, copies and the lines of one review that are one bank line ----------

export interface ReviewKeys {
  staged: Staged[]
  parts: Map<string, FileParts>
  fates: Map<string, Fate>
  /** Every line with an account (or a provisional one), keyed (Task 11), copies left out. */
  keyed: Map<string, KeyedLine>
  /** A copy of a line in a second file of the same account and source → the line kept. */
  copies: Map<string, string>
  /**
   * The lesser line of a bridge within the review → the line it is the same bank line as (a PDF
   * or savings line → its CSV line, `bridgeInReview`). The review shows it as that line unless
   * that line was recorded already (`mergedLine`).
   */
  bridged: Map<string, string>
  /** What the table of lines holds for each keyed line (`lookUp` over `ReviewSnapshot.recorded`). */
  found: Map<string, Recorded>
  /**
   * A staged pending line → the staged completed line of its hold, not recorded yet
   * (`holdsInReview`): one payment, which the review shows as the completed line.
   */
  held: Map<string, string>
  /** A staged pending line → the recorded completed line of its hold: recorded replaced by it. */
  replacedBy: Map<string, ImportLine>
  /** A staged pending line → the completed lines, staged or recorded, that may be its hold's, none surely: it waits. */
  maybeHeld: Map<string, HoldCandidate[]>
}

/**
 * A line with what the lines of other sources that are the same bank line add: a CSV line takes
 * an account PDF line's extras (`pdf`: the purchase side, the acceptor, the IBAN, the fee), and the
 * raw fields of each, under its source's name, beside its own (design §7.2). A savings statement's
 * line gives no extras: it has only where it sits on its page (MTKR-321), and taking that would
 * keep out the account PDF's purchase side, fee and card, whichever line came first.
 */
export function mergedLine(line: ParsedLine, lessers: readonly ParsedLine[]): ParsedLine {
  let out = line
  for (const lesser of lessers) {
    if (lesser.source === 'revolut-pdf' && lesser.pdf && out.pdf === null)
      out = { ...out, pdf: lesser.pdf }
    const prefix = lesser.source === 'revolut-pdf' ? 'PDF' : 'Savings statement'
    const raw = { ...out.raw }
    for (const [key, value] of Object.entries(lesser.raw)) raw[`${prefix} ${key}`] = value
    out = { ...out, raw }
  }
  return out
}

/**
 * Keys every line that has an account (design §7), finds the lines of one review that are one
 * bank line in two sources (`bridgeInReview`), and which copy of a line in a second file of the
 * same source is which.
 */
export function reviewKeys(s: ReviewSnapshot, rules: readonly ImportRule[]): ReviewKeys {
  const staged = stagedOf(s)
  const parts = fileParts(s, staged, rules)
  const fates = fatesOf(s, staged, parts)
  const keyable = staged.filter((x) => keyAccountOf(fates.get(x.ref)) !== null)
  const inputs = keyable.map((x) => keyInput(x, fates))
  const { keyed, copies } = assignOccurrences(inputs)
  const byRef = new Map(keyed.map((k) => [k.ref, k]))
  const original = new Map<string, ParsedLine>(staged.map((x) => [x.ref, x.line]))

  const copyOf = new Map<string, string>()
  // A copy is the line of the same account, source and key with the same number in its own file.
  if (copies.length > 0) {
    const copySet = new Set(copies)
    const groups = new Map<string, KeyInput[]>()
    for (const input of inputs) {
      const id = JSON.stringify([
        input.account_id,
        input.line.source,
        lineKeyOf(input.line, input.zone),
      ])
      groups.set(id, [...(groups.get(id) ?? []), input])
    }
    for (const items of groups.values()) {
      if (!items.some((i) => copySet.has(i.ref))) continue
      const numbered = new Map<string, number>()
      const perFile = new Map<string, KeyInput[]>()
      for (const i of items) perFile.set(i.file_id, [...(perFile.get(i.file_id) ?? []), i])
      for (const fileItems of perFile.values()) {
        fileItems
          .sort(
            (a, b) =>
              compareBalance(a.line.balance, b.line.balance) || a.line.position - b.line.position,
          )
          .forEach((i, n) => numbered.set(i.ref, n + 1))
      }
      for (const i of items) {
        if (!copySet.has(i.ref)) continue
        const keeper = items.find(
          (k) => !copySet.has(k.ref) && byRef.get(k.ref)?.occurrence === numbered.get(i.ref),
        )
        if (keeper) copyOf.set(i.ref, keeper.ref)
      }
    }
  }

  const bridged = bridgeInReview(keyed, original)
  const fileOfRef = new Map(staged.map((x) => [x.ref, x.file.id as string]))
  // The files that hold a copy of each line (MATCH-12.9).
  const copiesInRef = new Map<string, Set<string>>()
  for (const [copy, keeper] of copyOf) {
    copiesInRef.set(keeper, (copiesInRef.get(keeper) ?? new Set()).add(fileOfRef.get(copy)!))
  }
  const leftLines = new Map(
    s.files.map((f) => [f.id as string, new Set<string>(f.left_lines ?? [])]),
  )
  const none = new Set<string>()
  // What the table of lines holds for each line (a line naming no pocket is also looked up under
  // the pocket accounts its file answered), and the staged lines of one hold.
  const { found, holds } = lookUpReview(
    keyed,
    original,
    s.recorded,
    DEFAULT_TOLERANCES,
    new Map(
      keyable
        .filter((x) => x.line.pocket === null)
        .map((x) => [x.ref, pocketAccountsOf(parts.get(x.file.id)?.answers ?? {}, x.line)]),
    ),
    new Set(bridged.keys()),
    (ref) => fileOfRef.get(ref)!,
    (ref) => copiesInRef.get(ref) ?? none,
    (ref) => leftLines.get(fileOfRef.get(ref)!) ?? none,
    (fileId) => leftLines.get(fileId) ?? none,
  )
  return {
    staged,
    parts,
    fates,
    keyed: byRef,
    copies: copyOf,
    bridged,
    found,
    held: holds.held,
    replacedBy: holds.replacedBy,
    maybeHeld: holds.maybe,
  }
}

function compareBalance(a: MoneyAmount | null, b: MoneyAmount | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1
  const scale = Math.max(a.scale, b.scale)
  const x = BigInt(a.value) * 10n ** BigInt(scale - a.scale)
  const y = BigInt(b.value) * 10n ** BigInt(scale - b.scale)
  return x < y ? -1 : x > y ? 1 : 0
}

const identitiesBySnapshot = new WeakMap<ReviewSnapshot, FileIdentities>()

/**
 * Whose statement each file is and which files show one account's lines (`fileIdentities`, MTKR-324),
 * over the staged lines of the files in review: worked out once per snapshot, which the review's
 * setup and the account question both read.
 */
export function identitiesOf(s: ReviewSnapshot): FileIdentities {
  let found = identitiesBySnapshot.get(s)
  if (found === undefined) {
    found = fileIdentities(s.files, s.lines)
    identitiesBySnapshot.set(s, found)
  }
  return found
}

/** The view of each file's parts and answers, for the account question (`StagedFileView.parts`). */
export function partViews(s: ReviewSnapshot, rules: readonly ImportRule[]): Map<UUID, PartView[]> {
  const parts = fileParts(s, stagedOf(s), rules)
  return new Map([...parts].map(([id, p]) => [id as UUID, p.views]))
}

/** Whether a part of a file is decided line by line (`isLineByLine`). */
export function lineByLine(parts: FileParts, key: PartKey): boolean {
  const part = parts.shapes.find((p) => p.key === key)
  return part !== undefined && isLineByLine(part, parts.shapes)
}

export { compareText }

/** The review's start: tag ids through merges, the rules so resolved, and every line's account and key. */
export interface Setup {
  resolve: (id: ShortId) => ShortId | null
  rules: ImportRule[]
  keys: ReviewKeys
}

export function setupOf(s: ReviewSnapshot): Setup {
  const resolve = tagResolver(s.tags)
  const rules = resolvedRules(s.rules, resolve)
  return { resolve, rules, keys: reviewKeys(s, rules) }
}
