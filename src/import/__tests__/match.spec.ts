import { describe, it, expect } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { localMoment, momentAt, momentFromWallSeconds, type LocalMoment } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { TimeSource, Transaction } from '@/db/types'
import type { Candidate } from '../types'
import { tolerancesFor, type Tolerances } from '../tolerances'
import {
  matchLines,
  matchPair,
  type MatchContext,
  type MatchLine,
  type MatchResult,
} from '../match'

// Every value is made up (never copied from a real statement).

const REV = asShortId('rev-eur') // a Revolut EUR account
const JOINT = asShortId('rev-joint') // another Revolut EUR account of Pavel's
const IDBANK = asShortId('idbank-amd') // an AMD account in another bank
const FOOD = asShortId('food')
const UBER = asShortId('uber')
const AMAZON = asShortId('amazon')
const BERLIN = asShortId('berlin')
const CASH = asShortId('cash-eur')
const NETFLIX = asShortId('netflix')
const SPOTIFY = asShortId('spotify')

const eur = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'EUR')
const amd = (luma: number): MoneyAmount => moneyAmount(luma, 2, 'AMD')

/** The moment a wall clock 'YYYY-MM-DD HH:MM:SS' shows in `zone`. */
function wall(at: string, zone = 'Europe/Berlin'): LocalMoment {
  return momentFromWallSeconds(at.slice(0, 10), at.slice(11), zone)
}
/** The instant of a Berlin wall clock, as a CSV line's moment. */
const berlin = (at: string): Date => new Date(wall(at).local)

/**
 * A timed Revolut CSV card payment of −12.40 € at 09:12:30 Berlin on 7 Nov 2026. Its `day` is the
 * Berlin date of its moment unless given.
 */
function line(over: Partial<MatchLine> = {}): MatchLine {
  const at = over.at ?? berlin('2026-11-07 09:12:30')
  return {
    ref: 'L1',
    account_id: REV,
    at,
    timed: true,
    booking_dated: false,
    day: momentAt(at, 'Europe/Berlin').local.slice(0, 10),
    amount: eur(-1240),
    fee: eur(0),
    purchase: null,
    kind: 'card_payment',
    merchant: null,
    city: null,
    other_account: null,
    counterpart: null,
    ...over,
  }
}

/** A date-only line (a direct debit with a synthetic 00:00 UTC time, or a PDF line) on `day`. */
function dated(day: string, over: Partial<MatchLine> = {}): MatchLine {
  return line({ at: new Date(`${day}T00:00:00.000Z`), timed: false, day, ...over })
}

/** An expense of `cents` € from the Revolut account, typed at `at` (Berlin wall clock by default). */
function expense(
  id: string,
  cents: number,
  at: string | LocalMoment,
  over: Partial<Transaction> = {},
): Transaction {
  const amount = eur(cents)
  return {
    id: asUuid(id),
    account_id__from: REV,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: typeof at === 'string' ? wall(at) : at,
    transaction_at_source: 'typed' as TimeSource,
    date_override: null,
    tags: [],
    categories: [{ category_id: FOOD, amount__from: amount, amount__to: amount }],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: new Date('2026-11-07T20:00:00.000Z'),
    updated_at_utc: new Date('2026-11-07T20:00:00.000Z'),
    deleted_at_utc: null,
    ...over,
  }
}

/** A transfer row between two accounts, `from` side and `to` side as given. */
function transfer(
  id: string,
  from: [ShortId, MoneyAmount],
  to: [ShortId, MoneyAmount],
  at: string,
): Transaction {
  return expense(id, 0, at, {
    account_id__from: from[0],
    account_id__to: to[0],
    amount__from: from[1],
    amount__to: to[1],
    categories: [{ category_id: FOOD, amount__from: from[1], amount__to: to[1] }],
  })
}

function context(over: Partial<MatchContext> = {}): MatchContext {
  return {
    claimed: () => false,
    placeNames: (id) => (id === BERLIN ? ['Berlin'] : []),
    isOnline: (id) => id === AMAZON,
    tolerances: tolerancesFor,
    ...over,
  }
}

/**
 * Runs the matching and checks one to one on the result (design §8.1): every line has a result,
 * and within one account no row is added to by two lines nor proposed (pre-selected) to two lines.
 */
function match(lines: MatchLine[], rows: Transaction[], ctx = context()): Map<string, MatchResult> {
  const results = matchLines(lines, rows, ctx)
  const given = new Map<ShortId, Set<UUID>>()
  for (const l of lines) {
    const result = results.get(l.ref)
    expect(result, `a result for ${l.ref}`).toBeDefined()
    const id =
      result?.kind === 'add'
        ? result.candidate.transaction.id
        : result?.kind === 'wait' && result.preselected?.kind === 'add'
          ? result.preselected.transaction_id
          : null
    if (id === null) continue
    const ids = given.get(l.account_id) ?? new Set<UUID>()
    expect(ids.has(id), `row ${id} given twice on ${l.account_id}`).toBe(false)
    ids.add(id)
    given.set(l.account_id, ids)
  }
  return results
}

function only(results: Map<string, MatchResult>, ref = 'L1'): MatchResult {
  const result = results.get(ref)
  if (!result) throw new Error(`no result for ${ref}`)
  return result
}
/** The candidate a line was added to; throws when it was not. */
function chosen(result: MatchResult): Candidate {
  if (result.kind !== 'add') throw new Error(`expected add, got ${JSON.stringify(result)}`)
  return result.candidate
}
const added = (result: MatchResult): UUID => chosen(result).transaction.id
function waiting(result: MatchResult): Extract<MatchResult, { kind: 'wait' }> {
  if (result.kind !== 'wait') throw new Error(`expected wait, got ${result.kind}`)
  return result
}

