import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { Account, ImportRule } from '../db/types'
import { identitiesDiffer, mergeIdentities, sameIdentity, type FileIdentity } from './identity'
import { isLineByLine, ruleKeyOf, type PartShape } from './parts'
import type {
  AccountHints,
  ParsedLine,
  PartAnswer,
  PartKey,
  PartView,
  RankedAccount,
} from './types'

/** What each piece of evidence adds to an account's score (design §11.2). */
export const ACCOUNT_SCORE = {
  recorded: 100,
  identifier: 90,
  balance: 80,
  rule: 60,
  sameName: 30,
  fileName: 10,
} as const

/** The words the account question shows for each piece of evidence. */
export const ACCOUNT_REASON = {
  recorded: 'Lines of this part are already recorded under it',
  identifier: 'Your rule names this IBAN or card',
  balance: "The file's opening balance continues its balance",
  rule: 'Your rule',
  sameName: 'Named like the pocket',
  fileName: 'The file name names it',
} as const

/** The kinds of evidence that add to a score; `reasons` are only their words. */
export type AccountEvidence = keyof typeof ACCOUNT_SCORE

/** A ranked account that also keeps its evidence in structured form. */
export interface ScoredAccount extends RankedAccount {
  evidence: AccountEvidence[]
}

/** A file name shorter than this never names an account (too many false hits). */
const MIN_FILE_NAME_MATCH = 3

/** Leader must beat the runner-up by this much to answer a part without asking. */
const LEAD = 20

export interface RankInput {
  hints: AccountHints
  part: { key: PartKey; product: string; currency: string; pocket: string | null }
  recorded: ShortId[]
  continues: ShortId[]
  rules: readonly ImportRule[]
  accounts: readonly Account[]
  /** Whose statement the file is (`fileIdentities`); null or absent when it does not say. */
  identity?: FileIdentity | null
  /**
   * What a CSV alone's balance or its Current's answer says of it (`loneCsvVerdict`), also its
   * Current's answer once an Import took some of its lines (STMT-03.27); absent for any other file.
   */
  lone?: LoneCsv
}

/** The identity a part rule was answered for; null when it keeps none. */
function identityOfRule(rule: ImportRule): FileIdentity | null {
  return rule.pattern.type === 'part' ? (rule.pattern.identity ?? null) : null
}

/** The live part rules of a part's question (`ruleKeyOf`). */
function rulesOfQuestion(rules: readonly ImportRule[], key: PartKey): ImportRule[] {
  const question = ruleKeyOf(key)
  return rules.filter(
    (r) =>
      r.deleted_at_utc === null &&
      r.pattern.type === 'part' &&
      ruleKeyOf(r.pattern.part) === question,
  )
}

/** Whether two of the identities differ: rules of two statements (one with an IBAN and one naming only its holder, a savings statement's, are one statement). */
function twoStatements(identities: readonly FileIdentity[]): boolean {
  return identities.some((a, i) => identities.slice(i + 1).some((b) => identitiesDiffer(a, b)))
}

/**
 * What a CSV that does not say whose it is (no PDF of it in the review) shows by its balance
 * (MTKR-330, STMT-03.22). Its opening is the balance before its first line that carries one, a
 * Current line (`firstBalanceLine`); the pockets and Savings share one balance and have none of
 * their own, and a CSV is one holder's, so the Current's opening speaks for every part.
 * - `vouched`: the CSV is the statement of `account_id`, its Current account (`statementOf`):
 *   the user answered its Current with that account (`given`), whatever the balance; or it
 *   continues exactly that one account and a rule names it, one of the Current's question
 *   (`anchor`) or a part rule kept from a CSV alone with that Current account (`via`). `identity`
 *   is the one the Current rules naming the account were kept for (null when they keep none, or
 *   two that differ); `others` are the statements the question's other rules were kept for, naming
 *   another account: never the CSV's.
 * - `cannot_tell`: the balance cannot tell its account: it opens at exactly 0.00 (a first
 *   statement, or an account emptied: a 0.00 continues any account at 0.00), continues two
 *   accounts or more, or continues none while an account a rule names has no rows before it yet
 *   (no balance to compare). Every part of the CSV is asked with no account pre-picked (Pavel: "In
 *   the odd case it is the same, ask the user to manually provide the account we're importing").
 * - `not_vouched`: anything else (it continues no rule's account, the file has no balance, or the
 *   user answered its Current with "Ignore these lines"): the parts are asked, their rules'
 *   accounts suggested.
 */
