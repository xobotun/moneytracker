import {
  APP_DATABASE_FILE,
  STAGING_DATABASE_FILE,
  hasFile,
  loadKeptCopy,
  readRawFile,
  type RawFileLocation,
} from '../db/rawFiles'
import { saveFile } from '../import/saveFile'
import { todayLocal } from '../money/dates'

// Database repair's downloads (MTKR-388, APP-13.4): each database file as IndexedDB holds it, read
// without SQLite, so it can be saved when SQLite cannot open it. One file per button: a page that
// starts two downloads at once makes Chrome ask whether to allow several.

/** A file the repair can save. */
export type RepairFile = 'database' | 'import' | 'kept'

/** Thrown when there is no such file on this device. */
export class NoSuchFileError extends Error {
  constructor(what: string) {
    super(`There is no ${what} on this device.`)
    this.name = 'NoSuchFileError'
  }
}

const SOURCES: Record<Exclude<RepairFile, 'kept'>, { file: RawFileLocation; name: string; what: string }> = {
  database: { file: APP_DATABASE_FILE, name: 'moneytracker', what: 'database file' },
  import: { file: STAGING_DATABASE_FILE, name: 'moneytracker-import', what: "import's database file" },
}

function save(bytes: Uint8Array, name: string): void {
  saveFile(new File([bytes as BlobPart], name, { type: 'application/vnd.sqlite3' }))
}

/**
 * Saves the file as a download named with today's date (`moneytracker-<YYYY-MM-DD>.sqlite`, the
 * import's `moneytracker-import-…`, the kept copy `moneytracker-damaged-…`). Throws
 * `NoSuchFileError` when it is not on this device.
 */
export async function exportRepairFile(which: RepairFile, idb?: IDBFactory): Promise<void> {
  const today = todayLocal()
  if (which === 'kept') {
    const kept = await loadKeptCopy(idb)
    if (kept === null) throw new NoSuchFileError('kept copy of a damaged database')
    save(kept.bytes, `moneytracker-damaged-${today}.sqlite`)
    return
  }
  const source = SOURCES[which]
  const bytes = await readRawFile(source.file, idb)
  if (bytes === null) throw new NoSuchFileError(source.what)
  save(bytes, `${source.name}-${today}.sqlite`)
}

/** Which of the optional files this device holds: the import's database, and the kept copy with its date. */
export async function optionalRepairFiles(
  idb?: IDBFactory,
): Promise<{ importFile: boolean; keptAtUtc: string | null }> {
  const [importFile, kept] = await Promise.all([
    hasFile(STAGING_DATABASE_FILE, idb).catch(() => false),
    loadKeptCopy(idb).catch(() => null),
  ])
  return { importFile, keptAtUtc: kept?.keptAtUtc ?? null }
}
