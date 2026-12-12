import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useGeolocation } from '../useGeolocation'

type Ok = (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void
type Fail = () => void

function stub() {
  const calls: { ok: Ok; fail: Fail; options: PositionOptions }[] = []
  const getCurrentPosition = vi.fn((ok: Ok, fail: Fail, options: PositionOptions) => {
    calls.push({ ok, fail, options })
  })
  vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } })
  return { calls, getCurrentPosition }
}

const at = (latitude: number, longitude: number, accuracy: number) => ({
  coords: { latitude, longitude, accuracy },
})

describe('useGeolocation', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rounds the fix', () => {
    const { calls } = stub()
    const scope = effectScope()
    const g = scope.run(() => useGeolocation())!
    expect(g.status.value).toBe('idle')
    g.request()
    expect(g.status.value).toBe('locating')
    expect(calls[0]!.options).toEqual({
      enableHighAccuracy: true,
      timeout: 20_000,
      maximumAge: 60_000,
    })
    calls[0]!.ok(at(38.7222524999, -9.1393366, 12.4))
    expect(g.status.value).toBe('fixed')
    expect(g.fix.value).toEqual({ lat: 38.722252, lon: -9.139337, accuracy: 12 })
    scope.stop()
  })

  it('reports a refusal as unavailable', () => {
    const { calls } = stub()
    const scope = effectScope()
    const g = scope.run(() => useGeolocation())!
    g.request()
    calls[0]!.fail()
    expect(g.status.value).toBe('unavailable')
    expect(g.fix.value).toBeNull()
    scope.stop()
  })

  it('reports a device without the API as unavailable', () => {
    vi.stubGlobal('navigator', {})
    const scope = effectScope()
    const g = scope.run(() => useGeolocation())!
    g.request()
    expect(g.status.value).toBe('unavailable')
    scope.stop()
  })

  it('does nothing when asked again while locating', () => {
    const { getCurrentPosition } = stub()
    const scope = effectScope()
    const g = scope.run(() => useGeolocation())!
    g.request()
    g.request()
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
    scope.stop()
  })

  it('drops an answer after disposal', () => {
    const { calls } = stub()
    const scope = effectScope()
    const g = scope.run(() => useGeolocation())!
    g.request()
    scope.stop()
    calls[0]!.ok(at(1, 2, 3))
    expect(g.status.value).toBe('locating')
    expect(g.fix.value).toBeNull()
  })

  it('TXN-08.10 does not ask the browser when requested after disposal', () => {
    const { getCurrentPosition } = stub()
    const scope = effectScope()
    const g = scope.run(() => useGeolocation())!
    scope.stop()
    g.request()
    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(g.status.value).toBe('idle')
  })
})
