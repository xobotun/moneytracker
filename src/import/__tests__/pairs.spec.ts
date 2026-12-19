import { describe, it, expect } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { ImportLine, ImportRule, Transaction } from '@/db/types'
import { distinctCases, seededRandom } from '@/test-utils/seededRandom'
import { DEFAULT_TOLERANCES, tolerancesFor } from '../tolerances'
import { identifierIn, loneLegFor, pairTransfers, type LoneLeg, type PairLine } from '../pairs'

const PERSONAL = asShortId('personal0001')
const JOINT = asShortId('joint0000001')
const POCKET = asShortId('pocket000001')
const POCKET2 = asShortId('pocket000002')
const IDBANK = asShortId('idbank000001')
const FILE_A = asUuid('00000000-0000-4000-8000-00000000000a')
const FILE_B = asUuid('00000000-0000-4000-8000-00000000000b')

const money = (cents: number, currency = 'EUR', scale = 2): MoneyAmount =>
  moneyAmount(cents, scale, currency)

function pl(over: Partial<PairLine> & { ref: string }): PairLine {
  const at = over.at ?? new Date('2026-01-02T10:00:00Z')
  return {
    file_id: FILE_A,
    source: 'revolut-csv',
    day: at.toISOString().slice(0, 10),
    account_id: PERSONAL,
    product: 'Current',
    at,
    timed: true,
    amount: money(-5000),
    kind: 'transfer',
    text: 'Transfer',
    iban: null,
    id: `line-${over.ref}`,
    pocket: null,
    ...over,
  }
}

/** A move in Holiday's savings statement: a date only, the pocket's own account. */
function savingsMove(over: Partial<PairLine> & { ref: string }): PairLine {
  return pl({
    file_id: FILE_B,
    source: 'revolut-savings-pdf',
    account_id: POCKET,
    product: 'Deposit',
    at: new Date('2026-01-02T00:00:00Z'),
    day: '2026-01-02',
    timed: false,
    amount: money(-5000),
    text: "Withdrawal from 'Holiday'",
    pocket: 'Holiday',
    ...over,
  })
}

function rule(identifier: string, accountId: typeof IDBANK): ImportRule {
  return {
    id: asUuid('00000000-0000-4000-8000-0000000000f1'),
    source: null,
    account_id: null,
    pattern: { type: 'identifier', identifier },
    outcome: { account_id: accountId },
    created_at_utc: new Date(0),
    updated_at_utc: new Date(0),
    deleted_at_utc: null,
  }
}

const noRate = () => null
const tols = tolerancesFor

