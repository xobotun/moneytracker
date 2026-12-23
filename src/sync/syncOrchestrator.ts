import type { Database, SqlExecutor } from '../db/Database'
import type { RemoteState, SyncMetadata, SyncOutcome } from './types'
import { EPOCH_UTC } from './types'
import type { SyncBackend } from './SyncBackend'
import { readSchemaVersion, decideSchemaAction } from './schemaVersion'
import { mergeDatabases } from './mergeEngine'
import { isSeedRow } from './syncColumns'
import { baseDetector, cutoffDetector, type ChangeDetector } from './changeDetection'
import {
  hashRows,
  readSyncBase,
  readSyncBaseInfo,
  readSyncedRows,
  writeSyncBase,
  type BaseSource,
} from './syncBase'

/** Scenario decision from "2. Sync needed" of the sync scenarios doc. */
export type SyncDecision = 'none' | 'upload-local' | 'merge'

/**
 * Pure scenario logic (the table: docs/plans/2026-12-10-stories-build-design.md §4.2):
 *  - hashes equal → "none" (scenario 1)
 *  - hashes differ, and the remote is this device's own last upload → "upload-local" (scenario 2.1)
 *  - hashes differ otherwise → "merge" (scenario 2.2)
 *
 * The remote carries only its last uploader's name, so a name alone cannot
 * tell this device from another one given the same name. The remote counts
 * as this device's own upload only when it also is the upload this device
 * saved after it (`lastKnown`: the same hash and upload time). A remote under
 * this device's name that is not that upload is merged, never uploaded over,
 * and `nameClash` says so: another device has the same name, or this device
 * lost what it knew of its last sync. A remote under another name (another
 * device, or this one before a rename) merges with no clash.
 */
export function decideSync(
  localHash: string,
  remoteMeta: SyncMetadata,
  deviceName: string,
  lastKnown: RemoteState | null,
): { decision: SyncDecision; nameClash: boolean } {
  if (localHash === remoteMeta.hash) return { decision: 'none', nameClash: false }
  if (remoteMeta.device !== deviceName) return { decision: 'merge', nameClash: false }
  const ownUpload =
    lastKnown !== null &&
    lastKnown.hash === remoteMeta.hash &&
    lastKnown.uploadedAtUtc === remoteMeta.uploadedAtUtc
  return ownUpload
    ? { decision: 'upload-local', nameClash: false }
    : { decision: 'merge', nameClash: true }
}

/**
 * How the merge tells which side changed a row: by the sync base when this
 * device has one agreed with this remote at this schema version, otherwise by
 * the cutoff of the last sync. A base from another remote describes another
 * history (a stale remote's old rows would look changed, and win), and a
 * migration changes the hash of every row.
 */
export async function changeDetectorFor(
  db: SqlExecutor,
  source: BaseSource,
  lastKnown: RemoteState | null,
): Promise<ChangeDetector> {
  const info = await readSyncBaseInfo(db)
  if (info?.remoteId === source.remoteId && info.schemaVersion === source.schemaVersion) {
    return baseDetector(await readSyncBase(db))
  }
  return cutoffDetector(lastKnown?.uploadedAtUtc ?? EPOCH_UTC)
}

