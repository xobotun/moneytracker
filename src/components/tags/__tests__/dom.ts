import { vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

// Helpers for driving PrimeVue dialogs in jsdom: they render into
// document.body, so the helpers look there rather than in a wrapper.

/** What PrimeVue needs and jsdom lacks: matchMedia (overlays) and ResizeObserver (auto-resize). */
export function stubBrowser(): void {
  vi.stubGlobal(
    'matchMedia',
    (query: string) =>
      ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  )
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
}

/** Waits for SQLite work started by a click (the async build yields to the event loop). */
export async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
  }
}

/**
 * The topmost open dialog, or `undefined`. PrimeVue's overlay panels (the DatePicker's, the
 * Popover) also carry `role="dialog"`; they sit on a dialog or the page and are not one.
 */
export function topmostDialog(): Element | undefined {
  const dialogs = document.querySelectorAll('[role=dialog]:not(.p-datepicker-panel, .p-popover)')
  return dialogs[dialogs.length - 1]
}

/**
 * The button whose text or `aria-label` is `text`: in an open overlay panel (the DatePicker's, the
 * Popover; the last one first), else in the topmost open dialog, else on the page.
 */
export function button(text: string): HTMLButtonElement {
  const overlays = [
    ...document.querySelectorAll('[role=dialog].p-datepicker-panel, [role=dialog].p-popover'),
  ]
  const scopes: ParentNode[] = [...overlays.reverse(), topmostDialog() ?? document]
  for (const scope of scopes) {
    const found = [...scope.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text,
    )
    if (found) return found
  }
  throw new Error(`no button "${text}"`)
}

export function input(id: string): HTMLInputElement {
  return document.getElementById(id) as HTMLInputElement
}

export async function type(id: string, value: string): Promise<void> {
  const field = input(id)
  field.value = value
  field.dispatchEvent(new Event('input'))
  await settle()
}

/** The option labels of the Select whose input id is `id`, opening it. */
export async function optionsOf(id: string): Promise<HTMLElement[]> {
  ;(input(id).closest('.p-select') as HTMLElement).click()
  await settle()
  return [...document.querySelectorAll<HTMLElement>('.p-select-overlay [role=option]')]
}

/** Picks `label` in the Select whose input id is `id`. */
export async function choose(id: string, label: string): Promise<void> {
  // An account option also shows its balance: it is named by its `data-option-name` part.
  const named = (o: HTMLElement) =>
    (o.querySelector('[data-option-name]') ?? o).textContent?.trim()
  const option = (await optionsOf(id)).find((o) => named(o) === label)
  if (!option) throw new Error(`no option "${label}"`)
  // Select picks an option on mousedown.
  option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  await settle()
}

/** The page's text with runs of whitespace collapsed, as a browser shows it. */
export const pageText = (): string => (document.body.textContent ?? '').replace(/\s+/g, ' ')

/**
 * The options of the MultiSelect whose input id is `id`, opening its list
 * (another one may be open too): the tickable items, each named
 * (`aria-label`) by its label; group headings and the empty message are left out.
 */
export async function multiOptionsOf(id: string): Promise<HTMLElement[]> {
  if (input(id).getAttribute('aria-expanded') !== 'true') {
    ;(input(id).closest('.p-multiselect') as HTMLElement).click()
    await settle()
  }
  const list = document.getElementById(input(id).getAttribute('aria-controls') ?? '')
  if (!list) throw new Error(`no list for "${id}"`)
  return [...list.querySelectorAll<HTMLElement>('li[role=option][aria-label]')]
}

/**
 * Ticks, or unticks, the option named `label` in the MultiSelect whose input
 * id is `id`. MultiSelect picks on click. The click does not bubble: jsdom
 * plays no transitions, so an open Popover around the field never learns
 * that clicks in the list it holds are its own (PrimeVue tells it on enter)
 * and would take one reaching the document for a click outside, and close.
 */
export async function tick(id: string, label: string): Promise<void> {
  const option = (await multiOptionsOf(id)).find((o) => o.getAttribute('aria-label') === label)
  if (!option) throw new Error(`no option "${label}"`)
  option.dispatchEvent(new MouseEvent('click', { bubbles: false }))
  await settle()
}
