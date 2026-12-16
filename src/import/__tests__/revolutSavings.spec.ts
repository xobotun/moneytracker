import { describe, expect, it } from 'vitest'
import { compareRuns } from '../pdfText'
import { mergedLine } from '../reviewSetup'
import { revolutCsv } from '../revolutCsv'
import { revolutPdf } from '../revolutPdf'
import { revolutSavings } from '../revolutSavings'
import type { TextRun } from '../types'
import { ACCOUNT_COLUMNS, page, row, type Column, type FixtureRow } from './runFixtures'
import { eur } from './fixtures'

const SAVINGS_COLUMNS: readonly Column[] = [
  { name: 'Date', x: 40 },
  { name: 'Description', x: 110 },
  { name: 'Gross interest', x: 300 },
  { name: 'Money in', x: 380 },
  { name: 'Money out', x: 450 },
  { name: 'Balance', x: 520 },
]

const file = { name: 'savings.pdf', bytes: new ArrayBuffer(0) }

/** The title and bank name of the savings statement's pages, which `page()` does not draw. */
function titled(runs: TextRun[]): TextRun[] {
  const n = runs[0]!.page
  return [
    ...runs,
    { page: n, x: 360, y: 759, size: 22, width: 188, text: 'Savings Statement' },
    { page: n, x: 48, y: 40, size: 9, width: 240, text: '© 2026 Revolut Bank UAB' },
  ].sort(compareRuns)
}

const savingsPage = (n: number, rows: FixtureRow[]) => titled(page(n, rows, SAVINGS_COLUMNS))
const read = (...pages: TextRun[][]) => revolutSavings.read(file, null, pages.flat())

const rate = { 'Gross interest': '2.25%' }
const POCKET = 'Holiday'