describe('matchLines: lines with a time of day', () => {
  it('adds to a row of the same minute and amount', () => {
    const result = only(match([line()], [expense('r1', 1240, '2026-11-07 09:12:00')]))
    const candidate = chosen(result)
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.gap_seconds).toBe(30)
    expect(candidate.exact_amount).toBe(true)
    expect(candidate.reasons.join(', ')).toBe('same minute, exact amount')
  })

  it('adds within one minor unit when it is the only one', () => {
    const l = line({ at: berlin('2026-11-07 09:12:50') })
    const result = only(match([l], [expense('r1', 1241, '2026-11-07 09:13:10')]))
    const candidate = chosen(result)
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.exact_amount).toBe(false)
    expect(candidate.reasons.join(', ')).toBe('20 s apart, within 0.01 €')

    // Next to a row of the exact amount, the exact one is taken.
    const both = only(
      match(
        [line()],
        [expense('r1', 1241, '2026-11-07 09:12:30'), expense('r2', 1240, '2026-11-07 09:12:50')],
      ),
    )
    expect(added(both)).toBe('r2')
    // Two cents off is not the same amount.
    expect(only(match([line()], [expense('r1', 1242, '2026-11-07 09:12:30')])).kind).toBe('none')
  })

  it('TZ-11.6 matches across zones by the instant', () => {
    const almaty = expense('r1', 790, localMoment('2026-11-07T22:30:20.000+05:00', 'Asia/Almaty'))
    const result = only(
      match([line({ at: berlin('2026-11-07 18:30:20'), amount: eur(-790) })], [almaty]),
    )
    const candidate = chosen(result)
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.gap_seconds).toBe(0)
  })

  it('TZ-11.6 never pairs rows whole hours apart', () => {
    const l = line({ at: berlin('2026-11-07 18:30:20'), amount: eur(-790) })
    // The same wall clock in Yerevan is three hours earlier as an instant.
    const yerevan = expense('r1', 790, localMoment('2026-11-07T18:30:20.000+04:00', 'Asia/Yerevan'))
    const later = expense('r2', 790, '2026-11-07 20:30:20')
    for (const row of [yerevan, later]) {
      const result = waiting(only(match([l], [row])))
      expect(result.reason).toBe('same_day_far')
      expect(result.preselected).toEqual({ kind: 'separate' })
    }
  })

  it('waits when two rows fit', () => {
    const uber = line({ at: berlin('2026-11-07 18:30:20'), amount: eur(-790) })
    const rows = [
      expense('r1', 790, '2026-11-07 18:30:00'),
      expense('r2', 790, '2026-11-07 18:31:05'),
    ]
    const result = waiting(only(match([uber], rows)))
    expect(result.reason).toBe('ambiguous')
    expect(result.preselected).toBeNull()
    expect(result.candidates.map((c) => c.transaction.id)).toEqual(['r1', 'r2'])
  })

  it('a merchant that agrees decides', () => {
    const uber = line({ at: berlin('2026-11-07 18:30:20'), amount: eur(-790), merchant: UBER })
    const rows = [
      expense('r1', 790, '2026-11-07 18:30:00', { merchant_id: UBER }),
      expense('r2', 790, '2026-11-07 18:31:05'),
    ]
    const result = only(match([uber], rows))
    const candidate = chosen(result)
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.reasons).toContain('same merchant')
  })

  it('pairs twins in time order', () => {
    const l1 = line({ ref: 'L1', at: berlin('2026-11-07 10:00:01'), amount: eur(-250) })
    const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:00:14'), amount: eur(-250) })
    const r1 = expense('r1', 250, '2026-11-07 10:00:01')
    const r2 = expense('r2', 250, '2026-11-07 10:00:14')
    // Given in reverse, so the order comes from the times, not from the input.
    const results = match([l2, l1], [r2, r1])
    expect(added(only(results, 'L1'))).toBe('r1')
    expect(added(only(results, 'L2'))).toBe('r2')
  })

  it('pairs twins typed to the minute in the order they were typed', () => {
    const l1 = line({ ref: 'L1', at: berlin('2026-11-07 10:00:01'), amount: eur(-250) })
    const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:00:14'), amount: eur(-250) })
    // Both rows at 10:00:00; UUIDv7 ids sort in the order they were typed.
    const first = expense('0194a000-0000-7000-8000-000000000001', 250, '2026-11-07 10:00:00')
    const second = expense('0194a000-0000-7000-8000-000000000002', 250, '2026-11-07 10:00:00')
    const results = match([l2, l1], [second, first])
    expect(added(only(results, 'L1'))).toBe(first.id)
    expect(added(only(results, 'L2'))).toBe(second.id)
  })

  it('two equal lines and one row: one adds, the other is new', () => {
    const l1 = line({ ref: 'L1', at: berlin('2026-11-07 10:00:01'), amount: eur(-250) })
    const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:00:14'), amount: eur(-250) })
    const results = match([l1, l2], [expense('r1', 250, '2026-11-07 10:00:05')])
    expect(added(only(results, 'L1'))).toBe('r1')
    expect(only(results, 'L2').kind).toBe('none')
  })

  it('a line whose only row is taken frees another line to take its other row', () => {
    // L1 alone fits r1 and r2 about as well; L2 (7.90 plus a 0.15 fee) fits only r2, so L1 is r1.
    const l1 = line({ ref: 'L1', at: berlin('2026-11-07 18:30:20'), amount: eur(-790) })
    const l2 = line({
      ref: 'L2',
      at: berlin('2026-11-07 18:31:30'),
      amount: eur(-805),
      fee: eur(15),
    })
    const rows = [
      expense('r1', 790, '2026-11-07 18:30:01'),
      expense('r2', 790, '2026-11-07 18:31:05'),
    ]
    const results = match([l1, l2], rows)
    expect(added(only(results, 'L1'))).toBe('r1')
    expect(added(only(results, 'L2'))).toBe('r2')
  })

  it('a disagreeing city costs nothing', () => {
    const uber = line({ at: berlin('2026-11-07 18:30:20'), amount: eur(-790), city: 'Köln' })
    const plain = [
      expense('r1', 790, '2026-11-07 18:30:00'),
      expense('r2', 790, '2026-11-07 18:31:05'),
    ]
    const atBerlin = [{ ...plain[0]!, location_id: BERLIN }, plain[1]!]
    const without = waiting(only(match([uber], plain)))
    const result = waiting(only(match([uber], atBerlin)))
    expect(result.reason).toBe('ambiguous')
    expect(result.candidates.map((c) => c.score)).toEqual(without.candidates.map((c) => c.score))

    // A merchant that agrees still decides, the city that disagrees taking nothing away.
    const withMerchant = only(
      match([{ ...uber, merchant: UBER }], [{ ...atBerlin[0]!, merchant_id: UBER }, plain[1]!]),
    )
    expect(added(withMerchant)).toBe('r1')
  })

  it('a city that agrees adds weight, and an online merchant ignores the city', () => {
    const at = berlin('2026-11-07 18:30:20')
    const rows = [
      expense('r1', 790, '2026-11-07 18:30:20', { location_id: BERLIN }),
      expense('r2', 790, '2026-11-07 18:31:20'),
    ]
    const shop = line({ at, amount: eur(-790), city: 'BERLIN' })
    const result = only(match([shop], rows))
    const candidate = chosen(result)
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.reasons).toContain('the city agrees: BERLIN')

    // The line's merchant is online: its city is where the company is registered.
    expect(waiting(only(match([{ ...shop, merchant: AMAZON }], rows))).reason).toBe('ambiguous')
    // The row's merchant is online.
    const online = [{ ...rows[0]!, merchant_id: AMAZON }, rows[1]!]
    expect(waiting(only(match([shop], online))).reason).toBe('ambiguous')
  })

  it('matches only rows on its account, with its sign, live', () => {
    const l = line()
    const elsewhere = expense('r1', 1240, '2026-11-07 09:12:00', { account_id__from: JOINT })
    const income = expense('r2', 1240, '2026-11-07 09:12:00', {
      account_id__from: null,
      account_id__to: REV,
    })
    const deleted = expense('r3', 1240, '2026-11-07 09:12:00', { deleted_at_utc: new Date() })
    expect(only(match([l], [elsewhere, income, deleted])).kind).toBe('none')
    // A refund (+) adds to the income row.
    expect(added(only(match([line({ amount: eur(1240), kind: 'card_refund' })], [income])))).toBe(
      'r2',
    )
  })

  it('a row claimed by a line of the same account is no candidate; one claimed only by another account’s line still is', () => {
    const row = transfer('r1', [REV, eur(5000)], [JOINT, eur(5000)], '2026-11-07 09:12:00')
    const l = line({ amount: eur(-5000), kind: 'transfer' })
    const claimedByRev = context({ claimed: (account, id) => account === REV && id === 'r1' })
    const claimedByJoint = context({ claimed: (account, id) => account === JOINT && id === 'r1' })
    expect(only(match([l], [row], claimedByRev)).kind).toBe('none')
    expect(added(only(match([l], [row], claimedByJoint)))).toBe('r1')
  })

  it('a transfer between two of Pavel’s accounts takes one line of each account', () => {
    const row = transfer('r1', [REV, eur(5000)], [JOINT, eur(5000)], '2026-11-07 09:12:00')
    const out = line({ ref: 'out', amount: eur(-5000), kind: 'transfer' })
    const into = line({ ref: 'in', account_id: JOINT, amount: eur(5000), kind: 'transfer' })
    const results = match([out, into], [row])
    expect(added(only(results, 'out'))).toBe('r1')
    expect(added(only(results, 'in'))).toBe('r1')
  })

  it('a row holding the price without the fee is the same payment', () => {
    // Amount −14.78, Fee 0.15: the account side is −14.93.
    const l = line({ amount: eur(-1493), fee: eur(15) })
    const result = only(match([l], [expense('r1', 1478, '2026-11-07 09:12:10')]))
    const candidate = chosen(result)
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.exact_amount).toBe(true)
    expect(candidate.reasons).toContain('the fee explains 0.15')
    // The whole account side also matches, as an exact amount.
    expect(added(only(match([l], [expense('r1', 1493, '2026-11-07 09:12:10')])))).toBe('r1')
    // Interest, an income: +0.14 gross, 0.04 tax withheld, 0.10 received.
    const interest = line({ amount: eur(10), fee: eur(4), kind: 'interest' })
    const gross = expense('r2', 14, '2026-11-07 09:12:10', {
      account_id__from: null,
      account_id__to: REV,
    })
    expect(added(only(match([interest], [gross])))).toBe('r2')
    // A fee of one cent is still the fee, not a rounding.
    const cent = line({ amount: eur(-1479), fee: eur(1) })
    const fit = chosen(only(match([cent], [expense('r3', 1478, '2026-11-07 09:12:10')])))
    expect(fit.exact_amount).toBe(true)
    expect(fit.reasons).toContain('the fee explains 0.01')
    // A charge (Amount 0.00, the whole charge in Fee) has no price: a row of 0.00 is not it.
    const charge = line({ amount: eur(-50), fee: eur(50), kind: 'charge' })
    expect(only(match([charge], [expense('r4', 0, '2026-11-07 09:12:10')])).kind).toBe('none')
    expect(added(only(match([charge], [expense('r5', 50, '2026-11-07 09:12:10')])))).toBe('r5')
  })

  it('adds a foreign payment by its purchase side, and waits when the euros differ', () => {
    const paid = amd(1_000_000) // 10,000.00 AMD at the till
    const l = line({ amount: eur(-2340), purchase: paid })
    const typed = (cents: number) =>
      expense('r1', cents, '2026-11-07 09:12:10', {
        amount__to: paid,
        categories: [{ category_id: FOOD, amount__from: eur(cents), amount__to: paid }],
      })
    expect(added(only(match([l], [typed(2340)])))).toBe('r1')

    // The default adds keeping Pavel's amounts; the bank's amount is his to pick.
    const result = waiting(only(match([l], [typed(2290)])))
    expect(result.reason).toBe('foreign_amount_differs')
    expect(result.preselected).toEqual({
      kind: 'add',
      transaction_id: 'r1',
      use_bank_amount: false,
    })
    // Another price paid in AMD is another payment, not a correction to offer.
    const other = expense('r2', 2106, '2026-11-07 09:12:10', { amount__to: amd(900_000) })
    expect(only(match([l], [other])).kind).toBe('none')
    // Without times (a PDF alone), on its date.
    const pdf = dated('2026-11-07', { amount: eur(-2340), purchase: paid })
    expect(waiting(only(match([pdf], [typed(2290)]))).reason).toBe('foreign_amount_differs')
    // A booking-dated card line finding it days before keeps Pavel's amounts too.
    const booked = dated('2026-11-09', { amount: eur(-2340), purchase: paid, booking_dated: true })
    const days = waiting(only(match([booked], [typed(2290)])))
    expect(days.reason).toBe('booking_date')
    expect(days.preselected).toEqual({ kind: 'add', transaction_id: 'r1', use_bank_amount: false })
  })

  it('suggests a two-currency row near in euros without the PDF', () => {
    const l = line({ amount: eur(-2340) })
    const typed = (cents: number) =>
      expense('r1', cents, '2026-11-07 09:12:10', {
        amount__to: amd(1_000_000),
        categories: [{ category_id: FOOD, amount__from: eur(cents), amount__to: amd(1_000_000) }],
      })
    const near = waiting(only(match([l], [typed(2300)]))) // 1.7 % less
    expect(near.reason).toBe('foreign_likely')
    expect(near.preselected).toEqual({ kind: 'add', transaction_id: 'r1', use_bank_amount: false })
    expect(only(match([l], [typed(2237)])).kind).toBe('none') // 4.4 % less

    // The pair's own tolerance is the one used.
    const wide = (a: string, b: string): Tolerances =>
      [a, b].sort().join('/') === 'AMD/EUR'
        ? { ...tolerancesFor(a, b), nearPercent: 5 }
        : tolerancesFor(a, b)
    expect(waiting(only(match([l], [typed(2237)], context({ tolerances: wide })))).reason).toBe(
      'foreign_likely',
    )
    // One currency keeps the exact amount: 1.7 % off in euros only is no match.
    expect(only(match([l], [expense('r1', 2300, '2026-11-07 09:12:10')])).kind).toBe('none')
  })

  it('TZ-11.7 proposes a receipt an hour off as the same payment', () => {
    const l = line({ at: berlin('2026-07-15 14:04:10'), day: '2026-07-15' })
    const receipt = expense('r1', 1240, '2026-07-15 13:04:20', { transaction_at_source: 'receipt' })
    const result = waiting(only(match([l], [receipt])))
    expect(result.reason).toBe('hour_off')
    expect(result.preselected).toEqual({
      kind: 'add',
      transaction_id: 'r1',
      use_bank_amount: false,
    })
    expect(result.candidates[0]?.reasons).toContain('exactly one hour off')
  })

  it('TZ-01.4 a row typed as now the same day waits as likely', () => {
    const l = line({ at: berlin('2026-11-07 12:40:00') })
    const now = expense('r1', 1240, '2026-11-07 20:15:00', { transaction_at_source: 'now' })
    const result = waiting(only(match([l], [now])))
    expect(result.reason).toBe('now_time')
    expect(result.preselected).toEqual({
      kind: 'add',
      transaction_id: 'r1',
      use_bank_amount: false,
    })
    expect(result.candidates[0]?.reasons).toContain('time typed as now')
  })

  it('a row the same day but later waits as two separate', () => {
    const l = line({ at: berlin('2026-11-07 12:40:00') })
    const result = waiting(only(match([l], [expense('r1', 1240, '2026-11-07 20:15:00')])))
    expect(result.reason).toBe('same_day_far')
    expect(result.preselected).toEqual({ kind: 'separate' })
    expect(result.candidates[0]?.reasons).toContain('same day, 7 h 35 min apart')
    // The next day is not the same day.
    expect(only(match([l], [expense('r1', 1240, '2026-11-08 08:15:00')])).kind).toBe('none')
  })

  it('a row already given to a line is not proposed to another', () => {
    const l1 = line({ ref: 'L1', at: berlin('2026-11-07 09:12:30') })
    const l2 = line({ ref: 'L2', at: berlin('2026-11-07 15:00:00') })
    const results = match([l1, l2], [expense('r1', 1240, '2026-11-07 09:12:00')])
    expect(added(only(results, 'L1'))).toBe('r1')
    expect(only(results, 'L2').kind).toBe('none')
  })

  it('a line with a time of day comes before a dated line for the same row', () => {
    const debit = dated('2026-11-07', { ref: 'debit', amount: eur(-4500), kind: 'transfer' })
    const card = line({ ref: 'card', at: berlin('2026-11-07 09:12:30'), amount: eur(-4500) })
    const results = match([debit, card], [expense('r1', 4500, '2026-11-07 09:12:10')])
    expect(added(only(results, 'card'))).toBe('r1')
    expect(only(results, 'debit').kind).not.toBe('add')
  })

  it('a row another line is still choosing among is not added to on evidence', () => {
    const x = transfer('x', [REV, eur(20000)], [IDBANK, amd(7_800_000)], '2026-11-07 09:12:10')
    const y = transfer('y', [REV, eur(20000)], [JOINT, eur(20000)], '2026-11-07 09:12:50')
    const torn = line({ ref: 'torn', amount: eur(-20000), kind: 'transfer' })
    const named = line({
      ref: 'named',
      at: berlin('2026-11-05 10:00:00'),
      day: '2026-11-05',
      amount: eur(-20000),
      kind: 'transfer',
      other_account: IDBANK,
    })
    const results = match([torn, named], [x, y])
    const first = waiting(only(results, 'torn'))
    expect(first.reason).toBe('ambiguous')
    expect(first.candidates.map((c) => c.transaction.id)).toEqual(['x', 'y'])
    // It waits too, as a suggested transfer, listing the row without taking it.
    const second = waiting(only(results, 'named'))
    expect(second.reason).toBe('transfer_suggested')
    expect(second.preselected).toBeNull()
    expect(second.candidates.map((c) => c.transaction.id)).toEqual(['x'])
  })

  it('a waiting line does not list a row another line got as its default', () => {
    const m = dated('2026-11-03', { ref: 'M', merchant: UBER })
    const y = expense('y', 1240, '2026-11-02 12:00:00', { merchant_id: UBER })
    const z = expense('z', 1240, '2026-11-04 12:00:00')
    const n = line({ ref: 'N', at: berlin('2026-11-04 13:00:10'), day: '2026-11-04' })
    const results = match([m, n], [y, z])
    const near = waiting(only(results, 'M'))
    expect(near.reason).toBe('near_day')
    expect(near.preselected).toEqual({ kind: 'add', transaction_id: 'y', use_bank_amount: false })
    expect(near.candidates.map((c) => c.transaction.id)).toEqual(['y'])
    const hour = waiting(only(results, 'N'))
    expect(hour.reason).toBe('hour_off')
    expect(hour.preselected).toEqual({ kind: 'add', transaction_id: 'z', use_bank_amount: false })
  })

  it('a row typed to the minute stands for its whole minute', () => {
    // A receipt printed at 12:30:58, typed "12:30"; the bank wrote 12:31:03 (design §8.1).
    const l = line({ at: berlin('2026-11-07 12:31:03') })
    const candidate = chosen(only(match([l], [expense('r1', 1240, '2026-11-07 12:30:00')])))
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.gap_seconds).toBe(63)
    expect(candidate.reasons).toContain('typed to the minute')
    // Past the minute and 60 s more, no.
    expect(only(match([l], [expense('r1', 1240, '2026-11-07 12:29:00')])).kind).not.toBe('add')
    // A row with seconds, or a time read from a receipt, is its instant: ±60 s.
    expect(only(match([l], [expense('r1', 1240, '2026-11-07 12:30:01')])).kind).not.toBe('add')
    const receipt = expense('r1', 1240, '2026-11-07 12:30:00', { transaction_at_source: 'receipt' })
    expect(only(match([l], [receipt])).kind).not.toBe('add')
    // A row saved before the time's source was kept counts as typed.
    const old = expense('r1', 1240, '2026-11-07 12:30:00', { transaction_at_source: null })
    expect(added(only(match([l], [old])))).toBe('r1')
  })

  it('twins typed to the minute pair even when the second line is past the minute', () => {
    const l1 = line({ ref: 'L1', at: berlin('2026-11-07 10:00:50'), amount: eur(-250) })
    const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:01:05'), amount: eur(-250) })
    const first = expense('0194a000-0000-7000-8000-000000000001', 250, '2026-11-07 10:00:00')
    const second = expense('0194a000-0000-7000-8000-000000000002', 250, '2026-11-07 10:00:00')
    const results = match([l2, l1], [second, first])
    expect(added(only(results, 'L1'))).toBe(first.id)
    expect(added(only(results, 'L2'))).toBe(second.id)
    // Typed a minute apart.
    const r1 = expense('r1', 250, '2026-11-07 10:00:00')
    const r2 = expense('r2', 250, '2026-11-07 10:01:00')
    const apart = match([l1, l2], [r2, r1])
    expect(added(only(apart, 'L1'))).toBe('r1')
    expect(added(only(apart, 'L2'))).toBe('r2')
  })

  it('a merchant that leads keeps twins from crossing', () => {
    // Two subscriptions billed at the same second; Pavel typed both "00:00", Spotify first.
    const netflix = line({
      ref: 'netflix',
      at: berlin('2026-11-07 00:00:05'),
      amount: eur(-999),
      merchant: NETFLIX,
    })
    const spotify = line({
      ref: 'spotify',
      at: berlin('2026-11-07 00:00:07'),
      amount: eur(-999),
      merchant: SPOTIFY,
    })
    const forSpotify = expense('0194a000-0000-7000-8000-000000000001', 999, '2026-11-07 00:00:00', {
      merchant_id: SPOTIFY,
    })
    const forNetflix = expense('0194a000-0000-7000-8000-000000000002', 999, '2026-11-07 00:00:00', {
      merchant_id: NETFLIX,
    })
    const results = match([netflix, spotify], [forSpotify, forNetflix])
    expect(added(only(results, 'netflix'))).toBe(forNetflix.id)
    expect(added(only(results, 'spotify'))).toBe(forSpotify.id)
  })

  it('twins pair on their exact amounts, whatever a line a cent off', () => {
    const l1 = line({ ref: 'L1', at: berlin('2026-11-07 10:00:01'), amount: eur(-250) })
    const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:00:14'), amount: eur(-250) })
    const l3 = line({ ref: 'L3', at: berlin('2026-11-07 10:00:30'), amount: eur(-251) })
    const r1 = expense('r1', 250, '2026-11-07 10:00:01')
    const r2 = expense('r2', 250, '2026-11-07 10:00:14')
    const results = match([l1, l2, l3], [r1, r2])
    expect(added(only(results, 'L1'))).toBe('r1')
    expect(added(only(results, 'L2'))).toBe('r2')
    expect(only(results, 'L3').kind).toBe('none')
  })

  it('a lone line with one exact row still needs a lead over its other rows', () => {
    // A foreign payment typed twice: in AMD at the till (the euros estimated) and in EUR.
    const paid = amd(1_000_000)
    const foreign = (id: string, at: string) =>
      expense(id, 2290, at, {
        transaction_at_source: 'receipt',
        merchant_id: UBER,
        amount__to: paid,
        categories: [{ category_id: FOOD, amount__from: eur(2290), amount__to: paid }],
      })
    const l = line({
      at: berlin('2026-11-07 10:00:30'),
      amount: eur(-2340),
      purchase: paid,
      merchant: UBER,
    })
    const inEuros = expense('e-exact', 2340, '2026-11-07 10:01:25', {
      transaction_at_source: 'receipt',
    })
    // The AMD row leads (same paid amount, minute and merchant): it is proposed, nothing is added.
    const leading = waiting(
      only(match([l], [inEuros, foreign('f-foreign', '2026-11-07 10:00:30')])),
    )
    expect(leading.reason).toBe('foreign_amount_differs')
    expect(leading.preselected).toEqual({
      kind: 'add',
      transaction_id: 'f-foreign',
      use_bank_amount: false,
    })
  })

  it('an exact row is not taken over a nearer row one cent off with the merchant and city', () => {
    const shop = line({
      at: berlin('2026-11-07 10:00:30'),
      amount: eur(-250),
      merchant: UBER,
      city: 'Berlin',
    })
    const exact = expense('e-exact', 250, '2026-11-07 10:01:25', {
      transaction_at_source: 'receipt',
    })
    const cent = expense('m-cent', 251, '2026-11-07 10:00:30', {
      transaction_at_source: 'receipt',
      merchant_id: UBER,
      location_id: BERLIN,
    })
    expect(waiting(only(match([shop], [exact, cent]))).reason).toBe('ambiguous')
  })

  describe('a dated line with a purchase and both rows on its date', () => {
    const paid = amd(1_000_000)
    const pdf = dated('2026-11-07', { amount: eur(-2340), purchase: paid })
    const morning = expense('e-exact', 2340, '2026-11-07 08:00:00')
    const evening = (merchant: ShortId | null) =>
      expense('f-foreign', 2290, '2026-11-07 19:00:00', {
        merchant_id: merchant,
        amount__to: paid,
        categories: [{ category_id: FOOD, amount__from: eur(2290), amount__to: paid }],
      })

    it('waits when neither row leads', () => {
      const tied = waiting(only(match([pdf], [morning, evening(null)])))
      expect(tied.reason).toBe('ambiguous')
      expect(tied.candidates.map((c) => c.transaction.id).sort()).toEqual(['e-exact', 'f-foreign'])
    })

    it('proposes the foreign row when it leads', () => {
      const ahead = waiting(only(match([{ ...pdf, merchant: UBER }], [morning, evening(UBER)])))
      expect(ahead.reason).toBe('foreign_amount_differs')
      expect(ahead.preselected).toEqual({
        kind: 'add',
        transaction_id: 'f-foreign',
        use_bank_amount: false,
      })
    })
  })

  it('twins are not paired over a row that leads for one of them', () => {
    const paid = amd(1_000_000)
    const l1 = line({
      ref: 'L1',
      at: berlin('2026-11-07 10:00:10'),
      amount: eur(-2340),
      purchase: paid,
      merchant: UBER,
    })
    const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:00:40'), amount: eur(-2340) })
    const receipt = { transaction_at_source: 'receipt' as TimeSource }
    const e1 = expense('e1', 2340, '2026-11-07 10:00:30', receipt)
    const e2 = expense('e2', 2340, '2026-11-07 10:00:50', receipt)
    const f = expense('f-foreign', 2290, '2026-11-07 10:00:10', {
      ...receipt,
      merchant_id: UBER,
      amount__to: paid,
      categories: [{ category_id: FOOD, amount__from: eur(2290), amount__to: paid }],
    })
    const results = match([l1, l2], [e1, e2, f])
    const first = waiting(only(results, 'L1'))
    expect(first.reason).toBe('foreign_amount_differs')
    expect(first.preselected).toEqual({
      kind: 'add',
      transaction_id: 'f-foreign',
      use_bank_amount: false,
    })
    expect(only(results, 'L2').kind).not.toBe('add')
  })

  describe('twins are not paired beside a row outside them that ties for one line', () => {
    const paid = amd(1_000_000)
    const receipt = { transaction_at_source: 'receipt' as TimeSource }
    /** Paid 10,000.00 AMD, its euros estimated at 22.90: no merchant, so it ties rather than leads. */
    const foreign = (id: string, at: string, source: TimeSource = 'receipt') =>
      expense(id, 2290, at, {
        transaction_at_source: source,
        amount__to: paid,
        categories: [{ category_id: FOOD, amount__from: eur(2290), amount__to: paid }],
      })
    const reasons = (results: Map<string, MatchResult>, refs: string[]) =>
      refs.map((ref) => waiting(only(results, ref)).reason)

    it('a foreign row with the same paid amount, at a line’s second', () => {
      const l1 = line({
        ref: 'L1',
        at: berlin('2026-11-07 10:00:10'),
        amount: eur(-2340),
        purchase: paid,
      })
      const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:00:40'), amount: eur(-2340) })
      const e1 = expense('e1', 2340, '2026-11-07 10:00:30', receipt)
      const e2 = expense('e2', 2340, '2026-11-07 10:00:50', receipt)
      expect(
        reasons(match([l1, l2], [e1, e2, foreign('f-foreign', '2026-11-07 10:00:10')]), [
          'L1',
          'L2',
        ]),
      ).toEqual(['ambiguous', 'ambiguous'])
    })

    it('a row a cent off with the merchant and the city, nearer in time', () => {
      const l1 = line({
        ref: 'L1',
        at: berlin('2026-11-07 10:00:30'),
        amount: eur(-250),
        merchant: UBER,
        city: 'Berlin',
      })
      const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:00:58'), amount: eur(-250) })
      const e1 = expense('e1', 250, '2026-11-07 10:01:25', receipt)
      const e2 = expense('e2', 250, '2026-11-07 10:01:40', receipt)
      const cent = expense('m-cent', 251, '2026-11-07 10:00:30', {
        ...receipt,
        merchant_id: UBER,
        location_id: BERLIN,
      })
      expect(reasons(match([l1, l2], [e1, e2, cent]), ['L1', 'L2'])).toEqual([
        'ambiguous',
        'ambiguous',
      ])
    })

    it('a foreign row on the date of two dated lines', () => {
      const d1 = dated('2026-11-07', { ref: 'D1', amount: eur(-2340), purchase: paid })
      const d2 = dated('2026-11-07', { ref: 'D2', amount: eur(-2340) })
      const e1 = expense('e1', 2340, '2026-11-07 08:00:00')
      const e2 = expense('e2', 2340, '2026-11-07 12:00:00')
      const f = foreign('f-foreign', '2026-11-07 19:00:00', 'typed')
      expect(reasons(match([d1, d2], [e1, e2, f]), ['D1', 'D2'])).toEqual([
        'ambiguous',
        'ambiguous',
      ])
    })
  })

  it('twins typed as now get their rows as defaults in time order', () => {
    const l1 = line({ ref: 'L1', at: berlin('2026-11-07 10:00:01'), amount: eur(-250) })
    const l2 = line({ ref: 'L2', at: berlin('2026-11-07 10:00:14'), amount: eur(-250) })
    const now = { transaction_at_source: 'now' as TimeSource }
    const r1 = expense('r1', 250, '2026-11-07 10:03:20', now)
    const r2 = expense('r2', 250, '2026-11-07 10:03:45', now)
    const results = match([l2, l1], [r2, r1])
    for (const [ref, id] of [
      ['L1', 'r1'],
      ['L2', 'r2'],
    ] as const) {
      const result = waiting(only(results, ref))
      expect(result.reason).toBe('now_time')
      expect(result.preselected).toEqual({
        kind: 'add',
        transaction_id: id,
        use_bank_amount: false,
      })
    }
  })

  it('TZ-11.5 the same day is the bank’s day against the row’s own date', () => {
    // 23:30 in Berlin on the 7th; the row typed 02:00 on the 8th in Yerevan, half an hour earlier.
    const l = line({ at: berlin('2026-11-07 23:30:00') })
    expect(l.day).toBe('2026-11-07')
    const yerevan = expense(
      'r1',
      1240,
      localMoment('2026-11-08T02:00:00.000+04:00', 'Asia/Yerevan'),
    )
    expect(only(match([l], [yerevan])).kind).toBe('none')
    // The caller's day decides: told the bank's day was the 8th, it is the same day.
    expect(waiting(only(match([{ ...l, day: '2026-11-08' }], [yerevan]))).reason).toBe(
      'same_day_far',
    )
  })

  it('a row proposed to one line is not proposed to another', () => {
    // r1 is exactly an hour from both lines; the earlier line gets it as its default.
    const early = line({ ref: 'early', at: berlin('2026-11-07 08:12:30') })
    const late = line({ ref: 'late', at: berlin('2026-11-07 10:12:30') })
    const results = match([late, early], [expense('r1', 1240, '2026-11-07 09:12:30')])
    const first = waiting(only(results, 'early'))
    expect(first.reason).toBe('hour_off')
    expect(first.preselected).toEqual({ kind: 'add', transaction_id: 'r1', use_bank_amount: false })
    expect(only(results, 'late').kind).toBe('none')
  })
})

