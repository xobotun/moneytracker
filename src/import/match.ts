import { moneyAmount, moneyToNumber, sumMoney, type MoneyAmount } from '../db/MoneyAmount'
import type { ShortId } from '../db/shortId'
import type { UUID } from '../db/uuid'
import type { Transaction } from '../db/types'
import { sameNumber } from '../db/repositories/transactionRules'
import { currencySymbol, decimalString } from '../format/currency'
import type { Pair } from './pairs'
import type { Tolerances } from './tolerances'
import type { Candidate, Decision, LineKind, WaitReason } from './types'

// Matching statement lines to rows already in the app, one to one (design §8). It does not learn:
// the rule is made of facts, every number comes from the tolerance module (§8.6), and a fixed
// score only breaks ties. Each candidate names the facts it rests on (`reasons`), which the
// decision log keeps (§6.1). No default changes Pavel's amounts: "Use the bank's amount" is
// offered, never pre-selected.
//
// The order, per account (claims are per account: a transfer row between two of Pavel's accounts
// takes one line of each, design §7):
// 1. Confident candidates: a timed line's rows within `sameMomentSeconds` (±60 s, not "the same
//    clock minute": see `Tolerances.sameMomentSeconds`; a row typed without seconds counts as its
//    whole minute, `typedMinuteSeconds`), then a dated line's rows on its own date. Twins pair in
//    time order; otherwise a line takes its best free row only when it leads.
// 2. Evidence of another of Pavel's accounts: the transfer row between the two, within
//    `transferDays`, is added to without asking (§8.5).
// 3. A dated line with nothing on its own date: the day before and after (waits `near_day`);
//    a booking-dated card line: its booking date and the days before it (waits `booking_date`).
// 4. Lines still without a row, rule by rule: a two-currency row at the same moment
//    (`foreign_likely`), a row exactly an hour off (`hour_off`), a row typed as "now" that day
//    (`now_time`), a transfer row within `transferDays` (`transfer_suggested`), a row the same day
//    far apart (`same_day_far`).
// A row of Pavel's with a date only (`transaction_at_source` `date`, its time made up) has
// no time to measure: against any line it counts by its day, as a dated line's rows do (step 1 on
// the line's date, unless a row with a time is within a timed line's window; step 3 a day away;
// `foreign_likely` on the same date), never by seconds, an hour off or the same day far apart.
// A row given to one line (added to, or proposed as its default) is offered to no other line of
// that account. A row a waiting line is still choosing among (a wait with no default) is never
// given to another line by a later step: that line waits too, listing it. In steps 2 and 3 and for
// `transfer_suggested`, where a row may be days from a line, two lines about as near to one row
// (within `score.lead`) both wait.
//
// An own transfer the import paired (pairs.ts) is matched as one before it is proposed as new
// (`matchPair`): a transfer row of Pavel's between its two accounts that both legs fit, each as a
// single leg would, within step 1's window (added to), else within `transferDays` (it waits).

/** A statement line to match, as the review hands it over. */
export interface MatchLine {
  ref: string
  account_id: ShortId
  /** A timed line's instant (in the file's zone); a dated line's only orders it among its twins. */
  at: Date
  /** It has a time of day: false for a dated line and for a synthetic 00:00 UTC time (design §8.1). */
  timed: boolean
  /** A card line of a PDF read without its CSV: `day` is its booking date (design §7.2). */
  booking_dated: boolean
  /**
   * The civil day at the bank's place ('YYYY-MM-DD'), from the file's zone: the caller works it
   * out, as for `PairLine.day` (pairs.ts). A booking-dated line: its booking date. Every day rule
   * (the same date, a day away, the same day, the transfer days) compares it with the row's own
   * date (`transaction_at`'s wall date).
   */
  day: string
  /**
   * The account side, signed: what the line moved on its account (a Revolut CSV line:
   * `Amount − Fee`; a PDF line: its amount), in the account's currency.
   */
  amount: MoneyAmount
  /**
   * The bank's fee on top of the price (Revolut's Fee), zero when none, positive whichever way the
   * money goes: the price is `amount + fee` (out: −14.93 + 0.15 = −14.78; in: interest
   * 0.10 + 0.04 = 0.14).
   */
  fee: MoneyAmount
  /** What was paid at the till in another currency (a PDF's original amount), unsigned; null when unknown. */
  purchase: MoneyAmount | null
  kind: LineKind
  /** The merchant the memory guessed for the line. */
  merchant: ShortId | null
  /** The acceptor's city, as the statement writes it. */
  city: string | null
  /** Evidence of another of Pavel's accounts on the other side: an identifier rule named it (§8.5). */
  other_account: ShortId | null
  /**
   * The other side when it is known without evidence (an ATM line: the cash account answered for
   * its currency); null when unknown. `transfer_suggested` then looks only at transfer rows with
   * that account on the other side. An ATM line with none is shown such rows, none proposed.
   */
  counterpart: ShortId | null
}

export interface MatchContext {
  /** The row is claimed by a statement line of that account (one statement family per account, design §7). */
  claimed: (accountId: ShortId, id: UUID) => boolean
  /** Every name the place goes by: its names and other names, and those of the places it lies within. */
  placeNames(locationId: ShortId): readonly string[]
  isOnline(merchantId: ShortId): boolean
  tolerances(a: string, b: string): Tolerances
}

/**
 * What became of a line. A wait with no default lists rows Pavel is asked to choose among:
 * `ambiguous` lists two or more (or, on a dated line's own date, the one row another line is still
 * choosing among); the other reasons may list one row another line is about as near to.
 */
export type MatchResult =
  | { kind: 'add'; candidate: Candidate; candidates: Candidate[] }
  | {
      kind: 'wait'
      reason: Extract<
        WaitReason,
        | 'ambiguous'
        | 'near_day'
        | 'booking_date'
        | 'foreign_amount_differs'
        | 'foreign_likely'
        | 'same_day_far'
        | 'now_time'
        | 'hour_off'
        | 'transfer_suggested'
      >
      candidates: Candidate[]
      preselected: Decision | null
    }
  | { kind: 'none' }

/** The kinds of line that may be a move between two of Pavel's own accounts (design §8.5, §11.1). */
const TRANSFER_KINDS: ReadonlySet<LineKind> = new Set(['transfer', 'top_up', 'card_top_up', 'atm'])

