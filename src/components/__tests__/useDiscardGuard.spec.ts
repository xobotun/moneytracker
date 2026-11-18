import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useDiscardGuard } from '../useDiscardGuard'

afterEach(() => {
  document.body.innerHTML = ''
})

function guard(changed: boolean) {
  const close = vi.fn()
  const g = useDiscardGuard({ hasChanges: () => changed, close })
  return { close, ...g }
}

describe('useDiscardGuard', () => {
  it('closes at once when nothing changed', () => {
    const { close, asking, requestClose } = guard(false)
    requestClose()
    expect(close).toHaveBeenCalledTimes(1)
    expect(asking.value).toBe(false)
  })

  it('asks, and does not close, when something changed', () => {
    const { close, asking, requestClose } = guard(true)
    requestClose()
    expect(asking.value).toBe(true)
    expect(close).not.toHaveBeenCalled()
  })

  it('discard closes and stops asking', () => {
    const { close, asking, requestClose, discard } = guard(true)
    requestClose()
    discard()
    expect(close).toHaveBeenCalledTimes(1)
    expect(asking.value).toBe(false)
  })

  it('keepEditing stops asking, without closing, and returns the focus', async () => {
    document.body.innerHTML = '<input id="a"><button id="b"></button>'
    const field = document.getElementById('a') as HTMLInputElement
    field.focus()
    const { close, asking, requestClose, keepEditing } = guard(true)
    requestClose()
    document.getElementById('b')!.focus()
    keepEditing()
    await nextTick()
    expect(asking.value).toBe(false)
    expect(close).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field)
  })

  it('a second request while asking (Escape again) keeps editing', () => {
    const { close, asking, requestClose } = guard(true)
    requestClose()
    requestClose()
    expect(asking.value).toBe(false)
    expect(close).not.toHaveBeenCalled()
  })
})
