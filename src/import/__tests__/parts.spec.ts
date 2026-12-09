import { describe, expect, it } from 'vitest'
import { asUuid } from '@/db/uuid'
import { isLineByLine, partKeyOf, partsOf } from '../parts'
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