const DAY_MS = 86_400_000

/** A row a line may be, with what is needed to assign it. */
interface Edge {
  row: Transaction
  candidate: Candidate
  /** The paid side agrees but the account side does not: it waits with the bank's amount offered (§8.3). */
  foreign: boolean
}

/** What the assignment did with a line: took a row, could not choose, or found no free row. */
type Assigned = { took: Edge; edges: Edge[] } | { ambiguous: Edge[] } | null

/**
 * Whether the matcher and the review use their per-line indexes of Pavel's rows (MTKR-356). On
 * always, but for the equivalence specs, which turn it off to build the answer the plain loops give.
 */
export const rowIndex = { on: true }

export function matchLines(
  lines: readonly MatchLine[],
  rows: readonly Transaction[],
  ctx: MatchContext,
): Map<string, MatchResult> {
  const live = rows.filter((row) => row.deleted_at_utc === null)
  const order = new Map(lines.map((line, index) => [line.ref, index]))
  const byAccount = new Map<ShortId, MatchLine[]>()
  for (const line of lines) {
    const accountLines = byAccount.get(line.account_id)
    if (accountLines) accountLines.push(line)
    else byAccount.set(line.account_id, [line])
  }
  const results = new Map<string, MatchResult>()
  for (const [account, accountLines] of byAccount) {
    const onAccount = live
      .filter((row) => row.account_id__from === account || row.account_id__to === account)
      .sort(byTime)
    matchAccount(accountLines, onAccount, ctx, order, results)
  }
  return results
}

/**
 * The rows of `byInstant` (sorted by instant) a line may be: none of the rules looks further than
 * `transferDays` or `bookingLookbackDays` from the line's day, so a few days more on each side
 * (for the zones between the line's day and a row's) hold every row any rule can reach.
 */
function around(line: MatchLine, byInstant: readonly Transaction[], t: Tolerances): Transaction[] {
  const center = line.timed ? line.at.getTime() : Date.parse(`${line.day}T12:00:00Z`)
  const span = (Math.max(t.transferDays, t.bookingLookbackDays, 1) + 2) * DAY_MS
  let low = 0
  let high = byInstant.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (instantOf(byInstant[mid]!) < center - span) low = mid + 1
    else high = mid
  }
  const out: Transaction[] = []
  for (let i = low; i < byInstant.length && instantOf(byInstant[i]!) <= center + span; i++) {
    out.push(byInstant[i]!)
  }
  return out
}

/**
 * How far from a line's instant (ms) a row's instant may be for a rule that measures time: the
 * same moment (`sameMomentSeconds`, from the row's whole minute when it was typed to the minute),
 * or that and an hour off. A row beyond it is reached only by its date (MTKR-356).
 */
const nearInstant = (t: Tolerances) =>
  (t.sameMomentSeconds + t.typedMinuteSeconds + t.hourOffSeconds) * 1000

/** Where a row sits in time from the line, for the score and the reasons. */
interface When {
  score: number
  texts: string[]
}

/** A rule for lines still without a row (step 4): its reason, its rows, and whether it proposes one. */
interface Rule {
  reason: WaitResult['reason']
  edges: (line: MatchLine, rows: readonly Transaction[]) => Edge[]
  /** Two lines about as near to one row both wait (the rows may be days away). */
  rivals: boolean
  /** The line may get one of its rows as its default. */
  proposes: (line: MatchLine) => boolean
  /** The rule looks only at rows near the line in time or on its date (`nearView`), not at every row around. */
  near: boolean
}

