import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import Popover from 'primevue/popover'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { button, input, settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { todayLocal } from '@/money/dates'
import { formatShortDate } from '@/format/date'
import DateInput from '../DateInput.vue'

// A date typed as ISO 8601 (§6.6; YouTrack MTKR-192: PrimeVue's DatePicker rewrote its own
// field while "2026-10-15" was typed), or picked in a calendar.
const NOT_A_DATE = 'Not a date: type it as 2026-10-24'

describe('DateInput', () => {
  let wrapper: VueWrapper | null = null
  const model = ref<string | null>(null)
  let errors: (string | null)[] = []
  let pending: boolean[] = []

  beforeEach(() => {
    stubBrowser()
    errors = []
    pending = []
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  /** Mounts the input over `start`, its model kept by the host (v-model). */
  async function mountInput(start: string | null, props: { required?: boolean; shortLabel?: boolean; transition?: boolean } = {}) {
    model.value = start
    const Host = defineComponent({
      setup: () => () =>
        h(DateInput, {
          inputId: 'day',
          required: props.required ?? true,
          shortLabel: props.shortLabel,
          modelValue: model.value,
          'onUpdate:modelValue': (day: string | null) => {
            model.value = day
          },
          onError: (reason: string | null) => errors.push(reason),
          onPending: (now: boolean) => pending.push(now),
        }),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: {
        plugins: [[PrimeVue, { theme: { preset: Aura } }]],
        // The Popover binds its document listeners as its panel enters, which jsdom plays only so.
        stubs: props.transition ? { transition: false } : {},
      },
    })
    await settle()
  }

  /** Types `text` as keystrokes do: an input event, no blur. */
  async function typeInto(text: string) {
    const field = input('day')
    field.value = text
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }
  async function press(key: string) {
    const at = document.activeElement ?? document.body
    at.dispatchEvent(
      new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true }),
    )
    await settle()
  }

  it('a short label until focused', async () => {
    const today = todayLocal()
    await mountInput(today, { shortLabel: true })
    const short = formatShortDate(today, today)
    expect(short).not.toBe(today)
    expect(input('day').value).toBe(short)
    input('day').focus()
    input('day').dispatchEvent(new Event('focus'))
    await settle()
    expect(input('day').value).toBe(today)
    await typeInto('2026-10-15')
    expect(input('day').value).toBe('2026-10-15')
    await press('Enter')
    expect(model.value).toBe('2026-10-15')
    input('day').blur()
    input('day').dispatchEvent(new Event('blur'))
    await settle()
    expect(input('day').value).toBe(formatShortDate('2026-10-15', today))
  })

  it('typing 2026-10-15 keeps it', async () => {
    await mountInput('2026-10-24')
    input('day').focus()

    // Keystroke by keystroke, nothing rewrites the field ("2026-10-1" reads as a date on the way).
    const typed = '2026-10-15'
    for (let i = 1; i <= typed.length; i++) {
      await typeInto(typed.slice(0, i))
      expect(input('day').value).toBe(typed.slice(0, i))
    }
    expect(model.value).toBe('2026-10-24')
    expect(pending).toEqual([true])

    await press('Enter')

    expect(model.value).toBe('2026-10-15')
    expect(input('day').value).toBe('2026-10-15')
    expect(errors).toEqual([])
    expect(pending).toEqual([true, false])
  })

  it('a bad date says so and holds null', async () => {
    await mountInput('2026-10-24')
    input('day').focus()
    await typeInto('2026-02-30')

    await press('Enter')

    expect(errors).toEqual([NOT_A_DATE])
    expect(model.value).toBeNull()
    // The text stays as typed, marked.
    expect(input('day').value).toBe('2026-02-30')
    expect(input('day').getAttribute('aria-invalid')).toBe('true')

    // Left with a real date (Tab), it is taken, written in full.
    await typeInto('2026-2-28')
    input('day').dispatchEvent(new Event('blur'))
    await settle()
    expect(model.value).toBe('2026-02-28')
    expect(input('day').value).toBe('2026-02-28')
    expect(errors).toEqual([NOT_A_DATE, null])
    expect(input('day').getAttribute('aria-invalid')).not.toBe('true')
  })

  it('an emptied date is none where one is not required, and not a date where it is', async () => {
    await mountInput('2026-11-01', { required: false })
    await typeInto('')
    input('day').dispatchEvent(new Event('blur'))
    await settle()
    expect(model.value).toBeNull()
    expect(errors).toEqual([])

    wrapper!.unmount()
    await mountInput('2026-11-01')
    await typeInto(' ')
    input('day').dispatchEvent(new Event('blur'))
    await settle()
    expect(model.value).toBeNull()
    expect(errors).toEqual([NOT_A_DATE])
  })

  it('shows a new value while nothing is being typed', async () => {
    await mountInput('2026-10-24')
    model.value = '2026-10-25'
    await settle()
    expect(input('day').value).toBe('2026-10-25')

    // Typed text not committed yet stays.
    await typeInto('2026-10-2')
    model.value = '2026-10-26'
    await settle()
    expect(input('day').value).toBe('2026-10-2')
  })

  /** The calendar's day `n` of the month it shows. */
  const dayCell = (n: number) =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '.p-popover td:not([data-p-other-month=true]) > span',
      ),
    ].find((s) => s.textContent?.trim() === String(n))!

  it('the calendar picks a date', async () => {
    await mountInput('2026-10-24')
    const pick = button('Pick a date')
    expect(pick.getAttribute('aria-expanded')).toBe('false')

    pick.click()
    await settle()
    // jsdom plays no transition: the Popover's show is played.
    wrapper!.findComponent(Popover).vm.$emit('show')
    await settle()

    expect(pick.getAttribute('aria-expanded')).toBe('true')
    // The calendar shows the field's month, its day selected.
    const calendar = document.querySelector<HTMLElement>('.p-popover')!
    expect(calendar.textContent).toContain('October')
    expect(calendar.querySelector('[aria-selected=true]')?.textContent?.trim()).toBe('24')
    dayCell(15).click()
    await settle()

    expect(model.value).toBe('2026-10-15')
    expect(input('day').value).toBe('2026-10-15')
    expect(document.querySelector('.p-popover')).toBeNull()
    expect(pick.getAttribute('aria-expanded')).toBe('false')
    // Back in the field, which holds nothing to confirm: the next Enter saves the form.
    expect(document.activeElement).toBe(input('day'))
  })

  it('TXN-10.15 the calendar Button is expanded once the popover shows, not at the click', async () => {
    // Without `transition: true` jsdom plays no transition, so the Popover's show is held back.
    await mountInput('2026-10-24')
    const pick = button('Pick a date')
    pick.click()
    await settle()
    expect(pick.getAttribute('aria-expanded')).toBe('false')
    wrapper!.findComponent(Popover).vm.$emit('show')
    await settle()
    expect(pick.getAttribute('aria-expanded')).toBe('true')
    wrapper!.findComponent(Popover).vm.$emit('hide')
    await settle()
    expect(pick.getAttribute('aria-expanded')).toBe('false')
  })

  it('on a phone a pick puts the focus back on the calendar Button', async () => {
    // Phone-wide: a field focused there raises the keyboard uninvited.
    vi.stubGlobal(
      'matchMedia',
      (query: string) =>
        ({
          matches: true,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    )
    await mountInput('2026-10-24')
    const pick = button('Pick a date')
    pick.click()
    await settle()
    dayCell(15).click()
    await settle()

    expect(model.value).toBe('2026-10-15')
    expect(document.activeElement).toBe(pick)
  })

  it('a pick takes back a bad date', async () => {
    await mountInput('2026-10-24')
    await typeInto('2026-02-30')
    input('day').dispatchEvent(new Event('blur'))
    await settle()
    expect(errors).toEqual([NOT_A_DATE])

    // With no day (the model is null), the calendar shows this month.
    button('Pick a date').click()
    await settle()
    dayCell(3).click()
    await settle()

    const day3 = `${todayLocal().slice(0, 8)}03`
    expect(model.value).toBe(day3)
    expect(input('day').value).toBe(day3)
    expect(errors).toEqual([NOT_A_DATE, null])
  })
  it('TXLIST-11.7 the calendar opens on the month of the day typed so far', async () => {
    await mountInput('2026-10-24')
    // Typed as a whole ISO day, not committed yet (no blur, no Enter).
    await typeInto('2026-03-15')
    button('Pick a date').click()
    await settle()
    const calendar = document.querySelector<HTMLElement>('.p-popover')!
    expect(calendar.textContent).toContain('March')
    expect(calendar.querySelector('[aria-selected=true]')?.textContent?.trim()).toBe('15')
  })

  it('TXLIST-11.7 the calendar opens on the typed day even when its month is in another year', async () => {
    await mountInput('2026-10-24')
    await typeInto('2024-03-15')
    button('Pick a date').click()
    await settle()
    const calendar = document.querySelector<HTMLElement>('.p-popover')!
    expect(calendar.textContent).toContain('March')
    expect(calendar.textContent).toContain('2024')
    expect(calendar.querySelector('[aria-selected=true]')?.textContent?.trim()).toBe('15')
  })

  it('TXLIST-11.7 text that is no whole day does not move the calendar off the model\'s month', async () => {
    for (const typed of ['2026-13-45', '2026-03', '2026-02-30']) {
      await mountInput('2026-10-24')
      await typeInto(typed)
      button('Pick a date').click()
      await settle()
      const calendar = document.querySelector<HTMLElement>('.p-popover')!
      expect(calendar.textContent, typed).toContain('October')
      expect(calendar.textContent, typed).not.toContain('March')
      wrapper!.unmount()
      wrapper = null
      document.body.innerHTML = ''
    }
  })

  it('TXLIST-11.7 unmounted with its calendar open it leaves no keydown listener on the document', async () => {
    const added: unknown[] = []
    const removed: unknown[] = []
    const add = document.addEventListener.bind(document)
    const remove = document.removeEventListener.bind(document)
    const addSpy = vi.spyOn(document, 'addEventListener').mockImplementation((t, l, o) => {
      if (t === 'keydown') added.push(l)
      return add(t, l as EventListener, o)
    })
    const removeSpy = vi.spyOn(document, 'removeEventListener').mockImplementation((t, l, o) => {
      if (t === 'keydown') removed.push(l)
      return remove(t, l as EventListener, o)
    })
    await mountInput('2026-10-24', { transition: true })
    button('Pick a date').click()
    await settle()
    expect(added.length).toBeGreaterThan(0)
    wrapper!.unmount()
    wrapper = null
    await settle()
    const left = added.filter((l) => !removed.includes(l))
    addSpy.mockRestore()
    removeSpy.mockRestore()
    expect(left).toEqual([])
  })
  it('TXN-10.19 Up and Down step the day, month or year under the caret and select it again', async () => {
    await mountInput('2026-10-31')
    const field = input('day')
    field.focus()
    field.setSelectionRange(9, 9)
    await press('ArrowUp')
    expect(model.value).toBe('2026-10-01')
    expect(field.value).toBe('2026-10-01')
    expect([field.selectionStart, field.selectionEnd]).toEqual([8, 10])
    await press('ArrowDown')
    expect(model.value).toBe('2026-10-31')

    field.setSelectionRange(6, 6)
    await press('ArrowUp')
    expect(model.value).toBe('2026-11-30')
    field.setSelectionRange(1, 1)
    await press('ArrowDown')
    expect(model.value).toBe('2025-11-30')
    expect(errors).toEqual([])
  })

  it('TXN-10.21 the arrow keys reach no other control: default prevented, not passed on, no calendar', async () => {
    await mountInput('2026-10-15')
    const field = input('day')
    field.focus()
    field.setSelectionRange(9, 9)
    let outside = 0
    document.body.addEventListener('keydown', () => outside++)
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowUp',
      bubbles: true,
      cancelable: true,
    })
    field.dispatchEvent(event)
    await settle()
    expect(event.defaultPrevented).toBe(true)
    expect(outside).toBe(0)
    expect(document.activeElement).toBe(field)
    expect(button('Pick a date').getAttribute('aria-expanded')).toBe('false')

    // Text that is no date: the browser keeps the key.
    await typeInto('soon')
    const other = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
    field.dispatchEvent(other)
    expect(other.defaultPrevented).toBe(false)
  })
})
