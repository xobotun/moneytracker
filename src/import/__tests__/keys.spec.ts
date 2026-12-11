import { describe, it, expect } from 'vitest'
import { asShortId } from '@/db/shortId'
import type { ImportLine } from '@/db/types'
import { nameBasedId, asUuid, timedNameBasedId } from '@/db/uuid'
import {
  assignOccurrences,
  chooseZone,
  holdsInReview,
  importLineId,
  importTransactionId,
  instantOfWall,
  isSyntheticTime,
  lineAt,
  lineKeyOf,
  lookUp,
  lookUpReview,
  pocketAccountsOf,
  rawOf,
  type KeyInput,
} from '../keys'
import { DEFAULT_TOLERANCES } from '../tolerances'
import type { ParsedLine, PartAnswer, PartKey } from '../types'
import { eur, line } from './fixtures'
import {
  BERLIN,
  CSV_FILE,
  CSV_FILE_2,
  CURRENT,
  HOLIDAY,
  RAINY,
  NO_POCKETS,
  byRef,
  csvInterest,
  input,
  pdfLine,
  recordedAs,
  savingsLine,
} from './keyFixtures'

const COMPLETED_KEY = 'csv|Current|2026-01-02T17:41:07.000Z|2026-01-03T10:20:45.000Z|-12.34|EUR'

/** A pending card payment, started 2026-01-28 08:03:29, the hold −7.90. */
function pendingLine(over: Partial<ParsedLine> = {}): ParsedLine {
  return line({
    started: '2026-01-28 08:03:29',
    completed: null,
    amount: eur(-790),
    balance: null,
    state: 'pending',
    text: 'Corner Bakery',
    ...over,
  })
}

