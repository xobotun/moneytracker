import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import MultiSelect from 'primevue/multiselect'
import Popover from 'primevue/popover'
import { moneyAmount } from '@/db/MoneyAmount'
import { multiOptionsOf, settle, stubBrowser, tick } from '@/components/tags/__tests__/dom'
import { PAGE_ACTIONS_ID, PAGE_BAR } from '@/components/pageBar'
import { formatMoney } from '@/format/currency'
import { setDateTimeDisplay } from '@/format/date'
import type { Tag } from '@/db/types'
import { useAccountsStore } from '@/stores/accounts'
import { useLayoutStore } from '@/stores/layout'
import { tag } from '@/tags/__tests__/fixtures'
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
    /** Listeners, to tell the order of different events apart (`emitted()` keeps each name apart). */
    listeners: Record<string, (...args: never[]) => void> = {},
  ) {
    wrapper = mount(TransactionFilterBar, {
      props: {
        state: { ...EMPTY_FILTER, ...state },
        jumpedTo,
        density: 'full',
        hideAmounts: false,
        balanceNow: moneyAmount(-1260242660, 2, 'KZT'),
        ...listeners,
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

  it('emits no change when an empty search is closed, even with a keystroke still pending', async () => {
    vi.useFakeTimers()
    try {
      const w = mountBar()
      await open()
      input().value = 'mi'
      input().dispatchEvent(new Event('input'))
      input().value = ''
      input().dispatchEvent(new Event('input'))
      closeButton().click()
      await nextTick()
      await nextTick()
      vi.advanceTimersByTime(1000)
      expect(hidden(field())).toBe(true)
      expect(w.emitted('change')).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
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
      { accountIds: [id('Kaspi')] },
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

    // The field shows the day jumped to; a pick asks for a jump, not a filter change.
    await openPanel(w)
    expect(dayField().value).toBe('2026-09-01')
    await pickInCalendar('15')
    expect(w.emitted('jump')).toEqual([['2026-09-15']])
    expect(w.emitted('change')).toBeUndefined()

    back.click()
    expect(w.emitted('jump')!.slice(-1)[0]).toEqual([null])
    expect(w.emitted('change')).toBeUndefined()
  })

  const dayField = () => document.querySelector<HTMLInputElement>('#transactions-filter-date')!
  /** Clicks the calendar Button; jsdom runs no transitions, so the calendar Popover's show event is played. */
  async function openCalendar() {
    document.querySelector<HTMLButtonElement>('#transactions-filter-date-pick')!.click()
    await settle()
    wrapper!.findAllComponents(Popover).slice(-1)[0]!.vm.$emit('show')
    await settle()
  }
  /** Clicks day `day` of the month the open calendar shows, as the reader does. */
  async function pickInCalendar(day: string) {
    await openCalendar()
    const cell = [
      ...document.querySelectorAll<HTMLElement>(
        '.p-popover .p-datepicker td:not([data-p-other-month=true]) > span',
      ),
    ].find((c) => c.textContent?.trim() === day)
    if (!cell) throw new Error(`no day ${day} in the calendar`)
    cell.click()
    await nextTick()
  }
  const filtersDialog = () => document.querySelector('[role="dialog"][aria-label="Filters"]')
  const filterButton = () => document.querySelector('button[aria-haspopup=dialog]')

  it('closes the panel at once when a day is picked in the calendar: one action, one move', async () => {
    const heard: string[] = []
    const w = mountBar({}, {}, null, {
      onPanel: (open: boolean) => heard.push(`panel ${open}`),
      onJump: (day: string | null) => heard.push(`jump ${day}`),
    })
    await openPanel(w)
    await pickInCalendar('9')
    const now = new Date()
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-09`
    // The page hears the jump before the panel's close: the jump wins over an opening that
    // was waiting for the close (a filter picked first), and the list moves once, at once.
    expect(heard).toEqual(['panel true', `jump ${day}`, 'panel false'])
    expect(filtersDialog()).toBeNull()
    // The calendar takes the focus back into the panel after the pick; the panel's own
    // closing (played: jsdom runs no transitions) hands it to the Filter button.
    w.findComponent(Popover).vm.$emit('hide')
    expect(document.activeElement).toBe(filterButton())
    expect(w.emitted('panel')).toEqual([[true], [false]])
    expect(w.emitted('jump')).toHaveLength(1)
  })

  it('waits for Enter or the panel closing before a typed day moves the list', async () => {
    const w = mountBar()
    await openPanel(w)
    // Typing "2026-10-15" passes through "2026-10-1", which reads as 1 Oct: no move yet.
    await typeDay('2026-10-1')
    await typeDay('2026-10-15')
    expect(w.emitted('jump')).toBeUndefined()
    expect(filtersDialog()).not.toBeNull()
    const enter = pressKey(dayField(), 'Enter')
    await nextTick()
    // Taken: the key does no more — else it would press the Filter button, which has the
    // focus by then, and open the panel again.
    expect(enter.defaultPrevented).toBe(true)
    expect(w.emitted('jump')).toEqual([['2026-10-15']])
    expect(w.emitted('panel')).toEqual([[true], [false]])
    expect(filtersDialog()).toBeNull()
    expect(document.activeElement).toBe(filterButton())

    // Typed, then the panel closed by a tap outside (the field blurs): the list moves then.
    await openPanel(w, 'Filter')
    const again = await typeDay('2026-09-03')
    expect(w.emitted('jump')).toHaveLength(1)
    again.blur()
    await nextTick()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    const popover = w.findComponent(Popover)
    ;(popover.vm as unknown as { hide(): void }).hide()
    popover.vm.$emit('hide')
    expect(w.emitted('jump')!.slice(-1)[0]).toEqual(['2026-09-03'])
    expect(w.emitted('panel')!.slice(-1)[0]).toEqual([false])

    // Typed, then Escape: the panel closes and the typed day goes with it — no move.
    await openPanel(w, 'Filter')
    pressKey(await typeDay('2026-09-20'), 'Escape')
    await nextTick()
    expect(filtersDialog()).toBeNull()
    expect(w.emitted('panel')!.slice(-1)[0]).toEqual([false])
    expect(w.emitted('jump')).toHaveLength(2)
    w.findComponent(Popover).vm.$emit('hide')
    expect(w.emitted('jump')).toHaveLength(2)

    // Opened and closed with nothing typed: no move.
    await openPanel(w, 'Filter')
    w.findComponent(Popover).vm.$emit('hide')
    expect(w.emitted('jump')).toHaveLength(2)
  })

  it('TXLIST-11.7 text that is no date moves nothing on Enter, and says why', async () => {
    const w = mountBar()
    await openPanel(w)
    pressKey(await typeDay('15 oct'), 'Enter')
    await nextTick()
    expect(w.emitted('jump')).toBeUndefined()
    expect(filtersDialog()).not.toBeNull()
    expect(dayField().getAttribute('aria-invalid')).toBe('true')
  })

  it('TXLIST-11.7 an emptied field takes the list back to today on Enter', async () => {
    const w = mountBar({}, {}, '2026-09-01')
    await openPanel(w)
    pressKey(await typeDay(''), 'Enter')
    await nextTick()
    expect(w.emitted('jump')).toEqual([[null]])
  })

  /** Types `text` into Jump to a date's field as keystrokes do: an input event, no blur. */
  async function typeDay(text: string) {
    const field = document.querySelector<HTMLInputElement>('#transactions-filter-date')!
    field.focus()
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    return field
  }
  const pressKey = (field: HTMLElement, key: string) => {
    const event = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true })
    field.dispatchEvent(event)
    return event
  }

  it('TXLIST-11.7 a typed ISO day moves the list on Enter', async () => {
    const w = mountBar()
    await openPanel(w)
    const field = await typeDay('2026-10-15')
    pressKey(field, 'Enter')
    await nextTick()
    expect(w.emitted('jump')).toEqual([['2026-10-15']])
    expect(w.emitted('panel')).toEqual([[true], [false]])
  })

  it('TXLIST-11.7 Escape drops a typed day', async () => {
    const w = mountBar()
    await openPanel(w)
    const field = await typeDay('2026-10-15')
    pressKey(field, 'Escape')
    await nextTick()
    expect(w.emitted('panel')!.slice(-1)[0]).toEqual([false])
    w.findComponent(Popover).vm.$emit('hide')
    expect(w.emitted('jump')).toBeUndefined()
  })

  it('TXLIST-11.7 a day passed through while typing does not jump', async () => {
    const w = mountBar()
    await openPanel(w)
    await typeDay('2026-10-1')
    expect(w.emitted('jump')).toBeUndefined()
    // The panel closing without Enter or a blur takes nothing either: the text was never committed.
    expect(document.querySelector<HTMLInputElement>('#transactions-filter-date')!.value).toBe(
      '2026-10-1',
    )
  })

  it('TXLIST-11.7 Escape with the calendar open drops a day typed before it', async () => {
    const w = mountBar()
    await openPanel(w)
    await typeDay('2026-09-09')
    // The click on the calendar Button blurs the field, which commits the typed day.
    dayField().blur()
    await openCalendar()
    // The calendar is drawn outside the panel: the key lands on the document, not in the panel.
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }),
    )
    // PrimeVue's Escape closes the panel too.
    const popover = w.findComponent(Popover)
    ;(popover.vm as unknown as { hide(): void }).hide()
    popover.vm.$emit('hide')
    await settle()
    expect(w.emitted('jump')).toBeUndefined()
  })

  /** Closes only the Filter panel, as PrimeVue does when the list scrolls (the calendar gets no `hide`). */
  async function panelClosesByItself(w: VueWrapper) {
    const popover = w.findComponent(Popover)
    ;(popover.vm as unknown as { hide(): void }).hide()
    popover.vm.$emit('hide')
    await settle()
  }
  const capturedKeydowns = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls
      .filter(([type, , capture]) => type === 'keydown' && capture === true)
      .map(([, fn]) => fn)

  it('TXLIST-11.7 a panel that closes by itself with the calendar open resets the calendar', async () => {
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    const w = mountBar()
    await openPanel(w)
    await openCalendar()
    expect(
      document.querySelector('#transactions-filter-date-pick')!.getAttribute('aria-expanded'),
    ).toBe('true')
    await panelClosesByItself(w)
    // The Escape listener is gone with the calendar, and the next opening starts closed.
    for (const fn of capturedKeydowns(add)) expect(capturedKeydowns(remove)).toContain(fn)
    await openPanel(w)
    expect(
      document.querySelector('#transactions-filter-date-pick')!.getAttribute('aria-expanded'),
    ).toBe('false')
    // A day typed and Enter still moves the list.
    pressKey(await typeDay('2026-07-07'), 'Enter')
    await nextTick()
    expect(w.emitted('jump')).toEqual([['2026-07-07']])
    add.mockRestore()
    remove.mockRestore()
  })

  it('TXLIST-11.7 a panel that closes by itself takes no typed day', async () => {
    // The list scrolling, or an Undo toast ending, closes the panel: the reader pressed nothing.
    const w = mountBar()
    await openPanel(w)
    dayField().focus()
    await typeDay('2026-09-09')
    dayField().blur()
    await panelClosesByItself(w)
    expect(w.emitted('jump')).toBeUndefined()
  })

  it('TXLIST-11.7 a typed day waits through a calendar opened and a panel closed by itself', async () => {
    const w = mountBar()
    await openPanel(w)
    await typeDay('2026-09-09')
    dayField().blur()
    await openCalendar()
    await panelClosesByItself(w)
    expect(w.emitted('jump')).toBeUndefined()
  })

  it('TXLIST-11.7 a tap outside the panel takes a typed day', async () => {
    const w = mountBar()
    await openPanel(w)
    await typeDay('2026-09-09')
    dayField().blur()
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await panelClosesByItself(w)
    expect(w.emitted('jump')).toEqual([['2026-09-09']])
  })

  it('TXLIST-11.7 closing the panel from the keyboard takes a typed day', async () => {
    const w = mountBar()
    await openPanel(w)
    await typeDay('2026-09-09')
    // Shift+Tab to the Filter button takes the focus off the field (its text is committed), then
    // Enter on the button clicks it with no pointer: a click whose `detail` is 0.
    dayField().blur()
    const filter = document.querySelector<HTMLButtonElement>('button[aria-label="Filter"]')!
    filter.focus()
    filter.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    await panelClosesByItself(w)
    expect(w.emitted('jump')).toEqual([['2026-09-09']])
  })

  it('TXLIST-11.7 a click with a pointer outside the panel that no pointerdown preceded takes no typed day', async () => {
    // A drag that began inside the panel and ended outside: a click with `detail` 1 and no
    // pointerdown outside. The reader did not close the panel by it.
    const w = mountBar()
    await openPanel(w)
    await typeDay('2026-09-09')
    dayField().blur()
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await panelClosesByItself(w)
    expect(w.emitted('jump')).toBeUndefined()
  })

  it('TXLIST-11.7 Escape on the Filter button after a whole day typed moves nothing', async () => {
    const w = mountBar()
    await openPanel(w)
    await typeDay('2026-09-09')
    dayField().blur()
    const filter = document.querySelector<HTMLButtonElement>('button[aria-label="Filter"]')!
    filter.focus()
    pressKey(filter, 'Escape')
    await nextTick()
    await panelClosesByItself(w)
    expect(w.emitted('jump')).toBeUndefined()
  })

  it('TXLIST-11.7 a keyboard click inside the panel does not take a typed day', async () => {
    const w = mountBar()
    await openPanel(w)
    await typeDay('2026-09-09')
    dayField().blur()
    filtersDialog()!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    await panelClosesByItself(w)
    // The panel closed by itself afterwards: the reader pressed nothing outside it.
    expect(w.emitted('jump')).toBeUndefined()
  })

  it('TXLIST-11.7 a panel unmounted open leaves none of its document listeners', async () => {
    const add = vi.spyOn(document, 'addEventListener')
    const remove = vi.spyOn(document, 'removeEventListener')
    const w = mountBar()
    await openPanel(w)
    w.unmount()
    wrapper = null
    const mine = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls
        .filter(([type]) => type === 'click' || type === 'pointerdown')
        .map(([type, fn]) => [type, fn] as const)
    const left = mine(add).filter(([, fn]) => !mine(remove).some(([, r]) => r === fn))
    const added = mine(add).length
    add.mockRestore()
    remove.mockRestore()
    expect(added).toBeGreaterThan(0)
    expect(left).toEqual([])
  })

  it('TXLIST-11.7 Escape after a partly typed day moves nothing', async () => {
    const w = mountBar()
    await openPanel(w)
    pressKey(await typeDay('2026-10-1'), 'Escape')
    await nextTick()
    w.findComponent(Popover).vm.$emit('hide')
    expect(w.emitted('jump')).toBeUndefined()
  })

  it('TXLIST-11.7 a day picked in the calendar still jumps after text was typed', async () => {
    const w = mountBar()
    await openPanel(w)
    // Reaching for the calendar button takes the focus off the field: its text is committed, not
    // yet taken, and the pick that follows replaces it.
    ;(await typeDay('2026-10-1')).blur()
    await nextTick()
    expect(w.emitted('jump')).toBeUndefined()
    await pickInCalendar('9')
    const jumps = w.emitted('jump')!
    expect(jumps).toHaveLength(1)
    expect(jumps[0]![0]).toMatch(/^\d{4}-\d{2}-09$/)
    expect(filtersDialog()).toBeNull()
  })

  it('keeps the filters beside a jump, and shows no way back without one', async () => {
    const w = mountBar({ accountIds: [id('Kaspi')] }, {}, '2026-09-01')
    expect(document.querySelector('[aria-label="Remove filter Account: Kaspi"]')).not.toBeNull()
    expect(document.querySelector('button[aria-label="Filter, 1 active"]')).not.toBeNull()
    expect(backToToday()).toBeDefined()

    await w.setProps({ jumpedTo: null })
    expect(backToToday()).toBeUndefined()
    await openPanel(w, 'Filter, 1 active')
    expect(dayField().value).toBe('')
  })

  it('keeps Back to today and the chips on one sideways-scrolling row on a phone', () => {
    mountBar({ accountIds: [id('Kaspi')] }, {}, '2026-09-01')
    const ul = document.querySelector('ul[aria-label="Active filters"]')!
    // One line for both: Back to today scrolls away with the chips, leaving them room.
    const line = ul.parentElement!
    expect(line.contains(backToToday()!)).toBe(true)
    for (const c of ['flex-nowrap', 'overflow-x-auto', 'md:flex-wrap']) {
      expect(line.classList.contains(c)).toBe(true)
    }
    expect(ul.classList.contains('md:flex-wrap')).toBe(true)
  })

  it('offers to correct the balance beside it on a phone', async () => {
    const w = mountBar({ accountIds: [id('Kaspi')] })
    const correct = document.querySelector<HTMLButtonElement>(
      '[data-account-balance] button[aria-label="Correct the balance of Kaspi"]',
    )!
    expect(correct.textContent?.trim()).toBe('Correct')
    correct.click()
    await nextTick()
    expect(w.emitted('correct')).toHaveLength(1)
  })

  it("shows the account's chip while its balance is not known yet, without the balance", async () => {
    const w = mountBar({ accountIds: [id('Kaspi')] })
    await w.setProps({ balanceNow: null })
    const chip = document.querySelector('[aria-label="Remove filter Account: Kaspi"]')
    expect(chip).not.toBeNull()
    expect(document.querySelector('[data-account-balance]')).toBeNull()
    expect(document.body.textContent).not.toContain('balance now')
  })

  it('TXLIST-16.7 sets "balance now" apart from the scrolling chips with a rule and room', () => {
    mountBar({ accountIds: [id('Kaspi')] })
    const el = document.querySelector<HTMLElement>('[data-account-balance]')!
    expect(el.classList.contains('border-l')).toBe(true)
    expect(el.classList.contains('pl-3')).toBe(true)
  })

  it("shows the selected account's balance beside its chip, outside the chip's button", async () => {
    const balance = moneyAmount(-1260242660, 2, 'KZT')
    mountBar({ accountIds: [id('Kaspi')] })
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

  describe('one filter per tag kind, several values each, and several accounts', () => {
    const t = (name: string, over: Partial<Tag> = {}) => tag(name.toLowerCase(), { name, ...over })
    const TAGS = [
      t('Food'),
      t('Groceries', { parent_id: id('food') }),
      t('Bakery', { parent_id: id('groceries'), archived_at_utc: new Date() }),
      t('Fun'),
      t('Gone', { deleted_at_utc: new Date() }),
      t('Rewe', { kind: 'merchant' }),
      t('Home', { kind: 'location' }),
      t('Trip', { kind: 'journey' }),
      t('Gift', { kind: 'tag' }),
    ]
    const FIELDS = ['account', 'category', 'merchant', 'location', 'journey', 'tag', 'date']
    const fieldId = (name: string) => `transactions-filter-${name}`
    const chips = () =>
      [...document.querySelectorAll('ul[aria-label="Active filters"] button')].map((b) =>
        b.textContent?.trim(),
      )
    const lastChange = (w: VueWrapper) => w.emitted('change')!.slice(-1)[0]![0] as ListFilterState

    beforeEach(() => {
      seedStores(pinia, TAGS)
    })

    it('offers the account and the five kinds, each its own multi-select, then Jump to a date', async () => {
      const w = mountBar()
      await openPanel(w)
      const dialog = document.querySelector('[role="dialog"]')!
      const labels = [...dialog.querySelectorAll('label')].map((l) => [
        l.textContent?.trim(),
        l.getAttribute('for'),
      ])
      expect(labels).toEqual([
        ['Account', fieldId('account')],
        ['Category', fieldId('category')],
        ['Merchant', fieldId('merchant')],
        ['Location', fieldId('location')],
        ['Journey', fieldId('journey')],
        ['Tag', fieldId('tag')],
        ['Jump to a date', fieldId('date')],
      ])
      for (const name of FIELDS.slice(0, 6)) {
        expect(document.getElementById(fieldId(name))!.closest('.p-multiselect')).not.toBeNull()
      }
      expect(w.findAllComponents(MultiSelect)).toHaveLength(6)
    })

    it("lists only the kind's tags, in their tree, indented by level, archived ones marked", async () => {
      const w = mountBar()
      await openPanel(w)
      const options = await multiOptionsOf(fieldId('category'))
      // Named by their path for screen readers; shown by name, indented under their parent.
      expect(options.map((o) => o.getAttribute('aria-label'))).toEqual([
        'Food',
        'Food › Groceries',
        'Food › Groceries › Bakery (archived)',
        'Fun',
      ])
      expect(options.map((o) => o.textContent?.trim())).toEqual([
        'Food',
        'Groceries',
        'Bakery (archived)',
        'Fun',
      ])
      const indent = (o: HTMLElement) =>
        o.querySelector<HTMLElement>('[data-depth]')!.style.paddingLeft || '0'
      expect(options.map(indent)).toEqual(['0', '1.25rem', '2.5rem', '0'])
      const merchants = await multiOptionsOf(fieldId('merchant'))
      expect(merchants.map((o) => o.getAttribute('aria-label'))).toEqual(['Rewe'])
    })

    it('shows the whole path, unindented, while a search narrows the list', async () => {
      const w = mountBar()
      await openPanel(w)
      await multiOptionsOf(fieldId('category'))
      const search = document.querySelector<HTMLInputElement>(
        '.p-multiselect-overlay input[role=searchbox]',
      )!
      search.value = 'groc'
      search.dispatchEvent(new Event('input'))
      await nextTick()
      const options = await multiOptionsOf(fieldId('category'))
      expect(options.map((o) => o.textContent?.trim())).toEqual([
        'Food › Groceries',
        'Food › Groceries › Bakery (archived)',
      ])
      expect(
        options.every((o) => !o.querySelector<HTMLElement>('[data-depth]')!.style.paddingLeft),
      ).toBe(true)
    })

    it('opens the panel again unnarrowed: a search goes with the list it was typed in', async () => {
      const w = mountBar()
      await openPanel(w)
      await multiOptionsOf(fieldId('category'))
      const search = document.querySelector<HTMLInputElement>(
        '.p-multiselect-overlay input[role=searchbox]',
      )!
      search.value = 'groc'
      search.dispatchEvent(new Event('input'))
      await nextTick()
      // Closed, the panel's fields go, their search text with them.
      const popover = w.findComponent(Popover)
      ;(popover.vm as unknown as { hide(): void }).hide()
      popover.vm.$emit('hide')
      await nextTick()
      expect(document.querySelector('.p-multiselect-overlay')).toBeNull()

      await openPanel(w)
      const options = await multiOptionsOf(fieldId('category'))
      expect(options.map((o) => o.textContent?.trim())).toEqual([
        'Food',
        'Groceries',
        'Bakery (archived)',
        'Fun',
      ])
    })

    it('ticks several tags of a kind, each a change, with the panel staying open', async () => {
      const w = mountBar()
      await openPanel(w)
      await tick(fieldId('category'), 'Food')
      expect(lastChange(w).tagIds.category).toEqual(['food'])
      await w.setProps({ state: lastChange(w) })
      await tick(fieldId('category'), 'Fun')
      expect(lastChange(w).tagIds.category).toEqual(['food', 'fun'])
      await w.setProps({ state: lastChange(w) })
      await tick(fieldId('journey'), 'Trip')
      expect(lastChange(w)).toMatchObject({
        tagIds: { category: ['food', 'fun'], journey: ['trip'] },
      })
      // Picks keep the panel open (the page holds the list still meanwhile).
      expect(document.querySelector('[role="dialog"][aria-label="Filters"]')).not.toBeNull()
      expect(w.emitted('panel')).toEqual([[true]])
    })

    it('lists the accounts in their groups, archived ones last and marked, several at once', async () => {
      const accounts = useAccountsStore(pinia)
      accounts.groupings = [
        {
          id: id('banks'),
          name: 'Banks',
          colour: '#000000',
          icon: { kind: 'set', set: 'prime', name: 'building' },
          sort_order: 0,
          created_at_utc: new Date(),
          updated_at_utc: new Date(),
          deleted_at_utc: null,
        },
      ]
      accounts.accounts = accounts.accounts.map((a) =>
        a.name === 'Kaspi' || a.name === 'Revolut'
          ? { ...a, grouping_id: id('banks') }
          : a.name === 'Ledger'
            ? { ...a, archived_at_utc: new Date() }
            : a,
      )
      const w = mountBar()
      await openPanel(w)
      const options = await multiOptionsOf(fieldId('account'))
      expect(options.map((o) => o.getAttribute('aria-label'))).toEqual([
        'Kaspi',
        'Revolut',
        'Cash',
        'Ledger (archived)',
      ])
      const groups = [
        ...document.querySelectorAll('.p-multiselect-overlay .p-multiselect-option-group'),
      ]
      expect(groups.map((g) => g.textContent?.trim())).toEqual([
        'Banks',
        'Other accounts',
        'Archived',
      ])

      await tick(fieldId('account'), 'Kaspi')
      await w.setProps({ state: lastChange(w) })
      await tick(fieldId('account'), 'Cash')
      expect(lastChange(w).accountIds).toEqual([id('Kaspi'), id('Cash')])
    })

    it('shows one chip per account and tag, named by its kind, and a chip removes only its own', async () => {
      const w = mountBar({
        accountIds: [id('Kaspi'), id('Revolut')],
        tagIds: {
          ...EMPTY_FILTER.tagIds,
          category: [id('food'), id('groceries')],
          journey: [id('trip')],
          tag: [id('gift')],
        },
      })
      expect(chips()).toEqual([
        'Account: Kaspi',
        'Account: Revolut',
        'Category: Food',
        'Category: Food › Groceries',
        'Journey: Trip',
        'Tag: Gift',
      ])
      expect(document.querySelector('button[aria-label="Filter, 6 active"]')).not.toBeNull()
      ;(
        document.querySelector('[aria-label="Remove filter Category: Food"]') as HTMLElement
      ).click()
      expect(lastChange(w)).toMatchObject({
        accountIds: [id('Kaspi'), id('Revolut')],
        tagIds: { category: [id('groceries')], journey: [id('trip')], tag: [id('gift')] },
      })
      ;(
        document.querySelector('[aria-label="Remove filter Account: Revolut"]') as HTMLElement
      ).click()
      expect(lastChange(w).accountIds).toEqual([id('Kaspi')])
    })

    it('names a chip by its kind and path from md up, and by its own name alone on a phone', () => {
      mountBar({
        accountIds: [id('Kaspi')],
        tagIds: { ...EMPTY_FILTER.tagIds, category: [id('bakery')] },
      })
      const part = (chip: Element, name: string) => chip.querySelector(`[data-chip-${name}]`)
      const pcOnly = (el: Element | null) =>
        el !== null && el.classList.contains('hidden') && el.classList.contains('md:inline')
      // The accessible name keeps the kind and the whole path.
      const tagChip = document.querySelector(
        '[aria-label="Remove filter Category: Food › Groceries › Bakery (archived)"]',
      )!
      expect(part(tagChip, 'kind')!.textContent).toBe('Category: ')
      expect(pcOnly(part(tagChip, 'kind'))).toBe(true)
      expect(part(tagChip, 'parents')!.textContent).toBe('Food › Groceries › ')
      expect(pcOnly(part(tagChip, 'parents'))).toBe(true)
      // On a phone: the tag's own name and the remove icon.
      expect(part(tagChip, 'name')!.textContent).toBe('Bakery (archived)')
      expect(part(tagChip, 'name')!.classList.contains('hidden')).toBe(false)
      expect(tagChip.querySelector('.pi-times')).not.toBeNull()

      const accountChip = document.querySelector('[aria-label="Remove filter Account: Kaspi"]')!
      expect(pcOnly(part(accountChip, 'kind'))).toBe(true)
      expect(part(accountChip, 'parents')).toBeNull()
      expect(part(accountChip, 'name')!.textContent).toBe('Kaspi')
    })

    it('shows the account balance beside the chips only with exactly one account', async () => {
      const w = mountBar({ accountIds: [id('Kaspi'), id('Revolut')] })
      expect(document.querySelector('[data-account-balance]')).toBeNull()
      await w.setProps({ state: { ...EMPTY_FILTER, accountIds: [id('Revolut')] } })
      expect(document.querySelector('[data-account-balance]')).not.toBeNull()
    })

    it('hands the focus to the Filter button when the panel closes with it in a list', async () => {
      const w = mountBar()
      await openPanel(w)
      const [option] = await multiOptionsOf(fieldId('category'))
      // The list is drawn outside the panel, appended to the body.
      expect(option!.closest('[role="dialog"]')).toBeNull()
      const search = document.querySelector<HTMLInputElement>(
        '.p-multiselect-overlay input[role=searchbox]',
      )!
      search.focus()
      w.findComponent(Popover).vm.$emit('hide')
      expect(document.activeElement).toBe(document.querySelector('button[aria-haspopup=dialog]'))
    })
  })
})