describe('matchLines: lines with a date only', () => {
  it('matches a direct debit by its date', () => {
    const debit = dated('2026-11-03', { amount: eur(-4500), kind: 'transfer' })
    const result = only(match([debit], [expense('r1', 4500, '2026-11-03 19:00:00')]))
    const candidate = chosen(result)
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.gap_seconds).toBeNull()
    expect(candidate.day_offset).toBe(0)
    expect(candidate.reasons.join(', ')).toBe('same date, exact amount')
  })

  it('a match only a day away waits', () => {
    const debit = dated('2026-11-03', { amount: eur(-4500) })
    const before = expense('r1', 4500, '2026-11-02 19:00:00')
    const result = waiting(only(match([debit], [before])))
    expect(result.reason).toBe('near_day')
    expect(result.preselected).toEqual({
      kind: 'add',
      transaction_id: 'r1',
      use_bank_amount: false,
    })
    expect(result.candidates[0]?.reasons).toContain('one day earlier')
    expect(result.candidates[0]?.day_offset).toBe(-1)
    // The day after too.
    const after = expense('r2', 4500, '2026-11-04 08:00:00')
    expect(waiting(only(match([debit], [after]))).candidates[0]?.reasons).toContain('one day later')
    // A row on the line's own date is taken first, and only then are other days looked at.
    expect(added(only(match([debit], [before, expense('r3', 4500, '2026-11-03 08:00:00')])))).toBe(
      'r3',
    )
    // Two days away is too far.
    expect(only(match([debit], [expense('r4', 4500, '2026-11-01 12:00:00')])).kind).toBe('none')
  })

  it('a booking-dated card line looks back five days and waits', () => {
    const booked = dated('2026-11-06', { booking_dated: true })
    const result = waiting(only(match([booked], [expense('r1', 1240, '2026-11-04 13:00:00')])))
    expect(result.reason).toBe('booking_date')
    expect(result.preselected).toEqual({
      kind: 'add',
      transaction_id: 'r1',
      use_bank_amount: false,
    })
    expect(result.candidates[0]?.day_offset).toBe(-2)
    expect(result.candidates[0]?.reasons).toContain('2 days before the booking date')

    // Even a row on the booking date itself waits.
    expect(
      waiting(only(match([booked], [expense('r2', 1240, '2026-11-06 13:00:00')]))).reason,
    ).toBe('booking_date')
    // Five days back is found; six days back and the day after are not.
    expect(
      waiting(only(match([booked], [expense('r3', 1240, '2026-11-01 13:00:00')]))).reason,
    ).toBe('booking_date')
    expect(only(match([booked], [expense('r4', 1240, '2026-10-31 13:00:00')])).kind).toBe('none')
    expect(only(match([booked], [expense('r5', 1240, '2026-11-07 13:00:00')])).kind).toBe('none')
  })

  it('two dated lines a day either side of one row both wait without a default', () => {
    const before = dated('2026-11-03', { ref: 'before' })
    const after = dated('2026-11-05', { ref: 'after' })
    const results = match([before, after], [expense('r1', 1240, '2026-11-04 12:00:00')])
    for (const ref of ['before', 'after']) {
      const result = waiting(only(results, ref))
      expect(result.reason).toBe('near_day')
      expect(result.preselected).toBeNull()
    }
  })

  it('a booking-dated line scores the row nearer its booking date higher', () => {
    const booked = dated('2026-11-06', { booking_dated: true })
    const rows = [
      expense('far', 1240, '2026-11-02 12:00:00'),
      expense('near', 1240, '2026-11-05 12:00:00'),
    ]
    const result = waiting(only(match([booked], rows)))
    expect(result.reason).toBe('ambiguous')
    expect(result.candidates.map((c) => c.transaction.id)).toEqual(['near', 'far'])
    expect(result.candidates[0]!.score).toBeGreaterThan(result.candidates[1]!.score)
  })

  it('twins on one date pair one to one', () => {
    const l1 = dated('2026-11-03', { ref: 'L1', amount: eur(-350) })
    const l2 = dated('2026-11-03', { ref: 'L2', amount: eur(-350) })
    const rows = [
      expense('r1', 350, '2026-11-03 08:00:00'),
      expense('r2', 350, '2026-11-03 18:00:00'),
    ]
    const results = match([l1, l2], rows)
    expect(new Set([added(only(results, 'L1')), added(only(results, 'L2'))])).toEqual(
      new Set(['r1', 'r2']),
    )
  })
})

