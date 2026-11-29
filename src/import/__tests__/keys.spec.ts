import { describe, it, expect } from 'vitest'
import { nameBasedId, asUuid } from '@/db/uuid'
import {
  DEFAULT_ZONE,
  assignOccurrences,
  chooseZone,
  importLineId,
  importTransactionId,
  instantOfWall,
  isSyntheticTime,
  lineAt,
  lineKeyOf,
  lookUp,
  rawOf,
} from '../keys'
import { DEFAULT_TOLERANCES } from '../tolerances'
import type { ParsedLine } from '../types'
import { eur, line } from './fixtures'
import {
  BERLIN,
  CSV_FILE,
  CSV_FILE_2,
  CURRENT,
  HOLIDAY,
  RAINY,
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
    expect(DEFAULT_ZONE).toBe('Europe/Berlin')
  })

  it('keys a line in the repeated hour the same way twice', () => {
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

  it('tells a synthetic time', () => {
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
    const found = lookUp(keyed, byRef(inputs), rows, DEFAULT_TOLERANCES)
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
    const found = lookUp(keyed, byRef(inputs), rows, DEFAULT_TOLERANCES)
    expect(found.get(keyed[0]!.ref)).toEqual({ kind: 'new' })
    expect(found.get(keyed[1]!.ref)).toEqual({ kind: 'seen', row: rows[1] })
  })

  it('derives line and transaction ids from their parts', () => {
    const id = importLineId('revolut-csv', CURRENT, COMPLETED_KEY, 1)
    expect(id).toBe(nameBasedId('import_line', 'revolut-csv', CURRENT, COMPLETED_KEY, '1'))
    expect(importLineId('revolut-csv', CURRENT, COMPLETED_KEY, 2)).not.toBe(id)
    expect(importLineId('revolut-pdf', CURRENT, COMPLETED_KEY, 1)).not.toBe(id)
    expect(importLineId('revolut-csv', HOLIDAY, COMPLETED_KEY, 1)).not.toBe(id)
    const small = asUuid('0194a000-0000-7000-8000-000000000001')
    const large = asUuid('f194a000-0000-7000-8000-000000000001')
    expect(importTransactionId([small])).toBe(nameBasedId('import_transaction', small))
    expect(importTransactionId([large, small])).toBe(nameBasedId('import_transaction', small))
    expect(importTransactionId([small, large])).toBe(importTransactionId([large, small]))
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
    expect(lookUp(nKeyed, byRef([near]), [row], DEFAULT_TOLERANCES).get(near.ref)).toEqual({
      kind: 'completes',
      pending: row,
    })
    const far = completed(-900)
    const { keyed: fKeyed } = assignOccurrences([far])
    expect(lookUp(fKeyed, byRef([far]), [row], DEFAULT_TOLERANCES).get(far.ref)).toEqual({
      kind: 'new',
    })
    // Another second, or the other sign, is another line.
    const later = input(line({ ...near.line, started: '2026-01-28 08:03:30' }), {
      file_id: CSV_FILE_2,
    })
    const { keyed: lKeyed } = assignOccurrences([later])
    expect(lookUp(lKeyed, byRef([later]), [row], DEFAULT_TOLERANCES).get(later.ref)).toEqual({
      kind: 'new',
    })
    const refund = completed(810)
    const { keyed: rKeyed } = assignOccurrences([refund])
    expect(lookUp(rKeyed, byRef([refund]), [row], DEFAULT_TOLERANCES).get(refund.ref)).toEqual({
      kind: 'new',
    })
    // The pending line itself, in a later export that still holds it, is seen.
    const again = input(pendingLine({ position: 3 }), { file_id: CSV_FILE_2 })
    const { keyed: aKeyed } = assignOccurrences([again])
    expect(lookUp(aKeyed, byRef([again]), [row], DEFAULT_TOLERANCES).get(again.ref)).toEqual({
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
    expect(lookUp(keyed, byRef([done]), [joined], DEFAULT_TOLERANCES).get(done.ref)).toEqual({
      kind: 'completes',
      pending: joined,
    })
    // A pending row already replaced by its completed line is not completed again.
    const replaced = { ...joined, state: 'replaced' as const, replaced_by: keyed[0]!.id }
    expect(lookUp(keyed, byRef([done]), [replaced], DEFAULT_TOLERANCES).get(done.ref)).toEqual({
      kind: 'new',
    })
  })

  it('a reverted line proposes undoing its pending row', () => {
    const pending = input(pendingLine())
    const { keyed: pKeyed } = assignOccurrences([pending])
    const row = recordedAs(pKeyed[0]!, pending.line)
    const reverted = input(pendingLine({ state: 'reverted' }), { file_id: CSV_FILE_2 })
    const { keyed } = assignOccurrences([reverted])
    expect(lookUp(keyed, byRef([reverted]), [row], DEFAULT_TOLERANCES).get(reverted.ref)).toEqual({
      kind: 'pending_reverted',
      pending: row,
    })
    // Recorded once (Task 18 records it as ignored), a later export sees it.
    const skipped = recordedAs(keyed[0]!, reverted.line, { state: 'skipped', transaction_id: null })
    expect(
      lookUp(keyed, byRef([reverted]), [row, skipped], DEFAULT_TOLERANCES).get(reverted.ref),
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
    const found = lookUp(keyed, byRef([far, near]), [row], DEFAULT_TOLERANCES)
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
      return lookUp(keyed, byRef([i]), [row], DEFAULT_TOLERANCES).get(i.ref)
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

    // Now its account is not decided: the caller keys it under the first pocket.
    const now = input(unnamed, { account_id: HOLIDAY })
    const all = [named, rainy, now]
    const { keyed } = assignOccurrences(all)
    const found = lookUp(keyed, byRef(all), [skipped], DEFAULT_TOLERANCES)
    expect(found.get(now.ref)).toEqual({ kind: 'seen', row: skipped })
    // A line of another file is not looked up under this file's pockets.
    const elsewhere = input(unnamed, { account_id: HOLIDAY, file_id: CSV_FILE_2 })
    const { keyed: oKeyed } = assignOccurrences([elsewhere])
    expect(
      lookUp(oKeyed, byRef([elsewhere]), [skipped], DEFAULT_TOLERANCES).get(elsewhere.ref),
    ).toEqual({ kind: 'new' })
  })

  it('chooses the zone the recorded keys were made under', () => {
    const YEREVAN = 'Asia/Yerevan'
    const lines = [1, 2, 3, 4].map((d) =>
      line({ started: `2026-01-0${d} 10:00:0${d}`, completed: `2026-01-0${d} 12:00:00` }),
    )
    const keysUnder = (zone: string, ls: readonly ParsedLine[]) =>
      new Set(ls.map((l) => lineKeyOf(l, zone)))

    expect(chooseZone(lines, [BERLIN, YEREVAN], keysUnder(YEREVAN, lines.slice(0, 3)))).toEqual({
      zone: YEREVAN,
      source: 'overlap',
    })
    // Fewer than three in common: the default.
    expect(chooseZone(lines, [BERLIN, YEREVAN], keysUnder(YEREVAN, lines.slice(0, 2)))).toEqual({
      zone: DEFAULT_ZONE,
      source: 'default',
    })
    // Under the default as many as under the candidate: the default, found by overlap.
    const both = new Set([
      ...keysUnder(YEREVAN, lines.slice(0, 3)),
      ...keysUnder(BERLIN, lines.slice(0, 3)),
    ])
    expect(chooseZone(lines, [YEREVAN], both)).toEqual({ zone: DEFAULT_ZONE, source: 'overlap' })
    // Nothing in common.
    expect(chooseZone(lines, [BERLIN, YEREVAN], new Set())).toEqual({
      zone: DEFAULT_ZONE,
      source: 'default',
    })
    // Only completed keys count.
    const pending = lines.map((l) => ({
      ...l,
      state: 'pending' as const,
      completed: null,
      balance: null,
    }))
    expect(chooseZone(pending, [YEREVAN], keysUnder(YEREVAN, pending))).toEqual({
      zone: DEFAULT_ZONE,
      source: 'default',
    })
  })
})
