import { moneyAmount, type MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { Account, ImportRule } from '../db/types'
import type {
  AccountHints,
  ParsedLine,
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

/** Leader must beat the runner-up by this much to answer a part without asking. */
const LEAD = 20

export interface RankInput {
  hints: AccountHints
  part: { key: PartKey; product: string; currency: string; pocket: string | null }
  recorded: ShortId[]
  continues: ShortId[]
  rules: readonly ImportRule[]
  accounts: readonly Account[]
}

function partRules(rules: readonly ImportRule[], key: PartKey): ImportRule[] {
  return rules.filter(
    (r) => r.deleted_at_utc === null && r.pattern.type === 'part' && r.pattern.part === key,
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
export function rankAccounts(input: RankInput): RankedAccount[] {
  const { hints, part, recorded, continues, rules, accounts } = input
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
    partRules(rules, part.key).flatMap((r) => (r.outcome.account_id ? [r.outcome.account_id] : [])),
  )
  const fileName = lower(hints.file_name)

  const ranked = accounts
    .filter(
      (a) =>
        a.deleted_at_utc === null &&
        a.archived_at_utc === null &&
        a.balance.currency === part.currency,
    )
    .map((a): RankedAccount => {
      let score = 0
      const reasons: string[] = []
      const add = (key: keyof typeof ACCOUNT_SCORE) => {
        score += ACCOUNT_SCORE[key]
        reasons.push(ACCOUNT_REASON[key])
      }
      if (recorded.includes(a.id)) add('recorded')
      if (identifierAccounts.has(a.id)) add('identifier')
      if (continues.includes(a.id)) add('balance')
      if (ruleAccounts.has(a.id)) add('rule')
      const name = lower(a.name)
      if (part.pocket !== null && name !== '' && name === lower(part.pocket)) add('sameName')
      if (name !== '' && fileName.includes(name)) add('fileName')
      return { account_id: a.id, score, reasons }
    })
  // Array.prototype.sort is stable: equal scores keep the order of `accounts`.
  return ranked.sort((x, y) => y.score - x.score)
}

/**
 * The answer the ranking gives a part without asking, and where it comes from:
 * an ignore rule naming the part; the top account when it has recorded lines, an
 * identifier or a continuing balance among its reasons and leads the next by at
 * least 20; or the one account that exactly one part rule names. Else none.
 */
export function answerFromRanking(
  ranked: readonly RankedAccount[],
  rules: readonly ImportRule[],
  key: PartKey,
): Pick<PartView, 'answer' | 'answer_source'> {
  const named = partRules(rules, key)
  if (named.some((r) => r.outcome.ignore === true)) {
    return { answer: { ignore: true }, answer_source: 'rule' }
  }
  const [top, next] = ranked
  if (top) {
    const lead = top.score - (next?.score ?? 0)
    const source = (['recorded', 'identifier', 'balance'] as const).find((k) =>
      top.reasons.includes(ACCOUNT_REASON[k]),
    )
    if (source && lead >= LEAD) {
      return { answer: { account_id: top.account_id }, answer_source: source }
    }
  }
  const accountRules = named.filter((r) => r.outcome.account_id)
  const only = accountRules.length === 1 ? accountRules[0]!.outcome.account_id! : null
  if (only && ranked.some((r) => r.account_id === only)) {
    return { answer: { account_id: only }, answer_source: 'rule' }
  }
  return { answer: null, answer_source: null }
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
  return moneyAmount(at(after) - at(first.amount) + at(first.fee), scale, after.currency)
}