export type LoneCsv =
  | {
      kind: 'vouched'
      anchor: PartKey
      account_id: ShortId
      identity: FileIdentity | null
      others: FileIdentity[]
    }
  | { kind: 'cannot_tell' }
  | { kind: 'not_vouched' }

export function loneCsvVerdict(input: {
  rules: readonly ImportRule[]
  /** The part holding the CSV's first balance (its Current); null when no line carries one. */
  anchor: PartKey | null
  /** The accounts whose balance before that line the opening continues, empty ones left out. */
  continues: readonly ShortId[]
  /** The live accounts of its currency with no row (transaction or correction) before that line. */
  empty: readonly ShortId[]
  /** Whether the opening is exactly 0.00. */
  zero?: boolean
  /**
   * The answer the user gave its Current in the question, and the Current's part (MTKR-330): it
   * says whose the CSV is, whatever the balance. Absent while he gave none.
   */
  given?: { key: PartKey; answer: PartAnswer }
}): LoneCsv {
  const { rules, anchor, continues, empty, zero = false, given } = input
  if (given !== undefined) {
    return 'account_id' in given.answer
      ? statementOf(rules, given.key, given.answer.account_id)
      : { kind: 'not_vouched' }
  }
  if (anchor === null) return { kind: 'not_vouched' }
  if (zero || continues.length > 1) return { kind: 'cannot_tell' }
  const named = rulesOfQuestion(rules, anchor).filter((r) => r.outcome.account_id)
  const [account] = continues
  if (account === undefined) {
    return named.some((r) => empty.includes(r.outcome.account_id!))
      ? { kind: 'cannot_tell' }
      : { kind: 'not_vouched' }
  }
  // A part rule kept from a CSV alone whose Current was this account says it had its parts.
  const vouching =
    named.some((r) => r.outcome.account_id === account) ||
    rules.some((r) => r.deleted_at_utc === null && viaOf(r) === account)
  return vouching ? statementOf(rules, anchor, account) : { kind: 'not_vouched' }
}

/** The Current account of the CSV alone a part rule was kept from (`pattern.via`); undefined for none. */
function viaOf(rule: ImportRule): ShortId | undefined {
  return rule.pattern.type === 'part' ? rule.pattern.via : undefined
}

/**
 * The statement of a CSV alone whose Current is `account` (`LoneCsv`, `vouched`): `identity`, the
 * one the live rules of the Current's question (`anchor`) naming the account were kept for (null
 * when they keep none, or two that differ), and `others`, those the question's rules naming another
 * account were kept for.
 */
export function statementOf(
  rules: readonly ImportRule[],
  anchor: PartKey,
  account: ShortId,
): Extract<LoneCsv, { kind: 'vouched' }> {
  const named = rulesOfQuestion(rules, anchor).filter((r) => r.outcome.account_id)
  const kept = named
    .filter((r) => r.outcome.account_id === account)
    .flatMap((r) => identityOfRule(r) ?? [])
  const identity = twoStatements(kept) ? null : mergeIdentities(kept)
  const others: FileIdentity[] = []
  for (const r of named) {
    const other = identityOfRule(r)
    if (r.outcome.account_id === account || other === null) continue
    if (identity !== null && !identitiesDiffer(other, identity)) continue
    if (!others.some((o) => sameIdentity(o, other))) others.push(other)
  }
  return { kind: 'vouched', anchor, account_id: account, identity, others }
}

/**
 * The live part rules of a part's question and what they may do for a file whose statement is
 * `identity` (MTKR-324). A part's question is its `ruleKeyOf`: a Revolut CSV's and account PDF's
 * same part are one, and a rule kept under either source's own key before counts for both.
 * - `answering`, the rules that may answer the part without asking:
 *   - for a file that says whose it is, those kept for an identity that does not differ from it
 *     (a rule that keeps none, answered before identities were kept or for a CSV alone, never does);
 *   - for a CSV that does not say (`lone`, STMT-03.22), none unless its balance or its Current's
 *     answer vouched for it;
 *     then, for its Current, the rules naming the account it continues, and for its other parts
 *     only the rules of that account's statement (`ofStatement`), while they keep no two
 *     identities that differ;
 *   - for another file that does not say (a PDF whose header gave no IBAN and no holder), every
 *     one while the rules keep no two identities that differ, none once they do (two people's
 *     statements have the same parts).
 * - `ranking`, the rules that add their account's score: all but those kept for an identity
 *   that differs, and, for a CSV alone its balance or its Current's answer vouched for, those known
 *   to be another statement's (`ofAnotherStatement`: kept with another Current account, or for
 *   another holder's identity). Another holder's or another IBAN's statement is never helped by them.
 */
