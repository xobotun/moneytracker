import { describe, it, expect } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { momentFromWall } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { ImportLine, Transaction } from '@/db/types'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import type { MoneyLoverMode } from '../../types'
import { ML_ACCOUNTS } from './mlWorld'
import { mlRecorded } from './mlFixtures'
import {
  heldLegs,
  matchMoneyLover,
  unmatchedOutcome,
  waitsForStagedStatement,
  type MlMatch,
  type MlMatchLine,
} from '../match'

// Every value is made up (never copied from a real export). The rows are typed in Europe/Berlin;
// a row's day is its own wall day (`wallOf`), read from its local text, so no outcome here depends
// on the zone the run is in.

const MAIN = ML_ACCOUNTS.main.id // "Main card", EUR, mapped
const WALLET = ML_ACCOUNTS.wallet.id // "Wallet", EUR cash, mapped
const SAVINGS = asShortId('mlAcctSave01') // an EUR account no MoneyLover account is answered with
const DRAM = asShortId('mlAcctDram01') // an AMD account
const YEN = asShortId('mlAcctYen001') // a JPY account
const GROCERIES = asShortId('mlCatGroc001')

const eur = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'EUR')
const amd = (luma: number): MoneyAmount => moneyAmount(luma, 2, 'AMD')
const nov = (d: number) => `2026-11-${String(d).padStart(2, '0')}`

let count = 0
/** A fresh UUIDv7-shaped id; later ids sort after earlier ones. */
function rid(): UUID {
  count += 1
  return asUuid(`0195b000-0000-7000-8000-${String(count).padStart(12, '0')}`)
}

const STAMP = new Date('2026-11-20T09:00:00.000Z')

/** A row of the app: by default an expense of 12.40 € from Main card typed at 12:00 Berlin. */
function row(day: string, over: Partial<Transaction> & { time?: string } = {}): Transaction {
  const { time = '12:00', ...rest } = over
  const amount = eur(1240)
  return {
    id: rid(),
    account_id__from: MAIN,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: momentFromWall(day, time, 'Europe/Berlin'),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories: [{ category_id: GROCERIES, amount__from: amount, amount__to: amount }],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: STAMP,
    updated_at_utc: STAMP,
    deleted_at_utc: null,
    ...rest,
  }
}

/** An expense of `cents` (positive) from `account`. */
const expense = (day: string, cents: number, account: ShortId = MAIN, time?: string) =>
  row(day, {
    account_id__from: account,
    amount__from: eur(cents),
    amount__to: eur(cents),
    ...(time ? { time } : {}),
  })

/** A transfer row: `from`'s amount leaves `from`'s account, `to`'s arrives on `to`'s. */
const transfer = (day: string, from: [ShortId, MoneyAmount], to: [ShortId, MoneyAmount]) =>
  row(day, {
    account_id__from: from[0],
    account_id__to: to[0],
    amount__from: from[1],
    amount__to: to[1],
  })

/** A MoneyLover line: by default −12.40 € on Main card, Augment, the first in its file. */
function line(ref: string, day: string, over: Partial<MlMatchLine> = {}): MlMatchLine {
  return {
    ref,
    account: MAIN,
    day,
    amount: eur(-1240),
    mode: 'augment',
    file_order: 1,
    adjustment: false,
    ...over,
  }
}

const NOTHING_HELD: ReadonlySet<string> = new Set()
const MAPPED: ReadonlySet<ShortId> = new Set([MAIN, WALLET])

function match(
  lines: readonly MlMatchLine[],
  rows: readonly Transaction[],
  held: ReadonlySet<string> = NOTHING_HELD,
  mapped: ReadonlySet<ShortId> = MAPPED,
): Map<string, MlMatch> {
  return matchMoneyLover(lines, rows, held, mapped)
}

