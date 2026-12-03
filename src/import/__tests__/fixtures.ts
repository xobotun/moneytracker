import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asUuid } from '@/db/uuid'
import type { ParsedLine, StagedFile } from '../types'

// Builders for the import's tests. Every value is made up, in the layouts of
// the formats (never copied from a real statement).

/** `cents` euro cents at scale 2. */
export const eur = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'EUR')

/**
 * A completed Revolut CSV card payment: Current, EUR, Lidl, −12.34, fee 0,
 * balance 456.78, started 2026-01-02 18:41:07, completed 2026-01-03 11:20:45.
 * `raw` holds the same line as the file's columns (design §7.1); a test that
 * overrides a typed field and needs `raw` to agree overrides `raw` too.
 */
export function line(over: Partial<ParsedLine> = {}): ParsedLine {
  return {
    source: 'revolut-csv',
    position: 0,
    product: 'Current',
    currency: 'EUR',
    pocket: null,
    started: '2026-01-02 18:41:07',
    completed: '2026-01-03 11:20:45',
    date: null,
    amount: eur(-1234),
    fee: eur(0),
    balance: eur(45678),
    kind: 'card_payment',
    type: 'Card Payment',
    state: 'completed',
    text: 'Lidl',
    pdf: null,
    raw: {
      Type: 'Card Payment',
      Product: 'Current',
      'Started Date': '2026-01-02 18:41:07',
      'Completed Date': '2026-01-03 11:20:45',
      Description: 'Lidl',
      Amount: '-12.34',
      Fee: '0.00',
      Currency: 'EUR',
      State: 'COMPLETED',
      Balance: '456.78',
    },
    ...over,
  }
}

/** A Revolut CSV staged on this device, read in Europe/Berlin by default. */
export function stagedFile(over: Partial<StagedFile> = {}): StagedFile {
  return {
    id: asUuid('0194a000-0000-7000-8000-000000000001'),
    name: 'statement.csv',
    format: 'revolut-csv',
    content_hash: 'sha256:statement',
    added_at: new Date('2026-01-05T09:00:00.000Z'),
    zone: 'Europe/Berlin',
    zone_source: 'default',
    answers: {},
    hints: {
      iban: null,
      card: null,
      currency: 'EUR',
      file_name: 'statement.csv',
      pockets: [],
      first_balance: null,
    },
    linked_to: null,
    note: null,
    left_lines: [],
    kept_answers: {},
    ...over,
  }
}
