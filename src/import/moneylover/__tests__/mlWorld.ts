import type { Account, Tag } from '@/db/types'
import type { ShortId } from '@/db/shortId'
import { emojiIcon } from '@/icons/types'

// The app's side of the invented MoneyLover exports in `fixtures/`: every name and value is
// made up. `ML_CASES` maps each case of the build plan's Task 2 table to the IDs of its rows in
// `export-1.csv`.

const T0 = new Date('2026-10-01T00:00:00.000Z')
const eur = (v: number) => ({ value: v, scale: 2, currency: 'EUR' })

function account(id: string, name: string, is_cash: boolean, currency: string, sort: number): Account {
  return {
    id: id as ShortId,
    name,
    balance: { value: 0, scale: 2, currency },
    is_cash,
    tags: [],
    colour: '#888888',
    icon: emojiIcon(is_cash ? '💶' : '💳'),
    grouping_id: null,
    sort_order: sort,
    archived_at_utc: null,
    created_at_utc: T0,
    updated_at_utc: T0,
    deleted_at_utc: null,
  }
}

function category(id: string, name: string): Tag {
  return {
    id: id as ShortId,
    kind: 'category',
    name,
    parent_id: null,
    moved_at_utc: T0,
    description: null,
    synonyms: [],
    retired_names: [],
    colour: null,
    icon: null,
    is_income: null,
    sort_order: null,
    merged_into_id: null,
    archived_at_utc: null,
    created_at_utc: T0,
    updated_at_utc: T0,
    deleted_at_utc: null,
  }
}

export const ML_ACCOUNTS = {
  main: account('mlAcctMain01', 'Main card', false, 'EUR', 0),
  wallet: account('mlAcctWalt01', 'Wallet', true, 'EUR', 1),
  kids: account('mlAcctKids01', 'Kids wallet', true, 'EUR', 2),
  travel: account('mlAcctTrvl01', 'Travel card', false, 'USD', 3),
} as const

export const ML_CATEGORIES = {
  groceries: category('mlCatGroc001', 'Groceries'),
  eatingOut: category('mlCatEatO001', 'Eating out'),
  household: category('mlCatHous001', 'Household'),
  garden: category('mlCatGard001', 'Garden'),
  tools: category('mlCatTool001', 'Tools'),
  transport: category('mlCatTran001', 'Transport'),
  gifts: category('mlCatGift001', 'Gifts'),
  fees: category('mlCatFees001', 'Fees'),
  ownMoves: category('mlCatOwnM001', 'Own moves'),
} as const

/** One line of `bank-main-card.csv`, the Revolut CSV of "Main card" (all completed, at 12:00). */
export interface MlBankLine {
  day: string // 'YYYY-MM-DD'
  text: string
  amount: number // in cents, signed
  type: 'Card Payment' | 'ATM'
  /** The ML_CASES keys this line is the app's side of. */
  cases: readonly string[]
}

export const ML_BANK_LINES: readonly MlBankLine[] = [
  { day: '2026-11-02', text: 'Corner Bakery', amount: -700, type: 'Card Payment', cases: ['W3'] },
  { day: '2026-11-02', text: 'Fresh Market', amount: -1500, type: 'Card Payment', cases: ['M6'] },
  { day: '2026-11-03', text: 'Corner Bakery', amount: -1240, type: 'Card Payment', cases: ['M1', 'W1'] },
  { day: '2026-11-04', text: 'Cafe Luna', amount: -380, type: 'Card Payment', cases: ['M2'] },
  { day: '2026-11-04', text: 'Cafe Luna', amount: -380, type: 'Card Payment', cases: ['M2'] },
  { day: '2026-11-05', text: 'Kiosk 24', amount: -999, type: 'Card Payment', cases: ['M5'] },
  { day: '2026-11-06', text: 'Fine Dining', amount: -2500, type: 'Card Payment', cases: ['M3a'] },
  { day: '2026-11-06', text: 'Hardware Hub', amount: -2000, type: 'Card Payment', cases: ['M5a'] },
  { day: '2026-11-07', text: 'Garden Centre', amount: -3000, type: 'Card Payment', cases: ['M7'] },
  { day: '2026-11-08', text: 'City Taxi', amount: -1800, type: 'Card Payment', cases: ['M10'] },
  { day: '2026-11-08', text: 'City Taxi', amount: -1200, type: 'Card Payment', cases: ['M10'] },
  { day: '2026-11-10', text: 'Cash withdrawal', amount: -5000, type: 'ATM', cases: ['T3', 'M12'] },
]

export const ML_WORLD = {
  accounts: Object.values(ML_ACCOUNTS),
  categories: Object.values(ML_CATEGORIES),
  bankFile: 'bank-main-card.csv',
  bankLines: ML_BANK_LINES,
  /**
   * Notes Pavel typed on a bank row after the bank import (set by the test, not in any file):
   * the row of the bank line `day` / `amount` on "Main card" gets `note` (W3).
   */
  edits: [{ account: 'Main card', day: '2026-11-02', amount: eur(-700), note: 'Bread and milk' }],
} as const

/** The IDs (the `ID` column) of each case's rows in `export-1.csv`. */
export const ML_CASES = {
  'M1': [23], // Main card, 3 Nov, -12.40 Bakery
  'W1': [23],
  'M2': [20, 21], // the "Coffee" twins
  'W3': [26],
  'M3a': [24],
  'M5': [16],
  'M5a': [12],
  'M6': [27],
  'M7': [10, 11], // Household 18.00 + Garden 12.00
  'M10': [8],
  'T3': [2, 3], // Send to Wallet / Received from Main card
  'M12': [2, 3],
  'T1': [4, 5], // "Send to Kids wallet " with a trailing space
  'T6': [6, 7], // to and from "Old card"
  'oneSidedTransfer': [9],
  'M13': [13, 17],
  'M14': [1],
  'M15': [28],
  'M16': [22, 25],
  'S6': [18],
  'MLOVER-09.1': [18],
  'MLOVER-01.4': [14],
  'MLOVER-01.2': [29],
  'MLOVER-02.2': [15, 19],
} as const satisfies Record<string, readonly number[]>
