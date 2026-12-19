import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { reviewWithHolds } from '../review'
import { asUuid } from '@/db/uuid'
import type { TimeSource, Transaction } from '@/db/types'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  CURRENT_PART,
  RAINY_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv, row as csvRow } from '@/import/__tests__/csvFixtures'
import { distinctCases, seededRandom, type SeededRandom } from '@/test-utils/seededRandom'
import type { UUID } from '@/db/uuid'
import { tolerancesFor } from '../tolerances'
import { matchLines, matchPair, type MatchContext, type MatchLine } from '../match'
import { otherZone } from '@/test-utils/zones'
import type { reviewWithHolds as ReviewWithHolds } from '../review'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The snapshot the store built its review from last, to build the review over it both ways.
const seen = vi.hoisted(() => ({ snapshot: null as unknown }))
vi.mock('../review', async (original) => {
  const module = (await original()) as { reviewWithHolds: typeof ReviewWithHolds }
  return {
    ...module,
    reviewWithHolds: (s: Parameters<typeof ReviewWithHolds>[0], o?: Parameters<typeof ReviewWithHolds>[1]) => {
      seen.snapshot = s
      return module.reviewWithHolds(s, o)
    },
  }
})

// MTKR-356: the matcher and the review answer exactly the same with their per-line indexes of
// Pavel's rows (`indexed`) as with the plain loops over every nearby row. Every value is made up.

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
  const at = wall(rnd.int(3, 13), rnd.pick([0, 0, 33000, 33030, 33090, 36600, 36630, 36660, 36661, 29340, 29339, 36720, 40000, 70000, 84600, 1800, 600, 82800, 82860]))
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
    timed ? wall(dayNo, rnd.pick([33000, 33030, 36600, 36660, 40000, 84600, 600, 1800, 90, 150])).local : `2026-11-${String(dayNo).padStart(2, '0')}T00:00:00.000Z`,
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


/** The answer with the index and the answer without it, for one call. */
function both<T>(run: (indexed: boolean) => T): { indexed: T; plain: T } {
  return { indexed: run(true), plain: run(false) }
}

describe('the matcher with its row index', () => {
  it('STAGE-20.4 answers as the plain loops do, over generated lines, rows, claims and pairs', () => {
    const cases = distinctCases()
    const kinds = new Map<string, number>()
    for (let seed = 1; seed <= 600; seed++) {
      const rnd = seededRandom(seed)
      const rows = Array.from({ length: rnd.int(0, 60) }, (_, i) => randomRow(rnd, i))
      const lines = Array.from({ length: rnd.int(1, 16) }, (_, i) => randomLine(rnd, i))
      const claimedIds = new Set(rows.filter(() => rnd.int(0, 9) === 0).map((r) => r.id as string))
      const ctx: MatchContext = {
        claimed: (account, id) => claimedIds.has(id) && account === REV,
        placeNames: () => [],
        isOnline: () => false,
        tolerances: tolerancesFor,
      }
      const { indexed, plain } = both((indexed) => matchLines(lines, rows, { ...ctx, indexed }))
      for (const r of indexed.values()) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1)
      expect(indexed, `seed ${seed}`).toEqual(plain)
      const [out, into] = [lines[0]!, lines[1] ?? lines[0]!]
      for (const evidence of [null, 'identifier', 'same_second'] as const) {
        const pair = both((indexed) => matchPair(out, into, rows, { ...ctx, indexed }, evidence))
        expect(pair.indexed, `pair seed ${seed}`).toEqual(pair.plain)
      }
      cases.add(JSON.stringify([lines.map((l) => [l.account_id, l.day, l.amount.value, l.timed]), rows.map((r) => r.id)]))
    }
    expect(cases.count).toBe(600)
    // The cases reach every kind of answer.
    for (const kind of ['add', 'wait', 'none']) expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(50)
  })
})


