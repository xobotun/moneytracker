import { describe, expect, it } from 'vitest'
import { asUuid, type UUID } from '@/db/uuid'
import {
  foldKeyOf,
  foldPartRows,
  isLineByLine,
  memberKey,
  partKeyOf,
  partsOf,
  type FoldFile,
  type PartSection,
} from '../parts'
import type { PartView } from '../types'
import { line } from './fixtures'

const FILE = asUuid('0194a000-0000-7000-8000-000000000001')
const deposit = (pocket: string | null) =>
  line({ product: 'Deposit', pocket, text: pocket ? `To EUR ${pocket}` : 'Revolut Pay' })

describe('partsOf', () => {
  it('lists Current, each pocket, and the lines naming no pocket', () => {
    const parts = partsOf(FILE, [
      line(),
      deposit('Holiday'),
      deposit(null),
      line(),
      deposit('Holiday'),
      deposit('Car'),
    ])
    expect(parts.map((p) => [p.key, p.lines])).toEqual([
      ['revolut-csv|Current|EUR|', 2],
      ['revolut-csv|Deposit|EUR|Holiday', 2],
      ['revolut-csv|Deposit|EUR|', 1],
      ['revolut-csv|Deposit|EUR|Car', 1],
    ])
    expect(parts[1]).toMatchObject({
      file_id: FILE,
      product: 'Deposit',
      currency: 'EUR',
      pocket: 'Holiday',
    })
  })

  it('the lines naming no pocket are decided line by line', () => {
    const parts = partsOf(FILE, [line(), deposit('Holiday'), deposit(null)])
    expect(parts.map((p) => isLineByLine(p, parts))).toEqual([false, false, true])
  })

  it('a savings statement has one part, its pocket', () => {
    const lines = [
      line({ source: 'revolut-savings-pdf', product: 'Savings', pocket: 'Holiday' }),
      line({ source: 'revolut-savings-pdf', product: 'Savings', pocket: 'Holiday' }),
    ]
    const parts = partsOf(FILE, lines)
    expect(parts).toHaveLength(1)
    expect(parts[0]!.key).toBe(partKeyOf(lines[0]!))
    expect(parts[0]!.key).toBe('revolut-savings-pdf|Savings|EUR|Holiday')
    expect(isLineByLine(parts[0]!, parts)).toBe(false)
  })
})

