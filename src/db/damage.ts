import type { SqlExecutor } from './Database'

// A damaged database (MTKR-388, APP-13): how the app tells one, and the check a sync runs before
// its first upload of an app session. A torn file can open and answer some queries, and can even return no rows without an
// error, so the errors pages meet are only one sign; `PRAGMA integrity_check` is the other.
// Not `quick_check`: on a torn file, the SQLite the app bundles (3.44) answered `quick_check` "ok".

/** SQLITE_CORRUPT and SQLITE_NOTADB, compared with an error's primary code (`code & 0xff`). */
const DAMAGE_CODES = new Set([11, 26])

/** The words SQLite and this module use for a damaged database. */
const DAMAGE_WORDS =
  /database disk image is malformed|malformed database schema|file is not a database|database on this device is damaged/i

/** Why a sync stopped before its upload: the database failed its integrity check (APP-13.2). */
export const DAMAGED_DATABASE_MESSAGE =
  'Sync stopped: the database on this device is damaged, so nothing was uploaded. Use Database repair in Settings to save a copy of it or to load your data again from the remote.'

/**
 * Why a sync stopped when the remote's copy could not be opened or read as a database (a damaged
 * or foreign blob on S3 or Supabase): the remote's fault, so no local repair is offered (APP-13.3).
 */
export function remoteDamagedMessage(cause: string): string {
  return `Sync stopped: the copy on the remote is damaged or is not a database (${cause}). The database on this device was not changed.`
}

/** Thrown when the remote's downloaded copy, not this device's database, is damaged (APP-13.3). */
export class RemoteDatabaseError extends Error {
  constructor(cause: string) {
    super(remoteDamagedMessage(cause))
    this.name = 'RemoteDatabaseError'
  }
}

/** `e` as the remote's fault when it says a database is damaged, else `e` itself. */
export function asRemoteDamage(e: unknown): unknown {
  if (e instanceof RemoteDatabaseError || !isDamagedDatabaseError(e)) return e
  return new RemoteDatabaseError(e instanceof Error ? e.message : String(e))
}

/** Thrown before an upload when the database fails its integrity check: nothing is uploaded. */
export class DatabaseDamagedError extends Error {
  /** What the check reported, at most its first lines. */
  readonly problems: readonly string[]

  constructor(problems: readonly string[]) {
    super(DAMAGED_DATABASE_MESSAGE)
    this.name = 'DatabaseDamagedError'
    this.problems = problems
  }
}

/**
 * True when `e` says the database is damaged: an error whose code is SQLITE_CORRUPT (11) or
 * SQLITE_NOTADB (26), extended codes included, or an error or text (a page's error line, which
 * carries the SQLite message) with SQLite's words for a damaged file.
 */
export function isDamagedDatabaseError(e: unknown): boolean {
  if (typeof e === 'string') return DAMAGE_WORDS.test(e)
  if (e instanceof DatabaseDamagedError) return true
  if (typeof e !== 'object' || e === null) return false
  const { code, message, cause } = e as { code?: unknown; message?: unknown; cause?: unknown }
  if (typeof code === 'number' && DAMAGE_CODES.has(code & 0xff)) return true
  if (typeof message === 'string' && DAMAGE_WORDS.test(message)) return true
  return cause !== undefined && cause !== e && isDamagedDatabaseError(cause)
}

/** The name the check's duration is recorded under (`performance.getEntriesByName`). */
export const INTEGRITY_CHECK_MEASURE = 'moneytracker: integrity check'

/**
 * Runs `PRAGMA integrity_check` on `db`: an empty list when the database is whole, else what
 * SQLite reported (at most 100 lines). A check that cannot run at all (the file cannot be read)
 * counts as failed, its error the one line. Its duration goes to the browser's performance
 * timeline under `INTEGRITY_CHECK_MEASURE`, so it can be read on a phone too.
 */
export async function checkIntegrity(db: SqlExecutor): Promise<string[]> {
  const start = performance.now()
  try {
    const rows = await db.exec<Record<string, unknown>>('PRAGMA integrity_check')
    const lines = rows.map((row) => String(Object.values(row)[0]))
    return lines.length === 1 && lines[0] === 'ok' ? [] : lines.length > 0 ? lines : ['no answer']
  } catch (e) {
    return [e instanceof Error ? e.message : String(e)]
  } finally {
    try {
      performance.measure(INTEGRITY_CHECK_MEASURE, { start })
    } catch {
      // A timeline without measures: nothing to record.
    }
  }
}

/** Rejects with `DatabaseDamagedError` when `db` fails its integrity check (APP-13.2). */
export async function assertDatabaseIntact(db: SqlExecutor): Promise<void> {
  const problems = await checkIntegrity(db)
  if (problems.length > 0) throw new DatabaseDamagedError(problems.slice(0, 5))
}

// The check runs once per app session (APP-13.2; coordinator, 2026-12-23): it holds the database
// lock for seconds on a phone (about 6 s at 12 000 transactions), and a file is torn by a write a
// reload cut off, so the damage is there from a session's start; a session that is not reloaded
// does not tear it. A page load is a session: this state lives in the module, so a reload resets it.

type SessionCheck =
  | { state: 'unchecked' }
  | { state: 'passed' }
  | { state: 'failed'; problems: readonly string[] }

let session: SessionCheck = { state: 'unchecked' }

/**
 * The sync's gate before an upload (`SyncDeps.beforeUpload`): the first call of the session runs
 * the integrity check, and once it passed, later calls pass at once. A check that failed, or could
 * not run, makes this and every later call of the session reject with `DatabaseDamagedError`,
 * without checking again.
 */
export async function assertIntactThisSession(db: SqlExecutor): Promise<void> {
  if (session.state === 'passed') return
  if (session.state === 'unchecked') {
    const problems = await checkIntegrity(db)
    session =
      problems.length === 0 ? { state: 'passed' } : { state: 'failed', problems: problems.slice(0, 5) }
  }
  if (session.state === 'failed') throw new DatabaseDamagedError(session.problems)
}

/** True once this session's check has failed: every sync then stops at its start (APP-13.2). */
export function sessionCheckFailed(): boolean {
  return session.state === 'failed'
}

/** This session's check failure, again, as the error a sync stops with. */
export function sessionDamage(): DatabaseDamagedError {
  return new DatabaseDamagedError(session.state === 'failed' ? session.problems : [])
}

/** Counts this session's database as checked: a fresh one a Load again has just made (APP-13.7). */
export function markDatabaseChecked(): void {
  session = { state: 'passed' }
}
