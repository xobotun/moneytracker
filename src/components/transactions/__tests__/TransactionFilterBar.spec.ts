import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import Popover from 'primevue/popover'
import { moneyAmount } from '@/db/MoneyAmount'
import { stubBrowser } from '@/components/tags/__tests__/dom'
import { PAGE_ACTIONS_ID, PAGE_BAR } from '@/components/pageBar'
import { formatMoney } from '@/format/currency'
import { setDateTimeDisplay } from '@/format/date'
import DatePicker from 'primevue/datepicker'
import { useLayoutStore } from '@/stores/layout'
import { EMPTY_FILTER, type ListFilterState } from '@/transactions/filter'
import TransactionFilterBar from '../TransactionFilterBar.vue'
import { HIDDEN, id, seedStores } from './fixtures'

const SEARCH_BUTTON = '[aria-label="Search transactions"]'
const SEARCH_FIELD = '#transactions-search'
const CLOSE = '[aria-label="Close search"]'
const DENSITY = '[aria-label="Rows: full or compact (kept on this device)"]'

describe('TransactionFilterBar', () => {
  let pinia: Pinia
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    stubBrowser()
    seedStores(pinia)
  })

  afterEach(() => {
    setDateTimeDisplay({ time: 'system', date: 'system' })
    vi.unstubAllGlobals()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  function mountBar(
    state: Partial<ListFilterState> = {},
    provide: Record<symbol, unknown> = {},
    jumpedTo: string | null = null,
  ) {
    wrapper = mount(TransactionFilterBar, {
      props: {
        state: { ...EMPTY_FILTER, ...state },
        jumpedTo,
        density: 'full',
        hideAmounts: false,
        balanceNow: moneyAmount(-1260242660, 2, 'KZT'),
      },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]], provide },
      attachTo: document.body,
    })
    return wrapper
  }

  const field = () => document.querySelector<HTMLElement>(SEARCH_FIELD)!
  const input = () => field().querySelector('input')!
  const searchButton = () => document.querySelector<HTMLButtonElement>(SEARCH_BUTTON)
  const closeButton = () => document.querySelector<HTMLButtonElement>(CLOSE)!
  const hidden = (el: Element) => el.classList.contains('hidden')

  async function open() {
    searchButton()!.click()
    await nextTick()
    await nextTick()
  }

  it('opens the search from its button and gives the field the focus', async () => {
    mountBar()
    expect(hidden(field())).toBe(true)
    expect(searchButton()!.getAttribute('aria-expanded')).toBe('false')
    expect(searchButton()!.getAttribute('aria-controls')).toBe('transactions-search')
    await open()
    expect(hidden(field())).toBe(false)
    expect(searchButton()).toBeNull()
    expect(document.activeElement).toBe(input())
    // Not display:none: the page keeps its heading for screen readers.
    const h1 = document.querySelector('h1')!
    expect(h1.classList.contains('hidden')).toBe(false)
    expect(h1.classList.contains('max-md:sr-only')).toBe(true)
  })

  it('keeps the focus in the field through a tap on Close (Safari does not focus buttons)', async () => {
    mountBar()
    await open()
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    closeButton().dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
  })

  it('hides the native clear button of the search input below md only', async () => {
    mountBar()
    await open()
    expect(
      input().classList.contains('max-md:[&::-webkit-search-cancel-button]:appearance-none'),
    ).toBe(true)
  })

  it('opens for a q that arrives from the URL and collapses when it is cleared unfocused', async () => {
    const w = mountBar()
    expect(hidden(field())).toBe(true)
    await w.setProps({ state: { ...EMPTY_FILTER, q: 'milk' } })
    expect(hidden(field())).toBe(false)
    await w.setProps({ state: { ...EMPTY_FILTER, q: '' } })
    expect(hidden(field())).toBe(true)
  })

  it('closes the search, clearing it, back to its button', async () => {
    const w = mountBar({ q: 'milk' })
    expect(hidden(field())).toBe(false)
    closeButton().click()
    await nextTick()
    await nextTick()
    expect(w.emitted('change')!.slice(-1)[0]![0]).toMatchObject({ q: '' })
    await w.setProps({ state: { ...EMPTY_FILTER, q: '' } })
    expect(hidden(field())).toBe(true)
    expect(document.activeElement).toBe(searchButton())
  })

  it('closes an empty search from its Close button, back to its button', async () => {
    mountBar()
    await open()
    const close = closeButton()
    input().focus()
    input().dispatchEvent(new FocusEvent('blur', { relatedTarget: close }))
    await nextTick()
    expect(hidden(field())).toBe(false)
    close.focus()
    close.click()
    await nextTick()
    await nextTick()
    expect(hidden(field())).toBe(true)
    expect(document.activeElement).toBe(searchButton())
  })

  it('collapses an empty search when the focus leaves for somewhere else', async () => {
    mountBar()
    await open()
    input().dispatchEvent(new FocusEvent('blur', { relatedTarget: document.body }))
    await nextTick()
    expect(hidden(field())).toBe(true)
  })

  it('collapses an empty search when the blur has no target (a tap elsewhere on Safari)', async () => {
    mountBar()
    await open()
    input().dispatchEvent(new FocusEvent('blur', { relatedTarget: null }))
    await nextTick()
    expect(hidden(field())).toBe(true)
  })

  it('closes an empty search on Escape, back to its button', async () => {
    mountBar()
    await open()
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    await nextTick()
    expect(hidden(field())).toBe(true)
    expect(document.activeElement).toBe(searchButton())
  })

  it('stays open while a search is active', () => {
    mountBar({ q: 'milk' })
    expect(hidden(field())).toBe(false)
    expect(searchButton()).toBeNull()
  })

  it('asks the top bar to hide its title while the search is open', async () => {
    const titleHidden = ref(false)
    const target = document.createElement('div')
    target.id = PAGE_ACTIONS_ID
    document.body.append(target)
    const w = mountBar({}, { [PAGE_BAR as symbol]: { inBar: ref(true), titleHidden } })
    expect(titleHidden.value).toBe(false)
    await open()
    expect(titleHidden.value).toBe(true)
    input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(titleHidden.value).toBe(false)
    await open()
    expect(titleHidden.value).toBe(true)
    w.unmount()
    wrapper = null
    expect(titleHidden.value).toBe(false)
  })

  it('leaves no padded empty row in the pinned area while the actions are in the top bar', async () => {
    const inBar = ref(true)
    const target = document.createElement('div')
    target.id = PAGE_ACTIONS_ID
    document.body.append(target)
    mountBar(
      { accountId: id('Kaspi') },
      { [PAGE_BAR as symbol]: { inBar, titleHidden: ref(false) } },
    )
    // The title row: the heading's row, which keeps only the screen-reader heading then.
    const row = () => document.querySelector('h1')!.parentElement!
    // The chip row is then the first row: it pads its own top, off the top bar.
    const chipRow = () => document.querySelector('[data-chip-row]')!
    expect(row().classList.contains('py-2')).toBe(false)
    expect(chipRow().classList.contains('pt-2')).toBe(true)
    inBar.value = false
    await nextTick()
    expect(row().classList.contains('py-2')).toBe(true)
    expect(chipRow().classList.contains('pt-2')).toBe(false)
  })

  it('offers the row density in the Filter panel on a phone', async () => {
    const w = mountBar()
    const switches = () => [...document.querySelectorAll(DENSITY)]
    expect(switches()).toHaveLength(1)
    // Wrapped: a PrimeVue component's own display would beat the classes on it.
    expect(switches()[0]!.parentElement!.className).toContain('hidden md:flex')
    ;(document.querySelector('button[aria-label="Filter"]') as HTMLButtonElement).click()
    await nextTick()
    await nextTick()
    w.findComponent(Popover).vm.$emit('show')
    const dialog = document.querySelector('[role="dialog"]')!
    const inPanel = dialog.querySelector(DENSITY)!
    expect(inPanel.closest('.md\\:hidden')).not.toBeNull()
    const compact = [
      ...inPanel.querySelectorAll<HTMLElement>('[role="button"], button, .p-togglebutton'),
    ].find((b) => b.textContent?.includes('Compact'))!
    compact.click()
    await nextTick()
    expect(w.emitted('density')!.slice(-1)[0]).toEqual(['compact'])
  })

  it("sets the date picker's format from the preference", async () => {
    setDateTimeDisplay({ time: 'system', date: 'day-first' })
    const w = mountBar()
    ;(document.querySelector('button[aria-label="Filter"]') as HTMLButtonElement).click()
    await nextTick()
    await nextTick()
    w.findComponent(Popover).vm.$emit('show')
    await nextTick()
    expect(w.findComponent(DatePicker).props('dateFormat')).toBe('dd M yy')
  })

  /** Opens the Filter panel (jsdom runs no transitions: its show event is played). */
  async function openPanel(w: VueWrapper, label = 'Filter') {
    ;(document.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement).click()
    await nextTick()
    await nextTick()
    w.findComponent(Popover).vm.$emit('show')
    await nextTick()
  }
  const backToToday = () =>
    [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Back to today')

  it('moves the list to a picked date without making it a filter', async () => {
    const w = mountBar({}, {}, '2026-09-01')
    // No chip and no count: the list is the same list, moved.
    expect(document.querySelector('[aria-label^="Remove filter"]')).toBeNull()
    expect(document.querySelector('ul[aria-label="Active filters"]')).toBeNull()
    expect(document.querySelector('button[aria-label="Filter"]')).not.toBeNull()
    // The way back, in the chip row, not one of the filters.
    const back = backToToday()!
    expect(back.closest('[data-chip-row]')).not.toBeNull()
    expect(back.closest('ul')).toBeNull()

    // The picker shows the day jumped to; a pick asks for a jump, not a filter change.
    await openPanel(w)
    const picker = w.findComponent(DatePicker)
    expect(picker.props('modelValue')).toEqual(new Date(2026, 8, 1))
    picker.vm.$emit('update:modelValue', new Date(2026, 8, 15))
    expect(w.emitted('jump')).toEqual([['2026-09-15']])
    expect(w.emitted('change')).toBeUndefined()

    back.click()
    expect(w.emitted('jump')!.slice(-1)[0]).toEqual([null])
    expect(w.emitted('change')).toBeUndefined()
  })

  it('keeps the filters beside a jump, and shows no way back without one', async () => {
    const w = mountBar({ accountId: id('Kaspi') }, {}, '2026-09-01')
    expect(document.querySelector('[aria-label="Remove filter Kaspi"]')).not.toBeNull()
    expect(document.querySelector('button[aria-label="Filter, 1 active"]')).not.toBeNull()
    expect(backToToday()).toBeDefined()

    await w.setProps({ jumpedTo: null })
    expect(backToToday()).toBeUndefined()
    await openPanel(w, 'Filter, 1 active')
    expect(w.findComponent(DatePicker).props('modelValue')).toBeNull()
  })

  it('keeps Back to today and the chips on one sideways-scrolling row on a phone', () => {
    mountBar({ accountId: id('Kaspi') }, {}, '2026-09-01')
    const ul = document.querySelector('ul[aria-label="Active filters"]')!
    // One line for both: Back to today scrolls away with the chips, leaving them room.
    const line = ul.parentElement!
    expect(line.contains(backToToday()!)).toBe(true)
    for (const c of ['flex-nowrap', 'overflow-x-auto', 'md:flex-wrap']) {
      expect(line.classList.contains(c)).toBe(true)
    }
    expect(ul.classList.contains('md:flex-wrap')).toBe(true)
  })

  it("shows the account's chip while its balance is not known yet, without the balance", async () => {
    const w = mountBar({ accountId: id('Kaspi') })
    await w.setProps({ balanceNow: null })
    const chip = document.querySelector('[aria-label="Remove filter Kaspi"]')
    expect(chip).not.toBeNull()
    expect(document.querySelector('[data-account-balance]')).toBeNull()
    expect(document.body.textContent).not.toContain('balance now')
  })

  it("shows the selected account's balance beside its chip, outside the chip's button", async () => {
    const balance = moneyAmount(-1260242660, 2, 'KZT')
    mountBar({ accountId: id('Kaspi') })
    const el = document.querySelector<HTMLElement>('[data-account-balance]')!
    expect(el.textContent).toContain(formatMoney(balance))
    expect(el.textContent).toContain('balance now')
    expect(el.classList.contains('md:hidden')).toBe(true)
    expect(el.closest('button')).toBeNull()

    useLayoutStore(pinia).hideAmounts = true
    await nextTick()
    const buttons = el.querySelectorAll(HIDDEN)
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.parentElement!.closest('button')).toBeNull()
    expect(el.textContent).not.toContain(formatMoney(balance))
  })
})
