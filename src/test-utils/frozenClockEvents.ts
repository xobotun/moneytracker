import { vi } from 'vitest'

// Vue's event invoker records the time each listener was attached and skips a handler when the
// event's first-handler time (`Date.now()`) is not after it. With `Date` frozen (the journey
// helper, the budgets and import harnesses, a spec's own fake clock) a listener attached after the
// clock stopped therefore never ran on a dispatched event, and nothing said so (MTKR-293, MTKR-311).
// Every event a test dispatches (`dispatchEvent`, `click()`) first moves a frozen clock on by a
// millisecond, so that cannot happen by accident. A real clock is left alone.

let installed = false

/** The frozen clock, moved on one millisecond; nothing when `Date` is not faked. */
function advanceFrozenClock(): void {
  if (vi.isFakeTimers()) vi.setSystemTime(Date.now() + 1)
}

/** Wraps `EventTarget.prototype.dispatchEvent` and `HTMLElement.prototype.click`, once. */
export function installFrozenClockEvents(): void {
  // Specs on the Node environment have no DOM and no events to move the clock for.
  if (installed || typeof HTMLElement === 'undefined') return
  installed = true
  const dispatch = EventTarget.prototype.dispatchEvent
  EventTarget.prototype.dispatchEvent = function (this: EventTarget, event: Event): boolean {
    advanceFrozenClock()
    return dispatch.call(this, event)
  }
  const click = HTMLElement.prototype.click
  HTMLElement.prototype.click = function (this: HTMLElement): void {
    advanceFrozenClock()
    click.call(this)
  }
}
