// What Add creates and what becomes of MoneyLover's transfer rows (moneylover design §7, §4,
// ruling R-transfer-names). Each side of a transfer is matched on its own account first
// (`matchMoneyLover`, M12); this module works out, for the sides nothing matched, whether the two
// sides make one new transfer (T1, T2), wait together (T4, T1a), give a row of his its other side
// (T5) or stand alone as an expense or an income (T6). A pair is never forced onto one row of
// the app: a side that matched keeps its match (T3, chains). Pure.

import { momentFromWallSeconds, wallOf, type LocalMoment } from '../../db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '../../db/MoneyAmount'
import type { TransactionCreateInput } from '../../db/repositories/TransactionsRepository'
import type { ShortId } from '../../db/shortId'
import type { Transaction } from '../../db/types'
import type { UUID } from '../../db/uuid'
import { compareDecimals, decimalOf, keyText } from '../decimals'
import { importTransactionId } from '../keys'
import { ML_TOLERANCES } from '../tolerances'
import type { MoneyLoverMode, ParsedLine } from '../types'
import { mlLineAt } from './keys'
import { legKey, type MlMatch } from './match'
import { joinedNote, mlNote } from './notes'
import { sideOfNote } from './reader'

/** The length of MoneyLover's transfer wording on each side, as the reader reads it (`sideOfNote`). */
const WORDING = { send: 'send to ', receive: 'received from ' } as const

/** The MoneyLover account a transfer note names, trimmed and in lower case; null for any other note (a one-sided row names none). */
function namedAccount(line: ParsedLine): string | null {
  const note = line.text.trim()
  const side = sideOfNote(note)
  if (side === null) return null
  const name = note.slice(WORDING[side].length).trim().toLowerCase()
  return name === '' ? null : name
}

const sameAccountName = (named: string | null, product: string) =>
  named !== null && named === product.trim().toLowerCase()

/** The line's 'YYYY-MM-DD' (the Date column). */
function dayOf(line: ParsedLine): string {
  if (line.date === null || !/^\d{4}-\d{2}-\d{2}$/.test(line.date)) {
    throw new Error(
      `A MoneyLover line at position ${line.position} has no date: ${String(line.date)}`,
    )
  }
  return line.date
}

/** A date only's moment: noon of its day in `zone`, as the bank import writes one (import design §6.6). */
function noonOf(line: ParsedLine, zone: string): LocalMoment {
  return momentFromWallSeconds(dayOf(line), '12:00:00', zone)
}

const unsigned = (m: MoneyAmount): MoneyAmount =>
  moneyAmount(Math.abs(m.value), m.scale, m.currency)

/** The Auto note of a row MoneyLover made (§7): where it came from and MoneyLover's category; the event never (MLOVER-01.4). */
function autoOf(line: ParsedLine): Record<string, unknown> {
  return { source: 'MoneyLover', category: line.ml?.category ?? '' }
}

/**
 * What Add creates (§7, MLOVER-07.3): an expense (a line going out) or an income (a line coming
 * in) on `account`, at noon of its date in `zone` with source `date`; one part in `category`; the
 * note (`mlNote`, MoneyLover's transfer wording left out) as `description__user`; no merchant, no
 * place, no journey and no tags; `description__auto` { source: 'MoneyLover', category }.
 * `category` null makes an input that waits: an expense or an income needs a category, so such an
 * input is only shown (a lone transfer side, `MlTransfer` 'lone'), never written as it is.
 */
export function addInput(
  line: ParsedLine,
  account: ShortId,
  category: ShortId | null,
  zone: string,
): TransactionCreateInput {
  const amount = unsigned(line.amount)
  const outgoing = line.amount.value < 0
  return {
    account_id__from: outgoing ? account : null,
    account_id__to: outgoing ? null : account,
    amount__from: amount,
    amount__to: amount,
    transaction_at: noonOf(line, zone),
    transaction_at_source: 'date',
    date_override: null,
    tags: [],
    categories: [{ category_id: category, amount__from: amount, amount__to: amount }],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: mlNote(line),
    description__auto: autoOf(line),
  }
}

