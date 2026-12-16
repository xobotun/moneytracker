import { describe, expect, it } from 'vitest'
import { moneyAmount } from '@/db/MoneyAmount'
import { compareRuns } from '../pdfText'
import { bridgesOf } from '../bridges'
import { mergedLine } from '../reviewSetup'
import { REVOLUT_BALANCE_MODELS, revolutCsv } from '../revolutCsv'
import { CURRENCY_SYMBOLS, readRevolutPdfHeader, revolutPdf } from '../revolutPdf'
import type { ParsedLine, TextRun } from '../types'
import { csv, row as csvRow } from './csvFixtures'
import { eur } from './fixtures'
import {
  ACCOUNT_COLUMNS,
  BODY_BOTTOM,
  HEADER_Y,
  SUB_SIZE,
  page,
  row,
  type Column,
  type FixtureRow,
} from './runFixtures'

// Made-up runs in the layout of Revolut's account statement (en-US): runFixtures'
// pages with what a Revolut page adds by hand (the bank's name, a section heading
// above the header row, the IBAN block on page 1, small amounts beside a sub-line).

const file = { name: 'statement.pdf', bytes: new ArrayBuffer(0) }

const HEADING_Y = 725
const ACCOUNT = 'Account transactions from January 1, 2026 to January 31, 2026'
const PENDING = 'Pending from January 1, 2026 to January 31, 2026'
const REVERTED = 'Reverted from January 1, 2026 to January 31, 2026'
const POCKETS = 'Personal and Group Pockets transactions from January 1, 2026 to January 31, 2026'
const DEPOSIT = 'Deposit transactions from January 1, 2026 to January 31, 2026'

/** The Pending and Reverted sections' header: `Start date` and no Balance column. */
const START_DATE_COLUMNS: readonly Column[] = ACCOUNT_COLUMNS.filter((c) => c.name !== 'Balance')

function run(n: number, text: string, x: number, y: number, size = 9): TextRun {
  return { page: n, x, y, size, width: text.length * size * 0.5, text }
}

const xOf = (name: string) => ACCOUNT_COLUMNS.find((c) => c.name === name)!.x

/**
 * Page `n` of a Revolut statement: the bank's name in the furniture and, with
 * `heading`, a section heading above the header row. With `startDate` the header
 * row is the Pending and Reverted one. `extra` adds runs placed by hand.
 */
function revolutPage(
  n: number,
  rows: readonly FixtureRow[],
  options: { heading?: string; startDate?: boolean; extra?: TextRun[] } = {},
): TextRun[] {
  const columns = options.startDate ? START_DATE_COLUMNS : ACCOUNT_COLUMNS
  const runs = page(n, rows, columns).map((r) =>
    options.startDate && r.y === HEADER_Y && r.text === 'Date' ? { ...r, text: 'Start date' } : r,
  )
  runs.push(run(n, 'Revolut Bank UAB', 365, 760, 8))
  if (options.heading) runs.push(run(n, options.heading, 40, HEADING_Y, 12))
  runs.push(...(options.extra ?? []))
  return runs.sort(compareRuns)
}

/** A small run under `column`, on the line of the sub-line `beside`. */
function small(runs: TextRun[], beside: string, column: string, text: string): TextRun[] {
  const line = runs.find((r) => r.text === beside)
  if (!line) throw new Error(`No sub-line "${beside}"`)
  return [...runs, run(line.page, text, xOf(column), line.y, SUB_SIZE)].sort(compareRuns)
}

/** Page 1's IBAN block and account name, between the furniture and the first heading. */
const ibanBlock = [
  run(1, 'Account name A Person', 353, 750, 8),
  run(1, 'IBAN', 353, 740, 8),
  run(1, 'DE00 1234 5678 9012 3456 78', 410, 740, 8),
  run(1, 'BIC', 353, 732, 8),
  run(1, 'EXAMDEB1', 410, 732, 8),
]

const read = (runs: TextRun[]) => revolutPdf.read(file, null, runs)

const lidl = row('Jan 3, 2026', 'Lidl', {
  out: '€12.34',
  balance: '€456.78',
  sub: ['To: Lidl Filiale, Berlin, DEU', 'Card: ******1234'],
})

