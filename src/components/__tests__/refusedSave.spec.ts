import { afterEach, describe, expect, it, vi } from 'vitest'
import { STICKY_FOOTER, firstRefused, revealRefusal } from '../refusedSave'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('revealRefusal', () => {
  it('scrolls the field into the middle, focuses it and selects its text', async () => {
    document.body.innerHTML = '<input id="x" value="7880">'
    const input = document.getElementById('x') as HTMLInputElement
    const scrollIntoView = vi.fn()
    input.scrollIntoView = scrollIntoView
    const select = vi.spyOn(input, 'select')
    await revealRefusal('x')
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(document.activeElement).toBe(input)
    expect(select).toHaveBeenCalledOnce()
  })

  it('hands the focus of a block of controls to its first one', async () => {
    document.body.innerHTML = '<div id="box"><span>text</span><button id="first">a</button></div>'
    const box = document.getElementById('box')!
    const scrollIntoView = vi.fn()
    box.scrollIntoView = scrollIntoView
    await revealRefusal('box')
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center' })
    expect(document.activeElement).toBe(document.getElementById('first'))
  })

  it('does nothing for an id that is not on the page', async () => {
    await expect(revealRefusal('missing')).resolves.toBeUndefined()
  })
})

describe('firstRefused', () => {
  const order = [
    ['name', 'f-name'],
    ['limit', 'f-limit'],
    ['currency', 'f-currency'],
  ] as const

  it('is the first key in form order that has an error, whatever the errors object lists first', () => {
    expect(firstRefused({ currency: 'Pick one.', limit: 'Above 0.' }, order)).toEqual({
      key: 'limit',
      inputId: 'f-limit',
      reason: 'Above 0.',
    })
  })

  it('is null when nothing is refused', () => {
    expect(firstRefused({}, order)).toBeNull()
    expect(firstRefused({ name: null, limit: undefined }, order)).toBeNull()
  })
})

describe('STICKY_FOOTER', () => {
  it('is opaque and sticks at the padding edge of the Dialog content, so nothing shows below it', () => {
    const classes = STICKY_FOOTER.split(' ')
    expect(classes).toContain('bg-(--p-dialog-background)')
    // The scroller's own padding (p-5) holds a sticky box back by its width: -bottom-5 cancels it.
    expect(classes).toContain('-bottom-5')
    expect(classes).not.toContain('bottom-0')
  })
})
