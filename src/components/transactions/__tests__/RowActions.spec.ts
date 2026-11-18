import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import RowActions from '../RowActions.vue'
import type { RowAction } from '../rowShared'

const phone = await vi.hoisted(async () => (await import('vue')).ref(true))
vi.mock('@/composables/useIsPhone', () => ({ useIsPhone: () => phone }))

const ACTIONS: RowAction[] = [
  { key: 'leave', label: 'Leave out', icon: 'pi pi-minus', ariaLabel: 'Leave Rewe out', run() {} },
]

// The final review disagreed whether the ⋯ Button's aria-expanded follows the menu: it is read
// from the real Menu here, with its transition run (no stub), so the Menu binds its outside-click
// listener on entering and emits its show / hide events as in the browser.
describe('RowActions', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    phone.value = true
    wrapper = mount(RowActions, {
      attachTo: document.body,
      props: { actions: ACTIONS, title: 'Rewe' },
      global: {
        plugins: [[PrimeVue, { theme: { preset: Aura } }]],
        stubs: { transition: false },
      },
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  const more = () => document.querySelector<HTMLButtonElement>('[data-row-actions-menu]')!
  const expanded = () => more().getAttribute('aria-expanded')
  const menuList = () => document.querySelector<HTMLElement>('[role=menu]')
  /** Lets the transition's frame pass, then the re-render. */
  async function settle(): Promise<void> {
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 50))
    await flushPromises()
  }
  async function openMenu(): Promise<void> {
    more().click()
    await settle()
    expect(menuList()).not.toBeNull()
    expect(expanded()).toBe('true')
  }

  it('the ⋯ Button reads aria-expanded="true" while its menu is open', async () => {
    expect(expanded()).toBe('false')
    await openMenu()
  })

  it('reads "false" again once the ⋯ Button closes the menu', async () => {
    await openMenu()
    more().click()
    await settle()
    expect(menuList()).toBeNull()
    expect(expanded()).toBe('false')
  })

  it('reads "false" again once Escape closes the menu', async () => {
    await openMenu()
    menuList()!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
    )
    await settle()
    expect(menuList()).toBeNull()
    expect(expanded()).toBe('false')
  })

  it('reads "false" again once a click outside closes the menu', async () => {
    await openMenu()
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(menuList()).toBeNull()
    expect(expanded()).toBe('false')
  })
})
