import { afterEach, describe, expect, it, vi } from 'vitest'
import { startUpdateChecks, UPDATE_CHECK_EVERY_MS } from '../updateChecks'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('startUpdateChecks', () => {
  it('APP-05.6 checks when the page is shown again and every hour, and stops when told', () => {
    vi.useFakeTimers()
    const update = vi.fn().mockResolvedValue(undefined)
    const stop = startUpdateChecks({ update })

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(update).not.toHaveBeenCalled()

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(update).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(UPDATE_CHECK_EVERY_MS)
    expect(update).toHaveBeenCalledTimes(2)

    stop()
    vi.advanceTimersByTime(UPDATE_CHECK_EVERY_MS * 2)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('APP-05.6 fails quietly when the check throws or the device is offline', async () => {
    vi.useFakeTimers()
    const update = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    const stop = startUpdateChecks({ update })
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_EVERY_MS)
    expect(update).toHaveBeenCalledTimes(1)

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_EVERY_MS)
    expect(update).toHaveBeenCalledTimes(1)
    stop()
  })
})
