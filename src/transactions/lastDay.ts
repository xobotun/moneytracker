/**
 * The day of the last new transaction saved with a day picked (MTKR-375, TXN-10.16): the next new
 * transaction opens on it, as if it had been picked in the date picker. Held in this tab's memory
 * only (never stored, so a reload forgets it) and for an hour after that save.
 */
export const REMEMBER_MS = 60 * 60 * 1000

let held: { day: string; at: number } | null = null

/** Remembers `day` as of `now`; null forgets it. */
export function rememberDay(day: string | null, now: number = Date.now()): void {
  held = day === null ? null : { day, at: now }
}

/** The remembered day, or null when none is held or the hour since its save has passed. */
export function rememberedDay(now: number = Date.now()): string | null {
  if (held === null) return null
  if (now - held.at >= REMEMBER_MS) {
    held = null
    return null
  }
  return held.day
}
