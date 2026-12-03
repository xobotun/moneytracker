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

/** A file's period as the lists write it: "1 Nov – 28 Nov 2026"; the start carries its year when the years differ. */
export function periodText(from: string, to: string): string {
  if (from === to) return formatDay(to)
  const start = from.slice(0, 4) === to.slice(0, 4) ? formatShortDate(from, from) : formatDay(from)
  return `${start} – ${formatDay(to)}`
}

/** A file's size: "812 B", "48 KB", "1.2 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** Plural words: "1 line", "2 lines". */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`
}
