import { describe, it, expect, afterEach } from 'vitest'
import { dialogOpen, isLetterKey, isTyping } from '../shortcuts'

const key = (key: string, code: string) => new KeyboardEvent('keydown', { key, code })

describe('shortcuts', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('a letter by its letter on a Latin layout, by its key on another', () => {
    expect(isLetterKey(key('n', 'KeyN'), 'n')).toBe(true)
    expect(isLetterKey(key('N', 'KeyN'), 'n')).toBe(true)
    // Cyrillic: the key where N is.
    expect(isLetterKey(key('т', 'KeyN'), 'n')).toBe(true)
    expect(isLetterKey(key('я', 'KeyZ'), 'z')).toBe(true)
    // Dvorak: B sits where N is on QWERTY, and is B.
    expect(isLetterKey(key('b', 'KeyN'), 'n')).toBe(false)
    expect(isLetterKey(key('n', 'KeyB'), 'n')).toBe(true)
    expect(isLetterKey(key('Enter', 'Enter'), 'n')).toBe(false)
  })

  it('typing: in an input, a textarea or a select (and editable text: jsdom has none)', () => {
    const field = document.createElement('input')
    const area = document.createElement('textarea')
    const plain = document.createElement('button')
    document.body.append(field, area, plain)
    expect(isTyping(field)).toBe(true)
    expect(isTyping(area)).toBe(true)
    expect(isTyping(plain)).toBe(false)
    expect(isTyping(document.body)).toBe(false)
    expect(isTyping(null)).toBe(false)
  })

  it('a dialog open: anything with role=dialog or aria-modal', () => {
    expect(dialogOpen()).toBe(false)
    const modal = document.createElement('div')
    modal.setAttribute('aria-modal', 'true')
    document.body.append(modal)
    expect(dialogOpen()).toBe(true)
    modal.remove()
    const dialog = document.createElement('div')
    dialog.setAttribute('role', 'dialog')
    document.body.append(dialog)
    expect(dialogOpen()).toBe(true)
  })
})
