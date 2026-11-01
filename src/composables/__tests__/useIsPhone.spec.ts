import { describe, it, expect, afterEach, vi } from 'vitest'
import { effectScope } from 'vue'
import { useIsPhone } from '../useIsPhone'

/** A matchMedia whose one query matches `matches`, and tells its listeners when it changes. */
function fakeMatchMedia(matches: boolean) {
  const listeners = new Set<(e: { matches: boolean }) => void>()
  const queries: string[] = []
  const list = {
    matches,
    addEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.add(l),
    removeEventListener: (_: string, l: (e: { matches: boolean }) => void) => listeners.delete(l),
  }
  vi.stubGlobal('matchMedia', (query: string) => {
    queries.push(query)
    return list
  })
  return {
    queries,
    listeners,
    change(next: boolean) {
      list.matches = next
      for (const l of listeners) l({ matches: next })
    },
  }
}

describe('useIsPhone', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is true below md and follows the window', () => {
    const media = fakeMatchMedia(true)
    const scope = effectScope()
    const phone = scope.run(useIsPhone)!
    expect(media.queries).toEqual(['(max-width: 767.98px)'])
    expect(phone.value).toBe(true)
    media.change(false)
    expect(phone.value).toBe(false)
    scope.stop()
    expect(media.listeners.size).toBe(0)
  })

  it('is false without matchMedia', () => {
    vi.stubGlobal('matchMedia', undefined)
    const scope = effectScope()
    expect(scope.run(useIsPhone)!.value).toBe(false)
    scope.stop()
  })
})