describe('matchLines: own transfers', () => {
  const sent = transfer('r1', [REV, eur(20000)], [IDBANK, amd(7_800_000)], '2026-11-08 10:00:00')

  it('suggests a transfer typed a day later', () => {
    const l = line({ amount: eur(-20000), kind: 'transfer' })
    const result = waiting(only(match([l], [sent])))
    expect(result.reason).toBe('transfer_suggested')
    expect(result.preselected).toEqual({
      kind: 'add',
      transaction_id: 'r1',
      use_bank_amount: false,
    })
    expect(result.candidates[0]?.reasons).toContain('one day later')
    // A line with a date only, three days before.
    const pdf = dated('2026-11-05', { amount: eur(-20000), kind: 'transfer' })
    expect(waiting(only(match([pdf], [sent]))).reason).toBe('transfer_suggested')
    // More than five days apart is not suggested.
    const late = transfer('r2', [REV, eur(20000)], [IDBANK, amd(7_800_000)], '2026-11-13 10:00:00')
    expect(only(match([l], [late])).kind).toBe('none')
    // A payment is not a transfer.
    expect(only(match([{ ...l, kind: 'card_payment' }], [sent])).kind).toBe('none')
  })

  it('a transfer line with evidence adds to the transfer row typed a day later', () => {
    const l = line({ amount: eur(-20000), kind: 'transfer', other_account: IDBANK })
    expect(added(only(match([l], [sent])))).toBe('r1')
    // Without evidence, the same row is only suggested.
    expect(waiting(only(match([{ ...l, other_account: null }], [sent]))).reason).toBe(
      'transfer_suggested',
    )
    // Evidence of another account adds nothing to this row.
    expect(only(match([{ ...l, other_account: JOINT }], [sent])).kind).not.toBe('add')
    // A line with a date only adds the day after too.
    const pdf = dated('2026-11-07', {
      amount: eur(-20000),
      kind: 'transfer',
      other_account: IDBANK,
    })
    expect(added(only(match([pdf], [sent])))).toBe('r1')
    // On the same day hours apart, the evidence still decides.
    const sameDay = transfer(
      'r3',
      [REV, eur(20000)],
      [IDBANK, amd(7_800_000)],
      '2026-11-07 17:00:00',
    )
    expect(added(only(match([l], [sameDay])))).toBe('r3')
    // The EUR side Pavel's row derived from AMD may be a little off, within the pair's 3 %.
    const derived = transfer(
      'r4',
      [REV, eur(19800)],
      [IDBANK, amd(7_800_000)],
      '2026-11-08 10:00:00',
    )
    expect(added(only(match([l], [derived])))).toBe('r4')
    // A transfer in one currency keeps the exact amount.
    const euros = transfer('r5', [REV, eur(19800)], [JOINT, eur(19800)], '2026-11-08 10:00:00')
    expect(only(match([{ ...l, other_account: JOINT }], [euros])).kind).toBe('none')
  })

  it('two lines about as near to one transfer row both wait', () => {
    const row = transfer('r1', [REV, eur(20000)], [IDBANK, amd(7_800_000)], '2026-11-07 17:00:00')
    const early = line({
      ref: 'early',
      at: berlin('2026-11-02 10:00:00'),
      amount: eur(-20000),
      kind: 'transfer',
      other_account: IDBANK,
    })
    const late = line({
      ...early,
      ref: 'late',
      at: berlin('2026-11-07 10:00:00'),
      day: '2026-11-07',
    })
    const results = match([early, late], [row])
    for (const ref of ['early', 'late']) {
      const result = waiting(only(results, ref))
      expect(result.reason).toBe('transfer_suggested')
      expect(result.preselected).toBeNull()
      expect(result.candidates.map((c) => c.transaction.id)).toEqual(['r1'])
    }
    // The nearer day scores higher.
    const scores = ['early', 'late'].map((ref) => waiting(only(results, ref)).candidates[0]!.score)
    expect(scores[1]).toBeGreaterThan(scores[0]!)
    // Alone, the line adds.
    expect(added(only(match([early], [row]), 'early'))).toBe('r1')
    // Without evidence, both are suggested the row, neither gets it as a default.
    const plain = [early, late].map((l) => ({ ...l, other_account: null }))
    const suggested = match(plain, [row])
    for (const ref of ['early', 'late']) {
      expect(waiting(only(suggested, ref)).reason).toBe('transfer_suggested')
      expect(waiting(only(suggested, ref)).preselected).toBeNull()
    }
  })

  it('an ATM line is suggested only the move into its cash account', () => {
    const atm = line({ amount: eur(-10000), kind: 'atm', counterpart: CASH })
    const toIdbank = transfer(
      'r1',
      [REV, eur(10000)],
      [IDBANK, amd(3_900_000)],
      '2026-11-08 10:00:00',
    )
    const toCash = transfer('r2', [REV, eur(10000)], [CASH, eur(10000)], '2026-11-08 10:00:00')
    expect(only(match([atm], [toIdbank])).kind).toBe('none')
    const suggested = waiting(only(match([atm], [toIdbank, toCash])))
    expect(suggested.reason).toBe('transfer_suggested')
    expect(suggested.preselected).toEqual({
      kind: 'add',
      transaction_id: 'r2',
      use_bank_amount: false,
    })
    expect(suggested.candidates.map((c) => c.transaction.id)).toEqual(['r2'])
    // With no cash account answered, a move is listed but nothing is proposed.
    const unknown = waiting(only(match([{ ...atm, counterpart: null }], [toCash])))
    expect(unknown.reason).toBe('transfer_suggested')
    expect(unknown.preselected).toBeNull()
  })
})

