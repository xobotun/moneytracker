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
    ).toBe('POS 4021 REWE MARKT GMBH BERLIN\nStatement: bank statement\nBooked: 2026-10-29')
  })

  it("words the import's summary", () => {
    expect(autoNoteText({ text: 'REWE.de', source: 'Revolut CSV', fee: '0.15' })).toBe(
      'REWE.de\nStatement: Revolut CSV\nFee: 0.15',
    )
  })

  it("words Pavel's note from an edit he kept of an imported line", () => {
    expect(autoNoteText({ text: 'Bistro', source: 'Revolut CSV', note: 'party' })).toBe(
      'Bistro\nStatement: Revolut CSV\nNote: party',
    )
  })

  it('shows a key it has no wording for as "key: value"', () => {
    expect(autoNoteText({ ocr_confidence: 0.9 })).toBe('ocr_confidence: 0.9')
  })

  it('writes strings as they are, numbers, booleans and nested values as compact JSON', () => {
    expect(
      autoNoteText({
        merchant: 'Rewe "Markt"',
        amount: 12.5,
        cashier: 4021,
        pending: false,
        lines: [{ item: 'Milk', price: 1.29 }],
        account: { iban: 'DE00 1234', bic: null },
      }),
    ).toBe(
      [
        'merchant: Rewe "Markt"',
        'amount: 12.5',
        'cashier: 4021',
        'pending: false',
        'lines: [{"item":"Milk","price":1.29}]',
        'account: {"iban":"DE00 1234","bic":null}',
      ].join('\n'),
    )
  })

  it('keeps 0 and false, which are values', () => {
    expect(autoNoteText({ fee: 0 })).toBe('Fee: 0')
    expect(autoNoteText({ refunded: false })).toBe('refunded: false')
  })

  it('takes a text that is not a string as any other key', () => {
    expect(autoNoteText({ source: 'OCR', text: 42 })).toBe('Statement: OCR\ntext: 42')
  })

  it('keeps a multi-line text as it is', () => {
    expect(autoNoteText({ text: 'REWE\nAlexanderplatz' })).toBe('REWE\nAlexanderplatz')
  })

  it('leaves out empty values: null, blank strings, empty arrays and objects', () => {
    expect(
      autoNoteText({ text: '  ', source: 'OCR', note: '', ref: null, lines: [], extra: {} }),
    ).toBe('Statement: OCR')
  })

  it('is null when there is nothing to show', () => {
    expect(autoNoteText({})).toBeNull()
    expect(autoNoteText({ text: '', ref: null, lines: [], extra: {}, blank: ' \n' })).toBeNull()
  })
})
