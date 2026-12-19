// The MoneyLover account question's logic (moneylover design §3.1; MLOVER-02.1–02.7). Each
// MoneyLover account of an export is a part (`partsOf`: its product is the MoneyLover account), asked
// as a Revolut part is, with none of a statement's answering (no identity, no opening balance, no
// `via`, no CSV alone). Its answer is Pavel's staged one, else its part rule, else a pre-pick from
// the account's name and the lines recorded for its rows. Pure.

import type { Account, ImportLine, ImportRule } from '../../db/types'
import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import { ruleId, type ImportRuleInput } from '../../db/repositories/ImportRulesRepository'
import { ACCOUNT_SCORE } from '../accounts'
import { recordedRefusal } from '../oneStatement'
import { partKeyOf, partsOf, sameAnswer, type PartShape } from '../parts'
import type { ReviewSnapshot } from '../reviewSetup'
import type {
  MoneyLoverMode,
  ParsedLine,
  PartAnswer,
  PartKey,
  PartView,
  RankedAccount,
  StagedFile,
} from '../types'
import { mlContent, mlLineKey } from './keys'
import { MONEYLOVER_SOURCE } from './types'

/** The words the account question shows for each piece of evidence on a MoneyLover part. */
export const ML_ACCOUNT_REASON = {
  recorded: 'Rows of this MoneyLover account were imported to it',
  sameName: 'Named like the MoneyLover account',
} as const

/** A row's content with its MoneyLover account aside: note, category, event, Exclude Report (`mlContent`). */
const contentAside = (raw: Record<string, unknown>): string => mlContent({ ...raw, Account: '' })

/** The MoneyLover account a recorded line's row was in when it was recorded (`raw.Account`). */
const accountIn = (raw: Record<string, unknown>): string =>
  typeof raw['Account'] === 'string' ? raw['Account'] : ''

const lower = (s: string) => s.trim().toLowerCase()

const usable = (a: Account, currency: string) =>
  a.deleted_at_utc === null && a.archived_at_utc === null && a.balance.currency === currency

/**
 * The live MoneyLover lines that hold a live row (`rows`), by their key and content with the
 * MoneyLover account aside. A `replaced` line is left out: the line that replaced it holds its row
 * now (R8, R8a). A line recorded as ignored, or whose row was deleted since, holds no row its rows
 * could come in again beside.
 */
function recordedIndex(
  recorded: readonly ImportLine[],
  liveRows: ReadonlySet<UUID>,
): Map<string, ImportLine[]> {
  const index = new Map<string, ImportLine[]>()
  for (const r of recorded) {
    if (r.deleted_at_utc !== null || r.source !== MONEYLOVER_SOURCE) continue
    if (r.state === 'replaced' || r.transaction_id === null || !liveRows.has(r.transaction_id))
      continue
    const at = `${r.line_key}\n${contentAside(r.raw)}`
    const held = index.get(at)
    if (held) held.push(r)
    else index.set(at, [r])
  }
  return index
}

/**
 * The app accounts a part's rows are recorded under already (MLOVER-02.4, MLOVER-02.5): those of
 * the lines (`recordedIndex`) of one of its rows' key and content, the MoneyLover account aside, so
 * a renamed account's rows are recognised. A line recorded from a MoneyLover account this file still
 * holds as another part is that part's, never this one's: an identical row on two MoneyLover
 * accounts, or a row moved from one to the other (R8a). One such line binds the part. Sorted.
 */
function recordedOnOf(
  lines: readonly ParsedLine[],
  product: string,
  others: ReadonlySet<string>,
  index: ReadonlyMap<string, readonly ImportLine[]>,
): ShortId[] {
  const out = new Set<ShortId>()
  for (const line of lines) {
    for (const r of index.get(`${mlLineKey(line)}\n${contentAside(line.raw)}`) ?? []) {
      const was = accountIn(r.raw)
      if (was !== product && others.has(was)) continue
      out.add(r.account_id)
    }
  }
  return [...out].sort()
}

