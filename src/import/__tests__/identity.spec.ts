import { describe, expect, it } from 'vitest'
import { asUuid, type UUID } from '@/db/uuid'
import {
  fileIdentities,
  holderKey,
  ibanKey,
  identitiesDiffer,
  mergeIdentities,
  ownIdentity,
  type IdentityFile,
} from '../identity'
import type { FileFormat, ParsedLine } from '../types'
import { eur, line } from './fixtures'

// Whose statement a file is and which files of a review show one account (MTKR-324). Every name,
// IBAN and amount is made up.

const ANNA = 'Anna Example'
const BEA = 'Bea Sample'
const IBAN_A = 'DE00 1111 2222 3333 4444 55'
const IBAN_B = 'DE00 9999 8888 7777 6666 55'

let n = 0
function file(
  format: FileFormat,
  over: Partial<IdentityFile['hints']> = {},
  lines: ParsedLine[] = [],
): { file: IdentityFile; lines: { file_id: UUID; line: ParsedLine }[] } {
  n += 1
  const id = asUuid(`0194a000-0000-7000-8000-${String(n).padStart(12, '0')}`)
  return {
    file: {
      id,
      format,
      hints: { iban: null, currency: 'EUR', pockets: [], ...over },
    },
    lines: lines.map((l) => ({ file_id: id, line: l })),
  }
}

/** Lidl −12.34 on 3 Jan with the balance 456.78 after it, as the CSV and the account PDF give it. */
const csvLidl = line()
const pdfLidl = line({
  source: 'revolut-pdf',
  started: null,
  completed: null,
  date: '2026-01-03',
})
/** Aldi −6.78 on 4 Jan with the balance 440.00 after it: a second line both statements share. */
const csvAldi = line({
  text: 'Aldi',
  started: '2026-01-03 18:00:00',
  completed: '2026-01-04 09:00:00',
  amount: eur(-678),
  balance: eur(44000),
})
const pdfAldi = line({
  source: 'revolut-pdf',
  text: 'Aldi',
  started: null,
  completed: null,
  date: '2026-01-04',
  amount: eur(-678),
  balance: eur(44000),
})
/** 200.00 into the pocket "Rainy day" on 6 Jan, as each statement gives it. */
const csvPocket = line({
  product: 'Deposit',
  pocket: 'Rainy day',
  kind: 'transfer',
  text: 'To EUR Rainy day',
  started: '2026-01-06 09:00:00',
  completed: '2026-01-06 09:00:00',
  amount: eur(20000),
  balance: eur(20000),
})
const savingsPocket = line({
  source: 'revolut-savings-pdf',
  product: 'Deposit',
  pocket: 'Rainy day',
  kind: 'transfer',
  text: 'Deposit to "Rainy day"',
  started: null,
  completed: null,
  date: '2026-01-06',
  amount: eur(20000),
  balance: eur(20000),
})

/** 150.00 more into "Rainy day" on 8 Jan: a second line both statements share. */
const csvPocket2 = line({
  ...csvPocket,
  started: '2026-01-08 09:00:00',
  completed: '2026-01-08 09:00:00',
  amount: eur(15000),
  balance: eur(35000),
})
const savingsPocket2 = line({
  ...savingsPocket,
  date: '2026-01-08',
  amount: eur(15000),
  balance: eur(35000),
})

/** A move of "Rainy day" in its savings statement, `cents` signed as the pocket saw it: a date only. */
function savingsMove(day: string, cents: number, balance = 50000): ParsedLine {
  return line({
    ...savingsPocket,
    text: cents > 0 ? "Deposit to 'Rainy day'" : "Withdrawal from 'Rainy day'",
    date: day,
    amount: eur(cents),
    balance: eur(balance),
  })
}
/** A day's interest in the savings statement. */
function savingsInterest(day: string, cents: number, balance = 50000): ParsedLine {
  return line({
    ...savingsPocket,
    kind: 'interest',
    text: `Net interest paid to 'Rainy day' for ${day}`,
    date: day,
    amount: eur(cents),
    balance: eur(balance),
  })
}
/**
 * The same move as an account statement lists it when it has no Deposit lines: a Current transfer
 * line of the opposite amount whose text names the pocket. `cents` as the pocket saw it.
 */
