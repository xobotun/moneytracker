import { describe, expect, it } from 'vitest'
import { moneyloverCsv } from '../reader'

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
const bytesOf = (t: string) => new TextEncoder().encode(t).buffer as ArrayBuffer
const read = (t: string) => moneyloverCsv.read({ name: 'x.csv', bytes: bytesOf(t) }, t, null)
const recognises = (t: string) =>
  moneyloverCsv.recognises({ name: 'x.csv', bytes: bytesOf(t) }, t, null)
/** One row: id, note, amount, category, date, exclude. Quote a field yourself when it needs it. */
const row = (note: string, amount: string, category: string, date = '10/11/2026', ex = 'false') =>
  `1,${note},${amount},${category},Wallet,EUR,${date},,${ex}`
const csv = (...rows: string[]) => [HEADER, ...rows].join('\n')

describe('moneyloverCsv edges', () => {
  it('MLOVER-01.1 recognises with and without a BOM, with CRLF or LF', async () => {
    const body = csv(row('Lunch', '-5.00', 'Food'))
    for (const t of [
      body,
      '﻿' + body,
      body.replace(/\n/g, '\r\n'),
      '﻿' + body.replace(/\n/g, '\r\n'),
    ]) {
      expect(recognises(t)).toBe(true)
      const f = await read(t)
      expect(f.lines).toHaveLength(1)
      expect(f.lines[0]!.text).toBe('Lunch')
    }
  })

  it('MLOVER-01.1 recognises a header missing a column no more, and one with an extra column still', () => {
    expect(recognises(HEADER.replace(',Event', '') + '\n')).toBe(false)
    expect(recognises(HEADER + ',Extra\n')).toBe(true)
    expect(recognises('')).toBe(false)
    expect(recognises('Date,Amount\n01/01/2026,5\n')).toBe(false)
  })

  it('MLOVER-01.1 does not recognise a Revolut CSV or a random CSV', () => {
    expect(
      recognises(
        'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance\n',
      ),
    ).toBe(false)
    expect(recognises('a,b,c\n1,2,3\n')).toBe(false)
  })

  it('MLOVER-01.1 reads quoted fields with commas, doubled quotes and newlines whole', async () => {
    const f = await read(csv(row('"Dinner, with ""Ann""\nand Bob"', '-12.50', '"Eating, out"')))
    expect(f.lines).toHaveLength(1)
    expect(f.lines[0]!.text).toBe('Dinner, with "Ann"\nand Bob')
    expect(f.lines[0]!.ml!.category).toBe('Eating, out')
    expect(f.lines[0]!.raw['Note']).toBe('Dinner, with "Ann"\nand Bob')
    expect(f.note).toBeNull()
  })

  it('MLOVER-01.1 reads an empty note and an empty-note-only file', async () => {
    const f = await read(csv(row('', '-3.00', 'Food')))
    expect(f.lines[0]!.text).toBe('')
    expect(f.lines[0]!.ml).toMatchObject({ transfer: null, adjustment: false })
  })

  it('MLOVER-01.1 keeps the amount at its written scale and sign', async () => {
    const f = await read(
      csv(
        row('a', '-0.5', 'C'),
        row('b', '1234.5', 'C'),
        row('c', '0', 'C'),
        row('d', '-0.00', 'C'),
        row('e', '7', 'C'),
        row('f', '-12.40', 'C'),
      ),
    )
    const a = f.lines.map((l) => l.amount)
    expect(a[0]).toMatchObject({ value: -5, scale: 1 })
    expect(a[1]).toMatchObject({ value: 12345, scale: 1 })
    expect(a[2]).toMatchObject({ value: 0, scale: 0 })
    expect(a[3]!.value === 0).toBe(true)
    expect(a[4]).toMatchObject({ value: 7, scale: 0 })
    expect(a[5]).toMatchObject({ value: -1240, scale: 2 })
  })

  it('MLOVER-01.2 leaves out an amount with a thousands separator or three decimals', async () => {
    const f = await read(
      csv(row('a', '"1,234.50"', 'C'), row('b', '1.234', 'C'), row('ok', '1.5', 'C')),
    )
    expect(f.lines.map((l) => l.text)).toEqual(['ok'])
    expect(f.note).toMatch(/^2 rows not read: /)
  })

  it('MLOVER-01.2 leaves out a row with a missing or an extra field and stages the rest', async () => {
    const f = await read(
      csv(row('ok', '-1', 'C'), '2,short,-1,C,Wallet', row('ok2', '-2', 'C') + ',surplus'),
    )
    expect(f.lines.map((l) => l.text)).toEqual(['ok'])
    expect(f.note).toMatch(/row 3/)
    expect(f.note).toMatch(/row 4/)
  })

  it('MLOVER-01.2 reads a one-digit day and month, refuses a wrong shape', async () => {
    const f = await read(
      csv(
        row('a', '1', 'C', '1/2/2026'),
        row('b', '1', 'C', '2026-02-01'),
        row('c', '1', 'C', '29/02/2028'),
      ),
    )
    expect(f.lines.map((l) => l.date)).toEqual(['2026-02-01', '2028-02-29'])
    expect(f.period).toEqual({ from: '2026-02-01', to: '2028-02-29' })
  })

  it('MLOVER-04.3 sides by note in any letter case and with leading spaces', async () => {
    const f = await read(
      csv(
        row('SEND TO A', '-1', 'T'),
        row('  send to B', '-1', 'T'),
        row('RECEIVED FROM C', '1', 'U'),
        row('   Received From D', '1', 'U'),
        row('Send toX', '-1', 'Z'),
        row('Sendto X', '-1', 'Z'),
      ),
    )
    expect(f.lines.map((l) => l.ml!.transfer)).toEqual([
      'send',
      'send',
      'receive',
      'receive',
      null,
      null,
    ])
    expect(f.lines.map((l) => l.kind)).toEqual([
      'transfer',
      'transfer',
      'transfer',
      'transfer',
      'other',
      'other',
    ])
  })

  it('MLOVER-04.3 two categories both holding "Send to" rows learn no category', async () => {
    const f = await read(
      csv(
        row('Send to A', '-1', 'T1'),
        row('Send to B', '-1', 'T2'),
        row('Coffee', '-2', 'T1'),
        row('Tea', '-2', 'T2'),
      ),
    )
    expect(f.lines.map((l) => l.ml!.transfer_category)).toEqual([false, false, false, false])
    expect(f.lines.map((l) => l.kind)).toEqual(['transfer', 'transfer', 'other', 'other'])
  })

  it('MLOVER-04.3 a learned category without the note is one-sided, by sign; zero gets no side', async () => {
    const f = await read(
      csv(
        row('Send to A', '-1', 'Out'),
        row('Received from A', '1', 'In'),
        row('', '-4', 'Out'),
        row('x', '9', 'In'),
        row('y', '0', 'In'),
        row('z', '3', 'Out'),
        row('plain', '-3', 'Food'),
      ),
    )
    const l = f.lines
    expect(l[2]!.ml).toMatchObject({ transfer_category: true, transfer: 'send' })
    expect(l[3]!.ml).toMatchObject({ transfer_category: true, transfer: 'receive' })
    expect(l[4]!.ml).toMatchObject({ transfer_category: true, transfer: null })
    expect(l[4]!.kind).toBe('other')
    expect(l[5]!.ml).toMatchObject({ transfer_category: true, transfer: 'receive' })
    expect(l[2]!.kind).toBe('transfer')
    expect(l[6]!.ml).toMatchObject({ transfer_category: false, transfer: null })
  })

  it('MLOVER-04.3 a category is learned per file, not remembered across reads', async () => {
    await read(csv(row('Send to A', '-1', 'Out')))
    const f = await read(csv(row('Coffee', '-1', 'Out')))
    expect(f.lines[0]!.ml).toMatchObject({ transfer_category: false, transfer: null })
  })

  it('MLOVER-08.1 Adjust Balance in any case, only when the whole note', async () => {
    const f = await read(
      csv(
        row('ADJUST BALANCE', '5', 'C'),
        row('adjust balance', '5', 'C'),
        row('"  Adjust Balance  "', '5', 'C'),
        row('Adjust Balances', '5', 'C'),
        row('Adjust', '5', 'C'),
      ),
    )
    expect(f.lines.map((l) => l.ml!.adjustment)).toEqual([true, true, true, false, false])
  })

  it('MLOVER-08.1 MLOVER-04.3 an Adjust Balance row in a learned transfer category is never a transfer side', async () => {
    const f = await read(
      csv(
        row('Send to Wallet', '-50.00', 'Money out'),
        row('Received from Main card', '50.00', 'Money in'),
        row('Adjust Balance', '-1.00', 'Money out'),
        row('adjust balance', '2.00', 'Money in'),
        row('Top-up', '-3.00', 'Money out'),
      ),
    )
    const l = f.lines
    for (const adjust of [l[2]!, l[3]!]) {
      expect(adjust.ml).toMatchObject({ adjustment: true, transfer_category: true, transfer: null })
      expect(adjust.kind).toBe('other')
    }
    // A row of the category without the note is still one-sided.
    expect(l[4]!.ml).toMatchObject({ adjustment: false, transfer: 'send' })
    expect(l[4]!.kind).toBe('transfer')
  })

  it('MLOVER-01.4 Exclude Report True, true and False stay in raw as written and change nothing else', async () => {
    const f = await read(
      csv(
        row('a', '-1', 'C', '10/11/2026', 'True'),
        row('b', '-1', 'C', '10/11/2026', 'true'),
        row('c', '-1', 'C', '10/11/2026', 'False'),
      ),
    )
    expect(f.lines.map((l) => l.raw['Exclude Report'])).toEqual(['True', 'true', 'False'])
    expect(f.lines.map((l) => l.state)).toEqual(['completed', 'completed', 'completed'])
    expect(f.lines.map((l) => l.ml)).toEqual([
      { category: 'C', transfer: null, transfer_category: false, adjustment: false },
      { category: 'C', transfer: null, transfer_category: false, adjustment: false },
      { category: 'C', transfer: null, transfer_category: false, adjustment: false },
    ])
  })

  it('MLOVER-01.1 finds columns by name in any order and letter case', async () => {
    const t =
      'date,EXCLUDE REPORT,currency,account,category,amount,note,id,event\n10/11/2026,false,EUR,Wallet,Food,-2.5,Tea,9,\n'
    expect(recognises(t)).toBe(true)
    const f = await read(t)
    expect(f.lines[0]).toMatchObject({
      product: 'Wallet',
      text: 'Tea',
      date: '2026-11-10',
      amount: { value: -25, scale: 1 },
    })
  })
})
