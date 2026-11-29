import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { ImportLine } from '@/db/types'
import { rawOf, type KeyInput } from '../keys'
import type { KeyedLine, ParsedLine } from '../types'
import { eur, line } from './fixtures'

// Builders for the key and bridge specs. Every value is made up, in the layouts of the
// formats (never copied from a real statement).

export const BERLIN = 'Europe/Berlin'
export const CURRENT = asShortId('acctCurrent1')
export const HOLIDAY = asShortId('acctHoliday1')
export const RAINY = asShortId('acctRainyDy1')
export const CSV_FILE = asUuid('0194a000-0000-7000-8000-0000000000c1')
export const CSV_FILE_2 = asUuid('0194a000-0000-7000-8000-0000000000c2')
export const PDF_FILE = asUuid('0194a000-0000-7000-8000-0000000000d1')
export const SAVINGS_FILE = asUuid('0194a000-0000-7000-8000-0000000000e1')

/** A line of a Revolut account PDF: Current, `Jan 4, 2026`, out €14.93, balance €442.07. */
export function pdfLine(over: Partial<ParsedLine> = {}): ParsedLine {
  return line({
    source: 'revolut-pdf',
    started: null,
    completed: null,
    date: '2026-01-04',
    amount: eur(-1493),
    fee: eur(15),
    balance: eur(44207),
    type: '',
    text: 'Yerevan City',
    pdf: {
      purchase: null,
      rate: null,
      to: null,
      city: null,
      card: null,
      reference: null,
      iban: null,
      fee: eur(15),
      area: null,
    },
    raw: {
      Date: 'Jan 4, 2026',
      Description: 'Yerevan City',
      'Money out': '€14.93',
      'Money in': '',
      Balance: '€442.07',
    },
    ...over,
  })
}

/** A line of a Revolut savings statement: the pocket Holiday's net interest of Jan 4, 2026. */
export function savingsLine(over: Partial<ParsedLine> = {}): ParsedLine {
  return line({
    source: 'revolut-savings-pdf',
    product: 'Deposit',
    pocket: 'Holiday',
    started: null,
    completed: null,
    date: '2026-01-04',
    amount: eur(9),
    fee: eur(0),
    balance: eur(25009),
    kind: 'interest',
    type: '',
    text: 'Net interest paid to "Holiday" for Jan 4, 2026',
    raw: {
      Date: 'Jan 4, 2026',
      Description: 'Net interest paid to "Holiday" for Jan 4, 2026',
      'Gross interest': '1.75%',
      'Money in': '€0.09',
      'Money out': '',
      Balance: '€250.09',
    },
    ...over,
  })
}

/** The CSV interest line of the pocket Holiday: Amount 0.12, Fee 0.03, started and completed alike. */
export function csvInterest(over: Partial<ParsedLine> = {}): ParsedLine {
  return line({
    product: 'Deposit',
    pocket: 'Holiday',
    started: '2026-01-04 04:37:21',
    completed: '2026-01-04 04:37:21',
    amount: eur(12),
    fee: eur(3),
    balance: eur(100009),
    kind: 'interest',
    type: 'Interest',
    text: "Net Interest Paid to 'Holiday' for Jan 4, 2026",
    ...over,
  })
}

/** The line as a key input of a file, its ref `<file id>:<position>`. */
export function input(l: ParsedLine, over: Partial<Omit<KeyInput, 'line'>> = {}): KeyInput {
  const file_id =
    over.file_id ??
    (l.source === 'revolut-csv' ? CSV_FILE : l.source === 'revolut-pdf' ? PDF_FILE : SAVINGS_FILE)
  return {
    ref: `${file_id}:${l.position}`,
    file_id,
    account_id: CURRENT,
    line: l,
    zone: BERLIN,
    ...over,
  }
}

let transactionCount = 0

/** The row a keyed line was recorded as, its `raw` as stored (through JSON, as the database gives it). */
export function recordedAs(
  k: KeyedLine,
  l: ParsedLine,
  over: Partial<ImportLine> = {},
): ImportLine {
  transactionCount += 1
  const transaction_id: UUID = asUuid(
    `0194b000-0000-7000-8000-${String(transactionCount).padStart(12, '0')}`,
  )
  return {
    id: k.id,
    source: k.source,
    account_id: k.account_id,
    line_key: k.line_key,
    occurrence: k.occurrence,
    line_at_utc: k.line_at,
    state: l.state === 'pending' ? 'pending' : 'imported',
    replaced_by: null,
    transaction_id,
    text_match: k.text_match,
    kind: l.kind,
    raw: JSON.parse(JSON.stringify(rawOf(l))) as Record<string, unknown>,
    written: null,
    decision: null,
    created_at_utc: new Date('2026-01-05T09:00:00.000Z'),
    updated_at_utc: new Date('2026-01-05T09:00:00.000Z'),
    deleted_at_utc: null,
    ...over,
  }
}

/** No line looked up under other pockets' accounts (`lookUp`'s `pocketAccounts`). */
export const NO_POCKETS: ReadonlyMap<string, readonly ShortId[]> = new Map()

/** The lines by ref, as `lookUp` takes them. */
export function byRef(inputs: readonly KeyInput[]): Map<string, ParsedLine> {
  return new Map(inputs.map((i) => [i.ref, i.line]))
}