export function partRulesFor(
  rules: readonly ImportRule[],
  key: PartKey,
  identity: FileIdentity | null = null,
  lone?: LoneCsv,
): { answering: ImportRule[]; ranking: ImportRule[] } {
  const all = rulesOfQuestion(rules, key)
  const ranking = all.filter(
    (r) =>
      !identitiesDiffer(identityOfRule(r), identity) &&
      !(lone?.kind === 'vouched' && ofAnotherStatement(r, lone)),
  )
  if (identity !== null) {
    return { answering: ranking.filter((r) => identityOfRule(r) !== null), ranking }
  }
  if (lone !== undefined && lone.kind !== 'vouched') return { answering: [], ranking }
  const candidates =
    lone === undefined
      ? all
      : ruleKeyOf(key) === ruleKeyOf(lone.anchor)
        ? all.filter((r) => r.outcome.account_id === lone.account_id)
        : all.filter((r) => ofStatement(r, lone))
  const two = twoStatements(candidates.flatMap((r) => identityOfRule(r) ?? []))
  return { answering: two ? [] : candidates, ranking }
}

/**
 * Whether a rule of another part than the Current is of the statement a CSV alone's balance
 * vouched for (MTKR-330, STMT-03.22): one kept from a CSV alone with that Current account
 * (`via`), or one kept for the identity the Current rules naming that account were kept for (and
 * none other's). A rule kept with neither, before statements were kept, cannot tell whose it is.
 */
export function ofStatement(
  rule: ImportRule,
  lone: Extract<LoneCsv, { kind: 'vouched' }>,
): boolean {
  const via = viaOf(rule)
  if (via !== undefined) return via === lone.account_id
  const own = identityOfRule(rule)
  return (
    own !== null &&
    lone.identity !== null &&
    !identitiesDiffer(own, lone.identity) &&
    !lone.others.some((o) => !identitiesDiffer(o, own))
  )
}

/**
 * Whether a rule is known to be another statement's than the one a CSV alone was vouched for
 * (STMT-03.16, STMT-03.22): kept from a CSV alone with another Current account (`via`), or for an
 * identity that differs from the statement's, or that is one of `others` (the statements whose
 * Current rules name another account). A rule of an identity nothing places is not known to be.
 */
function ofAnotherStatement(rule: ImportRule, lone: Extract<LoneCsv, { kind: 'vouched' }>): boolean {
  const via = viaOf(rule)
  if (via !== undefined) return via !== lone.account_id
  const own = identityOfRule(rule)
  if (own === null) return false
  return (
    (lone.identity !== null && identitiesDiffer(own, lone.identity)) ||
    lone.others.some((o) => !identitiesDiffer(o, own))
  )
}

const compact = (s: string) => s.replace(/\s+/g, '').toUpperCase()
const lower = (s: string) => s.trim().toLowerCase()

/**
 * The app's live accounts in the part's currency, best first, each with the
 * reasons it scored: lines already recorded under it, an identifier rule that
 * names the header's IBAN or card, an opening balance that continues its
 * balance, a part rule, a name like the pocket's, the file name naming it.
 * A scored list; nothing is learned. Equal scores keep the order of `accounts`.
 */
export function rankAccounts(input: RankInput): ScoredAccount[] {
  const { hints, part, recorded, continues, rules, accounts, identity = null, lone } = input
  const identifiers = [hints.iban, hints.card].filter((x): x is string => !!x).map(compact)
  const live = rules.filter((r) => r.deleted_at_utc === null)
  const identifierAccounts = new Set(
    live.flatMap((r) =>
      r.pattern.type === 'identifier' &&
      identifiers.includes(compact(r.pattern.identifier)) &&
      r.outcome.account_id
        ? [r.outcome.account_id]
        : [],
    ),
  )
  const ruleAccounts = new Set(
    partRulesFor(rules, part.key, identity, lone).ranking.flatMap((r) =>
      r.outcome.account_id ? [r.outcome.account_id] : [],
    ),
  )
  const fileName = lower(hints.file_name)

  const ranked = accounts
    .filter(
      (a) =>
        a.deleted_at_utc === null &&
        a.archived_at_utc === null &&
        a.balance.currency === part.currency,
    )
    .map((a): ScoredAccount => {
      let score = 0
      const reasons: string[] = []
      const evidence: AccountEvidence[] = []
      const add = (key: AccountEvidence) => {
        score += ACCOUNT_SCORE[key]
        reasons.push(ACCOUNT_REASON[key])
        evidence.push(key)
      }
      if (recorded.includes(a.id)) add('recorded')
      if (identifierAccounts.has(a.id)) add('identifier')
      if (continues.includes(a.id)) add('balance')
      if (ruleAccounts.has(a.id)) add('rule')
      const name = lower(a.name)
      if (part.pocket !== null && name !== '' && name === lower(part.pocket)) add('sameName')
      if (name.length >= MIN_FILE_NAME_MATCH && fileName.includes(name)) add('fileName')
      return { account_id: a.id, score, reasons, evidence }
    })
  // Array.prototype.sort is stable: equal scores keep the order of `accounts`.
  return ranked.sort((x, y) => y.score - x.score)
}

