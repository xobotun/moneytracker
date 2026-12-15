import { describe, expect, it } from 'vitest'
import type { UUID } from '@/db/uuid'
import type { FileFormat } from '@/import/types'
import { fileLabels, filePeriods, type LabelFile } from './fileLabels'

let n = 0
function file(
  format: FileFormat,
  name: string,
  extra: Partial<LabelFile['hints']> & { holder?: string } = {},
): LabelFile {
  const { holder, ...hints } = extra
  return {
    id: `file-${++n}` as UUID,
    name,
    format,
    hints: { currency: 'EUR', pockets: [], ...hints },
    holder,
  }
}
const period = (f: LabelFile, from: string, to: string) => [f.id, { from, to }] as const

describe('fileLabels', () => {
  it('STAGE-07.6 names an account statement by bank, currency and format, a savings statement by its pocket', () => {
    const csv = file('revolut-csv', 'account-statement_2026-11-01_2026-11-28_en-us_1a2b3c.csv')
    const pdf = file('revolut-pdf', 'account-statement_2026-11-01_2026-11-28_en-us_1a2b3c.pdf')
    const savings = file('revolut-savings-pdf', 'savings_statement_2026_11_30_en_us_99.pdf', {
      pockets: ['Rainy day'],
    })
    const labels = fileLabels([csv, pdf, savings])
    expect(labels.get(csv.id)).toEqual({ short: 'Revolut EUR (CSV)', full: csv.name })
    expect(labels.get(pdf.id)!.short).toBe('Revolut EUR (PDF)')
    expect(labels.get(savings.id)).toEqual({ short: 'Deposit "Rainy day"', full: savings.name })
  })

  it('STAGE-07.6 keeps the file name of a file no reader knows', () => {
    const notes = file('unknown', 'notes.txt')
    expect(fileLabels([notes]).get(notes.id)!.short).toBe('notes.txt')
  })

  it('STAGE-07.6 tells two files that would get one name apart by their period', () => {
    const nov = file('revolut-csv', 'nov.csv')
    const dec = file('revolut-csv', 'dec.csv')
    const labels = fileLabels(
      [nov, dec],
      new Map([period(nov, '2026-11-01', '2026-11-28'), period(dec, '2026-12-01', '2026-12-13')]),
    )
    const [a, b] = [labels.get(nov.id)!.short, labels.get(dec.id)!.short]
    expect(a).toMatch(/^Revolut EUR \(CSV\), .*Nov.*2026$/)
    expect(b).toMatch(/^Revolut EUR \(CSV\), .*Dec.*2026$/)
    expect(labels.get(nov.id)!.full).toBe('nov.csv')
  })

  it('STAGE-07.6 tells files of one period apart by holder, then by a number', () => {
    const anna = file('revolut-pdf', 'a.pdf', { holder: 'Anna' })
    const ben = file('revolut-pdf', 'b.pdf', { holder: 'Ben' })
    const same = new Map([
      period(anna, '2026-11-01', '2026-11-28'),
      period(ben, '2026-11-01', '2026-11-28'),
    ])
    const byHolder = fileLabels([anna, ben], same)
    expect(byHolder.get(anna.id)!.short).toMatch(/, Anna$/)
    expect(byHolder.get(ben.id)!.short).toMatch(/, Ben$/)

    const one = file('revolut-pdf', 'c.pdf')
    const two = file('revolut-pdf', 'd.pdf')
    const bare = fileLabels([one, two])
    expect(bare.get(one.id)!.short).toBe('Revolut EUR (PDF)')
    expect(bare.get(two.id)!.short).toBe('Revolut EUR (PDF) (2)')
  })

  it('STAGE-07.6 leaves a name alone that nothing else shares', () => {
    const eur = file('revolut-csv', 'a.csv')
    const usd = file('revolut-csv', 'b.csv', { currency: 'USD' })
    const labels = fileLabels(
      [eur, usd],
      new Map([period(eur, '2026-11-01', '2026-11-02'), period(usd, '2026-11-01', '2026-11-02')]),
    )
    expect(labels.get(eur.id)!.short).toBe('Revolut EUR (CSV)')
    expect(labels.get(usd.id)!.short).toBe('Revolut USD (CSV)')
  })
})

describe('filePeriods', () => {
  it('gives each file the first and last day of its lines', () => {
    const line = (started: string | null, date: string | null, completed: string | null) => ({
      started,
      date,
      completed,
    })
    const a = 'a' as UUID
    const p = filePeriods([
      { file_id: a, line: line('2026-11-03 10:00:00', null, '2026-11-04 10:00:00') },
      { file_id: a, line: line(null, '2026-11-01', null) },
    ])
    expect(p.get(a)).toEqual({ from: '2026-11-01', to: '2026-11-04' })
  })
})
