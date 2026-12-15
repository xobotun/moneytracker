import { formatDay, formatShortDate } from '@/format/date'
import type { UUID } from '@/db/uuid'
import type { AccountHints, FileFormat } from '@/import/types'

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

/** What the labels read of a staged file (a `StagedFile` or a `StagedFileView` fits). */
export interface LabelFile {
  id: UUID
  name: string
  format: FileFormat
  hints: Pick<AccountHints, 'currency' | 'pockets'>
  /** Who the statement is of, once the import reads it (MTKR-324): tells two people's files apart. */
  holder?: string | null
}

/** A file's display name and its real one (`short` on screen, `full` on hover and in Download). */
export interface FileLabel {
  short: string
  full: string
}

/** The first and last day each file's staged lines name, by file id. */
export function filePeriods(
  staged: readonly {
    file_id: UUID
    line: { started: string | null; date: string | null; completed: string | null }
  }[],
): Map<UUID, { from: string; to: string }> {
  const out = new Map<UUID, { from: string; to: string }>()
  for (const { file_id, line } of staged) {
    for (const stamp of [line.started, line.date, line.completed]) {
      const day = stamp?.slice(0, 10)
      if (!day) continue
      const d = out.get(file_id)
      if (!d) out.set(file_id, { from: day, to: day })
      else {
        if (day < d.from) d.from = day
        if (day > d.to) d.to = day
      }
    }
  }
  return out
}

/** The name a file gets before two of them are told apart: bank, currency and format, or its pocket. */
function baseName(file: LabelFile): string {
  switch (file.format) {
    case 'revolut-csv':
    case 'revolut-pdf': {
      const bank = file.hints.currency ? `Revolut ${file.hints.currency}` : 'Revolut'
      return `${bank} (${file.format === 'revolut-csv' ? 'CSV' : 'PDF'})`
    }
    case 'revolut-savings-pdf': {
      const pocket = file.hints.pockets[0]
      return pocket ? `Deposit "${pocket}"` : file.name
    }
    default:
      return file.name
  }
}

/**
 * Each staged file's short name, from what the import reads of it: an account statement "Revolut
 * EUR (CSV)" / "Revolut EUR (PDF)" (bank, currency, format), a savings statement its pocket
 * `Deposit "Rainy day"`, a file no reader knows its file name. Files that would get one name are
 * told apart by their period ("Revolut EUR (CSV), 1 Nov – 28 Nov 2026"), then by holder, then by
 * a number ("Revolut EUR (CSV) (2)"). Pass all the files that show together, `periods` from
 * `filePeriods(store.staged)`.
 */
export function fileLabels(
  files: readonly LabelFile[],
  periods: ReadonlyMap<UUID, { from: string; to: string }> = new Map(),
): Map<UUID, FileLabel> {
  const short = new Map<UUID, string>()
  for (const f of files) short.set(f.id, baseName(f))
  const steps: ((f: LabelFile) => string | null)[] = [
    (f) => {
      const p = periods.get(f.id)
      return p ? periodText(p.from, p.to) : null
    },
    (f) => f.holder ?? null,
  ]
  const collisions = (group: readonly LabelFile[]): LabelFile[][] => {
    const by = new Map<string, LabelFile[]>()
    for (const f of group) by.set(short.get(f.id)!, [...(by.get(short.get(f.id)!) ?? []), f])
    return [...by.values()].filter((g) => g.length > 1)
  }
  const tell = (group: LabelFile[], step: number): void => {
    if (step >= steps.length) {
      group.forEach((f, i) => {
        if (i > 0) short.set(f.id, `${short.get(f.id)} (${i + 1})`)
      })
      return
    }
    const values = group.map((f) => steps[step]!(f))
    if (new Set(values).size > 1)
      group.forEach((f, i) => {
        if (values[i] !== null) short.set(f.id, `${short.get(f.id)}, ${values[i]}`)
      })
    for (const g of collisions(group)) tell(g, step + 1)
  }
  for (const g of collisions(files)) tell(g, 0)
  const out = new Map<UUID, FileLabel>()
  for (const f of files) out.set(f.id, { short: short.get(f.id)!, full: f.name })
  return out
}

/**
 * A file named for a sentence: `name.csv (CSV)`.
 * @deprecated Use `fileLabels(...)`'s `short` (MTKR-322); kept until the last caller has moved.
 */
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