// The account question folds the same part of files the review ties together (MTKR-324).
describe('foldPartRows', () => {
  const CSV = asUuid('0194a000-0000-7000-8000-00000000000a')
  const PDF = asUuid('0194a000-0000-7000-8000-00000000000b')
  const SAVINGS = asUuid('0194a000-0000-7000-8000-00000000000c')
  const HERS = asUuid('0194a000-0000-7000-8000-00000000000d')
  const mine = { iban: 'iban-hash-a', holders: ['holder-hash-a'] }
  const hers = { iban: 'iban-hash-b', holders: ['holder-hash-b'] }

  function view(fileId: UUID, key: string, answer: PartView['answer'] = null): PartView {
    const [, product = '', currency = '', pocket = ''] = key.split('|')
    return {
      file_id: fileId,
      key,
      product,
      currency,
      pocket: pocket === '' ? null : pocket,
      lines: 1,
      answer,
      answer_source: answer === null ? null : 'asked',
      ranked: [],
    }
  }
  const statement = (id: UUID, source: string, tied: UUID[], identity = mine): FoldFile => ({
    id,
    identity,
    tied,
    parts: [
      view(id, `${source}|Current|EUR|`),
      view(id, `${source}|Deposit|EUR|Rainy day`),
      view(id, `${source}|Deposit|EUR|`, { line_by_line: true }),
    ],
  })
  const savings = (tied: UUID[], identity = { iban: null, holders: mine.holders }): FoldFile => ({
    id: SAVINGS,
    identity,
    tied,
    parts: [view(SAVINGS, 'revolut-savings-pdf|Deposit|EUR|Rainy day')],
  })
  const shape = (sections: PartSection[]) =>
    sections.map((s) =>
      s.rows.map((r) => r.members.map((m) => `${m.file_id.slice(-1)}:${foldKeyOf(m.part.key)}`)),
    )

  it("STMT-03.25 asks once for a part of a CSV, its PDF and the pocket's savings statement", () => {
    const sections = foldPartRows([
      statement(CSV, 'revolut-csv', [PDF, SAVINGS]),
      statement(PDF, 'revolut-pdf', [CSV, SAVINGS]),
      savings([CSV, PDF]),
    ])
    expect(sections.map((s) => s.file_ids)).toEqual([[CSV, PDF, SAVINGS]])
    expect(shape(sections)).toEqual([
      [
        ['a:Current|EUR|', 'b:Current|EUR|'],
        ['a:Deposit|EUR|Rainy day', 'b:Deposit|EUR|Rainy day', 'c:Deposit|EUR|Rainy day'],
        ['a:Deposit|EUR|', 'b:Deposit|EUR|'],
      ],
    ])
  })

  it('STMT-03.25 folds the same whatever order the files came in', () => {
    const CSV2 = asUuid('0194a000-0000-7000-8000-00000000000e')
    // Two exports of one account and its PDF: the CSVs are tied only through the PDF.
    const csv1 = statement(CSV, 'revolut-csv', [PDF])
    const csv2 = statement(CSV2, 'revolut-csv', [PDF])
    const pdf = statement(PDF, 'revolut-pdf', [CSV, CSV2])
    const current = (files: FoldFile[]) =>
      foldPartRows(files)[0]!.rows.filter(
        (r) => foldKeyOf(r.members[0]!.part.key) === 'Current|EUR|',
      )
    for (const files of [
      [csv1, csv2, pdf],
      [csv1, pdf, csv2],
      [pdf, csv2, csv1],
    ]) {
      const rows = current(files)
      expect(rows).toHaveLength(1)
      expect(new Set(rows[0]!.members.map((m) => m.file_id))).toEqual(new Set([CSV, CSV2, PDF]))
    }
    // Two exports and the pocket's savings statement: one row for the pocket, two for Current.
    const rows = foldPartRows([
      statement(CSV, 'revolut-csv', [SAVINGS]),
      statement(CSV2, 'revolut-csv', [SAVINGS]),
      savings([CSV, CSV2]),
    ])[0]!.rows
    expect(rows.find((r) => r.members[0]!.part.pocket === 'Rainy day')!.members).toHaveLength(3)
    expect(rows.filter((r) => foldKeyOf(r.members[0]!.part.key) === 'Current|EUR|')).toHaveLength(2)
  })

  it('STMT-03.25 never folds a file that says not whose it is with one that does, even tied', () => {
    const unknown: FoldFile = { ...statement(CSV, 'revolut-csv', [SAVINGS]), identity: null }
    const rows = foldPartRows([unknown, savings([CSV])])[0]!.rows
    expect(rows.find((r) => r.members[0]!.part.pocket === 'Rainy day')!.members).toHaveLength(1)
  })

  it('STMT-03.25 follows no tie to a file it is not shown', () => {
    expect(shape(foldPartRows([statement(CSV, 'revolut-csv', [PDF])]))).toEqual([
      [['a:Current|EUR|'], ['a:Deposit|EUR|Rainy day'], ['a:Deposit|EUR|']],
    ])
  })

  it("STMT-03.25 never folds files the review does not tie, nor another holder's statement", () => {
    // The same part names in a file tied to nothing: its own section, its own rows.
    expect(
      shape(
        foldPartRows([statement(PDF, 'revolut-pdf', []), statement(HERS, 'revolut-pdf', [], hers)]),
      ),
    ).toEqual([
      [['b:Current|EUR|'], ['b:Deposit|EUR|Rainy day'], ['b:Deposit|EUR|']],
      [['d:Current|EUR|'], ['d:Deposit|EUR|Rainy day'], ['d:Deposit|EUR|']],
    ])
    // Tied, but a savings statement of another holder: its pocket is asked on its own.
    const rows = foldPartRows([
      statement(CSV, 'revolut-csv', [SAVINGS]),
      savings([CSV], { iban: null, holders: hers.holders }),
    ])[0]!.rows
    expect(rows.find((r) => r.members[0]!.file_id === SAVINGS)!.members).toHaveLength(1)
  })

  it('STMT-03.25 keeps apart parts answered differently, and a part read line by line from one that is not', () => {
    const csv = statement(CSV, 'revolut-csv', [PDF])
    const pdf = statement(PDF, 'revolut-pdf', [CSV])
    const answered = (f: FoldFile, i: number, answer: PartView['answer']): FoldFile => ({
      ...f,
      parts: f.parts.map((p, j) => (j === i ? { ...p, answer } : p)),
    })
    const a = { account_id: 'accountAAAAA' } as PartView['answer']
    const b = { account_id: 'accountBBBBB' } as PartView['answer']
    expect(shape(foldPartRows([answered(csv, 0, a), answered(pdf, 0, b)]))[0]![0]).toEqual([
      'a:Current|EUR|',
    ])
    // One answered, one open: one row, which the answer pre-fills.
    expect(shape(foldPartRows([answered(csv, 0, a), pdf]))[0]![0]).toHaveLength(2)
    // The PDF lists no pocket, so its lines naming none are an ordinary part there.
    const noPockets: FoldFile = { ...pdf, parts: [view(PDF, 'revolut-pdf|Deposit|EUR|')] }
    expect(
      foldPartRows([csv, noPockets])[0]!.rows.filter(
        (r) => foldKeyOf(r.members[0]!.part.key) === 'Deposit|EUR|',
      ),
    ).toHaveLength(2)
  })

  it('STMT-03.35 "Different accounts" asks for each file\'s part on its own', () => {
    const files = [
      statement(CSV, 'revolut-csv', [PDF, SAVINGS]),
      statement(PDF, 'revolut-pdf', [CSV, SAVINGS]),
      savings([CSV, PDF]),
    ]
    const [row] = foldPartRows(files)[0]!.rows.filter((r) => r.members.length === 3)
    const split = new Set(row!.members.map((m) => memberKey(m.file_id, m.part.key)))
    const rows = foldPartRows(files, split)[0]!.rows
    expect(shape([{ file_ids: [], rows }])[0]).toEqual([
      ['a:Current|EUR|', 'b:Current|EUR|'],
      ['a:Deposit|EUR|Rainy day'],
      ['a:Deposit|EUR|', 'b:Deposit|EUR|'],
      ['b:Deposit|EUR|Rainy day'],
      ['c:Deposit|EUR|Rainy day'],
    ])
  })

  it('STMT-03.35 STMT-03.32 "Different accounts" never asks for one statement\'s files apart: the savings statement leaves, the CSV and its PDF stay one row', () => {
    const files = [
      { ...statement(CSV, 'revolut-csv', [PDF, SAVINGS]), twins: [PDF] },
      { ...statement(PDF, 'revolut-pdf', [CSV, SAVINGS]), twins: [CSV] },
      savings([CSV, PDF]),
    ]
    const [row] = foldPartRows(files)[0]!.rows.filter((r) => r.members.length === 3)
    const split = new Set(row!.members.map((m) => memberKey(m.file_id, m.part.key)))
    const rows = foldPartRows(files, split)[0]!.rows
    expect(shape([{ file_ids: [], rows }])[0]).toEqual([
      ['a:Current|EUR|', 'b:Current|EUR|'],
      ['a:Deposit|EUR|Rainy day', 'b:Deposit|EUR|Rainy day'],
      ['a:Deposit|EUR|', 'b:Deposit|EUR|'],
      ['c:Deposit|EUR|Rainy day'],
    ])
  })
})