/** A recorded MoneyLover line holding `transaction` through its leg on `leg`. */
const holding = (transaction: UUID, leg: ShortId, over: Partial<ImportLine> = {}): ImportLine =>
  mlRecorded({ account: leg, transaction_id: transaction, state: 'joined', written: { leg }, ...over })

describe('matchMoneyLover: one to one (design §5, M1–M6, M12)', () => {
  it('MLOVER-04.1 (M1) a line fills in the one row of its day and amount, ticked', () => {
    const r = expense(nov(3), 1240)
    expect(match([line('a', nov(3))], [r]).get('a')).toEqual({
      kind: 'match',
      transaction_id: r.id,
      leg: MAIN,
      how: 'exact',
    })
  })

  it('MLOVER-04.1 (M2) equal lines on one day pair with the rows in file order and time order', () => {
    // The 15:00 row is created first, so its id sorts first: only the time may order them.
    const late = expense(nov(4), 380, MAIN, '15:00')
    const early = expense(nov(4), 380, MAIN, '09:00')
    const a = line('a', nov(4), { amount: eur(-380), file_order: 7 })
    const b = line('b', nov(4), { amount: eur(-380), file_order: 9 })
    const out = match([b, a], [late, early])
    expect(out.get('a')).toEqual({ kind: 'match', transaction_id: early.id, leg: MAIN, how: 'twins' })
    expect(out.get('b')).toEqual({ kind: 'match', transaction_id: late.id, leg: MAIN, how: 'twins' })
  })

  it('MLOVER-04.2 (M3) with nothing on its day, the one exact row a day away is proposed', () => {
    const r = expense(nov(4), 1240)
    expect(match([line('a', nov(3))], [r]).get('a')).toEqual({
      kind: 'proposed',
      transaction_id: r.id,
      leg: MAIN,
      why: 'near_day',
    })
  })

  it('MLOVER-04.2 (M3a) with nothing within a day, the one exact row 3 days away is proposed', () => {
    const r = expense(nov(6), 1240)
    const otherAmount = expense(nov(3), 1500)
    expect(match([line('a', nov(3))], [r, otherAmount]).get('a')).toEqual({
      kind: 'proposed',
      transaction_id: r.id,
      leg: MAIN,
      why: 'days_2_3',
    })
  })

  it('MLOVER-04.2 (M4) exact rows 2 and 3 days away wait with none chosen', () => {
    const fifth = expense(nov(5), 1240)
    const sixth = expense(nov(6), 1240)
    expect(match([line('a', nov(3))], [sixth, fifth]).get('a')).toEqual({
      kind: 'ambiguous',
      candidates: [fifth.id, sixth.id],
    })
  })

  it('MLOVER-04.2 (M4) one line and two exact rows on its day wait with none chosen', () => {
    const one = expense(nov(3), 1240, MAIN, '10:00')
    const two = expense(nov(3), 1240, MAIN, '18:00')
    expect(match([line('a', nov(3))], [two, one]).get('a')).toEqual({
      kind: 'ambiguous',
      candidates: [one.id, two.id],
    })
  })

  it('MLOVER-04.2 (M3a) an exact row 4 days away is not proposed', () => {
    const far = expense(nov(7), 1240)
    expect(match([line('a', nov(3))], [far]).get('a')).toEqual({ kind: 'none' })
    // The same row 3 days away is.
    const within = expense(nov(6), 1240)
    expect(match([line('a', nov(3))], [within]).get('a')?.kind).toBe('proposed')
  })

  it('MLOVER-04.2 (M5) a row one cent off on the same day is proposed', () => {
    const r = expense(nov(3), 999)
    expect(match([line('a', nov(3), { amount: eur(-1000) })], [r]).get('a')).toEqual({
      kind: 'proposed',
      transaction_id: r.id,
      leg: MAIN,
      why: 'minor_unit',
    })
  })

  it('MLOVER-04.5 (M5a) a row 2.00 off within a day is near, never a match', () => {
    const r = expense(nov(4), 2000)
    expect(match([line('a', nov(3), { amount: eur(-2200) })], [r]).get('a')).toEqual({
      kind: 'near',
      transaction_id: r.id,
    })
  })

  it('MLOVER-04.5 (M5a) a row 2.50 off, over both 5 % and 2.00, is nothing', () => {
    const a = line('a', nov(3), { amount: eur(-2200) })
    expect(match([a], [expense(nov(3), 1950)]).get('a')).toEqual({ kind: 'none' })
    // 2.00 off is near.
    expect(match([a], [expense(nov(3), 2000)]).get('a')?.kind).toBe('near')
  })

  it('MLOVER-04.2 (M6) the same amount and day only on another mapped account is proposed there', () => {
    const r = expense(nov(2), 1500, MAIN)
    const a = line('a', nov(2), { account: WALLET, amount: eur(-1500) })
    expect(match([a], [r]).get('a')).toEqual({
      kind: 'proposed',
      transaction_id: r.id,
      leg: MAIN,
      why: 'other_account',
    })
  })

  it('MLOVER-04.2 (M6) the same amount on an account no MoneyLover account maps to is nothing', () => {
    const r = expense(nov(2), 1500, SAVINGS)
    const a = line('a', nov(2), { account: WALLET, amount: eur(-1500) })
    expect(match([a], [r]).get('a')).toEqual({ kind: 'none' })
    // Mapped, it is proposed.
    expect(match([a], [r], NOTHING_HELD, new Set([MAIN, WALLET, SAVINGS])).get('a')).toEqual({
      kind: 'proposed',
      transaction_id: r.id,
      leg: SAVINGS,
      why: 'other_account',
    })
  })

  it('MLOVER-04.4 a leg another MoneyLover line holds is no candidate', () => {
    const r = expense(nov(3), 1240)
    const held = heldLegs([holding(r.id, MAIN)], new Set())
    expect(match([line('a', nov(3))], [r], held).get('a')).toEqual({ kind: 'none' })
    // Not held, it matches.
    expect(match([line('a', nov(3))], [r]).get('a')?.kind).toBe('match')
  })

  it('MLOVER-04.4 a leg held only by a line missing from this export is a candidate', () => {
    const r = expense(nov(3), 1240)
    const gone = holding(r.id, MAIN)
    expect(match([line('a', nov(3))], [r], heldLegs([gone], new Set([gone.id]))).get('a')).toEqual(
      { kind: 'match', transaction_id: r.id, leg: MAIN, how: 'exact' },
    )
    // The same line not missing holds it.
    expect(match([line('a', nov(3))], [r], heldLegs([gone], new Set())).get('a')).toEqual({
      kind: 'none',
    })
    // Held also by a line still in the export, it stays held.
    const still = holding(r.id, MAIN)
    expect(
      match([line('a', nov(3))], [r], heldLegs([gone, still], new Set([gone.id]))).get('a'),
    ).toEqual({ kind: 'none' })
  })

  it('MLOVER-04.4 a row a bank statement line holds is still a candidate', () => {
    const r = expense(nov(3), 1240)
    const bank = mlRecorded({
      source: 'revolut-csv',
      account: MAIN,
      transaction_id: r.id,
      state: 'joined',
      line_key: 'rev|2026-11-03 12:00:00|-12.40|EUR',
    })
    expect(match([line('a', nov(3))], [r], heldLegs([bank], new Set())).get('a')).toEqual({
      kind: 'match',
      transaction_id: r.id,
      leg: MAIN,
      how: 'exact',
    })
  })

  it('MLOVER-04.3 (M12) a send line fills in a transfer through its leg on its own account', () => {
    const r = transfer(nov(5), [MAIN, eur(5000)], [WALLET, eur(5000)])
    const send = line('send', nov(5), { amount: eur(-5000) })
    expect(match([send], [r]).get('send')).toEqual({
      kind: 'match',
      transaction_id: r.id,
      leg: MAIN,
      how: 'exact',
    })
  })

  it('MLOVER-04.3 (M12) a receive line fills in the same transfer through its other leg while the first is held', () => {
    const r = transfer(nov(5), [MAIN, eur(5000)], [WALLET, eur(5000)])
    const held = heldLegs([holding(r.id, MAIN)], new Set())
    const receive = line('receive', nov(5), { account: WALLET, amount: eur(5000) })
    expect(match([receive], [r], held).get('receive')).toEqual({
      kind: 'match',
      transaction_id: r.id,
      leg: WALLET,
      how: 'exact',
    })
  })

  it('MLOVER-04.1 a line in euros fills in a two-currency row by its euro side', () => {
    // 30.00 € leave Main card for 3,300.00 AMD on another account; and a purchase of 3,300.00 AMD paid with 30.00 €.
    const exchange = transfer(nov(6), [MAIN, eur(3000)], [DRAM, amd(330000)])
    const purchase = row(nov(7), { amount__from: eur(3000), amount__to: amd(330000) })
    const out = match(
      [line('a', nov(6), { amount: eur(-3000) }), line('b', nov(7), { amount: eur(-3000) })],
      [exchange, purchase],
    )
    expect(out.get('a')).toEqual({ kind: 'match', transaction_id: exchange.id, leg: MAIN, how: 'exact' })
    expect(out.get('b')).toEqual({ kind: 'match', transaction_id: purchase.id, leg: MAIN, how: 'exact' })
  })

  // Beyond the table: what the rules above imply.

  it('MLOVER-04.1 an amount written with fewer decimals is the same amount', () => {
    const r = expense(nov(3), 1240)
    const a = line('a', nov(3), { amount: moneyAmount(-124, 1, 'EUR') })
    expect(match([a], [r]).get('a')).toEqual({ kind: 'match', transaction_id: r.id, leg: MAIN, how: 'exact' })
  })

  it('MLOVER-04.1 a deleted row is no candidate', () => {
    const r = expense(nov(3), 1240)
    const deleted = { ...r, deleted_at_utc: new Date('2026-11-10T09:00:00.000Z') }
    expect(match([line('a', nov(3))], [deleted]).get('a')).toEqual({ kind: 'none' })
    expect(match([line('a', nov(3))], [r]).get('a')?.kind).toBe('match')
  })

  it('MLOVER-04.4 a row matched on its own day is not proposed to a line a day away', () => {
    const r = expense(nov(3), 1240)
    const out = match([line('b', nov(4), { file_order: 2 }), line('a', nov(3))], [r])
    expect(out.get('a')).toEqual({ kind: 'match', transaction_id: r.id, leg: MAIN, how: 'exact' })
    expect(out.get('b')).toEqual({ kind: 'none' })
  })

  it('MLOVER-04.2 (M4) more equal lines than rows on their day all wait with none chosen', () => {
    const r = expense(nov(3), 1240)
    const out = match([line('a', nov(3)), line('b', nov(3), { file_order: 2 })], [r])
    expect(out.get('a')).toEqual({ kind: 'ambiguous', candidates: [r.id] })
    expect(out.get('b')).toEqual({ kind: 'ambiguous', candidates: [r.id] })
  })

  it('MLOVER-04.2 (M5) a row one cent off a day away is proposed too', () => {
    const r = expense(nov(4), 1241)
    expect(match([line('a', nov(3))], [r]).get('a')).toEqual({
      kind: 'proposed',
      transaction_id: r.id,
      leg: MAIN,
      why: 'minor_unit',
    })
  })

  it('MLOVER-04.5 (M5a) a near row reaches 5 % of a line above 40.00', () => {
    const a = line('a', nov(3), { amount: eur(-10000) })
    expect(match([a], [expense(nov(3), 9600)]).get('a')?.kind).toBe('near')
    expect(match([a], [expense(nov(3), 9400)]).get('a')).toEqual({ kind: 'none' })
  })

  it('MLOVER-04.5 (M5a) a near row 2 days away is nothing', () => {
    const a = line('a', nov(3), { amount: eur(-2200) })
    expect(match([a], [expense(nov(5), 2100)]).get('a')).toEqual({ kind: 'none' })
    expect(match([a], [expense(nov(4), 2100)]).get('a')?.kind).toBe('near')
  })

  it('MLOVER-04.2 (M6) a row on another account is proposed only when its own account has nothing', () => {
    const elsewhere = expense(nov(2), 1500, MAIN)
    const ownNear = expense(nov(2), 1400, WALLET)
    const a = line('a', nov(2), { account: WALLET, amount: eur(-1500) })
    expect(match([a], [elsewhere, ownNear]).get('a')).toEqual({
      kind: 'near',
      transaction_id: ownNear.id,
    })
    expect(match([a], [elsewhere]).get('a')?.kind).toBe('proposed')
  })

  it('MLOVER-04.2 (M6) two such rows on other mapped accounts wait with none chosen', () => {
    const onMain = expense(nov(2), 1500, MAIN, '10:00')
    const onSavings = expense(nov(2), 1500, SAVINGS, '09:00')
    const a = line('a', nov(2), { account: WALLET, amount: eur(-1500) })
    expect(
      match([a], [onMain, onSavings], NOTHING_HELD, new Set([MAIN, WALLET, SAVINGS])).get('a'),
    ).toEqual({ kind: 'ambiguous', candidates: [onSavings.id, onMain.id] })
  })

  it('MLOVER-08.1 a balance adjustment never matches, nor counts among equal lines', () => {
    const r = expense(nov(3), 1240)
    const out = match([line('adj', nov(3), { adjustment: true }), line('a', nov(3), { file_order: 2 })], [r])
    expect(out.get('adj')).toEqual({ kind: 'none' })
    expect(out.get('a')).toEqual({ kind: 'match', transaction_id: r.id, leg: MAIN, how: 'exact' })
  })

  it('MLOVER-04.4 a covering line holds each row it covers, on its own leg', () => {
    const head = expense(nov(3), 1800)
    const other = expense(nov(3), 1200, WALLET)
    const cover = holding(head.id, MAIN, {
      written: { leg: MAIN, covers: [{ transaction_id: other.id, leg: WALLET, written: {} }] },
    })
    const held = heldLegs([cover], new Set())
    expect([...held].sort()).toEqual([`${head.id}|${MAIN}`, `${other.id}|${WALLET}`].sort())
    const a = line('a', nov(3), { account: WALLET, amount: eur(-1200) })
    expect(match([a], [head, other], held).get('a')).toEqual({ kind: 'none' })
  })

  it('MLOVER-04.4 a line holds the leg it took, not its own account\'s (M6 taken)', () => {
    const r = transfer(nov(2), [MAIN, eur(1500)], [WALLET, eur(1500)])
    const tookMain = holding(r.id, MAIN, { account_id: WALLET })
    expect([...heldLegs([tookMain], new Set())]).toEqual([`${r.id}|${MAIN}`])
    // A line recorded with no `written` holds its own account's leg.
    const bare = holding(r.id, MAIN, { account_id: WALLET, written: null })
    expect([...heldLegs([bare], new Set())]).toEqual([`${r.id}|${WALLET}`])
  })

  it('MLOVER-03.5 a line recorded as replaced holds no leg', () => {
    const r = expense(nov(3), 1240)
    const replaced = holding(r.id, MAIN, { state: 'replaced', replaced_by: rid() })
    expect(heldLegs([replaced], new Set()).size).toBe(0)
    expect(heldLegs([holding(r.id, MAIN)], new Set()).size).toBe(1)
  })

  it('MLOVER-04.2 (M6) a row on another mapped account a day away is nothing', () => {
    const a = line('a', nov(2), { account: WALLET, amount: eur(-1500) })
    expect(match([a], [expense(nov(3), 1500, MAIN)]).get('a')).toEqual({ kind: 'none' })
    expect(match([a], [expense(nov(1), 1500, MAIN)]).get('a')).toEqual({ kind: 'none' })
    // On the line's own day, it is proposed.
    expect(match([a], [expense(nov(2), 1500, MAIN)]).get('a')).toMatchObject({
      kind: 'proposed',
      why: 'other_account',
    })
  })

  it('MLOVER-04.2 (M5) a minor unit is taken at the finest scale either side wrote', () => {
    // Yen have no decimals; a line written "1240.00" counts in hundredths, so 1 yen off is no
    // minor unit but near. Written "1240", 1 yen off is a minor unit.
    const row1241 = row(nov(3), {
      account_id__from: YEN,
      amount__from: moneyAmount(1241, 0, 'JPY'),
      amount__to: moneyAmount(1241, 0, 'JPY'),
    })
    const withCents = line('a', nov(3), { account: YEN, amount: moneyAmount(-124000, 2, 'JPY') })
    expect(match([withCents], [row1241]).get('a')).toEqual({
      kind: 'near',
      transaction_id: row1241.id,
    })
    const whole = line('a', nov(3), { account: YEN, amount: moneyAmount(-1240, 0, 'JPY') })
    expect(match([whole], [row1241]).get('a')).toEqual({
      kind: 'proposed',
      transaction_id: row1241.id,
      leg: YEN,
      why: 'minor_unit',
    })
  })
})

