// MoneyLover's one-to-one matching (moneylover design §5, steps 2 and 3 of its order, M1–M6,
// M12–M16; the groups, M7–M11, are found apart, among the lines and legs left). A MoneyLover line
// carries a date, not a time, so every window here is in days, and every number is in
// `ML_TOLERANCES`.
//
// A candidate is a leg, not a row (§3.3, B1): the row's amount on one account, on the side the
// line's sign takes (an outgoing line the row's `from` side, an incoming one its `to` side), in the
// line's currency. So a two-currency row counts by its account side, and each side of a transfer
// is a candidate for a line of its own account (M12). A leg another MoneyLover line holds is no
// candidate; a bank statement line's hold is no obstacle (§4: MoneyLover is not a statement source).

import { wallOf } from '../../db/LocalMoment'
import type { MoneyAmount } from '../../db/MoneyAmount'
import type { ShortId } from '../../db/shortId'
import type { UUID } from '../../db/uuid'
import type { ImportLine, Transaction } from '../../db/types'
import { aligned, compareDecimals, decimalOf, keyText, minus, type Decimal } from '../decimals'
import { ML_TOLERANCES } from '../tolerances'
import type { MoneyLoverMode, WrittenFields } from '../types'
import { unitScale } from './numbers'
import { MONEYLOVER_SOURCE } from './types'

/** A MoneyLover line as the matching sees it. */
export interface MlMatchLine {
  ref: string
  account: ShortId // the app account its MoneyLover account is answered with
  day: string // 'YYYY-MM-DD', the Date column
  amount: MoneyAmount // signed, account side
  mode: MoneyLoverMode
  file_order: number // `ParsedLine.position`, never MoneyLover's ID column (it renumbers)
  adjustment: boolean // M13: never matches
}

/**
 * `${transaction_id}|${account}`: one leg of one row. The one format of a held or taken leg
 * (`heldLegs`, the groups, the transfers): every module that compares leg keys builds them here.
 */
export const legKey = (transaction: string, account: string) => `${transaction}|${account}`

/**
 * I1: the live MoneyLover lines recorded `replaced` by a live skipped line. Pavel ignored "Changed
 * in MoneyLover" (R8) on the row the old line made: the old line gave way to the edited row's line,
 * which writes nothing, so the old line still holds its row, as it was, while MoneyLover has the
 * edited row (never missing, never a stray row, no candidate for another line).
 */
export function ignoredChanges(recorded: readonly ImportLine[]): Set<UUID> {
  const skipped = new Set<string>()
  for (const line of recorded) {
    if (line.source === MONEYLOVER_SOURCE && line.deleted_at_utc === null && line.state === 'skipped')
      skipped.add(line.id)
  }
  const out = new Set<UUID>()
  for (const line of recorded) {
    if (line.source !== MONEYLOVER_SOURCE || line.deleted_at_utc !== null) continue
    if (line.state === 'replaced' && line.replaced_by !== null && skipped.has(line.replaced_by))
      out.add(line.id)
  }
  return out
}

/**
 * Legs another MoneyLover line holds (`written.leg`, `covers`), less those held only by `missing`
 * lines (S2). Only live MoneyLover lines hold a leg: a statement line's claim is no obstacle (§4),
 * a skipped line holds no row, and a line recorded `replaced` gave way to the line that replaced it
 * (R8), which holds whatever it took, unless that line is skipped (`ignoredChanges`: it still holds
 * its row). A line written before `leg` was kept holds its own account's.
 */
export function heldLegs(recorded: readonly ImportLine[], missing: ReadonlySet<UUID>): Set<string> {
  const held = new Set<string>()
  const ignored = ignoredChanges(recorded)
  for (const line of recorded) {
    if (line.source !== MONEYLOVER_SOURCE || line.deleted_at_utc !== null) continue
    if ((line.state === 'replaced' && !ignored.has(line.id)) || missing.has(line.id)) continue
    const written = (line.written ?? {}) as WrittenFields
    if (line.transaction_id !== null) {
      const leg = typeof written.leg === 'string' ? written.leg : line.account_id
      held.add(legKey(line.transaction_id, leg))
    }
    if (Array.isArray(written.covers)) {
      for (const covered of written.covers) {
        if (typeof covered?.transaction_id === 'string' && typeof covered.leg === 'string') {
          held.add(legKey(covered.transaction_id, covered.leg))
        }
      }
    }
  }
  return held
}

