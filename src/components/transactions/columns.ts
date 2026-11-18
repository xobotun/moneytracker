import { effectiveClock } from '@/format/date'
import type { TransactionRowStyle } from '@/stores/layout-types'

/**
 * The one column spec of the Transactions list on the PC (`md` and up).
 *
 * Day headers, full rows, compact rows and the column labels all place their cells with this
 * module, so every row of a layout lines up under the same tracks. Nothing else writes a
 * `grid-cols-[…]`.
 *
 * `GRID_CLASS` values are whole literal strings, never built at runtime: Tailwind emits only the
 * class names it sees written out in the source. Cells are placed with an inline
 * `style="grid-column: …"` from `gridColumn` (a flex layout below `md` ignores it).
 */

export type ColumnKey =
  | 'time'
  | 'icon'
  | 'main'
  | 'tags'
  | 'account'
  | 'from'
  | 'paid'
  | 'amount'
  | 'base'
  | 'balance'
  | 'actions'

export type ColumnLayout =
  | 'full'
  | 'full-balance'
  | 'compact'
  | 'compact-balance'
  | 'full-actions'
  | 'full-balance-actions'
  | 'compact-actions'
  | 'compact-balance-actions'

/**
 * Full rows or compact ones, with or without the running balance of a single account, and with
 * or without a trailing track for the row's action buttons (a row outside the list; the list's
 * day headers never ask for it).
 */
export function columnLayout(
  mode: TransactionRowStyle,
  oneAccount: boolean,
  actions = false,
): ColumnLayout {
  const base = mode === 'full' ? 'full' : 'compact'
  const layout = oneAccount ? `${base}-balance` : base
  return (actions ? `${layout}-actions` : layout) as ColumnLayout
}

/** The columns of each layout, left to right. */
export const COLUMNS: Record<ColumnLayout, readonly ColumnKey[]> = {
  full: ['time', 'icon', 'main', 'from', 'paid'],
  'full-balance': ['time', 'icon', 'main', 'from', 'paid', 'balance'],
  compact: ['time', 'main', 'tags', 'account', 'amount', 'base'],
  'compact-balance': ['time', 'main', 'tags', 'amount', 'base', 'balance'],
  'full-actions': ['time', 'icon', 'main', 'from', 'paid', 'actions'],
  'full-balance-actions': ['time', 'icon', 'main', 'from', 'paid', 'balance', 'actions'],
  'compact-actions': ['time', 'main', 'tags', 'account', 'amount', 'base', 'actions'],
  'compact-balance-actions': ['time', 'main', 'tags', 'amount', 'base', 'balance', 'actions'],
}

/** One track per column of the layout, in the same order as `COLUMNS`. */
export const GRID_CLASS: Record<ColumnLayout, string> = {
  full: 'md:grid md:grid-cols-[var(--txn-time,4.5rem)_2rem_minmax(0,1fr)_minmax(8.5rem,max-content)_minmax(8.5rem,max-content)] md:gap-x-3',
  'full-balance':
    'md:grid md:grid-cols-[var(--txn-time,4.5rem)_2rem_minmax(0,1fr)_minmax(8.5rem,max-content)_minmax(8.5rem,max-content)_minmax(7rem,max-content)] md:gap-x-3',
  compact:
    'md:grid md:grid-cols-[var(--txn-time,4.5rem)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,9rem)_minmax(7.5rem,max-content)_minmax(5.5rem,max-content)] md:gap-x-3',
  'compact-balance':
    'md:grid md:grid-cols-[var(--txn-time,4.5rem)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(7.5rem,max-content)_minmax(5.5rem,max-content)_minmax(7rem,max-content)] md:gap-x-3',
  'full-actions':
    'md:grid md:grid-cols-[var(--txn-time,4.5rem)_2rem_minmax(0,1fr)_minmax(8.5rem,max-content)_minmax(8.5rem,max-content)_var(--txn-actions,12rem)] md:gap-x-3',
  'full-balance-actions':
    'md:grid md:grid-cols-[var(--txn-time,4.5rem)_2rem_minmax(0,1fr)_minmax(8.5rem,max-content)_minmax(8.5rem,max-content)_minmax(7rem,max-content)_var(--txn-actions,12rem)] md:gap-x-3',
  'compact-actions':
    'md:grid md:grid-cols-[var(--txn-time,4.5rem)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,9rem)_minmax(7.5rem,max-content)_minmax(5.5rem,max-content)_var(--txn-actions,12rem)] md:gap-x-3',
  'compact-balance-actions':
    'md:grid md:grid-cols-[var(--txn-time,4.5rem)_minmax(0,1.2fr)_minmax(0,1fr)_minmax(7.5rem,max-content)_minmax(5.5rem,max-content)_minmax(7rem,max-content)_var(--txn-actions,12rem)] md:gap-x-3',
}

function lineOf(layout: ColumnLayout, key: ColumnKey): number {
  const index = COLUMNS[layout].indexOf(key)
  if (index < 0) throw new Error(`Layout "${layout}" has no "${key}" column`)
  return index + 1
}

/** The CSS `grid-column` of one column ('4') or of a run of columns, first to last ('4 / 6'). */
export function gridColumn(
  layout: ColumnLayout,
  first: ColumnKey,
  last: ColumnKey = first,
): string {
  const start = lineOf(layout, first)
  const end = lineOf(layout, last)
  return first === last ? String(start) : `${start} / ${end + 1}`
}

/**
 * Where a day header puts its parts: the name over the columns before the first amount column,
 * the totals over the amount columns, and the balance column (if any) for the end balance.
 */
export function headerPlacement(layout: ColumnLayout): {
  name: string
  totals: string
  end: string | null
} {
  const [first, last]: [ColumnKey, ColumnKey] = layout.startsWith('full')
    ? ['from', 'paid']
    : ['amount', 'base']
  return {
    name: `1 / ${lineOf(layout, first)}`,
    totals: gridColumn(layout, first, last),
    end: COLUMNS[layout].includes('balance') ? gridColumn(layout, 'balance') : null,
  }
}

/** The text columns are left-aligned, the amount columns right-aligned; the labels read this as well as the cells. */
export const COLUMN_ALIGN: Record<ColumnKey, 'left' | 'right'> = {
  time: 'left',
  icon: 'left',
  main: 'left',
  tags: 'left',
  account: 'left',
  from: 'right',
  paid: 'right',
  amount: 'right',
  base: 'right',
  balance: 'right',
  actions: 'right',
}

/** The labelled columns of a layout, in order; `base` is the currency amounts are shown in. */
export function columnLabels(
  layout: ColumnLayout,
  base: string,
): { key: ColumnKey; label: string }[] {
  const labels: Partial<Record<ColumnKey, string>> = {
    from: 'From account',
    paid: 'Paid',
    tags: 'Category · tags',
    account: 'Account',
    amount: 'Amount',
    base: `≈ ${base}`,
    balance: 'Balance',
  }
  return COLUMNS[layout].flatMap((key) => {
    const label = labels[key]
    return label === undefined ? [] : [{ key, label }]
  })
}

/** The CSS variable the list sets to `timeColumnWidth()`; the first track reads it. */
export const TIME_VAR = '--txn-time'

/** A 12-hour clock ("11:00 PM") needs a wider time column than a 24-hour one ("23:00"). */
export function timeColumnWidth(locale?: string): string {
  return effectiveClock(locale) === '12h' ? '4.5rem' : '3.25rem'
}
