import { mount } from '@vue/test-utils'
import TransactionColumnLabels from '../TransactionColumnLabels.vue'
import { afterEach, describe, expect, it } from 'vitest'
import { setDateTimeDisplay } from '@/format/date'
import {
  COLUMNS,
  GRID_CLASS,
  columnLabels,
  columnLayout,
  gridColumn,
  headerPlacement,
  timeColumnWidth,
  type ColumnLayout,
} from '../columns'

afterEach(() => setDateTimeDisplay({ time: 'system', date: 'system' }))

const LAYOUTS: ColumnLayout[] = [
  'full',
  'full-balance',
  'compact',
  'compact-balance',
  'full-actions',
  'full-balance-actions',
  'compact-actions',
  'compact-balance-actions',
]

function tracksOf(layout: ColumnLayout): string[] {
  const match = /md:grid-cols-\[(.*)\]/.exec(GRID_CLASS[layout])
  return match ? match[1]!.split('_') : []
}

describe('transaction list columns', () => {
  it('maps the row style and one-account mode to a layout', () => {
    expect(columnLayout('full', false)).toBe('full')
    expect(columnLayout('full', true)).toBe('full-balance')
    expect(columnLayout('compact', false)).toBe('compact')
    expect(columnLayout('compact', true)).toBe('compact-balance')
    expect(columnLayout('full', false, true)).toBe('full-actions')
    expect(columnLayout('compact', true, true)).toBe('compact-balance-actions')
  })

  it('has one track per column in every layout', () => {
    for (const layout of LAYOUTS) {
      expect(GRID_CLASS[layout].startsWith('md:grid md:grid-cols-[')).toBe(true)
      expect(GRID_CLASS[layout]).toContain(' md:gap-x-3')
      const tracks = tracksOf(layout)
      expect(tracks).toHaveLength(COLUMNS[layout].length)
      expect(tracks[0]).toBe('var(--txn-time,4.5rem)')
    }
  })

  it('gives every amount column a minimum and room for longer amounts', () => {
    const amountKeys = ['from', 'paid', 'amount', 'base', 'balance']
    for (const layout of LAYOUTS) {
      const tracks = tracksOf(layout)
      const amountTracks = tracks.filter((_, index) => amountKeys.includes(COLUMNS[layout][index]!))
      expect(amountTracks.length).toBeGreaterThan(0)
      for (const track of amountTracks) {
        expect(track).toMatch(/^minmax\(\d+(\.\d+)?rem,max-content\)$/)
      }
    }
  })

  it('places cells by column', () => {
    expect(gridColumn('full', 'from')).toBe('4')
    expect(gridColumn('full', 'from', 'paid')).toBe('4 / 6')
    expect(gridColumn('compact-balance', 'balance')).toBe('6')
    expect(() => gridColumn('compact', 'balance')).toThrow()
  })

  it("places a day header's name, totals and end over the right columns", () => {
    expect(headerPlacement('full')).toEqual({ name: '1 / 4', totals: '4 / 6', end: null })
    expect(headerPlacement('full-balance')).toEqual({ name: '1 / 4', totals: '4 / 6', end: '6' })
    expect(headerPlacement('compact')).toEqual({ name: '1 / 5', totals: '5 / 7', end: null })
    expect(headerPlacement('full-actions')).toEqual({ name: '1 / 4', totals: '4 / 6', end: null })
    expect(headerPlacement('full-balance-actions')).toEqual({
      name: '1 / 4',
      totals: '4 / 6',
      end: '6',
    })
    expect(headerPlacement('compact-actions')).toEqual({
      name: '1 / 5',
      totals: '5 / 7',
      end: null,
    })
    expect(headerPlacement('compact-balance-actions')).toEqual({
      name: '1 / 4',
      totals: '4 / 6',
      end: '6',
    })
    expect(headerPlacement('compact-balance')).toEqual({
      name: '1 / 4',
      totals: '4 / 6',
      end: '6',
    })
  })

  it('labels the amount and text columns', () => {
    const from = { key: 'from', label: 'From account' }
    const paid = { key: 'paid', label: 'Paid' }
    const balance = { key: 'balance', label: 'Balance' }
    expect(columnLabels('full', 'EUR')).toEqual([from, paid])
    expect(columnLabels('full-balance', 'EUR')).toEqual([from, paid, balance])
    const tags = { key: 'tags', label: 'Category · tags' }
    const amount = { key: 'amount', label: 'Amount' }
    const base = { key: 'base', label: '≈ EUR' }
    expect(columnLabels('compact', 'EUR')).toEqual([
      tags,
      { key: 'account', label: 'Account' },
      amount,
      base,
    ])
    expect(columnLabels('compact-balance', 'EUR')).toEqual([tags, amount, base, balance])
  })

  it("sizes the time column for the locale's clock", () => {
    expect(timeColumnWidth('en-US')).toBe('4.5rem')
    expect(timeColumnWidth('en-GB')).toBe('3.25rem')
    setDateTimeDisplay({ time: '24h', date: 'system' })
    expect(timeColumnWidth('en-US')).toBe('3.25rem')
    setDateTimeDisplay({ time: '12h', date: 'system' })
    expect(timeColumnWidth('en-GB')).toBe('4.5rem')
  })
})

describe('TransactionColumnLabels alignment', () => {
  it('aligns text labels left and amount labels right', () => {
    const w = mount(TransactionColumnLabels, { props: { layout: 'compact', base: 'EUR' } })
    const align = Object.fromEntries(
      w
        .findAll('span')
        .map((x) => [x.text(), x.classes().includes('text-left') ? 'left' : 'right']),
    )
    expect(align).toEqual({
      'Category · tags': 'left',
      Account: 'left',
      Amount: 'right',
      '≈ EUR': 'right',
    })
  })
})
