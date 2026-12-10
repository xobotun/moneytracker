import { describe, expect, it } from 'vitest'
import { inferNumberStyle, parseAmount, readAmount, type NumberStyle } from '../numbers'

describe('parseAmount', () => {
  it('reads each grouping', () => {
    const cases: [string, NumberStyle][] = [
      ['1,234.56', { decimal: '.', group: ',' }],
      ['1.234,56', { decimal: ',', group: '.' }],
      ['1 234,56', { decimal: ',', group: ' ' }],
      ['1 234,56', { decimal: ',', group: ' ' }],
      ['1 234,56', { decimal: ',', group: ' ' }],
      ["1'234.56", { decimal: '.', group: "'" }],
    ]
    for (const [text, style] of cases) {
      expect(parseAmount(text, style), text).toMatchObject({ value: 123456, scale: 2 })
    }
  })

  it('keeps the written decimals and never goes through floats', () => {
    const style: NumberStyle = { decimal: '.', group: ',' }
    expect(parseAmount('8,000.00', style)).toMatchObject({ value: 800000, scale: 2 })
    expect(parseAmount('0.1', style)).toMatchObject({ value: 1, scale: 1 })
    expect(parseAmount('12', style)).toMatchObject({ value: 12, scale: 0 })
    expect(parseAmount('1,23.45', style)).toBeNull()
    expect(parseAmount('1.234,5', style)).toBeNull()
  })

  it('reads signs and currencies', () => {
    const style: NumberStyle = { decimal: '.', group: ',' }
    for (const text of ['-12.34', '−12.34', '12.34-', '(12.34)']) {
      expect(parseAmount(text, style), text).toMatchObject({ value: 1234, negative: true })
    }
    expect(parseAmount('12.34', style)).toMatchObject({ negative: false, currency: null })
    expect(parseAmount('+12.34', style)).toMatchObject({ negative: false })
    expect(parseAmount('€1,234.56', style)).toMatchObject({ value: 123456, currency: '€' })
    expect(parseAmount('8,000.00 AMD', style)).toMatchObject({ currency: 'AMD' })
    expect(parseAmount('$12.34', style)).toMatchObject({ currency: '$' })
    expect(parseAmount('-12.34 ֏', style)).toMatchObject({ currency: '֏', negative: true })
    expect(parseAmount('500 ₸', style)).toMatchObject({ currency: '₸' })
  })

  it('takes a currency only as a symbol, three capitals or an allowed code', () => {
    const style: NumberStyle = { decimal: '.', group: ',' }
    expect(parseAmount('12.34 CR', style)).toBeNull()
    expect(parseAmount('Total 12.34', style)).toBeNull()
    expect(parseAmount('12.34 CR', style, ['CR'])).toMatchObject({ currency: 'CR' })
    expect(parseAmount('USD 12.34', style)).toMatchObject({ currency: 'USD' })
    expect(parseAmount('12.34 usd', style)).toBeNull()
  })

  it('says a number above the safe integer is too large, not garbage', () => {
    const style: NumberStyle = { decimal: '.', group: ',' }
    expect(parseAmount('99,999,999,999,999,999.99', style)).toBeNull()
    expect(readAmount('99,999,999,999,999,999.99', style)).toEqual({
      error: 'The number "99,999,999,999,999,999.99" is too large.',
    })
    expect(readAmount('abc', style)).toEqual({ error: 'Cannot read the number "abc".' })
    expect(inferNumberStyle(['99,999,999,999,999,999.99'])).toEqual({
      error: 'The number "99,999,999,999,999,999.99" is too large.',
    })
  })

  it('an unreadable number is null', () => {
    const style: NumberStyle = { decimal: '.', group: ',' }
    expect(parseAmount('abc', style)).toBeNull()
    expect(parseAmount('12.34.56', style)).toBeNull()
    expect(parseAmount('€ 12.34 $', style)).toBeNull()
  })
})

describe('inferNumberStyle', () => {
  it('STMT-05.8 names a sample that is no number by a code, other failures by none', () => {
    expect(inferNumberStyle(['12.50', 'one euro'])).toEqual({
      error: 'Cannot read the number "one euro".',
      code: 'unreadable',
    })
    expect(inferNumberStyle(['1.234,50', '1,234.50'])).toEqual({
      error: 'The numbers use more than one separator style.',
    })
  })

  it('infers grouping from the file', () => {
    expect(inferNumberStyle(['1,234', '12,345'])).toEqual({ decimal: '.', group: ',' })
    expect(inferNumberStyle(['1.234', '12.345'])).toEqual({ decimal: ',', group: '.' })
    expect(inferNumberStyle(['1,234', '5.5'])).toEqual({ decimal: '.', group: ',' })
    expect(inferNumberStyle(['1,234.56'])).toEqual({ decimal: '.', group: ',' })
    expect(inferNumberStyle(['1.234,56'])).toEqual({ decimal: ',', group: '.' })
    expect(inferNumberStyle(['1 234,56', '7,5'])).toEqual({ decimal: ',', group: ' ' })
    expect(inferNumberStyle(["1'234.56"])).toEqual({ decimal: '.', group: "'" })
    expect(inferNumberStyle(['-1 234.56 KZT', '0.5 KZT'])).toEqual({ decimal: '.', group: ' ' })
    expect(inferNumberStyle(['12', '0,123', '1,5'])).toEqual({ decimal: ',', group: '' })
    expect(inferNumberStyle(['12', '7'])).toEqual({ decimal: '.', group: '' })
  })

  it('is an error for no samples, and for a space mixed with both separators', () => {
    expect(inferNumberStyle([])).toHaveProperty('error')
    expect(inferNumberStyle(['1 234,567.8'])).toHaveProperty('error')
  })

  it('a dot-grouped file without decimals keeps the comma as its decimal', () => {
    expect(inferNumberStyle(['1.234.567'])).toEqual({ decimal: ',', group: '.' })
  })

  it('an unreadable number is an error', () => {
    expect(inferNumberStyle(['abc'])).toHaveProperty('error')
    expect(inferNumberStyle(['1,234.56', '1.234,56'])).toHaveProperty('error')
    expect(inferNumberStyle(['1,234', '1.234'])).toHaveProperty('error')
    expect(inferNumberStyle(['12.34.56'])).toHaveProperty('error')
  })
})