function currentMove(day: string, cents: number, over: Partial<ParsedLine> = {}): ParsedLine {
  return line({
    kind: 'transfer',
    type: 'Transfer',
    text: cents > 0 ? 'To Rainy day' : 'From Rainy day',
    started: `${day} 10:15:00`,
    completed: `${day} 10:15:00`,
    amount: eur(-cents),
    balance: eur(90000 - cents),
    ...over,
  })
}
/** The same move as an account PDF row: a date only, money coming in read as a top-up. */
function pdfMove(day: string, cents: number): ParsedLine {
  return currentMove(day, cents, {
    source: 'revolut-pdf',
    kind: cents > 0 ? 'transfer' : 'top_up',
    type: '',
    started: null,
    completed: null,
    date: day,
  })
}
/** A line of the pocket as an account CSV's Deposit product gives it, `cents` as the pocket saw it. */
function depositLine(day: string, cents: number, over: Partial<ParsedLine> = {}): ParsedLine {
  return line({
    ...csvPocket,
    started: `${day} 10:15:00`,
    completed: `${day} 10:15:00`,
    amount: eur(cents),
    ...over,
  })
}
const jan = (d: number) => `2026-01-${String(d).padStart(2, '0')}`

function identities(...files: ReturnType<typeof file>[]) {
  return fileIdentities(
    files.map((f) => f.file),
    files.flatMap((f) => f.lines),
  )
}

describe('whose statement a file is', () => {
  it('STMT-03.16 keeps the IBAN and the holders hashed, the names compared whatever their case and spaces', () => {
    const own = ownIdentity({
      format: 'revolut-pdf',
      hints: { iban: IBAN_A, holders: [ANNA, 'BEA  SAMPLE'] },
    })!
    expect(own.iban).toBe(ibanKey(IBAN_A.replace(/\s/g, '')))
    expect(own.holders).toEqual([holderKey(ANNA), holderKey(BEA)].sort())
    expect(JSON.stringify(own)).not.toMatch(/Anna|Bea|DE00/i)
    // A CSV says nothing of itself.
    expect(ownIdentity({ format: 'revolut-csv', hints: { iban: null, holders: [] } })).toBeNull()
  })

  it('STMT-03.16 two IBANs settle it; else holders differ when neither set holds the other', () => {
    const a = { iban: ibanKey(IBAN_A), holders: [holderKey(ANNA)] }
    const b = { iban: ibanKey(IBAN_B), holders: [holderKey(ANNA)] }
    expect(identitiesDiffer(a, b)).toBe(true)
    expect(identitiesDiffer(a, { iban: ibanKey(IBAN_A), holders: [holderKey(BEA)] })).toBe(false)
    const savings = { iban: null, holders: [holderKey(ANNA)] }
    const joint = { iban: ibanKey(IBAN_B), holders: [holderKey(ANNA), holderKey(BEA)].sort() }
    expect(identitiesDiffer(savings, joint)).toBe(false)
    expect(identitiesDiffer(savings, { iban: null, holders: [holderKey(BEA)] })).toBe(true)
    expect(identitiesDiffer(null, a)).toBe(false)
    expect(mergeIdentities([savings, a])).toEqual({ iban: a.iban, holders: [holderKey(ANNA)] })
  })
})