describe('waitsForStagedStatement (design §4 "One review with statements")', () => {
  const staged = (account: ShortId, day: string) => new Set([`${account}|${day}`])

  it('MLOVER-07.1 a line whose account has a staged statement line on its day waits for it', () => {
    expect(waitsForStagedStatement(line('a', nov(10)), staged(MAIN, nov(10)))).toBe(true)
  })

  it('MLOVER-07.1 a staged statement line 3 days away, either way, makes the line wait', () => {
    expect(waitsForStagedStatement(line('a', nov(10)), staged(MAIN, nov(13)))).toBe(true)
    expect(waitsForStagedStatement(line('a', nov(10)), staged(MAIN, nov(7)))).toBe(true)
  })

  it('MLOVER-07.1 a staged statement line 4 days away, or on another account, does not', () => {
    expect(waitsForStagedStatement(line('a', nov(10)), staged(MAIN, nov(14)))).toBe(false)
    expect(waitsForStagedStatement(line('a', nov(10)), staged(MAIN, nov(6)))).toBe(false)
    expect(waitsForStagedStatement(line('a', nov(10)), staged(WALLET, nov(10)))).toBe(false)
    // Across a month's end, by the calendar.
    expect(waitsForStagedStatement(line('a', '2026-10-30'), staged(MAIN, nov(2)))).toBe(true)
  })
})

