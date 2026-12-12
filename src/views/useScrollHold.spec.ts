import { describe, expect, it, vi } from 'vitest'
import { saveHeld } from './useScrollHold'

describe('saveHeld', () => {
  it('holds once and reports nothing when the save works', async () => {
    const hold = vi.fn(async () => {})
    const onError = vi.fn()
    await saveHeld(Promise.resolve(), hold, onError)
    expect(hold).toHaveBeenCalledTimes(1)
    expect(onError).not.toHaveBeenCalled()
  })

  it('holds again after a failed save, then hands over the error', async () => {
    const order: string[] = []
    const hold = vi.fn(async () => {
      order.push('hold')
    })
    const boom = new Error('boom')
    await saveHeld(Promise.reject(boom), hold, (e) => {
      order.push('error')
      expect(e).toBe(boom)
    })
    expect(order).toEqual(['hold', 'hold', 'error'])
  })
})