describe('the files a review ties together', () => {
  it('STMT-03.25 ties a CSV and its PDF by the lines they share, and the CSV takes the PDF identity', () => {
    const csv = file('revolut-csv', {}, [csvLidl, csvAldi])
    const pdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [pdfLidl, pdfAldi])
    const { tied, identity } = identities(csv, pdf)
    expect(tied.get(csv.file.id)).toEqual([pdf.file.id])
    expect(tied.get(pdf.file.id)).toEqual([csv.file.id])
    expect(identity.get(csv.file.id)).toEqual(identity.get(pdf.file.id))
    expect(identity.get(pdf.file.id)).toEqual({
      iban: ibanKey(IBAN_A),
      holders: [holderKey(ANNA)],
    })
  })

  it("STMT-03.28 ties a savings statement to the account statement that names its pocket and shares the pocket's lines, when both say whose they are", () => {
    const csv = file('revolut-csv', { pockets: ['Rainy day'] }, [
      csvLidl,
      csvAldi,
      csvPocket,
      csvPocket2,
    ])
    const pdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [pdfLidl, pdfAldi])
    const savings = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, [
      savingsPocket,
      savingsPocket2,
    ])
    expect(identities(csv, pdf, savings).tied.get(savings.file.id)).toEqual([csv.file.id])
    // The same amounts under another pocket's name: no tie by numbers alone.
    const other = file('revolut-savings-pdf', { pockets: ['Car'], holders: [ANNA] }, [
      { ...savingsPocket, pocket: 'Car' },
      { ...savingsPocket2, pocket: 'Car' },
    ])
    expect(identities(csv, pdf, other).tied.get(other.file.id)).toEqual([])
    // Another holder's pocket of the same name: no tie.
    const hers = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [BEA] }, [
      savingsPocket,
      savingsPocket2,
    ])
    expect(identities(csv, pdf, hers).tied.get(hers.file.id)).toEqual([])
  })

  it('STMT-03.28 never ties a CSV alone, which says not whose it is, to a savings statement that names its holder', () => {
    const csv = file('revolut-csv', { pockets: ['Rainy day'] }, [csvLidl, csvPocket, csvPocket2])
    const named = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, [
      savingsPocket,
      savingsPocket2,
    ])
    expect(identities(csv, named).tied.get(csv.file.id)).toEqual([])
    // A savings statement whose holder could not be read says nothing either: they are tied.
    const unnamed = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, [
      savingsPocket,
      savingsPocket2,
    ])
    expect(identities(csv, unnamed).tied.get(csv.file.id)).toEqual([unnamed.file.id])
  })

  it("STMT-03.25 never ties by part names alone: two people's statements with the same parts and no line in common", () => {
    const mine = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [pdfLidl])
    const hers = file('revolut-pdf', { iban: IBAN_B, holders: [BEA] }, [
      { ...pdfLidl, balance: eur(10000) },
      { ...pdfAldi, balance: eur(9322) },
    ])
    const herCsv = file('revolut-csv', {}, [
      { ...csvLidl, balance: eur(10000) },
      { ...csvAldi, balance: eur(9322) },
    ])
    const { tied, identity } = identities(mine, hers, herCsv)
    expect(tied.get(mine.file.id)).toEqual([])
    expect(tied.get(herCsv.file.id)).toEqual([hers.file.id])
    expect(identitiesDiffer(identity.get(mine.file.id)!, identity.get(herCsv.file.id)!)).toBe(true)
    // Two CSVs, or files of two currencies, are never tied.
    const twin = file('revolut-csv', {}, [csvLidl])
    const usd = file('revolut-pdf', { currency: 'USD' }, [pdfLidl])
    const csv = file('revolut-csv', {}, [csvLidl])
    const ties = identities(twin, usd, csv).tied
    expect(ties.get(csv.file.id)).toEqual([])
  })
})

describe('STMT-03.25 a CSV and an account PDF are one statement only when most of their lines meet', () => {
  /** Completed card payments, one a day from 1 Jan, each with its own balance, as a CSV and as a PDF give them. */
  function days(from: number, count: number, balanceBase: number) {
    const day = (d: number) => `2026-01-${String(d).padStart(2, '0')}`
    const csv: ParsedLine[] = []
    const pdf: ParsedLine[] = []
    for (let d = from; d < from + count; d++) {
      const amount = eur(-(100 + d))
      const balance = eur(balanceBase + d * 1000)
      csv.push(
        line({
          started: `${day(d)} 10:00:00`,
          completed: `${day(d)} 12:00:00`,
          amount,
          balance,
        }),
      )
      pdf.push(line({ source: 'revolut-pdf', started: null, completed: null, date: day(d), amount, balance }))
    }
    return { csv, pdf }
  }

  it("STMT-03.25 never ties a CSV to another account's PDF that shares a few lines by chance", () => {
    const hers = days(1, 10, 500000)
    const mine = days(1, 10, 700000)
    // Two of her lines happen to read exactly like two of mine: same day, amount and balance.
    const herCsv = file('revolut-csv', {}, [...hers.csv.slice(0, 8), ...mine.csv.slice(8)])
    const myPdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, mine.pdf)
    const { tied, identity } = identities(herCsv, myPdf)
    expect(tied.get(herCsv.file.id)).toEqual([])
    expect(tied.get(myPdf.file.id)).toEqual([])
    expect(identity.get(herCsv.file.id)).toBeNull()
  })

  it('STMT-03.25 ties a CSV to a PDF when at least half of its lines in their common days are in the PDF', () => {
    const lines = days(1, 20, 500000)
    // The PDF covers only the last ten days: those days decide, and all ten meet.
    const csv = file('revolut-csv', {}, lines.csv)
    const pdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, lines.pdf.slice(10))
    expect(identities(csv, pdf).tied.get(csv.file.id)).toEqual([pdf.file.id])
    // Half of the common days' lines meeting is enough; fewer is not.
    const half = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [
      ...lines.pdf.slice(0, 5),
      ...days(6, 5, 900000).pdf,
    ])
    const csvTen = file('revolut-csv', {}, lines.csv.slice(0, 10))
    expect(identities(csvTen, half).tied.get(csvTen.file.id)).toEqual([half.file.id])
    const fewer = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [
      ...lines.pdf.slice(0, 4),
      ...days(5, 6, 900000).pdf,
    ])
    expect(identities(csvTen, fewer).tied.get(csvTen.file.id)).toEqual([])
  })

  it("STMT-03.25 of two people's PDFs that both qualify, the CSV ties to the one it shares most with; two PDFs of one account both stay tied", () => {
    const mine = days(1, 10, 700000)
    const csv = file('revolut-csv', {}, mine.csv)
    const myPdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, mine.pdf)
    // Her PDF reads like half of my CSV's lines: it qualifies, but mine shares more.
    const herPdf = file('revolut-pdf', { iban: IBAN_B, holders: [BEA] }, [
      ...mine.pdf.slice(0, 5),
      ...days(6, 5, 500000).pdf,
    ])
    const { tied, identity } = identities(csv, myPdf, herPdf)
    expect(tied.get(csv.file.id)).toEqual([myPdf.file.id])
    expect(tied.get(herPdf.file.id)).toEqual([])
    expect(identity.get(csv.file.id)).toEqual(identity.get(myPdf.file.id))
    // My account's PDFs of the first six and the last four days: the CSV ties to both, though the
    // second shares fewer lines than the first.
    const first = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, mine.pdf.slice(0, 6))
    const last = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, mine.pdf.slice(6))
    expect(identities(csv, first, last).tied.get(csv.file.id)).toEqual([
      first.file.id,
      last.file.id,
    ])
  })

  it('STMT-03.25 a single line in common is too few to tie, even when it is half or all of them', () => {
    const lines = days(1, 2, 500000)
    const other = days(1, 2, 900000)
    // Two lines in the days both cover, one of them shared: half, but one line.
    const csv = file('revolut-csv', {}, lines.csv)
    const pdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [lines.pdf[0]!, other.pdf[1]!])
    expect(identities(csv, pdf).tied.get(csv.file.id)).toEqual([])
    // Two shared lines tie.
    const both = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, lines.pdf)
    expect(identities(csv, both).tied.get(csv.file.id)).toEqual([both.file.id])
  })
})