describe('matchLines: reasons', () => {
  it('every reason is named', () => {
    const scenarios: [MatchLine, Transaction[]][] = [
      [line(), [expense('r1', 1240, '2026-11-07 09:12:00')]],
      [line({ at: berlin('2026-11-07 09:12:50') }), [expense('r1', 1241, '2026-11-07 09:13:10')]],
      [dated('2026-11-03'), [expense('r1', 1240, '2026-11-03 09:00:00')]],
      [dated('2026-11-03'), [expense('r1', 1240, '2026-11-02 09:00:00')]],
      [line(), [expense('r1', 1240, '2026-11-07 10:12:20')]],
      [line(), [expense('r1', 1240, '2026-11-07 20:00:00', { transaction_at_source: 'now' })]],
      [line(), [expense('r1', 1240, '2026-11-07 20:00:00')]],
      [
        line({ at: berlin('2026-11-07 18:30:20') }),
        [expense('r1', 1240, '2026-11-07 18:30:00'), expense('r2', 1240, '2026-11-07 18:31:05')],
      ],
    ]
    const named = new Set<string>()
    for (const [l, rows] of scenarios) {
      const result = only(match([l], rows))
      expect(result.kind).not.toBe('none')
      const candidates = result.kind === 'none' ? [] : result.candidates
      expect(candidates.length).toBeGreaterThan(0)
      for (const c of candidates) {
        expect(c.reasons.length).toBeGreaterThan(0)
        c.reasons.forEach((r) => named.add(r))
      }
    }
    for (const reason of [
      'same minute',
      'exact amount',
      '20 s apart',
      'within 0.01 €',
      'same date',
      'one day earlier',
      'exactly one hour off',
      'time typed as now',
    ]) {
      expect(named).toContain(reason)
    }
  })
})