/** One MoneyLover line as the transfers see it. */
export interface TransferSide {
  ref: string
  /** The line's id (`keyMoneyLover`'s `MlKeyed.id`): a row Add makes takes its id from it. */
  id: UUID
  line: ParsedLine
  /** The app account its MoneyLover account is answered with; null when ignored or still asked. */
  account: ShortId | null
  /** null: its MoneyLover account is still asked (MLOVER-02.7). */
  mode: MoneyLoverMode | 'ignore' | null
  match: MlMatch
  /** Its occurrence among the lines of its app account and key (`MlKeyed.occurrence`): twins pair by it. */
  occurrence: number
  /**
   * - `matched`: its match is ticked (M1, M2).
   * - `waits`: it waits on its own, on a row of the app (M3–M6, M4, M5a; on Add, an exact
   *   candidate or a near row within 3 days) or quietly for the bank's statement (M14).
   * - `unmatched`: no row of the app is its: M15 on Augment (asked), M16 on Add (an Add line that
   *   waits only on its category question is `unmatched`).
   */
  outcome: 'matched' | 'waits' | 'unmatched'
}

/** One new transfer from a send line and a receive line. */
export interface NewTransfer {
  refs: [string, string] // [send, receive]
  id: UUID // importTransactionId of both lines
  input: TransactionCreateInput
}

/**
 * One side made an expense or an income on its own account (T6). `category` is what goes to
 * `unmatchedOutcome`: undefined while the transfer category has no category of the app
 * (unanswered, or answered "No category"), so the line waits for one; `input` then carries none
 * and is never written as it is.
 */
export interface LoneRow {
  id: UUID // importTransactionId of its line
  input: TransactionCreateInput
  category: ShortId | undefined
}

export type MlTransfer =
  // T1, T2: both sides unmatched on Add accounts; both refs get this one transfer
  | ({ kind: 'new_transfer' } & NewTransfer)
  // T4: its partner waits (on a row, for the statement, or its account is asked); never added alone
  | { kind: 'waits_with_partner'; partner: string }
  // T1a: both unmatched, one or both on Augment; the bank's transfers on the route within 3 days,
  // nearest first, no default; `transfer` is what "Add as a new row" on either side makes
  | { kind: 'route_offers'; partner: string; transaction_ids: UUID[]; transfer: NewTransfer }
  // T5: its partner filled in a one-leg row of his (an expense or an income); proposed as its other side
  | { kind: 'other_side'; transaction_id: UUID }
  // T3: its partner filled in a transfer whose other leg is on this side's account, which matching
  // did not give it (another MoneyLover line holds it, or its amount is out of reach: MoneyLover's
  // far amount in another currency). It waits, never added by itself: that row's leg is offered
  // under "Pick one of my rows…" when `free`, nothing chosen; when not, the leg is another line's
  | { kind: 'partner_leg'; transaction_id: UUID; leg: ShortId; free: boolean }
  // T6: on an Add account, no partner, or one on an ignored account: an expense or an income
  | ({ kind: 'lone' } & LoneRow)
  // A chain on an Add side (its partner's row went to a third account) whose account holds a free
  // transfer leg from (or to) that third account within 3 days: those rows offered under "Pick one
  // of my rows…", nothing chosen; "Add as a new row" makes `row`. Never added by itself
  | { kind: 'chain_offers'; transaction_ids: UUID[]; row: LoneRow }
  // Its candidates do not settle on it (several and nothing tells which, or its one candidate is
  // unclear between it and another): it waits, nothing chosen, their refs offered (a pick goes in
  // `MoneyLoverChoice.partner`, read into `chosen`); never added by itself (as M4 and M11 wait)
  | { kind: 'partner_unclear'; candidates: string[] }
  // Its partner's MoneyLover account is answered with the same account of the app: the move
  // changes nothing in the app, so the line is skipped by default (Ignore, recorded `skipped`, as
  // M13); the app refuses a transfer from an account to itself
  | { kind: 'same_account'; partner: string }
  // as any row: a row that is no transfer (a fee, T7), a side that matched or waits on its own,
  // an ignored or asked side, an Augment side with no partner rule (M15)
  | { kind: 'alone' }

export interface TransferContext {
  /** The category map's answer for the line's MoneyLover category: undefined unanswered, null "No category". */
  categoryOf: (line: ParsedLine) => ShortId | null | undefined
  /** `heldLegs` (match.ts): legs other MoneyLover lines hold; route offers leave them out. */
  held: ReadonlySet<string>
  /** The partners Pavel picked, by line id (`TransferSide.id` → the picked line's id, `MoneyLoverChoice.partner`). */
  chosen: ReadonlyMap<UUID, UUID>
}

