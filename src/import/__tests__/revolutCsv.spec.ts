import { describe, expect, it } from 'vitest'
import { csv, row } from './csvFixtures'
import {
  REVOLUT_BALANCE_MODELS,
  REVOLUT_CSV_HEADER,
  kindOf,
  pocketOf,
  revolutCsv,
} from '../revolutCsv'
import { eur } from './fixtures'
import { readStatement } from '../detect'

const file = { name: 'statement.csv', bytes: new ArrayBuffer(0) }
const read = (text: string) => revolutCsv.read(file, text, null)
const bytesOf = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

describe('revolutCsv', () => {
  it('reads every field of a completed card payment', async () => {
    const { lines } = await read(csv(row()))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      source: 'revolut-csv',
      position: 0,
      product: 'Current',
      currency: 'EUR',
      pocket: null,
      started: '2026-01-02 18:41:07',
      completed: '2026-01-03 11:20:45',
      amount: eur(-1234),
      fee: eur(0),
      balance: eur(45678),
      kind: 'card_payment',
      type: 'Card Payment',
      state: 'completed',
      text: 'Lidl',
    })
    expect(lines[0]!.raw).toEqual({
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
    })
  })

  it('keeps a quoted description with a comma and doubled quotes', async () => {
    const text = `Net Interest Paid to 'Holiday' for Jan 4, 2026`
    const quoted = 'To EUR "Instant Access Savings", Holiday'
    const { lines } = await read(
      csv(
        row({ Type: 'Interest', Product: 'Deposit', Description: text, Amount: '0.12' }),
        row({ Type: 'Transfer', Product: 'Deposit', Description: quoted }),
      ),
    )
    expect(lines[0]!.text).toBe(text)
    expect(lines[0]!.pocket).toBe('Holiday')
    expect(lines[1]!.text).toBe(quoted)
  })

  it('reads pending and reverted lines without completion and balance', async () => {
    const { lines } = await read(
      csv(
        row({ State: 'REVERTED', 'Completed Date': '', Balance: '' }),
        row({ State: 'PENDING', 'Completed Date': '', Balance: '' }),
      ),
    )
    expect(lines.map((l) => l.state)).toEqual(['reverted', 'pending'])
    for (const l of lines) {
      expect(l.completed).toBeNull()
      expect(l.balance).toBeNull()
    }
  })

  it('reads a BOM and CRLF line ends', async () => {
    const text = '﻿' + csv(row(), row({ Description: 'Uber' })).replace(/\n/g, '\r\n')
    expect(revolutCsv.recognises(file, text, null)).toBe(true)
    const { lines } = await read(text)
    expect(lines.map((l) => l.text)).toEqual(['Lidl', 'Uber'])
  })

  it('names the pocket of Deposit lines only', async () => {
    const { lines } = await read(
      csv(
        row({ Product: 'Deposit', Type: 'Transfer', Description: 'To EUR Holiday' }),
        row({ Product: 'Deposit', Type: 'Transfer', Description: 'From EUR Holiday' }),
        row({ Product: 'Deposit', Type: 'Transfer', Description: 'From Instant Access Savings' }),
        row({ Product: 'Current', Type: 'Transfer', Description: 'To EUR Holiday' }),
      ),
    )
    expect(lines.map((l) => l.pocket)).toEqual(['Holiday', 'Holiday', null, null])
    expect(pocketOf('To USD Car fund')).toBe('Car fund')
    expect(pocketOf('Net interest paid to "Flexible" for Jan 4, 2026')).toBe('Flexible')
    expect(pocketOf('RevPayment supporting withdrawal')).toBeNull()
  })

  it('tells a card top-up from a SEPA top-up', async () => {
    expect(kindOf('Topup', 'Payment from Someone')).toBe('top_up')
    expect(kindOf('Deposit', 'Payment from Someone')).toBe('top_up')
    expect(kindOf('Deposit', 'Top-up by *1234')).toBe('card_top_up')
    expect(kindOf('Topup', 'Top-up by *1234')).toBe('card_top_up')
    expect(kindOf('Card Refund', 'x')).toBe('card_refund')
    expect(kindOf('Rev Payment', 'x')).toBe('rev_payment')
    expect(kindOf('Exchange', 'x')).toBe('other')
  })

  it('reports its hints and balance models', async () => {
    const r = await revolutCsv.read(
      { name: 'my.csv', bytes: new ArrayBuffer(0) },
      csv(
        row({
          Product: 'Deposit',
          Type: 'Transfer',
          Description: 'To EUR Holiday',
          Balance: '10.00',
        }),
        row({ Product: 'Deposit', Type: 'Transfer', Description: 'To EUR Car' }),
        row({ Product: 'Deposit', Type: 'Transfer', Description: 'To EUR Holiday' }),
        row(),
      ),
      null,
    )
    expect(r.format).toBe('revolut-csv')
    expect(r.hints).toEqual({
      iban: null,
      card: null,
      currency: 'EUR',
      file_name: 'my.csv',
      pockets: ['Holiday', 'Car'],
      first_balance: eur(45678),
    })
    expect(r.period).toEqual({ from: '2026-01-02', to: '2026-01-03' })
    expect(r.balance_models).toEqual({
      Current: 'per_line',
      Deposit: 'shared_by_pockets',
      Savings: 'shared_by_pockets',
    })
    expect(revolutCsv.balance_models).toBe(REVOLUT_BALANCE_MODELS)
  })

  it('refuses a header without its column names, and text that is no CSV', async () => {
    const other = 'Date,Details,Debit,Credit\n'
    expect(revolutCsv.recognises(file, other, null)).toBe(false)
    expect(revolutCsv.recognises(file, null, null)).toBe(false)
    await expect(read(other)).rejects.toThrow()
  })

  it('STMT-04.11 finds the columns by name: another order and an extra column read the same lines', async () => {
    const order = REVOLUT_CSV_HEADER.split(',').reverse().concat('Category')
    const overs: Record<string, string>[] = [{}, { Description: 'Say "hi", Uber', Fee: '0.15' }]
    const plain = await read(csv(...overs.map((o) => row(o))))
    const text =
      [order.join(','), ...overs.map((o) => row({ ...o, Category: 'Groceries' }, order))].join(
        '\n',
      ) + '\n'
    expect(revolutCsv.recognises(file, text, null)).toBe(true)
    const moved = await read(text)
    expect(moved.note).toBeNull()
    expect(moved.lines).toEqual(plain.lines)
  })

  it('STMT-04.11 a Revolut header that lacks one of its columns is Not readable and names it', async () => {
    const text = csv(row()).replace(REVOLUT_CSV_HEADER, REVOLUT_CSV_HEADER.replace(',Balance', ''))
    expect(revolutCsv.recognises(file, text, null)).toBe(true)
    const result = await readStatement({ name: 'a.csv', bytes: bytesOf(text) })
    expect(result.note).toBe('Not readable')
    expect(result.error).toMatch(/Revolut CSV: the header has no column "Balance"/)
  })

  it('STMT-04.12 a header without Revolut\'s English column names, a translated one included, is Not recognised', async () => {
    const german = 'Typ,Produkt,Startdatum,Abschlussdatum,Beschreibung,Betrag,Gebühr,Währung,Status,Saldo\n'
    expect(revolutCsv.recognises(file, german, null)).toBe(false)
    const result = await readStatement({ name: 'a.csv', bytes: bytesOf(german) })
    expect(result.note).toBe('Not recognised')
  })

  it('STMT-04.13 a row whose Started or Completed Date is not a date and time is named in the note', async () => {
    const r = await read(
      csv(
        row({ Description: 'Lidl' }),
        row({ 'Started Date': '02/01/2026 18:41' }),
        row({ 'Completed Date': '2026-01-03' }),
        row({ Description: 'Aldi', State: 'PENDING', 'Completed Date': '', Balance: '' }),
      ),
    )
    expect(r.lines.map((l) => l.text)).toEqual(['Lidl', 'Aldi'])
    expect(r.note).toBe(
      '2 rows not read: row 3 (Started Date "02/01/2026 18:41" is not a date and time); row 4 (Completed Date "2026-01-03" is not a date and time)',
    )
  })

  it('takes the first balance from the first Current line that has one', async () => {
    const r = await read(
      csv(
        row({
          Product: 'Deposit',
          Type: 'Transfer',
          Description: 'To EUR Holiday',
          Balance: '1000.00',
        }),
        row({ State: 'PENDING', 'Completed Date': '', Balance: '' }),
        row({ Balance: '456.78' }),
        row({ Balance: '400.00' }),
      ),
    )
    expect(r.hints.first_balance).toEqual(eur(45678))
  })

  it('has no first balance without a Current line', async () => {
    const r = await read(csv(row({ Product: 'Deposit', Type: 'Transfer', Description: 'x' })))
    expect(r.hints.first_balance).toBeNull()
  })

  it('reads the rows it understands and names each row it cannot read in the file note', async () => {
    const r = await read(
      csv(
        row({ Description: 'Lidl' }),
        row({ State: 'WEIRD' }),
        row({ Description: 'Aldi' }),
        row({ Amount: '12,34' }),
        row({ Description: 'Edeka' }),
      ),
    )
    // The readable rows keep the positions they have in the file.
    expect(r.lines.map((l) => [l.position, l.text])).toEqual([
      [0, 'Lidl'],
      [2, 'Aldi'],
      [4, 'Edeka'],
    ])
    expect(r.note).toBe(
      '2 rows not read: row 3 (unknown state "WEIRD"); row 5 (Amount "12,34" is not a number)',
    )
  })

  it('names a Fee or Balance that is not a number and a row with too few fields', async () => {
    const r = await read(
      csv(
        row({ Fee: 'abc' }),
        row({ Balance: '1e3' }),
        'Card Payment,Current,2026-01-02 18:41:07',
        row(),
      ),
    )
    expect(r.lines.map((l) => l.position)).toEqual([3])
    expect(r.note).toBe(
      '3 rows not read: row 2 (Fee "abc" is not a number); row 3 (Balance "1e3" is not a number); row 4 (Too few fields: expected 10 fields but parsed 3)',
    )
  })

  it('says one row in the singular and lists at most five', async () => {
    const one = await read(csv(row(), row({ State: 'WEIRD' })))
    expect(one.note).toBe('1 row not read: row 3 (unknown state "WEIRD")')
    const many = await read(csv(...Array.from({ length: 7 }, () => row({ State: 'WEIRD' }))))
    expect(many.lines).toEqual([])
    expect(many.note).toBe(
      '7 rows not read: row 2 (unknown state "WEIRD"); row 3 (unknown state "WEIRD"); row 4 (unknown state "WEIRD"); row 5 (unknown state "WEIRD"); row 6 (unknown state "WEIRD"); and 2 more',
    )
  })

  it('has no note when every row is read, and still refuses a file whose text is broken', async () => {
    expect((await read(csv(row(), row()))).note).toBeNull()
    await expect(read(csv(row(), '"Card Payment,Current'))).rejects.toThrow(/Revolut CSV/)
  })

  it('reads -0.00 as zero, not minus zero', async () => {
    const { lines } = await read(csv(row({ Amount: '-0.00', Fee: '9.99' })))
    expect(Object.is(lines[0]!.amount.value, -0)).toBe(false)
    expect(lines[0]!.amount.value).toBe(0)
  })

  it('maps every Type to its kind', async () => {
    const types = ['Interest', 'Transfer', 'ATM', 'Charge', 'Card Payment']
    const { lines } = await read(csv(...types.map((Type) => row({ Type }))))
    expect(lines.map((l) => l.kind)).toEqual([
      'interest',
      'transfer',
      'atm',
      'charge',
      'card_payment',
    ])
  })

  it('keeps a row of a product or a Type it does not know, with no balance model and no pocket', async () => {
    const { lines, note } = await read(csv(row({ Product: 'Crypto', Type: 'Exchange' })))
    expect(note).toBeNull()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ product: 'Crypto', type: 'Exchange', kind: 'other', pocket: null })
    expect(REVOLUT_BALANCE_MODELS['Crypto']).toBeUndefined()
  })

  it('STMT-04.14 reads a Rev Payment Refund as a Card Refund, and a Rev Payment as a payment to a merchant', async () => {
    const types = ['Rev Payment', 'Rev Payment Refund', 'Card Refund']
    const { lines } = await read(csv(...types.map((Type) => row({ Type }))))
    expect(lines.map((l) => [l.type, l.kind])).toEqual([
      ['Rev Payment', 'rev_payment'],
      ['Rev Payment Refund', 'card_refund'],
      ['Card Refund', 'card_refund'],
    ])
  })

  it('names the pocket of a Savings line and of one with an apostrophe', async () => {
    const { lines } = await read(
      csv(
        row({ Product: 'Savings', Type: 'Transfer', Description: 'To EUR Rainy day' }),
        row({ Product: 'Deposit', Type: 'Transfer', Description: "To EUR Pavel's fund" }),
        row({
          Product: 'Deposit',
          Type: 'Interest',
          Description: "Net Interest Paid to 'Pavel's fund' for Jan 4, 2026",
        }),
      ),
    )
    expect(lines.map((l) => l.pocket)).toEqual(['Rainy day', "Pavel's fund", "Pavel's fund"])
  })
})