describe('keys', () => {
  it('converts Berlin wall clocks to instants', () => {
    expect(instantOfWall('2026-01-02 18:41:07', BERLIN).toISOString()).toBe(
      '2026-01-02T17:41:07.000Z',
    )
    expect(instantOfWall('2026-07-01 12:00:00', BERLIN).toISOString()).toBe(
      '2026-07-01T10:00:00.000Z',
    )
    expect(instantOfWall('2026-01-02 18:41:07', 'Asia/Yerevan').toISOString()).toBe(
      '2026-01-02T14:41:07.000Z',
    )
    expect(() => instantOfWall('2026-01-02T18:41:07', BERLIN)).toThrow(/wall-clock/)
  })

  it('TZ-14.4 keys a line in the repeated hour the same way twice', () => {
    const l = line({ started: '2026-10-25 02:30:00', completed: '2026-10-25 02:30:00' })
    // The second copy of the hour (+01:00, after summer time ended), every time.
    expect(instantOfWall('2026-10-25 02:30:00', BERLIN).toISOString()).toBe(
      '2026-10-25T01:30:00.000Z',
    )
    expect(lineKeyOf(l, BERLIN)).toBe(lineKeyOf({ ...l }, BERLIN))
    expect(lineKeyOf(l, BERLIN)).toBe(
      'csv|Current|2026-10-25T01:30:00.000Z|2026-10-25T01:30:00.000Z|-12.34|EUR',
    )
  })

  it('TZ-11.8 tells a synthetic time', () => {
    // A date-only booking at 00:00 UTC shows as 01:00 in winter and 02:00 in summer.
    expect(isSyntheticTime(instantOfWall('2026-01-10 01:00:00', BERLIN))).toBe(true)
    expect(isSyntheticTime(instantOfWall('2026-07-10 02:00:00', BERLIN))).toBe(true)
    expect(isSyntheticTime(instantOfWall('2026-01-10 01:00:01', BERLIN))).toBe(false)
    expect(isSyntheticTime(instantOfWall('2026-07-10 01:00:00', BERLIN))).toBe(false)
    expect(isSyntheticTime(new Date('2026-01-10T00:00:00.001Z'))).toBe(false)
    // A dated line is at its date's 00:00Z.
    expect(lineAt(pdfLine(), BERLIN).toISOString()).toBe('2026-01-04T00:00:00.000Z')
    expect(isSyntheticTime(lineAt(pdfLine(), BERLIN))).toBe(true)
    expect(lineAt(line(), BERLIN).toISOString()).toBe('2026-01-02T17:41:07.000Z')
  })

  it('keys a completed CSV line', () => {
    expect(lineKeyOf(line(), BERLIN)).toBe(COMPLETED_KEY)
    // The fee, the balance, the type and the text stay out of it.
    expect(
      lineKeyOf(line({ fee: eur(15), balance: eur(100), type: 'Transfer', text: 'Other' }), BERLIN),
    ).toBe(COMPLETED_KEY)
  })

  it('keys a pending line with its marker', () => {
    expect(lineKeyOf(pendingLine(), BERLIN)).toBe(
      'csv|Current|2026-01-28T07:03:29.000Z|-7.90|EUR|pending',
    )
    // A reverted line has a marker of its own, so it never reads as its pending line.
    expect(lineKeyOf(pendingLine({ state: 'reverted' }), BERLIN)).toBe(
      'csv|Current|2026-01-28T07:03:29.000Z|-7.90|EUR|reverted',
    )
  })

  it('keys a PDF and a savings line', () => {
    expect(lineKeyOf(pdfLine(), BERLIN)).toBe('pdf|Current|2026-01-04|-14.93|442.07')
    expect(lineKeyOf(pdfLine({ product: 'Deposit' }), BERLIN)).toBe(
      'pdf|Deposit|2026-01-04|-14.93|442.07',
    )
    expect(
      lineKeyOf(
        pdfLine({
          state: 'pending',
          date: '2026-01-28',
          balance: null,
          text: 'Corner  Bakery 4711',
        }),
        BERLIN,
      ),
    ).toBe('pdf|pending|2026-01-28|-14.93|corner bakery')
    expect(
      lineKeyOf(
        pdfLine({ state: 'reverted', date: '2026-01-12', balance: null, text: 'Taxi' }),
        BERLIN,
      ),
    ).toBe('pdf|reverted|2026-01-12|-14.93|taxi')
    expect(lineKeyOf(savingsLine(), BERLIN)).toBe('sav|2026-01-04|0.09|250.09')
    // A PDF key does not depend on the zone.
    expect(lineKeyOf(pdfLine(), 'Asia/Yerevan')).toBe(lineKeyOf(pdfLine(), BERLIN))
  })

  it('keys the en-gb and en-us copies of a line alike', () => {
    const enGb = csvInterest({
      type: 'Interest',
      text: "Net Interest Paid to 'Holiday' for Jan 4, 2026",
    })
    const enUs = csvInterest({ text: 'Net interest paid to "Holiday" for Jan 4, 2026' })
    expect(lineKeyOf(enGb, BERLIN)).toBe(lineKeyOf(enUs, BERLIN))
    const topup = line({ type: 'Topup', text: 'Payment from A Person', amount: eur(5000) })
    const deposit = line({ type: 'Deposit', text: 'Payment from A Person', amount: eur(5000) })
    expect(lineKeyOf(topup, BERLIN)).toBe(lineKeyOf(deposit, BERLIN))
  })

  it('orders twins by balance', () => {
    const later = input(line({ position: 0, balance: eur(43007) }))
    const earlier = input(line({ position: 1, balance: eur(41807) }))
    const { keyed, copies } = assignOccurrences([later, earlier])
    expect(copies).toEqual([])
    expect(keyed.map((k) => [k.ref, k.occurrence])).toEqual([
      [later.ref, 2],
      [earlier.ref, 1],
    ])
    expect(keyed[0]!.id).toBe(importLineId('revolut-csv', CURRENT, COMPLETED_KEY, 2))
    expect(keyed[1]!.id).toBe(importLineId('revolut-csv', CURRENT, COMPLETED_KEY, 1))
    // A larger balance with more digits still sorts as a number.
    const big = input(line({ position: 2, balance: eur(100000) }))
    expect(
      assignOccurrences([big, later, earlier]).keyed.map((k) => [k.ref, k.occurrence]),
    ).toEqual([
      [big.ref, 3],
      [later.ref, 2],
      [earlier.ref, 1],
    ])
  })

  it('keys a line with its time, its text match and its bridges', () => {
    const { keyed } = assignOccurrences([input(line())])
    expect(keyed[0]).toEqual({
      ref: `${CSV_FILE}:0`,
      account_id: CURRENT,
      source: 'revolut-csv',
      line_key: COMPLETED_KEY,
      occurrence: 1,
      id: importLineId('revolut-csv', CURRENT, COMPLETED_KEY, 1),
      line_at: new Date('2026-01-02T17:41:07.000Z'),
      text_match: 'lidl',
      bridges: ['stmt|Current|2026-01-03|-12.34|456.78'],
    })
  })

  it('two files of one account count a key once', () => {
    // The same export twice, the second holding the line's twin as well.
    const inA = input(line({ position: 4, balance: eur(41807) }), { file_id: CSV_FILE })
    const inB = input(line({ position: 7, balance: eur(41807) }), { file_id: CSV_FILE_2 })
    const twinB = input(line({ position: 8, balance: eur(43007) }), { file_id: CSV_FILE_2 })
    // The same key on another account is another line.
    const other = input(line({ position: 9, balance: eur(41807) }), {
      file_id: CSV_FILE_2,
      account_id: HOLIDAY,
    })
    const { keyed, copies } = assignOccurrences([inA, inB, twinB, other])
    expect(copies).toEqual([inB.ref])
    expect(keyed.map((k) => [k.ref, k.account_id, k.occurrence])).toEqual([
      [inA.ref, CURRENT, 1],
      [twinB.ref, CURRENT, 2],
      [other.ref, HOLIDAY, 1],
    ])
  })

  it('a second export after the first adds only its new lines', () => {
    const first = [100, 200].map((b, i) => line({ position: i, balance: eur(b * 100) }))
    const { keyed: firstKeyed } = assignOccurrences(first.map((l) => input(l)))
    const rows = firstKeyed.map((k, i) => recordedAs(k, first[i]!))

    const second = [100, 200, 300].map((b, i) => line({ position: i, balance: eur(b * 100) }))
    const inputs = second.map((l) => input(l, { file_id: CSV_FILE_2 }))
    const { keyed } = assignOccurrences(inputs)
    const found = lookUp(keyed, byRef(inputs), rows, DEFAULT_TOLERANCES, NO_POCKETS)
    expect(keyed.map((k) => found.get(k.ref))).toEqual([
      { kind: 'seen', row: rows[0] },
      { kind: 'seen', row: rows[1] },
      { kind: 'new' },
    ])
    expect(keyed[2]!.occurrence).toBe(3)
    expect(keyed[2]!.id).toBe(importLineId('revolut-csv', CURRENT, COMPLETED_KEY, 3))
  })

  it('a row is seen by its own occurrence, and a deleted row is not seen', () => {
    // An undone earlier import took occurrence 1 out; occurrence 2 is still recorded.
    const lines = [100, 200].map((b, i) => line({ position: i, balance: eur(b * 100) }))
    const inputs = lines.map((l) => input(l))
    const { keyed } = assignOccurrences(inputs)
    const rows = [
      recordedAs(keyed[0]!, lines[0]!, { deleted_at_utc: new Date('2026-01-06T09:00:00.000Z') }),
      recordedAs(keyed[1]!, lines[1]!),
    ]
    const found = lookUp(keyed, byRef(inputs), rows, DEFAULT_TOLERANCES, NO_POCKETS)
    expect(found.get(keyed[0]!.ref)).toEqual({ kind: 'new' })
    expect(found.get(keyed[1]!.ref)).toEqual({ kind: 'seen', row: rows[1] })
  })

  it('derives line and transaction ids from their parts', () => {
    const id = importLineId('revolut-csv', CURRENT, COMPLETED_KEY, 1)
    expect(id).toBe(nameBasedId('import_line', 'revolut-csv', CURRENT, COMPLETED_KEY, '1'))
    expect(importLineId('revolut-csv', CURRENT, COMPLETED_KEY, 2)).not.toBe(id)
    expect(importLineId('revolut-pdf', CURRENT, COMPLETED_KEY, 1)).not.toBe(id)
    expect(importLineId('revolut-csv', HOLIDAY, COMPLETED_KEY, 1)).not.toBe(id)
    // A transaction's id: time-ordered at the moment of the line with the smallest id, the rest
    // that line's name hash; the other lines' moments do not count.
    const small = {
      id: asUuid('0194a000-0000-7000-8000-000000000001'),
      line_at: new Date('2026-11-07T17:30:20.000Z'),
    }
    const large = {
      id: asUuid('f194a000-0000-7000-8000-000000000001'),
      line_at: new Date('2026-11-01T08:00:00.000Z'),
    }
    const expected = timedNameBasedId(small.line_at, 'import_transaction', small.id)
    expect(importTransactionId([small])).toBe(expected)
    expect(importTransactionId([large, small])).toBe(expected)
    expect(importTransactionId([small, large])).toBe(expected)
    expect(importTransactionId([small])).not.toBe(nameBasedId('import_transaction', small.id))
    expect(() => importTransactionId([])).toThrow()
  })

  it("rawOf keeps the file's fields and the parsed ones, amounts as decimal strings", () => {
    const l = line({ amount: eur(-5), fee: eur(15) })
    expect(rawOf(l)).toEqual({
      ...l.raw,
      parsed: {
        product: 'Current',
        pocket: null,
        started: '2026-01-02 18:41:07',
        completed: '2026-01-03 11:20:45',
        date: null,
        amount: '-0.05',
        fee: '0.15',
        balance: '456.78',
        state: 'completed',
        text: 'Lidl',
      },
    })
    expect((rawOf(pendingLine()).parsed as { balance: unknown }).balance).toBeNull()
    expect((rawOf(line({ fee: eur(0) })).parsed as { fee: unknown }).fee).toBe('0.00')
    // The file's fields stay as the file gave them.
    expect(rawOf(l)['Amount']).toBe('-12.34')
  })

  it('finds the pending row of a completed line', () => {
    const pending = input(pendingLine({ position: 0 }), { file_id: CSV_FILE })
    const { keyed: pKeyed } = assignOccurrences([pending])
    const row = recordedAs(pKeyed[0]!, pending.line)
    expect(row.state).toBe('pending')

    const completed = (cents: number) =>
      input(
        line({
          position: 0,
          started: '2026-01-28 08:03:29',
          completed: '2026-01-29 10:00:00',
          amount: eur(cents),
          text: 'Corner Bakery',
        }),
        { file_id: CSV_FILE_2 },
      )
    const near = completed(-810)
    const { keyed: nKeyed } = assignOccurrences([near])
    expect(
      lookUp(nKeyed, byRef([near]), [row], DEFAULT_TOLERANCES, NO_POCKETS).get(near.ref),
    ).toEqual({
      kind: 'completes',
      pending: row,
    })
    const far = completed(-900)
    const { keyed: fKeyed } = assignOccurrences([far])
    expect(
      lookUp(fKeyed, byRef([far]), [row], DEFAULT_TOLERANCES, NO_POCKETS).get(far.ref),
    ).toEqual({
      kind: 'new',
    })
    // Another second only proposes it (MATCH-12.14); more than 60 s away, or the other sign, is
    // another line.
    const at = (started: string) => {
      const l = input(line({ ...near.line, started }), { file_id: CSV_FILE_2 })
      const { keyed } = assignOccurrences([l])
      return lookUp(keyed, byRef([l]), [row], DEFAULT_TOLERANCES, NO_POCKETS).get(l.ref)
    }
    expect(at('2026-01-28 08:03:30')).toEqual({
      kind: 'pending_ambiguous',
      pending: [row],
      reverted: false,
      reason: 'moment',
    })
    expect(at('2026-01-28 08:04:30')).toEqual({ kind: 'new' })
    const refund = completed(810)
    const { keyed: rKeyed } = assignOccurrences([refund])
    expect(
      lookUp(rKeyed, byRef([refund]), [row], DEFAULT_TOLERANCES, NO_POCKETS).get(refund.ref),
    ).toEqual({
      kind: 'new',
    })
    // The pending line itself, in a later export that still holds it, is seen.
    const again = input(pendingLine({ position: 3 }), { file_id: CSV_FILE_2 })
    const { keyed: aKeyed } = assignOccurrences([again])
    expect(
      lookUp(aKeyed, byRef([again]), [row], DEFAULT_TOLERANCES, NO_POCKETS).get(again.ref),
    ).toEqual({
      kind: 'seen',
      row,
    })
  })

  it('finds a pending row a typed row was added to', () => {
    const pending = input(pendingLine())
    const { keyed: pKeyed } = assignOccurrences([pending])
    const joined = recordedAs(pKeyed[0]!, pending.line, { state: 'joined' })
    const done = input(
      line({ started: '2026-01-28 08:03:29', completed: '2026-01-29 10:00:00', amount: eur(-790) }),
      { file_id: CSV_FILE_2 },
    )
    const { keyed } = assignOccurrences([done])
    expect(
      lookUp(keyed, byRef([done]), [joined], DEFAULT_TOLERANCES, NO_POCKETS).get(done.ref),
    ).toEqual({
      kind: 'completes',
      pending: joined,
    })
    // A pending row already replaced by its completed line is not completed again.
    const replaced = { ...joined, state: 'replaced' as const, replaced_by: keyed[0]!.id }
    expect(
      lookUp(keyed, byRef([done]), [replaced], DEFAULT_TOLERANCES, NO_POCKETS).get(done.ref),
    ).toEqual({
      kind: 'new',
    })
  })

  it('a reverted line proposes undoing its pending row', () => {
    const pending = input(pendingLine())
    const { keyed: pKeyed } = assignOccurrences([pending])
    const row = recordedAs(pKeyed[0]!, pending.line)
    const reverted = input(pendingLine({ state: 'reverted' }), { file_id: CSV_FILE_2 })
    const { keyed } = assignOccurrences([reverted])
    expect(
      lookUp(keyed, byRef([reverted]), [row], DEFAULT_TOLERANCES, NO_POCKETS).get(reverted.ref),
    ).toEqual({
      kind: 'pending_reverted',
      pending: row,
    })
    // Recorded once (Task 18 records it as ignored), a later export sees it.
    const skipped = recordedAs(keyed[0]!, reverted.line, { state: 'skipped', transaction_id: null })
    expect(
      lookUp(keyed, byRef([reverted]), [row, skipped], DEFAULT_TOLERANCES, NO_POCKETS).get(
        reverted.ref,
      ),
    ).toEqual({ kind: 'seen', row: skipped })
  })

  it('a pending row is completed by one line only', () => {
    const pending = input(pendingLine())
    const { keyed: pKeyed } = assignOccurrences([pending])
    const row = recordedAs(pKeyed[0]!, pending.line)
    // Two completed lines started the same second: the closer amount completes the hold.
    const done = (position: number, cents: number) =>
      input(
        line({
          position,
          started: '2026-01-28 08:03:29',
          completed: `2026-01-29 10:00:0${position}`,
          amount: eur(cents),
          balance: eur(40000 + position),
        }),
        { file_id: CSV_FILE_2 },
      )
    const far = done(1, -840)
    const near = done(2, -800)
    const { keyed } = assignOccurrences([far, near])
    const found = lookUp(keyed, byRef([far, near]), [row], DEFAULT_TOLERANCES, NO_POCKETS)
    expect(found.get(near.ref)).toEqual({ kind: 'completes', pending: row })
    expect(found.get(far.ref)).toEqual({ kind: 'new' })
  })

  it('writes an amount alike in a key at any scale', () => {
    const at = (value: number, scale: number) => ({ value, scale, currency: 'EUR' })
    // 1,500 written without decimals, and with three.
    expect(lineKeyOf(line({ amount: at(-1500, 0) }), BERLIN)).toBe(
      lineKeyOf(line({ amount: eur(-150000) }), BERLIN),
    )
    expect(lineKeyOf(line({ amount: at(-1500000, 3) }), BERLIN)).toContain('|-1500.00|')
    // A digit beyond the cents is kept.
    expect(lineKeyOf(line({ amount: at(-125, 3) }), BERLIN)).toContain('|-0.125|')
    expect(lineKeyOf(savingsLine({ amount: at(9, 2), balance: at(250090, 3) }), BERLIN)).toBe(
      'sav|2026-01-04|0.09|250.09',
    )
  })

  it('a changed fee is a change, a changed text is not', () => {
    const before = input(line({ fee: eur(0) }))
    const { keyed: bKeyed } = assignOccurrences([before])
    const row = recordedAs(bKeyed[0]!, before.line)
    const look = (l: ParsedLine) => {
      const i = input(l, { file_id: CSV_FILE_2 })
      const { keyed } = assignOccurrences([i])
      return lookUp(keyed, byRef([i]), [row], DEFAULT_TOLERANCES, NO_POCKETS).get(i.ref)
    }
    expect(look(line({ fee: eur(15) }))).toEqual({ kind: 'changed', row, fields: ['fee'] })
    expect(look(line({ fee: eur(15), balance: eur(45663) }))).toEqual({
      kind: 'changed',
      row,
      fields: ['fee', 'balance'],
    })
    expect(look(line({ text: 'LIDL Filiale', type: 'Card Payment' }))).toEqual({
      kind: 'seen',
      row,
    })
    // The same value written with another scale is no change.
    expect(look(line({ fee: { value: 0, scale: 0, currency: 'EUR' } }))).toEqual({
      kind: 'seen',
      row,
    })
  })

  it('a line naming no pocket is looked up under its file’s pocket accounts', () => {
    const named = input(csvInterest({ position: 0 }), { account_id: HOLIDAY })
    const rainy = input(
      csvInterest({
        position: 1,
        pocket: 'Rainy Day',
        started: '2026-01-05 04:40:00',
        completed: '2026-01-05 04:40:00',
        balance: eur(100021),
      }),
      { account_id: RAINY },
    )
    const unnamed = csvInterest({
      position: 2,
      pocket: null,
      type: 'Transfer',
      text: 'From Instant Access Savings',
      started: '2026-01-06 09:00:00',
      completed: '2026-01-06 09:00:00',
      amount: eur(5000),
      fee: eur(0),
      balance: eur(105021),
    })
    // An earlier import ignored it under the Rainy Day pocket.
    const earlier = input(unnamed, { account_id: RAINY })
    const { keyed: eKeyed } = assignOccurrences([earlier])
    const skipped = recordedAs(eKeyed[0]!, unnamed, { state: 'skipped', transaction_id: null })

    // Now its account is not decided: the caller keys it under the first pocket, and gives the
    // pockets its file answered.
    const answers: Record<PartKey, PartAnswer> = {
      'revolut-csv|Current|EUR|': { account_id: CURRENT },
      'revolut-csv|Deposit|EUR|Holiday': { account_id: HOLIDAY },
      'revolut-csv|Deposit|EUR|Rainy Day': { account_id: RAINY },
      'revolut-csv|Deposit|EUR|Old Car': { ignore: true },
      'revolut-csv|Deposit|USD|Trip': { account_id: asShortId('acctTripUsd1') },
      'revolut-csv|Deposit|EUR|': { line_by_line: true },
    }
    expect(pocketAccountsOf(answers, unnamed)).toEqual([HOLIDAY, RAINY])
    expect(pocketAccountsOf(answers, named.line)).toEqual([])
    const now = input(unnamed, { account_id: HOLIDAY })
    const all = [named, rainy, now]
    const { keyed } = assignOccurrences(all)
    const pockets = new Map([[now.ref, pocketAccountsOf(answers, unnamed)]])
    expect(lookUp(keyed, byRef(all), [skipped], DEFAULT_TOLERANCES, pockets).get(now.ref)).toEqual({
      kind: 'seen',
      row: skipped,
    })
    // Without the file's pockets it is looked up under its own account only.
    expect(
      lookUp(keyed, byRef(all), [skipped], DEFAULT_TOLERANCES, NO_POCKETS).get(now.ref),
    ).toEqual({ kind: 'new' })
    // A line naming its pocket is never looked up under another pocket's account.
    const misKeyed = input(csvInterest({ position: 3 }), { account_id: HOLIDAY })
    const { keyed: mKeyed } = assignOccurrences([misKeyed])
    const underRainy = recordedAs({ ...mKeyed[0]!, account_id: RAINY }, misKeyed.line)
    expect(
      lookUp(
        mKeyed,
        byRef([misKeyed]),
        [underRainy],
        DEFAULT_TOLERANCES,
        new Map([[misKeyed.ref, [RAINY]]]),
      ).get(misKeyed.ref),
    ).toEqual({ kind: 'new' })
  })

  it('TZ-11.1 chooses the zone the recorded keys were made under', () => {
    const YEREVAN = 'Asia/Yerevan'
    const lines = [1, 2, 3, 4].map((d) =>
      line({ started: `2026-01-0${d} 10:00:0${d}`, completed: `2026-01-0${d} 12:00:00` }),
    )
    const keysUnder = (zone: string, ls: readonly ParsedLine[]) =>
      new Set(ls.map((l) => lineKeyOf(l, zone)))

    expect(
      chooseZone(lines, [BERLIN, YEREVAN], keysUnder(YEREVAN, lines.slice(0, 3)), BERLIN),
    ).toEqual({
      zone: YEREVAN,
      source: 'overlap',
    })
    // Fewer than three in common and none under the default: still the zone they fit, so a
    // home-zone change does not import them again (TZ-16.3).
    expect(
      chooseZone(lines, [BERLIN, YEREVAN], keysUnder(YEREVAN, lines.slice(0, 2)), BERLIN),
    ).toEqual({
      zone: YEREVAN,
      source: 'overlap',
    })
    // Fewer than three in common, and one under the default too: the default.
    expect(
      chooseZone(
        lines,
        [BERLIN, YEREVAN],
        new Set([...keysUnder(YEREVAN, lines.slice(0, 2)), ...keysUnder(BERLIN, lines.slice(3))]),
        BERLIN,
      ),
    ).toEqual({
      zone: BERLIN,
      source: 'default',
    })
    // Under the default as many as under the candidate: the default, found by overlap.
    const both = new Set([
      ...keysUnder(YEREVAN, lines.slice(0, 3)),
      ...keysUnder(BERLIN, lines.slice(0, 3)),
    ])
    expect(chooseZone(lines, [YEREVAN], both, BERLIN)).toEqual({ zone: BERLIN, source: 'overlap' })
    // Nothing in common.
    expect(chooseZone(lines, [BERLIN, YEREVAN], new Set(), BERLIN)).toEqual({
      zone: BERLIN,
      source: 'default',
    })
    // Only completed keys count.
    const pending = lines.map((l) => ({
      ...l,
      state: 'pending' as const,
      completed: null,
      balance: null,
    }))
    expect(chooseZone(pending, [YEREVAN], keysUnder(YEREVAN, pending), BERLIN)).toEqual({
      zone: BERLIN,
      source: 'default',
    })
  })

  it('TZ-11.1 TZ-11.2 reads a file nothing was recorded for in the fallback it is given (the home zone), whichever zone that is', () => {
    const TBILISI = 'Asia/Tbilisi'
    const lines = [1, 2, 3, 4].map((d) =>
      line({ started: `2026-01-0${d} 10:00:0${d}`, completed: `2026-01-0${d} 12:00:00` }),
    )
    // Row 1: home zone Tbilisi, nothing recorded.
    expect(chooseZone(lines, [TBILISI, BERLIN], new Set(), TBILISI)).toEqual({
      zone: TBILISI,
      source: 'default',
    })
    // Row 3: the device's zone (the fallback when no home zone is set) elsewhere.
    expect(chooseZone(lines, ['America/New_York'], new Set(), 'America/New_York')).toEqual({
      zone: 'America/New_York',
      source: 'default',
    })
    // Row 4: three lines recorded under Berlin win over a Tbilisi fallback (the overlap).
    const underBerlin = new Set(lines.slice(0, 3).map((l) => lineKeyOf(l, BERLIN)))
    expect(chooseZone(lines, [TBILISI, BERLIN], underBerlin, TBILISI)).toEqual({
      zone: BERLIN,
      source: 'overlap',
    })
    // Three recorded under the fallback itself: the fallback, found by overlap.
    const underTbilisi = new Set(lines.slice(0, 3).map((l) => lineKeyOf(l, TBILISI)))
    expect(chooseZone(lines, [BERLIN], underTbilisi, TBILISI)).toEqual({
      zone: TBILISI,
      source: 'overlap',
    })
  })

  it('TZ-11.1 TZ-16.3 with nothing recorded under the home zone, a zone that fits even one or two recorded lines is chosen', () => {
    const TBILISI = 'Asia/Tbilisi'
    const NEW_YORK = 'America/New_York'
    const lines = [1, 2, 3, 4].map((d) =>
      line({ started: `2026-01-0${d} 10:00:0${d}`, completed: `2026-01-0${d} 12:00:00` }),
    )
    const keysUnder = (zone: string, ls: readonly ParsedLine[]) =>
      new Set(ls.map((l) => lineKeyOf(l, zone)))
    // Two lines imported while the home zone was Tbilisi; the home zone is New York since.
    expect(
      chooseZone(lines, [NEW_YORK, BERLIN, TBILISI], keysUnder(TBILISI, lines.slice(0, 2)), NEW_YORK),
    ).toEqual({ zone: TBILISI, source: 'overlap' })
    // One line is enough.
    expect(
      chooseZone(lines, [NEW_YORK, TBILISI], keysUnder(TBILISI, lines.slice(0, 1)), NEW_YORK),
    ).toEqual({ zone: TBILISI, source: 'overlap' })
    // Of two such zones, the one more lines fit; on a tie, the earlier candidate.
    const split = new Set([
      ...keysUnder(BERLIN, lines.slice(0, 1)),
      ...keysUnder(TBILISI, lines.slice(1, 3)),
    ])
    expect(chooseZone(lines, [NEW_YORK, BERLIN, TBILISI], split, NEW_YORK)).toEqual({
      zone: TBILISI,
      source: 'overlap',
    })
    const tie = new Set([
      ...keysUnder(BERLIN, lines.slice(0, 1)),
      ...keysUnder(TBILISI, lines.slice(1, 2)),
    ])
    expect(chooseZone(lines, [NEW_YORK, BERLIN, TBILISI], tie, NEW_YORK)).toEqual({
      zone: BERLIN,
      source: 'overlap',
    })
    // One line already fits the home zone: below three, the home zone stays.
    const both = new Set([
      ...keysUnder(NEW_YORK, lines.slice(0, 1)),
      ...keysUnder(TBILISI, lines.slice(1, 3)),
    ])
    expect(chooseZone(lines, [NEW_YORK, TBILISI], both, NEW_YORK)).toEqual({
      zone: NEW_YORK,
      source: 'default',
    })
    // A pending line recorded under Tbilisi is no evidence: only completed keys count.
    const pending = lines.map((l) => ({
      ...l,
      state: 'pending' as const,
      completed: null,
      balance: null,
    }))
    expect(
      chooseZone(pending, [NEW_YORK, TBILISI], keysUnder(TBILISI, pending), NEW_YORK),
    ).toEqual({ zone: NEW_YORK, source: 'default' })
  })
})