describe('unmatchedOutcome (design §5, M14–M16)', () => {
  const ctx = (over: Partial<Parameters<typeof unmatchedOutcome>[1]> = {}) => ({
    statementDay: nov(10),
    category: GROCERIES as ShortId | null | undefined,
    nearOrCandidate: null as 'candidate' | 'near' | null,
    ...over,
  })
  const of = (mode: MoneyLoverMode, day: string) => line('a', day, { mode })

  it('MLOVER-07.1 (M14) an Augment line on or after its account\'s newest statement day waits for the statement', () => {
    expect(unmatchedOutcome(of('augment', nov(10)), ctx())).toEqual({ kind: 'waits_for_statement' })
    expect(unmatchedOutcome(of('augment', nov(12)), ctx())).toEqual({ kind: 'waits_for_statement' })
  })

  it('MLOVER-07.1 (M14) an Augment line of an account with no statement lines waits for the statement', () => {
    expect(unmatchedOutcome(of('augment', nov(1)), ctx({ statementDay: null }))).toEqual({
      kind: 'waits_for_statement',
    })
  })

  it('MLOVER-07.2 (M15) an Augment line before its account\'s newest statement day is asked', () => {
    expect(unmatchedOutcome(of('augment', nov(9)), ctx())).toEqual({ kind: 'ask' })
  })

  it('MLOVER-07.3 (M16) an Add line with a mapped category and nothing within 3 days is added, ticked', () => {
    expect(unmatchedOutcome(of('add', nov(9)), ctx())).toEqual({ kind: 'add' })
  })

  it('MLOVER-04.6 (M16) an Add line with an exact row 3 days away waits', () => {
    const r = expense(nov(12), 1240, WALLET)
    const a = line('a', nov(9), { account: WALLET, mode: 'add' })
    expect(match([a], [r]).get('a')).toMatchObject({ kind: 'proposed', why: 'days_2_3' })
    expect(unmatchedOutcome(a, ctx({ nearOrCandidate: 'candidate' }))).toEqual({
      kind: 'add_waits',
      why: 'candidate',
    })
  })

  it('MLOVER-04.6 (M16) an Add line with a near row waits', () => {
    const r = expense(nov(9), 1100, WALLET)
    const a = line('a', nov(9), { account: WALLET, mode: 'add' })
    expect(match([a], [r]).get('a')).toMatchObject({ kind: 'near' })
    expect(unmatchedOutcome(a, ctx({ nearOrCandidate: 'near' }))).toEqual({
      kind: 'add_waits',
      why: 'near',
    })
  })

  it('MLOVER-07.3 (M16) an Add line whose category is not mapped waits for it', () => {
    expect(unmatchedOutcome(of('add', nov(9)), ctx({ category: undefined }))).toEqual({
      kind: 'add_waits',
      why: 'category',
    })
  })

  it('MLOVER-07.3 (M16) an Add line whose category is answered "No category" waits on no question', () => {
    expect(unmatchedOutcome(of('add', nov(9)), ctx({ category: null }))).toEqual({ kind: 'add' })
  })
})