describe('revolutPdf', () => {
  it('reads a card payment with its acceptor and card', async () => {
    const { lines } = await read(revolutPage(1, [lidl], { heading: ACCOUNT }))

    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({
      source: 'revolut-pdf',
      position: 0,
      product: 'Current',
      currency: 'EUR',
      pocket: null,
      started: null,
      completed: null,
      date: '2026-01-03',
      amount: eur(-1234),
      fee: eur(0),
      balance: eur(45678),
      kind: 'card_payment',
      type: '',
      state: 'completed',
      text: 'Lidl',
    })
    expect(lines[0]!.pdf).toMatchObject({
      purchase: null,
      rate: null,
      to: 'Lidl Filiale',
      city: 'Berlin',
      card: '******1234',
      reference: null,
      iban: null,
      fee: null,
    })
    expect(lines[0]!.raw).toEqual({
      Date: 'Jan 3, 2026',
      Description: 'Lidl',
      'Money out': '€12.34',
      Balance: '€456.78',
      To: 'Lidl Filiale, Berlin, DEU',
      Card: '******1234',
    })
  })

  it("takes a foreign payment's amount from the normal-size run", async () => {
    const rate = 'Revolut Rate €1.00 = 400.00 AMD (ECB rate* €1.00 = 402.00 AMD)'
    let runs = revolutPage(
      1,
      [
        row('Mar 7, 2026', 'Grocer', {
          out: '€20.20',
          balance: '€123.45',
          sub: ['Fee: €0.20', rate, 'To: Grocer Stall, Gyumri, ARM', 'Card: ******1234'],
        }),
      ],
      { heading: ACCOUNT },
    )
    runs = small(runs, 'Fee: €0.20', 'Money out', '€20.00')
    runs = small(runs, rate, 'Money out', '8,000.00 AMD')

    const [line] = (await read(runs)).lines

    expect(line!.amount).toEqual(eur(-2020))
    expect(line!.fee).toEqual(eur(0))
    expect(line!.pdf).toMatchObject({
      fee: eur(20),
      purchase: moneyAmount(800000, 2, 'AMD'),
      rate: '€1.00 = 400.00 AMD (ECB rate* €1.00 = 402.00 AMD)',
      to: 'Grocer Stall',
      city: 'Gyumri',
    })
    expect(line!.raw).toMatchObject({
      'Money out': '€20.20',
      Fee: '€0.20',
      'Money out (Fee)': '€20.00',
      'Revolut Rate': '€1.00 = 400.00 AMD (ECB rate* €1.00 = 402.00 AMD)',
      'Money out (Revolut Rate)': '8,000.00 AMD',
    })
  })

  it('reads a dollar original amount', async () => {
    const rate = 'Revolut Rate €1.00 = $1.08 (ECB rate* €1.00 = $1.09)'
    const runs = small(
      revolutPage(
        1,
        [
          row('Jan 9, 2026', 'Streaming', {
            out: '€11.43',
            balance: '€445.35',
            sub: [rate, 'To: Streaming Inc, Springfield, CA', 'Card: ******1234'],
          }),
        ],
        { heading: ACCOUNT },
      ),
      rate,
      'Money out',
      '$12.34',
    )

    const [line] = (await read(runs)).lines

    expect(line!.pdf!.purchase).toEqual(moneyAmount(1234, 2, 'USD'))
    expect(line!.amount).toEqual(eur(-1143))
  })

  it('names the currencies of the symbols en-US formatting writes', () => {
    // What Intl.NumberFormat('en-US', { style: 'currency' }) wrote for these codes
    // on Node 26 (ICU), frozen here so another runner's ICU cannot change the test.
    expect(CURRENCY_SYMBOLS).toEqual({
      '€': 'EUR',
      $: 'USD',
      '£': 'GBP',
      '¥': 'JPY',
      '₹': 'INR',
      '₩': 'KRW',
      '₪': 'ILS',
      '₫': 'VND',
      '₱': 'PHP',
      A$: 'AUD',
      CA$: 'CAD',
      'CN¥': 'CNY',
      EC$: 'XCD',
      HK$: 'HKD',
      MX$: 'MXN',
      NT$: 'TWD',
      NZ$: 'NZD',
      R$: 'BRL',
    })
  })

  it("reads the payee's IBAN on a transfer", async () => {
    const { lines } = await read(
      revolutPage(
        1,
        [
          row('Jan 5, 2026', 'To A Person', {
            out: '€100.00',
            balance: '€356.78',
            sub: ['Reference: Flat share', 'To: A Person, DE00 0000 0000 0000 0000 00'],
          }),
        ],
        { heading: ACCOUNT },
      ),
    )

    expect(lines[0]!.pdf).toMatchObject({
      to: 'A Person',
      city: null,
      iban: 'DE00000000000000000000',
      reference: 'Flat share',
    })
    expect(lines[0]!.kind).toBe('transfer')
    expect(lines[0]!.raw['To']).toBe('A Person, DE00 0000 0000 0000 0000 00')
  })

  it("reads the payer's IBAN on an incoming transfer", async () => {
    const { lines } = await read(
      revolutPage(
        1,
        [
          row('Jan 6, 2026', 'Payment from Another Person', {
            in: '€50.00',
            balance: '€406.78',
            sub: ['Reference: Night out', 'From: Another Person, NL00ABCD0000000000'],
          }),
        ],
        { heading: ACCOUNT },
      ),
    )

    expect(lines[0]!.pdf).toMatchObject({ to: 'Another Person', iban: 'NL00ABCD0000000000' })
    expect(lines[0]!.kind).toBe('top_up')
  })

  it('joins a title wrapped onto a second line', async () => {
    const { lines } = await read(
      revolutPage(
        1,
        [
          row('Jan 4, 2026', "Net Interest Paid to 'Holiday' for Jan 4,\n2026", {
            in: '€0.09',
            balance: '€1,500.04',
          }),
          row('Jan 5, 2026', 'Grocer of a very long\nname', {
            out: '€3.00',
            balance: '€1,497.04',
            sub: ['Reference: Long', 'and wrapped'],
          }),
        ],
        { heading: DEPOSIT },
      ),
    )

    expect(lines.map((l) => l.text)).toEqual([
      "Net Interest Paid to 'Holiday' for Jan 4, 2026",
      'Grocer of a very long name',
    ])
    expect(lines[0]).toMatchObject({
      product: 'Deposit',
      pocket: 'Holiday',
      kind: 'interest',
      amount: eur(9),
      balance: eur(150004),
    })
    expect(lines[1]!.pdf!.reference).toBe('Long and wrapped')
    expect(lines[1]!.raw['Description']).toBe('Grocer of a very long name')
  })

  it('reads the sections', async () => {
    const r = await read([
      ...revolutPage(
        1,
        [
          row('Jan 30, 2026', 'Bookshop', {
            out: '€9.99',
            sub: ['To: Bookshop, Springfield', 'Card: ******1234'],
          }),
        ],
        { heading: PENDING, startDate: true, extra: ibanBlock },
      ),
      ...revolutPage(2, [lidl], { heading: ACCOUNT }),
      ...revolutPage(
        3,
        [
          row('Jan 20, 2026', 'Taxi Ride', {
            out: '€5.00',
            sub: ['To: Taxi Ride, Springfield', 'Card: ******1234'],
          }),
        ],
        { heading: REVERTED, startDate: true },
      ),
      ...revolutPage(
        4,
        [row('Jan 10, 2026', 'To pocket EUR Car fund from EUR', { in: '€1.00', balance: '€1.00' })],
        { heading: POCKETS },
      ),
      ...revolutPage(
        5,
        [
          row('Jan 4, 2026', 'To EUR Holiday', { in: '€100.00', balance: '€1,100.00' }),
          row('Jan 6, 2026', 'From EUR Car fund', { out: '€20.00', balance: '€1,080.00' }),
        ],
        { heading: DEPOSIT },
      ),
    ])

    expect(
      r.lines.map((l) => [l.position, l.product, l.state, l.date, l.balance, l.kind, l.pocket]),
    ).toEqual([
      [0, 'Current', 'pending', '2026-01-30', null, 'card_payment', null],
      [1, 'Current', 'completed', '2026-01-03', eur(45678), 'card_payment', null],
      [2, 'Current', 'reverted', '2026-01-20', null, 'card_payment', null],
      [3, 'Savings', 'completed', '2026-01-10', eur(100), 'transfer', null],
      [4, 'Deposit', 'completed', '2026-01-04', eur(110000), 'transfer', 'Holiday'],
      [5, 'Deposit', 'completed', '2026-01-06', eur(108000), 'transfer', 'Car fund'],
    ])
    expect(r.lines[0]!.raw).toMatchObject({ 'Start date': 'Jan 30, 2026', 'Money out': '€9.99' })
    expect(r.period).toEqual({ from: '2026-01-01', to: '2026-01-31' })
    expect(r.hints.pockets).toEqual(['Holiday', 'Car fund'])
    // The first balance is the first Current line's, after the pending line that has none.
    expect(r.hints.first_balance).toEqual(eur(45678))
  })

  it('tells the kinds from the text and the sub-lines', async () => {
    const { lines } = await read(
      revolutPage(
        1,
        [
          row('Jan 3, 2026', 'Cash withdrawal at Some Bank Atm', {
            out: '€50.00',
            balance: '€400.00',
            sub: ['To: Some Bank Atm, Springfield', 'Card: ******1234'],
          }),
          row('Jan 3, 2026', 'Top-up by *5678', {
            in: '€99.00',
            balance: '€499.00',
            sub: ['Fee: €1.00', 'From: *5678'],
          }),
          row('Jan 4, 2026', 'Bookshop', {
            in: '€10.00',
            balance: '€509.00',
            sub: ['From: Bookshop, Springfield', 'Card: ******1234'],
          }),
          row('Jan 4, 2026', 'Transfer from A Person', {
            in: '€5.00',
            balance: '€514.00',
            sub: ['Reference: Lunch', 'From: A Person'],
          }),
          row('Jan 5, 2026', 'To EUR Holiday', { out: '€14.00', balance: '€500.00' }),
          row('Jan 6, 2026', 'Example charge', {
            out: '€1.00',
            balance: '€499.00',
            sub: ['Fee: €1.00', 'Card: ******1234'],
          }),
          row('Jan 6, 2026', 'Grocer', {
            out: '€1.01',
            balance: '€497.99',
            sub: ['Fee: €0.01', 'Card: ******1234'],
          }),
        ],
        { heading: ACCOUNT },
      ),
    )

    expect(lines.map((l) => l.kind)).toEqual([
      'atm',
      'card_top_up',
      'card_refund',
      'top_up',
      'transfer',
      // The whole amount is the fee: a charge, not a card payment.
      'charge',
      'card_payment',
    ])
    expect(lines[1]!.pdf!.fee).toEqual(eur(100))
    expect(lines[1]!.amount).toEqual(eur(9900))
    // A refund names its acceptor on the From: line.
    expect(lines[2]!.pdf).toMatchObject({ to: 'Bookshop', city: 'Springfield' })
  })

  it('STMT-05.16 a row with no Card: line stays a transfer or a top-up, whatever its To: or From: line says', async () => {
    const { lines } = await read(
      revolutPage(
        1,
        [
          // A Rev payment and its refund: an acceptor and its town, no card.
          row('Jan 3, 2026', 'Coffee Roasters', {
            out: '€4.50',
            balance: '€495.50',
            sub: ['To: Coffee Roasters, Springfield'],
          }),
          row('Jan 4, 2026', 'Coffee Roasters', {
            in: '€4.50',
            balance: '€500.00',
            sub: ['From: Coffee Roasters, Springfield'],
          }),
          // A person written surname first, and a business with its town: transfers.
          row('Jan 5, 2026', 'Transfer to Example Anna', {
            out: '€5.00',
            balance: '€495.00',
            sub: ['To: Example, Anna'],
          }),
          row('Jan 6, 2026', 'Example Builders', {
            out: '€50.00',
            balance: '€445.00',
            sub: ['To: Example Builders Ltd, Springfield'],
          }),
          row('Jan 7, 2026', 'Transfer from Example Anna', {
            in: '€5.00',
            balance: '€450.00',
            sub: ['From: Example, Anna'],
          }),
        ],
        { heading: ACCOUNT },
      ),
    )
    expect(lines.map((l) => l.kind)).toEqual(['transfer', 'top_up', 'transfer', 'transfer', 'top_up'])
  })

  it('STMT-05.16 a Rev Payment and its refund in the PDF are read as one in a review with their CSV lines', async () => {
    const pdfLines = (
      await read(
        revolutPage(
          1,
          [
            row('Jan 3, 2026', 'Coffee Roasters', {
              out: '€4.50',
              balance: '€495.50',
              sub: ['To: Coffee Roasters, Springfield'],
            }),
            row('Jan 4, 2026', 'Coffee Roasters', {
              in: '€4.50',
              balance: '€500.00',
              sub: ['From: Coffee Roasters, Springfield'],
            }),
          ],
          { heading: ACCOUNT },
        ),
      )
    ).lines
    const csvLines = (
      await revolutCsv.read(
        { name: 'a.csv', bytes: new ArrayBuffer(0) },
        csv(
          csvRow({
            Type: 'Rev Payment',
            Description: 'Coffee Roasters',
            'Started Date': '2026-01-03 09:00:00',
            'Completed Date': '2026-01-03 09:00:01',
            Amount: '-4.50',
            Balance: '495.50',
          }),
          csvRow({
            Type: 'Rev Payment Refund',
            Description: 'Coffee Roasters',
            'Started Date': '2026-01-04 09:00:00',
            'Completed Date': '2026-01-04 09:00:01',
            Amount: '4.50',
            Balance: '500.00',
          }),
        ),
        null,
      )
    ).lines
    for (const [i, kind] of (['rev_payment', 'card_refund'] as const).entries()) {
      const stmt = (l: ParsedLine) => bridgesOf(l, 'Europe/Berlin').find((b) => b.startsWith('stmt|'))
      // The same bank line: the review shows the CSV's line with the PDF's extras.
      expect(stmt(pdfLines[i]!)).toBe(stmt(csvLines[i]!))
      const merged = mergedLine(csvLines[i]!, [pdfLines[i]!])
      expect(merged.kind).toBe(kind)
      expect(merged.pdf).toMatchObject({ to: 'Coffee Roasters', city: 'Springfield' })
    }
  })

  it('moves the balance by the amount alone: the fee is already in it', async () => {
    let runs = revolutPage(
      1,
      [
        lidl,
        row('Jan 4, 2026', 'Corner Shop', {
          out: '€20.20',
          balance: '€436.58',
          sub: ['Fee: €0.20', 'To: Corner Shop, Gyumri, ARM', 'Card: ******1234'],
        }),
      ],
      { heading: ACCOUNT },
    )
    runs = small(runs, 'Fee: €0.20', 'Money out', '€20.00')

    const [first, second] = (await read(runs)).lines

    // balance after = balance before + amount − fee, as for the CSV.
    expect(second!.balance!.value).toBe(
      first!.balance!.value + second!.amount.value - second!.fee.value,
    )
  })

  it('reads a balance written right-aligned under its header', async () => {
    const balance = ACCOUNT_COLUMNS.find((c) => c.name === 'Balance')!
    const header = run(1, 'Balance', balance.x, HEADER_Y)
    const value = '€1,456.78'
    const width = value.length * 9 * 0.5
    const runs = revolutPage(1, [row('Jan 3, 2026', 'Lidl', { out: '€12.34' })], {
      heading: ACCOUNT,
    })
    const date = runs.find((r) => r.text === 'Jan 3, 2026')!
    // It ends where the header ends, so it starts left of the header.
    const aligned = run(1, value, header.x + header.width - width, date.y)
    expect(aligned.x).toBeLessThan(balance.x - 4.5)

    const [line] = (await read([...runs, aligned].sort(compareRuns))).lines

    expect(line!.balance).toEqual(eur(145678))
    expect(line!.amount).toEqual(eur(-1234))
  })

  it('gives each row its area on the page', async () => {
    const { lines } = await read(
      revolutPage(
        2,
        [lidl, row('Jan 4, 2026', 'Taxi Ride', { out: '€5.00', balance: '€451.78' })],
        {
          heading: ACCOUNT,
        },
      ),
    )

    // The first row: its title line at 682 (size 9) down to its second sub-line at 662.
    expect(lines[0]!.pdf!.area).toEqual({ page: 2, top: 691, bottom: 662 })
    expect(lines[1]!.pdf!.area).toEqual({ page: 2, top: 653, bottom: 644 })
  })

  it("reads the account's IBAN from the header", async () => {
    const runs = revolutPage(1, [lidl], { heading: ACCOUNT, extra: ibanBlock })

    const r = await revolutPdf.read({ name: 'my.pdf', bytes: new ArrayBuffer(0) }, null, runs)

    expect(r.format).toBe('revolut-pdf')
    expect(r.hints).toEqual({
      iban: 'DE00123456789012345678',
      card: null,
      currency: 'EUR',
      file_name: 'my.pdf',
      pockets: [],
      first_balance: eur(45678),
      holders: ['A Person'],
    })
    expect(r.balance_models).toBe(REVOLUT_BALANCE_MODELS)
    expect(revolutPdf.balance_models).toBe(REVOLUT_BALANCE_MODELS)
    expect(readRevolutPdfHeader(runs)).toEqual({
      iban: 'DE00123456789012345678',
      account_name: 'A Person',
      holders: ['A Person'],
      currency: 'EUR',
    })
  })

  it("STMT-05.12 reads the holder from the name line above the IBAN, a joint account's every holder from its Account name", async () => {
    // The real layout: the name opens the address block on the left, the IBAN block on the right.
    const block = (...names: string[]): TextRun[] => [
      ...names.map((name, i) => run(1, name, 40 + i * 92, 752, 12)),
      run(1, 'Example Street 12', 40, 742, 8),
      run(1, 'IBAN', 353, 742, 8),
      run(1, 'DE00 1234 5678 9012 3456 78', 376, 742, 8),
    ]
    const holders = (extra: TextRun[]) =>
      readRevolutPdfHeader(revolutPage(1, [lidl], { heading: ACCOUNT, extra })).holders
    expect(holders(block('Anna Example'))).toEqual(['Anna Example'])
    // A joint account: two names side by side, and its Account name lists both.
    expect(holders(block('Anna Example', 'BEN SAMPLE'))).toEqual(['Anna Example', 'BEN SAMPLE'])
    expect(
      holders([
        ...block('Anna Example', 'BEN SAMPLE'),
        run(1, 'Account name BEN SAMPLE & Anna Example', 353, 756, 8),
      ]),
    ).toEqual(['BEN SAMPLE', 'Anna Example'])
    // The file's hints carry them; a CSV's never do.
    const r = await read(revolutPage(1, [lidl], { heading: ACCOUNT, extra: block('Anna Example') }))
    expect(r.hints.holders).toEqual(['Anna Example'])
  })

  it('STMT-05.12 reads no holder rather than a wrong one', async () => {
    const holders = (extra: TextRun[]) =>
      readRevolutPdfHeader(revolutPage(1, [lidl], { heading: ACCOUNT, extra })).holders
    // No IBAN label: no name line to stand on ("EUR Statement" and "Generated on" are furniture).
    expect(holders([run(1, 'Anna Example', 40, 752, 12)])).toEqual([])
    // The first line on the left above the IBAN is no name (a number in it): none, not the next line.
    expect(
      holders([
        run(1, 'Flat 12', 40, 752, 12),
        run(1, 'Anna Example', 40, 746, 8),
        run(1, 'IBAN', 353, 742, 8),
        run(1, 'DE00 1234 5678 9012 3456 78', 376, 742, 8),
      ]),
    ).toEqual([])
    expect((await read(revolutPage(1, [lidl], { heading: ACCOUNT }))).hints.holders).toBeUndefined()
  })

  it('skips page furniture and the repeated header', async () => {
    const summary = [
      // Text shaped like a heading, with no table under it.
      run(1, 'Your transactions from January 1, 2026 to January 31, 2026', 40, 752, 8),
      run(1, 'Balance summary', 40, 745, 12),
      run(1, 'Product', 40, 738, 8),
      run(1, 'Opening balance', 250, 738, 8),
      run(1, 'Money out', 380, 738, 8),
      run(1, 'Money in', 450, 738, 8),
      run(1, 'Account (Current Account)', 40, 731, 8),
      run(1, '€1.00', 250, 731, 8),
      run(1, '€2.00', 380, 731, 8),
      run(1, '€3.00', 450, 731, 8),
    ]
    const bottomFurniture = (n: number) => [
      // A legal paragraph inside the Description column, a help line in the date
      // column's width and a copyright line in body size, right under the table.
      run(n, 'Example Bank UAB is supervised by nobody at all.', 188, 75, 6),
      run(n, 'Write to us any time', 85, 72, 9),
      run(n, '+00 0 000 0000', 85, 64, 9),
      run(n, '© 2026 Example Bank UAB', 40, 40, 9),
    ]
    const rows = (from: number, count: number) =>
      Array.from({ length: count }, (_, i) =>
        row(`Jan ${from + i}, 2026`, `Stall ${from + i}`, {
          out: '€1.00',
          balance: `€${400 - from - i}.00`,
          sub: [`To: Stall ${from + i}, Springfield`, 'Card: ******1234'],
        }),
      )
    const first = revolutPage(1, rows(1, 16), {
      heading: ACCOUNT,
      extra: [...summary, ...bottomFurniture(1)],
    })
    const second = revolutPage(2, rows(17, 3), { extra: bottomFurniture(2) })
    // The rows reach down to the table's last line on page 1.
    expect(
      Math.min(...first.filter((r) => r.text.startsWith('Card')).map((r) => r.y)),
    ).toBeLessThan(BODY_BOTTOM + 20)

    const { lines } = await read([...first, ...second])

    expect(lines.map((l) => l.text)).toEqual(Array.from({ length: 19 }, (_, i) => `Stall ${i + 1}`))
    expect(lines.map((l) => l.position)).toEqual(Array.from({ length: 19 }, (_, i) => i))
    expect(lines.every((l) => l.product === 'Current' && l.state === 'completed')).toBe(true)
    for (const l of lines) {
      expect(Object.keys(l.raw).sort()).toEqual(
        ['Balance', 'Card', 'Date', 'Description', 'Money out', 'To'].sort(),
      )
      expect(l.pdf!.city).toBe('Springfield')
    }
    expect(lines[16]!.pdf!.area!.page).toBe(2)
  })

  it('refuses a file whose dates the module cannot read, with the reason', async () => {
    const runs = revolutPage(
      1,
      [
        row('13/01/2026', 'Lidl', { out: '€1.00', balance: '€9.00' }),
        row('01/13/2026', 'Lidl', { out: '€1.00', balance: '€8.00' }),
      ],
      { heading: ACCOUNT },
    )

    expect(revolutPdf.recognises(file, null, runs)).toBe(true)
    await expect(read(runs)).rejects.toThrow('The file mixes day-first and month-first dates.')
    const unknownMonth = revolutPage(1, [row('3 Smarch 2026', 'Lidl', { out: '€1.00' })], {
      heading: ACCOUNT,
    })
    await expect(read(unknownMonth)).rejects.toThrow('Cannot read the date "3 Smarch 2026".')
  })

  it('refuses a row without an amount, an unreadable number and an unknown section', async () => {
    await expect(
      read(
        revolutPage(1, [row('Jan 3, 2026', 'Lidl', { balance: '€9.00' })], { heading: ACCOUNT }),
      ),
    ).rejects.toThrow('page 1: the row "Lidl" of Jan 3, 2026 has no amount')
    await expect(
      read(
        revolutPage(1, [row('Jan 3, 2026', 'Lidl', { out: 'one euro', balance: '€9.00' })], {
          heading: ACCOUNT,
        }),
      ),
    ).rejects.toThrow('Cannot read the number "one euro".')
    await expect(
      read(
        revolutPage(1, [lidl], {
          heading: 'Crypto transactions from January 1, 2026 to January 31, 2026',
        }),
      ),
    ).rejects.toThrow('the section "Crypto transactions" is not one this reader knows')
  })

  it('gives no purchase for an original amount in a symbol it cannot name', async () => {
    const rate = 'Revolut Rate €1.00 = ₴45.00 (ECB rate* €1.00 = ₴45.10)'
    const runs = small(
      revolutPage(
        1,
        [row('Jan 9, 2026', 'Grocer', { out: '€2.00', balance: '€454.78', sub: [rate] })],
        { heading: ACCOUNT },
      ),
      rate,
      'Money out',
      '₴90.00',
    )

    const [line] = (await read(runs)).lines

    expect(line!.pdf!.purchase).toBeNull()
    expect(line!.raw['Money out (Revolut Rate)']).toBe('₴90.00')
  })

  it('keeps the columns on a page that does not repeat the header row', async () => {
    const second = revolutPage(2, [
      row('Jan 4, 2026', 'Taxi Ride', { out: '€5.00', balance: '€451.78' }),
    ]).filter((r) => r.y !== HEADER_Y)

    const { lines } = await read([...revolutPage(1, [lidl], { heading: ACCOUNT }), ...second])

    expect(lines.map((l) => [l.text, l.amount, l.balance])).toEqual([
      ['Lidl', eur(-1234), eur(45678)],
      ['Taxi Ride', eur(-500), eur(45178)],
    ])
  })

  it('refuses a row with amounts both out and in, or two under one column', async () => {
    await expect(
      read(
        revolutPage(
          1,
          [row('Jan 3, 2026', 'Lidl', { out: '€1.00', in: '€1.00', balance: '€9.00' })],
          {
            heading: ACCOUNT,
          },
        ),
      ),
    ).rejects.toThrow('the row "Lidl" of Jan 3, 2026 has an amount both out and in')
    const twice = revolutPage(
      1,
      [row('Jan 3, 2026', 'Lidl\nWide', { out: '€1.00', balance: '€9.00' })],
      { heading: ACCOUNT },
    )
    const wrapped = twice.find((r) => r.text === 'Wide')!
    await expect(
      read([...twice, run(1, '€2.00', xOf('Money out'), wrapped.y)].sort(compareRuns)),
    ).rejects.toThrow('has two amounts under Money out')
  })

  describe('STMT-05.8 a row whose optional field is unreadable', () => {
    const fine = row('Jan 4, 2026', 'Taxi Ride', { out: '€5.00', balance: '€451.78' })

    it('STMT-05.8 a row with an unreadable fee is left out and named; the other rows are read', async () => {
      const bad = row('Jan 3, 2026', 'Grocer', {
        out: '€2.00',
        balance: '€9.00',
        sub: ['Fee: €oops'],
      })
      const parsed = await read(revolutPage(1, [bad, fine], { heading: ACCOUNT }))

      expect(parsed.lines.map((l) => l.text)).toEqual(['Taxi Ride'])
      expect(parsed.note).toMatch(/^1 row not read: row 1 \(.*Grocer.*fee.*oops/)
    })

    it('STMT-05.8 a row with an unreadable original-currency amount is left out and named', async () => {
      const rate = 'Revolut Rate €1.00 = $1.08 (ECB rate* €1.00 = $1.09)'
      const bad = row('Jan 3, 2026', 'Streaming', {
        out: '€11.43',
        balance: '€9.00',
        sub: [rate],
      })
      const runs = small(
        revolutPage(1, [bad, fine], { heading: ACCOUNT }),
        rate,
        'Money out',
        '$oops',
      )
      const parsed = await read(runs)

      expect(parsed.lines.map((l) => l.text)).toEqual(['Taxi Ride'])
      expect(parsed.note).toMatch(/^1 row not read: row 1 \(.*Streaming.*original amount.*oops/)
    })

    it('STMT-05.8 a row with an unreadable balance is left out and named', async () => {
      const bad = row('Jan 3, 2026', 'Lidl', { out: '€1.00', balance: '€oops' })
      const parsed = await read(revolutPage(1, [bad, fine], { heading: ACCOUNT }))

      expect(parsed.lines.map((l) => l.text)).toEqual(['Taxi Ride'])
      expect(parsed.lines[0]!.position).toBe(1)
      expect(parsed.note).toMatch(/^1 row not read: row 1 \(.*Lidl.*balance.*oops/)
    })

    it('STMT-05.8 a file whose rows all read has no note', async () => {
      const parsed = await read(revolutPage(1, [fine], { heading: ACCOUNT }))

      expect(parsed.note).toBeNull()
    })

    it('STMT-05.8 an unreadable amount, date or currency still refuses the file', async () => {
      const ok = row('Jan 4, 2026', 'Taxi Ride', { out: '€5.00', balance: '€451.78' })
      await expect(
        read(
          revolutPage(1, [row('Jan 3, 2026', 'Lidl', { out: 'one euro', balance: '€9.00' }), ok], {
            heading: ACCOUNT,
          }),
        ),
      ).rejects.toThrow('Cannot read the number "one euro".')
      await expect(
        read(
          revolutPage(1, [row('3 Smarch 2026', 'Lidl', { out: '€1.00' }), ok], {
            heading: ACCOUNT,
          }),
        ),
      ).rejects.toThrow('Cannot read the date "3 Smarch 2026".')
      await expect(
        read(
          revolutPage(1, [row('Jan 3, 2026', 'Lidl', { out: '£1.00', balance: '€9.00' }), ok], {
            heading: ACCOUNT,
          }),
        ),
      ).rejects.toThrow('is not in EUR')
    })

    it('STMT-05.8 a fee in another currency than the statement still refuses the file', async () => {
      const bad = row('Jan 3, 2026', 'Grocer', {
        out: '€2.00',
        balance: '€9.00',
        sub: ['Fee: £0.50'],
      })
      await expect(read(revolutPage(1, [bad, fine], { heading: ACCOUNT }))).rejects.toThrow(
        'is not in EUR',
      )
    })

    it('STMT-05.8 a balance in another currency than the statement still refuses the file', async () => {
      const bad = row('Jan 3, 2026', 'Grocer', { out: '€2.00', balance: '£9.00' })
      await expect(read(revolutPage(1, [bad, fine], { heading: ACCOUNT }))).rejects.toThrow(
        'is not in EUR',
      )
    })

    it('STMT-05.8 a negative balance is a readable value and its row is kept', async () => {
      const overdrawn = row('Jan 3, 2026', 'Grocer', { out: '€2.00', balance: '-€9.00' })
      const parsed = await read(revolutPage(1, [overdrawn, fine], { heading: ACCOUNT }))

      expect(parsed.lines.map((l) => l.text)).toEqual(['Grocer', 'Taxi Ride'])
      expect(parsed.note).toBeNull()
    })

    it('STMT-05.8 a file whose every row is left out is read with no lines and a note', async () => {
      const a = row('Jan 3, 2026', 'Grocer', { out: '€2.00', balance: '€oops' })
      const b = row('Jan 4, 2026', 'Lidl', { out: '€1.00', balance: '€oops' })
      const parsed = await read(revolutPage(1, [a, b], { heading: ACCOUNT }))

      expect(parsed.lines).toEqual([])
      expect(parsed.note).toMatch(/^2 rows not read: row 1 \(.*Grocer.*; row 2 \(.*Lidl/)
    })

    it('STMT-05.8 an unreadable balance does not break the number style of the amounts', async () => {
      // The decimal comma comes from the amounts alone; the broken balance is skipped.
      const bad = row('Jan 3, 2026', 'Grocer', { out: '€2,50', balance: '€oops' })
      const ok = row('Jan 4, 2026', 'Lidl', { out: '€1,25', balance: '€9,00' })
      const parsed = await read(revolutPage(1, [bad, ok], { heading: ACCOUNT }))

      expect(parsed.lines.map((l) => l.text)).toEqual(['Lidl'])
      expect(parsed.lines[0]!.amount).toEqual(expect.objectContaining({ value: -125, scale: 2 }))
    })

    it('STMT-05.8 two amounts under one column still refuse the file', async () => {
      const twice = revolutPage(
        1,
        [row('Jan 3, 2026', 'Lidl\nWide', { out: '€1.00', balance: '€9.00' }), fine],
        { heading: ACCOUNT },
      )
      const wrapped = twice.find((r) => r.text === 'Wide')!
      await expect(
        read([...twice, run(1, '€2.00', xOf('Money out'), wrapped.y)].sort(compareRuns)),
      ).rejects.toThrow('has two amounts under Money out')
    })
  })

  it('recognises a Revolut account statement, never a savings statement', () => {
    const runs = revolutPage(1, [lidl], { heading: ACCOUNT })
    const savings = [...runs, run(1, 'Savings Statement', 40, 800, 16)]

    expect(revolutPdf.recognises(file, null, runs)).toBe(true)
    expect(revolutPdf.recognises(file, null, savings)).toBe(false)
    expect(revolutPdf.recognises(file, null, page(1, [lidl]))).toBe(false)
    expect(revolutPdf.recognises(file, null, null)).toBe(false)
    expect(revolutPdf.recognises(file, 'Revolut Bank UAB', null)).toBe(false)
  })
})