const ALONE: MlTransfer = { kind: 'alone' }

/** A transfer row (R-transfer-names): a send or a receive by its note, or one-sided by its category; an adjustment never. */
const isTransferRow = (line: ParsedLine) =>
  line.ml !== undefined && line.ml.transfer !== null && !line.ml.adjustment

/**
 * Whether two transfer rows are the two sides of one transfer: a send going out and a receive
 * coming in on the same day, on two MoneyLover accounts, either of the opposite amount in one
 * currency (T1), or in two currencies with each note naming the other's account (T2).
 */
function arePartners(a: TransferSide, b: TransferSide): boolean {
  const [send, receive] = a.line.ml!.transfer === 'send' ? [a.line, b.line] : [b.line, a.line]
  if (send.ml!.transfer !== 'send' || receive.ml!.transfer !== 'receive') return false
  if (send.date !== receive.date || send.product === receive.product) return false
  if (!(send.amount.value < 0 && receive.amount.value > 0)) return false
  if (send.amount.currency === receive.amount.currency) {
    return compareDecimals(decimalOf(unsigned(send.amount)), decimalOf(receive.amount)) === 0
  }
  return (
    sameAccountName(namedAccount(send), receive.product) &&
    sameAccountName(namedAccount(receive), send.product)
  )
}

const byRef = (a: TransferSide, b: TransferSide) => (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0)
const byOccurrence = (a: TransferSide, b: TransferSide) =>
  a.occurrence - b.occurrence || byRef(a, b)

/** Each side's candidates among `pool`: the sides it could be the other side of (`arePartners`). */
function candidatesIn(pool: readonly TransferSide[]): Map<string, TransferSide[]> {
  const byDay = new Map<string, TransferSide[]>()
  for (const side of pool) {
    const day = byDay.get(side.line.date!)
    if (day) day.push(side)
    else byDay.set(side.line.date!, [side])
  }
  const out = new Map<string, TransferSide[]>()
  for (const day of byDay.values()) {
    for (const side of day) {
      out.set(
        side.ref,
        day.filter((other) => other !== side && arePartners(side, other)).sort(byRef),
      )
    }
  }
  return out
}

/** What makes twins interchangeable: the MoneyLover account and the amount, exactly. */
const twinKey = (side: TransferSide) =>
  `${side.line.product}|${keyText(decimalOf(side.line.amount))}|${side.line.amount.currency}`

/**
 * Twins (§3.2, as M2 pairs them): k sends and k receives, k ≥ 2, all unmatched, the sends of one
 * MoneyLover account and amount, the receives too, each send's candidates exactly those receives
 * and each receive's exactly those sends. They pair one to one by occurrence, which stays the
 * same from export to export and on every device.
 */
function twinPairs(
  pool: readonly TransferSide[],
  candidates: ReadonlyMap<string, TransferSide[]>,
): [TransferSide, TransferSide][] {
  const groups = new Map<string, TransferSide[]>() // sends by the receives they could take
  for (const side of pool) {
    if (side.line.ml!.transfer !== 'send') continue
    const list = candidates.get(side.ref)!
    if (list.length < 2) continue
    const key = list.map((c) => c.ref).join('\n')
    const group = groups.get(key)
    if (group) group.push(side)
    else groups.set(key, [side])
  }
  const pairs: [TransferSide, TransferSide][] = []
  for (const sends of groups.values()) {
    const receives = candidates.get(sends[0]!.ref)!
    if (sends.length !== receives.length) continue
    const sendRefs = sends.map((s) => s.ref).sort()
    const exact = receives.every(
      (r) =>
        candidates
          .get(r.ref)!
          .map((c) => c.ref)
          .join('\n') === sendRefs.join('\n'),
    )
    const alike = (list: readonly TransferSide[]) =>
      list.every((s) => s.outcome === 'unmatched' && twinKey(s) === twinKey(list[0]!))
    if (!exact || !alike(sends) || !alike(receives)) continue
    const s = [...sends].sort(byOccurrence)
    const r = [...receives].sort(byOccurrence)
    s.forEach((send, i) => pairs.push([send, r[i]!]))
  }
  return pairs
}