describe('STMT-03.28 a savings statement and an account statement are one account only when most of the pocket\'s lines meet', () => {
  it('STMT-03.28 ties a savings statement to an account statement that lists its moves only as Current transfers naming the pocket', () => {
    // Three moves and a month of interest, which a statement with no Deposit lines never shows.
    const moves = [savingsMove(jan(5), 20000), savingsMove(jan(12), -5000), savingsMove(jan(20), 7500)]
    const interest = Array.from({ length: 25 }, (_, i) => savingsInterest(jan(i + 3), 3 + i))
    const csv = file('revolut-csv', {}, [
      csvLidl,
      currentMove(jan(5), 20000),
      currentMove(jan(12), -5000),
      currentMove(jan(20), 7500),
      line({ started: `${jan(28)} 12:00:00`, completed: `${jan(29)} 08:00:00` }),
    ])
    const savingsCsv = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, [...moves, ...interest])
    expect(identities(csv, savingsCsv).tied.get(savingsCsv.file.id)).toEqual([csv.file.id])
    // The account PDF reads the same rows with a date only, money coming in as a top-up.
    const pdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [
      pdfLidl,
      pdfMove(jan(5), 20000),
      pdfMove(jan(12), -5000),
      pdfMove(jan(20), 7500),
      { ...pdfLidl, date: jan(28) },
    ])
    const savingsPdf = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, [
      ...moves,
      ...interest,
    ])
    expect(identities(pdf, savingsPdf).tied.get(savingsPdf.file.id)).toEqual([pdf.file.id])
  })

  it("STMT-03.28 counts the pocket's interest only against a statement that lists the pocket's own Deposit lines", () => {
    const moves = [savingsMove(jan(5), 20000), savingsMove(jan(12), -5000)]
    const interest = Array.from({ length: 10 }, (_, i) => savingsInterest(jan(i + 6), 3 + i))
    const savings = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, [...moves, ...interest])
    const deposits = [depositLine(jan(5), 20000), depositLine(jan(12), -5000, { text: 'From EUR Rainy day' })]
    const edge = line({ started: `${jan(20)} 12:00:00`, completed: `${jan(21)} 08:00:00` })
    // It lists the pocket's Deposit lines, yet none of the ten days of interest: 2 of 12 meet.
    const without = file('revolut-csv', { pockets: ['Rainy day'] }, [...deposits, edge])
    expect(identities(without, savings).tied.get(savings.file.id)).toEqual([])
    // With the interest as its Deposit lines, every line meets.
    const withInterest = file('revolut-csv', { pockets: ['Rainy day'] }, [
      ...deposits,
      ...interest.map((l) =>
        depositLine(l.date!, l.amount.value, { kind: 'interest', type: 'Interest', text: l.text }),
      ),
      edge,
    ])
    expect(identities(withInterest, savings).tied.get(savings.file.id)).toEqual([
      withInterest.file.id,
    ])
    // A quiet month, interest only: the Deposit lines still tie it.
    const quiet = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, interest)
    expect(identities(withInterest, quiet).tied.get(quiet.file.id)).toEqual([withInterest.file.id])
  })

  it('STMT-03.28 a single line in common, or fewer than half of them, never ties a savings statement', () => {
    const one = file('revolut-csv', { pockets: ['Rainy day'] }, [csvLidl, csvPocket])
    const savingsOne = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, [savingsPocket])
    expect(identities(one, savingsOne).tied.get(savingsOne.file.id)).toEqual([])
    // Five moves in the days both cover, two of them named by the account statement.
    const moves = [5, 8, 11, 14, 17].map((d) => savingsMove(jan(d), 1000 * d))
    const savings = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, moves)
    const edges = [
      line({ started: `${jan(2)} 12:00:00`, completed: `${jan(3)} 08:00:00` }),
      line({ started: `${jan(28)} 12:00:00`, completed: `${jan(29)} 08:00:00` }),
    ]
    const two = file('revolut-csv', {}, [...edges, currentMove(jan(5), 5000), currentMove(jan(8), 8000)])
    expect(identities(two, savings).tied.get(savings.file.id)).toEqual([])
    const three = file('revolut-csv', {}, [
      ...edges,
      currentMove(jan(5), 5000),
      currentMove(jan(8), 8000),
      currentMove(jan(11), 11000),
    ])
    expect(identities(three, savings).tied.get(savings.file.id)).toEqual([three.file.id])
    // The day and the amount without the pocket's name, or with the direction word the wrong way
    // round, meet nothing.
    const unnamed = file('revolut-csv', {}, [
      ...edges,
      ...[5, 8, 11].map((d) => currentMove(jan(d), 1000 * d, { text: 'To Anna Example' })),
      ...[14, 17].map((d) => currentMove(jan(d), 1000 * d, { text: 'From Rainy day' })),
    ])
    expect(identities(unnamed, savings).tied.get(savings.file.id)).toEqual([])
  })

  it("STMT-03.28 another account's statement that names a pocket of the same name ties to nothing; of two that qualify and differ in whose they are, the one meeting the most", () => {
    const moves = [5, 8, 11, 14].map((d) => savingsMove(jan(d), 1000 * d))
    const savings = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, moves)
    const edges = [{ ...pdfLidl, date: jan(2) }, { ...pdfLidl, date: jan(28) }]
    const mine = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [
      ...edges,
      ...[5, 8, 11, 14].map((d) => pdfMove(jan(d), 1000 * d)),
    ])
    // The joint account has a pocket of that name too, and moves on other days and of other amounts.
    const joint = file('revolut-pdf', { iban: IBAN_B, holders: [ANNA, BEA], pockets: ['Rainy day'] }, [
      ...edges,
      pdfMove(jan(6), 4200),
      pdfMove(jan(9), -1300),
    ])
    const ties = identities(joint, mine, savings).tied
    expect(ties.get(savings.file.id)).toEqual([mine.file.id])
    expect(ties.get(joint.file.id)).toEqual([])
    // Were two of its moves to read like two of mine, it would qualify (half), and mine still wins.
    const alike = file('revolut-pdf', { iban: IBAN_B, holders: [ANNA, BEA] }, [
      ...edges,
      pdfMove(jan(5), 5000),
      pdfMove(jan(8), 8000),
    ])
    expect(identities(alike, savings).tied.get(savings.file.id)).toEqual([alike.file.id])
    expect(identities(alike, mine, savings).tied.get(savings.file.id)).toEqual([mine.file.id])
  })

  it('STMT-03.28 counts a move listed as a Deposit line and as a Current line once, and two moves of one day and amount each on its own', () => {
    const edges = [
      line({ started: `${jan(2)} 12:00:00`, completed: `${jan(3)} 08:00:00` }),
      line({ started: `${jan(28)} 12:00:00`, completed: `${jan(29)} 08:00:00` }),
    ]
    // Five moves; the export lists two of them, each as a Deposit line and as a Current line.
    const moves = [5, 8, 11, 14, 17].map((d) => savingsMove(jan(d), 1000 * d))
    const savings = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, moves)
    const both = file('revolut-csv', { pockets: ['Rainy day'] }, [
      ...edges,
      ...[5, 8].flatMap((d) => [
        depositLine(jan(d), 1000 * d),
        currentMove(jan(d), 1000 * d, { text: 'To EUR Rainy day' }),
      ]),
    ])
    expect(identities(both, savings).tied.get(savings.file.id)).toEqual([])
    // Two withdrawals of 50.00 on one day, of which the account statement lists one.
    const twins = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, [
      savingsMove(jan(5), -5000, 30000),
      savingsMove(jan(5), -5000, 25000),
    ])
    const single = file('revolut-csv', {}, [...edges, currentMove(jan(5), -5000)])
    expect(identities(single, twins).tied.get(twins.file.id)).toEqual([])
    const pair = file('revolut-csv', {}, [
      ...edges,
      currentMove(jan(5), -5000),
      currentMove(jan(5), -5000, { started: `${jan(5)} 18:30:00`, completed: `${jan(5)} 18:30:00` }),
    ])
    expect(identities(pair, twins).tied.get(twins.file.id)).toEqual([pair.file.id])
  })
})

