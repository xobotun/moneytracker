import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { usePinnedHeader } from '../usePinnedHeader'

// A page with a pinned header and a row under it.
const Page = defineComponent({
  setup() {
    const header = ref<HTMLElement | null>(null)
    usePinnedHeader(() => header.value)
    return () => h('div', [h('div', { ref: header, 'data-pinned': '' }), h('p', 'rows')])
  },
})

/** jsdom has no layout: the pinned header is as high as `height()` says. */
function headerHeight(height: () => number) {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.hasAttribute('data-pinned') ? height() : 0
  })
}

function scroller(): HTMLElement {
  const main = document.createElement('main')
  document.body.append(main)
  return main
}

describe('usePinnedHeader', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it("puts the header's height in <main>'s --pinned-height while the page is shown", () => {
    headerHeight(() => 101)
    const main = scroller()
    const wrapper = mount(Page, { attachTo: main })
    expect(main.style.getPropertyValue('--pinned-height')).toBe('101px')
    // Not the scroll padding: that would make focusing the header's own controls scroll the list.
    expect(main.style.scrollPaddingTop).toBe('')

    wrapper.unmount()
    expect(main.style.getPropertyValue('--pinned-height')).toBe('')
  })

  it('measures again when the header changes size, and stops watching when the page goes', () => {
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
    let height = 58
    headerHeight(() => height)
    const main = scroller()
    const wrapper = mount(Page, { attachTo: main })
    expect(main.style.getPropertyValue('--pinned-height')).toBe('58px')
    expect(observers[0]!.targets).toEqual([main.querySelector('[data-pinned]')])

    // A chip wraps to a second line.
    height = 120
    observers[0]!.callback()
    expect(main.style.getPropertyValue('--pinned-height')).toBe('120px')

    wrapper.unmount()
    expect(observers[0]!.targets).toEqual([])
  })

  it('does nothing outside the layout', () => {
    headerHeight(() => 101)
    const wrapper = mount(Page, { attachTo: document.body })
    expect(document.body.style.getPropertyValue('--pinned-height')).toBe('')
    wrapper.unmount()
  })
})
