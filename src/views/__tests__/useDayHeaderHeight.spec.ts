import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useDayHeaderHeight } from '../useDayHeaderHeight'

// A list of days whose headers are as high as `heights` says, in the layout's <main>.
const Page = defineComponent({
  props: { days: { type: Number, default: 2 } },
  setup(props) {
    const list = ref<HTMLElement | null>(null)
    useDayHeaderHeight(
      () => list.value,
      () => props.days,
    )
    return () =>
      h(
        'div',
        { ref: list },
        Array.from({ length: props.days }, (_, i) =>
          h('section', { 'data-day': `d${i}` }, [h('h3', { 'data-day-header': '', id: `h${i}` })]),
        ),
      )
  },
})

/** jsdom has no layout: a day header is as high as `heights` says, by its id. */
function headerHeights(heights: Record<string, number>) {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return heights[this.id] ?? 0
  })
}

function scroller(): HTMLElement {
  const main = document.createElement('main')
  document.body.append(main)
  return main
}

describe('useDayHeaderHeight', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it("TXLIST-07.10 puts the tallest day header's height in <main>'s --day-header-height", async () => {
    // A header that wraps to three lines: taller than the old fixed 3.5rem (56 px).
    headerHeights({ h0: 38, h1: 84 })
    const main = scroller()
    const wrapper = mount(Page, { attachTo: main })
    await nextTick()
    expect(main.style.getPropertyValue('--day-header-height')).toBe('84px')

    wrapper.unmount()
    expect(main.style.getPropertyValue('--day-header-height')).toBe('')
  })

  it('TXLIST-07.10 measures again when the list changes size or its days change', async () => {
    const observers: FakeResizeObserver[] = []
    class FakeResizeObserver {
      targets: Element[] = []
      constructor(public callback: () => void) {
        observers.push(this)
      }
      observe(target: Element) {
        this.targets.push(target)
      }
      disconnect() {
        this.targets = []
      }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)
    const heights: Record<string, number> = { h0: 38, h1: 38 }
    headerHeights(heights)
    const main = scroller()
    const wrapper = mount(Page, { attachTo: main })
    await nextTick()
    expect(main.style.getPropertyValue('--day-header-height')).toBe('38px')

    // The window narrows: a header wraps.
    heights.h1 = 62
    observers[0]!.callback()
    expect(main.style.getPropertyValue('--day-header-height')).toBe('62px')

    // A page of days arrives, one of them tall.
    heights.h2 = 90
    await wrapper.setProps({ days: 3 })
    await nextTick()
    expect(main.style.getPropertyValue('--day-header-height')).toBe('90px')

    wrapper.unmount()
    expect(observers[0]!.targets).toEqual([])
  })

  it('TXLIST-07.10 leaves the property unset when no header has a height (nothing to measure)', async () => {
    headerHeights({})
    const main = scroller()
    mount(Page, { attachTo: main })
    await nextTick()
    expect(main.style.getPropertyValue('--day-header-height')).toBe('')
  })
})