describe('matchMoneyLover at scale', () => {
  it('matches 3,000 lines against 3,000 rows of random amounts well within a second', () => {
    // Random amounts are the worst case: almost no line finds its row on its own day, so nearly
    // every line goes on to the proposals (a day away, 2–3 days, a minor unit, near, M6).
    const random = seededRandom(366)
    const cases = distinctCases()
    const dayOf = (n: number) =>
      new Date(Date.UTC(2026, 0, 1) + n * 86_400_000).toISOString().slice(0, 10)
    const clock = () =>
      `${String(random.int(6, 22)).padStart(2, '0')}:${String(random.int(0, 59)).padStart(2, '0')}`
    const rows: Transaction[] = []
    for (let i = 0; i < 3000; i++) {
      const account = random.pick([MAIN, WALLET])
      rows.push(expense(dayOf(random.int(0, 364)), random.int(100, 20000), account, clock()))
    }
    const lines: MlMatchLine[] = []
    for (let i = 0; i < 3000; i++) {
      const account = random.pick([MAIN, WALLET])
      const day = dayOf(random.int(0, 364))
      const cents = random.int(100, 20000)
      cases.add(`${account}|${day}|${cents}`)
      lines.push(line(`l${i}`, day, { account, amount: eur(-cents), file_order: i + 1 }))
    }
    expect(cases.count).toBeGreaterThan(2900)

    const started = performance.now()
    const out = match(lines, rows)
    const elapsed = performance.now() - started

    expect(out.size).toBe(3000)
    const kinds = new Set([...out.values()].map((m) => m.kind))
    expect([...kinds].sort()).toEqual(expect.arrayContaining(['near', 'none', 'proposed']))
    // About 1.5 s before the pools were indexed by day; a few tens of ms after. The bound leaves
    // room for a loaded machine and still fails a scan of whole pools.
    expect(elapsed).toBeLessThan(1000)
  })
})
