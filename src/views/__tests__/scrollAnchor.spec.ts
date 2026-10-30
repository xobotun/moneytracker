import { describe, it, expect } from 'vitest'
import { anchorOffset, restoreAnchor } from '../scrollAnchor'

/** Gives `el` a box whose top edge is `top()` px from the viewport's (jsdom has no layout). */
function placeAt(el: Element, top: () => number) {
  el.getBoundingClientRect = () => ({ top: top() }) as DOMRect
}

describe('scrollAnchor', () => {
  it('puts an element back at the offset it had', () => {
    const scroller = document.createElement('main')
    const el = document.createElement('button')
    scroller.append(el)
    let elTop = 230
    placeAt(scroller, () => 50)
    placeAt(el, () => elTop)
    scroller.scrollTop = 40

    const offset = anchorOffset(scroller, el)
    expect(offset).toBe(180)

    // Rows appeared above it, pushing it down the page.
    elTop = 410
    restoreAnchor(scroller, el, offset)
    expect(scroller.scrollTop).toBe(220)
  })
})