describe('STMT-03.28 STMT-03.29 a savings statement that says not whose it is, as its CSV export', () => {
  // Four moves of "Rainy day" in January; Anna's account statements list them as Current transfers.
  const moves = [5, 8, 11, 14].map((d) => savingsMove(jan(d), 1000 * d))
  const pdfEdges = [{ ...pdfLidl, date: jan(2) }, { ...pdfLidl, date: jan(28) }]
  const annaPdf = () =>
    file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [
      ...pdfEdges,
      ...[5, 8, 11, 14].map((d) => pdfMove(jan(d), 1000 * d)),
    ])
  const savingsCsv = () => file('revolut-savings-pdf', { pockets: ['Rainy day'] }, moves)

  it("STMT-03.28 ties to the account statements that meet most of its lines, though they say whose they are, and keeps saying not whose it is", () => {
    const pdf = annaPdf()
    const csv = file('revolut-csv', {}, [
      line({ started: `${jan(2)} 12:00:00`, completed: `${jan(2)} 12:00:00` }),
      ...[5, 8, 11, 14].map((d) => currentMove(jan(d), 1000 * d)),
      line({ started: `${jan(28)} 12:00:00`, completed: `${jan(28)} 12:00:00` }),
    ])
    // The CSV is the PDF's: they share their lines, and the CSV takes the PDF's identity.
    const savings = savingsCsv()
    const { tied, identity, foldIdentity } = identities(csv, pdf, savings)
    expect(tied.get(csv.file.id)).toContain(pdf.file.id)
    expect(tied.get(savings.file.id)).toEqual([csv.file.id, pdf.file.id])
    // Its rules keep no holder (STMT-03.16); the account question takes it for the account's.
    expect(identity.get(savings.file.id)).toBeNull()
    expect(foldIdentity.get(savings.file.id)).toEqual(identity.get(pdf.file.id))
    expect(foldIdentity.get(pdf.file.id)).toEqual(identity.get(pdf.file.id))
  })

  it("STMT-03.28 ties to no other holder's statement by a line or two; of two that qualify and differ in whose they are, to the one meeting the most", () => {
    const savings = savingsCsv()
    // Bea's statement of a pocket of that name shares one move.
    const one = file('revolut-pdf', { iban: IBAN_B, holders: [BEA], pockets: ['Rainy day'] }, [
      ...pdfEdges,
      pdfMove(jan(5), 5000),
      pdfMove(jan(9), -1300),
    ])
    expect(identities(one, savings).tied.get(savings.file.id)).toEqual([])
    // Two of the four (half) qualify when hers is the only one; beside Anna's, Anna's wins.
    const two = file('revolut-pdf', { iban: IBAN_B, holders: [BEA] }, [
      ...pdfEdges,
      pdfMove(jan(5), 5000),
      pdfMove(jan(8), 8000),
    ])
    expect(identities(two, savings).tied.get(savings.file.id)).toEqual([two.file.id])
    const anna = annaPdf()
    const { tied, foldIdentity, identity } = identities(two, anna, savings)
    expect(tied.get(savings.file.id)).toEqual([anna.file.id])
    expect(foldIdentity.get(savings.file.id)).toEqual(identity.get(anna.file.id))
  })

  it("STMT-03.28 of statements that qualify, one that does not say whose it is and one that does are never both tied by a lesser count", () => {
    const savings = savingsCsv()
    const csvEdges = [
      line({ started: `${jan(2)} 12:00:00`, completed: `${jan(2)} 12:00:00` }),
      line({ started: `${jan(28)} 12:00:00`, completed: `${jan(28)} 12:00:00` }),
    ]
    // Anna's CSV with no PDF meets the four moves; Bea's PDF two of them (half). Their balances
    // differ, so the CSV is not Bea's statement in another format.
    const annaAlone = file('revolut-csv', {}, [
      ...csvEdges.map((l) => ({ ...l, balance: eur(70000) })),
      ...[5, 8, 11, 14].map((d) => currentMove(jan(d), 1000 * d, { balance: eur(60000 + d) })),
    ])
    const bea = file('revolut-pdf', { iban: IBAN_B, holders: [BEA] }, [
      ...pdfEdges,
      pdfMove(jan(5), 5000),
      pdfMove(jan(8), 8000),
    ])
    const one = identities(annaAlone, bea, savings)
    expect(one.tied.get(savings.file.id)).toEqual([annaAlone.file.id])
    expect(one.foldIdentity.get(savings.file.id)).toBeNull()
    // Anna's PDF meets the four; a CSV with no PDF of another account meets two.
    const otherAlone = file('revolut-csv', {}, [
      ...csvEdges.map((l) => ({ ...l, balance: eur(12300) })),
      currentMove(jan(5), 5000, { balance: eur(7000) }),
      currentMove(jan(8), 8000, { balance: eur(4000) }),
    ])
    const anna = annaPdf()
    const two = identities(otherAlone, anna, savings)
    expect(two.tied.get(savings.file.id)).toEqual([anna.file.id])
    expect(two.foldIdentity.get(savings.file.id)).toEqual(two.identity.get(anna.file.id))
  })

  it('STMT-03.28 a CSV alone still never ties to a savings statement that names its holder', () => {
    const csv = file('revolut-csv', {}, [
      line({ started: `${jan(2)} 12:00:00`, completed: `${jan(2)} 12:00:00` }),
      ...[5, 8, 11, 14].map((d) => currentMove(jan(d), 1000 * d)),
      line({ started: `${jan(28)} 12:00:00`, completed: `${jan(28)} 12:00:00` }),
    ])
    const named = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, moves)
    expect(identities(csv, named).tied.get(named.file.id)).toEqual([])
    // Its CSV export, which says not whose it is, is tied: neither says.
    const unnamed = savingsCsv()
    expect(identities(csv, unnamed).tied.get(unnamed.file.id)).toEqual([csv.file.id])
  })

  it("STMT-03.29 ties to the savings statement of its pocket that shares most of its lines, and is taken for that statement's holder", () => {
    const interest = Array.from({ length: 10 }, (_, i) => savingsInterest(jan(i + 15), 3 + i))
    const savingsPdf = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, [
      ...moves,
      ...interest,
    ])
    const csvExport = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, [...moves, ...interest])
    const { tied, identity, foldIdentity } = identities(savingsPdf, csvExport)
    expect(tied.get(csvExport.file.id)).toEqual([savingsPdf.file.id])
    expect(tied.get(savingsPdf.file.id)).toEqual([csvExport.file.id])
    expect(identity.get(csvExport.file.id)).toBeNull()
    expect(foldIdentity.get(csvExport.file.id)).toEqual({ iban: null, holders: [holderKey(ANNA)] })
    // The same lines under another pocket's name tie nothing.
    const car = file('revolut-savings-pdf', { pockets: ['Car'], holders: [ANNA] }, [
      ...moves,
      ...interest,
    ].map((l) => ({ ...l, pocket: 'Car' })))
    expect(identities(car, csvExport).tied.get(csvExport.file.id)).toEqual([])
    // Bea's statement of a pocket of that name, sharing one move of the four: no tie.
    const hers = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [BEA] }, [
      savingsMove(jan(5), 5000),
      savingsMove(jan(9), -1300),
      savingsMove(jan(12), 2200),
    ])
    expect(identities(hers, savingsCsv()).tied.get(hers.file.id)).toEqual([])
  })

  it('STMT-03.29 is taken for no one when the statements it is tied to differ in whose they are, or one of them does not say', () => {
    const savings = savingsCsv()
    const anna = annaPdf()
    // Bea's statement meets the four moves as well.
    const bea = file('revolut-pdf', { iban: IBAN_B, holders: [BEA] }, [
      ...pdfEdges,
      ...[5, 8, 11, 14].map((d) => pdfMove(jan(d), 1000 * d)),
    ])
    const { tied, foldIdentity } = identities(anna, bea, savings)
    expect(tied.get(savings.file.id)).toEqual([anna.file.id, bea.file.id])
    expect(foldIdentity.get(savings.file.id)).toBeNull()
    // A CSV with no PDF, of other balances, meets the four moves as Anna's PDF does.
    const alone = file('revolut-csv', {}, [
      line({ started: `${jan(2)} 12:00:00`, completed: `${jan(2)} 12:00:00`, balance: eur(70000) }),
      ...[5, 8, 11, 14].map((d) => currentMove(jan(d), 1000 * d, { balance: eur(60000 + d) })),
      line({ started: `${jan(28)} 12:00:00`, completed: `${jan(28)} 12:00:00`, balance: eur(40000) }),
    ])
    const mixed = identities(alone, anna, savings)
    expect(mixed.tied.get(savings.file.id)).toEqual([alone.file.id, anna.file.id])
    expect(mixed.foldIdentity.get(savings.file.id)).toBeNull()
  })

  it('STMT-03.29 a single line in common is too few to tie it to another savings statement, even when it is all of them', () => {
    // A one-day overlap: of its lines in the common days, one, and that one is the other's.
    const csvExport = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, [
      savingsMove(jan(5), 5000),
      savingsMove(jan(20), 7000),
    ])
    const other = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [BEA] }, [
      savingsMove(jan(1), 1100),
      savingsMove(jan(5), 5000),
    ])
    expect(identities(other, csvExport).tied.get(csvExport.file.id)).toEqual([])
  })
})