/**
 * The answer the ranking gives a part without asking, and where it comes from:
 * an ignore rule naming the part (none at all when another rule of it names an
 * account: the part is asked); the top account when it has recorded lines, an
 * identifier or a continuing balance among its reasons and leads the next by at
 * least 20; or the one account that the part rules name. Else none. Only the
 * rules that may answer a file of `identity` count (`partRulesFor`, with `lone` for a CSV that
 * does not say whose it is); when its balance cannot tell (`cannot_tell`), a continuing balance
 * answers nothing either, since a rule's score would decide between two accounts it continues.
 */
export function answerFromRanking(
  ranked: readonly (RankedAccount & { evidence?: readonly AccountEvidence[] })[],
  rules: readonly ImportRule[],
  key: PartKey,
  identity: FileIdentity | null = null,
  lone?: LoneCsv,
): Pick<PartView, 'answer' | 'answer_source'> {
  const named = partRulesFor(rules, key, identity, lone).answering
  if (named.some((r) => r.outcome.ignore === true)) {
    // An ignore rule and an account's for one question disagree (two answers for one statement,
    // or the CSV's and the PDF's kept apart before): the part is asked.
    if (named.some((r) => r.outcome.account_id)) return { answer: null, answer_source: null }
    return { answer: { ignore: true }, answer_source: 'rule' }
  }
  const [top, next] = ranked
  if (top) {
    const lead = top.score - (next?.score ?? 0)
    const strong =
      lone?.kind === 'cannot_tell'
        ? (['recorded', 'identifier'] as const)
        : (['recorded', 'identifier', 'balance'] as const)
    const source = strong.find((k) => top.evidence?.includes(k))
    if (source && lead >= LEAD) {
      return { answer: { account_id: top.account_id }, answer_source: source }
    }
  }
  // One account named by several rules is still one account.
  const named_accounts = [...new Set(named.flatMap((r) => r.outcome.account_id ?? []))]
  const only = named_accounts.length === 1 ? named_accounts[0]! : null
  if (only && ranked.some((r) => r.account_id === only)) {
    return { answer: { account_id: only }, answer_source: 'rule' }
  }
  return { answer: null, answer_source: null }
}

/**
 * Answers a part completely: the lines of a pocket product that name no pocket
 * are decided line by line (design §11.3); any other part gets what
 * `answerFromRanking` gives (an ignore rule first). The one call for the review.
 */
export function answerPart(
  part: PartShape,
  allParts: readonly PartShape[],
  ranked: readonly (RankedAccount & { evidence?: readonly AccountEvidence[] })[],
  rules: readonly ImportRule[],
  identity: FileIdentity | null = null,
  lone?: LoneCsv,
): Pick<PartView, 'answer' | 'answer_source'> {
  if (isLineByLine(part, allParts)) {
    return { answer: { line_by_line: true }, answer_source: null }
  }
  return answerFromRanking(ranked, rules, part.key, identity, lone)
}

/**
 * The balance before the first line that carries one, worked out from the
 * balance after it (`hints.first_balance`): the balance after a line is the one
 * before plus its amount minus its fee. Null when no line carries it. The caller
 * compares it with each account's balance at that moment to fill `continues`.
 */
export function openingBalance(
  hints: AccountHints,
  lines: readonly ParsedLine[],
  rule: { feeOnTop: boolean },
): MoneyAmount | null {
  const after = hints.first_balance
  if (!after) return null
  const first = lines.find(
    (l) =>
      l.balance !== null &&
      l.balance.currency === after.currency &&
      l.balance.value * 10 ** after.scale === after.value * 10 ** l.balance.scale,
  )
  if (!first) return null
  const scale = Math.max(after.scale, first.amount.scale, first.fee.scale)
  const at = (m: MoneyAmount) => m.value * 10 ** (scale - m.scale)
  if (first.amount.currency !== after.currency) return null
  return moneyAmount(
    at(after) - at(first.amount) + (rule.feeOnTop ? at(first.fee) : 0),
    scale,
    after.currency,
  )
}