describe('matchLines: a row of Pavel’s with a date only', () => {
  /** Pavel's row saved with "No exact time": noon of its day, source `date`. */
  const dateOnly = (id: string, cents: number, day: string, over: Partial<Transaction> = {}) =>
    expense(id, cents, `${day} 12:00:00`, { transaction_at_source: 'date', ...over })

  it('TZ-13.6 a timed line adds to it on its own date, whatever the clock', () => {
    const l = line({ at: berlin('2026-11-07 18:30:20') })
    const candidate = chosen(only(match([l], [dateOnly('r1', 1240, '2026-11-07')])))
    expect(candidate.transaction.id).toBe('r1')
    expect(candidate.gap_seconds).toBeNull()
    expect(candidate.day_offset).toBe(0)
    expect(candidate.reasons).toContain('same date')
    expect(candidate.reasons).toContain('no time on your row')
    // The same noon typed by Pavel is a time of day: 6 h 30 min apart, two separate transactions.
    const typed = expense('r2', 1240, '2026-11-07 12:00:00')
    expect(waiting(only(match([l], [typed]))).reason).toBe('same_day_far')
  })

  it('a row within the minute still wins over a row with a date only on the same date', () => {
    const l = line({ at: berlin('2026-11-07 09:12:30') })
    for (const near of [
      expense('r1', 1240, '2026-11-07 09:12:00'),
      expense('r1', 1240, '2026-11-07 09:12:00', { transaction_at_source: 'now' }),
      expense('r1', 1240, '2026-11-07 09:12:55', { transaction_at_source: 'bank' }),
    ]) {
      const rows = [dateOnly('r2', 1240, '2026-11-07'), near]
      expect(added(only(match([l], rows)))).toBe('r1')
    }
  })

  it('TZ-13.6 is never an hour off, nor seconds away from the bank’s time', () => {
    const l = line({ at: berlin('2026-11-07 13:00:20') })
    const candidate = chosen(only(match([l], [dateOnly('r1', 1240, '2026-11-07')])))
    expect(candidate.reasons).not.toContain('exactly one hour off')
    expect(candidate.gap_seconds).toBeNull()
  })

  it('a day away waits, as a dated line’s row does', () => {
    const l = line({ at: berlin('2026-11-08 09:12:30') })
    const result = waiting(only(match([l], [dateOnly('r1', 1240, '2026-11-07')])))
    expect(result.reason).toBe('near_day')
    expect(result.preselected).toEqual({ kind: 'add', transaction_id: 'r1', use_bank_amount: false })
    expect(result.candidates[0]?.reasons).toContain('one day earlier')
    // Two days away is too far.
    expect(only(match([l], [dateOnly('r2', 1240, '2026-11-06')])).kind).toBe('none')
  })

  it('a two-currency row near in euros counts on the same date', () => {
    const l = line({ amount: eur(-2340), at: berlin('2026-11-07 18:30:20') })
    const row = dateOnly('r1', 2300, '2026-11-07', {
      amount__to: amd(1_000_000),
      categories: [{ category_id: FOOD, amount__from: eur(2300), amount__to: amd(1_000_000) }],
    })
    const near = waiting(only(match([l], [row])))
    expect(near.reason).toBe('foreign_likely')
    expect(near.candidates[0]?.gap_seconds).toBeNull()
  })

  it('a transfer row with a date only names no seconds', () => {
    const l = line({ amount: eur(-20000), kind: 'transfer' })
    // Three days later: past step 3's day away, within `transferDays`.
    const sent = transfer('r1', [REV, eur(20000)], [IDBANK, amd(7_800_000)], '2026-11-10 12:00:00')
    const result = waiting(only(match([l], [{ ...sent, transaction_at_source: 'date' }])))
    expect(result.reason).toBe('transfer_suggested')
    expect(result.candidates[0]?.gap_seconds).toBeNull()
    expect(result.candidates[0]?.reasons).toContain('3 days later')
  })
})

