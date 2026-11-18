import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import TwoStateToggle from '../TwoStateToggle.vue'

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

function toggle(modelValue: boolean) {
  wrapper = mount(TwoStateToggle, {
    props: {
      modelValue,
      offLabel: 'when',
      onLabel: 'not',
      ariaLabel: 'Food: when or not',
      'onUpdate:modelValue': (v: boolean) => wrapper!.setProps({ modelValue: v }),
    },
    global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
  })
  return wrapper.get('button')
}

describe('TwoStateToggle', () => {
  it('shows the word of its state and flips on click', async () => {
    const el = toggle(false)
    expect(el.text()).toBe('when')
    expect(el.attributes('role')).toBe('switch')
    expect(el.attributes('aria-checked')).toBe('false')
    expect(el.attributes('aria-label')).toBe('Food: when or not')
    await el.trigger('click')
    expect(wrapper!.emitted('update:modelValue')).toEqual([[true]])
    expect(el.text()).toBe('not')
    expect(el.attributes('aria-checked')).toBe('true')
    await el.trigger('click')
    expect(el.text()).toBe('when')
    expect(wrapper!.emitted('update:modelValue')).toEqual([[true], [false]])
  })

  it('looks clickable at rest: an outline and a chevron, not plain text', () => {
    const el = toggle(false)
    expect(el.classes()).toContain('p-button-outlined')
    expect(el.find('.pi-chevron-down').exists()).toBe(true)
    // It names the target for assistive tech; the icon is decoration.
    expect(el.find('.pi-chevron-down').attributes('aria-hidden')).toBe('true')
  })
})