describe('a pending line completed in another source', () => {
  const PDF_FILE_2 = asUuid('0194a000-0000-7000-8000-0000000000d2')
  // Corner Bakery, −7.90: held on Jan 28 (08:03:29 in the CSV), booked on Jan 29.
  const csvPending = (over: Partial<ParsedLine> = {}) => input(pendingLine(over))
  const pdfPending = (over: Partial<ParsedLine> = {}) =>
    input(
      pdfLine({
        position: 0,
        state: 'pending',
        date: '2026-01-28',
        amount: eur(-790),
        fee: eur(0),
        balance: null,
        text: 'Corner Bakery',
        ...over,
      }),
    )
  const pdfDone = (over: Partial<ParsedLine> = {}) =>
    input(
      pdfLine({
        position: 1,
        date: '2026-01-29',
        amount: eur(-790),
        fee: eur(0),
        balance: eur(40000),
        text: 'Corner Bakery',
        ...over,
      }),
      { file_id: PDF_FILE_2 },
    )
  const csvDone = (over: Partial<ParsedLine> = {}) =>
    input(
      line({
        position: 5,
        started: '2026-01-28 08:03:29',
        completed: '2026-01-29 10:00:00',
        amount: eur(-790),
        balance: eur(40000),
        text: 'Corner Bakery',
        ...over,
      }),
      { file_id: CSV_FILE_2 },
    )
  const recordOne = (i: KeyInput, over: Partial<ImportLine> = {}) =>
    recordedAs(assignOccurrences([i]).keyed[0]!, i.line, over)
  const lookAll = (inputs: readonly KeyInput[], rows: readonly ImportLine[]) =>
    lookUp(assignOccurrences(inputs).keyed, byRef(inputs), rows, DEFAULT_TOLERANCES, NO_POCKETS)
  const lookOne = (i: KeyInput, rows: readonly ImportLine[]) => lookAll([i], rows).get(i.ref)

  it('a PDF line completes a CSV pending row by its booking day', () => {
    const row = recordOne(csvPending())
    expect(lookOne(pdfDone(), [row])).toEqual({ kind: 'completes', pending: row })
    // A weekend fee added at booking: held −14.78, booked −14.93.
    const held = recordOne(csvPending({ amount: eur(-1478) }))
    expect(lookOne(pdfDone({ amount: eur(-1493) }), [held])).toEqual({
      kind: 'completes',
      pending: held,
    })
    // And the CSV's own completed line, by the second, with the fee on top of its Amount.
    expect(lookOne(csvDone({ amount: eur(-1478), fee: eur(15) }), [held])).toEqual({
      kind: 'completes',
      pending: held,
    })
  })

  it('a PDF line completes a PDF pending row', () => {
    const row = recordOne(pdfPending())
    expect(lookOne(pdfDone(), [row])).toEqual({ kind: 'completes', pending: row })
  })

  it('a CSV line completes a PDF pending row by its Started day', () => {
    const row = recordOne(pdfPending())
    expect(lookOne(csvDone(), [row])).toEqual({ kind: 'completes', pending: row })
    expect(lookOne(csvDone({ started: '2026-01-27 23:59:59' }), [row])).toEqual({ kind: 'new' })
  })

  it('a booking day may be up to pendingDays after the start day', () => {
    expect(DEFAULT_TOLERANCES.pendingDays).toBe(7)
    const row = recordOne(csvPending())
    const on = (date: string) => lookOne(pdfDone({ date }), [row])
    expect(on('2026-01-28')).toEqual({ kind: 'completes', pending: row })
    expect(on('2026-02-04')).toEqual({ kind: 'completes', pending: row })
    expect(on('2026-02-05')).toEqual({ kind: 'new' })
    expect(on('2026-01-27')).toEqual({ kind: 'new' })
    // Another sign, or an amount beyond pendingPercent, is another payment.
    expect(lookOne(pdfDone({ amount: eur(790) }), [row])).toEqual({ kind: 'new' })
    expect(lookOne(pdfDone({ amount: eur(-900) }), [row])).toEqual({ kind: 'new' })
  })

  it('another text found by its day waits with the completion proposed', () => {
    const row = recordOne(csvPending())
    expect(lookOne(pdfDone({ text: 'Kiosk' }), [row])).toEqual({
      kind: 'pending_ambiguous',
      pending: [row],
      reverted: false,
      reason: 'text',
    })
    // By the second, a changed text is still the same payment (§7.1).
    expect(lookOne(csvDone({ text: 'CORNER BAKERY GMBH' }), [row])).toEqual({
      kind: 'completes',
      pending: row,
    })
  })

  it('several candidates wait, both ways', () => {
    const first = recordOne(csvPending())
    const second = recordOne(csvPending({ position: 1, started: '2026-01-28 12:00:00' }))
    expect(lookOne(pdfDone(), [second, first])).toEqual({
      kind: 'pending_ambiguous',
      pending: [first, second],
      reverted: false,
      reason: 'several',
    })
    const one = pdfDone()
    const other = pdfDone({ position: 2, date: '2026-01-30', balance: eur(38000) })
    const found = lookAll([one, other], [first])
    for (const i of [one, other]) {
      expect(found.get(i.ref)).toEqual({
        kind: 'pending_ambiguous',
        pending: [first],
        reverted: false,
        reason: 'several',
      })
    }
  })

  it('rows of one transaction are one candidate', () => {
    const csvRow = recordOne(csvPending())
    const pdfRow = recordOne(pdfPending(), { transaction_id: csvRow.transaction_id })
    expect(lookOne(pdfDone(), [csvRow, pdfRow])).toEqual({ kind: 'completes', pending: pdfRow })
  })

  it('a reverted line claims its pending row first', () => {
    const row = recordOne(csvPending())
    const reverted = input(
      pdfLine({
        position: 3,
        state: 'reverted',
        date: '2026-01-28',
        amount: eur(-790),
        fee: eur(0),
        balance: null,
        text: 'Corner Bakery',
      }),
      { file_id: PDF_FILE_2 },
    )
    const done = pdfDone()
    const found = lookAll([done, reverted], [row])
    expect(found.get(reverted.ref)).toEqual({ kind: 'pending_reverted', pending: row })
    expect(found.get(done.ref)).toEqual({ kind: 'new' })
    // A reverted PDF line is dated by its start: another day is another line.
    const later = input({ ...reverted.line, date: '2026-01-29' }, { file_id: PDF_FILE_2 })
    expect(lookOne(later, [row])).toEqual({ kind: 'new' })
  })

  it('a same-second match claims first', () => {
    const row = recordOne(csvPending())
    // Another balance, so the two are not one bank line within the review.
    const pdf = pdfDone({ balance: eur(39000) })
    const csv = csvDone()
    const found = lookAll([pdf, csv], [row])
    expect(found.get(csv.ref)).toEqual({ kind: 'completes', pending: row })
    expect(found.get(pdf.ref)).toEqual({ kind: 'new' })
  })

  it('the lesser line of a bridge within the review does not search', () => {
    // A PDF pending row; the CSV and the PDF of its completed line, one bank line, in one review.
    const row = recordOne(pdfPending())
    const csv = csvDone()
    const pdf = pdfDone()
    const found = lookAll([csv, pdf], [row])
    expect(found.get(csv.ref)).toEqual({ kind: 'completes', pending: row })
    expect(found.get(pdf.ref)).toEqual({ kind: 'new' })
    // A CSV pending row, completed by the second, the same.
    const csvRow = recordOne(csvPending())
    const both = lookAll([csv, pdf], [csvRow])
    expect(both.get(csv.ref)).toEqual({ kind: 'completes', pending: csvRow })
    expect(both.get(pdf.ref)).toEqual({ kind: 'new' })
  })

  it('a CSV pending line, then its PDF, then a CSV export end with one transaction', () => {
    const pendingRow = recordOne(csvPending())
    const pdf = pdfDone()
    expect(lookOne(pdf, [pendingRow])).toEqual({ kind: 'completes', pending: pendingRow })
    // Recorded as Task 18 records a completion: the PDF line on the same transaction, the
    // pending row replaced by it.
    const pdfRow = recordOne(pdf, { transaction_id: pendingRow.transaction_id })
    const replaced = { ...pendingRow, state: 'replaced' as const, replaced_by: pdfRow.id }
    const found = lookOne(csvDone(), [replaced, pdfRow])
    expect(found).toEqual({ kind: 'bridged', row: pdfRow })
    expect(pdfRow.transaction_id).toBe(pendingRow.transaction_id)
  })

  it('a pending row left on a completed transaction is not completed again', () => {
    // The CSV's and the PDF's pending rows of one hold, on one transaction.
    const csvRow = recordOne(csvPending())
    const pdfRow = recordOne(pdfPending(), { transaction_id: csvRow.transaction_id })
    const done = csvDone()
    expect(lookOne(done, [csvRow, pdfRow])).toEqual({ kind: 'completes', pending: csvRow })
    const doneRow = recordOne(done, { transaction_id: csvRow.transaction_id })
    const csvReplaced = { ...csvRow, state: 'replaced' as const, replaced_by: doneRow.id }
    // A later PDF: the same completed line, and another visit booked within the window.
    const same = pdfDone()
    const another = pdfDone({
      position: 2,
      date: '2026-02-02',
      amount: eur(-820),
      balance: eur(39180),
    })
    const found = lookAll([same, another], [csvReplaced, pdfRow, doneRow])
    expect(found.get(same.ref)).toEqual({ kind: 'bridged', row: doneRow })
    expect(found.get(another.ref)).toEqual({ kind: 'new' })

    // The other way round: the PDF completes its own pending row, the CSV's is left over.
    expect(lookOne(same, [csvRow, pdfRow])).toEqual({ kind: 'completes', pending: pdfRow })
    const sameRow = recordOne(same, { transaction_id: csvRow.transaction_id })
    const pdfReplaced = { ...pdfRow, state: 'replaced' as const, replaced_by: sameRow.id }
    expect(lookOne(another, [csvRow, pdfReplaced, sameRow])).toEqual({ kind: 'new' })
    // The same hold's completed line recorded on the transaction, its pending rows not (yet)
    // marked replaced (as a sync may bring them): the hold has ended all the same.
    expect(lookOne(another, [csvRow, pdfRow, doneRow])).toEqual({ kind: 'new' })
  })

  it('a reverted hold does not undo a completed transaction', () => {
    const csvRow = recordOne(csvPending())
    const pdfRow = recordOne(pdfPending(), { transaction_id: csvRow.transaction_id })
    const doneRow = recordOne(csvDone(), { transaction_id: csvRow.transaction_id })
    const csvReplaced = { ...csvRow, state: 'replaced' as const, replaced_by: doneRow.id }
    // A second hold of that visit, reverted, in the PDF's Reverted section (dated by its start).
    const reverted = input(
      pdfLine({
        position: 3,
        state: 'reverted',
        date: '2026-01-28',
        amount: eur(-790),
        fee: eur(0),
        balance: null,
        text: 'Corner Bakery',
      }),
      { file_id: PDF_FILE_2 },
    )
    expect(lookOne(reverted, [csvReplaced, pdfRow, doneRow])).toEqual({ kind: 'new' })
    // The same hold completed on another account of the transaction (an own transfer's other
    // leg) does not count: the pending row is still this account's to complete or undo.
    const otherLeg = {
      ...csvReplaced,
      id: asUuid('0194c000-0000-7000-8000-000000000001'),
      account_id: HOLIDAY,
    }
    const otherDone = {
      ...doneRow,
      id: asUuid('0194c000-0000-7000-8000-000000000002'),
      account_id: HOLIDAY,
    }
    expect(lookOne(reverted, [otherLeg, pdfRow, otherDone])).toEqual({
      kind: 'pending_reverted',
      pending: pdfRow,
    })
  })

  it('a reverted line of another text leaves the pending row to the line whose text agrees', () => {
    const row = recordOne(csvPending())
    const kiosk = input(
      pdfLine({
        position: 0,
        state: 'reverted',
        date: '2026-01-28',
        amount: eur(-750),
        fee: eur(0),
        balance: null,
        text: 'Kiosk',
      }),
      { file_id: PDF_FILE_2 },
    )
    const done = pdfDone()
    const found = lookAll([kiosk, done], [row])
    expect(found.get(kiosk.ref)).toEqual({
      kind: 'pending_ambiguous',
      pending: [row],
      reverted: true,
      reason: 'text',
    })
    expect(found.get(done.ref)).toEqual({ kind: 'completes', pending: row })
  })

  it('a pending tip combined with its completed ride still completes', () => {
    // Pavel combined the Uber ride (completed) and its tip (still pending) into one transaction.
    const ride = csvDone({
      position: 0,
      started: '2026-01-28 08:00:00',
      completed: '2026-01-28 08:05:00',
      amount: eur(-1200),
      text: 'Uber',
    })
    const rideRow = recordOne(ride)
    const tip = csvPending({
      position: 1,
      started: '2026-01-28 08:30:00',
      amount: eur(-200),
      text: 'Uber',
    })
    const tipRow = recordOne(tip, { transaction_id: rideRow.transaction_id, state: 'joined' })
    // Its completed line by the second, from the CSV …
    const tipDone = csvDone({
      position: 2,
      started: '2026-01-28 08:30:00',
      completed: '2026-01-29 10:00:00',
      amount: eur(-200),
      balance: eur(39800),
      text: 'Uber',
    })
    expect(lookOne(tipDone, [rideRow, tipRow])).toEqual({ kind: 'completes', pending: tipRow })
    // … and by the day, from the PDF.
    const tipPdf = pdfDone({ amount: eur(-200), balance: eur(39800), text: 'Uber' })
    expect(lookOne(tipPdf, [rideRow, tipRow])).toEqual({ kind: 'completes', pending: tipRow })
  })

  it('a pending row whose hold was reverted is not completed by another payment', () => {
    // Jan 28: the hold, imported pending. Jan 30: the CSV shows it reverted; Pavel accepts, its
    // transaction is deleted and the reverted line recorded as ignored.
    const pendingRow = recordOne(csvPending())
    const reverted = input(pendingLine({ state: 'reverted' }), { file_id: CSV_FILE_2 })
    expect(lookOne(reverted, [pendingRow])).toEqual({
      kind: 'pending_reverted',
      pending: pendingRow,
    })
    const revertedRow = recordOne(reverted, { state: 'skipped', transaction_id: null })
    // Feb 5: the PDF of Jan 29 – Feb 4 holds another visit, booked Feb 2.
    const another = pdfDone({ date: '2026-02-02', amount: eur(-820), balance: eur(39180) })
    expect(lookOne(another, [pendingRow, revertedRow])).toEqual({ kind: 'new' })
    // A second hold of the same amount that day, its own second: still completed by its line.
    const twin = recordOne(csvPending({ position: 1, started: '2026-01-28 08:04:10' }))
    const twinDone = csvDone({ started: '2026-01-28 08:04:10' })
    expect(lookOne(twinDone, [pendingRow, revertedRow, twin])).toEqual({
      kind: 'completes',
      pending: twin,
    })
  })

  /** The hold reverted, as the PDF's Reverted section lists it: by its start day only. */
  const pdfReverted = () =>
    input(
      pdfLine({
        position: 3,
        state: 'reverted',
        date: '2026-01-28',
        amount: eur(-790),
        fee: eur(0),
        balance: null,
        text: 'Corner Bakery',
      }),
      { file_id: PDF_FILE_2 },
    )

  it('a revert known only by its day leaves each twin hold to its own completed line', () => {
    // Two holds of −7.90 seconds apart, both pending, each on a transaction of its own.
    const first = recordOne(csvPending({ position: 0, started: '2026-01-28 08:03:08' }))
    const second = recordOne(csvPending({ position: 1, started: '2026-01-28 08:03:29' }))
    // The PDF lists one of them reverted, by its day: it cannot tell which.
    expect(lookOne(pdfReverted(), [first, second])).toEqual({
      kind: 'pending_ambiguous',
      pending: [first, second],
      reverted: true,
      reason: 'several',
    })
    // Pavel undid the first; the reverted line is recorded.
    const revertedRow = recordOne(pdfReverted(), { state: 'skipped', transaction_id: null })
    // The CSV then completes the second at its own second.
    expect(lookOne(csvDone(), [first, second, revertedRow])).toEqual({
      kind: 'completes',
      pending: second,
    })
    // A different payment found by its day completes neither.
    const another = pdfDone({ date: '2026-02-02', amount: eur(-820), balance: eur(39180) })
    expect(lookOne(another, [first, second, revertedRow])).toEqual({ kind: 'new' })
  })

  it('a revert known only from the PDF keeps its hold from every line but its own completion', () => {
    const pendingRow = recordOne(csvPending())
    expect(lookOne(pdfReverted(), [pendingRow])).toEqual({
      kind: 'pending_reverted',
      pending: pendingRow,
    })
    const revertedRow = recordOne(pdfReverted(), { state: 'skipped', transaction_id: null })
    const rows = [pendingRow, revertedRow]
    // Another payment, found by its day: new.
    const another = pdfDone({ date: '2026-02-02', amount: eur(-820), balance: eur(39180) })
    expect(lookOne(another, rows)).toEqual({ kind: 'new' })
    // The CSV's own reverted line of that second, later: not asked about again.
    const csvReverted = input(pendingLine({ state: 'reverted' }), { file_id: CSV_FILE_2 })
    expect(lookOne(csvReverted, rows)).toEqual({ kind: 'new' })
    // Only a completed line at the hold's own second still completes it: the reverted line the
    // PDF listed was then a twin's, never pending in the CSV.
    expect(lookOne(csvDone(), rows)).toEqual({ kind: 'completes', pending: pendingRow })
  })
})

