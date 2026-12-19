import { describe, it, expect } from 'vitest'
import { momentFromWall, momentFromWallSeconds, wallOf } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import type { SqlExecutor } from '@/db/Database'
import type { TransactionCreateInput } from '@/db/repositories/TransactionsRepository'
import { assertTransactionRules } from '@/db/repositories/transactionRules'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { Transaction } from '@/db/types'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { otherZone } from '@/test-utils/zones'
import { importTransactionId } from '../../keys'
import type { MoneyLoverExtras, MoneyLoverMode, ParsedLine } from '../../types'
import { keyMoneyLover, mlLineAt } from '../keys'
import {
  heldLegs,
  matchMoneyLover,
  unmatchedOutcome,
  type MlMatch,
  type MlMatchLine,
} from '../match'
import {
  addInput,
  transferOutcomes,
  type MlTransfer,
  type TransferContext,
  type TransferSide,
} from '../transfers'
import { mlLine, mlRecorded } from './mlFixtures'
import { ML_ACCOUNTS, ML_CATEGORIES } from './mlWorld'

// Every value is made up (never copied from a real export). MoneyLover's two transfer categories
// are invented names ("Money out", "Money in"), learned per file by the reader. A line's day is
// its Date column; the rows of the app are typed at midday in Europe/Berlin and read by their own
// wall day, so no outcome here depends on the zone the run is in.

const MAIN = ML_ACCOUNTS.main.id // "Main card", EUR, Augment
const WALLET = ML_ACCOUNTS.wallet.id // "Wallet", EUR cash, Add
const KIDS = ML_ACCOUNTS.kids.id // "Kids wallet", EUR cash, Add
const TRAVEL = ML_ACCOUNTS.travel.id // "Travel card", USD, Add
const SAVINGS = asShortId('mlAcctSave01') // "Savings", EUR, Augment
const GROCERIES = ML_CATEGORIES.groceries.id
const FEES = ML_CATEGORIES.fees.id
const OWN_MOVES = ML_CATEGORIES.ownMoves.id // what "Money out" is mapped to
const GIFTS = ML_CATEGORIES.gifts.id // what "Money in" is mapped to

const BERLIN = 'Europe/Berlin'
const DAY = '2026-11-09'
const eur = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'EUR')
const usd = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'USD')
const nov = (d: number) => `2026-11-${String(d).padStart(2, '0')}`

let count = 0
const uid = (): UUID => {
  count += 1
  return asUuid(`0195c000-0000-7000-8000-${String(count).padStart(12, '0')}`)
}

const MONEY_OUT = 'Money out'
const MONEY_IN = 'Money in'

/** A MoneyLover row as the reader gives it; a transfer row's extras from its note or its category. */
function line(
  product: string,
  amount: MoneyAmount,
  note: string,
  over: Omit<Partial<ParsedLine>, 'ml'> & { ml?: Partial<MoneyLoverExtras> } = {},
): ParsedLine {
  const lower = note.trim().toLowerCase()
  const side = lower.startsWith('send to ')
    ? 'send'
    : lower.startsWith('received from ')
      ? 'receive'
      : null
  const category = side === 'send' ? MONEY_OUT : side === 'receive' ? MONEY_IN : 'Groceries'
  return mlLine({
    product,
    amount,
    currency: amount.currency,
    text: note,
    date: DAY,
    ...over,
    ml: {
      category,
      transfer: side,
      transfer_category: side !== null,
      adjustment: false,
      ...over.ml,
    },
  })
}

/** A one-sided transfer row: a learned transfer category, a note of its own, its side by its sign. */
const oneSided = (product: string, amount: MoneyAmount, note: string, over = {}) =>
  line(product, amount, note, {
    ...over,
    ml: {
      category: amount.value < 0 ? MONEY_OUT : MONEY_IN,
      transfer: amount.value < 0 ? 'send' : 'receive',
      transfer_category: true,
    },
  })

let refs = 0
/** A side: by default unmatched (no row of the app is its). */
function side(
  l: ParsedLine,
  account: ShortId | null,
  mode: MoneyLoverMode | 'ignore' | null,
  over: Partial<TransferSide> = {},
): TransferSide {
  refs += 1
  return {
    ref: `ml:${refs}`,
    id: uid(),
    line: l,
    account,
    mode,
    match: { kind: 'none' },
    occurrence: 1,
    outcome: 'unmatched',
    ...over,
  }
}

const MAPPED = new Map<string, ShortId | null>([
  [MONEY_OUT, OWN_MOVES],
  [MONEY_IN, GIFTS],
  ['Groceries', GROCERIES],
  ['Fees', FEES],
])
function ctxWith(
  answers: ReadonlyMap<string, ShortId | null> = MAPPED,
  held: ReadonlySet<string> = new Set(),
  chosen: ReadonlyMap<UUID, UUID> = new Map(),
): TransferContext {
  return {
    categoryOf: (l) => (answers.has(l.ml!.category) ? answers.get(l.ml!.category) : undefined),
    held,
    chosen,
  }
}

const zoneOf = () => BERLIN
const run = (sides: TransferSide[], rows: Transaction[] = [], ctx: TransferContext = ctxWith()) =>
  transferOutcomes(sides, rows, zoneOf, ctx)

const STAMP = new Date('2026-11-20T09:00:00.000Z')
/** A row of the app typed at midday in Berlin. */
function row(day: string, over: Partial<Transaction>): Transaction {
  const amount = eur(5000)
  return {
    id: uid(),
    account_id__from: MAIN,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: momentFromWall(day, '12:00', BERLIN),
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
    ...over,
  }
}
/** A transfer of `cents` between two EUR accounts of his. */
const move = (
  day: string,
  from: ShortId,
  to: ShortId,
  cents: number,
  over: Partial<Transaction> = {},
) =>
  row(day, {
    account_id__from: from,
    account_id__to: to,
    amount__from: eur(cents),
    amount__to: eur(cents),
    categories: [{ category_id: null, amount__from: eur(cents), amount__to: eur(cents) }],
    ...over,
  })

/** The real rules a create must meet (assertParts and the tag references), every id a live category. */
async function assertWritable(input: TransactionCreateInput): Promise<void> {
  const ex: SqlExecutor = {
    exec: async <T>(_sql: string, params?: unknown[]) =>
      (JSON.parse(String(params?.[0] ?? '[]')) as string[]).map((id) => ({
        id,
        kind: 'category',
        name: id,
        deleted_at_utc: null,
      })) as T[],
    run: async () => ({ changes: 0, lastInsertRowid: 0 }) as never,
  }
  await assertTransactionRules(
    ex,
    { ...input, merchant_id: input.merchant_id ?? null, journey_id: input.journey_id ?? null },
    null,
  )
}

/** The matching's view of a side, for the specs that let `matchMoneyLover` find each side's row. */
const matchLine = (s: TransferSide): MlMatchLine => ({
  ref: s.ref,
  account: s.account!,
  day: s.line.date!,
  amount: s.line.amount,
  mode: s.mode as MoneyLoverMode,
  file_order: s.line.position,
  adjustment: false,
})
const outcomeOfMatch = (m: MlMatch): TransferSide['outcome'] =>
  m.kind === 'match' ? 'matched' : m.kind === 'none' ? 'unmatched' : 'waits'

function kindOf(out: Map<string, MlTransfer>, ref: string): MlTransfer['kind'] | undefined {
  return out.get(ref)?.kind
}