/** The candidate a side takes on its own: its only one, else the only one its note names. */
function choiceOf(side: TransferSide, candidates: readonly TransferSide[]): TransferSide | null {
  if (candidates.length === 1) return candidates[0]!
  const named = namedAccount(side.line)
  if (named === null) return null
  const picked = candidates.filter((c) => sameAccountName(named, c.line.product))
  return picked.length === 1 ? picked[0]! : null
}

interface Partners {
  partner: Map<string, TransferSide>
  /** A side left without a partner: the candidates still open to it (none: it has no partner). */
  left: Map<string, TransferSide[]>
}

/**
 * Each transfer row's partner, in this order:
 * 0. the partner Pavel picked (`chosen`), while each is still a candidate of the other, neither
 *    matched a row and the other picked no third line;
 * 1. a send and a receive matched to the two legs of one row of the app are each other's, and
 *    leave every other side's candidates;
 * 2. twins pair by occurrence (`twinPairs`);
 * 3. two sides that each take the other (`choiceOf`: the only candidate, else the one the note
 *    names) pair.
 * Steps 2 and 3 run again over the sides left until nothing pairs. What is left keeps its
 * candidates: while it has any, it waits (`partner_unclear`); none, it has none.
 */
function partnersOf(sides: readonly TransferSide[], chosen: ReadonlyMap<UUID, UUID>): Partners {
  const transferRows = sides.filter((s) => isTransferRow(s.line) && s.line.date !== null)
  const partner = new Map<string, TransferSide>()
  const pairUp = (a: TransferSide, b: TransferSide) => {
    partner.set(a.ref, b)
    partner.set(b.ref, a)
  }

  const byId = new Map(transferRows.map((s) => [s.id, s]))
  for (const side of [...transferRows].sort(byRef)) {
    const picked = chosen.get(side.id)
    const other = picked === undefined ? undefined : byId.get(picked)
    if (!other || other === side || partner.has(side.ref) || partner.has(other.ref)) continue
    // A pick was made on an unclear side; once either side matched a row, its match decides.
    if (side.outcome === 'matched' || other.outcome === 'matched') continue
    const back = chosen.get(other.id)
    if (back !== undefined && back !== side.id) continue
    if (arePartners(side, other)) pairUp(side, other)
  }

  const onRow = new Map<string, TransferSide[]>()
  for (const side of transferRows) {
    if (side.match.kind !== 'match') continue
    const list = onRow.get(side.match.transaction_id)
    if (list) list.push(side)
    else onRow.set(side.match.transaction_id, [side])
  }
  for (const list of onRow.values()) {
    const sends = list.filter((s) => s.line.ml!.transfer === 'send')
    const receives = list.filter((s) => s.line.ml!.transfer === 'receive')
    if (sends.length === 1 && receives.length === 1) pairUp(sends[0]!, receives[0]!)
  }

  let pool = transferRows.filter((s) => !partner.has(s.ref))
  for (;;) {
    let candidates = candidatesIn(pool)
    const twins = twinPairs(pool, candidates)
    for (const [send, receive] of twins) pairUp(send, receive)
    if (twins.length > 0) {
      pool = pool.filter((s) => !partner.has(s.ref))
      candidates = candidatesIn(pool)
    }
    const choice = new Map<string, TransferSide>()
    for (const side of pool) {
      const picked = choiceOf(side, candidates.get(side.ref)!)
      if (picked) choice.set(side.ref, picked)
    }
    let paired = twins.length > 0
    for (const side of pool) {
      const other = choice.get(side.ref)
      if (other && !partner.has(side.ref) && choice.get(other.ref) === side) {
        pairUp(side, other)
        paired = true
      }
    }
    if (!paired) return { partner, left: candidates }
    pool = pool.filter((s) => !partner.has(s.ref))
  }
}

const DAY_MS = 86_400_000
const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS)