describe('matchPair: a pair the import found meets a transfer typed further away (MATCH-10.8)', () => {
  // Revolut EUR → Joint EUR, 200.00 €, both legs at 09:12:30 on 7 Nov 2026.
  const out = line({ ref: 'OUT', amount: eur(-20000), kind: 'transfer' })
  const into = line({ ref: 'IN', account_id: JOINT, amount: eur(20000), kind: 'transfer' })
  /** Pavel's transfer Revolut EUR → Joint EUR of 200.00 €, typed at `at`. */
  const typed = (id: string, at: string) => transfer(id, [REV, eur(20000)], [JOINT, eur(20000)], at)
  // Two days later: beyond the window a single line adds in, within `transferDays`.
  const later = typed('t1', '2026-11-09 10:00:00')

  it('MATCH-10.8 row 1: on identifier evidence, the one transfer within transferDays is added to', () => {
    const result = matchPair(out, into, [later], context(), 'identifier')
    expect(added(result)).toBe('t1')
    expect(chosen(result).reasons).toContain('2 days later')
  })

  it('MATCH-10.8 row 2: on identifier evidence, two transfers within transferDays wait, none proposed', () => {
    const result = waiting(
      matchPair(out, into, [later, typed('t2', '2026-11-10 10:00:00')], context(), 'identifier'),
    )
    expect(result.reason).toBe('transfer_suggested')
    expect(result.preselected).toBeNull()
    expect(result.candidates.map((c) => c.transaction.id).sort()).toEqual(['t1', 't2'])
  })

  it('MATCH-10.8 row 3: a same-second pair waits with the one transfer proposed', () => {
    const proposed = { kind: 'add', transaction_id: 't1', use_bank_amount: false }
    const result = waiting(matchPair(out, into, [later], context(), 'same_second'))
    expect(result.reason).toBe('transfer_suggested')
    expect(result.preselected).toEqual(proposed)
    // So does a pair looked at without its evidence (the review's first look).
    const first = waiting(matchPair(out, into, [later], context(), null))
    expect(first.reason).toBe('transfer_suggested')
    expect(first.preselected).toEqual(proposed)
  })

  it('MATCH-10.8 row 4: a transfer within the add window is added to, whatever the evidence', () => {
    const same = typed('t3', '2026-11-07 09:12:00')
    for (const evidence of ['identifier', 'same_second', null] as const) {
      expect(added(matchPair(out, into, [same, later], context(), evidence))).toBe('t3')
    }
  })

  it('MATCH-10.8 a transfer 6 days away is not added to, even on identifier evidence', () => {
    const five = typed('t5', '2026-11-12 09:12:30')
    expect(added(matchPair(out, into, [five], context(), 'identifier'))).toBe('t5')
    const six = typed('t6', '2026-11-13 09:12:30')
    const result = matchPair(out, into, [six], context(), 'identifier')
    expect(result.kind).not.toBe('added')
    // With one of 5 days and one of 6, only the 5-day one counts: it is the one candidate.
    expect(added(matchPair(out, into, [six, five], context(), 'identifier'))).toBe('t5')
  })

  it('MATCH-10.8 row 5: a transfer another line claimed is no candidate', () => {
    const ctx = context({ claimed: (_account, id) => id === 't1' })
    expect(matchPair(out, into, [later], ctx, 'identifier')).toEqual({ kind: 'none' })
    // The other one within transferDays is added to.
    const other = typed('t2', '2026-11-10 10:00:00')
    expect(added(matchPair(out, into, [later, other], ctx, 'identifier'))).toBe('t2')
  })
})