describe('pairTransfers', () => {
  it('pairs a pocket move', () => {
    const lines = [
      pl({
        ref: 'a',
        account_id: POCKET,
        product: 'Deposit',
        amount: money(-1000),
        text: 'To EUR Holiday',
      }),
      pl({ ref: 'b', account_id: PERSONAL, amount: money(1000), text: 'From EUR Holiday' }),
    ]
    expect(pairTransfers(lines, [], noRate, tols)).toEqual([
      { out: 'a', in: 'b', evidence: 'same_second' },
    ])
  })

  it('pairs the pocket legs of a payment from a pocket and leaves the payment', () => {
    const lines = [
      pl({
        ref: 'pay',
        account_id: PERSONAL,
        amount: money(-2500),
        kind: 'card_payment',
        text: 'Lidl',
      }),
      pl({
        ref: 'p1',
        account_id: POCKET,
        product: 'Deposit',
        amount: money(-2500),
        text: 'To EUR Food',
      }),
      pl({ ref: 'c1', account_id: PERSONAL, amount: money(2500), text: 'From EUR Food' }),
    ]
    const pairs = pairTransfers(lines, [], noRate, tols)
    expect(pairs).toEqual([{ out: 'p1', in: 'c1', evidence: 'same_second' }])
  })

  it('gives the same pairs whatever the order of the lines', () => {
    const lines = [
      pl({
        ref: 'out',
        account_id: POCKET,
        product: 'Deposit',
        amount: money(-700),
        text: 'To EUR Holiday',
      }),
      pl({
        ref: 'a-pocket',
        account_id: POCKET2,
        product: 'Deposit',
        amount: money(700),
        text: 'From EUR Holiday',
      }),
      pl({ ref: 'z-current', account_id: PERSONAL, amount: money(700), text: 'From EUR Holiday' }),
    ]
    const want = [{ out: 'out', in: 'z-current', evidence: 'same_second' }]
    expect(pairTransfers(lines, [], noRate, tols)).toEqual(want)
    expect(pairTransfers([...lines].reverse(), [], noRate, tols)).toEqual(want)
  })

  it('prefers a Current leg on either side', () => {
    const lines = [
      pl({ ref: 'current-out', account_id: PERSONAL, amount: money(-700), text: 'To EUR Holiday' }),
      pl({
        ref: 'pocket-in',
        account_id: POCKET,
        product: 'Deposit',
        amount: money(700),
        text: 'From EUR Holiday',
      }),
      pl({
        ref: 'joint-in',
        account_id: JOINT,
        product: 'Deposit',
        amount: money(700),
        text: 'From EUR Holiday',
      }),
    ]
    const r = (x: PairLine[]) => pairTransfers(x, [], noRate, tols).length
    expect(r(lines)).toBe(1)
  })

  it('does not pair a line that is not a transfer', () => {
    const lines = [
      pl({ ref: 'a', account_id: PERSONAL, amount: money(-900) }),
      pl({ ref: 'b', account_id: JOINT, amount: money(900), kind: 'card_refund' }),
    ]
    expect(pairTransfers(lines, [], noRate, tols)).toEqual([])
  })

  it('pairs the personal and the joint account across files', () => {
    const lines = [
      pl({ ref: 'x', file_id: FILE_A, account_id: PERSONAL, amount: money(-5000) }),
      pl({ ref: 'y', file_id: FILE_B, account_id: JOINT, amount: money(5000) }),
    ]
    expect(pairTransfers(lines, [], noRate, tols)).toEqual([
      { out: 'x', in: 'y', evidence: 'same_second' },
    ])
  })

  it('pairs within the file before across files at one second', () => {
    const lines = [
      pl({
        ref: 'pocket-out',
        file_id: FILE_A,
        account_id: POCKET,
        product: 'Deposit',
        amount: money(-5000),
        text: 'To EUR Holiday',
      }),
      pl({
        ref: 'own-in',
        file_id: FILE_A,
        account_id: PERSONAL,
        amount: money(5000),
        text: 'From EUR Holiday',
      }),
      pl({
        ref: 'joint-in',
        file_id: FILE_B,
        account_id: JOINT,
        amount: money(5000),
        text: 'From EUR Holiday',
      }),
    ]
    expect(pairTransfers(lines, [], noRate, tols)).toEqual([
      { out: 'pocket-out', in: 'own-in', evidence: 'same_second' },
    ])
  })

  it('prefers a Current leg to a pocket leg', () => {
    const lines = [
      pl({
        ref: 'out',
        account_id: POCKET,
        product: 'Deposit',
        amount: money(-700),
        text: 'To EUR Holiday',
      }),
      pl({
        ref: 'other-pocket',
        account_id: POCKET2,
        product: 'Deposit',
        amount: money(700),
        text: 'From EUR Holiday',
      }),
      pl({ ref: 'current', account_id: PERSONAL, amount: money(700), text: 'From EUR Holiday' }),
    ]
    expect(pairTransfers(lines, [], noRate, tols)[0]).toEqual({
      out: 'out',
      in: 'current',
      evidence: 'same_second',
    })
  })

  it('does not pair different seconds, equal signs or one account', () => {
    const base = pl({ ref: 'a', amount: money(-5000) })
    expect(
      pairTransfers(
        [
          base,
          pl({
            ref: 'b',
            account_id: JOINT,
            amount: money(5000),
            at: new Date('2026-01-02T10:00:01Z'),
          }),
        ],
        [],
        noRate,
        tols,
      ),
    ).toEqual([])
    expect(
      pairTransfers(
        [base, pl({ ref: 'b', account_id: JOINT, amount: money(-5000) })],
        [],
        noRate,
        tols,
      ),
    ).toEqual([])
    expect(
      pairTransfers(
        [base, pl({ ref: 'b', account_id: PERSONAL, amount: money(5000) })],
        [],
        noRate,
        tols,
      ),
    ).toEqual([])
  })

  it('finds a masked card in the text', () => {
    const rules = [rule('****5678', IDBANK)]
    expect(identifierIn('Transfer to ****5678', null, rules)).toEqual({
      account_id: IDBANK,
      rule_id: rules[0]!.id,
    })
    expect(identifierIn('Transfer to *5678', null, rules)?.account_id).toBe(IDBANK)
    expect(identifierIn('Transfer to ****5679', null, rules)).toBeNull()
    const iban = [rule('DE89 3704 0044 0532 0130 00', IDBANK)]
    expect(identifierIn('Payment', 'de89370400440532013000', iban)?.account_id).toBe(IDBANK)
    expect(identifierIn('to DE89 3704 0044 0532 0130 00 thanks', null, iban)?.account_id).toBe(
      IDBANK,
    )
    expect(identifierIn('to DE893704004405320130001 thanks', null, iban)).toBeNull()
    expect(identifierIn('nothing', null, rules)).toBeNull()
  })

  it('ignores a rule that is not an IBAN or a masked card, so a short one cannot match inside a reference', () => {
    const short = [rule('AM00 1234', IDBANK)]
    expect(identifierIn('Ref AM001234 for 12.34', 'AM001234', short)).toBeNull()
    expect(identifierIn('Ref 123456', null, [rule('123456', IDBANK)])).toBeNull()
  })

  it('returns no account when rules of two accounts match', () => {
    const two = [rule('****5678', IDBANK), rule('*5678', JOINT)]
    expect(identifierIn('Transfer to ****5678', null, two)).toBeNull()
    const same = [rule('****5678', IDBANK), rule('*5678', IDBANK)]
    expect(identifierIn('Transfer to ****5678', null, same)?.account_id).toBe(IDBANK)
  })

  const revolut = pl({
    ref: 'rev',
    account_id: PERSONAL,
    at: new Date('2026-11-12T09:00:00Z'),
    amount: money(-20000),
    text: 'Transfer to ****5678',
  })
  const idbank = pl({
    ref: 'idb',
    file_id: FILE_B,
    account_id: IDBANK,
    at: new Date('2026-11-13T00:00:00Z'),
    timed: false,
    amount: money(7760000, 'AMD'),
    kind: 'other',
    text: 'Incoming',
  })
  const rateOn = (_day: string, from: string, to: string) =>
    from === 'EUR' && to === 'AMD' ? 390 : null

  it('pairs on evidence across banks', () => {
    expect(pairTransfers([revolut, idbank], [rule('****5678', IDBANK)], rateOn, tols)).toEqual([
      { out: 'rev', in: 'idb', evidence: 'identifier' },
    ])
  })

  it('no evidence, no automatic pair across banks', () => {
    expect(pairTransfers([revolut, idbank], [], rateOn, tols)).toEqual([])
    expect(pairTransfers([revolut, idbank], [rule('****1111', IDBANK)], rateOn, tols)).toEqual([])
  })

  it('counts the days of an evidence pair at the bank place, not in UTC', () => {
    const rules = [rule('****5678', IDBANK)]
    const out = (day: string) =>
      ({ ...revolut, timed: false, at: new Date(`${day}T00:00:00Z`), day }) as PairLine
    // Almaty 02:00 on 19 Nov is 21:00Z on 18 Nov: 6 local days after 13 Nov (5 in UTC).
    const late = { ...idbank, timed: true, at: new Date('2026-11-18T21:00:00Z'), day: '2026-11-19' }
    expect(pairTransfers([out('2026-11-13'), late], rules, rateOn, tols)).toEqual([])
    // Yerevan 01:00 on 13 Nov is 21:00Z on 12 Nov: 5 local days before 18 Nov (6 in UTC).
    const early = {
      ...idbank,
      timed: true,
      at: new Date('2026-11-12T21:00:00Z'),
      day: '2026-11-13',
    }
    expect(pairTransfers([out('2026-11-18'), early], rules, rateOn, tols)).toEqual([
      { out: 'rev', in: 'idb', evidence: 'identifier' },
    ])
  })

  it('does not pair on evidence when the amounts or days are off', () => {
    const rules = [rule('****5678', IDBANK)]
    const far = { ...idbank, at: new Date('2026-11-20T00:00:00Z'), day: '2026-11-20' }
    expect(pairTransfers([revolut, far], rules, rateOn, tols)).toEqual([])
    const off = { ...idbank, amount: money(7000000, 'AMD') }
    expect(pairTransfers([revolut, off], rules, rateOn, tols)).toEqual([])
    expect(pairTransfers([revolut, idbank], rules, noRate, tols)).toEqual([])
  })
})