describe('STMT-03.32 the files that are one statement in two formats', () => {
  it('STMT-03.32 a CSV and its PDF are, a savings statement tied to them is not', () => {
    const csv = file('revolut-csv', { pockets: ['Rainy day'] }, [
      csvLidl,
      csvAldi,
      csvPocket,
      csvPocket2,
    ])
    const pdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [pdfLidl, pdfAldi])
    const savings = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, [
      savingsPocket,
      savingsPocket2,
    ])
    const { tied, twins } = identities(csv, pdf, savings)
    expect(tied.get(savings.file.id)).toEqual([csv.file.id])
    expect(twins.get(csv.file.id)).toEqual([pdf.file.id])
    expect(twins.get(pdf.file.id)).toEqual([csv.file.id])
    expect(twins.get(savings.file.id)).toEqual([])
  })

  it("STMT-03.32 a CSV and two months' PDFs of its account are, and so are a savings statement's CSV export and its PDF", () => {
    const lidl = (d: number) =>
      [
        line({
          started: `${jan(d)} 10:00:00`,
          completed: `${jan(d)} 12:00:00`,
          amount: eur(-100 - d),
          balance: eur(90000 + d),
        }),
        line({
          source: 'revolut-pdf',
          started: null,
          completed: null,
          date: jan(d),
          amount: eur(-100 - d),
          balance: eur(90000 + d),
        }),
      ] as const
    const all = [1, 2, 3, 4].map(lidl)
    const csv = file(
      'revolut-csv',
      {},
      all.map(([c]) => c),
    )
    const first = file(
      'revolut-pdf',
      { iban: IBAN_A, holders: [ANNA] },
      all.slice(0, 2).map(([, p]) => p),
    )
    const second = file(
      'revolut-pdf',
      { iban: IBAN_A, holders: [ANNA] },
      all.slice(2).map(([, p]) => p),
    )
    expect(identities(csv, first, second).twins.get(first.file.id)).toEqual([
      csv.file.id,
      second.file.id,
    ])
    const moves = [5, 8, 11].map((d) => savingsMove(jan(d), 1000 * d))
    const savingsPdf = file(
      'revolut-savings-pdf',
      { pockets: ['Rainy day'], holders: [ANNA] },
      moves,
    )
    const csvExport = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, moves)
    expect(identities(savingsPdf, csvExport).twins.get(csvExport.file.id)).toEqual([
      savingsPdf.file.id,
    ])
  })

  it("STMT-03.32 a CSV tied to two people's PDFs by equal counts is the twin of neither", () => {
    const lines = [1, 2].map((d) => ({
      c: line({
        started: `${jan(d)} 10:00:00`,
        completed: `${jan(d)} 12:00:00`,
        amount: eur(-100 - d),
        balance: eur(90000 + d),
      }),
      p: line({
        source: 'revolut-pdf',
        started: null,
        completed: null,
        date: jan(d),
        amount: eur(-100 - d),
        balance: eur(90000 + d),
      }),
    }))
    const csv = file(
      'revolut-csv',
      {},
      lines.map((l) => l.c),
    )
    const mine = file(
      'revolut-pdf',
      { iban: IBAN_A, holders: [ANNA] },
      lines.map((l) => l.p),
    )
    const hers = file(
      'revolut-pdf',
      { iban: IBAN_B, holders: [BEA] },
      lines.map((l) => l.p),
    )
    const { tied, twins } = identities(csv, mine, hers)
    expect(tied.get(csv.file.id)).toEqual([mine.file.id, hers.file.id])
    expect(twins.get(csv.file.id)).toEqual([])
    expect(twins.get(mine.file.id)).toEqual([])
  })
})
