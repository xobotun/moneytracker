import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import InfoHint from '../InfoHint.vue'

const TEXT = 'Each transaction counted once.'

describe('InfoHint', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(async () => {
    stubBrowser()
    wrapper = mount(InfoHint, {
      props: { text: TEXT, label: 'About Together' },
      attachTo: document.body,
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }]] },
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
  const shown = () => document.querySelector('.p-popover')?.textContent?.trim() ?? null

  it('is a Button named for what it explains, with no text showing yet', () => {
    expect(hint().tagName).toBe('BUTTON')
    expect(hint().getAttribute('aria-label')).toBe('About Together')
    expect(shown()).toBeNull()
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

  it('the Button is described by the text', () => {
    const id = hint().getAttribute('aria-describedby')!
    expect(id).toBeTruthy()
    expect(document.getElementById(id)?.textContent?.trim()).toBe(TEXT)
  })
})