describe('rows exactly at a time rule\'s limit', () => {
  const ctx: MatchContext = {
    claimed: () => false,
    placeNames: () => [],
    isOnline: () => false,
    tolerances: tolerancesFor,
  }
  const lineAt = (day: string, time: string): MatchLine => {
    const at = momentFromWallSeconds(day, time, 'Europe/Berlin')
    return {
      ref: 'L',
      account_id: REV,
      at: new Date(at.local),
      timed: true,
      booking_dated: false,
      day,
      amount: money(-1240),
      fee: money(0),
      purchase: null,
      kind: 'card_payment',
      merchant: null,
      city: null,
      other_account: null,
      counterpart: null,
    }
  }
  const rowAt = (day: string, time: string): Transaction => ({
    ...randomRow(seededRandom(1), 0),
    id: asUuid('limit-row'),
    account_id__from: REV,
    account_id__to: null,
    amount__from: money(1240),
    amount__to: money(1240),
    transaction_at: momentFromWallSeconds(day, time, 'Europe/Berlin'),
    transaction_at_source: 'typed',
    deleted_at_utc: null,
  })

  // An hour off reaches the typed minute's end plus a minute: 3,720 s from the row's whole minute,
  // across midnight where the date does not help (MTKR-356).
  it.each([
    ['a row 3,720 s before the line', lineAt('2026-11-05', '00:10:00'), rowAt('2026-11-04', '23:08:00'), true],
    ['a row 3,660 s after the line', lineAt('2026-11-04', '23:50:00'), rowAt('2026-11-05', '00:51:00'), true],
    ['a row 3,780 s before the line', lineAt('2026-11-05', '00:10:00'), rowAt('2026-11-04', '23:07:00'), false],
  ])('STAGE-20.4 %s is the same with the index as without', (_name, line, row, reaches) => {
    const { indexed, plain } = both((on) => matchLines([line], [row], { ...ctx, indexed: on }))
    expect(indexed).toEqual(plain)
    // The row is the line's candidate at the limit, and not beyond it.
    expect(plain.get('L')?.kind === 'wait').toBe(reaches)
  })
})

