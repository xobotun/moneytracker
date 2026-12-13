import { formatDay, formatShortDate } from '@/format/date'
import type { FileFormat } from '@/import/types'

/** What the Import page calls each file format. */
export function formatName(format: FileFormat): string {
  switch (format) {
    case 'revolut-csv':
      return 'Revolut CSV'
    case 'revolut-pdf':
      return 'Revolut PDF'
    case 'revolut-savings-pdf':
      return 'Revolut savings statement'
    default:
      return 'Not recognised'
  }
}

/** A file named for a sentence: `name.csv (CSV)`, so two files of one account and bank read apart. */
export function fileNamed(file: { name: string; format: FileFormat }): string {
  switch (file.format) {
    case 'revolut-csv':
      return `${file.name} (CSV)`
    case 'revolut-pdf':
      return `${file.name} (PDF)`
    case 'revolut-savings-pdf':
      return `${file.name} (savings statement)`
    default:
      return file.name
  }
}

/** A file's period as the lists write it: "1 Nov – 28 Nov 2026"; the start carries its year when the years differ. */
export function periodText(from: string, to: string): string {
  if (from === to) return formatDay(to)
  const start = from.slice(0, 4) === to.slice(0, 4) ? formatShortDate(from, from) : formatDay(from)
  return `${start} – ${formatDay(to)}`
}

/** Plural words: "1 line", "2 lines". */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}

/** A file no reader could read: an unknown format whose note is not "Not recognised". */
export function isUnreadable(file: { format: FileFormat; note: string | null }): boolean {
  return file.format === 'unknown' && file.note !== 'Not recognised'
}