function leg(over: {
  from?: typeof PERSONAL | null
  to?: typeof PERSONAL | null
  amount?: MoneyAmount
  at?: string
  source?: string
  deleted?: boolean
}): LoneLeg {
  const amount = over.amount ?? money(5000)
  const tid = asUuid('00000000-0000-4000-8000-0000000000a1')
  const transaction = {
    id: tid,
    account_id__from: over.from === undefined ? PERSONAL : over.from,
    account_id__to: over.to === undefined ? null : over.to,
    amount__from: amount,
    amount__to: amount,
    transaction_at: {
      local: `${(over.at ?? '2026-01-02T10:00:00Z').slice(0, 10)}T10:00:00.000+00:00`,
      zone: 'UTC',
    },
    deleted_at_utc: over.deleted ? new Date(0) : null,
  } as unknown as Transaction
  const line = {
    id: asUuid('00000000-0000-4000-8000-0000000000b1'),
    transaction_id: tid,
    source: over.source ?? 'revolut-csv',
    line_at_utc: new Date(over.at ?? '2026-01-02T10:00:00Z'),
    deleted_at_utc: null,
  } as unknown as ImportLine
  return { transaction, line }
}

describe('pairTransfers: a pocket whose moves the account statement lists only as Current transfers', () => {
  it('MATCH-08.6 pairs a savings statement move with the Current transfer line of its day and opposite amount that names the pocket', () => {
    const lines = [
      savingsMove({ ref: 's-out' }),
      pl({ ref: 'c-in', amount: money(5000), text: 'From Holiday', at: new Date('2026-01-02T16:40:12Z') }),
      savingsMove({ ref: 's-in', amount: money(12000), text: "Deposit to 'Holiday'", day: '2026-01-05', at: new Date('2026-01-05T00:00:00Z') }),
      // An older export writes the currency before the pocket's name.
      pl({ ref: 'c-out', amount: money(-12000), text: 'To EUR Holiday', at: new Date('2026-01-05T08:01:00Z') }),
    ]
    expect(pairTransfers(lines, [], noRate, tols)).toEqual([
      { out: 'c-out', in: 's-in', evidence: 'pocket_name' },
      { out: 's-out', in: 'c-in', evidence: 'pocket_name' },
    ])
  })

  it('MATCH-08.6 pairs an account PDF row read as a top-up, and a pocket whose name starts like a currency code', () => {
    const lines = [
      savingsMove({ ref: 's', pocket: 'New car', text: "Withdrawal from 'New car'" }),
      pl({
        ref: 'p',
        source: 'revolut-pdf',
        kind: 'top_up',
        timed: false,
        at: new Date('2026-01-02T00:00:00Z'),
        amount: money(5000),
        text: 'From New car',
      }),
    ]
    expect(pairTransfers(lines, [], noRate, tols)).toEqual([
      { out: 's', in: 'p', evidence: 'pocket_name' },
    ])
  })

  it("MATCH-08.6 never pairs by day and amount without the pocket's name, on another day, against the direction word, or an interest line", () => {
    const current = (over: Partial<PairLine>) =>
      pl({ ref: 'c', amount: money(5000), text: 'From Holiday', at: new Date('2026-01-02T16:40:12Z'), ...over })
    const none = (lines: PairLine[]) => expect(pairTransfers(lines, [], noRate, tols)).toEqual([])
    none([savingsMove({ ref: 's' }), current({ text: 'From Anna Example' })])
    none([savingsMove({ ref: 's' }), current({ text: 'From Holiday fund' })])
    none([savingsMove({ ref: 's' }), current({ text: 'From USD Holiday' })])
    none([savingsMove({ ref: 's' }), current({ at: new Date('2026-01-03T09:00:00Z') })])
    none([savingsMove({ ref: 's' }), current({ text: 'To Holiday' })])
    none([savingsMove({ ref: 's' }), current({ amount: money(5001) })])
    none([savingsMove({ ref: 's' }), current({ amount: money(-5000), text: 'To Holiday' })])
    none([savingsMove({ ref: 's' }), current({ product: 'Deposit' })])
    none([savingsMove({ ref: 's' }), current({ kind: 'card_refund' })])
    none([savingsMove({ ref: 's' }), current({ account_id: POCKET })])
    none([savingsMove({ ref: 's', kind: 'interest', amount: money(-5000) }), current({})])
    // A CSV's own Deposit line is no savings statement line: only the same second pairs it.
    none([savingsMove({ ref: 's', source: 'revolut-csv' }), current({})])
  })

  it('MATCH-08.6 an export that lists the move as a Deposit line and a Current line too still gives one transfer', () => {
    const at = new Date('2026-01-02T16:40:12Z')
    const lines = [
      pl({ ref: 'deposit', account_id: POCKET, product: 'Deposit', amount: money(-5000), text: 'To EUR Holiday', at, pocket: 'Holiday' }),
      pl({ ref: 'current', amount: money(5000), text: 'From EUR Holiday', at }),
      // The savings statement's line of the same move, were it not shown as the Deposit line's.
      savingsMove({ ref: 'savings' }),
    ]
    expect(pairTransfers(lines, [], noRate, tols)).toEqual([
      { out: 'deposit', in: 'current', evidence: 'same_second' },
    ])
  })

  it('MATCH-08.7 two moves of one day and amount pair the same way whatever the order of the lines and the ids of their files', () => {
    // The line ids are what every device computes alike; the refs carry the staged file's id.
    const build = (savingsFile: string, currentFile: string): PairLine[] => [
      savingsMove({ ref: `${savingsFile}:0`, id: 'line-s2' }),
      savingsMove({ ref: `${savingsFile}:1`, id: 'line-s1' }),
      pl({ ref: `${currentFile}:7`, id: 'line-c-late', amount: money(5000), text: 'From Holiday', at: new Date('2026-01-02T18:00:00Z') }),
      pl({ ref: `${currentFile}:3`, id: 'line-c-early', amount: money(5000), text: 'From Holiday', at: new Date('2026-01-02T09:00:00Z') }),
    ]
    const byId = (lines: PairLine[]) => {
      const idOf = new Map(lines.map((l) => [l.ref, l.id]))
      return pairTransfers(lines, [], noRate, tols)
        .map((p) => `${idOf.get(p.out)}>${idOf.get(p.in)}`)
        .sort()
    }
    const want = ['line-s1>line-c-early', 'line-s2>line-c-late']
    const rand = seededRandom(344)
    const cases = distinctCases()
    for (const [a, b] of [
      ['aaa', 'zzz'],
      ['zzz', 'aaa'],
    ] as const) {
      for (let i = 0; i < 12; i++) {
        const lines = rand.shuffle(build(a, b))
        cases.add(lines.map((l) => l.ref).join(','))
        expect(byId(lines)).toEqual(want)
      }
    }
    expect(cases.count).toBeGreaterThan(8)
  })

  it("MATCH-08.7 leaves a move unpaired when Current lines of two accounts name its pocket that day, and a Current line that two pockets' statements fit", () => {
    const mine = pl({ ref: 'mine', amount: money(5000), text: 'From Holiday' })
    const hers = pl({ ref: 'hers', account_id: JOINT, amount: money(5000), text: 'From Holiday' })
    expect(pairTransfers([savingsMove({ ref: 's' }), mine, hers], [], noRate, tols)).toEqual([])
    expect(pairTransfers([hers, mine, savingsMove({ ref: 's' })], [], noRate, tols)).toEqual([])
    const other = savingsMove({ ref: 's2', account_id: POCKET2 })
    expect(pairTransfers([savingsMove({ ref: 's' }), other, mine], [], noRate, tols)).toEqual([])
  })
})