describe('revolutSavings', () => {
  it("reads a deposit, a withdrawal and an interest line with the pocket's balance", async () => {
    const parsed = await read(
      savingsPage(1, [
        row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€500.00', balance: '€500.00' }),
        row('Jul 4, 2026', `Net interest paid to "${POCKET}" for Jul 4, 2026`, {
          in: '€0.09',
          balance: '€500.09',
          more: rate,
        }),
        row('Jul 9, 2026', `Withdrawal from "${POCKET}"`, {
          out: '€1,200.00',
          balance: '€1,500.09',
        }),
      ]),
    )
    expect(parsed.format).toBe('revolut-savings-pdf')
    expect(parsed.lines).toHaveLength(3)
    expect(parsed.lines[0]).toMatchObject({
      source: 'revolut-savings-pdf',
      position: 0,
      product: 'Deposit',
      currency: 'EUR',
      pocket: POCKET,
      started: null,
      completed: null,
      date: '2026-07-03',
      amount: eur(50000),
      fee: eur(0),
      balance: eur(50000),
      kind: 'transfer',
      state: 'completed',
      text: `Deposit to "${POCKET}"`,
      // Only where the row sits (STMT-05.13).
      pdf: {
        purchase: null,
        rate: null,
        to: null,
        city: null,
        card: null,
        reference: null,
        iban: null,
        fee: null,
        area: expect.any(Object),
      },
    })
    expect(parsed.lines[1]).toMatchObject({
      kind: 'interest',
      date: '2026-07-04',
      amount: eur(9),
      balance: eur(50009),
    })
    expect(parsed.lines[2]).toMatchObject({
      kind: 'transfer',
      pocket: POCKET,
      date: '2026-07-09',
      amount: eur(-120000),
      balance: eur(150009),
    })
    expect(parsed.period).toEqual({ from: '2026-07-03', to: '2026-07-09' })
    expect(parsed.hints.currency).toBe('EUR')
    expect(parsed.hints.file_name).toBe('savings.pdf')
    expect(parsed.hints.first_balance).toBeNull()
  })

  it('keeps the rate column out of the amount', async () => {
    const { lines } = await read(
      savingsPage(1, [
        row('Jul 4, 2026', `Net interest paid to "${POCKET}" for Jul 4, 2026`, {
          in: '€0.09',
          balance: '€500.09',
          more: rate,
        }),
      ]),
    )
    expect(lines[0]!.amount).toEqual(eur(9))
    expect(lines[0]!.raw).toEqual({
      Date: 'Jul 4, 2026',
      Description: `Net interest paid to "${POCKET}" for Jul 4, 2026`,
      'Gross interest': '2.25%',
      'Money in': '€0.09',
      'Money out': '',
      Balance: '€500.09',
    })
  })

  it('reads values right-aligned under their headers like the real layout', async () => {
    const runs = savingsPage(1, [
      row('Jul 4, 2026', `Net interest paid to "${POCKET}" for Jul 4, 2026`, {
        in: '€0.09',
        balance: '€500.09',
        more: rate,
      }),
    ])
    // The amounts' right edges sit under the headers' right edges; the short ones start further right.
    const moved = runs.map((r) =>
      r.text === '€0.09'
        ? { ...r, x: 380 + 36 - r.width }
        : r.text === '€500.09'
          ? { ...r, x: 520 + 32 - r.width }
          : r,
    )
    const { lines } = await revolutSavings.read(file, null, moved)
    expect(lines[0]).toMatchObject({ amount: eur(9), balance: eur(50009) })
  })

  it('joins a date wrapped onto two lines', async () => {
    const { lines } = await read(
      savingsPage(1, [
        row('Aug 10,\n2026', `Net interest paid to "${POCKET}" for Aug 10,\n2026`, {
          in: '€0.09',
          balance: '€500.09',
          more: rate,
        }),
        row('Aug 11, 2026', `Net interest paid to "${POCKET}" for Aug 11, 2026`, {
          in: '€0.10',
          balance: '€500.19',
          more: rate,
        }),
      ]),
    )
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({
      date: '2026-08-10',
      text: `Net interest paid to "${POCKET}" for Aug 10, 2026`,
      amount: eur(9),
    })
    expect(lines[0]!.raw['Date']).toBe('Aug 10, 2026')
    expect(lines[1]!.date).toBe('2026-08-11')
  })

  it('joins a row split across pages', async () => {
    const { lines } = await read(
      savingsPage(1, [
        row('Aug 9, 2026', `Net interest paid to "${POCKET}" for Aug 9, 2026`, {
          in: '€0.08',
          balance: '€500.08',
          more: rate,
        }),
        // The row's date starts here and the rest of it is on the next page.
        row('Aug 10,', `Net interest paid to "${POCKET}" for Aug 10,`),
      ]),
      savingsPage(2, [
        row('2026', '2026', { in: '€0.09', balance: '€500.17', more: rate }),
        row('Aug 11, 2026', `Net interest paid to "${POCKET}" for Aug 11, 2026`, {
          in: '€0.10',
          balance: '€500.27',
          more: rate,
        }),
      ]),
    )
    expect(lines.map((l) => l.date)).toEqual(['2026-08-09', '2026-08-10', '2026-08-11'])
    expect(lines[1]).toMatchObject({
      text: `Net interest paid to "${POCKET}" for Aug 10, 2026`,
      amount: eur(9),
      balance: eur(50017),
      position: 1,
    })
    expect(lines[2]!.position).toBe(2)
  })

  it('stops at a note below the table that starts with a digit', async () => {
    const runs = savingsPage(1, [
      row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€5.00' }),
    ])
    runs.push(
      { page: 1, x: 40, y: 110, size: 9, width: 90, text: '12 Notes on interest' },
      { page: 1, x: 380, y: 110, size: 9, width: 30, text: '€1.00' },
    )
    const { lines } = await revolutSavings.read(file, null, runs.sort(compareRuns))
    expect(lines).toHaveLength(1)
    expect(lines[0]!.amount).toEqual(eur(500))
  })

  it('refuses a file that names two pockets, none, or a line without one', async () => {
    const two = read(
      savingsPage(1, [
        row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€5.00' }),
        row('Jul 4, 2026', 'Deposit to "Car"', { in: '€5.00', balance: '€10.00' }),
      ]),
    )
    await expect(two).rejects.toThrow(/2 pockets/)
    const none = read(
      savingsPage(1, [row('Jul 3, 2026', 'Something else', { in: '€5.00', balance: '€5.00' })]),
    )
    await expect(none).rejects.toThrow(/no line names a pocket/)
    const mixed = read(
      savingsPage(1, [
        row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€5.00' }),
        row('Jul 4, 2026', 'Something else', { in: '€5.00', balance: '€10.00' }),
      ]),
    )
    await expect(mixed).rejects.toThrow(/names no pocket/)
  })

  it('rejects a negative Money in or Balance and reads Money out by its magnitude', async () => {
    await expect(
      read(
        savingsPage(1, [
          row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '-€5.00', balance: '€5.00' }),
        ]),
      ),
    ).rejects.toThrow(/row 1: Money in.*negative/)
    await expect(
      read(
        savingsPage(1, [
          row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '-€5.00' }),
        ]),
      ),
    ).rejects.toThrow(/row 1: Balance.*negative/)
    const { lines } = await read(
      savingsPage(1, [
        row('Jul 3, 2026', `Withdrawal from "${POCKET}"`, { out: '-€5.00', balance: '€5.00' }),
      ]),
    )
    expect(lines[0]!.amount).toEqual(eur(-500))
  })

  it('names the pocket in its hints and declares the balance model', async () => {
    const parsed = await read(
      savingsPage(1, [
        row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€5.00' }),
        row('Jul 4, 2026', `Net interest paid to '${POCKET}' for Jul 4, 2026`, {
          in: '€0.01',
          balance: '€5.01',
          more: rate,
        }),
      ]),
    )
    expect(parsed.hints.pockets).toEqual([POCKET])
    expect(parsed.balance_models).toEqual({ Deposit: 'per_pocket' })
    expect(revolutSavings.balance_models).toEqual({ Deposit: 'per_pocket' })
  })

  it('STMT-02.14 is not taken for an account PDF, nor the other way round, nor without Revolut named', async () => {
    const savings = savingsPage(1, [
      row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€5.00' }),
    ])
    expect(revolutSavings.recognises(file, null, savings)).toBe(true)
    const account = page(
      1,
      [row('Jul 3, 2026', 'Lidl', { out: '€5.00', balance: '€5.00' })],
      ACCOUNT_COLUMNS,
    )
    const revolutAccount: TextRun[] = [
      ...account,
      { page: 1, x: 48, y: 40, size: 9, width: 240, text: '© 2026 Revolut Bank UAB' },
    ]
    expect(revolutSavings.recognises(file, null, account)).toBe(false)
    expect(revolutSavings.recognises(file, null, revolutAccount)).toBe(false)
    // A statement titled "Savings Statement" by some other bank is not Revolut's.
    const other = savings.filter((r) => !/revolut/i.test(r.text))
    expect(revolutSavings.recognises(file, null, other)).toBe(false)
    // The CSV reader does not take a PDF, and this reader does not take text.
    expect(revolutSavings.recognises(file, 'Type,Product', null)).toBe(false)
    expect(revolutCsv.recognises(file, null, savings)).toBe(false)
    await expect(revolutSavings.read(file, null, account)).rejects.toThrow(/not a Revolut savings/)
  })

  it('reports a row it cannot read', async () => {
    await expect(
      read(savingsPage(1, [row('Jul 3, 2026', `Deposit to "${POCKET}"`, { balance: '€5.00' })])),
    ).rejects.toThrow(/row 1.*Money in and Money out/)
  })

  describe('STMT-05.8 a row whose Balance is missing or unreadable', () => {
    const fine = row('Jul 4, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€10.00' })

    it('STMT-05.8 a row with no Balance is left out and named', async () => {
      const bad = row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00' })
      const parsed = await read(savingsPage(1, [bad, fine]))

      expect(parsed.lines).toHaveLength(1)
      expect(parsed.lines[0]!.date).toBe('2026-07-04')
      expect(parsed.note).toBe('1 row not read: row 1 (it has no Balance)')
    })

    it('STMT-05.8 an unreadable Balance is left out and named', async () => {
      const bad = row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€oops' })
      const parsed = await read(savingsPage(1, [bad, fine]))

      expect(parsed.lines).toHaveLength(1)
      expect(parsed.lines[0]!.date).toBe('2026-07-04')
      expect(parsed.note).toMatch(/^1 row not read: row 1 \(Balance.*oops/)
    })

    it('STMT-05.8 a file whose rows all read has no note', async () => {
      expect((await read(savingsPage(1, [fine]))).note).toBeNull()
    })

    it('STMT-05.8 a file in which no row can be read is refused', async () => {
      const bad = row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00' })
      await expect(read(savingsPage(1, [bad]))).rejects.toThrow(/no row could be read/)
    })

    it('STMT-05.8 a Balance in another currency than the statement still refuses the file', async () => {
      const bad = row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '£10.00' })
      await expect(read(savingsPage(1, [bad, fine]))).rejects.toThrow(/row 1: Balance is in GBP/)
    })

    it('STMT-05.8 an unreadable Money in or Money out still refuses the file, it is not left out', async () => {
      const badIn = row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€oops', balance: '€5.00' })
      await expect(read(savingsPage(1, [badIn, fine]))).rejects.toThrow(/Cannot read the number/)
      const badOut = row('Jul 3, 2026', `Withdrawal from "${POCKET}"`, {
        out: '€oops',
        balance: '€5.00',
      })
      await expect(read(savingsPage(1, [badOut, fine]))).rejects.toThrow(/Cannot read the number/)
    })

    it('STMT-05.8 a readable Balance in another number style than the amounts still refuses the file', async () => {
      const bad = row('Jul 3, 2026', `Deposit to "${POCKET}"`, {
        in: '€5.00',
        balance: '€1.234,00',
      })
      await expect(read(savingsPage(1, [bad, fine]))).rejects.toThrow(
        /more than one separator style/,
      )
    })

    it('STMT-05.8 a negative Balance still refuses the file', async () => {
      const bad = row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '-€10.00' })
      await expect(read(savingsPage(1, [bad, fine]))).rejects.toThrow(/row 1: Balance.*negative/)
    })

    it('STMT-05.8 an unreadable Balance does not decide the number style of the amounts', async () => {
      const bad = row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5,50', balance: '€oops' })
      const ok = row('Jul 4, 2026', `Deposit to "${POCKET}"`, { in: '€1,25', balance: '€9,00' })
      const parsed = await read(savingsPage(1, [bad, ok]))

      expect(parsed.lines).toHaveLength(1)
      expect(parsed.lines[0]!.amount).toEqual(expect.objectContaining({ value: 125, scale: 2 }))
    })

    it('STMT-05.8 a row with both or neither of Money in and Money out still refuses the file', async () => {
      await expect(
        read(
          savingsPage(1, [
            row('Jul 3, 2026', `Deposit to "${POCKET}"`, {
              in: '€5.00',
              out: '€1.00',
              balance: '€5.00',
            }),
            fine,
          ]),
        ),
      ).rejects.toThrow(/row 1.*Money in and Money out/)
      await expect(
        read(
          savingsPage(1, [
            row('Jul 3, 2026', `Deposit to "${POCKET}"`, { balance: '€5.00' }),
            fine,
          ]),
        ),
      ).rejects.toThrow(/row 1.*Money in and Money out/)
    })
  })
  it("STMT-05.12 reads the holder's name above the balance summary, the first line on the left", async () => {
    const holder = (text: string, x = 40): TextRun => ({
      page: 1,
      x,
      y: 745,
      size: 9,
      width: text.length * 4.5,
      text,
    })
    const pageWith = (...extra: TextRun[]) =>
      [
        ...savingsPage(1, [
          row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€5.00' }),
        ]),
        ...extra,
      ].sort(compareRuns)
    expect((await read(pageWith(holder('Anna Example')))).hints.holders).toEqual(['Anna Example'])
    // The furniture above it (the title, "Generated on" at the left in this layout) is passed over.
    expect((await read(pageWith())).hints.holders).toBeUndefined()
    // A line there that is no name (an address with a number) gives none, never a guess.
    expect((await read(pageWith(holder('Example Street 12')))).hints.holders).toBeUndefined()
    // A run on the right half (where the real statement says when it was made) is not the holder.
    expect((await read(pageWith(holder('Anna Example', 420)))).hints.holders).toBeUndefined()
  })

  it('STMT-05.13 records where each row sits on its page, a wrapped row whole, a row split by a page on its first page', async () => {
    const { lines } = await read(
      savingsPage(1, [
        row('Aug 10,\n2026', `Net interest paid to "${POCKET}" for Aug 10,\n2026`, {
          in: '€0.09',
          balance: '€500.09',
          more: rate,
        }),
        row('Aug 11, 2026', `Withdrawal from "${POCKET}"`, { out: '€5.00', balance: '€495.09' }),
      ]),
      // A row's last words carried over to the top of the next page.
      titled([
        ...page(
          2,
          [row('Aug 12, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€500.09' })],
          SAVINGS_COLUMNS,
        ),
        { page: 2, x: 110, y: 692, size: 9, width: 40, text: 'carried over' },
      ]),
    )
    // The first row's two lines: 682 (size 9, so its top is 691) down to 670.
    expect(lines[0]!.pdf!.area).toEqual({ page: 1, top: 691, bottom: 670 })
    expect(lines[1]!.pdf!.area).toEqual({ page: 1, top: 661, bottom: 652 })
    expect(lines[1]!.text).toBe(`Withdrawal from "${POCKET}" carried over`)
    expect(lines[2]!.pdf!.area!.page).toBe(2)
    // Nothing else of a PDF line: no purchase side, card, fee or IBAN.
    expect(lines[0]!.pdf).toMatchObject({ purchase: null, card: null, fee: null, iban: null })
  })

  it("STMT-05.13 a savings line merged into a line never takes the place of the account PDF's purchase side, fee and card", async () => {
    const [savingsLine] = (
      await read(
        savingsPage(1, [
          row('Jan 5, 2026', `Withdrawal from "${POCKET}"`, { out: '€12.34', balance: '€0.00' }),
        ]),
      )
    ).lines
    const pdfPage = [
      ...page(1, [
        row('Jan 5, 2026', 'Lidl', {
          out: '€12.34',
          balance: '€456.78',
          sub: ['To: Lidl Filiale, Berlin, DEU', 'Card: ******1234', 'Fee: €0.10'],
        }),
      ]),
      { page: 1, x: 365, y: 760, size: 8, width: 64, text: 'Revolut Bank UAB' },
      {
        page: 1,
        x: 40,
        y: 725,
        size: 12,
        width: 360,
        text: 'Account transactions from January 1, 2026 to January 31, 2026',
      },
    ].sort(compareRuns)
    const [pdfLine] = (
      await revolutPdf.read({ name: 'a.pdf', bytes: new ArrayBuffer(0) }, null, pdfPage)
    ).lines
    const [csvLine] = (
      await revolutCsv.read(
        { name: 'a.csv', bytes: new ArrayBuffer(0) },
        [
          'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance',
          'Card Payment,Current,2026-01-04 18:41:07,2026-01-05 11:20:45,Lidl,-12.34,0.00,EUR,COMPLETED,456.78',
        ].join('\n'),
        null,
      )
    ).lines
    for (const lessers of [
      [savingsLine!, pdfLine!],
      [pdfLine!, savingsLine!],
    ]) {
      const merged = mergedLine(csvLine!, lessers)
      expect(merged.pdf).toBe(pdfLine!.pdf)
      expect(merged.pdf).toMatchObject({ card: '******1234', to: 'Lidl Filiale' })
    }
    // With the savings line alone, the CSV line keeps no PDF extras, as before.
    expect(mergedLine(csvLine!, [savingsLine!]).pdf).toBeNull()
  })

  describe('STMT-05.15 a header whose cells wrap', () => {
    /**
     * The page's header with `wrapped` columns written on two lines, the first word half a line
     * above the others and the rest half a line below, as a narrow column wraps its name; their
     * letter case as given.
     */
    function wrapHeader(runs: TextRun[], wrapped: Record<string, [string, string]>): TextRun[] {
      const header = SAVINGS_COLUMNS.find((c) => c.name === 'Date')!
      const y = runs.find((r) => r.text === header.name && r.x === header.x)!.y
      return runs
        .flatMap((r) => {
          const parts = r.y === y ? wrapped[r.text] : undefined
          if (!parts) return [r]
          return [
            { ...r, y: y + 6, text: parts[0], width: parts[0].length * 4.5 },
            { ...r, y: y - 6, text: parts[1], width: parts[1].length * 4.5 },
          ]
        })
        .sort(compareRuns)
    }
    const WRAPPED: Record<string, [string, string]> = {
      'Gross interest': ['Gross', 'Interest'],
      'Money out': ['Money', 'out'],
    }

    it('STMT-05.15 reads a table whose Gross Interest and Money out headers wrap onto two lines', async () => {
      const { lines } = await revolutSavings.read(
        file,
        null,
        wrapHeader(
          savingsPage(1, [
            row('Jul 3, 2026', `Deposit to '${POCKET}'`, { in: '€500.00', balance: '€500.00' }),
            row('Jul 4, 2026', `Net Interest Paid to '${POCKET}' for Jul 4, 2026`, {
              in: '€0.09',
              balance: '€500.09',
              more: rate,
            }),
            row('Jul 9, 2026', `Withdrawal from '${POCKET}'`, {
              out: '€200.00',
              balance: '€300.09',
            }),
          ]),
          WRAPPED,
        ),
      )
      expect(lines.map((l) => [l.date, l.amount, l.balance, l.kind, l.pocket])).toEqual([
        ['2026-07-03', eur(50000), eur(50000), 'transfer', POCKET],
        ['2026-07-04', eur(9), eur(50009), 'interest', POCKET],
        ['2026-07-09', eur(-20000), eur(30009), 'transfer', POCKET],
      ])
      // The rate stays out of the amounts, under the canonical column name.
      expect(lines[1]!.raw['Gross interest']).toBe('2.25%')
    })

    it("STMT-05.15 the header's second line on the next page is not glued to the row carried over", async () => {
      const { lines } = await revolutSavings.read(
        file,
        null,
        [
          ...wrapHeader(
            savingsPage(1, [
              row('Aug 9, 2026', `Net interest paid to "${POCKET}" for Aug 9, 2026`, {
                in: '€0.08',
                balance: '€500.08',
                more: rate,
              }),
              // The row's date starts here and the rest of it is on the next page.
              row('Aug 10,', `Net interest paid to "${POCKET}" for Aug 10,`),
            ]),
            WRAPPED,
          ),
          ...wrapHeader(
            savingsPage(2, [
              row('2026', '2026', { in: '€0.09', balance: '€500.17', more: rate }),
            ]),
            WRAPPED,
          ),
        ].sort(compareRuns),
      )
      expect(lines.map((l) => l.date)).toEqual(['2026-08-09', '2026-08-10'])
      expect(lines[1]).toMatchObject({
        text: `Net interest paid to "${POCKET}" for Aug 10, 2026`,
        amount: eur(9),
        balance: eur(50017),
      })
      expect(lines[1]!.raw['Gross interest']).toBe('2.25%')
      expect(lines[1]!.raw['Money out']).toBe('')
    })

    it('STMT-05.15 reads the column names in any letter case', async () => {
      const runs = savingsPage(1, [
        row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€5.00' }),
      ]).map((r) => (r.text === 'Gross interest' ? { ...r, text: 'Gross Interest' } : r))
      const { lines } = await revolutSavings.read(file, null, runs)
      expect(lines).toHaveLength(1)
    })

    it('STMT-05.15 a statement with no table header is Not readable, naming the columns it looks for', async () => {
      const runs = savingsPage(1, [
        row('Jul 3, 2026', `Deposit to "${POCKET}"`, { in: '€5.00', balance: '€5.00' }),
      ]).filter((r) => r.text !== 'Gross interest')
      await expect(revolutSavings.read(file, null, runs)).rejects.toThrow(
        /no table header.*Gross interest/,
      )
    })
  })
})