/**
 * The app's accounts a part suggests, best first: live, not archived, in the part's currency, and
 * with evidence (rows recorded under it, a name like the MoneyLover account's). An account with no
 * evidence is not listed (the picker offers every account apart). Equal scores keep the order of
 * `accounts`.
 */
function rankedOf(
  part: PartShape,
  recordedOn: readonly ShortId[],
  accounts: readonly Account[],
): RankedAccount[] {
  const name = lower(part.product)
  const ranked = accounts
    .filter((a) => usable(a, part.currency))
    .map((a): RankedAccount => {
      let score = 0
      const reasons: string[] = []
      if (recordedOn.includes(a.id)) {
        score += ACCOUNT_SCORE.recorded
        reasons.push(ML_ACCOUNT_REASON.recorded)
      }
      if (name !== '' && lower(a.name) === name) {
        score += ACCOUNT_SCORE.sameName
        reasons.push(ML_ACCOUNT_REASON.sameName)
      }
      return { account_id: a.id, score, reasons }
    })
    .filter((r) => r.score > 0)
  // Array.prototype.sort is stable: equal scores keep the order of `accounts`.
  return ranked.sort((x, y) => y.score - x.score)
}

/**
 * The mode an account is pre-picked with (design §3.1): Augment when it has bank statement lines
 * recorded, Add when it is a cash account, else none (the part is pre-picked Ignore).
 */
function preMode(
  account: Account | undefined,
  statementDays: ReadonlyMap<ShortId, string>,
): MoneyLoverMode | null {
  if (account === undefined) return null
  if (statementDays.has(account.id)) return 'augment'
  return account.is_cash ? 'add' : null
}

/**
 * The distinct answers of the live part rules of a part (`s.rules`: the live rules overlaid by the
 * staged ones), in their order. A rule naming an account that is deleted, archived or in another
 * currency answers nothing; one kept with no mode takes the pre-pick's, else Augment.
 */
function ruledAnswers(
  rules: readonly ImportRule[],
  part: PartShape,
  byId: ReadonlyMap<ShortId, Account>,
  statementDays: ReadonlyMap<ShortId, string>,
): PartAnswer[] {
  const out: PartAnswer[] = []
  for (const r of rules) {
    if (r.deleted_at_utc !== null || r.pattern.type !== 'part' || r.pattern.part !== part.key)
      continue
    let answer: PartAnswer | null = null
    if (r.outcome.ignore === true) answer = { ignore: true }
    else if (r.outcome.account_id !== undefined) {
      const account = byId.get(r.outcome.account_id)
      if (account !== undefined && usable(account, part.currency))
        answer = {
          account_id: account.id,
          mode: r.outcome.mode ?? preMode(account, statementDays) ?? 'augment',
        }
    }
    if (answer !== null && !out.some((a) => sameAnswer(a, answer))) out.push(answer)
  }
  return out
}

type Answered = Pick<PartView, 'answer' | 'answer_source' | 'conflict'>

/**
 * A part's answer: Pavel's staged one ('asked'); else its live part rule's ('rule'), none when two
 * rules answer it differently (two devices before a sync, MLOVER-02.7: asked, naming both); else the
 * pre-pick ('suggested'): the one account ranked first, among those its rows are recorded under when
 * there are any, with its mode, and Ignore when that account has neither statement lines nor cash,
 * or when nothing (or a tie) suggests one. An account answer other than the accounts its rows are
 * recorded under is asked, naming them (bound once recorded, MLOVER-02.4).
 */
