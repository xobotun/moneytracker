import { describe, expect, it } from 'vitest'
import { dataFingerprint } from '../fingerprint'
import type { ParsedFile, ParsedLine } from '../types'
import { eur } from './fixtures'
import { csvInterest, pdfLine } from './keyFixtures'

// Every value is made up. One false-duplicate case per field the fingerprint holds (STMT-01.15):
// the same statement with that field changed is another statement.

function fileOf(over: Partial<ParsedFile> = {}, lines?: ParsedLine[]): ParsedFile {
  return {
    format: 'revolut-pdf',
    lines: lines ?? [pdfLine(), pdfLine({ date: '2026-01-05', amount: eur(-500) })],
    note: null,
    period: { from: '2026-01-01', to: '2026-01-31' },
    hints: {
      iban: 'AM00TEST0000000001',
      card: null,
      currency: 'EUR',
      file_name: 'a.pdf',
      pockets: [],
      first_balance: eur(10000),
      holders: ['Anna Example', 'Bea Example'],
    },
    balance_models: {},
    ...over,
  }
}

const withHints = (h: Partial<ParsedFile['hints']>) =>
  fileOf({ hints: { ...fileOf().hints, ...h } })
const withFirst = (over: Partial<ParsedLine>) =>
  fileOf({}, [pdfLine(over), pdfLine({ date: '2026-01-05', amount: eur(-500) })])

describe('dataFingerprint', () => {
  it('STMT-01.15 is the same for the same statement in another file, order and layout', () => {
    const a = fileOf()
    const b = fileOf({
      lines: [...a.lines]
        .reverse()
        .map((l, i) => ({
          ...l,
          position: i + 9,
          pdf: { ...l.pdf!, area: { page: 2, top: 1, bottom: 2 } },
        })),
      hints: { ...a.hints, file_name: 'other.pdf', holders: ['Bea Example', 'Anna Example'] },
    })
    expect(dataFingerprint(b)).toBe(dataFingerprint(a))
  })

  it.each<[string, ParsedFile]>([
    ['the format', fileOf({ format: 'revolut-csv' })],
    ['the period', fileOf({ period: { from: '2026-01-01', to: '2026-02-28' } })],
    ['the holders', withHints({ holders: ['Anna Example'] })],
    ['the IBAN', withHints({ iban: 'AM00TEST0000000002' })],
    ['the card', withHints({ card: '1234' })],
    ['the currency', withHints({ currency: 'USD' })],
    ['the first balance', withHints({ first_balance: eur(10001) })],
    ['a line more', fileOf({}, [...fileOf().lines, pdfLine({ date: '2026-01-09' })])],
    ['a line less', fileOf({}, [pdfLine()])],
    ['a pocket', withFirst({ pocket: 'Holiday' })],
    ['a balance', withFirst({ balance: eur(44208) })],
    ['a fee', withFirst({ fee: eur(16) })],
    ['a state', withFirst({ state: 'pending' })],
    ['an amount', withFirst({ amount: eur(-1494) })],
    ['a kind', withFirst({ kind: 'atm' })],
    ['a text', withFirst({ text: 'Another place' })],
    ['a PDF fee', withFirst({ pdf: { ...pdfLine().pdf!, fee: eur(99) } })],
    ['a PDF purchase', withFirst({ pdf: { ...pdfLine().pdf!, purchase: eur(1500) } })],
  ])('STMT-01.15 differs when %s differs', (_what, other) => {
    expect(dataFingerprint(other)).not.toBe(dataFingerprint(fileOf()))
  })

  it('STMT-01.15 a CSV and a PDF holding alike lines are not equal', () => {
    const csv = fileOf({ format: 'revolut-csv' }, [csvInterest()])
    const pdf = fileOf({ format: 'revolut-pdf' }, [csvInterest()])
    expect(dataFingerprint(csv)).not.toBe(dataFingerprint(pdf))
  })

  it('STMT-01.15 a file with no line has none', () => {
    expect(dataFingerprint(fileOf({}, []))).toBeNull()
  })
})
