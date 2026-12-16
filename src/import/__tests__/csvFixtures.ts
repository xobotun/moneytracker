import { REVOLUT_CSV_HEADER } from '../revolutCsv'

// Made-up Revolut CSV rows in the layout of the real export (never copied values).

const DEFAULTS: Record<string, string> = {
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
}

/**
 * One CSV row: the completed card payment, with `over` replacing columns, in the order of
 * `columns` (the export's by default; a column it does not know is empty unless `over` gives it).
 * Quotes a field that needs it.
 */
export function row(
  over: Record<string, string> = {},
  columns: readonly string[] = REVOLUT_CSV_HEADER.split(','),
): string {
  const all: Record<string, string> = { ...DEFAULTS, ...over }
  return columns
    .map((c) => {
      const v = all[c] ?? ''
      return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
    })
    .join(',')
}

/** A whole file: the header, the rows, LF line ends, a final newline. */
export function csv(...rows: string[]): string {
  return [REVOLUT_CSV_HEADER, ...rows].join('\n') + '\n'
}
