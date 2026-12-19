import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readStatement } from '../../detect'
import { dataFingerprint } from '../../fingerprint'
import { revolutCsv } from '../../revolutCsv'
import { moneyloverCsv } from '../reader'

const dir = join(__dirname, 'fixtures')
const bytesOfText = (t: string) => new TextEncoder().encode(t).buffer as ArrayBuffer
const fileOf = (name: string) => {
  const b = readFileSync(join(dir, name))
  return { name, bytes: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }
}
const textOf = (name: string) => new TextDecoder('utf-8').decode(fileOf(name).bytes)
const readFixture = (name: string) => moneyloverCsv.read(fileOf(name), textOf(name), null)

const HEADER = 'ID,Note,Amount,Category,Account,Currency,Date,Event,Exclude Report'
/** rows: [note, amount, category, date?] */
function literal(rows: [string, string, string, string?][]): string {
  return [
    HEADER,
    ...rows.map(
      ([n, a, c, d], i) => `${i + 1},${n},${a},${c},Wallet,EUR,${d ?? '10/11/2026'},,false`,
    ),
  ].join('\n')
}
const readText = (t: string) =>
  moneyloverCsv.read({ name: 'x.csv', bytes: bytesOfText(t) }, t, null)

describe('moneyloverCsv', () => {
  it('MLOVER-01.1 reads export-1 (BOM, CRLF) into one line per row with nine raw fields', async () => {
    const f = await readFixture('export-1.csv')
    // 29 rows; the last is dated 31/02/2026 (MLOVER-01.2).
    const rows = textOf('export-1.csv').trim().split(/\r?\n/).length - 2
    expect(f.format).toBe('moneylover-csv')
    expect(f.lines).toHaveLength(rows)
    expect(f.note).toMatch(/^1 row not read: row 30 \(/)
    expect(Object.keys(f.lines[0]!.raw)).toHaveLength(9)
    expect(f.lines[0]).toMatchObject({
      source: 'moneylover-csv',
      product: 'Main card',
      currency: 'EUR',
      date: '2026-11-12',
      started: null,
      completed: null,
      balance: null,
      state: 'completed',
      pocket: null,
      pdf: null,
      text: 'Lunch',
      type: 'Eating out',
      kind: 'other',
      amount: { value: -800, scale: 2, currency: 'EUR' },
      fee: { value: 0, currency: 'EUR' },
      ml: { category: 'Eating out', transfer: null, transfer_category: false, adjustment: false },
    })
    expect(f.hints.file_name).toBe('export-1.csv')
    expect(Object.values(f.balance_models).every((m) => m === 'none')).toBe(true)
    expect(f.period!.from <= f.period!.to).toBe(true)
  })

  it('MLOVER-01.1 reads the shuffled export as the same lines, position aside', async () => {
    const a = await readFixture('export-1.csv')
    const b = await readFixture('export-shuffled.csv')
    const strip = (l: (typeof a.lines)[number]) => ({ ...l, position: 0, raw: { ...l.raw } })
    expect(b.lines.map(strip)).toEqual(a.lines.map(strip))
  })

  it('MLOVER-01.1 recognises only its own header', async () => {
    const ml = fileOf('export-1.csv')
    expect(moneyloverCsv.recognises(ml, textOf('export-1.csv'), null)).toBe(true)
    expect(revolutCsv.recognises(ml, textOf('export-1.csv'), null)).toBe(false)
    const bank = fileOf('bank-main-card.csv')
    expect(moneyloverCsv.recognises(bank, textOf('bank-main-card.csv'), null)).toBe(false)
    expect((await readStatement(bank)).format).toBe('revolut-csv')
    const other = await readStatement(fileOf('not-moneylover.csv'))
    expect(other.format).toBe('unknown')
    expect(other.note).toBe('Not recognised')
  })

  it('MLOVER-01.2 leaves out a row dated 31/02/2026 and names it in the note', async () => {
    const f = await readText(
      literal([
        ['Ok', '-1.00', 'A'],
        ['Bad', '-2.00', 'A', '31/02/2026'],
      ]),
    )
    expect(f.lines).toHaveLength(1)
    expect(f.note).toMatch(/^1 row not read: row 3 \(/)
  })

  it('MLOVER-01.2 leaves out amounts written 12,40 or abc', async () => {
    const f = await readText(
      literal([
        ['Ok', '-1.00', 'A'],
        ['B', '"12,40"', 'A'],
        ['C', 'abc', 'A'],
      ]),
    )
    expect(f.lines).toHaveLength(1)
    expect(f.note).toMatch(/^2 rows not read: row 3 \(.*\); row 4 \(/)
  })

  it('MLOVER-01.2 an export of unreadable rows is readable with no lines', async () => {
    const f = await readText(literal([['B', 'abc', 'A']]))
    expect(f.lines).toEqual([])
    expect(f.period).toBeNull()
    expect(f.note).toMatch(/^1 row not read/)
  })

  it('MLOVER-04.3 reads the side of a note in any letter case, trimmed', async () => {
    const f = await readText(
      literal([
        ['Send to Wallet', '-5.00', 'Out'],
        ['received from wallet', '5.00', 'In'],
        ['Send to Kids wallet ', '-5.00', 'Out'],
        ['SEND TO X', '-1.00', 'Out'],
        ['RECEIVED FROM X', '1.00', 'In'],
      ]),
    )
    expect(f.lines.map((l) => l.ml!.transfer)).toEqual([
      'send',
      'receive',
      'send',
      'send',
      'receive',
    ])
    expect(f.lines.every((l) => l.kind === 'transfer')).toBe(true)
  })

  it('MLOVER-04.3 learns the transfer categories: export-1 Money out rows all count', async () => {
    const f = await readFixture('export-1.csv')
    const out = f.lines.filter((l) => l.ml!.category === 'Money out')
    expect(out.length).toBeGreaterThan(3)
    expect(out.every((l) => l.ml!.transfer_category)).toBe(true)
    const topUp = f.lines.find((l) => l.text === 'Pocket top-up')!
    expect(topUp.ml).toMatchObject({ transfer_category: true, transfer: 'send' })
    expect(topUp.kind).toBe('transfer')
    const lunch = f.lines.find((l) => l.text === 'Lunch')!
    expect(lunch.ml!.transfer_category).toBe(false)
  })

  it('MLOVER-04.3 a one-sided received row in the receive category is a receive by its sign', async () => {
    const f = await readText(
      literal([
        ['Received from A', '5.00', 'In'],
        ['Bonus', '7.00', 'In'],
      ]),
    )
    expect(f.lines[1]!.ml).toMatchObject({ transfer_category: true, transfer: 'receive' })
  })

  it('MLOVER-04.3 send rows in two categories are still send but learn none', async () => {
    const f = await readText(
      literal([
        ['Send to A', '-5.00', 'Out1'],
        ['Send to B', '-5.00', 'Out2'],
        ['Other', '-1.00', 'Out1'],
        ['Other', '-1.00', 'Out2'],
        ['Received from A', '5.00', 'In'],
      ]),
    )
    expect(f.lines.slice(0, 2).map((l) => l.ml!.transfer)).toEqual(['send', 'send'])
    expect(f.lines[2]!.ml).toMatchObject({ transfer: null, transfer_category: false })
    expect(f.lines[3]!.ml).toMatchObject({ transfer: null, transfer_category: false })
    expect(f.lines[4]!.ml!.transfer_category).toBe(true)
  })

  it('MLOVER-08.1 marks Adjust Balance, trimmed and in any case, but not a longer note', async () => {
    const f = await readText(
      literal([
        ['Adjust Balance', '1.00', 'A'],
        [' adjust balance ', '1.00', 'A'],
        ['Adjust Balance later', '1.00', 'A'],
      ]),
    )
    expect(f.lines.map((l) => l.ml!.adjustment)).toEqual([true, true, false])
  })

  it('MLOVER-01.4 keeps the event in raw only', async () => {
    const f = await readFixture('export-1.csv')
    const l = f.lines.find((x) => x.raw['Event'] === 'Weekend trip')!
    expect(l.raw['Event']).toBe('Weekend trip')
    expect(JSON.stringify([l.text, l.type, l.ml])).not.toContain('Weekend trip')
  })

  it('MLOVER-01.1 reads a quoted note holding a comma and a doubled quote whole', async () => {
    const f = await readText(
      `${HEADER}\n1,"Tea, ""green""",-3.00,Food,Wallet,EUR,10/11/2026,,false`,
    )
    expect(f.lines[0]!.text).toBe('Tea, "green"')
  })

  it('MLOVER-01.1 two exports equal but for one category have different fingerprints', async () => {
    const a = await readText(literal([['Tea', '-3.00', 'Food']]))
    const b = await readText(literal([['Tea', '-3.00', 'Drinks']]))
    expect(dataFingerprint(a)).not.toBe(dataFingerprint(b))
  })

  it('MLOVER-01.2 leaves out an amount beyond 2^53 without failing the file', async () => {
    const f = await readText(
      literal([
        ['Ok', '-1.00', 'A'],
        ['Big', '99999999999999999999.00', 'A'],
      ]),
    )
    expect(f.lines).toHaveLength(1)
    expect(f.note).toMatch(/^1 row not read: row 3 \(.*too large/)
  })

  it('MLOVER-01.2 numbers a row by its line in the file after an inner blank line', async () => {
    const t = `${HEADER}\n1,Ok,-1.00,A,Wallet,EUR,10/11/2026,,false\n\n2,Bad,abc,A,Wallet,EUR,10/11/2026,,false\n`
    const f = await readText(t)
    expect(f.lines).toHaveLength(1)
    expect(f.note).toMatch(/^1 row not read: row 4 \(/)
  })

  it('MLOVER-01.2 a date written 1/1/26 or with a month 13 is unread', async () => {
    const f = await readText(
      literal([
        ['A', '-1.00', 'A', '1/1/26'],
        ['B', '-1.00', 'A', '10/13/2026'],
        ['C', '-1.00', 'A'],
      ]),
    )
    expect(f.lines.map((l) => l.text)).toEqual(['C'])
    expect(f.note).toMatch(/^2 rows not read/)
  })
})