function matchAccount(
  lines: readonly MatchLine[],
  rows: readonly Transaction[],
  ctx: MatchContext,
  order: ReadonlyMap<string, number>,
  results: Map<string, MatchResult>,
): void {
  const sorted = [...lines].sort(
    (a, b) => a.at.getTime() - b.at.getTime() || order.get(a.ref)! - order.get(b.ref)!,
  )
  const rank = new Map(sorted.map((line, index) => [line.ref, index]))
  const taken = new Set<UUID>() // rows given to a line of this account in this run
  // The rows a line may be, in time, on its side and not claimed: all fixed for the run (MTKR-351,
  // MTKR-356; `ctx.claimed` answers the same for a row all through one call), where which rows are
  // taken changes. Every rule skips a row with no leg of the line's (`ownLeg`), so this only saves
  // each step looking at it again.
  const indexed = rowIndex.on
  const nearby = new Map(
    sorted.map((line) => [
      line.ref,
      around(line, rows, tolerancesOf(line, ctx)).filter(
        (row) => ownLeg(line, row) !== null && !(indexed && ctx.claimed(line.account_id, row.id)),
      ),
    ]),
  )
  const free = (line: MatchLine) =>
    (nearby.get(line.ref) ?? []).filter(
      (row) => !taken.has(row.id) && (indexed || !ctx.claimed(line.account_id, row.id)),
    )
  // The rows of `nearby` the time- and date-bound rules can reach: within a minute or an hour of
  // the line's instant (`nearInstant`), or on its date. Worked out once per line, in `nearby`'s order.
  const near = new Map<string, Transaction[]>()
  const freeNear = (line: MatchLine) => {
    if (!indexed) return free(line)
    let list = near.get(line.ref)
    if (list === undefined) {
      const reach = nearInstant(tolerancesOf(line, ctx))
      const at = line.at.getTime()
      list = (nearby.get(line.ref) ?? []).filter((row) => {
        const ms = instantOf(row)
        return (ms >= at - reach && ms <= at + reach) || dayOf(row) === line.day
      })
      near.set(line.ref, list)
    }
    return list.filter((row) => !taken.has(row.id))
  }
  // Rows a waiting line is still choosing among (it waits with no default): listed to other lines,
  // never given to one, so nothing decides by itself what Pavel is asked to decide.
  const contested = new Set<UUID>()
  const settle = (ref: string, result: MatchResult) => {
    results.set(ref, result)
    if (result.kind === 'wait' && result.preselected === null) {
      for (const c of result.candidates) contested.add(c.transaction.id)
    }
  }
  const open = () => sorted.filter((line) => !results.has(line.ref) && line.amount.value !== 0)
  const assignAll = (
    edgesOf: (line: MatchLine) => Edge[],
    targets: readonly MatchLine[],
    rivals: boolean,
  ) =>
    assign(targets, new Map(targets.map((line) => [line.ref, edgesOf(line)])), {
      taken,
      contested,
      rank,
      ctx,
      rivals,
    })
  /** A wait with no default: `ambiguous` for two rows or more, else the step's own reason. */
  const undecided = (edges: Edge[], reason: WaitResult['reason']) =>
    waitFor(edges.length > 1 ? 'ambiguous' : reason, edges, null)

  // 1. Confident candidates: the lines with a time of day first, since a row within a minute of
  // the line is stronger evidence than a row somewhere on its date.
  for (const timed of [true, false]) {
    const targets = open().filter((line) => line.timed === timed)
    for (const [ref, assigned] of assignAll(
      (line) => confidentEdges(line, freeNear(line), ctx),
      targets,
      false,
    )) {
      if (!assigned) continue
      if ('ambiguous' in assigned) settle(ref, waitFor('ambiguous', assigned.ambiguous, null))
      else if (assigned.took.foreign) {
        settle(ref, waitFor('foreign_amount_differs', assigned.edges, add(assigned.took)))
      } else settle(ref, added(assigned.took, assigned.edges))
    }
  }

  // 2. Evidence of another of Pavel's accounts.
  const withEvidence = open().filter((line) => line.other_account !== null)
  for (const [ref, assigned] of assignAll(
    (line) => transferEdges(line, free(line), ctx, line.other_account),
    withEvidence,
    true,
  )) {
    if (!assigned) continue
    if ('ambiguous' in assigned) settle(ref, undecided(assigned.ambiguous, 'transfer_suggested'))
    else settle(ref, added(assigned.took, assigned.edges))
  }

  // 3. A dated line a day away, or before its booking date; a timed line, a row of a date only a
  // day away.
  const later = open()
  const bookingDated = new Set(later.filter((line) => line.booking_dated).map((line) => line.ref))
  for (const [ref, assigned] of assignAll(
    (line) => laterEdges(line, free(line), ctx),
    later,
    true,
  )) {
    if (!assigned) continue
    const reason = bookingDated.has(ref) ? 'booking_date' : 'near_day'
    if ('ambiguous' in assigned) settle(ref, undecided(assigned.ambiguous, reason))
    else settle(ref, waitFor(reason, assigned.edges, add(assigned.took)))
  }

  // 4. Lines still without a row, rule by rule: a line goes to the next rule only when this one
  // finds no free row for it.
  for (const rule of fallbackRules(ctx)) {
    const targets = open()
    const edges = new Map(
      targets.map((line) => [line.ref, rule.edges(line, rule.near ? freeNear(line) : free(line))]),
    )
    const proposing = targets.filter(
      (line) => edges.get(line.ref)!.length > 0 && rule.proposes(line),
    )
    for (const line of targets) {
      const listed = edges.get(line.ref)!
      if (listed.length > 0 && !rule.proposes(line)) {
        settle(
          line.ref,
          waitFor(
            rule.reason,
            listed,
            rule.reason === 'same_day_far' ? { kind: 'separate' } : null,
          ),
        )
      }
    }
    for (const [ref, assigned] of assign(proposing, edges, {
      taken,
      contested,
      rank,
      ctx,
      rivals: rule.rivals,
    })) {
      if (!assigned) continue
      if ('ambiguous' in assigned) settle(ref, waitFor(rule.reason, assigned.ambiguous, null))
      else settle(ref, waitFor(rule.reason, assigned.edges, add(assigned.took)))
    }
  }
  for (const line of sorted) if (!results.has(line.ref)) settle(line.ref, { kind: 'none' })

  // A waiting line lists no row another line of the account was added to or got as its default
  // (a later step may have given away a row an earlier wait listed beside its own). A wait left
  // with no row is a payment of its own.
  const holder = new Map<UUID, string>()
  for (const line of sorted) {
    const id = givenRow(results.get(line.ref))
    if (id !== null) holder.set(id, line.ref)
  }
  for (const line of sorted) {
    const result = results.get(line.ref)
    if (result?.kind !== 'wait') continue
    const kept = result.candidates.filter(
      (c) => (holder.get(c.transaction.id) ?? line.ref) === line.ref,
    )
    if (kept.length === result.candidates.length) continue
    results.set(line.ref, kept.length > 0 ? { ...result, candidates: kept } : { kind: 'none' })
  }
}

/**
 * The transfer rows of Pavel's that an own transfer the import paired (design §8.5) may be: rows
 * from the out leg's account to the in leg's that both legs fit, each leg's account and amount as a
 * single line's (`amountEvidence`, `transferEvidence`), each in a single leg's windows (2026-12-01,
 * R1). Within the window a single line is added to its row in (a timed leg's `sameMomentSeconds`,
 * a row typed to the minute as its whole minute; a dated leg's own date), one row is added to and
 * several wait for Pavel (`ambiguous`, no default). Failing that, rows within `transferDays` wait
 * as a single leg's suggested transfer does (`transfer_suggested`), several with none proposed.
 * The one such row is added to when the pair was made on `identifier` evidence, as a single line
 * whose text names the other account is (MATCH-10.8, R1.23); on `same_second` or `pocket_name`
 * evidence (two lines of one bank, MATCH-08.6), or with
 * none given (`null`: the review's first look, which settles the pairs within the add window
 * before the others look further), it is proposed. A row `ctx.claimed` holds on either account
 * is left out; nothing is taken here (the review gives each row to one line).
 */