describe('a completed line started near its pending line (MATCH-12.14)', () => {
  // A fuel payment of −38.00 € held on 3 Mar 2026 at 07:55:12; every moment and amount is made up.
  const held = (over: Partial<ParsedLine> = {}, account = CURRENT) =>
    input(
      line({
        position: 0,
        started: '2026-03-03 07:55:12',
        completed: null,
        amount: eur(-3800),
        balance: null,
        state: 'pending',
        text: 'Tankstelle Nord',
        ...over,
      }),
      { account_id: account },
    )
  /** The completed line of a later export, started at `time` on 3 Mar. */
  const booked = (time: string, over: Partial<ParsedLine> = {}) =>
    input(
      line({
        position: 5,
        started: `2026-03-03 ${time}`,
        completed: '2026-03-04 10:00:00',
        amount: eur(-3800),
        balance: eur(50000),
        text: 'Tankstelle Nord',
        ...over,
      }),
      { file_id: CSV_FILE_2 },
    )
  const recordOne = (i: KeyInput, over: Partial<ImportLine> = {}) =>
    recordedAs(assignOccurrences([i]).keyed[0]!, i.line, over)
  const lookAll = (inputs: readonly KeyInput[], rows: readonly ImportLine[]) =>
    lookUp(assignOccurrences(inputs).keyed, byRef(inputs), rows, DEFAULT_TOLERANCES, NO_POCKETS)
  const lookOne = (i: KeyInput, rows: readonly ImportLine[]) => lookAll([i], rows).get(i.ref)
  const waits = (pending: ImportLine[], reason: string, reverted = false) => ({
    kind: 'pending_ambiguous',
    pending,
    reverted,
    reason,
  })

  it('MATCH-12.14 the 60 s are the matching’s same-moment window', () => {
    expect(DEFAULT_TOLERANCES.sameMomentSeconds).toBe(60)
  })

  it('MATCH-12.14 row 1: started at the same second, it completes the pending row', () => {
    const row = recordOne(held())
    expect(lookOne(booked('07:55:12'), [row])).toEqual({ kind: 'completes', pending: row })
  })

  it('MATCH-12.14 row 2: started 28 s later, it waits with the pending row proposed', () => {
    const row = recordOne(held())
    expect(lookOne(booked('07:55:40'), [row])).toEqual(waits([row], 'moment'))
    // Another text changes nothing: a near moment never completes by itself.
    expect(lookOne(booked('07:55:40', { text: 'Kiosk' }), [row])).toEqual(waits([row], 'moment'))
  })

  it('MATCH-12.14 row 3: started 60 s later, it still waits', () => {
    const row = recordOne(held())
    expect(lookOne(booked('07:56:12'), [row])).toEqual(waits([row], 'moment'))
  })

  it('MATCH-12.14 row 4: started 61 s later, it is new', () => {
    const row = recordOne(held())
    expect(lookOne(booked('07:56:13'), [row])).toEqual({ kind: 'new' })
  })

  it('MATCH-12.14 row 5: started 28 s before the pending line, it waits', () => {
    const row = recordOne(held({ started: '2026-03-03 07:55:40' }))
    expect(lookOne(booked('07:55:12'), [row])).toEqual(waits([row], 'moment'))
    // 61 s before is another payment.
    expect(lookOne(booked('07:54:39'), [row])).toEqual({ kind: 'new' })
  })

  it('MATCH-12.14 row 6: two pending rows within 60 s wait together, neither proposed', () => {
    const first = recordOne(held())
    const second = recordOne(held({ position: 1, started: '2026-03-03 07:55:30' }))
    expect(lookOne(booked('07:55:40'), [second, first])).toEqual(waits([first, second], 'several'))
  })

  it('MATCH-12.14 row 7: a row at the same second completes; the near row stays for another line', () => {
    const near = recordOne(held({ started: '2026-03-03 07:55:20' }))
    const same = recordOne(held({ position: 1, started: '2026-03-03 07:55:40' }))
    const done = booked('07:55:40')
    expect(lookOne(done, [near, same])).toEqual({ kind: 'completes', pending: same })
    // A second line 15 s from the near row (and 35 s from the one taken) waits for it alone.
    const other = booked('07:55:05', { position: 6, balance: eur(46200) })
    const found = lookAll([done, other], [near, same])
    expect(found.get(done.ref)).toEqual({ kind: 'completes', pending: same })
    expect(found.get(other.ref)).toEqual(waits([near], 'moment'))
  })

  it('MATCH-12.14 row 8: two lines each 20 s from one pending row both wait, neither proposed', () => {
    const row = recordOne(held())
    const before = booked('07:54:52')
    const after = booked('07:55:32', { position: 6, balance: eur(46200) })
    const found = lookAll([before, after], [row])
    expect(found.get(before.ref)).toEqual(waits([row], 'several'))
    expect(found.get(after.ref)).toEqual(waits([row], 'several'))
  })

  it('MATCH-12.14 row 9: a pending row already completed is no candidate', () => {
    const row = recordOne(held())
    const replaced = { ...row, state: 'replaced' as const }
    expect(lookOne(booked('07:55:40'), [replaced])).toEqual({ kind: 'new' })
    // Completed at its own second by a line of this review: another line 18 s away is new.
    const same = booked('07:55:12')
    const near = booked('07:55:30', { position: 6, balance: eur(46200) })
    const found = lookAll([same, near], [row])
    expect(found.get(same.ref)).toEqual({ kind: 'completes', pending: row })
    expect(found.get(near.ref)).toEqual({ kind: 'new' })
  })

  it('MATCH-12.14 row 10: within 60 s on another account, it is new', () => {
    const row = recordOne(held({}, HOLIDAY))
    expect(lookOne(booked('07:55:40'), [row])).toEqual({ kind: 'new' })
  })

  it('MATCH-12.14 row 11: within 60 s, an amount beyond pendingPercent is new', () => {
    const row = recordOne(held())
    // −42.00 € is 10.5 % from −38.00 €; −41.00 € (7.9 %) still waits.
    expect(lookOne(booked('07:55:40', { amount: eur(-4200) }), [row])).toEqual({ kind: 'new' })
    expect(lookOne(booked('07:55:40', { amount: eur(-4100) }), [row])).toEqual(
      waits([row], 'moment'),
    )
  })

  it('MATCH-12.14 row 12: within 60 s, another product is new', () => {
    const row = recordOne(held())
    expect(lookOne(booked('07:55:40', { product: 'Deposit' }), [row])).toEqual({ kind: 'new' })
  })

  it('MATCH-12.14 row 13: a pending row with no started time goes by its day, as before', () => {
    const row = recordOne(
      input(
        pdfLine({
          position: 0,
          state: 'pending',
          date: '2026-03-03',
          amount: eur(-3800),
          fee: eur(0),
          balance: null,
          text: 'Tankstelle Nord',
        }),
      ),
    )
    expect(lookOne(booked('07:55:40'), [row])).toEqual({ kind: 'completes', pending: row })
  })

  it('MATCH-12.14 row 14: a reverted line 30 s from a pending row waits, proposing to undo it', () => {
    const row = recordOne(held())
    const undone = input(
      { ...held({ position: 3, started: '2026-03-03 07:55:42' }).line, state: 'reverted' },
      { file_id: CSV_FILE_2 },
    )
    expect(lookOne(undone, [row])).toEqual(waits([row], 'moment', true))
  })

  it('MATCH-12.14 row 15: a pending row whose hold a day-only revert may be is left to its own second', () => {
    const row = recordOne(held())
    // The PDF lists the hold reverted, by its day only: it may be this hold's or a twin's.
    const revertedRow = recordOne(
      input(
        pdfLine({
          position: 3,
          state: 'reverted',
          date: '2026-03-03',
          amount: eur(-3800),
          fee: eur(0),
          balance: null,
          text: 'Tankstelle Nord',
        }),
      ),
      { state: 'skipped', transaction_id: null },
    )
    expect(lookOne(booked('07:55:32'), [row, revertedRow])).toEqual({ kind: 'new' })
    expect(lookOne(booked('07:55:12'), [row, revertedRow])).toEqual({
      kind: 'completes',
      pending: row,
    })
  })

  it('MATCH-02.5 MATCH-12.14 a line with no time of day is never measured by its time against a pending row', () => {
    // 01:00:00 in Berlin on 3 Mar is 00:00:00 UTC: a direct debit's synthetic time, a date only.
    const row = recordOne(held({ started: '2026-03-03 01:00:30' }))
    expect(lookOne(booked('01:00:00'), [row])).toEqual({ kind: 'new' })
    // A pending row at that synthetic time is not near a line 30 s later either.
    const dated = recordOne(held({ started: '2026-03-03 01:00:00' }))
    expect(lookOne(booked('01:00:30'), [dated])).toEqual({ kind: 'new' })
    // At the same synthetic second, it still completes, as before.
    expect(lookOne(booked('01:00:00'), [dated])).toEqual({ kind: 'completes', pending: dated })
    // An hour later, both with a time of day, it waits.
    const timed = recordOne(held({ started: '2026-03-03 02:00:30' }))
    expect(lookOne(booked('02:00:00'), [timed])).toEqual(waits([timed], 'moment'))
  })

  it('MATCH-12.14 a hold known to the CSV near and to the PDF by its day waits, never completes', () => {
    // The CSV's and the PDF's pending rows of one hold, on one transaction.
    const csvRow = recordOne(held())
    const pdfRow = recordOne(
      input(
        pdfLine({
          position: 0,
          state: 'pending',
          date: '2026-03-03',
          amount: eur(-3800),
          fee: eur(0),
          balance: null,
          text: 'Tankstelle Nord',
        }),
      ),
      { transaction_id: csvRow.transaction_id },
    )
    expect(lookOne(booked('07:55:40'), [csvRow, pdfRow])).toEqual(waits([csvRow], 'moment'))
  })

  it('MATCH-12.14 a reverted and a completed line near one pending row both wait for it', () => {
    const row = recordOne(held())
    const undone = input(
      { ...held({ position: 3, started: '2026-03-03 07:55:42' }).line, state: 'reverted' },
      { file_id: CSV_FILE_2 },
    )
    const done = booked('07:55:40')
    const found = lookAll([undone, done], [row])
    expect(found.get(undone.ref)).toEqual(waits([row], 'moment', true))
    expect(found.get(done.ref)).toEqual(waits([row], 'moment'))
  })
})

