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
  it('STMT-03.24 ties a CSV and its PDF by the lines they share, and the CSV takes the PDF identity', () => {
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

  it("STMT-03.24 ties a savings statement to the account statement that names its pocket and shares the pocket's line, when both say whose they are", () => {
    const csv = file('revolut-csv', { pockets: ['Rainy day'] }, [csvLidl, csvAldi, csvPocket])
    const pdf = file('revolut-pdf', { iban: IBAN_A, holders: [ANNA] }, [pdfLidl, pdfAldi])
    const savings = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, [
      savingsPocket,
    ])
    expect(identities(csv, pdf, savings).tied.get(savings.file.id)).toEqual([csv.file.id])
    // The same amounts under another pocket's name: no tie by numbers alone.
    const other = file('revolut-savings-pdf', { pockets: ['Car'], holders: [ANNA] }, [
      { ...savingsPocket, pocket: 'Car' },
    ])
    expect(identities(csv, pdf, other).tied.get(other.file.id)).toEqual([])
    // Another holder's pocket of the same name: no tie.
    const hers = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [BEA] }, [
      savingsPocket,
    ])
    expect(identities(csv, pdf, hers).tied.get(hers.file.id)).toEqual([])
  })

  it('STMT-03.24 never ties a CSV alone, which says not whose it is, to a savings statement that names its holder', () => {
    const csv = file('revolut-csv', { pockets: ['Rainy day'] }, [csvLidl, csvPocket])
    const named = file('revolut-savings-pdf', { pockets: ['Rainy day'], holders: [ANNA] }, [
      savingsPocket,
    ])
    expect(identities(csv, named).tied.get(csv.file.id)).toEqual([])
    // A savings statement whose holder could not be read says nothing either: they are tied.
    const unnamed = file('revolut-savings-pdf', { pockets: ['Rainy day'] }, [savingsPocket])
    expect(identities(csv, unnamed).tied.get(csv.file.id)).toEqual([unnamed.file.id])
  })

  it("STMT-03.24 never ties by part names alone: two people's statements with the same parts and no line in common", () => {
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

describe('STMT-03.24 a CSV and an account PDF are one statement only when most of their lines meet', () => {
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

  it("STMT-03.24 never ties a CSV to another account's PDF that shares a few lines by chance", () => {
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

  it('STMT-03.24 ties a CSV to a PDF when at least half of its lines in their common days are in the PDF', () => {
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

  it("STMT-03.24 of two people's PDFs that both qualify, the CSV ties to the one it shares most with; two PDFs of one account both stay tied", () => {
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

  it('STMT-03.24 a single line in common is too few to tie, even when it is half or all of them', () => {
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
