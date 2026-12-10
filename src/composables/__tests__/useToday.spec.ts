import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useToday } from '../useToday'

describe('useToday', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('TZ-04.1 moves today at local midnight and when the page is shown again', () => {
    vi.setSystemTime(new Date(2026, 9, 30, 23, 59, 30))
    const scope = effectScope()
    const { today, now } = scope.run(() => useToday())!
    expect(today.value).toBe('2026-10-30')
    const before = now.value

    vi.advanceTimersByTime(60_000)
    expect(today.value).toBe('2026-10-31')
    expect(now.value.getTime()).toBeGreaterThan(before.getTime())

    // A sleeping device wakes up days later: no timer ran, the page is shown again.
    vi.setSystemTime(new Date(2026, 10, 2, 10, 0, 0))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(today.value).toBe('2026-11-02')

    scope.stop()
    vi.setSystemTime(new Date(2026, 10, 3, 0, 0, 1))
    vi.advanceTimersByTime(24 * 60 * 60 * 1000)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(today.value).toBe('2026-11-02')
  })

  it('keeps `today` when only the time changes', () => {
    vi.setSystemTime(new Date(2026, 9, 30, 10, 0, 0))
    const scope = effectScope()
    const { today, now } = scope.run(() => useToday())!
    vi.setSystemTime(new Date(2026, 9, 30, 11, 0, 0))
    document.dispatchEvent(new Event('visibilitychange'))
    expect(today.value).toBe('2026-10-30')
    expect(now.value.getHours()).toBe(11)
    scope.stop()
  })
})
