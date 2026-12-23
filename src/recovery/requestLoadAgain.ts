import { forgetLastKnownRemoteState, resetLastSyncOutcome, saveLoadAgainStep } from '../sync/localState'

// Step 1 of a Load again from the remote (MTKR-388, APP-13.5, APP-13.6; the steps: loadAgain.ts),
// and of Start with an empty database (APP-13.8). Kept apart from the steps, which load the sync.

/**
 * Forgets the last-known remote state and the last sync's summary, then marks the swap for the
 * next start: the next sync merges the remote into the fresh database and never uploads that
 * database over the remote as this device's own (`decideSync`). Throws when the browser refuses
 * to store any of it; the database is untouched then, and a refusal of the mark alone leaves only
 * the forgotten state (the next sync merges).
 */
export function requestLoadAgain(): void {
  forgetLastKnownRemoteState()
  resetLastSyncOutcome()
  saveLoadAgainStep('swap')
}

/**
 * Start with an empty database (APP-13.8), for a device with no complete sync provider: forgets
 * the remote state and the last sync's summary as Load again does (a provider set up later must
 * merge, never upload the empty database as this device's own), then marks the swap that ends the
 * damaged database at the next start. Throws, with nothing marked, when the browser refuses.
 */
export function requestStartEmpty(): void {
  forgetLastKnownRemoteState()
  resetLastSyncOutcome()
  saveLoadAgainStep('empty')
}
