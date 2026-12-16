import { expect, it } from 'vitest'
import { notesOf } from '../alreadyNote'

it('STMT-01.14 two refused files with one name keep their own notices', () => {
  expect(
    notesOf(
      ['x.csv', 'x.csv'],
      [
        { name: 'x.csv', as: 'a.csv', by: 'bytes' },
        { name: 'x.csv', as: 'b.csv', by: 'data' },
      ],
    ),
  ).toEqual([
    'x.csv is already in this review (same content as a.csv)',
    'x.csv is already in this review (same data as b.csv)',
  ])
})
