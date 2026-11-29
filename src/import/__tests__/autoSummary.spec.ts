import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { autoSummary, plainAmount } from '../autoSummary'
import { eur, line } from './fixtures'

describe('autoSummary', () => {
  it('summarises a CSV line, leaving out empty fields', () => {
    expect(autoSummary(line({ text: 'REWE.de', fee: eur(15) }))).toEqual({
      text: 'REWE.de',
      source: 'Revolut CSV',
      type: 'Card Payment',
      started: '2026-01-02 18:41:07',
      completed: '2026-01-03 11:20:45',
      fee: '0.15',
    })
  })

  it('summarises a linked line, leaving out empty fields', () => {
    const linked = line({
      text: 'Cafe Nero',
      pdf: {
        purchase: moneyAmount(580000, 2, 'AMD'),
        rate: '1 EUR = 580.00 AMD',
        to: 'CAFE NERO',
        city: 'Yerevan',
        card: '1234',
        reference: null,
        iban: null,
        fee: null,
        area: null,
      },
    })
    const summary = autoSummary(linked)
    expect(summary).toMatchObject({
      source: 'Revolut CSV + PDF',
      paid: '5800.00 AMD',
      rate: '1 EUR = 580.00 AMD',
      at: 'CAFE NERO, Yerevan',
      card: '1234',
    })
    expect(Object.keys(summary)).not.toContain('reference')
    expect(Object.keys(summary)).not.toContain('iban')
    expect(Object.keys(summary)).not.toContain('fee')
  })

  it('names a PDF line by its booking date and the savings statement by its own name', () => {
    const pdf = line({ source: 'revolut-pdf', started: null, completed: null, date: '2026-02-03' })
    expect(autoSummary(pdf)).toMatchObject({ source: 'Revolut PDF', booked: '2026-02-03' })
    expect(Object.keys(autoSummary(pdf))).not.toContain('started')
    expect(autoSummary(line({ source: 'revolut-savings-pdf' })).source).toBe(
      'Revolut savings statement',
    )
  })

  it('takes the fee of a PDF line from its extras', () => {
    const l = line({
      source: 'revolut-pdf',
      pdf: {
        purchase: null,
        rate: null,
        to: null,
        city: null,
        card: null,
        reference: 'REF 1',
        iban: null,
        fee: eur(15),
        area: null,
      },
    })
    expect(autoSummary(l)).toMatchObject({ fee: '0.15', reference: 'REF 1' })
  })

  it('writes an amount with every stored decimal', () => {
    expect(plainAmount(eur(-5))).toBe('-0.05')
    expect(plainAmount(moneyAmount(7, 0, 'JPY'))).toBe('7')
  })
})