export function matchPair(
  out: MatchLine,
  into: MatchLine,
  rows: readonly Transaction[],
  ctx: MatchContext,
  evidence: Pair['evidence'] | null,
): MatchResult {
  const between = rows.filter(
    (row) =>
      row.deleted_at_utc === null &&
      row.account_id__from === out.account_id &&
      row.account_id__to === into.account_id &&
      !ctx.claimed(out.account_id, row.id) &&
      !ctx.claimed(into.account_id, row.id),
  )
  /** The rows both legs have an edge to, one edge each, as one candidate. */
  const both = (edgesOf: (line: MatchLine) => Edge[]): Edge[] => {
    const ins = new Map(edgesOf(into).map((e) => [e.row.id, e]))
    return edgesOf(out).flatMap((o) => {
      const i = ins.get(o.row.id)
      if (!i) return []
      const c = o.candidate
      return [
        {
          row: o.row,
          foreign: false,
          candidate: {
            ...c,
            score: c.score + i.candidate.score,
            exact_amount: c.exact_amount && i.candidate.exact_amount,
            reasons: [...new Set([...c.reasons, ...i.candidate.reasons])],
          },
        },
      ]
    })
  }
  const confident = both((line) => confidentEdges(line, between, ctx))
  if (confident.length === 1) return added(confident[0]!, confident)
  if (confident.length > 1) return waitFor('ambiguous', confident, null)
  const near = both((line) =>
    transferEdges(line, between, ctx, line === out ? into.account_id : out.account_id),
  )
  if (near.length === 0) return { kind: 'none' }
  if (near.length === 1 && evidence === 'identifier') return added(near[0]!, near)
  return waitFor('transfer_suggested', near, near.length === 1 ? add(near[0]!) : null)
}

/** The row a result adds the line to, or proposes as its default. */
export function givenRow(result: MatchResult | undefined): UUID | null {
  if (result?.kind === 'add') return result.candidate.transaction.id
  if (result?.kind === 'wait' && result.preselected?.kind === 'add') {
    return result.preselected.transaction_id
  }
  return null
}

// ---------- candidates ----------

/** The line's leg on a row: the row's amount on the line's account, on the side of the line's sign. */
function ownLeg(line: MatchLine, row: Transaction): MoneyAmount | null {
  if (line.amount.value < 0)
    return row.account_id__from === line.account_id ? row.amount__from : null
  if (line.amount.value > 0) return row.account_id__to === line.account_id ? row.amount__to : null
  return null
}

const isTransfer = (row: Transaction) =>
  row.account_id__from !== null && row.account_id__to !== null

/** A payment's or an income's other side, the world's (what was paid or received); null on a transfer. */
function worldSide(line: MatchLine, row: Transaction): MoneyAmount | null {
  if (isTransfer(row)) return null
  return line.amount.value < 0 ? row.amount__to : row.amount__from
}

const instants = new WeakMap<Transaction, number>()
/** The row's instant (ms), parsed once. */
function instantOf(row: Transaction): number {
  let ms = instants.get(row)
  if (ms === undefined) {
    ms = Date.parse(row.transaction_at.local)
    instants.set(row, ms)
  }
  return ms
}
const dayOf = (row: Transaction) => row.transaction_at.local.slice(0, 10)
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

/** Seconds between the line's instant and the row's, as they are. */
const gapOf = (line: MatchLine, row: Transaction) =>
  Math.abs(instantOf(row) - line.at.getTime()) / 1000

/** The row has a date only (`transaction_at_source` `date`): its time is made up, no time of day. */
const dateOnlyRow = (row: Transaction) => row.transaction_at_source === 'date'

/** Both the line and the row have a time of day, so the seconds between them mean something. */
const bothTimed = (line: MatchLine, row: Transaction) => line.timed && !dateOnlyRow(row)

/** The row's time was typed to the minute: its seconds ":00", typed or saved before the source was kept. */
function typedToMinute(row: Transaction): boolean {
  let known = typedMinutes.get(row)
  if (known === undefined) {
    known = typedToMinuteNow(row)
    typedMinutes.set(row, known)
  }
  return known
}
// Held per row object: valid only while rows are never mutated (they are replaced, not edited).
const typedMinutes = new WeakMap<Transaction, boolean>()
function typedToMinuteNow(row: Transaction): boolean {
  const source = row.transaction_at_source
  if (source !== 'typed' && source !== null) return false
  const seconds = /T\d{2}:\d{2}:(\d{2})(?:\.(\d+))?/.exec(row.transaction_at.local)
  return seconds !== null && seconds[1] === '00' && /^0*$/.test(seconds[2] ?? '')
}

/**
 * Seconds from the line's instant to the row's time moved by `shiftMs`: to its whole minute
 * [m, m + `typedMinuteSeconds`) when it was typed to the minute, else to its instant.
 */
function distance(line: MatchLine, row: Transaction, t: Tolerances, shiftMs = 0): number {
  const from = instantOf(row) + shiftMs
  const to = typedToMinute(row) ? from + t.typedMinuteSeconds * 1000 : from
  const at = line.at.getTime()
  return (at < from ? from - at : at > to ? at - to : 0) / 1000
}

/** How near within a window, from 1 (no distance) down to 0 (its edge): the time weight's share. */
const closeness = (distanceIn: number, window: number) =>
  window > 0 ? Math.max(0, window - distanceIn) / window : distanceIn === 0 ? 1 : 0

const tolerancesOf = (line: MatchLine, ctx: MatchContext) =>
  ctx.tolerances(line.amount.currency, line.amount.currency)

const abs = (m: MoneyAmount) => moneyAmount(Math.abs(m.value), m.scale, m.currency)

/** |a − b| in one currency, exactly, at the finer of the two scales. */
function difference(a: MoneyAmount, b: MoneyAmount): MoneyAmount {
  if (a.scale === b.scale) {
    const d = Math.abs(a.value - b.value)
    if (Number.isSafeInteger(d)) return moneyAmount(d, a.scale, a.currency)
  }
  const scale = Math.max(a.scale, b.scale)
  const units = (m: MoneyAmount) => BigInt(m.value) * 10n ** BigInt(scale - m.scale)
  const d = units(a) - units(b)
  return moneyAmount(Number(d < 0n ? -d : d), scale, a.currency)
}

/** An amount for a reason: plain digits and the currency's symbol, never the locale's (the log is synced). */
const moneyText = (m: MoneyAmount) =>
  `${decimalString(m.value, m.scale)} ${currencySymbol(m.currency) ?? m.currency}`

interface AmountFit {
  exact: boolean
  text: string
}

/**
 * How a leg in the line's currency fits the line's amount: exactly; as the price without the fee
 * (|Amount|, what the till showed: the fee explains the difference, §9.3, call 5); or within
 * `minorUnits` of the last digit the bank writes (Revolut always writes cents, so ±0.01 €, design
 * §8.1). Null when it does not fit.
 */
// Held per line object: valid only while lines are never mutated (the review builds new ones).
const paid = new WeakMap<
  MatchLine,
  { bank: MoneyAmount; price: MoneyAmount | null; fee: MoneyAmount | null }