function answerOf(
  file: StagedFile,
  part: PartShape,
  ranked: readonly RankedAccount[],
  recordedOn: readonly ShortId[],
  rules: readonly ImportRule[],
  byId: ReadonlyMap<ShortId, Account>,
  statementDays: ReadonlyMap<ShortId, string>,
): Answered {
  const given = file.answers[part.key]
  let answered: Answered
  if (given !== undefined) answered = { answer: given, answer_source: 'asked' }
  else {
    const ruled = ruledAnswers(rules, part, byId, statementDays)
    if (ruled.length > 1) return { answer: null, answer_source: null, conflict: ruled }
    if (ruled.length === 1) answered = { answer: ruled[0]!, answer_source: 'rule' }
    else {
      const pool =
        recordedOn.length > 0 ? ranked.filter((r) => recordedOn.includes(r.account_id)) : ranked
      const [top, next] = pool
      const clear = top !== undefined && (next === undefined || next.score < top.score)
      const mode = clear ? preMode(byId.get(top.account_id), statementDays) : null
      return {
        answer: mode === null ? { ignore: true } : { account_id: top!.account_id, mode },
        answer_source: 'suggested',
      }
    }
  }
  const answer = answered.answer
  if (
    answer !== null &&
    'account_id' in answer &&
    recordedOn.length > 0 &&
    !recordedOn.includes(answer.account_id)
  )
    return {
      answer: null,
      answer_source: null,
      conflict: [answer, ...recordedOn.map((id) => ({ account_id: id }))],
    }
  return answered
}

/** Each MoneyLover file's parts (`partsOf`: one per MoneyLover account and currency), each answered: Pavel's staged answer ('asked'), else the live part rule ('rule'), else the pre-pick ('suggested'); `ranked` by currency, name and lines recorded; `recorded_on` and `conflict` as for a bank part. */
export function moneyLoverParts(s: ReviewSnapshot): Map<UUID, PartView[]> {
  const out = new Map<UUID, PartView[]>()
  const ml = s.moneylover
  if (ml === undefined) return out
  const index = recordedIndex(ml.recorded, new Set(ml.rows.map((r) => r.id)))
  const byId = new Map(s.accounts.map((a) => [a.id, a]))
  for (const file of ml.files) {
    const lines = ml.lines.filter((l) => l.file_id === file.id).map((l) => l.line)
    const shapes = partsOf(file.id, lines)
    const products = new Set(shapes.map((p) => p.product))
    const views: PartView[] = []
    for (const part of shapes) {
      const partLines = lines.filter((l) => partKeyOf(l) === part.key)
      const others = new Set([...products].filter((p) => p !== part.product))
      const recorded_on = recordedOnOf(partLines, part.product, others, index)
      const ranked = rankedOf(part, recorded_on, s.accounts)
      const answered = answerOf(file, part, ranked, recorded_on, s.rules, byId, ml.statementDays)
      views.push({
        ...part,
        ...answered,
        ranked,
        ...(recorded_on.length > 0 ? { recorded_on } : {}),
      })
    }
    out.set(file.id, views)
  }
  return out
}

/** The rule an answer keeps: source 'moneylover-csv', pattern part = the part key, outcome { account_id, mode } or { ignore }; `replaces` the live rules of the same part with another account or ignore. */
export function moneyLoverPartRule(
  part: PartKey,
  answer: { account_id: ShortId; mode: MoneyLoverMode } | { ignore: true },
  live: readonly ImportRule[],
): ImportRuleInput {
  const rule: ImportRuleInput = {
    source: MONEYLOVER_SOURCE,
    account_id: null,
    pattern: { type: 'part', part },
    outcome:
      'account_id' in answer
        ? { account_id: answer.account_id, mode: answer.mode }
        : { ignore: true },
  }
  // The mode is not in the id (`ruleId`): a change of mode alone is the same rule, saved in place.
  const id = ruleId(rule)
  const replaces = live
    .filter(
      (r) =>
        r.deleted_at_utc === null &&
        r.pattern.type === 'part' &&
        r.pattern.part === part &&
        r.id !== id,
    )
    .map((r) => r.id)
  return replaces.length > 0 ? { ...rule, replaces } : rule
}

/** Why an account answer cannot hold (MLOVER-02.4), in `recordedRefusal`'s words (`oneStatement.ts`); null when it can. */
export function moneyLoverAnswerRefusal(
  fileName: string,
  part: PartView,
  answer: PartAnswer,
  nameOf: (a: ShortId) => string,
): string | null {
  return recordedRefusal(fileName, part, answer, nameOf)
}