/** Everything `runSync` needs, injected so the orchestrator stays testable. */
export interface SyncDeps {
  backend: SyncBackend
  /** This device's identity, carried through to other devices in SyncMetadata.device. */
  deviceName: string
  /** Current time — injectable so tests are deterministic. */
  now: () => Date
  /** Brings a downloaded older-schema database up to the current schema. */
  migrate: (db: Database) => Promise<void>
  loadLastKnown: () => RemoteState | null
  saveLastKnown: (state: RemoteState) => void
  /** How many times to try before giving up when other devices keep winning the upload race. Default 5. */
  maxAttempts?: number
  /** Waits between attempts — injectable so tests don't sleep. Defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>
  /**
   * Called each time a merge has committed into the local database, before
   * its upload: from then on the local database holds what the merge
   * brought, though the upload may still fail (then `runSync` rejects) or
   * lose the race. Then the next attempt starts over from the remote, and
   * need not end in a merge or an upload: it may stop for a remote written
   * by a newer app, or reject (a failure, or too many attempts).
   */
  onMerged?: () => void
  /**
   * Called before an upload, in every branch that uploads (the first sync,
   * after a merge, an upload-local) and on `none`: writes this device's home
   * zone as a seed when the local database holds none (`seedHomeZone`). In
   * every such branch a local database with no home zone means the remote has
   * none either. Without it nothing is seeded. Not called when the remote was
   * written by a newer app. Resolves true when it wrote.
   */
  seedSettings?: (db: Database) => Promise<boolean>
  /**
   * Called first in every upload, in every branch that uploads, before the rows are read: a
   * rejection stops the sync with nothing uploaded (the integrity check, run once per app session,
   * APP-13.2). Kept before the read so the window between the read and the upload stays short.
   */
  beforeUpload?: (db: Database) => Promise<void>
}

const DEFAULT_MAX_ATTEMPTS = 5
const BASE_BACKOFF_MS = 1000

/** Returned by one attempt when the compare-and-swap upload lost to another device. */
const CAS_MISS = Symbol('cas-miss')