>()
/** The line's |Amount|, and its price and fee when the bank took one in that currency: worked out once per line. */
function paidAmounts(line: MatchLine) {
  let known = paid.get(line)
  if (known === undefined) {
    const bank = abs(line.amount)
    const withFee = line.fee.value !== 0 && line.fee.currency === bank.currency
    known = {
      bank,
      price: withFee ? abs(sumMoney([line.amount, line.fee], bank.currency)) : null,
      fee: withFee ? abs(line.fee) : null,
    }
    paid.set(line, known)
  }
  return known
}
function fitAmount(line: MatchLine, leg: MoneyAmount, t: Tolerances): AmountFit | null {
  const { bank, price, fee } = paidAmounts(line)
  if (leg.currency !== bank.currency) return null
  if (sameNumber(leg, bank)) return { exact: true, text: 'exact amount' }
  // A charge (Amount 0.00, the whole charge in Fee) has no price to find.
  if (price !== null && price.value !== 0 && sameNumber(leg, price)) {
    return { exact: true, text: `the fee explains ${decimalString(fee!.value, fee!.scale)}` }
  }
  const off = difference(leg, bank)
  const scale = Math.max(off.scale, bank.scale)
  if (off.value * 10 ** (scale - off.scale) <= t.minorUnits * 10 ** (scale - bank.scale)) {
    return { exact: false, text: `within ${moneyText(off)}` }
  }
  return null
}

/** How a row's amounts fit the line, with the facts to name. */
interface AmountEvidence {
  weight: number
  exact: boolean
  foreign: boolean
  texts: string[]
}

/**
 * A row whose paid side is in the currency of the line's foreign purchase matches by that side,
 * exactly (the amount typed at the till, design §8.2, §8.3); its account side then either fits or
 * is offered the bank's amount (`foreign`). Any other row matches by its account side.
 */
function amountEvidence(line: MatchLine, row: Transaction, t: Tolerances): AmountEvidence | null {
  const leg = ownLeg(line, row)
  if (!leg) return null
  const paid =
    line.purchase && line.purchase.currency !== line.amount.currency ? abs(line.purchase) : null
  const world = worldSide(line, row)
  if (paid && world && world.currency === paid.currency) {
    if (!sameNumber(world, paid)) return null
    const paidText = `the same ${decimalString(paid.value, paid.scale)} ${paid.currency} paid`
    const fit = fitAmount(line, leg, t)
    if (fit)
      return {
        weight: t.score.exact,
        exact: fit.exact,
        foreign: false,
        texts: [fit.text, paidText],
      }
    const bankText = `the bank took ${moneyText(abs(line.amount))}, your row holds ${moneyText(leg)}`
    return { weight: t.score.exact, exact: false, foreign: true, texts: [paidText, bankText] }
  }
  const fit = fitAmount(line, leg, t)
  if (!fit) return null
  return {
    weight: fit.exact ? t.score.exact : t.score.minorUnit,
    exact: fit.exact,
    foreign: false,
    texts: [fit.text],
  }
}

/** Folded for comparing names: accents dropped, lower case, trimmed. */
const fold = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim()

/**
 * The same merchant (the memory's guess against the row's tag) and a city that agrees with the
 * row's place add weight; a city that disagrees takes none away, and an online merchant's city is
 * ignored: it may be where the company is registered (design §8.4).
 */
function merchantAndCity(line: MatchLine, row: Transaction, ctx: MatchContext, t: Tolerances) {
  let score = 0
  const texts: string[] = []
  if (line.merchant !== null && row.merchant_id === line.merchant) {
    score += t.score.merchant
    texts.push('same merchant')
  }
  const online =
    (line.merchant !== null && ctx.isOnline(line.merchant)) ||
    (row.merchant_id !== null && ctx.isOnline(row.merchant_id))
  if (!online && line.city && row.location_id !== null) {
    const city = fold(line.city)
    if (ctx.placeNames(row.location_id).some((name) => fold(name) === city)) {
      score += t.score.cityAgrees
      texts.push(`the city agrees: ${line.city}`)
    }
  }
  return { score, texts }
}

/** The time between two moments, as reasons; a row matched only as a typed minute says so. */
function timeTexts(line: MatchLine, row: Transaction, t: Tolerances): string[] {
  const gap = gapOf(line, row)
  const sameMinute = Math.floor(line.at.getTime() / 60_000) === Math.floor(instantOf(row) / 60_000)
  const texts = [sameMinute ? 'same minute' : `${Math.round(gap)} s apart`]
  if (gap > t.sameMomentSeconds) texts.push('typed to the minute')
  return texts
}

function dayText(offset: number): string {
  if (offset === 0) return 'same date'
  const n = Math.abs(offset)
  return `${n === 1 ? 'one day' : `${n} days`} ${offset < 0 ? 'earlier' : 'later'}`
}

/** A day's reasons; against a timed line, a row of a date only says why its clock does not count. */
function dayTexts(offset: number, line: MatchLine, row: Transaction): string[] {
  return line.timed && dateOnlyRow(row) ? [dayText(offset), NO_TIME] : [dayText(offset)]
}
const NO_TIME = 'no time on your row'

function bookingText(offset: number): string {
  if (offset === 0) return 'on the booking date'
  const n = -offset
  return `${n === 1 ? 'one day' : `${n} days`} before the booking date`
}

function edge(
  line: MatchLine,
  row: Transaction,
  ctx: MatchContext,
  t: Tolerances,
  evidence: AmountEvidence,
  when: { score: number; texts: string[]; gap: number | null },
): Edge {
  const extra = merchantAndCity(line, row, ctx, t)
  return {
    row,
    foreign: evidence.foreign,
    candidate: {
      transaction: row,
      score: evidence.weight + when.score + extra.score,
      gap_seconds: when.gap,
      day_offset: daysBetween(line.day, dayOf(row)),
      exact_amount: evidence.exact,
      reasons: [...when.texts, ...evidence.texts, ...extra.texts],
    },
  }
}

/**
 * A timed line's rows within `sameMomentSeconds` (a row typed to the minute measured as its whole
 * minute); a dated line's on its own date (booking-dated: none); a row of a date only, whatever the
 * line, on the line's date. A timed line takes rows of a date only only when no row with a time
 * is within its window: a row at the bank's minute is stronger evidence than one on its date.
 */
