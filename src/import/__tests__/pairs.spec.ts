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
  return {
    file_id: FILE_A,
    account_id: PERSONAL,
    product: 'Current',
    at: new Date('2026-01-02T10:00:00Z'),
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
    const iban = [rule('AM00 1234 5678', IDBANK)]
    expect(identifierIn('Payment', 'am00123456 78', iban)?.account_id).toBe(IDBANK)
    expect(identifierIn('to AM00 1234 5678 thanks', null, iban)?.account_id).toBe(IDBANK)
    expect(identifierIn('nothing', null, rules)).toBeNull()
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

  it('does not pair on evidence when the amounts or days are off', () => {
    const rules = [rule('****5678', IDBANK)]
    const far = { ...idbank, at: new Date('2026-11-20T00:00:00Z') }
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
    deleted_at_utc: over.deleted ? new Date(0) : null,
  } as unknown as Transaction
  const line = {
    id: asUuid('00000000-0000-4000-8000-0000000000b1'),
    transaction_id: tid,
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
    expect(loneLegFor(joint, [l], tol)).toBe(l)
  })

  it('finds the lone income leg for an outgoing line', () => {
    const l = leg({ from: null, to: PERSONAL })
    expect(loneLegFor({ ...joint, amount: money(-5000) }, [l], tol)).toBe(l)
  })

  it('does not take a leg of the same account, another amount, a deleted row or the same sign', () => {
    expect(loneLegFor({ ...joint, account_id: PERSONAL }, [leg({})], tol)).toBeNull()
    expect(loneLegFor(joint, [leg({ amount: money(4000) })], tol)).toBeNull()
    expect(loneLegFor(joint, [leg({ deleted: true })], tol)).toBeNull()
    expect(loneLegFor({ ...joint, amount: money(-5000) }, [leg({})], tol)).toBeNull()
    expect(loneLegFor(joint, [leg({ from: PERSONAL, to: JOINT })], tol)).toBeNull()
  })

  it('finds a leg days apart between banks at the day rate, and none beyond the window', () => {
    const idb = pl({
      ref: 'i',
      account_id: IDBANK,
      timed: false,
      at: new Date('2026-01-04T00:00:00Z'),
      amount: money(7760000, 'AMD'),
    })
    const l = leg({ amount: money(20000) })
    const rate = () => 390
    expect(loneLegFor(idb, [l], tolerancesFor('EUR', 'AMD'), rate)).toBe(l)
    expect(loneLegFor(idb, [l], tolerancesFor('EUR', 'AMD'))).toBeNull()
    expect(
      loneLegFor(
        { ...idb, at: new Date('2026-01-20T00:00:00Z') },
        [l],
        tolerancesFor('EUR', 'AMD'),
        rate,
      ),
    ).toBeNull()
  })
})