/**
 * Each MoneyLover line's transfer outcome, by ref; every side gets one (design §7):
 * - a side that is no transfer row, matched, waits on its own, or is ignored or asked: `alone`;
 * - an unmatched side with several candidate partners and nothing telling which:
 *   `partner_unclear` (it waits; never added by itself);
 * - an unmatched side whose partner is ignored, or that has none: on Add `lone` (T6), on Augment
 *   `alone` (M15 asks);
 * - its partner's MoneyLover account answered with the same app account: `same_account`;
 * - its partner's account asked, or its partner waits: `waits_with_partner` (T4);
 * - its partner matched: a one-leg row gives an Add side `other_side` (T5); a transfer whose other
 *   leg is on this side's account, which matching did not give it (held, or its amount out of
 *   reach), gives it `partner_leg` rather than add that money twice (T3); another transfer (a
 *   chain: the bank went through a third account) gives an Add side `chain_offers` when its
 *   account holds a free transfer leg from (or to) that third account within 3 days, else `lone`;
 *   an Augment side stays `alone`; a partner matched to a row not in `rows`: `waits_with_partner`;
 * - both unmatched: on two Add accounts one `new_transfer` (T1, T2); else `route_offers` (T1a).
 * Partners (`partnersOf`): the send and the receive of the same day on two MoneyLover accounts,
 * of the opposite amount in one currency, or in two currencies with each note naming the other's
 * account; two sides matched to one row first, then twins by occurrence, then the only candidate
 * or the one the note names.
 */
export function transferOutcomes(
  sides: readonly TransferSide[],
  rows: readonly Transaction[],
  zoneOf: (line: ParsedLine) => string,
  ctx: TransferContext,
): Map<string, MlTransfer> {
  const { partner: partners, left } = partnersOf(sides, ctx.chosen)
  const rowById = new Map(rows.map((row) => [row.id, row]))
  const taken = new Set<string>() // legs this review's own matches take
  for (const side of sides) {
    if (side.match.kind === 'match') taken.add(legKey(side.match.transaction_id, side.match.leg))
  }
  const pairs = new Map<string, NewTransfer>() // by the send's ref

  const loneRow = (side: TransferSide): LoneRow => {
    const answer = ctx.categoryOf(side.line)
    const category = typeof answer === 'string' ? answer : undefined
    return {
      id: importTransactionId([{ id: side.id, line_at: mlLineAt(side.line) }]),
      input: addInput(side.line, side.account!, category ?? null, zoneOf(side.line)),
      category,
    }
  }
  const lone = (side: TransferSide): MlTransfer => ({ kind: 'lone', ...loneRow(side) })

  const pairOf = (a: TransferSide, b: TransferSide): NewTransfer => {
    const [send, receive] = a.line.ml!.transfer === 'send' ? [a, b] : [b, a]
    const known = pairs.get(send.ref)
    if (known) return known
    const made = newTransfer(send, receive, ctx, zoneOf)
    pairs.set(send.ref, made)
    return made
  }

  /** The live rows from `from` to `to` within 3 days of the side's day whose leg on its account is free, nearest first. */
  const legOffers = (side: TransferSide, from: ShortId | null, to: ShortId | null): UUID[] => {
    const day = dayNumber(dayOf(side.line))
    return rows
      .filter(
        (row) =>
          row.deleted_at_utc === null &&
          row.account_id__from === from &&
          row.account_id__to === to &&
          !ctx.held.has(legKey(row.id, side.account!)) &&
          !taken.has(legKey(row.id, side.account!)),
      )
      .map((row) => ({
        row,
        away: Math.abs(dayNumber(wallOf(row.transaction_at).day) - day),
        at: Date.parse(row.transaction_at.local),
      }))
      .filter(({ away }) => away <= ML_TOLERANCES.proposeDays)
      .sort(
        (a, b) =>
          a.away - b.away ||
          a.at - b.at ||
          (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0),
      )
      .map(({ row }) => row.id)
  }

  /** T1a: the bank's transfers from the send's account to the receive's. */
  const routeOffers = (side: TransferSide, partner: TransferSide): UUID[] => {
    const [send, receive] = side.line.ml!.transfer === 'send' ? [side, partner] : [partner, side]
    return legOffers(side, send.account, receive.account)
  }

  const partnerMatched = (side: TransferSide, partner: TransferSide): MlTransfer => {
    if (side.mode !== 'add') return ALONE // the bank covers this side's day: it is asked (M15)
    const match = partner.match
    const row = match.kind === 'match' ? rowById.get(match.transaction_id) : undefined
    if (match.kind !== 'match' || !row) return waitsWith(partner) // never a second row
    if (row.account_id__from === null || row.account_id__to === null) {
      return { kind: 'other_side', transaction_id: row.id } // T5
    }
    const otherLeg = row.account_id__from === match.leg ? row.account_id__to : row.account_id__from
    if (otherLeg === side.account) {
      const key = legKey(row.id, otherLeg)
      const free = !ctx.held.has(key) && !taken.has(key)
      return { kind: 'partner_leg', transaction_id: row.id, leg: otherLeg, free } // T3
    }
    // A chain: the partner's row went to a third account, which may have moved the money on.
    const offers =
      side.line.ml!.transfer === 'receive'
        ? legOffers(side, otherLeg, side.account)
        : legOffers(side, side.account, otherLeg)
    if (offers.length > 0)
      return { kind: 'chain_offers', transaction_ids: offers, row: loneRow(side) }
    return lone(side)
  }

  const outcomeOf = (side: TransferSide): MlTransfer => {
    if (!isTransferRow(side.line)) return ALONE // T7: a fee row is a row of its own
    if (side.mode !== 'add' && side.mode !== 'augment') return ALONE
    if (side.account === null || side.outcome !== 'unmatched') return ALONE
    const partner = partners.get(side.ref)
    if (!partner) {
      const open = left.get(side.ref) ?? []
      if (open.some((c) => c.mode !== 'ignore')) {
        return { kind: 'partner_unclear', candidates: open.map((c) => c.ref) }
      }
      return side.mode === 'add' ? lone(side) : ALONE // T6: none, or only ignored ones
    }
    if (partner.mode === 'ignore') return side.mode === 'add' ? lone(side) : ALONE // T6
    if (partner.account === side.account) return { kind: 'same_account', partner: partner.ref }
    if (partner.mode === null || partner.account === null) return waitsWith(partner) // T4: asked
    if (partner.outcome === 'waits') return waitsWith(partner) // T4
    if (partner.outcome === 'matched') return partnerMatched(side, partner) // T3, T5
    const transfer = pairOf(side, partner)
    if (side.mode === 'add' && partner.mode === 'add') return { kind: 'new_transfer', ...transfer }
    return {
      kind: 'route_offers',
      partner: partner.ref,
      transaction_ids: routeOffers(side, partner),
      transfer,
    } // T1a
  }

  const out = new Map<string, MlTransfer>()
  for (const side of sides) out.set(side.ref, outcomeOf(side))
  return out
}