function confidentEdges(line: MatchLine, rows: readonly Transaction[], ctx: MatchContext): Edge[] {
  const t = tolerancesOf(line, ctx)
  const S = t.sameMomentSeconds
  const timed: Edge[] = []
  const onDate: Edge[] = []
  for (const row of rows) {
    // The time conditions first: they are cheap and the amount's check is not (the same rows
    // are skipped either way).
    const both = bothTimed(line, row)
    const d = both ? distance(line, row, t) : 0
    if (both ? d > S : line.booking_dated || dayOf(row) !== line.day) continue
    const evidence = amountEvidence(line, row, t)
    if (!evidence) continue
    if (both) {
      const when = {
        score: (t.score.time * (S - d)) / S,
        texts: timeTexts(line, row, t),
        gap: gapOf(line, row),
      }
      timed.push(edge(line, row, ctx, t, evidence, when))
    } else {
      // A row on the line's own date counts as no gap in time.
      const when = { score: t.score.time, texts: dayTexts(0, line, row), gap: null }
      onDate.push(edge(line, row, ctx, t, evidence, when))
    }
  }
  return timed.length > 0 ? timed : onDate
}

/**
 * A dated line's rows the day before and after; a booking-dated one's from its booking date back;
 * a timed line's rows of a date only the day before and after. The nearer day scores higher (the
 * time weight over the window).
 */
function laterEdges(line: MatchLine, rows: readonly Transaction[], ctx: MatchContext): Edge[] {
  const t = tolerancesOf(line, ctx)
  const window = line.booking_dated ? t.bookingLookbackDays : 1
  const edges: Edge[] = []
  for (const row of rows) {
    if (bothTimed(line, row)) continue
    const offset = daysBetween(line.day, dayOf(row))
    const inWindow = line.booking_dated
      ? offset <= 0 && offset >= -t.bookingLookbackDays
      : Math.abs(offset) === 1
    if (!inWindow) continue
    const evidence = amountEvidence(line, row, t)
    if (!evidence) continue
    const texts = line.booking_dated ? [bookingText(offset)] : dayTexts(offset, line, row)
    const score = t.score.time * closeness(Math.abs(offset), window)
    edges.push(edge(line, row, ctx, t, evidence, { score, texts, gap: null }))
  }
  return edges
}

/**
 * Transfer rows with the line's leg, `to` on the other side when given, within `transferDays`; the
 * nearer day scores higher. The leg's amount: a row in two currencies (its other side typed, this
 * one derived at the day's rate) within the pair's `nearPercent`; a row in one currency as any
 * amount is (design §8.5, §8.6).
 */
function transferEdges(
  line: MatchLine,
  rows: readonly Transaction[],
  ctx: MatchContext,
  to: ShortId | null,
): Edge[] {
  const t = tolerancesOf(line, ctx)
  const edges: Edge[] = []
  for (const row of rows) {
    if (!isTransfer(row)) continue
    const other = line.amount.value < 0 ? row.account_id__to : row.account_id__from
    if (to !== null && other !== to) continue
    const offset = daysBetween(line.day, dayOf(row))
    if (Math.abs(offset) > t.transferDays) continue
    const evidence = transferEvidence(line, row, ctx, t)
    if (!evidence) continue
    const gap = bothTimed(line, row) ? gapOf(line, row) : null
    const what =
      to !== null ? 'a transfer between the same two accounts' : 'a transfer on this account'
    const named = { ...evidence, texts: [what, ...evidence.texts] }
    const score = t.score.time * closeness(Math.abs(offset), t.transferDays)
    edges.push(edge(line, row, ctx, t, named, { score, texts: [dayText(offset)], gap }))
  }
  return edges
}

function transferEvidence(
  line: MatchLine,
  row: Transaction,
  ctx: MatchContext,
  t: Tolerances,
): AmountEvidence | null {
  const leg = ownLeg(line, row)
  if (!leg) return null
  if (row.amount__from.currency === row.amount__to.currency) return amountEvidence(line, row, t)
  const fit = fitAmount(line, leg, t)
  if (fit) {
    return {
      weight: fit.exact ? t.score.exact : t.score.minorUnit,
      exact: fit.exact,
      foreign: false,
      texts: [fit.text],
    }
  }
  const percent = percentOff(line, leg)
  const near = ctx.tolerances(row.amount__from.currency, row.amount__to.currency).nearPercent
  if (percent === null || percent > near) return null
  return {
    weight: t.score.minorUnit,
    exact: false,
    foreign: false,
    texts: [`${percent.toFixed(1)} % apart in ${leg.currency}`],
  }
}

/** How far the leg is from the line's amount, in percent of the bank's; null in another currency. */
function percentOff(line: MatchLine, leg: MoneyAmount): number | null {
  if (leg.currency !== line.amount.currency) return null
  const bank = Math.abs(moneyToNumber(line.amount))
  return (Math.abs(moneyToNumber(leg) - bank) / bank) * 100
}

/**
 * The rules for a line with no row of its own (design §8.1, §8.3, §8.5), in this order: a
 * two-currency row at the same moment, near in the account's currency (a CSV line, no purchase
 * side); a row exactly an hour off; a row typed as "now" the same day; a transfer row within
 * `transferDays` (no evidence; with a known counterpart, only rows to it); any other row the same
 * day ("Two separate transactions" its default). Each waits.
 */
