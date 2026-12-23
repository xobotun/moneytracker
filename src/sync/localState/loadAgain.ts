import { nullableJsonStore } from './storage'

// Where a "Load again from the remote" stands (MTKR-388, APP-13.5), kept across the reload it
// makes: `swap` once it was asked for (the damaged file is moved away at the next start, before
// the database opens), `sync` once a fresh database waits for its first sync. Cleared when that
// sync worked, or when the user opens the app without it.

export type LoadAgainStep = 'swap' | 'sync'

const slot = nullableJsonStore<{ step?: unknown }>('loadAgain')

/** The step a Load again waits at, or null when none is under way. */
export function loadLoadAgainStep(): LoadAgainStep | null {
  const step = slot.load()?.step
  return step === 'swap' || step === 'sync' ? step : null
}

/** Records the step. Throws when the browser refuses to store it. */
export function saveLoadAgainStep(step: LoadAgainStep): void {
  slot.save({ step })
}

/** Ends the Load again. Throws when the browser refuses to store it. */
export function clearLoadAgainStep(): void {
  slot.save(null)
}