describe('loneLegFor', () => {
  const joint = pl({ ref: 'j', account_id: JOINT, amount: money(5000), text: 'From Pavel' })
  const tol = DEFAULT_TOLERANCES

  it('finds the lone first leg', () => {
    const l = leg({})
    expect(loneLegFor(joint, [l], tol, null)).toBe(l)
  })

  it('finds the lone income leg for an outgoing line', () => {
    const l = leg({ from: null, to: PERSONAL })
    expect(loneLegFor({ ...joint, amount: money(-5000) }, [l], tol, null)).toBe(l)
  })

  it('does not take a leg of the same account, another amount, a deleted row or the same sign', () => {
    expect(loneLegFor({ ...joint, account_id: PERSONAL }, [leg({})], tol, null)).toBeNull()
    expect(loneLegFor(joint, [leg({ amount: money(4000) })], tol, null)).toBeNull()
    expect(loneLegFor(joint, [leg({ deleted: true })], tol, null)).toBeNull()
    expect(loneLegFor({ ...joint, amount: money(-5000) }, [leg({})], tol, null)).toBeNull()
    expect(loneLegFor(joint, [leg({ from: PERSONAL, to: JOINT })], tol, null)).toBeNull()
  })

  const idb = (over: Partial<PairLine> = {}) =>
    pl({
      ref: 'i',
      account_id: IDBANK,
      source: 'idbank-csv',
      timed: false,
      at: new Date('2026-01-04T00:00:00Z'),
      amount: money(7760000, 'AMD'),
      ...over,
    })
  const eurAmd = tolerancesFor('EUR', 'AMD')
  const rate = () => 390

  it('finds a leg days apart between banks at the day rate, and none beyond the window', () => {
    const l = leg({ amount: money(20000) })
    expect(loneLegFor(idb(), [l], eurAmd, rate)).toBe(l)
    expect(loneLegFor(idb({ day: '2026-01-20' }), [l], eurAmd, rate)).toBeNull()
  })

  it('a null rate means no match between two currencies', () => {
    expect(loneLegFor(idb(), [leg({ amount: money(20000) })], eurAmd, null)).toBeNull()
    expect(loneLegFor(idb(), [leg({ amount: money(20000) })], eurAmd, () => null)).toBeNull()
  })

  it('one bank needs the same second: unrelated equal amounts three days apart do not pair', () => {
    const l = leg({ at: '2026-01-02T10:00:00Z' })
    const later = { ...joint, at: new Date('2026-01-05T10:00:00Z'), day: '2026-01-05' }
    expect(loneLegFor(later, [l], tol, null)).toBeNull()
  })

  it('TZ-11.5 counts days at the bank place, not in UTC', () => {
    // Almaty 02:00 on 19 Nov is 21:00Z on 18 Nov: 6 local days after 13 Nov, 5 in UTC.
    const l = leg({ amount: money(20000), at: '2026-11-13T10:00:00Z' })
    const late = idb({
      timed: true,
      at: new Date('2026-11-18T21:00:00Z'),
      day: '2026-11-19',
    })
    expect(loneLegFor(late, [l], eurAmd, rate)).toBeNull()
    // Yerevan 01:00 on 13 Nov is 21:00Z on 12 Nov: 5 local days before 18 Nov, 6 in UTC.
    const early = idb({ timed: true, at: new Date('2026-11-12T21:00:00Z'), day: '2026-11-13' })
    const l18 = leg({ amount: money(20000), at: '2026-11-18T10:00:00Z' })
    expect(loneLegFor(early, [l18], eurAmd, rate)).toBe(l18)
  })
})