describe('addInput', () => {
  it('MLOVER-07.3 adds a row with its date only, its mapped category, its note and where it came from', async () => {
    const market = line('Wallet', eur(-960), 'Market', { date: '2026-11-05' })
    const input = addInput(market, WALLET, GROCERIES, BERLIN)
    expect(input).toEqual({
      account_id__from: WALLET,
      account_id__to: null,
      amount__from: eur(960),
      amount__to: eur(960),
      transaction_at: momentFromWallSeconds('2026-11-05', '12:00:00', BERLIN),
      transaction_at_source: 'date',
      date_override: null,
      tags: [],
      categories: [{ category_id: GROCERIES, amount__from: eur(960), amount__to: eur(960) }],
      merchant_id: null,
      location_lat: null,
      location_lon: null,
      location_id: null,
      journey_id: null,
      description__user: 'Market',
      description__auto: { source: 'MoneyLover', category: 'Groceries' },
    })
    expect(input.transaction_at.local).toBe('2026-11-05T12:00:00.000+01:00')
    await assertWritable(input)

    // Noon of its date in the zone it is given, whatever the run's zone.
    const other = otherZone(mlLineAt(market)).zone
    const there = addInput(market, WALLET, GROCERIES, other)
    expect(there.transaction_at.zone).toBe(other)
    expect(wallOf(there.transaction_at)).toEqual({ day: '2026-11-05', time: '12:00' })

    // A line coming in is an income on the account; a blank note writes none.
    const found = addInput(
      line('Wallet', eur(1500), '  ', { date: '2026-11-05' }),
      WALLET,
      GIFTS,
      BERLIN,
    )
    expect(found).toMatchObject({
      account_id__from: null,
      account_id__to: WALLET,
      amount__from: eur(1500),
      amount__to: eur(1500),
      description__user: null,
    })
    await assertWritable(found)
  })

  it("MLOVER-01.4 writes a row's event nowhere: not in the input, not in its Auto note", () => {
    const games = line('Kids wallet', eur(-300), 'Games', { date: '2026-11-06' })
    games.raw = { ...games.raw, Event: 'Weekend trip' }
    const input = addInput(games, KIDS, GIFTS, BERLIN)
    expect(input.journey_id).toBeNull()
    expect(Object.keys(input.description__auto!)).toEqual(['source', 'category'])
    expect(JSON.stringify(input)).not.toContain('Weekend trip')

    // Nor in a transfer Add makes from two rows with events.
    const send = line('Wallet', eur(-1000), 'Send to Kids wallet')
    const receive = line('Kids wallet', eur(1000), 'Received from Wallet')
    send.raw = { ...send.raw, Event: 'Weekend trip' }
    receive.raw = { ...receive.raw, Event: 'Weekend trip' }
    const out = run([side(send, WALLET, 'add'), side(receive, KIDS, 'add')])
    const made = [...out.values()][0]!
    expect(made.kind).toBe('new_transfer')
    expect(JSON.stringify(made)).not.toContain('Weekend trip')
  })
})

