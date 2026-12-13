import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import LookFields from '../LookFields.vue'
import { DERIVED_CLASS } from '@/components/derived'
import { GROUPING_ICON } from '@/components/accounts/groupingForm'

// No colour in use: the colour picker offers its presets (ColourPicker.spec covers the rest).
vi.mock('@/db/init', () => ({ getLooksRepository: () => ({ coloursInUse: async () => [] }) }))

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

function mountLook(props: Record<string, unknown> = {}) {
  wrapper = mount(LookFields, {
    props: {
      icon: GROUPING_ICON,
      colour: '#3b82f6',
      ownerNoun: 'budget',
      fallback: GROUPING_ICON,
      ...props,
    },
    global: { plugins: [PrimeVue] },
    attachTo: document.body,
  })
  return wrapper
}

describe('LookFields', () => {
  it('has the Icon fieldset, then the Colour one, with the custom colour input', () => {
    const w = mountLook()
    expect([...w.element.querySelectorAll('legend')].map((l) => l.textContent?.trim())).toEqual([
      'Icon',
      'Colour',
    ])
    expect(w.find('input[type="color"]').exists()).toBe(true)
  })

  it('a source makes that block faint, titled with the source; without one it is plain', () => {
    const w = mountLook({ colourSource: 'From Food', iconSource: null })
    const colour = w.get('[data-look="colour"]').element as HTMLElement
    const icon = w.get('[data-look="icon"]').element as HTMLElement
    expect(colour.className).toContain(DERIVED_CLASS)
    expect(colour.title).toBe('From Food')
    expect(icon.className).not.toContain(DERIVED_CLASS)
    expect(icon.title).toBe('')
  })

  it('the reset Button shows while resetLabel is set and emits reset', async () => {
    const w = mountLook()
    expect(w.text()).not.toContain("Use Food's look")
    await w.setProps({ resetLabel: "Use Food's look" })
    const reset = w.findAll('button').find((b) => b.text() === "Use Food's look")!
    await reset.trigger('click')
    expect(w.emitted('reset')).toHaveLength(1)
  })

  it('per-part resets and visible sources: a source line while derived, a Reset while typed', async () => {
    const w = mountLook({
      showSources: true,
      iconSource: 'Inherited: from Food',
      iconReset: null,
      colourSource: null,
      colourReset: 'Use the colour from Food',
    })
    expect(w.text()).toContain('Inherited: from Food')
    expect(w.findAll('button').some((b) => b.attributes('aria-label') === 'Use the icon from Food')).toBe(false)
    await w.get('button[aria-label="Use the colour from Food"]').trigger('click')
    expect(w.emitted('reset-colour')).toHaveLength(1)
    expect(w.emitted('reset-icon')).toBeUndefined()
  })

  it('a per-part Reset button has its aria-label as a hover title', () => {
    const w = mountLook({ iconReset: 'Use the default icon' })
    expect(w.get('button[aria-label="Use the default icon"]').attributes('title')).toBe('Use the default icon')
  })

  it('a per-part reset row keeps its height while it holds nothing', () => {
    const w = mountLook({ iconReset: null })
    expect(w.find('[class*="min-h-[2.125rem]"]').exists()).toBe(true)
  })

  it('a null resetLabel reserves no height', () => {
    const w = mountLook({ resetLabel: null })
    expect(w.find('[class*="min-h-[2.125rem]"]').exists()).toBe(false)
  })

  it('the icon tiles and colour swatches show the pointer, like buttons', () => {
    const w = mountLook()
    const tiles = [...w.element.querySelectorAll('[data-look] button')]
    expect(tiles.length).toBeGreaterThan(10)
    for (const tile of tiles) expect(tile.className).toContain('cursor-pointer')
  })
})
