import { describe, it, expect } from 'vitest'
import { INPUT_IDS, firstInOrder } from '../inputIds'

describe('firstInOrder', () => {
  it('takes the field that comes first in the form, whatever order they were reported in', () => {
    expect(firstInOrder([INPUT_IDS.note, INPUT_IDS.currency, INPUT_IDS.secondAmount])).toBe(
      INPUT_IDS.currency,
    )
    expect(firstInOrder(new Set([INPUT_IDS.secondAmount, INPUT_IDS.amount]))).toBe(INPUT_IDS.amount)
  })

  it('puts an id it does not know last, and has nothing for none', () => {
    expect(firstInOrder(['transaction-later-field', INPUT_IDS.tags])).toBe(INPUT_IDS.tags)
    expect(firstInOrder(['transaction-later-field'])).toBe('transaction-later-field')
    expect(firstInOrder([])).toBeUndefined()
  })
})