function fallbackRules(ctx: MatchContext): Rule[] {
  /** The rows whose amount fits the line (not only its paid side) and that `accept` takes. */
  const fitting =
    (accept: (line: MatchLine, row: Transaction, t: Tolerances) => When | null) =>
    (line: MatchLine, rows: readonly Transaction[]): Edge[] => {
      const t = tolerancesOf(line, ctx)
      const edges: Edge[] = []
      for (const row of rows) {
        // A row of a date only has no time to be an hour off, typed as now or far apart.
        if (!bothTimed(line, row)) continue
        const when = accept(line, row, t)
        if (!when) continue
        const evidence = amountEvidence(line, row, t)
        if (!evidence || evidence.foreign) continue
        edges.push(edge(line, row, ctx, t, evidence, { ...when, gap: gapOf(line, row) }))
      }
      return edges
    }
  const sameDay = (line: MatchLine, row: Transaction) => line.day === dayOf(row)
  const always = () => true

  const foreignLikely = (line: MatchLine, rows: readonly Transaction[]): Edge[] => {
    if (!line.timed || line.purchase !== null) return []
    const t = tolerancesOf(line, ctx)
    const S = t.sameMomentSeconds
    const edges: Edge[] = []
    for (const row of rows) {
      const leg = ownLeg(line, row)
      const world = worldSide(line, row)
      if (!leg || !world || world.currency === leg.currency) continue
      const percent = percentOff(line, leg)
      const near = ctx.tolerances(leg.currency, world.currency).nearPercent
      if (percent === null || percent > near) continue
      // The same moment; a row of a date only: the same date.
      const timedRow = !dateOnlyRow(row)
      const d = timedRow ? distance(line, row, t) : 0
      if (timedRow ? d > S : dayOf(row) !== line.day) continue
      const evidence = {
        weight: t.score.minorUnit,
        exact: false,
        foreign: true,
        texts: [`${percent.toFixed(1)} % apart in ${leg.currency}`, `paid in ${world.currency}`],
      }
      const when = timedRow
        ? { score: (t.score.time * (S - d)) / S, texts: timeTexts(line, row, t), gap: gapOf(line, row) }
        : { score: t.score.time, texts: dayTexts(0, line, row), gap: null }
      edges.push(edge(line, row, ctx, t, evidence, when))
    }
    return edges
  }

  const hourOff = fitting((line, row, t) => {
    if (!line.timed) return null
    const S = t.sameMomentSeconds
    const H = t.hourOffSeconds * 1000
    const d = Math.min(distance(line, row, t, H), distance(line, row, t, -H))
    return d <= S ? { score: (t.score.time * (S - d)) / S, texts: ['exactly one hour off'] } : null
  })
  const nowTime = fitting((line, row, t) =>
    line.timed &&
    distance(line, row, t) > t.sameMomentSeconds &&
    sameDay(line, row) &&
    row.transaction_at_source === 'now'
      ? { score: 0, texts: ['time typed as now'] }
      : null,
  )
  const sameDayFar = fitting((line, row, t) =>
    line.timed && distance(line, row, t) > t.sameMomentSeconds && sameDay(line, row)
      ? { score: 0, texts: [`same day, ${apart(gapOf(line, row))} apart`] }
      : null,
  )
  const suggestedTransfer = (line: MatchLine, rows: readonly Transaction[]): Edge[] =>
    line.other_account === null && TRANSFER_KINDS.has(line.kind)
      ? transferEdges(line, rows, ctx, line.counterpart)
      : []

  return [
    { reason: 'foreign_likely', edges: foreignLikely, rivals: false, proposes: always, near: true },
    { reason: 'hour_off', edges: hourOff, rivals: false, proposes: always, near: true },
    { reason: 'now_time', edges: nowTime, rivals: false, proposes: always, near: true },
    {
      reason: 'transfer_suggested',
      edges: suggestedTransfer,
      rivals: true,
      // An ATM line whose cash account is not known yet is shown the moves, none proposed.
      proposes: (line) => line.kind !== 'atm' || line.counterpart !== null,
      near: false,
    },
    { reason: 'same_day_far', edges: sameDayFar, rivals: false, proposes: () => false, near: true },
  ]
}

/** A gap of hours as '7 h 35 min'. */
function apart(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h === 0 ? `${m} min` : `${h} h ${m} min`
}

// ---------- one to one ----------

const byScore = (a: Edge, b: Edge) =>
  b.candidate.score - a.candidate.score ||
  (a.candidate.gap_seconds ?? Infinity) - (b.candidate.gap_seconds ?? Infinity) ||
  Math.abs(a.candidate.day_offset) - Math.abs(b.candidate.day_offset) ||
  instantOf(a.row) - instantOf(b.row) ||
  (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0)

