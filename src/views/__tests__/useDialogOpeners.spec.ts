import { describe, it, expect, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { RouterView, createMemoryHistory, createRouter } from 'vue-router'
import { useDialogOpeners } from '../useDialogOpeners'

describe('useDialogOpeners: closing', () => {
  it('TXN-02.12 a second closeDialog while the first navigation is pending does nothing', async () => {
    let api!: ReturnType<typeof useDialogOpeners>
    const Page = defineComponent({
      setup() {
        api = useDialogOpeners({
          dialog: () => null,
          list: () => null,
          scroller: () => null,
          panelOpen: () => false,
          rewritten: async () => {},
        })
        return () => h('div')
      },
    })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/transactions', component: Page }],
    })
    await router.push('/transactions')
    await router.isReady()
    const wrapper = mount(defineComponent({ render: () => h(RouterView) }), {
      global: { plugins: [router] },
    })
    await api.openDialog({ mode: 'new', kind: 'expense' })
    expect(router.currentRoute.value.query).toEqual({ new: 'expense' })

    const back = vi.spyOn(router, 'back')
    const replace = vi.spyOn(router, 'replace')
    // Two closes before the first navigation has landed (a double tap).
    api.closeDialog()
    api.closeDialog()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({}))
    await new Promise((r) => setTimeout(r, 20))
    expect(back).toHaveBeenCalledTimes(1)
    expect(replace).not.toHaveBeenCalled()

    // The close is armed again: a dialog opened afterwards closes as before.
    await api.openDialog({ mode: 'new', kind: 'expense' })
    api.closeDialog()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({}))
    expect(back).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})

describe('useDialogOpeners: the focus', () => {
  /** The page mounted on a memory router, with a scroller and an Add button of its own. */
  async function mountPage() {
    let api!: ReturnType<typeof useDialogOpeners>
    const scroller = document.createElement('main')
    scroller.tabIndex = -1
    const add = document.createElement('button')
    document.body.append(scroller, add)
    const Page = defineComponent({
      setup() {
        api = useDialogOpeners({
          dialog: () => null,
          list: () => null,
          scroller: () => scroller,
          panelOpen: () => false,
          rewritten: async () => {},
        })
        return () => h('div')
      },
    })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/transactions', component: Page }],
    })
    await router.push('/transactions')
    await router.isReady()
    const wrapper = mount(defineComponent({ render: () => h(RouterView) }), {
      global: { plugins: [router] },
    })
    const done = () => {
      wrapper.unmount()
      scroller.remove()
      add.remove()
    }
    return { api, router, scroller, add, done }
  }

  it('TXN-02.13 the page scroller holds the focus while the dialog opens, without scrolling', async () => {
    const { api, router, scroller, add, done } = await mountPage()
    add.focus()
    const focus = vi.spyOn(scroller, 'focus')
    await api.openDialog({ mode: 'new', kind: 'expense' }, add)
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(document.activeElement).toBe(scroller)
    expect(router.currentRoute.value.query).toEqual({ new: 'expense' })
    done()
  })

  it('TXN-02.13 once it has closed, the focus goes back to what opened it, without scrolling', async () => {
    const { api, router, scroller, add, done } = await mountPage()
    await api.openDialog({ mode: 'new', kind: 'expense' }, add)
    expect(document.activeElement).toBe(scroller)
    const focus = vi.spyOn(add, 'focus')
    api.closeDialog()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({}))
    await vi.waitFor(() => expect(document.activeElement).toBe(add))
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    done()
  })

  it('TXN-02.13 with its opener gone, the scroller keeps the focus', async () => {
    const { api, router, scroller, add, done } = await mountPage()
    await api.openDialog({ mode: 'new', kind: 'expense' }, add)
    add.remove()
    // PrimeVue's own return of the focus has gone elsewhere by then.
    scroller.blur()
    expect(document.activeElement).toBe(document.body)
    api.closeDialog()
    await vi.waitFor(() => expect(router.currentRoute.value.query).toEqual({}))
    await new Promise((r) => setTimeout(r, 20))
    expect(document.activeElement).toBe(scroller)
    done()
  })
})
