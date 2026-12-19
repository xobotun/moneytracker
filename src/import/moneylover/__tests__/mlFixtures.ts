import { moneyAmount } from '@/db/MoneyAmount'
import { asShortId, type ShortId } from '@/db/shortId'
import { asUuid, type UUID } from '@/db/uuid'
import type { ImportLine } from '@/db/types'
import { ACCOUNTS, amd, eur, refOf, snapshot, tid } from '@/import/__tests__/reviewFixtures'
import type { ReviewSnapshot } from '../../reviewSetup'
import type { LineChoice, MoneyLoverExtras, ParsedLine, StagedFile, StagedLine } from '../../types'
import { MONEYLOVER_SOURCE } from '../types'

// MoneyLover's world, made up (never copied from a real export): its files, lines, recorded lines
// and an empty snapshot slice. Used by every MoneyLover spec.

export const ML_FILE = asUuid('0194a000-0000-7000-8000-0000000000b1')
export const ML_ACCOUNT = 'Wallet'
export { eur, amd, refOf, tid, ACCOUNTS }

/** The nine columns as the file gives them (`raw`), for a row dated `date` ('YYYY-MM-DD'). */
function rawOf(date: string, cents: number, note: string, account: string, category: string) {
  return {
    ID: '1',
    Note: note,
    Amount: (cents / 100).toFixed(2),
    Category: category,
    Account: account,
    Currency: 'EUR',
    Date: date,
    Event: '',
    'Exclude Report': 'False',
  }
}

/** A MoneyLover row as the reader produces it: `product` = its account, fee 0, no balance, completed. */
export function mlLine(
  over: Partial<ParsedLine> & { ml?: Partial<MoneyLoverExtras> } = {},
): ParsedLine {
  const { ml, ...rest } = over
  const date = rest.date ?? '2026-11-10'
  const amount = rest.amount ?? eur(-1250)
  const product = rest.product ?? ML_ACCOUNT
  const text = rest.text ?? 'Lunch'
  const extras: MoneyLoverExtras = {
    category: 'Meals',
    transfer: null,
    transfer_category: false,
    adjustment: false,
    ...ml,
  }
  return {
    source: MONEYLOVER_SOURCE,
    position: 1,
    product,
    currency: amount.currency,
    pocket: null,
    started: null,
    completed: null,
    date,
    amount,
    fee: moneyAmount(0, amount.scale, amount.currency),
    balance: null,
    kind: 'card_payment',
    type: '',
    state: 'completed',
    text,
    pdf: null,
    ...rest,
    raw: rest.raw ?? rawOf(date, amount.value, text, product, extras.category),
    ml: extras,
  }
}

/** A staged MoneyLover file. */
export function mlFile(over: Partial<StagedFile> = {}): StagedFile {
  return {
    id: ML_FILE,
    name: 'export.csv',
    format: MONEYLOVER_SOURCE,
    content_hash: `hash-${over.id ?? ML_FILE}`,
    added_at: new Date('2026-11-20T09:00:00.000Z'),
    zone: 'Europe/Berlin',
    zone_source: 'default',
    answers: {},
    hints: {
      iban: null,
      card: null,
      currency: 'EUR',
      file_name: 'export.csv',
      pockets: [],
      first_balance: null,
    },
    linked_to: null,
    note: null,
    ...over,
  }
}

export function mlStaged(
  file: UUID,
  line: ParsedLine,
  choice: LineChoice | null = null,
): StagedLine {
  return { ref: refOf(file, line), file_id: file, line, choice }
}

const STAMP = new Date('2026-11-20T09:00:00.000Z')

/** A recorded MoneyLover line: its moment is 12:00 UTC of its date (design §3.2). */
export function mlRecorded(
  over: Partial<ImportLine> & { date?: string; account?: ShortId } = {},
): ImportLine {
  const { date = '2026-11-10', account = asShortId('accRevolutEU'), ...rest } = over
  return {
    id: tid(),
    source: MONEYLOVER_SOURCE,
    account_id: account,
    line_key: `ml|${date}|-12.50|EUR`,
    occurrence: 1,
    line_at_utc: new Date(`${date}T12:00:00.000Z`),
    state: 'imported',
    replaced_by: null,
    transaction_id: tid(),
    text_match: 'lunch',
    kind: 'card_payment',
    raw: rawOf(date, -1250, 'Lunch', ML_ACCOUNT, 'Meals'),
    written: null,
    decision: null,
    created_at_utc: STAMP,
    updated_at_utc: STAMP,
    deleted_at_utc: null,
    ...rest,
  }
}

/** The review's snapshot with an empty MoneyLover slice. */
export function mlSnapshot(over: Partial<ReviewSnapshot> = {}): ReviewSnapshot {
  return snapshot({
    moneylover: {
      files: [],
      lines: [],
      missingChoices: new Map(),
      recorded: [],
      rows: [],
      statementLines: new Map(),
      statementDays: new Map(),
      stagedStatement: new Set(),
      homeZone: 'Europe/Berlin',
    },
    ...over,
  })
}