const byTime = (a: Transaction, b: Transaction) =>
  instantOf(a) - instantOf(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Scores this close are equal: a lead of exactly `lead` counts (no floating-point crumbs). */
const EPSILON = 1e-9

interface AssignContext {
  taken: Set<UUID>
  contested: ReadonlySet<UUID>
  rank: ReadonlyMap<string, number>
  ctx: MatchContext
  /** Two lines about as near to one row (within `score.lead`) both wait. */
  rivals: boolean
}

/**
 * Assigns rows to the lines, one to one. Lines and rows that share candidates form groups.
 * - Twins: a group of k ≥ 2 equal lines and k equal rows that pair in time order (two equal small
 *   payments seconds apart, both typed) is paired in that order (design §8.1), unless a line has
 *   another free row that leads its own by `score.lead` (a merchant that agrees), or, for a row
 *   outside the group, leads or ties within `score.lead` (a foreign row with the same paid
 *   amount, a row a cent off with the merchant and the city): the twins' rows tie with each other
 *   by construction, a row beyond them does not. Groups of exact amounts are paired first, so a
 *   line a cent off does not break twins; a lone line is never a twin, so it always goes through
 *   the lead check below.
 * - Otherwise each line, best score first, takes its best free row when it leads the next by
 *   `score.lead`; a row taken frees the choice of the lines that wanted it too, so this repeats
 *   until nothing more is taken, and the lines left wait.
 * A line all of whose rows went to others gets null. A row in `contested` (another line still
 * chooses among it) is never taken. With `rivals`, a line does not take a row that another
 * undecided line, whose best row it is too, scores within `score.lead` of it.
 */
function assign(
  lines: readonly MatchLine[],
  edgesOf: ReadonlyMap<string, Edge[]>,
  { taken, contested, rank, ctx, rivals }: AssignContext,
): Map<string, Assigned> {
  const out = new Map<string, Assigned>()
  const freeEdges = (line: MatchLine) =>
    (edgesOf.get(line.ref) ?? []).filter((e) => !taken.has(e.row.id)).sort(byScore)
  const exactEdges = (line: MatchLine) =>
    freeEdges(line).filter((e) => e.candidate.exact_amount && !e.foreign)
  const leadOf = (line: MatchLine) => tolerancesOf(line, ctx).score.lead

  for (const edgesFor of [exactEdges, freeEdges]) {
    const targets = lines.filter((line) => !out.has(line.ref) && edgesFor(line).length > 0)
    for (const group of groups(targets, edgesFor)) {
      if (group.rows.some((row) => contested.has(row.id))) continue
      const pairs = twins(group.lines, group.rows, edgesFor, freeEdges, rank, leadOf)
      if (!pairs) continue
      const before = new Map(group.lines.map((line) => [line.ref, freeEdges(line)]))
      for (const [line, took] of pairs) {
        taken.add(took.row.id)
        out.set(line.ref, { took, edges: before.get(line.ref)! })
      }
    }
  }

  let open = lines.filter((line) => !out.has(line.ref) && (edgesOf.get(line.ref) ?? []).length > 0)
  while (open.length > 0) {
    const best = (line: MatchLine) => freeEdges(line)[0]?.candidate.score ?? -Infinity
    const ordered = [...open].sort(
      (a, b) => best(b) - best(a) || rank.get(a.ref)! - rank.get(b.ref)!,
    )
    const undecided = new Set(ordered)
    const still: MatchLine[] = []
    for (const line of ordered) {
      const edges = freeEdges(line)
      const [first, second] = edges
      if (!first) {
        out.set(line.ref, null)
        undecided.delete(line)
        continue
      }
      const lead = leadOf(line)
      const leads = !second || first.candidate.score - second.candidate.score >= lead - EPSILON
      const rivalled =
        rivals &&
        [...undecided].some((other) => {
          if (other === line) return false
          const theirs = freeEdges(other)[0]
          return (
            theirs !== undefined &&
            theirs.row.id === first.row.id &&
            first.candidate.score - theirs.candidate.score < lead - EPSILON
          )
        })
      if (leads && !rivalled && !contested.has(first.row.id)) {
        taken.add(first.row.id)
        out.set(line.ref, { took: first, edges })
        undecided.delete(line)
      } else still.push(line)
    }
    if (still.length === open.length) break
    open = still
  }
  for (const line of open) out.set(line.ref, { ambiguous: freeEdges(line) })
  return out
}

/** The connected groups of lines and the rows they may be. */
function groups(
  lines: readonly MatchLine[],
  edgesOf: (line: MatchLine) => Edge[],
): { lines: MatchLine[]; rows: Transaction[] }[] {
  const linesOfRow = new Map<UUID, MatchLine[]>()
  for (const line of lines) {
    for (const e of edgesOf(line)) {
      const sharing = linesOfRow.get(e.row.id)
      if (sharing) sharing.push(line)
      else linesOfRow.set(e.row.id, [line])
    }
  }
  const seen = new Set<string>()
  const out: { lines: MatchLine[]; rows: Transaction[] }[] = []
  for (const start of lines) {
    if (seen.has(start.ref)) continue
    const group = { lines: [] as MatchLine[], rows: new Map<UUID, Transaction>() }
    const queue = [start]
    seen.add(start.ref)
    while (queue.length > 0) {
      const line = queue.shift()!
      group.lines.push(line)
      for (const e of edgesOf(line)) {
        if (group.rows.has(e.row.id)) continue
        group.rows.set(e.row.id, e.row)
        for (const other of linesOfRow.get(e.row.id) ?? []) {
          if (seen.has(other.ref)) continue
          seen.add(other.ref)
          queue.push(other)
        }
      }
    }
    out.push({ lines: group.lines, rows: [...group.rows.values()] })
  }
  return out
}

/**
 * Twins: two or more lines and as many rows, the lines' amounts equal, the rows' legs equal, and
 * the i-th line in time order a candidate (`edgesOf`) of the i-th row in time order (rows at one
 * instant, typed to the minute, in the order they were typed: UUIDv7 ids sort so). Not when a line
 * has any other free row (`allEdgesOf`, not only this pass's) that leads its own by `score.lead`
 * (Netflix's line and Netflix's row), nor, for a row outside the group, one that leads or ties
 * within `score.lead` (a foreign row with the same paid amount, tied or ahead). The pairs, or null.
 */
function twins(
  lines: readonly MatchLine[],
  rows: readonly Transaction[],
  edgesOf: (line: MatchLine) => Edge[],
  allEdgesOf: (line: MatchLine) => Edge[],
  rank: ReadonlyMap<string, number>,
  leadOf: (line: MatchLine) => number,
): [MatchLine, Edge][] | null {
  const [first] = lines
  if (!first || lines.length < 2 || lines.length !== rows.length) return null
  const equalLines = lines.every(
    (line) => sameNumber(line.amount, first.amount) && sameNumber(line.fee, first.fee),
  )
  const legs = rows.map((row) => ownLeg(first, row))
  const firstLeg = legs[0]
  if (!equalLines || !firstLeg || !legs.every((leg) => leg !== null && sameNumber(leg, firstLeg))) {
    return null
  }
  const inOrder = [...lines].sort((a, b) => rank.get(a.ref)! - rank.get(b.ref)!)
  const rowsInOrder = [...rows].sort(byTime)
  const inGroup = new Set(rows.map((row) => row.id))
  const pairs: [MatchLine, Edge][] = []
  for (const [i, line] of inOrder.entries()) {
    const e = edgesOf(line).find((candidate) => candidate.row.id === rowsInOrder[i]!.id)
    if (!e) return null
    const lead = leadOf(line)
    const blocked = allEdgesOf(line).some((other) => {
      if (other.row.id === e.row.id) return false
      const gap = other.candidate.score - e.candidate.score
      // The twins' own rows tie with each other by construction; a row beyond them must not.
      return inGroup.has(other.row.id) ? gap >= lead - EPSILON : gap > -lead + EPSILON
    })
    if (blocked) return null
    pairs.push([line, e])
  }
  return pairs
}

// ---------- results ----------

/** "Add to this row", keeping Pavel's amounts: "Use the bank's amount" is his to pick. */
const add = (e: Edge): Decision => ({
  kind: 'add',
  transaction_id: e.row.id,
  use_bank_amount: false,
})

function added(took: Edge, edges: readonly Edge[]): MatchResult {
  return { kind: 'add', candidate: took.candidate, candidates: edges.map((e) => e.candidate) }
}

type WaitResult = Extract<MatchResult, { kind: 'wait' }>

function waitFor(
  reason: WaitResult['reason'],
  edges: readonly Edge[],
  preselected: Decision | null,
): WaitResult {
  return {
    kind: 'wait',
    reason,
    candidates: [...edges].sort(byScore).map((e) => e.candidate),
    preselected,
  }
}
