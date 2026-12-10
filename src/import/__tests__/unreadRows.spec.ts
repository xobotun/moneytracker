import { describe, expect, it } from 'vitest'
import { RowUnreadable, inferStyleLeavingUnreadable, unreadNote } from '../unreadRows'

describe('unreadRows', () => {
  it('STMT-05.8 says nothing when every row was read', () => {
    expect(unreadNote([])).toBeNull()
  })

  it('STMT-05.8 names one unread row with its reason, in the singular', () => {
    expect(unreadNote([{ row: 3, reason: 'unknown state "X"' }])).toBe(
      '1 row not read: row 3 (unknown state "X")',
    )
  })

  it('STMT-05.8 names several rows in the plural, in the order given', () => {
    expect(
      unreadNote([
        { row: 2, reason: 'a' },
        { row: 9, reason: 'b' },
      ]),
    ).toBe('2 rows not read: row 2 (a); row 9 (b)')
  })

  it('STMT-05.8 names five rows and counts the rest', () => {
    const five = [2, 3, 4, 5, 6].map((row) => ({ row, reason: 'r' }))
    expect(unreadNote(five)).toBe(
      '5 rows not read: row 2 (r); row 3 (r); row 4 (r); row 5 (r); row 6 (r)',
    )
    expect(unreadNote([...five, { row: 7, reason: 'r' }, { row: 8, reason: 'r' }])).toBe(
      '7 rows not read: row 2 (r); row 3 (r); row 4 (r); row 5 (r); row 6 (r); and 2 more',
    )
  })

  it('STMT-05.8 a RowUnreadable is an Error that carries its reason', () => {
    const e = new RowUnreadable('why')
    expect(e).toBeInstanceOf(Error)
    expect(e.message).toBe('why')
  })

  describe('inferStyleLeavingUnreadable', () => {
    it('STMT-05.8 skips optional samples that are no number and takes the style from the required ones', () => {
      expect(inferStyleLeavingUnreadable(['12,50', '1.234,00'], ['oops', ''])).toEqual({
        decimal: ',',
        group: '.',
      })
    })

    it('STMT-05.8 an unreadable required sample still fails the inference', () => {
      const r = inferStyleLeavingUnreadable(['12.50', 'one euro'], ['3.00'])
      expect(r).toEqual({ error: 'Cannot read the number "one euro".', code: 'unreadable' })
    })

    it('STMT-05.8 a readable optional sample in another style is not skipped', () => {
      const clash = inferStyleLeavingUnreadable(['1.234,50'], ['1,234.50'])
      expect(clash).toEqual({ error: 'The numbers use more than one separator style.' })
    })

    it('STMT-05.8 with no required sample the readable optional ones decide', () => {
      expect(inferStyleLeavingUnreadable([], ['5,25', 'oops'])).toEqual({ decimal: ',', group: '' })
    })
  })
})