describe('holdsInReview: a pending line and a completed line started near (MATCH-12.14)', () => {
  const pendingIn = (file: typeof CSV_FILE, started: string) =>
    input(
      line({
        position: 0,
        started,
        completed: null,
        amount: eur(-3800),
        balance: null,
        state: 'pending',
        text: 'Tankstelle Nord',
      }),
      { file_id: file },
    )
  const completedIn = (file: typeof CSV_FILE, started: string) =>
    input(
      line({
        position: 4,
        started,
        completed: '2026-03-04 10:00:00',
        amount: eur(-3800),
        balance: eur(50000),
        text: 'Tankstelle Nord',
      }),
      { file_id: file },
    )
  const fileOf = (ref: string) => ref.slice(0, ref.indexOf(':'))
  const holds = (inputs: readonly KeyInput[], recorded: readonly ImportLine[] = []) => {
    const { keyed } = assignOccurrences(inputs)
    const lines = byRef(inputs)
    const found = lookUp(keyed, lines, recorded, DEFAULT_TOLERANCES, NO_POCKETS)
    return holdsInReview(
      keyed,
      lines,
      new Set(),
      DEFAULT_TOLERANCES,
      fileOf,
      found,
      recorded,
      () => new Set(),
    )
  }
  /** `lookUpReview` over the inputs, each file's lines and the copies of a line in other files told apart as the review tells them. */
  const review = (
    inputs: readonly KeyInput[],
    recorded: readonly ImportLine[] = [],
    left: (ref: string) => ReadonlySet<string> = () => new Set(),
  ) => {
    const { keyed, copies } = assignOccurrences(inputs)
    const copiesIn = new Map<string, Set<string>>()
    for (const copy of copies) {
      const line = inputs.find((i) => i.ref === copy)!
      const key = lineKeyOf(line.line, line.zone)
      const keeper = keyed.find((k) => k.line_key === key && k.account_id === line.account_id)!
      copiesIn.set(keeper.ref, (copiesIn.get(keeper.ref) ?? new Set()).add(line.file_id))
    }
    return lookUpReview(
      keyed,
      byRef(inputs),
      recorded,
      DEFAULT_TOLERANCES,
      NO_POCKETS,
      new Set(),
      fileOf,
      (ref) => copiesIn.get(ref) ?? new Set(),
      left,
      () => new Set(),
    )
  }

  it('MATCH-12.14 row 16: a staged pending line 28 s from a staged completed line waits for it', () => {
    const pending = pendingIn(CSV_FILE, '2026-03-03 07:55:12')
    const done = completedIn(CSV_FILE_2, '2026-03-03 07:55:40')
    const out = holds([pending, done])
    expect(out.maybe.get(pending.ref)).toEqual([{ ref: done.ref }])
    expect(out.held.size).toBe(0)
    expect(out.replacedBy.size).toBe(0)
    // At the same second, it is surely that line's.
    const same = completedIn(CSV_FILE_2, '2026-03-03 07:55:12')
    const sure = holds([pending, same])
    expect(sure.held.get(pending.ref)).toBe(same.ref)
    expect(sure.maybe.size).toBe(0)
  })

  it('MATCH-12.11 MATCH-12.14 a pending line 28 s from a recorded completed line waits, never recorded replaced', () => {
    const pending = pendingIn(CSV_FILE, '2026-03-03 07:55:12')
    const done = completedIn(CSV_FILE_2, '2026-03-03 07:55:40')
    const row = recordedAs(assignOccurrences([done]).keyed[0]!, done.line)
    const out = holds([pending], [row])
    expect(out.maybe.get(pending.ref)).toEqual([{ line: row }])
    expect(out.replacedBy.size).toBe(0)
    // At the same second, it is recorded replaced by it.
    const same = completedIn(CSV_FILE_2, '2026-03-03 07:55:12')
    const sameRow = recordedAs(assignOccurrences([same]).keyed[0]!, same.line)
    expect(holds([pending], [sameRow]).replacedBy.get(pending.ref)).toBe(sameRow)
  })
  it('MATCH-12.9 MATCH-12.14 a completed line is no candidate for a hold its own file still lists as pending', () => {
    // Export 2 lists the 07:55:12 hold still pending, and another payment completed 28 s later.
    const held = pendingIn(CSV_FILE, '2026-03-03 07:55:12')
    const row = recordedAs(assignOccurrences([held]).keyed[0]!, held.line)
    const again = pendingIn(CSV_FILE_2, '2026-03-03 07:55:12')
    const other = completedIn(CSV_FILE_2, '2026-03-03 07:55:40')
    const { found } = review([again, other], [row])
    expect(found.get(again.ref)).toEqual({ kind: 'seen', row })
    expect(found.get(other.ref)).toEqual({ kind: 'new' })
    // The rule is the 60 s window's only: at its own second the line completes it, as before.
    const same = completedIn(CSV_FILE_2, '2026-03-03 07:55:12')
    expect(review([again, same], [row]).found.get(same.ref)).toEqual({
      kind: 'completes',
      pending: row,
    })
    // Without its file listing the hold, the line still waits for it.
    expect(review([other], [row]).found.get(other.ref)).toMatchObject({
      kind: 'pending_ambiguous',
      reason: 'moment',
    })
  })

  it('MATCH-12.9 MATCH-12.14 a line is no candidate for a pending row its own file left staging as (a failed Import split, Save now, Import selected with the line unticked)', () => {
    // The file listed payment 1 pending (a commit took that line out of staging, recording it as
    // `row`) and payment 2 completed 28 s later, which is still staged: it is a new payment.
    const held = pendingIn(CSV_FILE, '2026-03-03 07:55:12')
    const row = recordedAs(assignOccurrences([held]).keyed[0]!, held.line)
    const other = completedIn(CSV_FILE, '2026-03-03 07:55:40')
    const left = (ref: string) =>
      ref === other.ref ? new Set([row.id as string]) : new Set<string>()
    expect(review([other], [row], left).found.get(other.ref)).toEqual({ kind: 'new' })
    // Without the file's `left_lines`, it waits for the row (the guard lost).
    expect(review([other], [row]).found.get(other.ref)).toMatchObject({
      kind: 'pending_ambiguous',
      reason: 'moment',
    })
    // A reverted line of the file does not propose deleting the pending row either.
    const undone = input(
      line({
        position: 5,
        started: '2026-03-03 07:55:40',
        completed: null,
        amount: eur(-3800),
        balance: null,
        state: 'reverted',
        text: 'Tankstelle Nord',
      }),
      { file_id: CSV_FILE },
    )
    expect(review([undone], [row]).found.get(undone.ref)).toMatchObject({
      kind: 'pending_ambiguous',
      reverted: true,
    })
    const kept = review([undone], [row], (ref) =>
      ref === undone.ref ? new Set([row.id as string]) : new Set<string>(),
    )
    expect(kept.found.get(undone.ref)).toEqual({ kind: 'new' })
    // The same second still completes it, as before.
    const same = completedIn(CSV_FILE, '2026-03-03 07:55:12')
    expect(
      review([same], [row], (ref) =>
        ref === same.ref ? new Set([row.id as string]) : new Set<string>(),
      ).found.get(same.ref),
    ).toEqual({ kind: 'completes', pending: row })
  })

  it('MATCH-12.3 MATCH-12.9 a PDF listing one of two equal holds still pending leaves both to its other line, as before', () => {
    // Two coffees of −2.80 € on 3 Mar, each recorded pending from the CSV.
    const coffee = (position: number, started: string) =>
      input(
        line({
          position,
          started,
          completed: null,
          amount: eur(-280),
          balance: null,
          state: 'pending',
          text: 'Coffee Bar',
        }),
      )
    const rows = [coffee(0, '2026-03-03 08:00:00'), coffee(1, '2026-03-03 15:00:00')].map((i) =>
      recordedAs(assignOccurrences([i]).keyed[0]!, i.line),
    )
    // A later PDF lists one of them still pending, and the other completed or reverted.
    const pdfCoffee = (position: number, over: Partial<ParsedLine>) =>
      input(
        pdfLine({
          position,
          date: '2026-03-03',
          amount: eur(-280),
          fee: eur(0),
          balance: null,
          text: 'Coffee Bar',
          ...over,
        }),
      )
    const still = pdfCoffee(0, { state: 'pending' })
    const booked = pdfCoffee(1, { date: '2026-03-04', balance: eur(50000) })
    const undone = pdfCoffee(2, { state: 'reverted' })
    const done = review([still, booked], rows).found
    expect(done.get(still.ref)?.kind).toBe('bridged')
    // Which hold the PDF still lists is told only by order: both stay offered, none completed.
    expect(done.get(booked.ref)).toEqual({
      kind: 'pending_ambiguous',
      pending: rows,
      reverted: false,
      reason: 'several',
    })
    expect(review([still, undone], rows).found.get(undone.ref)).toEqual({
      kind: 'pending_ambiguous',
      pending: rows,
      reverted: true,
      reason: 'several',
    })
  })

  it('MATCH-12.14 a completed line that holds a staged pending line at its own second proposes no row near it', () => {
    const recordedHold = pendingIn(CSV_FILE, '2026-03-03 07:55:12')
    const row = recordedAs(assignOccurrences([recordedHold]).keyed[0]!, recordedHold.line)
    // Export 1, left staged: a pending line at 07:55:40; export 2: its completed line.
    const staged = pendingIn(CSV_FILE, '2026-03-03 07:55:40')
    const done = completedIn(CSV_FILE_2, '2026-03-03 07:55:40')
    const { found, holds: out } = review([staged, done], [row])
    expect(out.held.get(staged.ref)).toBe(done.ref)
    expect(found.get(done.ref)).toEqual({ kind: 'new' })
    // Without the staged pending line, it waits for the recorded row near it.
    expect(review([done], [row]).found.get(done.ref)).toMatchObject({ reason: 'moment' })
  })

  it('MATCH-12.9 MATCH-12.14 a staged pending line whose copy sits in the completed line’s file is not waiting for it', () => {
    // Export 1: payment 1 pending. Export 2: payment 1 still pending, payment 2 completed 28 s later.
    const first = pendingIn(CSV_FILE, '2026-03-03 07:55:12')
    const copy = input({ ...first.line, position: 1 }, { file_id: CSV_FILE_2 })
    const second = completedIn(CSV_FILE_2, '2026-03-03 07:55:40')
    const { holds: out } = review([first, copy, second])
    expect(out.maybe.size).toBe(0)
    expect(out.held.size).toBe(0)
    // Without the copy, payment 1 waits for the near line.
    expect(review([first, second]).holds.maybe.get(first.ref)).toEqual([{ ref: second.ref }])
  })

  it('MATCH-12.14 a staged pending line is not near a completed line that completes a recorded row at its own second', () => {
    const recordedHold = pendingIn(CSV_FILE, '2026-03-03 07:55:40')
    const row = recordedAs(assignOccurrences([recordedHold]).keyed[0]!, recordedHold.line)
    const staged = input({ ...pendingIn(CSV_FILE, '2026-03-03 07:55:12').line, position: 2 })
    const done = completedIn(CSV_FILE_2, '2026-03-03 07:55:40')
    const { found, holds: out } = review([staged, done], [row])
    expect(found.get(done.ref)).toEqual({ kind: 'completes', pending: row })
    expect(out.maybe.size).toBe(0)
  })
})
