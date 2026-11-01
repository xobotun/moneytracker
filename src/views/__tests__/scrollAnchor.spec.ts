import { describe, it, expect } from 'vitest'
import { anchorOffset, firstRowBelow, firstRowEndingBelow, restoreAnchor } from '../scrollAnchor'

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

  it('finds the first row below a line', () => {
    const list = document.createElement('ul')
    const rows = [100, 180, 260].map((top, i) => {
      const row = document.createElement('li')
      row.dataset.id = `row-${i}`
      placeAt(row, () => top)
      list.append(row)
      return row
    })

    // The first row whose top lies at or below the line: the one that starts in view under it.
    expect(firstRowBelow(list, 150)).toBe(rows[1])
    expect(firstRowBelow(list, 180)).toBe(rows[1])
    expect(firstRowBelow(list, 300)).toBeNull()
    // Passing over a row (one a save may move away): the next one.
    expect(firstRowBelow(list, 150, 'row-1')).toBe(rows[2])
  })

  it('finds the row a line crosses, partly hidden above it or not', () => {
    const list = document.createElement('ul')
    const rows = [100, 180, 260].map((top, i) => {
      const row = document.createElement('li')
      row.dataset.id = `row-${i}`
      row.getBoundingClientRect = () => ({ top, bottom: top + 80 }) as DOMRect
      list.append(row)
      return row
    })

    // The first row whose bottom lies below the line: the one it cuts, its lower part showing.
    expect(firstRowEndingBelow(list, 150)).toBe(rows[0])
    expect(firstRowEndingBelow(list, 180)).toBe(rows[1])
    expect(firstRowEndingBelow(list, 340)).toBeNull()
  })
})
