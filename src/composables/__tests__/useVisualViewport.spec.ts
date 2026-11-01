import { describe, it, expect, afterEach, vi } from 'vitest'
import { effectScope } from 'vue'
import { useVisualViewport } from '../useVisualViewport'

/** A visualViewport whose height and offset the test sets, telling its listeners as a browser does. */
function fakeViewport(height: number, offsetTop = 0) {
  const listeners = new Map<string, Set<() => void>>()
  const viewport = {
    height,
    offsetTop,
    addEventListener: (type: string, l: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(l)
    },
    removeEventListener: (type: string, l: () => void) => listeners.get(type)?.delete(l),
  }
  vi.stubGlobal('visualViewport', viewport)
  return {
    listening: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
    fire(type: 'resize' | 'scroll', next: { height?: number; offsetTop?: number }) {
      Object.assign(viewport, next)
      for (const l of listeners.get(type) ?? []) l()
    },
  }
}

describe('useVisualViewport', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('follows the keyboard: the height on resize, the offset on scroll', () => {
    const viewport = fakeViewport(844)
    const scope = effectScope()
    const { height, offsetTop } = scope.run(useVisualViewport)!
    expect(height.value).toBe(844)
    expect(offsetTop.value).toBe(0)

    viewport.fire('resize', { height: 520 })
    expect(height.value).toBe(520)
    viewport.fire('scroll', { offsetTop: 120 })
    expect(offsetTop.value).toBe(120)

    scope.stop()
    expect(viewport.listening()).toBe(0)
  })

  it('is null without a visualViewport', () => {
    vi.stubGlobal('visualViewport', undefined)
    const scope = effectScope()
    const { height, offsetTop } = scope.run(useVisualViewport)!
    expect(height.value).toBeNull()
    expect(offsetTop.value).toBe(0)
    scope.stop()
  })
})
