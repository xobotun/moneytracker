import { describe, it, expect } from 'vitest'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asShortId } from '@/db/shortId'
import { asUuid } from '@/db/uuid'
import type { ImportLine, ImportRule, Transaction } from '@/db/types'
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
    ...over,
  }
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
