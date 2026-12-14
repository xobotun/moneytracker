import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, ref } from 'vue'
import { mount } from '@vue/test-utils'

// MTKR-311: Vue skips a listener attached at or after an event's time; with `Date` frozen that was
// every listener attached after the clock stopped. The setup file moves a frozen clock on per event.
describe('events under a frozen clock', () => {
  afterEach(() => vi.useRealTimers())

  // Vue skips only a handler further along an event's bubbling path (the first one sets the event's
  // time), so the trap needs two listeners: the child's runs, the parent's, attached after the clock
  // stopped, was skipped.
  const Page = defineComponent({
    setup() {
      const late = ref(false)
      const ran = ref<string[]>([])
      return () =>
        h('div', [
          h('button', { id: 'first', onClick: () => (late.value = true) }, 'first'),
          late.value
            ? h('div', { id: 'parent', onClick: () => ran.value.push('parent') }, [
                h('button', { id: 'child', onClick: () => ran.value.push('child') }),
                h('input', { id: 'field', onInput: () => ran.value.push('input') }),
              ])
            : null,
          h('p', { id: 'ran' }, ran.value.join(',')),
        ])
    },
  })

  it('runs a handler further up the path, attached after the clock stopped, on click() and on dispatchEvent', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-14T12:00:00Z'))
    const w = mount(Page, { attachTo: document.body })
    document.getElementById('first')!.click()
    await nextTick()
    document.getElementById('child')!.click()
    document
      .getElementById('field')!
      .dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    // The parent listens for click only: the dispatched input stops at the field.
    expect(document.getElementById('ran')!.textContent).toBe('child,parent,input')
    w.unmount()
  })

  it('leaves a real clock alone', () => {
    const before = Date.now()
    document.body.dispatchEvent(new Event('x'))
    expect(Date.now() - before).toBeLessThan(1000)
  })
})
