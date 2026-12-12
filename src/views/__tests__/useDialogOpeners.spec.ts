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
