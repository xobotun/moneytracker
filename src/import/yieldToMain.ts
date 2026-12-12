/**
 * Giving the main thread back during the import's long pure loops (MTKR-190): a loop over every
 * line of a big import (5,000 lines blocked it for up to about 0.8 s) works in chunks and awaits
 * `yieldNow()` between them, so input, painting and timers get their turn.
 */

type Yielder = () => Promise<void>

interface SchedulerWithYield {
  yield?: () => Promise<void>
}

/** `scheduler.yield()` where the browser has it, else one macrotask. */
const browserYield: Yielder = () => {
  const scheduler = (globalThis as { scheduler?: SchedulerWithYield }).scheduler
  if (typeof scheduler?.yield === 'function') return scheduler.yield()
  return new Promise<void>((resolve) => setTimeout(resolve, 0))
}

let yielder: Yielder = browserYield

/** Awaits a turn of the main thread. */
export function yieldNow(): Promise<void> {
  return yielder()
}

/** Tests: swap the yield function (`null` restores the browser's); returns the one before. */
export function setYieldForTests(fn: Yielder | null): void {
  yielder = fn ?? browserYield
}

/** Lines handled between two yields. */
export const YIELD_EVERY = 250

/**
 * Calls `each` on every item in order, awaiting `yieldNow()` after every `every` items (never
 * after the last one), so no stretch of the loop holds the thread for long.
 */
export async function forEachYielding<T>(
  items: Iterable<T>,
  each: (item: T) => void,
  every: number = YIELD_EVERY,
): Promise<void> {
  let n = 0
  for (const item of items) {
    if (n > 0 && n % every === 0) await yieldNow()
    each(item)
    n += 1
  }
}
