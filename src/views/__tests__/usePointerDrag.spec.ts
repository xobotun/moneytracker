import { describe, it, expect, afterEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { HOLD_MS, usePointerDrag } from '../usePointerDrag'

const touch = (type: string, clientY: number) =>
  new PointerEvent(type, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY })

describe('usePointerDrag', () => {
  let wrapper: VueWrapper | null = null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  it("ACCT-05.2 scrolls the layout's <main>, not the document, while the finger rests near its edge", async () => {
    // The layout's <main>, 500 px high under a 60 px bar, with more content than fits.
    // jsdom has no layout: the sizes are given.
    const main = document.createElement('main')
    main.style.overflowY = 'auto'
    Object.defineProperties(main, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 500 },
    })
    main.getBoundingClientRect = () => ({ top: 60, bottom: 560 }) as DOMRect
    document.body.append(main)

    let start!: ReturnType<typeof usePointerDrag>['start']
    const List = defineComponent({
      setup() {
        start = usePointerDrag({ accepts: () => true, onOver: () => {}, onEnd: () => {} }).start
        return () => h('div', { 'data-drag-item': '' }, 'Cash')
      },
    })
    wrapper = mount(List, { attachTo: main })
    const item = main.querySelector<HTMLElement>('[data-drag-item]')!

    expect(start(touch('pointerdown', 100), item, () => {})).toBe(true)
    await new Promise((r) => setTimeout(r, HOLD_MS + 20))
    // Near the bottom edge of <main> (not of the window): it scrolls down.
    window.dispatchEvent(touch('pointermove', 550))
    await new Promise((r) => setTimeout(r, 100))
    const down = main.scrollTop
    expect(down).toBeGreaterThan(0)
    // Near its top edge, just under the bar: back up.
    window.dispatchEvent(touch('pointermove', 70))
    await new Promise((r) => setTimeout(r, 100))
    expect(main.scrollTop).toBeLessThan(down)
    window.dispatchEvent(touch('pointerup', 70))

    expect(document.documentElement.scrollTop).toBe(0)
  })
})
