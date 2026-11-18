import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import InfoHint from '../InfoHint.vue'

const TEXT = 'Each transaction counted once.'

// Transitions stay real: the Popover binds its outside-click and Escape listeners in their hooks.
// A leaving Popover stays in jsdom (no transition ever ends), so "hidden" is read off the Button.
describe('InfoHint', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(async () => {
    stubBrowser()
    wrapper = mount(InfoHint, {
      props: { text: TEXT, label: 'About Together' },
      attachTo: document.body,
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]], stubs: { transition: false } },
    })
    await settle()
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  const hint = () => document.querySelector<HTMLButtonElement>('[data-info-hint]')!
  const shown = () =>
    hint().getAttribute('aria-expanded') === 'true'
      ? (document.querySelector('.p-popover')?.textContent?.trim() ?? null)
      : null

  it('is a Button named for what it explains, with no text showing yet', () => {
    expect(hint().tagName).toBe('BUTTON')
    expect(hint().getAttribute('aria-label')).toBe('About Together')
    expect(shown()).toBeNull()
  })

  it('is no taller than a line of text, and still a PrimeVue Button with hover and focus states', () => {
    expect(hint().className).toContain('p-button')
    expect(hint().className).toContain('p-button-text')
    expect(hint().className).toContain('h-5!')
    expect(hint().className).toContain('w-5!')
  })

  it('a click shows the text and a second click hides it', async () => {
    hint().click()
    await settle()
    expect(shown()).toBe(TEXT)

    hint().click()
    await settle()
    expect(shown()).toBeNull()
  })

  it('focus shows the text and blur hides it', async () => {
    hint().dispatchEvent(new FocusEvent('focus'))
    await settle()
    expect(shown()).toBe(TEXT)

    hint().dispatchEvent(new FocusEvent('blur'))
    await settle()
    expect(shown()).toBeNull()
  })

  it('the mouse over it shows the text and leaving hides it', async () => {
    hint().dispatchEvent(new MouseEvent('mouseenter'))
    await settle()
    expect(shown()).toBe(TEXT)

    hint().dispatchEvent(new MouseEvent('mouseleave'))
    await settle()
    expect(shown()).toBeNull()
  })

  it('a mouse click, which hovers first, keeps the text shown', async () => {
    hint().dispatchEvent(new MouseEvent('mouseenter'))
    hint().dispatchEvent(new FocusEvent('focus'))
    hint().click()
    await settle()
    expect(shown()).toBe(TEXT)
  })

  it('Escape hides it', async () => {
    hint().click()
    await settle()
    expect(shown()).toBe(TEXT)

    hint().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle()
    expect(shown()).toBeNull()
  })

  it('a tap outside hides it', async () => {
    hint().click()
    await settle()
    expect(shown()).toBe(TEXT)

    document.body.click()
    await settle()
    expect(shown()).toBeNull()
  })

  it('after the Popover closes itself on Escape, the next click opens and the one after closes', async () => {
    hint().dispatchEvent(new MouseEvent('mouseenter'))
    await settle()
    expect(shown()).toBe(TEXT)

    // Escape reaches the Popover's own document listener, not the Button.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' }))
    await settle()
    expect(shown()).toBeNull()

    hint().click()
    await settle()
    expect(shown()).toBe(TEXT)
    hint().click()
    await settle()
    expect(shown()).toBeNull()
  })

  it('takes the caller class and attributes on its one root', () => {
    wrapper!.unmount()
    wrapper = mount(InfoHint, {
      props: { text: TEXT, label: 'About Together' },
      attrs: { class: 'ml-1', 'data-caller': 'x' },
      attachTo: document.body,
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]], stubs: { transition: false } },
    })
    expect(wrapper.element.classList.contains('ml-1')).toBe(true)
    expect(wrapper.element.getAttribute('data-caller')).toBe('x')
  })

  it('keeps its description out of the text of the page around it', () => {
    expect(wrapper!.element.textContent?.trim()).toBe('')
    expect(document.getElementById(hint().getAttribute('aria-describedby')!)!.hidden).toBe(true)
  })

  it('the Button is described by the text', () => {
    const id = hint().getAttribute('aria-describedby')!
    expect(id).toBeTruthy()
    expect(document.getElementById(id)?.textContent?.trim()).toBe(TEXT)
  })
})
