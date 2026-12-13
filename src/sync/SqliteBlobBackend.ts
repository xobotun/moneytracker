import type { Database } from '../db/Database'
import type { BlobTransport } from './BlobTransport'
import { exportDatabaseToBlob, openDatabaseFromBlob } from './sqliteBlobCodec'
import { hashDatabase } from './hashDatabase'
import type { SyncBackend } from './SyncBackend'
import type { SyncMetadata } from './types'

/**
 * The bucket holds the database blob but no metadata sidecar: someone deleted
 * the sidecar in the provider's console, or a first upload stopped between
 * its two writes (the blob goes first, see the class comment). Such a remote
 * is not empty, so it gets no first upload, which would write this device's
 * database over the remote's without a merge (MTKR-300, SYNC-03.11; the
 * GitHub backend's GitHubMissingMetadataError, SYNC-03.10).
 *
 * Claude's call, 2026-12-14: refuse, as SYNC-03.10 does, rather than merge
 * the blob as a remote with no sidecar. The blob does carry its own schema
 * version, but the sidecar is the remote's record of who uploaded what and
 * the compare-and-swap handle, and a blob left by a stopped upload may be
 * one no device ever agreed on. The message, shown as the sync's error,
 * names the missing file and the ways out.
 */
export class BlobMissingSidecarError extends Error {
  constructor(blobKey: string, sidecarKey: string) {
    super(
      `The bucket holds the database file ${blobKey} but not its metadata file ${sidecarKey}, so the app can neither merge it nor write over it. Restore ${sidecarKey} from the bucket's earlier versions if it keeps them, delete ${blobKey} if a first sync that failed left it there, or point Settings at another bucket or, with S3-compatible, another object key, then sync again.`,
    )
    this.name = 'BlobMissingSidecarError'
  }
}

/**
 * SyncBackend that stores the database as a single .sqlite blob plus a
 * metadata sidecar (db.sqlite.json). CAS via the sidecar's ETag — see
 * BlobTransport. Used by Supabase Storage and S3-compatible transports.
 *
 * Sequencing for tryUpload:
 *  1. Put the new blob (no CAS — alone, it means nothing).
 *  2. Put the new sidecar with If-Match: <expected etag>. 412 = CAS miss.
 *
 * KNOWN HAZARD (postponed, YouTrack MTKR-79): the blob lives under a fixed key,
 * so step 1 is not harmless. When step 2 loses the race, step 1 has already
 * overwritten the WINNER's blob, while the sidecar still describes the
 * winner. The loser's retry then downloads its own data, merges nothing and
 * uploads over it with a passing CAS: the winner's changes vanish from the
 * remote (they survive only on the winner's device until it syncs again).
 * Intended fix: write each blob under its own content-addressed key
 * (e.g. `db-<hash>.sqlite`, create-only), let the sidecar name the current
 * key so the sidecar CAS is the only contested write, and verify the
 * downloaded blob's hash against the sidecar's hash.
 *
 * Contract notes:
 *  - getMetadata() caches the current sidecar ETag as the CAS handle for
 *    the next tryUpload(). The cache is on this instance only, so a fresh
 *    SqliteBlobBackend must call getMetadata() before its first tryUpload
 *    — verified by test. Calling tryUpload without prior getMetadata throws
 *    unconditionally, making the CAS contract legible in test code.
 *  - getMetadata() returns null only for a bucket with neither file: a blob
 *    without its sidecar throws BlobMissingSidecarError, and tryUpload
 *    refuses after such a read too (SYNC-03.11). The blob is checked only
 *    when the sidecar is missing, so a normal sync costs no extra request.
 *  - downloadDatabase() returns a fresh in-memory Database with the synced
 *    blob opened directly via openDatabaseFromBlob.
 *  - tryUpload exports the entire database on every call (full blob upload
 *    — see the design doc's "Assumptions accepted on purpose" for why this
 *    is acceptable at personal-finance scale).
 */
export class SqliteBlobBackend implements SyncBackend {
  private cachedSidecarEtag: string | null = null
  private getMetadataCalled = false
  /** The latest getMetadata() found the blob without its sidecar (SYNC-03.11). */
  private blobWithoutSidecar = false

  constructor(private readonly transport: BlobTransport) {}

  get remoteId(): string {
    return this.transport.remoteId
  }

  async getMetadata(): Promise<SyncMetadata | null> {
    this.getMetadataCalled = true
    // Each read starts afresh: the instance lives for the session, and the
    // user may repair the bucket between two syncs.
    this.blobWithoutSidecar = false
    const sidecar = await this.transport.getSidecar()
    if (!sidecar) {
      this.cachedSidecarEtag = null
      // A blob without its sidecar is not an empty remote: the sync stops (SYNC-03.11).
      if (await this.transport.hasBlob()) {
        this.blobWithoutSidecar = true
        throw new BlobMissingSidecarError(this.transport.blobKey, this.transport.sidecarKey)
      }
      return null
    }
    this.cachedSidecarEtag = sidecar.etag
    return JSON.parse(sidecar.text) as SyncMetadata
  }

  async downloadDatabase(): Promise<Database> {
    const bytes = await this.transport.getBlob()
    return openDatabaseFromBlob(bytes)
  }

  async hashDatabase(db: Database): Promise<string> {
    return hashDatabase(db)
  }

  async tryUpload(
    localDb: Database,
    metadata: SyncMetadata,
    expected: SyncMetadata | null,
  ): Promise<boolean> {
    if (!this.getMetadataCalled) {
      throw new Error(
        'SqliteBlobBackend.tryUpload called without prior getMetadata — the backend needs the cached sidecar etag',
      )
    }
    // Never over a blob that came without its sidecar, even after the
    // refusal of getMetadata was not heeded (SYNC-03.11).
    if (this.blobWithoutSidecar) {
      throw new BlobMissingSidecarError(this.transport.blobKey, this.transport.sidecarKey)
    }
    const blob = await exportDatabaseToBlob(localDb)
    // TODO(postponed): unconditional write to the fixed blob key BEFORE the
    // CAS — a lost race overwrites the winner's blob. See the class comment.
    await this.transport.putBlob(blob)
    const ok = await this.transport.putSidecar(
      JSON.stringify(metadata) + '\n',
      expected === null ? null : this.cachedSidecarEtag,
    )
    if (ok) {
      // Re-read to capture the new etag for next call's CAS handle.
      const sidecar = await this.transport.getSidecar()
      this.cachedSidecarEtag = sidecar?.etag ?? null
    }
    return ok
  }
}
