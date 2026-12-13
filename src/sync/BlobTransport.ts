/**
 * Storage primitives the SqliteBlobBackend needs. Conditional PUT with
 * If-Match is the CAS handle: GET the sidecar to capture an ETag, then
 * PUT the new sidecar with If-Match: <etag>. 412 Precondition Failed
 * means another writer beat us — we treat that as CAS miss.
 *
 * The blob (db.sqlite) is uploaded without a conditional check; the
 * sidecar PUT is what serialises updates.
 */
export interface BlobTransport {
  /** Where the blob lives, without credentials: see `SyncBackend.remoteId`. */
  readonly remoteId: string

  /** The blob's and the sidecar's object keys in the bucket, named in messages to the user. */
  readonly blobKey: string
  readonly sidecarKey: string

  /**
   * GET the metadata sidecar. null = no sidecar (404): either nothing was
   * uploaded yet, or the sidecar alone was lost — `hasBlob` tells which.
   */
  getSidecar(): Promise<{ text: string; etag: string } | null>

  /**
   * HEAD the database blob: true when it is there, false on 404. Throws on
   * any other answer, which is never taken for an empty bucket (SYNC-03.11).
   */
  hasBlob(): Promise<boolean>

  /** Unconditionally PUT the database blob bytes. */
  putBlob(bytes: Uint8Array): Promise<void>

  /**
   * Conditional PUT of the sidecar.
   *  - expectedEtag === null → If-None-Match: * (only if sidecar doesn't exist).
   *  - expectedEtag !== null → If-Match: <etag>.
   * Returns false on 412 (CAS miss); throws on other non-2xx.
   */
  putSidecar(text: string, expectedEtag: string | null): Promise<boolean>

  /** GET the database blob. Throws if missing (caller checks sidecar first). */
  getBlob(): Promise<Uint8Array>

  /** Auth-only smoke check for the Settings UI Validate button. */
  validate(): Promise<void>
}
