import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import Popover from 'primevue/popover'
import { stubBrowser, tick } from '@/components/tags/__tests__/dom'
import { tag } from '@/tags/__tests__/fixtures'
import { EMPTY_FILTER, type ListFilterState } from '@/transactions/filter'
import TransactionFilterPanel from '../TransactionFilterPanel.vue'
import { id, seedStores } from './fixtures'

// The Filter button and its panel, shared by the Transactions page's bar and
// "Count a transaction in…" (TransactionFilterBar.spec covers it in the bar).
describe('TransactionFilterPanel', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    stubBrowser()
    seedStores(pinia, [tag('food', { name: 'Food' })])
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  function mountPanel(
    state: Partial<ListFilterState> = {},
    slot = '',
    /** Listeners, to tell the order of different events apart (`emitted()` keeps each name apart). */
    listeners: Record<string, (...args: never[]) => void> = {},
  ) {
    wrapper = mount(TransactionFilterPanel, {
      props: { state: { ...EMPTY_FILTER, ...state }, ...listeners },
      slots: slot === '' ? {} : { default: slot },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
      attachTo: document.body,
    })
    return wrapper
  }

  /** Opens the panel (jsdom runs no transitions: its show event is played). */
  async function openPanel(w: VueWrapper) {
    document.querySelector<HTMLButtonElement>('button[aria-haspopup=dialog]')!.click()
    await nextTick()
    await nextTick()
    w.findComponent(Popover).vm.$emit('show')
    await nextTick()
  }

  it('emits a change with the account picked', async () => {
    const w = mountPanel()
    await openPanel(w)
    await tick('transactions-filter-account', 'Kaspi')
    expect(w.emitted('change')).toEqual([[{ ...EMPTY_FILTER, accountIds: [id('Kaspi')] }]])
    expect(w.emitted('panel')).toEqual([[true]])
  })

  it('reads 2 with an account and a tag picked', () => {
    mountPanel({
      accountIds: [id('Kaspi')],
      tagIds: { ...EMPTY_FILTER.tagIds, category: [id('food')] },
    })
    const button = document.querySelector('button[aria-haspopup=dialog]')!
    expect(button.getAttribute('aria-label')).toBe('Filter, 2 active')
    expect(button.querySelector('.p-badge')?.textContent).toBe('2')
  })

  it("shows its slot's fields after the pickers, and Escape tells it is a cancel before closing", async () => {
    const heard: string[] = []
    const w = mountPanel({}, '<input id="more" aria-label="More" />', {
      onCancel: () => heard.push('cancel'),
      onPanel: (open: boolean) => heard.push(`panel ${open}`),
    })
    await openPanel(w)
    const dialog = document.querySelector('[role="dialog"][aria-label="Filters"]')!
    const fields = [...dialog.querySelectorAll('[id]')].map((el) => el.id)
    const pickers = ['account', 'category', 'merchant', 'location', 'journey', 'tag']
    expect(fields).toEqual([...pickers.map((name) => `transactions-filter-${name}`), 'more'])
    document
      .getElementById('more')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }))
    await nextTick()
    expect(heard).toEqual(['panel true', 'cancel', 'panel false'])
    expect(document.activeElement).toBe(document.querySelector('button[aria-haspopup=dialog]'))
  })
})