describe('the review with its row index', () => {
  let h: ImportHarness
  beforeEach(async () => {
    h = await setupImportHarness()
  })
  afterEach(() => teardownImportHarness(h))

  const p2 = (n: number) => String(n).padStart(2, '0')
  const amountText = (cents: number) => `${Math.floor(cents / 100)}.${p2(cents % 100)}`
  /** A wall clock `YYYY-MM-DD HH:MM:SS` moved by `secs`. */
  const wallAdd = (wall: string, secs: number) =>
    new Date(Date.parse(`${wall.replace(' ', 'T')}Z`) + secs * 1000)
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ')
  const dump = (x: unknown) =>
    JSON.stringify(x, (_k, v) =>
      v instanceof Map ? [...v] : v instanceof Set ? [...v] : v,
    )

  /** The review over the snapshot the store last built from, with the index and without it. */
  async function bothWays() {
    await h.store.removeRule('00000000-0000-7000-8000-000000000000' as UUID)
    const snapshot = seen.snapshot as Parameters<typeof reviewWithHolds>[0]
    const indexed = reviewWithHolds(snapshot, { indexed: true })
    const plain = reviewWithHolds(snapshot, { indexed: false })
    return { indexed: dump(indexed), plain: dump(plain), lines: indexed.review.lines, holds: indexed.holds }
  }

  const DELTAS = [0, 0, 60, -60, 61, -61, 3600, 3660, 3661, -3660, -3661, 3719, 3720, 3721, -3719, -3720, -3721, 90000]

  it('STAGE-20.4 builds the review it builds without the index, over generated rows and statement lines', async () => {
    const cases = distinctCases()
    const stats = { waits: 0, adds: 0, picks: 0, pairs: 0, twoAccountHolds: 0, farZone: 0, feeLines: 0 }
    const zone = otherZone(new Date('2026-11-05T12:00:00Z'))
    for (let seed = 1; seed <= 30; seed++) {
      await teardownImportHarness(h)
      h = await setupImportHarness()
      const rnd = seededRandom(seed)
      const cat = () => rnd.pick([h.ids.food, h.ids.groceries])
      const source = () =>
        rnd.pick<TimeSource | null>(['typed', 'typed', 'now', 'date', 'bank', null])
      const lineWall = () =>
        `2026-11-${p2(rnd.int(2, 12))} ${p2(rnd.pick([0, 8, 9, 12, 18, 23]))}:${p2(rnd.pick([0, 5, 30, 59]))}:${p2(rnd.pick([0, 20, 30]))}`
      const CENTS = [1234, 1235, 1233, 1240, 790, 500, 2500]

      // The statement's lines, made first, so Pavel's rows can sit exactly at their limits.
      const cards = Array.from({ length: rnd.int(5, 12) }, () => ({
        wall: lineWall(),
        cents: rnd.pick(CENTS),
        incoming: rnd.int(0, 4) === 0,
        fee: rnd.int(0, 4) === 0,
      }))
      const moves = Array.from({ length: rnd.int(1, 4) }, () => ({
        wall: lineWall(),
        cents: rnd.pick(CENTS),
        fee: rnd.int(0, 2) === 0,
        far: rnd.pick([h.ids.rainy, h.ids.joint]),
      }))

      // Pavel's rows: each near one line (a limit apart, equal amounts, or a cent off), some in
      // another zone, a date only, deleted, or on another account.
      const earlier: { cents: number; wall: string }[] = []
      const typedAt = async (
        wall: string,
        cents: number,
        over: Parameters<ImportHarness['typed']>[3] = {},
      ) => {
        const away = rnd.int(0, 5) === 0
        if (away) stats.farZone++
        const made = await h.typed(-cents, wall, cat(), {
          transaction_at_source: source(),
          ...(away
            ? { transaction_at: momentFromWallSeconds(wall.slice(0, 10), wall.slice(11), zone.zone) }
            : {}),
          ...over,
        })
        if (rnd.int(0, 8) === 0) await held.transactions!.softDelete(made.id)
        return made
      }
      for (const c of cards) {
        for (let i = 0; i < rnd.int(1, 3); i++) {
          const wall = wallAdd(c.wall, rnd.pick(DELTAS))
          const cents = c.cents + rnd.pick([0, 0, 0, 1, -1])
          const account = rnd.pick([h.ids.revolut, h.ids.revolut, h.ids.rainy, h.ids.joint])
          const own = c.incoming
            ? { account_id__from: null, account_id__to: account }
            : { account_id__from: account, account_id__to: null }
          const made = await typedAt(wall, cents, own)
          if (account === h.ids.revolut && rnd.int(0, 3) === 0 && made.deleted_at_utc === null)
            earlier.push({ cents, wall })
        }
      }
      for (const m of moves) {
        for (let i = 0; i < rnd.int(1, 3); i++) {
          const wall = wallAdd(m.wall, rnd.pick(DELTAS))
          const inwards = rnd.int(0, 1) === 0
          const to = m.cents - (m.fee && rnd.int(0, 1) === 0 ? 15 : 0)
          const amountFrom = moneyAmount(m.cents, 2, 'EUR')
          const amountTo = moneyAmount(to, 2, 'EUR')
          await typedAt(wall, m.cents, {
            account_id__from: inwards ? m.far : h.ids.revolut,
            account_id__to: inwards ? h.ids.revolut : m.far,
            amount__from: amountFrom,
            amount__to: amountTo,
            categories: [{ category_id: null, amount__from: amountFrom, amount__to: amountTo }],
          })
        }
      }

      // An earlier statement imported as it is: its lines add to some of those rows and claim them.
      const claimable = earlier.slice(0, 6)
      if (claimable.length > 0) {
        const before = await h.drop(
          csv(
            ...claimable.map(({ cents, wall }) =>
              csvRow({
                'Started Date': wall,
                'Completed Date': wall,
                Amount: `-${amountText(cents)}`,
                Balance: '1000.00',
              }),
            ),
          ),
          `earlier-${seed}.csv`,
        )
        await h.store.answerPart(before.id, CURRENT_PART, { account_id: h.ids.revolut })
        await h.store.importAllAsIs()
      }

      // The statement: card payments and top ups on Current, own moves between Current and the pocket.
      const rows: string[] = []
      for (const c of cards) {
        if (c.fee) stats.feeLines++
        rows.push(
          csvRow({
            Type: c.incoming ? 'Topup' : 'Card Payment',
            Description: rnd.pick(['Lidl', 'REWE.de', 'Uber', 'Kiosk']),
            'Started Date': c.wall,
            'Completed Date': c.wall,
            Amount: `${c.incoming ? '' : '-'}${amountText(c.cents)}`,
            Fee: c.fee ? '0.15' : '0.00',
            Balance: '1000.00',
          }),
        )
      }
      for (const m of moves) {
        const move = (product: string, amount: string, fee: string) =>
          csvRow({
            Type: 'Transfer',
            Product: product,
            Description: 'To EUR Rainy day',
            'Started Date': m.wall,
            'Completed Date': m.wall,
            Amount: amount,
            Fee: fee,
            Balance: '1000.00',
          })
        rows.push(move('Current', `-${amountText(m.cents)}`, '0.00'))
        rows.push(move('Deposit', amountText(m.cents), m.fee ? '0.15' : '0.00'))
      }
      const file = await h.drop(csv(...rows), `random-${seed}.csv`)
      await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
      await h.store.answerPart(file.id, RAINY_PART, { account_id: h.ids.rainy })

      const built = await bothWays()
      expect(built.indexed, `seed ${seed}`).toBe(built.plain)
      stats.waits += built.lines.filter((l) => l.group === 'waits').length
      stats.adds += built.lines.filter((l) => l.group === 'adds').length
      stats.pairs += built.lines.filter((l) => l.group === 'pair').length
      stats.picks += built.lines.filter((l) => l.choices.some((c) => c.kind === 'pick')).length
      if ([...built.holds.rows.values()].filter((m) => m.size > 0).length >= 2) stats.twoAccountHolds++
      cases.add(built.indexed)
    }
    expect(cases.count).toBe(30)
    // The generated sets reach waits, adds, pairs, pick lists, holds on two accounts, rows in another zone and fees.
    for (const [name, count] of Object.entries(stats)) expect(count, name).toBeGreaterThan(10)
  }, 300000)
})