describe('loneLegFor: legs equally near', () => {
  const CASH = asShortId('cash00000001')
  const WALLET = asShortId('wallet000001')
  /** The ATM line of −100.00 on Current, 10:00 UTC on 7 Nov. */
  const atm = pl({
    ref: 'atm',
    amount: money(-10000),
    kind: 'atm',
    text: 'Cash at Sparkasse',
    at: new Date('2026-11-07T10:00:00Z'),
  })
  const tol = DEFAULT_TOLERANCES
  /** A one-leg cash income a line of `source` recorded at `at` (MoneyLover: 12:00 UTC). */
  function income(
    n: number,
    o: { source?: string; at?: string; account?: typeof CASH; cents?: number } = {},
  ): LoneLeg {
    const id = asUuid(`0194e000-0000-7000-8000-${String(n).padStart(12, '0')}`)
    const at = o.at ?? '2026-11-07T12:00:00.000Z'
    const amount = money(o.cents ?? 10000)
    const transaction = {
      id,
      account_id__from: null,
      account_id__to: o.account ?? CASH,
      amount__from: amount,
      amount__to: amount,
      transaction_at: { local: `${at.slice(0, 10)}T12:00:00.000+00:00`, zone: 'UTC' },
      deleted_at_utc: null,
    } as unknown as Transaction
    const line = {
      id: asUuid(`0194e111-0000-7000-8000-${String(n).padStart(12, '0')}`),
      transaction_id: id,
      source: o.source ?? 'moneylover-csv',
      line_at_utc: new Date(at),
      deleted_at_utc: null,
    } as unknown as ImportLine
    return { transaction, line }
  }

  it('MLOVER-07.5 two equal MoneyLover cash incomes of one day: the line takes the one with the smaller id, whatever their order, and the next line the other', () => {
    const first = income(1)
    const second = income(2)
    expect(loneLegFor(atm, [second, first], tol, null)).toBe(first)
    expect(loneLegFor(atm, [first, second], tol, null)).toBe(first)
    // The review takes a leg out once a line has it (`takenLegs`): the next ATM line gets the rest.
    const later = { ...atm, ref: 'atm2', at: new Date('2026-11-07T16:00:00Z') }
    expect(loneLegFor(later, [second], tol, null)).toBe(second)
    // Three twins: still the smallest id.
    expect(loneLegFor(atm, [income(5), income(3), income(4)], tol, null)?.transaction.id).toBe(
      income(3).transaction.id,
    )
  })

  it('MLOVER-07.5 equally near legs that are not MoneyLover twins still give none', () => {
    // On two accounts.
    expect(loneLegFor(atm, [income(1), income(2, { account: WALLET })], tol, null)).toBeNull()
    // One minor unit apart: both agree with the line, neither is the other's twin.
    expect(loneLegFor(atm, [income(1), income(2, { cents: 10001 })], tol, null)).toBeNull()
    // The day before and the day after a line at 12:00 UTC: as near, on two days.
    const noon = { ...atm, at: new Date('2026-11-07T12:00:00Z') }
    const before = income(1, { at: '2026-11-06T12:00:00.000Z' })
    const after = income(2, { at: '2026-11-08T12:00:00.000Z' })
    expect(loneLegFor(noon, [before, after], tol, null)).toBeNull()
    // A MoneyLover leg and another bank's leg at the same moment.
    expect(loneLegFor(atm, [income(1), income(2, { source: 'idbank-csv' })], tol, null)).toBeNull()
  })

  it('two legs of another bank equally near give none, as before MoneyLover', () => {
    const a = income(1, { source: 'idbank-csv', at: '2026-11-07T09:00:00.000Z' })
    const b = income(2, { source: 'idbank-csv', at: '2026-11-07T09:00:00.000Z' })
    expect(loneLegFor(atm, [a, b], tol, null)).toBeNull()
    expect(loneLegFor(atm, [b, a], tol, null)).toBeNull()
    // Alone, each is the line's lone leg.
    expect(loneLegFor(atm, [a], tol, null)).toBe(a)
  })
})