function waitsWith(partner: TransferSide): MlTransfer {
  return { kind: 'waits_with_partner', partner: partner.ref }
}

/** The category of a new transfer: the send's category of the app, else the receive's, else none. */
function transferCategory(send: ParsedLine, receive: ParsedLine, ctx: TransferContext) {
  const fromSend = ctx.categoryOf(send)
  if (typeof fromSend === 'string') return fromSend
  const fromReceive = ctx.categoryOf(receive)
  return typeof fromReceive === 'string' ? fromReceive : null
}

/**
 * The two notes as one text, as S7 joins a row's note group (`joinedNote`, read against the send's
 * amount, in file order), so the record of the transfer and its first update give the same text.
 */
function transferNote(send: ParsedLine, receive: ParsedLine): string | null {
  const [first, second] = send.position <= receive.position ? [send, receive] : [receive, send]
  return joinedNote([mlNote(first), mlNote(second)], unsigned(send.amount))
}

/**
 * One transfer from the send's account to the receive's (T1, T2): each side's own amount (two
 * currencies keep both), noon of their day in the send's zone, source `date`, its id from both lines.
 */
function newTransfer(
  send: TransferSide,
  receive: TransferSide,
  ctx: TransferContext,
  zoneOf: (line: ParsedLine) => string,
): NewTransfer {
  const from = unsigned(send.line.amount)
  const to = unsigned(receive.line.amount)
  const input: TransactionCreateInput = {
    account_id__from: send.account!,
    account_id__to: receive.account!,
    amount__from: from,
    amount__to: to,
    transaction_at: noonOf(send.line, zoneOf(send.line)),
    transaction_at_source: 'date',
    date_override: null,
    tags: [],
    categories: [
      {
        category_id: transferCategory(send.line, receive.line, ctx),
        amount__from: from,
        amount__to: to,
      },
    ],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: transferNote(send.line, receive.line),
    description__auto: autoOf(send.line),
  }
  const id = importTransactionId([
    { id: send.id, line_at: mlLineAt(send.line) },
    { id: receive.id, line_at: mlLineAt(receive.line) },
  ])
  return { refs: [send.ref, receive.ref], id, input }
}
