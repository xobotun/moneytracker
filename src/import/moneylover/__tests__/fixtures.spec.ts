import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readStatement } from '../../detect'
import { ML_BANK_LINES, ML_CASES, ML_WORLD } from './mlWorld'

const dir = join(__dirname, 'fixtures')
const bytes = (name: string) => readFileSync(join(dir, name))
const EXPORTS = ['export-1.csv', 'export-2.csv', 'export-older.csv', 'export-partial.csv']

describe('MoneyLover fixtures', () => {
  it.each(EXPORTS)('MLOVER-01.1 %s starts with a BOM and has CRLF line ends', (name) => {
    const b = bytes(name)
    expect([...b.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    expect(b.toString('utf8')).toContain('\r\n')
    expect(b.toString('utf8').replace(/\r\n/g, '')).not.toMatch(/[\r\n]/)
  })

  it('MLOVER-01.1 export-shuffled.csv has no BOM and no CRLF, a lower-case header', () => {
    const b = bytes('export-shuffled.csv')
    expect([...b.subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf])
    expect(b.toString('utf8')).not.toContain('\r')
    expect(b.toString('utf8').split('\n')[0]).toBe(b.toString('utf8').split('\n')[0]!.toLowerCase())
  })

  it('not-moneylover.csv has eight of the nine columns', () => {
    const header = bytes('not-moneylover.csv').toString('utf8').split('\r\n')[0]!.replace('﻿', '')
    expect(header.split(',')).toHaveLength(8)
  })

  it('bank-main-card.csv reads as revolut-csv, one line per bank line, the ATM line of kind atm', async () => {
    const b = bytes(ML_WORLD.bankFile)
    const bytesBuf = b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
    const read = await readStatement({ name: ML_WORLD.bankFile, bytes: bytesBuf })
    expect(read.format).toBe('revolut-csv')
    expect(read.note).toBeNull()
    expect(read.lines).toHaveLength(ML_BANK_LINES.length)
    expect(read.lines.filter((l) => l.kind === 'atm')).toHaveLength(1)
    expect(read.lines.every((l) => l.state === 'completed')).toBe(true)
    read.lines.forEach((l, i) => {
      const want = ML_BANK_LINES[i]!
      expect(l.completed).toBe(`${want.day} 12:00:00`)
      expect(l.amount.value).toBe(want.amount)
    })
  })

  it('every ID that ML_CASES names is in export-1.csv', () => {
    const ids = new Set(
      bytes('export-1.csv')
        .toString('utf8')
        .split('\r\n')
        .slice(1)
        .filter((l) => l !== '')
        .map((l) => Number(l.split(',')[0])),
    )
    for (const [name, rows] of Object.entries(ML_CASES)) {
      for (const id of rows) expect(ids.has(id), `${name}: ${id}`).toBe(true)
    }
  })
})