export type MlMatch =
  | { kind: 'match'; transaction_id: UUID; leg: ShortId; how: 'exact' | 'twins' } // M1, M2: ticked
  | {
      kind: 'proposed'
      transaction_id: UUID
      leg: ShortId
      why: 'near_day' | 'days_2_3' | 'minor_unit' | 'other_account' // M3, M3a, M5, M6: waits
    }
  | { kind: 'ambiguous'; candidates: UUID[] } // M4: waits, none chosen; nearest first
  | { kind: 'near'; transaction_id: UUID } // M5a: never a match; offered, none chosen
  | { kind: 'none' }

/** One leg of a live row: its unsigned amount on `account`, the row's own day (a day number) and instant. */
interface Leg {
  row: Transaction
  account: ShortId
  amount: Decimal
  key: string
  day: number
  at: number
}

const DAY_MS = 86_400_000
const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`)
/** A 'YYYY-MM-DD' as a day number, so that days apart is a subtraction, whatever the zone. */
const dayNumber = (day: string) => Math.round(dayMs(day) / DAY_MS)
const shiftDay = (day: string, by: number) =>
  new Date(dayMs(day) + by * DAY_MS).toISOString().slice(0, 10)

/** A pool's legs by day number, each day's in time order. */
type Pool = Map<number, Leg[]>

/** The side a signed amount takes: an outgoing line the row's `from` side, an incoming one its `to`. */
type Side = 'from' | 'to'
const sideOf = (amount: MoneyAmount): Side | null =>
  amount.value < 0 ? 'from' : amount.value > 0 ? 'to' : null
const poolKey = (account: string, side: Side, currency: string) => `${account}|${side}|${currency}`

const absDecimal = (d: Decimal): Decimal => (d.value < 0n ? { value: -d.value, scale: d.scale } : d)
/** The amount without its sign, exactly. */
const absolute = (m: MoneyAmount): Decimal => absDecimal(decimalOf(m))
/** |a − b|, exactly, at the finer of the two scales. */
const distanceOf = (a: Decimal, b: Decimal): Decimal => absDecimal(minus(a, b))

/**
 * The free legs of the live rows, by account, side and currency, then by day; held legs left out.
 * A line looks only at the days within its reach, never at a whole pool.
 */
function legPools(rows: readonly Transaction[], held: ReadonlySet<string>): Map<string, Pool> {
  const pools = new Map<string, Pool>()
  const add = (row: Transaction, account: ShortId | null, amount: MoneyAmount, side: Side) => {
    if (account === null) return
    const key = legKey(row.id, account)
    if (held.has(key)) return
    const leg: Leg = {
      row,
      account,
      amount: absolute(amount),
      key,
      day: dayNumber(wallOf(row.transaction_at).day),
      at: Date.parse(row.transaction_at.local),
    }
    const name = poolKey(account, side, amount.currency)
    let pool = pools.get(name)
    if (!pool) pools.set(name, (pool = new Map()))
    const list = pool.get(leg.day)
    if (list) list.push(leg)
    else pool.set(leg.day, [leg])
  }
  for (const row of rows) {
    if (row.deleted_at_utc !== null) continue
    add(row, row.account_id__from, row.amount__from, 'from')
    add(row, row.account_id__to, row.amount__to, 'to')
  }
  for (const pool of pools.values()) for (const list of pool.values()) list.sort(byTime)
  return pools
}

/** The legs of `pool` from `day − reach` to `day + reach`, day by day, each day's in time order. */
function legsAround(pool: Pool | undefined, day: number, reach: number): Leg[] {
  if (!pool) return []
  const out: Leg[] = []
  for (let d = day - reach; d <= day + reach; d++) {
    const list = pool.get(d)
    if (list) out.push(...list)
  }
  return out
}

/** Rows in time order, then by id (UUIDv7: the order they were made). */
const byTime = (a: Leg, b: Leg) =>
  a.at - b.at || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0)
const byFile = (a: MlMatchLine, b: MlMatchLine) =>
  a.file_order - b.file_order || (a.ref < b.ref ? -1 : a.ref > b.ref ? 1 : 0)

/**
 * One minor unit at `unitScale` (numbers.ts): the finest of the currency's decimals and the two
 * amounts' own (MoneyLover writes "12.4" for 12.40). A cent in euros, a sat in bitcoin, never
 * coarser than what either side wrote.
 */
function minorUnit(currency: string, a: Decimal, b: Decimal): Decimal {
  return { value: BigInt(ML_TOLERANCES.minorUnits), scale: unitScale(currency, [a.scale, b.scale]) }
}

/** M5a's reach: within `nearPercent` of the line, or `nearMinimum`, whichever is more. */
function withinNear(off: Decimal, line: Decimal): boolean {
  const minimum = ML_TOLERANCES.nearMinimum
  if (compareDecimals(off, { value: BigInt(minimum.value), scale: minimum.scale }) <= 0) return true
  const [offScaled, lineScaled] = aligned(off, line)
  return offScaled * 100n <= lineScaled * BigInt(ML_TOLERANCES.nearPercent)
}

/**
 * Each line's one-to-one outcome, by ref (design §5's order, steps 2 and 3):
 * 1. Lines of one account, sign and amount on one day settle against the free exact legs of that
 *    day: as many legs as lines pair in order, the lines in file order to the rows in time order
 *    (M1, M2); any other count waits with those legs listed (M4).
 * 2. A line with no exact leg on its day, against the legs step 1 left: the one exact leg a day
 *    away (M3), else the one exact leg 2 or 3 days away (M3a, one band: two such legs wait, M4),
 *    else the one leg a minor unit off within a day (M5), else the nearest near leg within a day
 *    (M5a), else the one exact leg of its day on another mapped account (M6: only when its own
 *    account has nothing). Several in a band wait (M4). Nothing here is ticked.
 * The lines to match are new ones: a line seen before already holds its leg. An adjustment (M13)
 * and a line of 0 match nothing and take nothing. The mode is not read: a line's rows are matched
 * first, and the mode decides only what matches nothing (§14). Two lines left over may be proposed
 * the same leg; the commit takes a leg once.
 */
export function matchMoneyLover(
  lines: readonly MlMatchLine[],
  rows: readonly Transaction[],
  held: ReadonlySet<string>,
  mapped: ReadonlySet<ShortId>, // the app accounts MoneyLover parts are answered with (for M6)
): Map<string, MlMatch> {
  const out = new Map<string, MlMatch>()
  const pools = legPools(rows, held)
  const taken = new Set<string>()
  const poolOf = (account: ShortId, line: MlMatchLine) => {
    const side = sideOf(line.amount)
    return side ? pools.get(poolKey(account, side, line.amount.currency)) : undefined
  }

  const active: MlMatchLine[] = []
  for (const line of lines) {
    if (line.adjustment || sideOf(line.amount) === null) out.set(line.ref, { kind: 'none' })
    else active.push(line)
  }

  // Step 1: the line's own day, the exact amount.
  const sameDay = new Map<string, MlMatchLine[]>()
  for (const line of active) {
    const key = `${poolKey(line.account, sideOf(line.amount)!, line.amount.currency)}|${keyText(absolute(line.amount))}|${line.day}`
    const group = sameDay.get(key)
    if (group) group.push(line)
    else sameDay.set(key, [line])
  }
  for (const group of sameDay.values()) {
    const first = group[0]!
    const amount = absolute(first.amount)
    const legs = legsAround(poolOf(first.account, first), dayNumber(first.day), 0).filter(
      (leg) => compareDecimals(leg.amount, amount) === 0,
    )
    if (legs.length === 0) continue
    const inOrder = [...group].sort(byFile)
    if (legs.length === group.length) {
      const how = group.length === 1 ? 'exact' : 'twins'
      inOrder.forEach((line, i) => {
        const leg = legs[i]!
        taken.add(leg.key)
        out.set(line.ref, { kind: 'match', transaction_id: leg.row.id, leg: leg.account, how })
      })
    } else {
      for (const line of inOrder) {
        out.set(line.ref, { kind: 'ambiguous', candidates: legs.map((leg) => leg.row.id) })
      }
    }
  }

  // Step 2: what step 1 left, nothing ticked.
  for (const line of active) {
    if (out.has(line.ref)) continue
    out.set(line.ref, beyondItsDay(line, poolOf, taken, mapped))
  }
  return out
}

function beyondItsDay(
  line: MlMatchLine,
  poolOf: (account: ShortId, line: MlMatchLine) => Pool | undefined,
  taken: ReadonlySet<string>,
  mapped: ReadonlySet<ShortId>,
): MlMatch {
  const amount = absolute(line.amount)
  const day = dayNumber(line.day)
  const away = (leg: Leg) => Math.abs(leg.day - day)
  const exact = (leg: Leg) => compareDecimals(leg.amount, amount) === 0
  const own = legsAround(poolOf(line.account, line), day, ML_TOLERANCES.proposeDays).filter(
    (leg) => !taken.has(leg.key),
  )

  const proposal = (legs: readonly Leg[], why: Extract<MlMatch, { kind: 'proposed' }>['why']) => {
    if (legs.length === 0) return null
    if (legs.length > 1) {
      const nearest = [...legs].sort((a, b) => away(a) - away(b) || byTime(a, b))
      return { kind: 'ambiguous', candidates: nearest.map((leg) => leg.row.id) } as const
    }
    const leg = legs[0]!
    return { kind: 'proposed', transaction_id: leg.row.id, leg: leg.account, why } as const
  }

  const dayAway = proposal(
    own.filter((leg) => exact(leg) && away(leg) === 1),
    'near_day',
  )
  if (dayAway) return dayAway
  const daysAway = proposal(
    own.filter((leg) => exact(leg) && away(leg) >= 2 && away(leg) <= ML_TOLERANCES.proposeDays),
    'days_2_3',
  )
  if (daysAway) return daysAway

  const withinADay = own
    .filter((leg) => away(leg) <= 1 && !exact(leg))
    .map((leg) => ({ leg, off: distanceOf(leg.amount, amount) }))
  const centOff = proposal(
    withinADay
      .filter(
        ({ leg, off }) =>
          compareDecimals(off, minorUnit(line.amount.currency, leg.amount, amount)) <= 0,
      )
      .map(({ leg }) => leg),
    'minor_unit',
  )
  if (centOff) return centOff
  const near = withinADay
    .filter(
      ({ leg, off }) =>
        compareDecimals(off, minorUnit(line.amount.currency, leg.amount, amount)) > 0 &&
        withinNear(off, amount),
    )
    .sort(
      (a, b) => compareDecimals(a.off, b.off) || away(a.leg) - away(b.leg) || byTime(a.leg, b.leg),
    )[0]
  if (near) return { kind: 'near', transaction_id: near.leg.row.id }

  // M6: the line's own day only (reach 0).
  const elsewhere: Leg[] = []
  for (const account of mapped) {
    if (account === line.account) continue
    for (const leg of legsAround(poolOf(account, line), day, 0)) {
      if (!taken.has(leg.key) && exact(leg)) elsewhere.push(leg)
    }
  }
  return proposal(elsewhere.sort(byTime), 'other_account') ?? { kind: 'none' }
}

/** §4: a line whose account has a staged statement line within `ML_TOLERANCES.proposeDays` of its day waits quietly. */
export function waitsForStagedStatement(
  line: Pick<MlMatchLine, 'account' | 'day'>,
  stagedStatement: ReadonlySet<string>,
): boolean {
  for (let by = -ML_TOLERANCES.proposeDays; by <= ML_TOLERANCES.proposeDays; by++) {
    if (stagedStatement.has(`${line.account}|${shiftDay(line.day, by)}`)) return true
  }
  return false
}

export type MlUnmatched =
  | { kind: 'waits_for_statement' } // M14
  | { kind: 'ask' } // M15: Add as a new row, Pick, Ignore; no default
  | { kind: 'add' } // M16, ticked
  | { kind: 'add_waits'; why: 'candidate' | 'near' | 'category' } // M16 that waits

/**
 * What becomes of a line that no row was given to (no `match`), by its account's mode (M14–M16).
 * The caller has already set apart an adjustment (M13: skipped by default).
 * - Augment: a line with no proposal, on or after the day of its account's newest statement line
 *   or with no statement line at all, waits quietly for the statement (M14, S3: that day counts as
 *   not yet covered); before it, it is asked (M15). `nearOrCandidate` is not read: a proposal or a
 *   near row is shown as such.
 * - Add (M16): `nearOrCandidate` is what `matchMoneyLover` found within 3 days, `candidate` for an
 *   exact row (a proposal a day or 2–3 days away, or several such rows), `near` for a near row:
 *   either makes it wait, so no row of his is added twice. Then a category not mapped
 *   (`undefined`) makes it wait for the category question. `null` is the answer "No category",
 *   which only a learned transfer category may have: the question is answered, so nothing waits
 *   on it here (a lone transfer side made an expense or an income needs a category, T6, which is
 *   the transfers' rule).
 */
export function unmatchedOutcome(
  line: MlMatchLine,
  ctx: {
    statementDay: string | null
    category: ShortId | null | undefined
    nearOrCandidate: 'candidate' | 'near' | null
  },
): MlUnmatched {
  if (line.mode === 'augment') {
    const covered = ctx.statementDay !== null && line.day < ctx.statementDay
    return covered ? { kind: 'ask' } : { kind: 'waits_for_statement' }
  }
  if (ctx.nearOrCandidate !== null) return { kind: 'add_waits', why: ctx.nearOrCandidate }
  if (ctx.category === undefined) return { kind: 'add_waits', why: 'category' }
  return { kind: 'add' }
}
