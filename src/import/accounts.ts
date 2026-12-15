import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { Account, ImportRule } from '../db/types'
import { identitiesDiffer, type FileIdentity } from './identity'
import { isLineByLine, ruleKeyOf, type PartShape } from './parts'
import type { AccountHints, ParsedLine, PartKey, PartView, RankedAccount } from './types'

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
}

/** The identity a part rule was answered for; null when it keeps none. */
function identityOfRule(rule: ImportRule): FileIdentity | null {
  return rule.pattern.type === 'part' ? (rule.pattern.identity ?? null) : null
}

/**
 * The live part rules of a part's question and what they may do for a file whose statement is
 * `identity` (MTKR-324). A part's question is its `ruleKeyOf`: a Revolut CSV's and account PDF's
 * same part are one, and a rule kept under either source's own key before counts for both.
 * - `answering`, the rules that may answer the part without asking: for a file that says whose it
 *   is, those kept for an identity that does not differ from it (a rule that keeps none, answered
 *   before identities were kept or for a CSV alone, never does); for a file that does not say (a
 *   CSV with no PDF of it in the review), every one while the rules keep no two identities that
 *   differ, none once they do (two people's statements have the same parts).
 * - `ranking`, the rules that add their account's score: all but those kept for an identity
 *   that differs. Another holder's or another IBAN's statement is never helped by them.
 */
export function partRulesFor(
  rules: readonly ImportRule[],
  key: PartKey,
  identity: FileIdentity | null = null,
): { answering: ImportRule[]; ranking: ImportRule[] } {
  const question = ruleKeyOf(key)
  const all = rules.filter(
    (r) =>
      r.deleted_at_utc === null &&
      r.pattern.type === 'part' &&
      ruleKeyOf(r.pattern.part) === question,
  )
  const ranking = all.filter((r) => !identitiesDiffer(identityOfRule(r), identity))
  if (identity !== null) {
    return { answering: ranking.filter((r) => identityOfRule(r) !== null), ranking }
  }
  // Two statements: two identities that differ (one with an IBAN and one naming only its holder,
  // a savings statement's, are one statement).
  const kept = all.flatMap((r) => identityOfRule(r) ?? [])
  const two = kept.some((a, i) => kept.slice(i + 1).some((b) => identitiesDiffer(a, b)))
  return { answering: two ? [] : all, ranking }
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
  const { hints, part, recorded, continues, rules, accounts, identity = null } = input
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
    partRulesFor(rules, part.key, identity).ranking.flatMap((r) =>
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
 * rules that may answer a file of `identity` count (`partRulesFor`).
 */
export function answerFromRanking(
  ranked: readonly (RankedAccount & { evidence?: readonly AccountEvidence[] })[],
  rules: readonly ImportRule[],
  key: PartKey,
  identity: FileIdentity | null = null,
): Pick<PartView, 'answer' | 'answer_source'> {
  const named = partRulesFor(rules, key, identity).answering
  if (named.some((r) => r.outcome.ignore === true)) {
    // An ignore rule and an account's for one question disagree (two answers for one statement,
    // or the CSV's and the PDF's kept apart before): the part is asked.
    if (named.some((r) => r.outcome.account_id)) return { answer: null, answer_source: null }
    return { answer: { ignore: true }, answer_source: 'rule' }
  }
  const [top, next] = ranked
  if (top) {
    const lead = top.score - (next?.score ?? 0)
    const source = (['recorded', 'identifier', 'balance'] as const).find((k) =>
      top.evidence?.includes(k),
    )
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
): Pick<PartView, 'answer' | 'answer_source'> {
  if (isLineByLine(part, allParts)) {
    return { answer: { line_by_line: true }, answer_source: null }
  }
  return answerFromRanking(ranked, rules, part.key, identity)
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
