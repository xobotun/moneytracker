// Shared type definitions for the database sync module.
// See docs/scenarios/2026-05-22-database-sync-scenarios.md.

/** A raw database row: column name → value, exactly as `SELECT *` returns it. */
export type SyncRow = Record<string, unknown>

/** Metadata stored alongside the remote database blob. */
export interface SyncMetadata {
  /** Device name of the device that produced this upload. Stable identity
   *  for the sync algorithm; carries through to other devices as the value
   *  shown in their Settings "Uploaded by" rows. */
  device: string
  /** When the upload happened — ISO 8601 UTC. */
  uploadedAtUtc: string
  /** Hash of the uploaded database blob. */
  hash: string
  /** Schema (migration) version of the uploaded database. */
  migrationVersion: number
}

/** What a device recorded locally at its last successful sync. */
export interface RemoteState {
  /** Device name (matches `SyncMetadata.device` of the recorded upload). */
  device: string
  uploadedAtUtc: string
  hash: string
}

/**
 * How a row-level conflict was resolved. `loop-undone`: the merge combined two
 * changes into a parent loop or a merge cycle of tags, and the later change
 * was undone. `delete-undone`: a delete was undone after the merge — of a
 * category a live transaction uses (see `repairTags`), or of an account,
 * merchant, place or journey that a live transaction (for an account, also a
 * live balance correction) uses which the side holding the tombstone did not
 * have before the merge (`repairTags`, `repairAccounts`).
 */
export type ConflictResolution =
  | 'delete-wins'
  | 'rank-wins'
  | 'latest-update-wins'
  | 'loop-undone'
  | 'delete-undone'

/**
 * A row changed on both sides since the two sides last agreed (the base, or
 * the cutoff when there is none), or a tag or an account whose change a
 * post-merge repair undid. `local` / `remote` are the row as each side had it
 * before the merge — an empty object when a side lacked it (only a repair can
 * involve such a row). `winner` is the side whose version was kept; for
 * `loop-undone` and `delete-undone`, the side whose parent or liveness the
 * row went back to.
 */
export interface SyncConflict {
  table: string
  primaryKey: string
  local: SyncRow
  remote: SyncRow
  winner: 'local' | 'remote'
  resolution: ConflictResolution
}

/**
 * The live rows that use something deleted, on one database: the deleted
 * row's id → its users, each as `<table>:<id>` (a transaction's merchant,
 * place, journey or account, a transfer's category; a balance correction's
 * account or category).
 */
export type Uses = ReadonlyMap<string, ReadonlySet<string>>

/**
 * What one side of a merge had before it, for the repairs after it: its
 * `tags` and `accounts` rows by id, and the live uses it had of the ones it
 * held deleted. A deleted account, merchant, place or journey, or a category
 * only transfers or corrections use, comes back only for a use the side
 * holding its tombstone did not have.
 */
export interface MergeSide {
  tags: ReadonlyMap<string, SyncRow>
  accounts: ReadonlyMap<string, SyncRow>
  /** Of its deleted merchants, places and journeys, and of its deleted categories on transfers and corrections. */
  tagUses: Uses
  /** Of its deleted accounts. */
  accountUses: Uses
}

/** Outcome of a sync run, surfaced to the caller (UI lands in the follow-up plan). */
export type SyncOutcomeDecision =
  | 'none' // scenario 1 — databases identical
  | 'first-sync-upload' // remote was empty
  | 'upload-local' // scenario 2.1 — the remote is this device's own last upload, as it recorded it
  | 'merge' // scenario 2.2 — merged a foreign upload
  | 'aborted-app-outdated' // remote schema newer than this app

export interface SyncOutcome {
  decision: SyncOutcomeDecision
  conflicts: SyncConflict[]
  uploaded: boolean
  /**
   * Set on a merge of a remote last written under this device's name that is
   * not the upload this device saved as its own: another device has the same
   * name (or this device lost what it knew of its last sync). See `decideSync`.
   */
  nameClash?: true
}

export { EPOCH_UTC } from '../db/epoch'