describe('transferOutcomes', () => {
  it('MLOVER-07.4 (T1) makes one transfer of a send and a receive on Add accounts, its id from both lines', async () => {
    // "Send to Kids wallet " with a trailing space, as the export writes it (fixture row 4).
    const send = line('Wallet', eur(-1000), 'Send to Kids wallet ')
    const receive = line('Kids wallet', eur(1000), 'Received from Wallet')
    send.position = 4
    receive.position = 5
    const keyed = keyMoneyLover(
      [
        { ref: 'ml:send', account_id: WALLET, line: send, file_order: 4 },
        { ref: 'ml:receive', account_id: KIDS, line: receive, file_order: 5 },
      ],
      [],
    ).keyed
    const a = side(send, WALLET, 'add', { ref: 'ml:send', id: keyed.get('ml:send')!.id })
    const b = side(receive, KIDS, 'add', { ref: 'ml:receive', id: keyed.get('ml:receive')!.id })

    const out = run([a, b])
    const expected = importTransactionId([keyed.get('ml:receive')!, keyed.get('ml:send')!])
    expect(out.get('ml:send')).toEqual({
      kind: 'new_transfer',
      refs: ['ml:send', 'ml:receive'],
      id: expected,
      input: {
        account_id__from: WALLET,
        account_id__to: KIDS,
        amount__from: eur(1000),
        amount__to: eur(1000),
        transaction_at: momentFromWallSeconds(DAY, '12:00:00', BERLIN),
        transaction_at_source: 'date',
        date_override: null,
        tags: [],
        categories: [{ category_id: OWN_MOVES, amount__from: eur(1000), amount__to: eur(1000) }],
        merchant_id: null,
        location_lat: null,
        location_lon: null,
        location_id: null,
        journey_id: null,
        description__user: null, // MoneyLover's transfer wording is left out
        description__auto: { source: 'MoneyLover', category: MONEY_OUT },
      },
    })
    expect(out.get('ml:receive')).toEqual(out.get('ml:send'))
    expect(run([b, a]).get('ml:send')).toEqual(out.get('ml:send')) // the same in either order
    // Whichever line has the smaller id, the transfer's id comes from both.
    const swapped = run([
      { ...a, id: b.id },
      { ...b, id: a.id },
    ]).get('ml:send') as { id: UUID }
    expect(swapped.id).toBe(
      importTransactionId([
        { id: b.id, line_at: mlLineAt(send) },
        { id: a.id, line_at: mlLineAt(receive) },
      ]),
    )
    expect(swapped.id).toBe(expected)
    await assertWritable((out.get('ml:send') as { input: TransactionCreateInput }).input)
  })

  it('MLOVER-07.4 (T1) pairs amounts written at two scales, and a transfer category answered "No category" makes a transfer with none', async () => {
    const send = line('Wallet', moneyAmount(-500, 1, 'EUR'), 'Send to Kids wallet') // "-50.0"
    const receive = line('Kids wallet', eur(5000), 'Received from Wallet') // "50.00"
    const a = side(send, WALLET, 'add')
    const b = side(receive, KIDS, 'add')
    const none = new Map<string, ShortId | null>([
      [MONEY_OUT, null],
      [MONEY_IN, null],
    ])
    const out = run([a, b], [], ctxWith(none))
    const made = out.get(a.ref)
    expect(made?.kind).toBe('new_transfer')
    const input = (made as { input: TransactionCreateInput }).input
    expect(input.categories).toEqual([
      { category_id: null, amount__from: moneyAmount(500, 1, 'EUR'), amount__to: eur(5000) },
    ])
    await assertWritable(input)

    // The send's category of the app wins; with none there, the receive's.
    const receiveOnly = new Map<string, ShortId | null>([
      [MONEY_OUT, null],
      [MONEY_IN, GIFTS],
    ])
    const withReceive = run([a, b], [], ctxWith(receiveOnly)).get(a.ref) as {
      input: TransactionCreateInput
    }
    expect(withReceive.input.categories[0]!.category_id).toBe(GIFTS)
  })

  it('MLOVER-07.4 (T2) makes one transfer with both amounts when each note names the other account', async () => {
    const cases = [
      ['Send to Travel card', 'Received from Wallet'],
      ['  send to TRAVEL CARD ', 'RECEIVED FROM wallet  '], // trimmed, in any letter case
    ] as const
    for (const [out_, in_] of cases) {
      const a = side(line('Wallet', eur(-1000), out_), WALLET, 'add')
      const b = side(line('Travel card', usd(1100), in_), TRAVEL, 'add')
      const out = run([a, b])
      const made = out.get(a.ref)
      expect(made).toMatchObject({
        kind: 'new_transfer',
        refs: [a.ref, b.ref],
        input: {
          account_id__from: WALLET,
          account_id__to: TRAVEL,
          amount__from: eur(1000),
          amount__to: usd(1100),
          categories: [{ category_id: OWN_MOVES, amount__from: eur(1000), amount__to: usd(1100) }],
        },
      })
      expect(out.get(b.ref)).toEqual(made)
      await assertWritable((made as { input: TransactionCreateInput }).input)
    }
  })

  it('MLOVER-07.4 (T2) leaves each side alone when the notes do not name each other', () => {
    const pairs = [
      ['Send to Holiday fund', 'Received from Piggy bank'], // neither names the other
      ['Send to Travel card', 'Received from Piggy bank'], // only one does
    ] as const
    for (const [out_, in_] of pairs) {
      const a = side(line('Wallet', eur(-1000), out_), WALLET, 'add')
      const b = side(line('Travel card', usd(1100), in_), TRAVEL, 'add')
      const out = run([a, b])
      expect(out.get(a.ref)).toMatchObject({
        kind: 'lone',
        input: { account_id__from: WALLET, account_id__to: null, amount__from: eur(1000) },
      })
      expect(out.get(b.ref)).toMatchObject({
        kind: 'lone',
        input: { account_id__from: null, account_id__to: TRAVEL, amount__to: usd(1100) },
      })
    }
  })

  it('MLOVER-07.4 (T2) makes no transfer of a one-sided send row and a receive in another currency', () => {
    const a = side(oneSided('Wallet', eur(-1000), 'Pocket top-up'), WALLET, 'add')
    const b = side(line('Travel card', usd(1100), 'Received from Wallet'), TRAVEL, 'add')
    const out = run([a, b])
    expect(kindOf(out, a.ref)).toBe('lone')
    expect(kindOf(out, b.ref)).toBe('lone')
  })

  it("MLOVER-07.6 (T1a) makes both sides wait with the bank's transfers on their route within 3 days, nothing chosen", async () => {
    const send = side(line('Main card', eur(-4000), 'Send to Wallet'), MAIN, 'augment') // M15
    const receive = side(line('Wallet', eur(4000), 'Received from Main card'), WALLET, 'add')
    const dayBefore = move(nov(8), MAIN, WALLET, 3000)
    const threeAfter = move(nov(12), MAIN, WALLET, 2500)
    const sameDayLate = move(nov(9), MAIN, WALLET, 1500, {
      transaction_at: momentFromWall(nov(9), '18:00', BERLIN),
    })
    const walletLegHeld = move(nov(10), MAIN, WALLET, 2000)
    const rows = [
      threeAfter,
      move(nov(13), MAIN, WALLET, 4500), // 4 days away
      move(nov(9), WALLET, MAIN, 4000), // the other way
      move(nov(9), MAIN, SAVINGS, 4000), // another route
      move(nov(9), MAIN, WALLET, 1000, { deleted_at_utc: STAMP }), // deleted
      walletLegHeld,
      sameDayLate,
      dayBefore,
    ]
    const held = heldLegs(
      [mlRecorded({ transaction_id: walletLegHeld.id, account: WALLET, date: nov(10) })],
      new Set(),
    )
    const out = run([send, receive], rows, ctxWith(MAPPED, held))

    const transfer = {
      refs: [send.ref, receive.ref],
      input: { account_id__from: MAIN, account_id__to: WALLET, amount__from: eur(4000) },
    }
    expect(out.get(send.ref)).toMatchObject({
      kind: 'route_offers',
      partner: receive.ref,
      transaction_ids: [sameDayLate.id, dayBefore.id, walletLegHeld.id, threeAfter.id],
      transfer,
    })
    expect(out.get(receive.ref)).toMatchObject({
      kind: 'route_offers',
      partner: send.ref,
      transaction_ids: [sameDayLate.id, dayBefore.id, threeAfter.id], // its leg there is held
      transfer,
    })
    // "Add as a new row" on either side makes the same one transfer.
    const a = out.get(send.ref) as Extract<MlTransfer, { kind: 'route_offers' }>
    const b = out.get(receive.ref) as Extract<MlTransfer, { kind: 'route_offers' }>
    expect(a.transfer).toEqual(b.transfer)
    await assertWritable(a.transfer.input)
  })

  it("MLOVER-07.6 (T1a) a transfer between two Augment accounts the app does not have waits with the route's transfers", () => {
    // The story's example: Current → Savings 200.00 € on 6 Mar against 150.00 € on 5 Mar and 60.00 € on 8 Mar.
    const send = side(
      line('Main card', eur(-20000), 'Send to Savings', { date: nov(6) }),
      MAIN,
      'augment',
    )
    const receive = side(
      line('Savings', eur(20000), 'Received from Main card', { date: nov(6) }),
      SAVINGS,
      'augment',
    )
    const first = move(nov(5), MAIN, SAVINGS, 15000)
    const second = move(nov(8), MAIN, SAVINGS, 6000)
    const out = run([send, receive], [second, first])
    for (const s of [send, receive]) {
      expect(out.get(s.ref)).toMatchObject({
        kind: 'route_offers',
        transaction_ids: [first.id, second.id],
        transfer: { input: { amount__from: eur(20000), amount__to: eur(20000) } },
      })
    }
  })

  it('MLOVER-04.3 (T3) the receive on Wallet finds the Wallet leg of the ATM transfer its send matched', () => {
    const atm = move(nov(10), MAIN, WALLET, 5000)
    const send = side(
      line('Main card', eur(-5000), 'Send to Wallet', { date: nov(10) }),
      MAIN,
      'augment',
    )
    const receive = side(
      line('Wallet', eur(5000), 'Received from Main card', { date: nov(10) }),
      WALLET,
      'add',
    )
    const matched = matchMoneyLover(
      [send, receive].map(matchLine),
      [atm],
      new Set(),
      new Set([MAIN, WALLET]),
    )
    expect(matched.get(receive.ref)).toEqual({
      kind: 'match',
      transaction_id: atm.id,
      leg: WALLET,
      how: 'exact',
    })
    const sides = [send, receive].map((s) => ({
      ...s,
      match: matched.get(s.ref)!,
      outcome: outcomeOfMatch(matched.get(s.ref)!),
    }))
    const out = run(sides, [atm])
    expect(out.get(send.ref)).toEqual({ kind: 'alone' }) // its match stands
    expect(out.get(receive.ref)).toEqual({ kind: 'alone' }) // never a new transfer or a lone row
  })

  it('MLOVER-04.3 a side whose own leg of that transfer another MoneyLover row holds waits on it, never added', () => {
    const atm = move(nov(10), MAIN, WALLET, 5000)
    const send = side(
      line('Main card', eur(-5000), 'Send to Wallet', { date: nov(10) }),
      MAIN,
      'augment',
    )
    const receive = side(
      line('Wallet', eur(5000), 'Received from Main card', { date: nov(10) }),
      WALLET,
      'add',
    )
    // Another MoneyLover row already holds the ATM's Wallet leg.
    const held = heldLegs(
      [mlRecorded({ transaction_id: atm.id, account: WALLET, date: nov(10) })],
      new Set(),
    )
    const matched = matchMoneyLover(
      [send, receive].map(matchLine),
      [atm],
      held,
      new Set([MAIN, WALLET]),
    )
    expect(matched.get(receive.ref)).toEqual({ kind: 'none' })
    const sides = [send, receive].map((s) => ({
      ...s,
      match: matched.get(s.ref)!,
      outcome: outcomeOfMatch(matched.get(s.ref)!),
    }))
    const out = run(sides, [atm], ctxWith(MAPPED, held))
    expect(out.get(receive.ref)).toEqual({
      kind: 'partner_leg',
      transaction_id: atm.id,
      leg: WALLET,
      free: false,
    })
  })

  it('MLOVER-04.3 a side whose own leg of that transfer is out of reach is offered that leg, never added', () => {
    // An ATM abroad: 46.00 € off Main card, 50.00 $ onto Travel card; MoneyLover wrote 45.00 $.
    const atm = move(nov(10), MAIN, TRAVEL, 4600, { amount__to: usd(5000) })
    atm.categories = [{ category_id: null, amount__from: eur(4600), amount__to: usd(5000) }]
    const send = side(
      line('Main card', eur(-4600), 'Send to Travel card', { date: nov(10) }),
      MAIN,
      'augment',
    )
    const receive = side(
      line('Travel card', usd(4500), 'Received from Main card', { date: nov(10) }),
      TRAVEL,
      'add',
    )
    const matched = matchMoneyLover(
      [send, receive].map(matchLine),
      [atm],
      new Set(),
      new Set([MAIN, TRAVEL]),
    )
    expect(matched.get(send.ref)).toMatchObject({ kind: 'match', transaction_id: atm.id })
    expect(matched.get(receive.ref)).toEqual({ kind: 'none' })
    const sides = [send, receive].map((s) => ({
      ...s,
      match: matched.get(s.ref)!,
      outcome: outcomeOfMatch(matched.get(s.ref)!),
    }))
    const out = run(sides, [atm])
    expect(out.get(receive.ref)).toEqual({
      kind: 'partner_leg',
      transaction_id: atm.id,
      leg: TRAVEL,
      free: true,
    })
    expect(out.get(send.ref)).toEqual({ kind: 'alone' })
  })

  it('MLOVER-07.4 a partner an earlier Import recorded counts as matched to its row; one it skipped, as ignored', () => {
    // The receive on Wallet came in before as an income MoneyLover added (Main card was ignored
    // then); now Main card's send comes in on an Add account: it gives that income its from side.
    const income = row(nov(9), {
      account_id__from: null,
      account_id__to: WALLET,
      amount__from: eur(2500),
      amount__to: eur(2500),
      transaction_at_source: 'date',
    })
    const send = side(line('Main card', eur(-2500), 'Send to Wallet'), MAIN, 'add')
    const seen = side(line('Wallet', eur(2500), 'Received from Main card'), WALLET, 'add', {
      match: { kind: 'match', transaction_id: income.id, leg: WALLET, how: 'exact' }, // its recorded row and leg
      outcome: 'matched',
    })
    expect(run([send, seen], [income]).get(send.ref)).toEqual({
      kind: 'other_side',
      transaction_id: income.id,
    })
    // A recorded line that holds no row (Pavel ignored it) is passed as on an ignored account.
    const skipped = {
      ...seen,
      account: null,
      mode: 'ignore' as const,
      match: { kind: 'none' as const },
    }
    expect(kindOf(run([send, skipped], [income]), send.ref)).toBe('lone')
  })

  it('MLOVER-07.4 a move between two MoneyLover accounts answered with one account of the app is skipped on both sides, never a transfer to itself', () => {
    // "Wallet" and "Coin jar" are both Cash EUR in the app.
    const send = side(line('Wallet', eur(-1000), 'Send to Coin jar'), WALLET, 'add')
    const receive = side(line('Coin jar', eur(1000), 'Received from Wallet'), WALLET, 'add')
    const out = run([send, receive])
    expect(out.get(send.ref)).toEqual({ kind: 'same_account', partner: receive.ref })
    expect(out.get(receive.ref)).toEqual({ kind: 'same_account', partner: send.ref })

    // The same with one of the two on Augment (no route offers, no transfer to itself).
    const asked = side(line('Coin jar', eur(1000), 'Received from Wallet'), WALLET, 'augment')
    const out2 = run([send, asked])
    expect(out2.get(send.ref)).toEqual({ kind: 'same_account', partner: asked.ref })
    expect(out2.get(asked.ref)).toEqual({ kind: 'same_account', partner: send.ref })

    // Its partner matched a row of his: that match stands, this side is still skipped.
    const expense = row(DAY, { account_id__from: WALLET, amount__from: eur(1000), amount__to: eur(1000) })
    const matchedSend = { ...send, match: { kind: 'match', transaction_id: expense.id, leg: WALLET, how: 'exact' } as MlMatch, outcome: 'matched' as const }
    const out3 = run([matchedSend, receive], [expense])
    expect(out3.get(matchedSend.ref)).toEqual({ kind: 'alone' })
    expect(out3.get(receive.ref)).toEqual({ kind: 'same_account', partner: send.ref })
  })

  it('MLOVER-04.3 a chain: the send matched a transfer to a third account, so the receive on Wallet is a row of its own', () => {
    // The bank went Main card → Savings; MoneyLover wrote Main card → Wallet.
    const toSavings = move(nov(10), MAIN, SAVINGS, 5000)
    const send = side(
      line('Main card', eur(-5000), 'Send to Wallet', { date: nov(10) }),
      MAIN,
      'augment',
    )
    const receive = side(
      line('Wallet', eur(5000), 'Received from Main card', { date: nov(10) }),
      WALLET,
      'add',
    )
    const matched = matchMoneyLover(
      [send, receive].map(matchLine),
      [toSavings],
      new Set(),
      new Set([MAIN, WALLET]),
    )
    const sides = [send, receive].map((s) => ({
      ...s,
      match: matched.get(s.ref)!,
      outcome: outcomeOfMatch(matched.get(s.ref)!),
    }))
    const out = run(sides, [toSavings])
    expect(out.get(send.ref)).toEqual({ kind: 'alone' })
    expect(out.get(receive.ref)).toMatchObject({
      kind: 'lone',
      input: { account_id__from: null, account_id__to: WALLET, amount__to: eur(5000) },
      category: GIFTS,
    })
  })

  it('MLOVER-04.3 a chain whose third account moved money on to this side within 3 days offers that row, never a row of its own', () => {
    // MoneyLover: Savings → Wallet 200.00 €. The bank: Savings → Main card 200.00 € (matched),
    // then an ATM Main card → Wallet of 180.00 €. Main card is no MoneyLover account here.
    const toMain = move(nov(10), SAVINGS, MAIN, 20000)
    const atm = move(nov(11), MAIN, WALLET, 18000)
    const send = side(line('Savings', eur(-20000), 'Send to Wallet', { date: nov(10) }), SAVINGS, 'augment')
    const receive = side(
      line('Wallet', eur(20000), 'Received from Savings', { date: nov(10) }),
      WALLET,
      'add',
    )
    const rows = [toMain, atm, move(nov(14), MAIN, WALLET, 18000)] // the last 4 days away
    const matched = matchMoneyLover([send, receive].map(matchLine), rows, new Set(), new Set([SAVINGS, WALLET]))
    expect(matched.get(send.ref)).toMatchObject({ kind: 'match', transaction_id: toMain.id })
    expect(matched.get(receive.ref)).toEqual({ kind: 'none' })
    const sides = [send, receive].map((s) => ({
      ...s,
      match: matched.get(s.ref)!,
      outcome: outcomeOfMatch(matched.get(s.ref)!),
    }))
    const out = run(sides, rows)
    const offered = out.get(receive.ref) as Extract<MlTransfer, { kind: 'chain_offers' }>
    expect(offered).toMatchObject({
      kind: 'chain_offers',
      transaction_ids: [atm.id],
      row: {
        category: GIFTS,
        input: { account_id__from: null, account_id__to: WALLET, amount__to: eur(20000) },
      },
    })

    // That leg held by another MoneyLover row: nothing to offer, a row of its own.
    const held = heldLegs([mlRecorded({ transaction_id: atm.id, account: WALLET, date: nov(11) })], new Set())
    expect(kindOf(run(sides, rows, ctxWith(MAPPED, held)), receive.ref)).toBe('lone')

    // The other way: MoneyLover Wallet → Savings 200.00 €; the bank: 190.00 € paid in from the
    // wallet onto Main card, then Main card → Savings 200.00 € (matched).
    const toSavings = move(nov(10), MAIN, SAVINGS, 20000)
    const paidIn = move(nov(9), WALLET, MAIN, 19000)
    const out_ = side(line('Wallet', eur(-20000), 'Send to Savings', { date: nov(10) }), WALLET, 'add')
    const in_ = side(line('Savings', eur(20000), 'Received from Wallet', { date: nov(10) }), SAVINGS, 'augment', {
      match: { kind: 'match', transaction_id: toSavings.id, leg: SAVINGS, how: 'exact' },
      outcome: 'matched',
    })
    expect(run([out_, in_], [toSavings, paidIn]).get(out_.ref)).toMatchObject({
      kind: 'chain_offers',
      transaction_ids: [paidIn.id],
      row: { input: { account_id__from: WALLET, account_id__to: null } },
    })
  })

  it('MLOVER-07.6 (T1a) a leg another line of this review matched leaves that side\'s route offers', () => {
    const atm = move(nov(9), MAIN, WALLET, 3000)
    // A plain Wallet row of this export took the ATM's Wallet leg.
    const cash = side(line('Wallet', eur(3000), 'Cash'), WALLET, 'add', {
      match: { kind: 'match', transaction_id: atm.id, leg: WALLET, how: 'exact' },
      outcome: 'matched',
    })
    const send = side(line('Main card', eur(-4000), 'Send to Wallet'), MAIN, 'augment')
    const receive = side(line('Wallet', eur(4000), 'Received from Main card'), WALLET, 'add')
    const out = run([cash, send, receive], [atm])
    expect(out.get(send.ref)).toMatchObject({ kind: 'route_offers', transaction_ids: [atm.id] })
    expect(out.get(receive.ref)).toMatchObject({ kind: 'route_offers', transaction_ids: [] })
  })

  it('MLOVER-04.3 a side whose own leg another line of this review matched is offered it as not free', () => {
    // The ATM abroad again: another Travel card row of this export, of the exact 50.00 $, took the leg.
    const atm = move(nov(10), MAIN, TRAVEL, 4600, { amount__to: usd(5000) })
    atm.categories = [{ category_id: null, amount__from: eur(4600), amount__to: usd(5000) }]
    const send = side(line('Main card', eur(-4600), 'Send to Travel card', { date: nov(10) }), MAIN, 'augment')
    const receive = side(
      line('Travel card', usd(4500), 'Received from Main card', { date: nov(10) }),
      TRAVEL,
      'add',
    )
    const other = side(line('Travel card', usd(5000), 'Cash', { date: nov(10) }), TRAVEL, 'add')
    const lines = [send, receive, other]
    const matched = matchMoneyLover(lines.map(matchLine), [atm], new Set(), new Set([MAIN, TRAVEL]))
    expect(matched.get(other.ref)).toMatchObject({ kind: 'match', transaction_id: atm.id, leg: TRAVEL })
    const sides = lines.map((s) => ({
      ...s,
      match: matched.get(s.ref)!,
      outcome: outcomeOfMatch(matched.get(s.ref)!),
    }))
    expect(run(sides, [atm]).get(receive.ref)).toEqual({
      kind: 'partner_leg',
      transaction_id: atm.id,
      leg: TRAVEL,
      free: false,
    })
  })

  it('MLOVER-07.4 (T4) a receive whose send still waits waits with it, never added alone', () => {
    const waiting: [string, Partial<TransferSide>][] = [
      ['quietly for the statement (M14)', { outcome: 'waits' }],
      [
        'on a row a day away (M3)',
        {
          outcome: 'waits',
          match: { kind: 'proposed', transaction_id: uid(), leg: MAIN, why: 'near_day' },
        },
      ],
      ['while its account is asked', { account: null, mode: null }],
    ]
    for (const [why, over] of waiting) {
      const send = side(line('Main card', eur(-5000), 'Send to Wallet'), MAIN, 'augment', over)
      const receive = side(line('Wallet', eur(5000), 'Received from Main card'), WALLET, 'add')
      const out = run([receive, send])
      expect(out.get(receive.ref), why).toEqual({ kind: 'waits_with_partner', partner: send.ref })
      expect(out.get(send.ref), why).toEqual({ kind: 'alone' })
    }
  })

  it("MLOVER-07.4 (T5) a side whose partner filled in a one-leg row is proposed as that row's other side", () => {
    // Pavel typed the move to the wallet as an expense on Main card.
    const expense = row(nov(9), {
      account_id__from: MAIN,
      amount__from: eur(2500),
      amount__to: eur(2500),
    })
    const send = side(line('Main card', eur(-2500), 'Send to Wallet'), MAIN, 'augment')
    const receive = side(line('Wallet', eur(2500), 'Received from Main card'), WALLET, 'add')
    const matched = matchMoneyLover(
      [send, receive].map(matchLine),
      [expense],
      new Set(),
      new Set([MAIN, WALLET]),
    )
    expect(matched.get(send.ref)).toMatchObject({ kind: 'match', transaction_id: expense.id })
    const sides = [send, receive].map((s) => ({
      ...s,
      match: matched.get(s.ref)!,
      outcome: outcomeOfMatch(matched.get(s.ref)!),
    }))
    const out = run(sides, [expense])
    expect(out.get(receive.ref)).toEqual({ kind: 'other_side', transaction_id: expense.id })
    expect(out.get(send.ref)).toEqual({ kind: 'alone' })

    // An income he typed on Savings, the send on Wallet: the send gives it its from side.
    const income = row(nov(9), {
      account_id__from: null,
      account_id__to: SAVINGS,
      amount__from: eur(3000),
      amount__to: eur(3000),
    })
    const out2 = side(line('Wallet', eur(-3000), 'Send to Savings'), WALLET, 'add')
    const in2 = side(line('Savings', eur(3000), 'Received from Wallet'), SAVINGS, 'augment', {
      match: { kind: 'match', transaction_id: income.id, leg: SAVINGS, how: 'exact' },
      outcome: 'matched',
    })
    expect(run([out2, in2], [income]).get(out2.ref)).toEqual({
      kind: 'other_side',
      transaction_id: income.id,
    })
  })

  it("MLOVER-07.4 (T6) a send whose partner is on an ignored account is an expense in the transfer category's mapped category; unmapped, it waits for one", async () => {
    const send = side(line('Wallet', eur(-2000), 'Send to Old card'), WALLET, 'add')
    const old = side(line('Old card', eur(2000), 'Received from Wallet'), null, 'ignore')
    const out = run([send, old])
    const lone = out.get(send.ref) as Extract<MlTransfer, { kind: 'lone' }>
    expect(lone).toMatchObject({
      kind: 'lone',
      id: importTransactionId([{ id: send.id, line_at: mlLineAt(send.line) }]),
      category: OWN_MOVES,
      input: {
        account_id__from: WALLET,
        account_id__to: null,
        amount__from: eur(2000),
        amount__to: eur(2000),
        categories: [{ category_id: OWN_MOVES, amount__from: eur(2000), amount__to: eur(2000) }],
        description__user: null,
        description__auto: { source: 'MoneyLover', category: MONEY_OUT },
      },
    })
    await assertWritable(lone.input)
    expect(out.get(old.ref)).toEqual({ kind: 'alone' })

    // Its transfer category not answered yet: it waits on the category question.
    const unanswered = run([send, old], [], ctxWith(new Map())).get(send.ref) as Extract<
      MlTransfer,
      { kind: 'lone' }
    >
    expect(unanswered.category).toBeUndefined()
    expect(unanswered.input.categories[0]!.category_id).toBeNull()
    expect(
      unmatchedOutcome(matchLine(send), {
        statementDay: null,
        category: unanswered.category,
        nearOrCandidate: null,
      }),
    ).toEqual({ kind: 'add_waits', why: 'category' })
  })

  it('MLOVER-07.4 (T6) a lone side whose transfer category is answered "No category" waits for a category', () => {
    const send = side(line('Wallet', eur(-2000), 'Send to Old card'), WALLET, 'add')
    const old = side(line('Old card', eur(2000), 'Received from Wallet'), null, 'ignore')
    const noCategory = new Map<string, ShortId | null>([[MONEY_OUT, null]])
    const lone = run([send, old], [], ctxWith(noCategory)).get(send.ref) as Extract<
      MlTransfer,
      { kind: 'lone' }
    >
    expect(lone.kind).toBe('lone')
    expect(lone.category).toBeUndefined()
    // Handed on as the transfers module says, the expense waits; "No category" itself would not.
    expect(
      unmatchedOutcome(matchLine(send), {
        statementDay: null,
        category: lone.category,
        nearOrCandidate: null,
      }),
    ).toEqual({ kind: 'add_waits', why: 'category' })
    expect(
      unmatchedOutcome(matchLine(send), {
        statementDay: null,
        category: null,
        nearOrCandidate: null,
      }),
    ).toEqual({ kind: 'add' })
  })

  it('MLOVER-07.4 (T6) the one-sided "Pocket top-up" in Money out is an expense in its mapped category', async () => {
    const topUp = side(
      oneSided('Wallet', eur(-500), 'Pocket top-up', { date: nov(8) }),
      WALLET,
      'add',
    )
    const out = run([topUp])
    const lone = out.get(topUp.ref) as Extract<MlTransfer, { kind: 'lone' }>
    expect(lone).toMatchObject({
      kind: 'lone',
      category: OWN_MOVES,
      input: {
        account_id__from: WALLET,
        account_id__to: null,
        amount__from: eur(500),
        categories: [{ category_id: OWN_MOVES }],
        description__user: 'Pocket top-up', // a one-sided row writes its note
      },
    })
    await assertWritable(lone.input)
  })

  it('MLOVER-07.4 (T6) a one-sided row in Money in is an income in its mapped category', async () => {
    const found = side(oneSided('Wallet', eur(700), 'Coins from the jar'), WALLET, 'add')
    const lone = run([found]).get(found.ref) as Extract<MlTransfer, { kind: 'lone' }>
    expect(lone).toMatchObject({
      kind: 'lone',
      category: GIFTS,
      input: {
        account_id__from: null,
        account_id__to: WALLET,
        amount__to: eur(700),
        categories: [{ category_id: GIFTS }],
        description__user: 'Coins from the jar',
        description__auto: { source: 'MoneyLover', category: MONEY_IN },
      },
    })
    await assertWritable(lone.input)
  })

  it('MLOVER-07.4 (T7) a fee row beside a send row on Add is a row of its own', () => {
    const fee = side(
      line('Wallet', eur(-50), 'Transfer fee', { ml: { category: 'Fees' } }),
      WALLET,
      'add',
    )
    const send = side(line('Wallet', eur(-1000), 'Send to Kids wallet'), WALLET, 'add')
    const receive = side(line('Kids wallet', eur(1000), 'Received from Wallet'), KIDS, 'add')
    const out = run([fee, send, receive])
    expect(out.get(fee.ref)).toEqual({ kind: 'alone' })
    expect(out.get(send.ref)).toMatchObject({
      kind: 'new_transfer',
      refs: [send.ref, receive.ref],
      input: { amount__from: eur(1000), amount__to: eur(1000) },
    })
  })

  it('MLOVER-07.4 a send with two candidate receives takes the one its note names; the other is a row of its own', () => {
    const send = side(line('Wallet', eur(-1000), 'Send to Kids wallet'), WALLET, 'add')
    const kids = side(line('Kids wallet', eur(1000), 'Received from Wallet'), KIDS, 'add')
    const piggy = side(oneSided('Piggy bank', eur(1000), 'Saved'), asShortId('mlAcctPigg01'), 'add')
    const out = run([send, kids, piggy])
    expect(out.get(send.ref)).toMatchObject({ kind: 'new_transfer', refs: [send.ref, kids.ref] })
    expect(out.get(kids.ref)).toEqual(out.get(send.ref))
    expect(kindOf(out, piggy.ref)).toBe('lone') // its one candidate went to the side named
  })

  it('MLOVER-07.4 a side with several candidate partners and no note telling which waits, never a row of its own', () => {
    // Two one-sided receives of 10.00 € on the day of a one-sided send: nothing tells which.
    const send = side(oneSided('Wallet', eur(-1000), 'Pocket money'), WALLET, 'add')
    const kids = side(oneSided('Kids wallet', eur(1000), 'From mum'), KIDS, 'add')
    const piggy = side(oneSided('Piggy bank', eur(1000), 'Saved'), asShortId('mlAcctPigg01'), 'add')
    const out = run([piggy, send, kids])
    expect(out.get(send.ref)).toEqual({
      kind: 'partner_unclear',
      candidates: [kids.ref, piggy.ref].sort(),
    })
    expect(out.get(kids.ref)).toEqual({ kind: 'partner_unclear', candidates: [send.ref] })
    expect(out.get(piggy.ref)).toEqual({ kind: 'partner_unclear', candidates: [send.ref] })
    // On Augment too: it waits with them, not asked as a row alone.
    const onMain = side(oneSided('Main card', eur(-1000), 'Pocket money'), MAIN, 'augment')
    expect(run([onMain, kids, piggy]).get(onMain.ref)).toMatchObject({ kind: 'partner_unclear' })

    // Only ignored accounts among the candidates: T6, a row of its own.
    const old1 = side(oneSided('Old card', eur(1000), 'In'), null, 'ignore')
    const old2 = side(oneSided('Old savings', eur(1000), 'In'), null, 'ignore')
    expect(kindOf(run([send, old1, old2]), send.ref)).toBe('lone')
  })

  it('MLOVER-07.4 a partner Pavel picked for an unclear side pairs first: the two make one transfer', () => {
    // Wallet −20.00 € "Pocket money", Kids wallet +20.00 € "Received from Wallet", Piggy bank
    // +20.00 € "Saved": unclear until he picks.
    const wallet = side(oneSided('Wallet', eur(-2000), 'Pocket money'), WALLET, 'add')
    const kids = side(line('Kids wallet', eur(2000), 'Received from Wallet'), KIDS, 'add')
    const piggy = side(oneSided('Piggy bank', eur(2000), 'Saved'), asShortId('mlAcctPigg01'), 'add')
    const sides = [wallet, kids, piggy]
    const before = run(sides)
    expect(before.get(wallet.ref)).toEqual({
      kind: 'partner_unclear',
      candidates: [kids.ref, piggy.ref].sort(),
    })
    // One candidate only, but that candidate is unclear: it waits too (never lone).
    expect(before.get(kids.ref)).toEqual({ kind: 'partner_unclear', candidates: [wallet.ref] })

    // He picks Piggy bank on the Wallet line (`MoneyLoverChoice.partner` = Piggy's line id).
    const picked = run(sides, [], ctxWith(MAPPED, new Set(), new Map([[wallet.id, piggy.id]])))
    expect(picked.get(wallet.ref)).toMatchObject({
      kind: 'new_transfer',
      refs: [wallet.ref, piggy.ref],
      input: { account_id__from: WALLET, account_id__to: asShortId('mlAcctPigg01') },
    })
    expect(picked.get(piggy.ref)).toEqual(picked.get(wallet.ref))
    expect(kindOf(picked, kids.ref)).toBe('lone') // its one candidate is taken

    // Written on both lines, it reads the same; written on the Kids line only, it pairs those two.
    const both = new Map([
      [wallet.id, kids.id],
      [kids.id, wallet.id],
    ])
    expect(run(sides, [], ctxWith(MAPPED, new Set(), both)).get(kids.ref)).toMatchObject({
      kind: 'new_transfer',
      refs: [wallet.ref, kids.ref],
    })
    expect(
      run(sides, [], ctxWith(MAPPED, new Set(), new Map([[kids.id, wallet.id]]))).get(wallet.ref),
    ).toMatchObject({ kind: 'new_transfer', refs: [wallet.ref, kids.ref] })

    // With the send on an Augment account, the pick makes the pair: both wait with the route's offers.
    const main = side(oneSided('Main card', eur(-2000), 'To the kids'), MAIN, 'augment')
    const onAugment = run([main, kids, piggy], [], ctxWith(MAPPED, new Set(), new Map([[main.id, kids.id]])))
    expect(onAugment.get(main.ref)).toMatchObject({ kind: 'route_offers', partner: kids.ref })
    expect(onAugment.get(kids.ref)).toMatchObject({ kind: 'route_offers', partner: main.ref })

    // A pick that no longer holds is not followed: the other line picked a third one (whichever
    // line comes first), the other is no candidate any more, or one of them matched a row since.
    const crossed = new Map([
      [kids.id, wallet.id],
      [wallet.id, piggy.id],
    ])
    for (const [k, w, p] of [
      ['ml:a', 'ml:b', 'ml:c'],
      ['ml:c', 'ml:b', 'ml:a'],
    ]) {
      const order = [
        { ...kids, ref: k! },
        { ...wallet, ref: w! },
        { ...piggy, ref: p! },
      ]
      expect(run(order, [], ctxWith(MAPPED, new Set(), crossed)).get(w!)).toMatchObject({
        kind: 'new_transfer',
        refs: [w, p],
      })
    }
    const income = row(DAY, {
      account_id__from: null,
      account_id__to: KIDS,
      amount__from: eur(2000),
      amount__to: eur(2000),
    })
    const kidsMatched = {
      ...kids,
      match: { kind: 'match', transaction_id: income.id, leg: KIDS, how: 'exact' } as MlMatch,
      outcome: 'matched' as const,
    }
    const sinceMatched = run([wallet, kidsMatched, piggy], [income], ctxWith(MAPPED, new Set(), both))
    expect(kindOf(sinceMatched, wallet.ref)).toBe('partner_unclear')
    const otherDay = side(oneSided('Kids wallet', eur(2000), 'Late', { date: nov(10) }), KIDS, 'add')
    const stale = run([wallet, otherDay, kids, piggy], [], ctxWith(MAPPED, new Set(), new Map([[wallet.id, otherDay.id]])))
    expect(kindOf(stale, wallet.ref)).toBe('partner_unclear')
  })

  it('MLOVER-07.4 a 20.00 € ATM and 20.00 € of pocket money the same day: each pair stays a transfer', () => {
    // The ATM's two sides matched its two legs; the pocket money's two sides are on Add accounts.
    // No note names an account, so only the ATM's match tells the pairs apart.
    const atm = move(nov(9), MAIN, WALLET, 2000)
    const mainSend = side(oneSided('Main card', eur(-2000), 'ATM'), MAIN, 'augment')
    const walletReceive = side(oneSided('Wallet', eur(2000), 'Cash'), WALLET, 'add')
    const walletSend = side(oneSided('Wallet', eur(-2000), 'Pocket money'), WALLET, 'add')
    const kidsReceive = side(oneSided('Kids wallet', eur(2000), 'From dad'), KIDS, 'add')
    const lines = [mainSend, walletReceive, walletSend, kidsReceive]
    const matched = matchMoneyLover(lines.map(matchLine), [atm], new Set(), new Set([MAIN, WALLET, KIDS]))
    expect(matched.get(mainSend.ref)).toMatchObject({ kind: 'match', leg: MAIN })
    expect(matched.get(walletReceive.ref)).toMatchObject({ kind: 'match', leg: WALLET })
    const sides = lines.map((s) => ({
      ...s,
      match: matched.get(s.ref)!,
      outcome: outcomeOfMatch(matched.get(s.ref)!),
    }))
    const out = run(sides, [atm])
    expect(out.get(mainSend.ref)).toEqual({ kind: 'alone' })
    expect(out.get(walletReceive.ref)).toEqual({ kind: 'alone' })
    expect(out.get(walletSend.ref)).toMatchObject({
      kind: 'new_transfer',
      refs: [walletSend.ref, kidsReceive.ref],
      input: { account_id__from: WALLET, account_id__to: KIDS, amount__from: eur(2000) },
    })
    expect(out.get(kidsReceive.ref)).toEqual(out.get(walletSend.ref))

    // A bank transfer of the same amount, matched on both sides, leaves the pair alone too.
    const toSavings = move(nov(9), MAIN, SAVINGS, 2000)
    const toSave = side(oneSided('Main card', eur(-2000), 'To savings'), MAIN, 'augment', {
      match: { kind: 'match', transaction_id: toSavings.id, leg: MAIN, how: 'exact' },
      outcome: 'matched',
    })
    const atSave = side(oneSided('Savings', eur(2000), 'From the card'), SAVINGS, 'augment', {
      match: { kind: 'match', transaction_id: toSavings.id, leg: SAVINGS, how: 'exact' },
      outcome: 'matched',
    })
    const out2 = run([toSave, atSave, walletSend, kidsReceive], [toSavings])
    expect(kindOf(out2, walletSend.ref)).toBe('new_transfer')
  })

  it('MLOVER-07.4 only transfer rows pair: a plain income or an adjustment of the same amount is no partner', () => {
    const send = side(line('Wallet', eur(-1000), 'Send to Kids wallet'), WALLET, 'add')
    const pocketMoney = side(line('Kids wallet', eur(1000), 'Pocket money'), KIDS, 'add') // Groceries, no transfer
    const adjusted = side(oneSided('Kids wallet', eur(1000), 'Adjust Balance', {}), KIDS, 'add')
    adjusted.line.ml!.adjustment = true
    const out = run([send, pocketMoney, adjusted])
    expect(kindOf(out, send.ref)).toBe('lone')
    expect(out.get(pocketMoney.ref)).toEqual({ kind: 'alone' })
    expect(out.get(adjusted.ref)).toEqual({ kind: 'alone' })
  })

  it('MLOVER-07.4 a side that matched, waits on its own, or is on an ignored or asked account is left as any row', () => {
    const receive = side(line('Kids wallet', eur(1000), 'Received from Wallet'), KIDS, 'add')
    const own: Partial<TransferSide>[] = [
      {
        outcome: 'matched',
        match: { kind: 'match', transaction_id: uid(), leg: WALLET, how: 'exact' },
      },
      { outcome: 'waits', match: { kind: 'near', transaction_id: uid() } },
      { account: null, mode: 'ignore' },
      { account: null, mode: null },
    ]
    for (const over of own) {
      const send = side(line('Wallet', eur(-1000), 'Send to Kids wallet'), WALLET, 'add', over)
      expect(run([send, receive]).get(send.ref)).toEqual({ kind: 'alone' })
    }
    // An Augment side with no partner is asked (M15), never made a row here.
    const lonely = side(line('Main card', eur(-1000), 'Send to Somewhere'), MAIN, 'augment')
    expect(run([lonely]).get(lonely.ref)).toEqual({ kind: 'alone' })
  })

  it('MLOVER-07.4 gives the same outcomes whatever the order of the lines', () => {
    const atm = move(nov(9), MAIN, WALLET, 5000)
    const sides = [
      side(line('Wallet', eur(-1500), 'Send to Kids wallet'), WALLET, 'add'),
      side(line('Kids wallet', eur(1500), 'Received from Wallet'), KIDS, 'add'),
      side(line('Wallet', eur(-2000), 'Send to Old card'), WALLET, 'add'),
      side(line('Old card', eur(2000), 'Received from Wallet'), null, 'ignore'),
      side(line('Main card', eur(-4000), 'Send to Wallet'), MAIN, 'augment'),
      side(line('Wallet', eur(4000), 'Received from Main card'), WALLET, 'add'),
      side(line('Wallet', eur(-50), 'Transfer fee', { ml: { category: 'Fees' } }), WALLET, 'add'),
      side(line('Wallet', eur(-1000), 'Send to Piggy bank'), WALLET, 'add'),
      side(oneSided('Piggy bank', eur(1000), 'Saved'), asShortId('mlAcctPigg01'), 'add'),
      side(oneSided('Travel card', eur(1000), 'Saved too'), TRAVEL, 'add'),
      // twins, and three one-sided rows that cannot tell their partner
      ...[1, 2].map((occurrence) =>
        side(line('Wallet', eur(-500), 'Send to Kids wallet'), WALLET, 'add', { occurrence }),
      ),
      ...[1, 2].map((occurrence) =>
        side(line('Kids wallet', eur(500), 'Received from Wallet'), KIDS, 'add', { occurrence }),
      ),
      side(oneSided('Wallet', eur(-700), 'Pocket money'), WALLET, 'add'),
      side(oneSided('Kids wallet', eur(700), 'From mum'), KIDS, 'add'),
      side(oneSided('Piggy bank', eur(700), 'Saved'), asShortId('mlAcctPigg01'), 'add'),
    ]
    const asText = (out: Map<string, MlTransfer>) =>
      JSON.stringify([...out.entries()].sort(([a], [b]) => (a < b ? -1 : 1)))
    const expected = asText(run(sides, [atm]))
    const random = seededRandom(1207)
    const orders = distinctCases()
    for (let i = 0; i < 40; i++) {
      const shuffled = random.shuffle(sides)
      orders.add(shuffled.map((s) => s.ref).join(','))
      expect(asText(run(shuffled, [atm]))).toBe(expected)
    }
    expect(orders.count).toBeGreaterThanOrEqual(30)
  })

  it('MLOVER-07.4 (T2) a fee beside a send in another currency is a row of its own; equal numbers in two currencies are no pair without the names', async () => {
    const fee = side(
      line('Wallet', eur(-50), 'Transfer fee', { ml: { category: 'Fees' } }),
      WALLET,
      'add',
    )
    const send = side(line('Wallet', eur(-1000), 'Send to Travel card'), WALLET, 'add')
    const receive = side(line('Travel card', usd(1100), 'Received from Wallet'), TRAVEL, 'add')
    const out = run([fee, send, receive])
    expect(out.get(fee.ref)).toEqual({ kind: 'alone' })
    expect(out.get(send.ref)).toMatchObject({
      kind: 'new_transfer',
      input: { amount__to: usd(1100) },
    })
    await assertWritable((out.get(send.ref) as { input: TransactionCreateInput }).input)

    // 10.00 EUR out and 10.00 USD in: equal numbers, but two currencies need the names.
    const a = side(oneSided('Wallet', eur(-1000), 'Out'), WALLET, 'add')
    const b = side(oneSided('Travel card', usd(1000), 'In'), TRAVEL, 'add')
    const unnamed = run([a, b])
    expect(kindOf(unnamed, a.ref)).toBe('lone')
    expect(kindOf(unnamed, b.ref)).toBe('lone')

    // Notes that name each other do not pair two amounts in one currency that differ.
    const c = side(line('Wallet', eur(-1000), 'Send to Kids wallet'), WALLET, 'add')
    const d = side(line('Kids wallet', eur(1100), 'Received from Wallet'), KIDS, 'add')
    const differ = run([c, d])
    expect(kindOf(differ, c.ref)).toBe('lone')
    expect(kindOf(differ, d.ref)).toBe('lone')
  })

  it('MLOVER-07.4 twin transfers on one day, the same amount between the same accounts, pair one to one by occurrence', async () => {
    // Twin pocket money: 2 × Wallet → Kids wallet 5.00 € on one day.
    const sends = [1, 2].map((occurrence) =>
      side(line('Wallet', eur(-500), 'Send to Kids wallet'), WALLET, 'add', { occurrence }),
    )
    const receives = [2, 1].map((occurrence) =>
      side(line('Kids wallet', eur(500), 'Received from Wallet'), KIDS, 'add', { occurrence }),
    )
    const out = run([receives[0]!, sends[1]!, sends[0]!, receives[1]!])
    // The first send with the first receive, the second with the second.
    expect(out.get(sends[0]!.ref)).toMatchObject({
      kind: 'new_transfer',
      refs: [sends[0]!.ref, receives[1]!.ref],
    })
    expect(out.get(sends[1]!.ref)).toMatchObject({
      kind: 'new_transfer',
      refs: [sends[1]!.ref, receives[0]!.ref],
    })
    for (const s of [...sends, ...receives]) {
      await assertWritable((out.get(s.ref) as { input: TransactionCreateInput }).input)
    }
    // Two transfers with ids of their own.
    const ids = [...sends, ...receives].map((s) => (out.get(s.ref) as { id: UUID }).id)
    expect(new Set(ids).size).toBe(2)

    // Twins on Augment pair the same way, each pair waiting with its route's offers.
    const augSends = [1, 2].map((occurrence) =>
      side(line('Main card', eur(-500), 'Send to Savings'), MAIN, 'augment', { occurrence }),
    )
    const augReceives = [1, 2].map((occurrence) =>
      side(line('Savings', eur(500), 'Received from Main card'), SAVINGS, 'augment', { occurrence }),
    )
    const aug = run([...augReceives, ...augSends])
    augSends.forEach((s, i) =>
      expect(aug.get(s.ref)).toMatchObject({ kind: 'route_offers', partner: augReceives[i]!.ref }),
    )

    // Not twins: of the two sends, one waits on a row of its own, so they are not interchangeable.
    const waiting = side(line('Wallet', eur(-500), 'Send to Kids wallet'), WALLET, 'add', {
      occurrence: 2,
      outcome: 'waits',
      match: { kind: 'proposed', transaction_id: uid(), leg: WALLET, why: 'near_day' },
    })
    const mixed = run([sends[0]!, waiting, ...receives])
    expect(mixed.get(sends[0]!.ref)).toEqual({
      kind: 'partner_unclear',
      candidates: receives.map((r) => r.ref).sort(),
    })
    expect(mixed.get(receives[0]!.ref)).toMatchObject({ kind: 'partner_unclear' })

    // Twins that differ by an amount pair one to one.
    const s1 = side(line('Wallet', eur(-1000), 'Send to Kids wallet'), WALLET, 'add')
    const s2 = side(line('Wallet', eur(-1200), 'Send to Kids wallet'), WALLET, 'add')
    const r1 = side(line('Kids wallet', eur(1200), 'Received from Wallet'), KIDS, 'add')
    const r2 = side(line('Kids wallet', eur(1000), 'Received from Wallet'), KIDS, 'add')
    const distinct = run([s1, s2, r1, r2])
    expect(distinct.get(s1.ref)).toMatchObject({ kind: 'new_transfer', refs: [s1.ref, r2.ref] })
    expect(distinct.get(s2.ref)).toMatchObject({ kind: 'new_transfer', refs: [s2.ref, r1.ref] })
    expect((distinct.get(s1.ref) as { id: UUID }).id).not.toBe(
      (distinct.get(s2.ref) as { id: UUID }).id,
    )
  })

  it('MLOVER-07.6 a chain Wallet to Savings to Kids wallet: the middle account on Augment gets route offers, the ends their own pairs', async () => {
    // Different amounts (a fee was taken on the way), so each leg has one candidate.
    const out1 = side(line('Wallet', eur(-5000), 'Send to Savings'), WALLET, 'add')
    const in1 = side(line('Savings', eur(5000), 'Received from Wallet'), SAVINGS, 'augment')
    const out2 = side(line('Savings', eur(-4900), 'Send to Kids wallet'), SAVINGS, 'augment')
    const in2 = side(line('Kids wallet', eur(4900), 'Received from Savings'), KIDS, 'add')
    const first = move(nov(9), WALLET, SAVINGS, 5000)
    const out = run([out1, in1, out2, in2], [first])
    expect(out.get(out1.ref)).toMatchObject({
      kind: 'route_offers',
      partner: in1.ref,
      transaction_ids: [first.id],
    })
    expect(out.get(in1.ref)).toMatchObject({
      kind: 'route_offers',
      partner: out1.ref,
      transaction_ids: [first.id],
    })
    expect(out.get(out2.ref)).toMatchObject({
      kind: 'route_offers',
      partner: in2.ref,
      transaction_ids: [],
    })
    expect(out.get(in2.ref)).toMatchObject({
      kind: 'route_offers',
      partner: out2.ref,
      transaction_ids: [],
    })
    for (const s of [out1, out2]) {
      await assertWritable(
        (out.get(s.ref) as Extract<MlTransfer, { kind: 'route_offers' }>).transfer.input,
      )
    }

    // The same amount all the way: a send has two candidate receives and the Kids receive two
    // candidate sends, but each note names one, so the pairs are as MoneyLover wrote them.
    const a = side(line('Wallet', eur(-5000), 'Send to Savings'), WALLET, 'add')
    const b = side(line('Savings', eur(5000), 'Received from Wallet'), SAVINGS, 'augment')
    const c = side(line('Savings', eur(-5000), 'Send to Kids wallet'), SAVINGS, 'augment')
    const d = side(line('Kids wallet', eur(5000), 'Received from Savings'), KIDS, 'add')
    const same = run([a, b, c, d])
    expect(same.get(a.ref)).toMatchObject({ kind: 'route_offers', partner: b.ref })
    expect(same.get(b.ref)).toMatchObject({ kind: 'route_offers', partner: a.ref })
    expect(same.get(c.ref)).toMatchObject({ kind: 'route_offers', partner: d.ref })
    expect(same.get(d.ref)).toMatchObject({ kind: 'route_offers', partner: c.ref })
  })

  it('MLOVER-07.4 a pair where both Add sides have a new MoneyLover account answered makes one transfer, whichever side is listed first', async () => {
    const send = side(line('Wallet', eur(-2500), 'Send to Kids wallet'), WALLET, 'add')
    const receive = side(line('Kids wallet', eur(2500), 'Received from Wallet'), KIDS, 'add')
    for (const order of [
      [send, receive],
      [receive, send],
    ]) {
      const out = run(order)
      const made = out.get(send.ref)
      expect(made).toMatchObject({ kind: 'new_transfer', refs: [send.ref, receive.ref] })
      expect(out.get(receive.ref)).toEqual(made) // one transfer, not two
      expect((made as { id: UUID }).id).toBe(
        importTransactionId(
          [
            { id: send.id, line_at: mlLineAt(send.line) },
            { id: receive.id, line_at: mlLineAt(receive.line) },
          ].sort((x, y) => (x.id < y.id ? -1 : 1)),
        ),
      )
      await assertWritable((made as { input: TransactionCreateInput }).input)
    }
  })

  it('MLOVER-07.4 a side on an asked account holds its partner back; an ignored one is no partner at all', () => {
    // The partner is on an account still asked: the Add side waits with it, in two currencies too.
    const send = side(line('Wallet', eur(-1000), 'Send to Travel card'), WALLET, 'add')
    const asked = side(line('Travel card', usd(1100), 'Received from Wallet'), null, null)
    const waiting = run([send, asked])
    expect(waiting.get(send.ref)).toEqual({ kind: 'waits_with_partner', partner: asked.ref })
    expect(waiting.get(asked.ref)).toEqual({ kind: 'alone' })

    // Ignored: the same pair is an expense of its own.
    const ignored = side(line('Travel card', usd(1100), 'Received from Wallet'), null, 'ignore')
    expect(kindOf(run([send, ignored]), send.ref)).toBe('lone')
    expect(run([send, ignored]).get(ignored.ref)).toEqual({ kind: 'alone' })
  })
})
