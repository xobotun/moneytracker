import { describe, it, expect } from 'vitest'
import { autoNoteText } from '../autoNote'

describe('autoNoteText', () => {
  it('shows a string text first, then the other keys as "key: value" lines', () => {
    expect(
      autoNoteText({
        source: 'bank statement',
        text: 'POS 4021 REWE MARKT GMBH BERLIN',
        booked: '2026-10-29',
      }),
    ).toBe('POS 4021 REWE MARKT GMBH BERLIN\nsource: bank statement\nbooked: 2026-10-29')
  })

  it('writes strings as they are, numbers, booleans and nested values as compact JSON', () => {
    expect(
      autoNoteText({
        merchant: 'Rewe "Markt"',
        amount: 12.5,
        card: 4021,
        pending: false,
        lines: [{ item: 'Milk', price: 1.29 }],
        account: { iban: 'DE00 1234', bic: null },
      }),
    ).toBe(
      [
        'merchant: Rewe "Markt"',
        'amount: 12.5',
        'card: 4021',
        'pending: false',
        'lines: [{"item":"Milk","price":1.29}]',
        'account: {"iban":"DE00 1234","bic":null}',
      ].join('\n'),
    )
  })

  it('keeps 0 and false, which are values', () => {
    expect(autoNoteText({ fee: 0 })).toBe('fee: 0')
    expect(autoNoteText({ refunded: false })).toBe('refunded: false')
  })

  it('takes a text that is not a string as any other key', () => {
    expect(autoNoteText({ source: 'OCR', text: 42 })).toBe('source: OCR\ntext: 42')
  })

  it('keeps a multi-line text as it is', () => {
    expect(autoNoteText({ text: 'REWE\nAlexanderplatz' })).toBe('REWE\nAlexanderplatz')
  })

  it('leaves out empty values: null, blank strings, empty arrays and objects', () => {
    expect(
      autoNoteText({ text: '  ', source: 'OCR', note: '', ref: null, lines: [], extra: {} }),
    ).toBe('source: OCR')
  })

  it('is null when there is nothing to show', () => {
    expect(autoNoteText({})).toBeNull()
    expect(autoNoteText({ text: '', ref: null, lines: [], extra: {}, blank: ' \n' })).toBeNull()
  })
})
