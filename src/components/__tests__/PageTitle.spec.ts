import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import PageTitle from '../PageTitle.vue'
import { PAGE_BAR } from '../pageBar'

describe('PageTitle', () => {
  it("keeps the page's heading for screen readers while the top bar shows the title", async () => {
    const inBar = ref(true)
    const wrapper = mount(PageTitle, {
      slots: { default: 'Accounts' },
      global: { provide: { [PAGE_BAR as symbol]: { inBar, titleHidden: ref(false) } } },
    })
    const h1 = wrapper.find('h1')
    expect(h1.text()).toBe('Accounts')
    expect(h1.classes()).toContain('sr-only')

    inBar.value = false
    await wrapper.vm.$nextTick()
    expect(wrapper.find('h1').element).toBe(h1.element)
    expect(h1.classes()).not.toContain('sr-only')
  })

  it('looks like a plain heading outside the layout', () => {
    const wrapper = mount(PageTitle, { slots: { default: 'Accounts' } })
    expect(wrapper.find('h1').classes()).not.toContain('sr-only')
  })

  it('passes the caller classes through', () => {
    const wrapper = mount(PageTitle, { slots: { default: 'T' }, attrs: { class: 'text-xl' } })
    expect(wrapper.find('h1').classes()).toContain('text-xl')
  })
})
