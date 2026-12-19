import { describe, expect, it } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { TimeSource, Transaction } from '@/db/types'
import { distinctCases, seededRandom, type SeededRandom } from '@/test-utils/seededRandom'
import { tolerancesFor } from '../tolerances'
import { matchLines, matchPair, type MatchContext, type MatchLine } from '../match'
import * as reference from './matchReference'

// MTKR-351: the matcher with its cheap checks first answers exactly what the frozen reference
// (`matchReference.ts`, the matcher as it was) answers, over generated lines, rows and claims.
// Every value is made up.

const REV = asShortId('rev-eur')
const JOINT = asShortId('rev-joint')
const USD = asShortId('usd-acct')
const ACCOUNTS: ShortId[] = [REV, JOINT, USD]
const FOOD = asShortId('food')

const money = (cents: number, currency = 'EUR', scale = 2): MoneyAmount =>
  moneyAmount(cents, scale, currency)

const wall = (day: number, secs: number) => {
  const d = new Date(Date.UTC(2026, 10, day))
  const hh = String(Math.floor(secs / 3600)).padStart(2, '0')
  const mm = String(Math.floor((secs % 3600) / 60)).padStart(2, '0')
  const ss = String(secs % 60).padStart(2, '0')
  return momentFromWallSeconds(d.toISOString().slice(0, 10), `${hh}:${mm}:${ss}`, 'Europe/Berlin')
}

function randomRow(rnd: SeededRandom, i: number): Transaction {
  // Amounts drawn from a small set, so equal amounts and ±1 minor unit meet.
  const cents = rnd.pick([1240, 1241, 1239, 500, 500, 2500, 100000])
  const currency = rnd.int(0, 9) === 0 ? 'USD' : 'EUR'
  const scale = rnd.int(0, 9) === 0 ? 3 : 2
  const amount = money(scale === 3 ? cents * 10 : cents, currency, scale)
  const other = rnd.int(0, 5) === 0 ? money(cents, 'USD') : amount
  const kind = rnd.int(0, 6)
  const from = kind === 0 ? null : rnd.pick(ACCOUNTS)
  const to = kind === 0 ? rnd.pick(ACCOUNTS) : kind <= 2 ? rnd.pick(ACCOUNTS) : null
  const source: TimeSource | null = rnd.pick<TimeSource | null>([
    'typed',
    'typed',
    'now',
    'bank',
    'date',
    null,
  ])
  const at = wall(rnd.int(3, 13), rnd.pick([0, 0, 33000, 33030, 33090, 36600, 36630, 40000, 70000]))
  return {
    id: asUuid(`row-${i}`),
    account_id__from: from ?? (to === null ? REV : null),
    account_id__to: to,
    amount__from: amount,
    amount__to: other,
    transaction_at: at,
    transaction_at_source: source,
    date_override: null,
    tags: [],
    categories: [{ category_id: FOOD, amount__from: amount, amount__to: other }],
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: new Date('2026-11-07T20:00:00.000Z'),
    updated_at_utc: new Date('2026-11-07T20:00:00.000Z'),
    deleted_at_utc: rnd.int(0, 7) === 0 ? new Date('2026-11-08T00:00:00.000Z') : null,
  } as Transaction
}

function randomLine(rnd: SeededRandom, i: number): MatchLine {
  const timed = rnd.int(0, 3) !== 0
  const dayNo = rnd.int(3, 13)
  const at = new Date(
    timed ? wall(dayNo, rnd.pick([33000, 33030, 36600, 36660, 40000])).local : `2026-11-${String(dayNo).padStart(2, '0')}T00:00:00.000Z`,
  )
  const cents = rnd.pick([1240, 1241, 1239, 500, 2500, 100000])
  const sign = rnd.int(0, 4) === 0 ? 1 : -1
  const currency = rnd.int(0, 9) === 0 ? 'USD' : 'EUR'
  const kind = rnd.pick(['card_payment', 'card_payment', 'transfer', 'top_up', 'atm'] as const)
  return {
    ref: `L${i}`,
    account_id: rnd.pick(ACCOUNTS),
    at,
    timed,
    booking_dated: !timed && rnd.int(0, 4) === 0,
    day: `2026-11-${String(dayNo).padStart(2, '0')}`,
    amount: money(sign * cents, currency),
    fee: rnd.int(0, 6) === 0 ? money(15, currency) : money(0, currency),
    purchase: rnd.int(0, 8) === 0 ? money(cents, 'USD') : null,
    kind,
    merchant: null,
    city: null,
    other_account: rnd.int(0, 8) === 0 ? rnd.pick(ACCOUNTS) : null,
    counterpart: rnd.int(0, 8) === 0 ? rnd.pick(ACCOUNTS) : null,
  }
}

describe('matchLines and matchPair answer as the reference does', () => {
  it('over generated lines, rows, claims and pairs', () => {
    const cases = distinctCases()
    const kinds = new Map<string, number>()
    for (let seed = 1; seed <= 400; seed++) {
      const rnd = seededRandom(seed)
      const rows = Array.from({ length: rnd.int(0, 40) }, (_, i) => randomRow(rnd, i))
      const lines = Array.from({ length: rnd.int(1, 14) }, (_, i) => randomLine(rnd, i))
      const claimedIds = new Set(rows.filter(() => rnd.int(0, 9) === 0).map((r) => r.id as string))
      const ctx: MatchContext = {
        claimed: (account, id) => claimedIds.has(id) && account === REV,
        placeNames: () => [],
        isOnline: () => false,
        tolerances: tolerancesFor,
      }
      const got = matchLines(lines, rows, ctx)
      for (const r of got.values()) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1)
      expect(got, `seed ${seed}`).toEqual(reference.matchLines(lines, rows, ctx))
      if (lines.length >= 2) {
        const [out, into] = [lines[0]!, lines[1]!]
        for (const evidence of [null, 'identifier', 'same_second'] as const) {
          expect(matchPair(out, into, rows, ctx, evidence), `pair seed ${seed}`).toEqual(
            reference.matchPair(out, into, rows, ctx, evidence),
          )
        }
      }
      cases.add(JSON.stringify([lines.map((l) => [l.account_id, l.day, l.amount.value]), rows.length]))
    }
    expect(cases.count).toBe(400)
    // The cases reach every kind of answer.
    for (const kind of ['add', 'wait', 'none']) expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(50)
  })
})
