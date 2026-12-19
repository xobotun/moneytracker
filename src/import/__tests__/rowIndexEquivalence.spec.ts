import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { momentFromWallSeconds } from '@/db/LocalMoment'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { TimeSource, Transaction } from '@/db/types'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import {
  CURRENT_PART,
  setupImportHarness,
  teardownImportHarness,
  type ImportHarness,
} from '@/components/import/__tests__/harness'
import { csv, row as csvRow } from '@/import/__tests__/csvFixtures'
import { distinctCases, seededRandom, type SeededRandom } from '@/test-utils/seededRandom'
import type { UUID } from '@/db/uuid'
import { tolerancesFor } from '../tolerances'
import { matchLines, matchPair, rowIndex, type MatchContext, type MatchLine } from '../match'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// MTKR-356: the matcher and the review answer exactly the same with their per-line indexes of
// Pavel's rows (`rowIndex.on`) as with the plain loops over every nearby row. Every value is made up.

afterEach(() => {
  rowIndex.on = true
})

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
function both<T>(run: () => T): { indexed: T; plain: T } {
  rowIndex.on = true
  const indexed = run()
  rowIndex.on = false
  const plain = run()
  rowIndex.on = true
  return { indexed, plain }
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
      const { indexed, plain } = both(() => matchLines(lines, rows, ctx))
      for (const r of indexed.values()) kinds.set(r.kind, (kinds.get(r.kind) ?? 0) + 1)
      expect(indexed, `seed ${seed}`).toEqual(plain)
      const [out, into] = [lines[0]!, lines[1] ?? lines[0]!]
      for (const evidence of [null, 'identifier', 'same_second'] as const) {
        const pair = both(() => matchPair(out, into, rows, ctx, evidence))
        expect(pair.indexed, `pair seed ${seed}`).toEqual(pair.plain)
      }
      cases.add(JSON.stringify([lines.map((l) => [l.account_id, l.day, l.amount.value, l.timed]), rows.map((r) => r.id)]))
    }
    expect(cases.count).toBe(600)
    // The cases reach every kind of answer.
    for (const kind of ['add', 'wait', 'none']) expect(kinds.get(kind) ?? 0, kind).toBeGreaterThan(50)
  })
})

describe('the review with its row index', () => {
  let h: ImportHarness
  beforeEach(async () => {
    h = await setupImportHarness()
  })
  afterEach(() => teardownImportHarness(h))

  const p2 = (n: number) => String(n).padStart(2, '0')

  /** The review's lines, as a full build over the staged lines gives them (a rule removal that matches nothing builds it again). */
  async function built(on: boolean) {
    rowIndex.on = on
    await h.store.removeRule('00000000-0000-7000-8000-000000000000' as UUID)
    rowIndex.on = true
    return JSON.stringify(h.store.review!.lines)
  }

  it('STAGE-20.4 builds the review it builds without the index, over generated rows and statement lines', async () => {
    const cases = distinctCases()
    let waits = 0
    let picks = 0
    let adds = 0
    for (let seed = 1; seed <= 20; seed++) {
      await teardownImportHarness(h)
      h = await setupImportHarness()
      const rnd = seededRandom(seed)
      const earlier: { cents: number; wall: string }[] = []
      // Pavel's rows around the statement: equal amounts, the days either side, a date only, a
      // deleted one, other accounts.
      for (let i = 0; i < rnd.int(10, 30); i++) {
        const cents = rnd.pick([1234, 1235, 1233, 1240, 790, 500, 2500])
        const day = rnd.int(1, 14)
        const secs = rnd.pick([0, 0, 9 * 3600 + 5 * 60, 12 * 3600, 18 * 3600 + 30 * 60 + 20])
        const wall = `2026-11-${p2(day)} ${p2(Math.floor(secs / 3600))}:${p2(Math.floor((secs % 3600) / 60))}:${p2(secs % 60)}`
        const account = rnd.pick([h.ids.revolut, h.ids.revolut, h.ids.rainy, h.ids.joint])
        const made = await h.typed(-cents, wall, rnd.pick([h.ids.food, h.ids.groceries]), {
          account_id__from: account,
          transaction_at_source: rnd.pick<TimeSource | null>(['typed', 'typed', 'now', 'date', 'bank', null]),
        })
        if (rnd.int(0, 6) === 0) await held.transactions!.softDelete(made.id)
        else if (account === h.ids.revolut && rnd.int(0, 3) === 0) earlier.push({ cents, wall })
      }
      // An earlier statement imported as it is: each adds to one of those rows, which it
      // then claims for its account.
      if (earlier.length > 0) {
        const before = await h.drop(
          csv(
            ...earlier.map(({ cents, wall }) =>
              csvRow({
                'Started Date': `${wall}`,
                'Completed Date': `${wall}`,
                Amount: `-${Math.floor(cents / 100)}.${p2(cents % 100)}`,
                Balance: '1000.00',
              }),
            ),
          ),
          `earlier-${seed}.csv`,
        )
        await h.store.answerPart(before.id, CURRENT_PART, { account_id: h.ids.revolut })
        await h.store.importAllAsIs()
      }
      await h.month()
      const file = await h.drop(
        csv(
          ...Array.from({ length: rnd.int(6, 16) }, () => {
            const cents = rnd.pick([1234, 1235, 1233, 1240, 790, 500, 2500])
            const day = rnd.int(1, 14)
            const incoming = rnd.int(0, 5) === 0
            const at = `2026-11-${p2(day)} ${p2(rnd.int(8, 19))}:${p2(rnd.pick([0, 0, 5, 30, 41]))}:${p2(rnd.pick([0, 20, 30]))}`
            return csvRow({
              Type: incoming ? 'Topup' : 'Card Payment',
              Description: rnd.pick(['Lidl', 'REWE.de', 'Uber', 'Kiosk']),
              'Started Date': at,
              'Completed Date': at,
              Amount: `${incoming ? '' : '-'}${Math.floor(cents / 100)}.${p2(cents % 100)}`,
              Fee: rnd.int(0, 4) === 0 ? '0.15' : '0.00',
              Balance: '1000.00',
            })
          }),
        ),
        `random-${seed}.csv`,
      )
      await h.store.answerPart(file.id, CURRENT_PART, { account_id: h.ids.revolut })
      const indexed = await built(true)
      const plain = await built(false)
      expect(indexed, `seed ${seed}`).toBe(plain)
      waits += h.store.review!.lines.filter((l) => l.group === 'waits').length
      adds += h.store.review!.lines.filter((l) => l.group === 'adds').length
      picks += h.store.review!.lines.filter((l) => l.choices.some((c) => c.kind === 'pick')).length
      cases.add(indexed)
    }
    expect(cases.count).toBe(20)
    // The generated sets make lines wait, so candidates and pick lists are compared.
    expect(waits).toBeGreaterThan(20)
    expect(adds).toBeGreaterThan(20)
    expect(picks).toBeGreaterThan(50)
  }, 240000)
})