function remoteStateOf(meta: SyncMetadata): RemoteState {
  return { device: meta.device, uploadedAtUtc: meta.uploadedAtUtc, hash: meta.hash }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Runs the full sync algorithm (see docs/scenarios/2026-05-22-database-sync-scenarios.md).
 * Mutates `localDb` in place when a merge happens, and keeps its sync base
 * (syncBase.ts): the state this device last agreed on with the remote. The
 * caller closes `localDb`.
 *
 * When another device uploads between our read and our compare-and-swap, the
 * attempt is retried from scratch (re-read the remote, re-decide, re-merge),
 * with exponential backoff, at most `maxAttempts` times. The bound matters: a
 * backend that keeps answering "conflict" (e.g. a stale HTTP cache, or a
 * non-CAS error mapped to a CAS miss) would otherwise loop forever and hammer
 * the provider.
 */
export async function runSync(localDb: Database, deps: SyncDeps): Promise<SyncOutcome> {
  const maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const sleep = deps.sleep ?? defaultSleep
  for (let attempt = 1; ; attempt++) {
    const outcome = await attemptSync(localDb, deps)
    if (outcome !== CAS_MISS) return outcome
    if (attempt >= maxAttempts) {
      throw new Error(
        `runSync: the remote kept changing during sync; gave up after ${maxAttempts} attempts`,
      )
    }
    // Exponential backoff plus up to 50% jitter, so two devices racing each
    // other don't retry in lockstep.
    const delay = BASE_BACKOFF_MS * 2 ** (attempt - 1)
    await sleep(delay * (1 + Math.random() * 0.5))
  }
}

/** One pass of the algorithm. Returns CAS_MISS when the upload lost a race. */
async function attemptSync(
  localDb: Database,
  deps: SyncDeps,
): Promise<SyncOutcome | typeof CAS_MISS> {
  const localVersion = await readSchemaVersion(localDb)
  const localHash = await deps.backend.hashDatabase(localDb)
  const remoteMeta = await deps.backend.getMetadata()
  // What a base written by this sync is agreed with.
  const source: BaseSource = { remoteId: deps.backend.remoteId, schemaVersion: localVersion }

  /**
   * Compare-and-swap upload of the local database. On success the uploaded
   * rows become the last-known remote state and the sync base. The rows are
   * read before the upload, so the base may be older than what was uploaded
   * (an app write landing in between), never newer; the stamp carries their
   * hash. Only the read and that hash come before the upload, to keep the
   * window short: the rows' own hashes are computed after it, from the same
   * rows.
   */
  const upload = async (expected: SyncMetadata | null): Promise<boolean> => {
    await deps.beforeUpload?.(localDb)
    const read = await readSyncedRows(localDb)
    const meta: SyncMetadata = {
      device: deps.deviceName,
      uploadedAtUtc: deps.now().toISOString(),
      hash: read.databaseHash,
      migrationVersion: localVersion,
    }
    if (!(await deps.backend.tryUpload(localDb, meta, expected))) return false
    deps.saveLastKnown(remoteStateOf(meta))
    const snapshot = await hashRows(read)
    await localDb.transaction((tx) => writeSyncBase(tx, snapshot, source))
    return true
  }

  // First sync — the remote has no database yet. Nothing to merge; upload local.
  if (remoteMeta === null) {
    await deps.seedSettings?.(localDb)
    // Another device's first upload may win the race; then there is a remote
    // to merge, and recording ours as the baseline would be a lie.
    if (!(await upload(null))) return CAS_MISS
    return { decision: 'first-sync-upload', conflicts: [], uploaded: true }
  }

  const lastKnown = deps.loadLastKnown()
  const { decision, nameClash } = decideSync(localHash, remoteMeta, deps.deviceName, lastKnown)

  // Scenario 1 — databases already identical.
  if (decision === 'none') {
    // Neither side holds a home zone: seed one, and upload it (a seed changes the hash).
    // (Not over a remote a newer app wrote: its version would go down.)
    if (remoteMeta.migrationVersion <= localVersion && (await deps.seedSettings?.(localDb))) {
      if (!(await upload(remoteMeta))) return CAS_MISS
      return { decision: 'none', conflicts: [], uploaded: true }
    }
    deps.saveLastKnown(remoteStateOf(remoteMeta))
    await adoptAsBase(localDb, source, remoteMeta.hash)
    return { decision: 'none', conflicts: [], uploaded: false }
  }

  // Scenario 2.1 — the remote is this device's own last upload; it has
  // nothing foreign, so just upload the local database.
  if (decision === 'upload-local') {
    await deps.seedSettings?.(localDb)
    if (!(await upload(remoteMeta))) return CAS_MISS // remote moved underneath us; next attempt will merge it
    return { decision: 'upload-local', conflicts: [], uploaded: true }
  }

  // Scenario 2.2 — merge a foreign upload, then compare-and-swap the result.
  const schemaAction = decideSchemaAction(localVersion, remoteMeta.migrationVersion)
  if (schemaAction === 'abort-app-outdated') {
    return { decision: 'aborted-app-outdated', conflicts: [], uploaded: false }
  }

  const remoteDb = await deps.backend.downloadDatabase()
  try {
    if (schemaAction === 'migrate-remote-then-merge') {
      await deps.migrate(remoteDb)
    }
    const changes = await changeDetectorFor(localDb, source, lastKnown)
    // The merge also makes the remote's rows the base: should the upload
    // lose the race, the next attempt compares with the remote it merged.
    // A seed that lost loses nobody's change: settled, not reported (isSeedRow).
    const conflicts = (await mergeDatabases(localDb, remoteDb, changes, source)).filter(
      (c) => !isSeedRow(c.table, c.winner === 'remote' ? c.local : c.remote),
    )
    deps.onMerged?.()
    await deps.seedSettings?.(localDb)

    if (!(await upload(remoteMeta))) return CAS_MISS // another device uploaded during our merge; re-merge next attempt
    return nameClash
      ? { decision: 'merge', conflicts, uploaded: true, nameClash: true }
      : { decision: 'merge', conflicts, uploaded: true }
  } finally {
    await remoteDb.close()
  }
}

/**
 * When nothing needed syncing, the local rows are the remote's: make them the
 * base, so the next merge can tell which side changed a row — unless the base
 * already is that state. The rows are read and hashed again, and written only
 * if they still are the remote's: an app write may have landed since the hash
 * that found nothing to sync.
 */
async function adoptAsBase(
  localDb: Database,
  source: BaseSource,
  remoteHash: string,
): Promise<void> {
  const info = await readSyncBaseInfo(localDb)
  if (
    info?.remoteId === source.remoteId &&
    info.schemaVersion === source.schemaVersion &&
    info.databaseHash === remoteHash
  ) {
    return
  }
  const read = await readSyncedRows(localDb)
  if (read.databaseHash !== remoteHash) return
  const snapshot = await hashRows(read)
  await localDb.transaction((tx) => writeSyncBase(tx, snapshot, source))
}
