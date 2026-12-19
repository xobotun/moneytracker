import type { FileFormat } from './types'

/**
 * The type a downloaded file is given (Download, `saveFile.ts`): by its format, else by its name's
 * extension. A savings statement is a PDF or a CSV of one table (STMT-05.14), so its name tells
 * which; without either extension it is taken for the PDF it has mostly been.
 */
export function fileTypeOf(format: FileFormat | null, name: string): string {
  const lower = name.toLowerCase()
  if (format === 'revolut-csv' || format === 'moneylover-csv') return 'text/csv'
  if (format === 'revolut-pdf') return 'application/pdf'
  if (format === 'revolut-savings-pdf') {
    return lower.endsWith('.csv') ? 'text/csv' : 'application/pdf'
  }
  if (lower.endsWith('.csv')) return 'text/csv'
  if (lower.endsWith('.pdf')) return 'application/pdf'
  return 'application/octet-stream'
}
