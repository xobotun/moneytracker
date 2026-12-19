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

/** The live MoneyLover lines that hold a live row, by key and content and by account. */
interface RecordedIndex {
  /** By `${line_key}\n${contentAside(raw)}`. */
  byContent: Map<string, ImportLine[]>
  /** By `${raw.Account}\n${account_id}`: the MoneyLover account they came from and the app account. */
  byAccount: Map<string, ImportLine[]>
}

const pairOf = (was: string, account: ShortId) => `${was}\n${account}`

/** A recorded line's day ('YYYY-MM-DD'): its moment is that day at 12:00 UTC (design §3.2). */
const dayOf = (r: ImportLine) => r.line_at_utc.toISOString().slice(0, 10)

/**
 * The live MoneyLover lines that hold a live row (`rows`). A `replaced` line is left out: the line
 * that replaced it holds its row now (R8, R8a). A line recorded as ignored, or whose row was
 * deleted since, holds no row its rows could come in again beside.
 */
function recordedIndex(
  recorded: readonly ImportLine[],
  liveRows: ReadonlySet<UUID>,
): RecordedIndex {
  const byContent = new Map<string, ImportLine[]>()
  const byAccount = new Map<string, ImportLine[]>()
  const push = (map: Map<string, ImportLine[]>, at: string, r: ImportLine) => {
    const held = map.get(at)
    if (held) held.push(r)
    else map.set(at, [r])
  }
  for (const r of recorded) {
    if (r.deleted_at_utc !== null || r.source !== MONEYLOVER_SOURCE) continue
    if (r.state === 'replaced' || r.transaction_id === null || !liveRows.has(r.transaction_id))
      continue
    push(byContent, `${r.line_key}\n${contentAside(r.raw)}`, r)
    push(byAccount, pairOf(accountIn(r.raw), r.account_id), r)
  }
  return { byContent, byAccount }
}

/**
 * The app accounts a part's rows are recorded under already (MLOVER-02.4, MLOVER-02.5): those of
 * the lines (`recordedIndex`) of one of its rows' key and content, the MoneyLover account aside.
 * - Lines recorded from the part's own MoneyLover account bind it by one row.
 * - Lines recorded from another MoneyLover account bind it as a rename of that account: when at
 *   least half of that account's lines on the app account, within the part's first and last day,
 *   are among its rows, each of its rows taking one line (identical lines of one key and content
 *   count once per row that matches them). One row of another account that happens to be identical
 *   (no note, the same day, amount and category: his and his wife's exports) binds nothing.
 * - Lines recorded from a MoneyLover account that the part's own export, or one staged after it,
 *   still holds (`others`) are that account's, never this part's: an identical row on two
 *   accounts, or a row moved between them (R8a). An older export's leftover lines of an account
 *   the newer one lacks are the renamed account's, which the rename is recognised by.
 * Sorted.
 */
function recordedOnOf(
  lines: readonly ParsedLine[],
  product: string,
  others: ReadonlySet<string>,
  index: RecordedIndex,
): ShortId[] {
  const days = lines.flatMap((l) => (l.date === null ? [] : [l.date])).sort()
  const first = days[0] ?? ''
  const last = days[days.length - 1] ?? ''
  // The part's rows by key and content: each takes at most one recorded line of each account.
  const rows = new Map<string, number>()
  for (const line of lines) {
    const at = `${mlLineKey(line)}\n${contentAside(line.raw)}`
    rows.set(at, (rows.get(at) ?? 0) + 1)
  }
  const found = new Map<string, { was: string; account: ShortId; matched: number }>()
  for (const [at, count] of rows) {
    const byPair = new Map<string, { was: string; account: ShortId; lines: number }>()
    for (const r of index.byContent.get(at) ?? []) {
      const was = accountIn(r.raw)
      if (was !== product && others.has(was)) continue
      const pair = pairOf(was, r.account_id)
      const held = byPair.get(pair) ?? { was, account: r.account_id, lines: 0 }
      held.lines += 1
      byPair.set(pair, held)
    }
    for (const [pair, { was, account, lines: n }] of byPair) {
      const held = found.get(pair) ?? { was, account, matched: 0 }
      held.matched += Math.min(count, n)
      found.set(pair, held)
    }
  }
  const out = new Set<ShortId>()
  for (const [pair, { was, account, matched }] of found) {
    if (was === product) {
      out.add(account)
      continue
    }
    const inDays = (index.byAccount.get(pair) ?? []).filter((r) => {
      const day = dayOf(r)
      return day >= first && day <= last
    })
    if (matched * 2 >= inDays.length) out.add(account)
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
  const addedAt = new Map(ml.files.map((f) => [f.id as string, f.added_at.getTime()]))
  for (const file of ml.files) {
    const lines = ml.lines.filter((l) => l.file_id === file.id).map((l) => l.line)
    const shapes = partsOf(file.id, lines)
    // The MoneyLover accounts this export and those staged after it hold: a line recorded from one
    // of them is that account's own. An older export may still hold the name a rename left.
    const since = file.added_at.getTime()
    const held = new Set(
      ml.lines
        .filter((l) => (addedAt.get(l.file_id) ?? -Infinity) >= since)
        .map((l) => l.line.product),
    )
    const views: PartView[] = []
    for (const part of shapes) {
      const partLines = lines.filter((l) => partKeyOf(l) === part.key)
      const others = new Set([...held].filter((p) => p !== part.product))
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
