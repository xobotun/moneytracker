// Balances compared before and after an Import (design §11.2), as each format declares its
// balance works (`balance_models`, found through `READERS` by the staged file's format). A
// difference is information, never a reason to block the import. Every app balance comes from the
// snapshot's `balances` (`balanceBefore`, corrections included); a balance the snapshot lacks
// skips its check rather than reading as zero.

import { wallOf } from '../db/LocalMoment'
import { moneyAmount, sumMoney, type MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type { Transaction } from '../db/types'
import { openingBalance } from './accounts'
import { balanceGroups, type BalanceGroup } from './balanceModels'
import { dayOf, netOf, recordedFieldsOf } from './bridges'
import { readerOf } from './detect'
import { lineAt } from './keys'
import { partKeyOf, type PartShape } from './parts'
import {
  balanceKey,
  compareText,
  firstBalanceLine,
  keyAccountOf,
  lineByLine,
  setupOf,
  type ReviewKeys,
  type ReviewSnapshot,
} from './reviewSetup'
import type { BalanceCheck, BalanceModel, ParsedLine, Review, StagedFile } from './types'

const DAY_MS = 86_400_000

/** A balance group of a file with the lines that print its balance, in the bank's order. */
interface CheckGroup {
  group: BalanceGroup
  file: StagedFile
  accounts: ShortId[]
  currency: string
  lines: ParsedLine[]
}

function bankMoment(line: ParsedLine): string {
  return line.completed ?? line.started ?? line.date ?? ''
}

/** The day a line belongs to: its Started day (the bank's wall clock), else its date. */
function lineDay(line: ParsedLine): string {
  return line.started !== null ? dayOf(line.started) : (line.date ?? '')
}

/**
 * The balance groups of every file (`balanceGroups`, Task 12) with their lines. A part decided
 * line by line has no account of its own, so a shared group also sums the accounts its lines
 * were given (a savings statement's pocket, or Pavel's decision): their money is in the
 * product's one balance.
 */
function checkGroups(s: ReviewSnapshot, keys: ReviewKeys): CheckGroup[] {
  const models: Record<UUID, Record<string, BalanceModel>> = {}
  const parts: Record<UUID, readonly PartShape[]> = {}
  for (const f of s.files) {
    models[f.id] = readerOf(f.format)?.balance_models ?? {}
    parts[f.id] = keys.parts.get(f.id)?.shapes ?? []
  }
  const answerOf = (file: UUID, part: string): ShortId | null => {
    const a = keys.parts.get(file)?.answers[part]
    return a && 'account_id' in a ? a.account_id : null
  }
  const currencyOf = new Map(s.accounts.map((a) => [a.id as string, a.balance.currency]))
  const out: CheckGroup[] = []
  for (const group of balanceGroups(s.files, models, answerOf, parts)) {
    const file = s.files.find((f) => f.id === group.file_id)!
    const fileParts = keys.parts.get(file.id)!
    const staged = keys.staged.filter(
      (x) => x.file.id === file.id && x.line.product === group.product,
    )
    const accounts = new Set(group.account_ids)
    const currency = currencyOf.get(group.account_ids[0]!) ?? null
    if (currency === null) continue
    if (group.model === 'shared_by_pockets') {
      for (const x of staged) {
        const account = keyAccountOf(keys.fates.get(x.ref))
        const fate = keys.fates.get(x.ref)
        if (
          fate?.kind === 'account' &&
          account !== null &&
          x.line.currency === currency &&
          lineByLine(fileParts, partKeyOf(x.line))
        ) {
          accounts.add(account)
        }
      }
    }
    const lines = staged
      .filter((x) => {
        if (x.line.state !== 'completed' || x.line.balance === null) return false
        if (group.model === 'shared_by_pockets') return x.line.currency === currency
        const answer = answerOf(file.id, partKeyOf(x.line))
        return answer !== null && accounts.has(answer)
      })
      .map((x) => x.line)
      .sort((a, b) => compareText(bankMoment(a), bankMoment(b)) || a.position - b.position)
    if (lines.length > 0) out.push({ group, file, accounts: [...accounts], currency, lines })
  }
  return out
}

/** The sum of the accounts' balances just before `at`; null when the snapshot lacks one. */
function appBalance(
  s: ReviewSnapshot,
  accounts: readonly ShortId[],
  at: Date,
  currency: string,
): MoneyAmount | null {
  const amounts: MoneyAmount[] = []
  for (const a of accounts) {
    const b = s.balances.get(balanceKey(a, at))
    if (!b || b.currency !== currency) return null
    amounts.push(b)
  }
  return sumMoney(amounts, currency)
}

/** The instant a balance after a line is read at: just past its Started second, or the end of its date. */
function afterLine(line: ParsedLine, zone: string): Date {
  const at = lineAt(line, zone)
  return new Date(at.getTime() + (line.started !== null ? 1000 : DAY_MS))
}

/**
 * The instants the checks read balances at (`balanceInstants`), whatever the parts' answers turn
 * out to be: for every file and product, the first line printing a balance and just past the last
 * one, for every account in its currency; and the file's first balance, for the ranking.
 */
export function checkInstants(
  s: Omit<ReviewSnapshot, 'balances'>,
): { account_id: ShortId; at: Date }[] {
  const out = new Map<string, { account_id: ShortId; at: Date }>()
  const add = (currency: string, at: Date) => {
    for (const a of s.accounts) {
      if (a.deleted_at_utc !== null || a.balance.currency !== currency) continue
      out.set(balanceKey(a.id, at), { account_id: a.id, at })
    }
  }
  for (const file of s.files) {
    const lines = s.lines.filter((l) => l.file_id === file.id).map((l) => l.line)
    const products = new Map<string, ParsedLine[]>()
    for (const l of lines) {
      if (l.state !== 'completed' || l.balance === null) continue
      const key = JSON.stringify([l.product, l.currency])
      products.set(key, [...(products.get(key) ?? []), l])
    }
    for (const group of products.values()) {
      group.sort((a, b) => compareText(bankMoment(a), bankMoment(b)) || a.position - b.position)
      const first = group[0]!
      const last = group[group.length - 1]!
      add(first.currency, lineAt(first, file.zone))
      add(last.currency, afterLine(last, file.zone))
    }
    const first = firstBalanceLine(file, lines)
    if (first) add(first.currency, lineAt(first, file.zone))
  }
  return [...out.values()]
}

const sameMoney = (a: MoneyAmount, b: MoneyAmount) =>
  a.currency === b.currency && a.value * 10 ** b.scale === b.value * 10 ** a.scale

/**
 * Folds the checks of different files into one (MTKR-322): the same product's group over the same
 * accounts, from the same day, with the same two balances, is one check naming every file whose
 * check agrees, so a CSV and its PDF show once. Two files of one account that disagree stay two
 * checks, each naming its own file, and so do two products that share an account (Savings and a
 * pocket) and two people's statements (answered with their own accounts).
 */
export function foldChecks(checks: readonly BalanceCheck[]): BalanceCheck[] {
  const out: BalanceCheck[] = []
  for (const c of checks) {
    const same = out.find(
      (o) =>
        o.model === c.model &&
        o.product === c.product &&
        o.first_day === c.first_day &&
        o.account_ids.length === c.account_ids.length &&
        o.account_ids.every((a) => c.account_ids.includes(a)) &&
        sameMoney(o.app, c.app) &&
        sameMoney(o.statement, c.statement),
    )
    if (!same) {
      out.push({ ...c })
      continue
    }
    same.files = [...new Set([...same.files, ...c.files])]
    same.waiting = [...new Set([...same.waiting, ...c.waiting])]
    same.unmatched_rows = [...new Set([...same.unmatched_rows, ...c.unmatched_rows])]
    const seen = new Set(same.ignored.map((i) => i.id))
    same.ignored = [...same.ignored, ...c.ignored.filter((i) => !seen.has(i.id))]
    same.probable_opening ??= c.probable_opening
  }
  return out
}

function before(s: ReviewSnapshot, keys: ReviewKeys): BalanceCheck[] {
  const out: BalanceCheck[] = []
  for (const g of checkGroups(s, keys)) {
    const first = g.lines[0]!
    const reader = readerOf(g.file.format)
    if (!reader) continue
    const statement = openingBalance({ ...g.file.hints, first_balance: first.balance }, [first], {
      feeOnTop: reader.fee_on_top,
    })
    const app = appBalance(s, g.accounts, lineAt(first, g.file.zone), g.currency)
    if (!statement || !app) continue
    out.push({
      model: g.group.model,
      product: g.group.product,
      account_ids: g.accounts,
      files: [g.file.id],
      first_day: lineDay(first),
      last_day: lineDay(g.lines[g.lines.length - 1]!),
      app,
      statement,
      waiting: [],
      ignored: [],
      unmatched_rows: [],
      probable_opening: null,
    })
  }
  return foldChecks(out)
}

/**
 * Before Import (design §11.2): each balance group's opening balance in the file (the balance
 * before its first line, `openingBalance` with the format's `fee_on_top`) next to the app's
 * balance just before that line.
 */
export function balancesBefore(s: ReviewSnapshot): BalanceCheck[] {
  return before(s, setupOf(s).keys)
}

/** |a − b| at most one unit of the `scale`'s last digit (one cent at 2). */
function withinMinorUnit(a: MoneyAmount, b: MoneyAmount, scale: number): boolean {
  const at = Math.max(a.scale, b.scale, scale)
  const units = (m: MoneyAmount) => BigInt(m.value) * 10n ** BigInt(at - m.scale)
  const off = units(a) - units(b)
  return (off < 0n ? -off : off) <= 10n ** BigInt(at - scale)
}

/** Whether a transaction has a leg on one of the accounts. */
function onAccounts(t: Transaction, accounts: ReadonlySet<string>): boolean {
  return (
    (t.account_id__from !== null && accounts.has(t.account_id__from)) ||
    (t.account_id__to !== null && accounts.has(t.account_id__to))
  )
}

/**
 * After Import (design §11.2): each group's app balance through its last completed line (just
 * past its Started second, or the end of its date) next to the balance that line prints. `s` is
 * read after the Import, with the files and lines that Import read; `review` is built from it.
 * Each check names the lines still staged on its accounts (`waiting`), the lines ignored in the
 * statement's period (`ignored`, as the bank wrote them), Pavel's rows of the period that no bank
 * line was matched to or added to (`unmatched_rows`), and, when the app holds more than the
 * statement, an income no import line made that equals the difference within one minor unit
 * (`probable_opening`: named, never called wrong).
 */
export function balancesAfter(s: ReviewSnapshot, review: Review): BalanceCheck[] {
  const keys = setupOf(s).keys
  const made = new Set(
    s.recorded.flatMap((r) =>
      r.deleted_at_utc === null && r.transaction_id ? [r.transaction_id] : [],
    ),
  )
  const out: BalanceCheck[] = []
  for (const g of checkGroups(s, keys)) {
    const first = g.lines[0]!
    const last = g.lines[g.lines.length - 1]!
    const from = lineAt(first, g.file.zone)
    const through = afterLine(last, g.file.zone)
    const app = appBalance(s, g.accounts, through, g.currency)
    if (!app || last.balance === null) continue
    const statement = last.balance
    const accounts = new Set<string>(g.accounts)
    const firstDay = lineDay(first)
    const lastDay = lineDay(last)
    const inPeriod = (t: Transaction) => {
      const day = wallOf(t.transaction_at).day
      return day >= firstDay && day <= lastDay
    }
    const claimed = (t: Transaction) => g.accounts.some((a) => s.claimed.get(a)?.has(t.id) ?? false)

    const waiting = review.lines
      .filter(
        (l) =>
          l.account_id !== null &&
          accounts.has(l.account_id) &&
          l.group !== 'seen' &&
          l.group !== 'dropped',
      )
      .flatMap((l) => l.refs)
    const ignored = s.recorded.flatMap((r) => {
      if (r.deleted_at_utc !== null || r.state !== 'skipped' || !accounts.has(r.account_id))
        return []
      const at = r.line_at_utc.getTime()
      if (at < from.getTime() || at >= through.getTime()) return []
      const fields = recordedFieldsOf(r)
      const net = fields === null ? null : netOf(r.source, fields)
      if (fields === null || net === null) return []
      return [
        {
          id: r.id,
          text: fields.text,
          day: fields.started !== null ? dayOf(fields.started) : (fields.date ?? ''),
          amount: moneyAmount(Number(net.value), net.scale, g.currency),
        },
      ]
    })
    const rows = s.transactions.filter(
      (t) => t.deleted_at_utc === null && onAccounts(t, accounts) && inPeriod(t),
    )
    const unmatched_rows = rows.filter((t) => !claimed(t)).map((t) => t.id)

    let probable_opening: UUID | null = null
    const diff = sumMoney(
      [app, moneyAmount(-statement.value, statement.scale, statement.currency)],
      g.currency,
    )
    // An opening income counted twice makes the app hold more than the bank: only then can one
    // explain the difference.
    if (diff.value > 0) {
      const size = diff
      const income = rows.find(
        (t) =>
          t.account_id__from === null &&
          t.account_id__to !== null &&
          t.amount__to.currency === g.currency &&
          !claimed(t) &&
          !made.has(t.id) &&
          withinMinorUnit(t.amount__to, size, statement.scale),
      )
      probable_opening = income?.id ?? null
    }
    out.push({
      model: g.group.model,
      product: g.group.product,
      account_ids: g.accounts,
      files: [g.file.id],
      first_day: firstDay,
      last_day: lastDay,
      app,
      statement,
      waiting,
      ignored,
      unmatched_rows,
      probable_opening,
    })
  }
  return foldChecks(out)
}

/** For review.ts: the checks before Import over keys already worked out. */
export function balancesBeforeWith(s: ReviewSnapshot, keys: ReviewKeys): BalanceCheck[] {
  return before(s, keys)
}
