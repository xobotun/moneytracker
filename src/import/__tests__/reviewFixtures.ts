import { momentFromWallSeconds, type LocalMoment } from '@/db/LocalMoment'
import { moneyAmount, type MoneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type {
  Account,
  CategoryPart,
  ImportLine,
  ImportRule,
  Tag,
  TagDetailValues,
  Transaction,
} from '@/db/types'
import { assignOccurrences, rawOf } from '../keys'
import type { ReviewSnapshot } from '../review'
import type { LineChoice, ParsedLine, StagedFile, StagedLine, StagedTag } from '../types'

// The review's world, made up (never copied from a real statement): Pavel's accounts, his
// categories, the merchant Rewe, the answers asked so far, and builders for statement lines, his
// rows and the lines already recorded.

export const BERLIN = 'Europe/Berlin'

export const REVOLUT = asShortId('accRevolutEU')
export const RAINY = asShortId('accRainyDay1')
export const HOLIDAY = asShortId('accHoliday01')
export const CASH = asShortId('accCashEur01')
export const JOINT = asShortId('accJointEur1')
export const IDBANK = asShortId('accIdbankAMD')

export const FOOD = asShortId('catFood00001')
export const GROCERIES = asShortId('catGroceries')
export const HOUSEHOLD = asShortId('catHousehold')
export const FEES = asShortId('catBankFees1')
export const TAXES = asShortId('catTaxes0001')
export const INTEREST = asShortId('catInterest1')
export const OWN_MOVES = asShortId('catOwnMoves1')
export const REWE = asShortId('mrcRewe00001')
export const ZARA = asShortId('mrcZara00001')

export const CSV_FILE = asUuid('0194a000-0000-7000-8000-0000000000c1')
export const CSV_FILE_2 = asUuid('0194a000-0000-7000-8000-0000000000c2')
export const JOINT_FILE = asUuid('0194a000-0000-7000-8000-0000000000c3')
export const PDF_FILE = asUuid('0194a000-0000-7000-8000-0000000000d1')
export const SAVINGS_FILE = asUuid('0194a000-0000-7000-8000-0000000000e1')

export const eur = (cents: number): MoneyAmount => moneyAmount(cents, 2, 'EUR')
export const amd = (luma: number): MoneyAmount => moneyAmount(luma, 2, 'AMD')
const STAMP = new Date('2026-10-01T09:00:00.000Z')

export function account(
  id: ShortId,
  name: string,
  currency: string,
  over: Partial<Account> = {},
): Account {
  return {
    id,
    name,
    balance: moneyAmount(0, 2, currency),
    is_cash: false,
    tags: [],
    colour: 'blue',
    icon: 'wallet',
    grouping_id: null,
    sort_order: 0,
    archived_at_utc: null,
    created_at_utc: STAMP,
    updated_at_utc: STAMP,
    deleted_at_utc: null,
    ...over,
  } as Account
}

export const ACCOUNTS: Account[] = [
  account(REVOLUT, 'Revolut EUR', 'EUR'),
  account(RAINY, 'Rainy day', 'EUR'),
  account(HOLIDAY, 'Holiday', 'EUR'),
  account(CASH, 'Cash EUR', 'EUR', { is_cash: true }),
  account(JOINT, 'Joint EUR', 'EUR'),
  account(IDBANK, 'idbank AMD', 'AMD'),
]

export function tag(id: ShortId, kind: Tag['kind'], name: string, over: Partial<Tag> = {}): Tag {
  return {
    id,
    kind,
    name,
    parent_id: null,
    moved_at_utc: STAMP,
    description: null,
    synonyms: [],
    retired_names: [],
    colour: null,
    icon: null,
    is_income: null,
    merged_into_id: null,
    archived_at_utc: null,
    created_at_utc: STAMP,
    updated_at_utc: STAMP,
    deleted_at_utc: null,
    ...over,
  }
}

export const TAGS: Tag[] = [
  tag(FOOD, 'category', 'Food'),
  tag(GROCERIES, 'category', 'Groceries', { parent_id: FOOD }),
  tag(HOUSEHOLD, 'category', 'Household'),
  tag(FEES, 'category', 'Bank fees'),
  tag(TAXES, 'category', 'Taxes'),
  tag(INTEREST, 'category', 'Interest', { is_income: true }),
  tag(OWN_MOVES, 'category', 'Own moves'),
  tag(REWE, 'merchant', 'Rewe', { synonyms: ['REWE.de'] }),
  tag(ZARA, 'merchant', 'Zara'),
]

const noDetails: TagDetailValues = {
  address: null,
  position: null,
  merchant_id: null,
  radius_metres: null,
  auto_match: null,
  is_online: null,
  default_category_id: null,
  start_date: null,
  end_date: null,
  currency: null,
}
export const DETAILS = new Map<ShortId, TagDetailValues>([
  [REWE, { ...noDetails, default_category_id: GROCERIES }],
])

/** A Revolut CSV staged on this device, answered Current → Revolut EUR and Rainy day → Rainy day. */
export function csvFile(over: Partial<StagedFile> = {}): StagedFile {
  return {
    id: CSV_FILE,
    name: 'account-statement.csv',
    format: 'revolut-csv',
    content_hash: `hash-${over.id ?? CSV_FILE}`,
    added_at: new Date('2026-11-20T09:00:00.000Z'),
    zone: BERLIN,
    zone_source: 'default',
    answers: {
      'revolut-csv|Current|EUR|': { account_id: REVOLUT },
      'revolut-csv|Deposit|EUR|Rainy day': { account_id: RAINY },
    },
    hints: {
      iban: null,
      card: null,
      currency: 'EUR',
      file_name: 'account-statement.csv',
      pockets: [],
      first_balance: null,
    },
    linked_to: null,
    note: null,
    ...over,
  }
}

export function pdfFile(over: Partial<StagedFile> = {}): StagedFile {
  return csvFile({
    id: PDF_FILE,
    name: 'account-statement.pdf',
    format: 'revolut-pdf',
    answers: { 'revolut-pdf|Current|EUR|': { account_id: REVOLUT } },
    ...over,
  })
}

export function savingsFile(over: Partial<StagedFile> = {}): StagedFile {
  return csvFile({
    id: SAVINGS_FILE,
    name: 'savings-statement.pdf',
    format: 'revolut-savings-pdf',
    answers: { 'revolut-savings-pdf|Deposit|EUR|Holiday': { account_id: HOLIDAY } },
    ...over,
  })
}

/**
 * A completed Revolut CSV card payment (Current, EUR), its Completed a day after Started; `raw`
 * written from the fields, as the reader gives it.
 */
export function csv(
  position: number,
  started: string,
  cents: number,
  text: string,
  over: Partial<ParsedLine> = {},
): ParsedLine {
  const line: ParsedLine = {
    source: 'revolut-csv',
    position,
    product: 'Current',
    currency: 'EUR',
    pocket: null,
    started,
    completed: over.state && over.state !== 'completed' ? null : nextDay(started),
    date: null,
    amount: eur(cents),
    fee: eur(0),
    balance: over.state && over.state !== 'completed' ? null : eur(100000 + position),
    kind: 'card_payment',
    type: 'Card Payment',
    state: 'completed',
    text,
    pdf: null,
    raw: {},
    ...over,
  }
  return { ...line, raw: { Description: line.text, ...line.raw } }
}

/** The same time on the next day: when a card payment completes. */
function nextDay(wall: string): string {
  const d = new Date(`${wall.slice(0, 10)}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return `${d.toISOString().slice(0, 10)} ${wall.slice(11)}`
}

/** A line of the Revolut account PDF: Current, booked on `date`, its amount the account side, its fee in `pdf.fee`. */
export function pdf(
  position: number,
  date: string,
  cents: number,
  text: string,
  over: Partial<ParsedLine> = {},
  extras: Partial<NonNullable<ParsedLine['pdf']>> = {},
): ParsedLine {
  return {
    source: 'revolut-pdf',
    position,
    product: 'Current',
    currency: 'EUR',
    pocket: null,
    started: null,
    completed: null,
    date,
    amount: eur(cents),
    fee: eur(0),
    balance: over.state && over.state !== 'completed' ? null : eur(100000 + position),
    kind: 'card_payment',
    type: '',
    state: 'completed',
    text,
    pdf: {
      purchase: null,
      rate: null,
      to: null,
      city: null,
      card: '******1234',
      reference: null,
      iban: null,
      fee: null,
      area: null,
      ...extras,
    },
    raw: { Description: text },
    ...over,
  }
}

/** A line of Holiday's savings statement on `date`. */
export function saving(
  position: number,
  date: string,
  cents: number,
  text: string,
  balanceCents: number,
): ParsedLine {
  return {
    source: 'revolut-savings-pdf',
    position,
    product: 'Deposit',
    currency: 'EUR',
    pocket: 'Holiday',
    started: null,
    completed: null,
    date,
    amount: eur(cents),
    fee: eur(0),
    balance: eur(balanceCents),
    kind: 'transfer',
    type: '',
    state: 'completed',
    text,
    pdf: null,
    raw: { Description: text },
  }
}

/** The ref a staged line of a file has: `<file id>:<position>`. */
export const refOf = (file: UUID, line: ParsedLine) => `${file}:${line.position}`

export function staged(file: UUID, line: ParsedLine, choice: LineChoice | null = null): StagedLine {
  return { ref: refOf(file, line), file_id: file, line, choice }
}

/** A Berlin wall clock 'YYYY-MM-DD HH:MM:SS' as a moment. */
export const wall = (at: string, zone = BERLIN): LocalMoment =>
  momentFromWallSeconds(at.slice(0, 10), at.slice(11), zone)
/** The instant of a Berlin wall clock. */
export const instant = (at: string) => new Date(wall(at).local)

let rowCount = 0
/** A made-up transaction id. */
export function tid(): UUID {
  rowCount += 1
  return asUuid(`0194c000-0000-7000-8000-${String(rowCount).padStart(12, '0')}`)
}

/** Pavel's expense of `cents` (negative) from Revolut EUR at a Berlin wall clock, typed, in Groceries. */
export function expense(cents: number, at: string, over: Partial<Transaction> = {}): Transaction {
  const amount = eur(Math.abs(cents))
  const categories: CategoryPart[] = [
    { category_id: GROCERIES, amount__from: amount, amount__to: amount },
  ]
  return {
    id: tid(),
    account_id__from: REVOLUT,
    account_id__to: null,
    amount__from: amount,
    amount__to: amount,
    transaction_at: wall(at),
    transaction_at_source: 'typed',
    date_override: null,
    tags: [],
    categories,
    merchant_id: null,
    location_lat: null,
    location_lon: null,
    location_id: null,
    journey_id: null,
    description__user: null,
    description__auto: null,
    created_at_utc: STAMP,
    updated_at_utc: STAMP,
    deleted_at_utc: null,
    ...over,
  }
}

/** The rows the lines were recorded as, keyed as the review keys them (their file's zone, Berlin). */
export function recorded(
  items: { line: ParsedLine; account: ShortId; over?: Partial<ImportLine> }[],
): ImportLine[] {
  const { keyed } = assignOccurrences(
    items.map((item, i) => ({
      ref: `recorded:${i}`,
      file_id: asUuid('0194a000-0000-7000-8000-0000000000ff'),
      account_id: item.account,
      line: item.line,
      zone: BERLIN,
    })),
  )
  return keyed.map((k, i) => {
    const { line, over } = items[i]!
    return {
      id: k.id,
      source: k.source,
      account_id: k.account_id,
      line_key: k.line_key,
      occurrence: k.occurrence,
      line_at_utc: k.line_at,
      state: line.state === 'pending' ? 'pending' : 'imported',
      replaced_by: null,
      transaction_id: tid(),
      text_match: k.text_match,
      kind: line.kind,
      raw: JSON.parse(JSON.stringify(rawOf(line))) as Record<string, unknown>,
      written: null,
      decision: null,
      created_at_utc: STAMP,
      updated_at_utc: STAMP,
      deleted_at_utc: null,
      ...over,
    }
  })
}

export function rule(
  id: string,
  pattern: ImportRule['pattern'],
  outcome: ImportRule['outcome'],
): ImportRule {
  return {
    id: asUuid(`0194d000-0000-7000-8000-${id.padStart(12, '0')}`),
    source: null,
    account_id: null,
    pattern,
    outcome,
    created_at_utc: STAMP,
    updated_at_utc: STAMP,
    deleted_at_utc: null,
  }
}

/** A text rule: this text → that category. */
export const textRule = (id: string, text: string, category: ShortId) =>
  rule(id, { type: 'text', text, prefix: false, kind: null, sign: null }, { category_id: category })

/** One EUR is 400 AMD on every day; nothing else is known. */
export function rateOn(_day: string, from: string, to: string): number | null {
  if (from === to) return 1
  if (from === 'EUR' && to === 'AMD') return 400
  if (from === 'AMD' && to === 'EUR') return 1 / 400
  return null
}

/**
 * The review's snapshot: the CSV file, no lines, the answers fee → Bank fees, tax → Taxes, cash EUR
 * → Cash EUR; the category of moves between Pavel's own accounts not asked yet.
 */
export function snapshot(over: Partial<ReviewSnapshot> = {}): ReviewSnapshot {
  return {
    files: [csvFile()],
    lines: [],
    answers: { cash: { EUR: CASH }, fee: FEES, tax: TAXES, transfer: null },
    newTags: [] as StagedTag[],
    recorded: [],
    claimed: new Map(),
    rules: [],
    examples: [],
    transactions: [],
    refundable: [],
    around: [],
    loneLegs: [],
    linked: new Map(),
    accounts: ACCOUNTS,
    tags: TAGS,
    details: DETAILS,
    journeys: new Map(),
    zoneAt: null,
    rateOn,
    balances: new Map(),
    pickable: new Map(),
    ...over,
  }
}

/** The transactions by id, as `ReviewSnapshot.linked` holds them. */
export const linked = (...rows: Transaction[]) => new Map(rows.map((t) => [t.id, t]))

/** The answers with the category of moves between Pavel's own accounts answered: Own moves. */
export const ANSWERED_MOVES = { cash: { EUR: CASH }, fee: FEES, tax: TAXES, transfer: OWN_MOVES }
/** The answers with no fee category asked yet. */
export const NO_FEE_CATEGORY = { cash: { EUR: CASH }, fee: null, tax: TAXES, transfer: null }
