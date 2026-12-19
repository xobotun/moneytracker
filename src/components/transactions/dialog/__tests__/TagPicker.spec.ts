import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { asShortId, type ShortId } from '@/db/shortId'
import { useTagsStore } from '@/stores/tags'
import { tag } from '@/tags/__tests__/fixtures'
import type { NewTag } from '@/transactions/draft'
import TagPicker from '../TagPicker.vue'

const ARCHIVED = new Date('2026-10-28T00:00:00.000Z')
const merchant = (id: string, name: string, over = {}) =>
  tag(id, { kind: 'merchant', name, ...over })

describe('TagPicker', () => {
  let wrapper: VueWrapper | null = null
  const value = ref<ShortId | null | ShortId[]>(null)
  const events = { create: [] as string[], open: [] as boolean[], submitted: 0 }
  const picker = ref<InstanceType<typeof TagPicker> | null>(null)

  beforeEach(() => {
    setActivePinia(createPinia())
    stubBrowser()
    useTagsStore().tags = [
      merchant('rewe', 'Rewe'),
      merchant('lolita', 'Lolita Bar'),
      merchant('old', 'Old Shop', { archived_at_utc: ARCHIVED }),
      tag('a', { kind: 'tag', name: 'trip' }),
      tag('b', { kind: 'tag', name: 'tripod' }),
    ]
    events.create = []
    events.open = []
    events.submitted = 0
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { render: () => null } }, { path: '/tags', component: { render: () => null } }],
  })
  const noteLink = () =>
    document.querySelector<HTMLAnchorElement>('.p-autocomplete-overlay [role=note] a')

  async function mountPicker(
    start: ShortId | null | ShortId[],
    props: Record<string, unknown> = {},
    pending: NewTag[] = [],
  ) {
    value.value = start
    const Host = defineComponent({
      setup: () => () =>
        h(
          'form',
          {
            onSubmit: (e: Event) => {
              e.preventDefault()
              events.submitted++
            },
          },
          [
            h(TagPicker, {
              ref: picker,
              kind: 'merchant',
              pending,
              inputId: 'p',
              modelValue: value.value,
              'onUpdate:modelValue': (next: ShortId | null | ShortId[]) => (value.value = next),
              onCreate: (name: string) => events.create.push(name),
              'onOpen-change': (open: boolean) => events.open.push(open),
              ...props,
            }),
            h('input', { id: 'next' }),
          ],
        ),
    })
    wrapper = mount(Host, {
      attachTo: document.body,
      global: { plugins: [[PrimeVue, { theme: { preset: Aura } }], router] },
    })
    await settle()
  }

  const input = () => document.getElementById('p') as HTMLInputElement
  async function typeText(text: string) {
    input().value = text
    input().dispatchEvent(new Event('input'))
    await settle()
  }
  const options = () =>
    [...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]')].map((o) =>
      (o.textContent ?? '').replace(/\s+/g, ' ').trim(),
    )
  /** Presses `key` in the input; whether the picker handled it (prevented its default). */
  async function press(key: string): Promise<boolean> {
    const event = new KeyboardEvent('keydown', { key, code: key, bubbles: true, cancelable: true })
    input().dispatchEvent(event)
    await settle()
    return event.defaultPrevented
  }

  it('picking Create emits create with the name', async () => {
    await mountPicker(null)
    await typeText('  Lolita ')
    expect(options()).toEqual([
      'Lolita Bar',
      'Create “Lolita” New merchant, saved with this transaction',
    ])
    const create = document.querySelector<HTMLElement>(
      '.p-autocomplete-overlay [role=option]:last-child',
    )!
    expect(create.getAttribute('aria-label')).toBe(
      'Create “Lolita”, New merchant, saved with this transaction',
    )
    create.click()
    await settle()
    expect(events.create).toEqual(['Lolita'])
    expect(value.value).toBeNull()
  })

  it('TXN-07.16 with no categories, focusing the Category picker opens a line linking to the Tags page', async () => {
    useTagsStore().tags = [tag('old', { name: 'Old', archived_at_utc: ARCHIVED })]
    await mountPicker(null, { kind: 'category' })
    input().focus()
    input().dispatchEvent(new Event('focus'))
    await settle()
    expect(options()).toEqual(['Create new categories on the Tags page'])
    const link = noteLink()!
    expect(link.getAttribute('href')).toBe('/tags')
    expect(link.querySelector('.pi-tags')).not.toBeNull()
  })

  it('TXN-07.16 typing a new name with no categories keeps Create, the line below it', async () => {
    useTagsStore().tags = []
    await mountPicker(null, { kind: 'category' })
    await typeText('Food')
    expect(options()[0]).toBe('Create “Food” New category, saved with this transaction')
    expect(document.querySelector('.p-autocomplete-overlay')?.textContent).toContain(
      'Create new categories on the',
    )
    expect(noteLink()).not.toBeNull()
  })

  it('TXN-07.16 says nothing once a category exists, and for other kinds', async () => {
    useTagsStore().tags = [tag('food', { name: 'Food' })]
    await mountPicker(null, { kind: 'category' })
    input().focus()
    input().dispatchEvent(new Event('focus'))
    await settle()
    expect(options()).toEqual(['Food'])
    expect(noteLink()).toBeNull()
  })

  it('STAGE-04.14 the import review picker (no Create) opens the same line when no category exists', async () => {
    useTagsStore().tags = []
    await mountPicker(null, { kind: 'category', noCreate: true })
    input().focus()
    input().dispatchEvent(new Event('focus'))
    await settle()
    expect(options()).toEqual(['Create new categories on the Tags page'])
    expect(noteLink()).not.toBeNull()
  })

  it('focusing an empty Category picker lists the categories', async () => {
    useTagsStore().tags = [
      tag('food', { name: 'Food' }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
      tag('old', { name: 'Old', archived_at_utc: ARCHIVED }),
    ]
    await mountPicker(null, { kind: 'category' })
    input().focus()
    input().dispatchEvent(new Event('focus'))
    await settle()
    expect(options()).toEqual(['Food', 'Groceries'])
    expect(document.querySelector('button[aria-label="Show categories"]')).not.toBeNull()
    await typeText('gro')
    expect(options()).toEqual([
      'Food › Groceries',
      'Create “gro” New category, saved with this transaction',
    ])
  })

  /** Presses Tab in the input as a browser would: the key, then its default, the focus moving on. */
  async function tabOn(shift = false) {
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      code: 'Tab',
      shiftKey: shift,
      bubbles: true,
      cancelable: true,
    })
    input().dispatchEvent(event)
    document.getElementById('next')!.focus()
    await settle()
  }
  async function openList() {
    input().focus()
    input().dispatchEvent(new Event('focus'))
    await settle()
  }

  it('TXN-07.13 Tab in an open list picks the highlighted option and the focus stays on the next field', async () => {
    await mountPicker(null)
    await openList()
    await typeText('rew')
    await tabOn()
    expect(value.value).toBe('rewe')
    expect(document.activeElement?.id).toBe('next')
  })

  it('TXN-07.13 Tab in the plain tags picks the highlighted tag and moves on', async () => {
    await mountPicker([], { kind: 'tag', multiple: true })
    await openList()
    await typeText('tripo')
    await tabOn()
    expect(value.value).toEqual(['b'])
    expect(document.activeElement?.id).toBe('next')
  })

  it('TXN-07.13 Tab never creates a tag, and Shift+Tab picks nothing', async () => {
    await mountPicker(null)
    await openList()
    await typeText('Zebra')
    await tabOn()
    expect(events.create).toEqual([])
    expect(value.value).toBeNull()
    expect(document.activeElement?.id).toBe('next')

    await openList()
    await typeText('rew')
    await tabOn(true)
    expect(value.value).toBeNull()
  })

  it('TXN-07.14 a tap on a filled one-value picker selects its text and lists the options', async () => {
    await mountPicker(asShortId('rewe'))
    expect(input().value).toBe('Rewe')
    input().dispatchEvent(new Event('pointerdown', { bubbles: true }))
    input().focus()
    await settle()
    expect([input().selectionStart, input().selectionEnd]).toEqual([0, 4])
    expect(options()).toEqual(['Lolita Bar', 'Rewe'])
    expect(input().getAttribute('aria-expanded')).toBe('true')
  })

  it('TXN-07.14 focusing a filled picker by the keyboard opens no list', async () => {
    await mountPicker(asShortId('rewe'))
    await openList()
    expect(options()).toEqual([])
  })

  it('TXN-14.13 on the phone a nested value shows its leaf alone, the list keeps the path', async () => {
    useTagsStore().tags = [
      tag('food', { name: 'Food' }),
      tag('groceries', { name: 'Groceries', parent_id: asShortId('food') }),
    ]
    await mountPicker(asShortId('groceries'), { kind: 'category', leafOnly: true })
    expect(input().value).toBe('Groceries')
    expect(input().classList).toContain('text-ellipsis')
    await typeText('gro')
    expect(options()[0]).toBe('Food › Groceries')
    wrapper!.unmount()
    await mountPicker(asShortId('groceries'), { kind: 'category' })
    expect(input().value).toBe('Food › Groceries')
  })

  it('Tab through a picker that only lists its options leaves it as it was', async () => {
    await mountPicker(null)
    input().focus()
    input().dispatchEvent(new Event('focus'))
    await settle()
    expect(options()).toEqual(['Lolita Bar', 'Rewe'])
    await press('Tab')
    expect(value.value).toBeNull()
    expect(events.create).toEqual([])

    // Enter picks nothing either: it only shuts the list, and stops there (the form saves on the
    // next Enter, with the list shut).
    input().dispatchEvent(new Event('focus'))
    await settle()
    expect(options()).toEqual(['Lolita Bar', 'Rewe'])
    expect(await press('Enter')).toBe(true)
    expect(value.value).toBeNull()
    expect(input().getAttribute('aria-expanded')).not.toBe('true')
    expect(await press('Enter')).toBe(false)

    // Typed, the first match is highlighted, and Enter picks it.
    await typeText('rew')
    await press('Enter')
    expect(value.value).toBe('rewe')
  })

  it('Enter on text typed and not picked confirms, not saves: the list comes back to pick from', async () => {
    await mountPicker(null)
    input().focus()
    input().value = 're'
    input().dispatchEvent(new Event('input'))
    // Before the search lands: no list yet, the text unpicked.
    expect(input().getAttribute('aria-expanded')).not.toBe('true')
    expect(await press('Enter')).toBe(true)
    expect(value.value).toBeNull()

    // The list shut by Escape, the text left: Enter still stays here, and lists the matches.
    await press('Escape')
    expect(input().getAttribute('aria-expanded')).not.toBe('true')
    expect(await press('Enter')).toBe(true)
    expect(input().getAttribute('aria-expanded')).toBe('true')
    expect(options()).toContain('Rewe')

    // Enter picks the first match; then, nothing to confirm, Enter is the form's.
    expect(await press('Enter')).toBe(true)
    expect(value.value).toBe('rewe')
    expect(await press('Enter')).toBe(false)
  })

  it('with open-on-focus off, the focus leaves the list shut; typing or the Button opens it', async () => {
    await mountPicker(null, { openOnFocus: false })
    input().focus()
    input().dispatchEvent(new Event('focus'))
    await settle()
    expect(options()).toEqual([])
    expect(input().getAttribute('aria-expanded')).toBe('false')

    await typeText('rew')
    expect(options()).toContain('Rewe')

    // Cleared and shut again, the dropdown Button still lists every option.
    await typeText('')
    await press('Escape')
    expect(options()).toEqual([])
    document.querySelector<HTMLButtonElement>('button[aria-label="Show merchants"]')!.click()
    await settle()
    expect(options()).toEqual(['Lolita Bar', 'Rewe'])
  })

  it('the dropdown Button is a Tab stop only where the focus does not list the options', async () => {
    const dropdown = () =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Show merchants"]')!
    await mountPicker(null)
    // The focus lists them already: a Tab stop more per field would only slow typing by keys.
    expect(dropdown().tabIndex).toBe(-1)
    wrapper!.unmount()
    // Beside the nearby places the list stays shut on focus: the Button is the keys' way to it.
    await mountPicker(null, { openOnFocus: false })
    expect(dropdown().tabIndex).toBe(0)
  })

  it('Tab through the plain tags adds none', async () => {
    await mountPicker([], { kind: 'tag', multiple: true })
    input().focus()
    input().dispatchEvent(new Event('focus'))
    await settle()
    expect(options()).toEqual(['trip', 'tripod'])
    await press('Tab')
    expect(value.value).toEqual([])
  })

  it('says place for a location', async () => {
    await mountPicker(null, { kind: 'location' })
    await typeText('Café')
    expect(options()).toEqual(['Create “Café” New place, saved with this transaction'])
  })

  it('offers the archived namesake marked, and picking it holds it', async () => {
    await mountPicker(null)
    await typeText('old shop')
    expect(options()).toEqual(['Old Shop (archived)'])
    document.querySelector<HTMLElement>('.p-autocomplete-overlay [role=option]')!.click()
    await settle()
    expect(value.value).toBe('old')
    expect(events.create).toEqual([])
  })

  it('shows the held tag, one it does not offer marked, and a pending one by name', async () => {
    await mountPicker(asShortId('old'))
    expect(input().value).toBe('Old Shop (archived)')
    wrapper?.unmount()
    await mountPicker(asShortId('new-1'), {}, [
      { id: asShortId('new-1'), kind: 'merchant', name: 'Lolita' },
    ])
    expect(input().value).toBe('Lolita')
  })

  it('STAGE-04.19 lists a merchant still to be made faint, with a "new" label an existing one lacks', async () => {
    await mountPicker(null, {}, [{ id: asShortId('new-flix'), kind: 'merchant', name: 'Flix Se' }])
    await openList()
    const items = [...document.querySelectorAll<HTMLElement>('.p-autocomplete-overlay [role=option]')]
    const flix = items.find((o) => o.textContent?.includes('Flix Se'))!
    const rewe = items.find((o) => o.textContent?.includes('Rewe'))!
    expect(flix.textContent).toContain('new')
    expect(flix.querySelector(`.${DERIVED_CLASS}`)).not.toBeNull()
    expect(rewe.textContent).not.toContain('new')
    expect(rewe.querySelector(`.${DERIVED_CLASS}`)).toBeNull()
  })

  it('shows a derived value faint with its source, and no reset Button', async () => {
    await mountPicker(asShortId('rewe'), { source: 'the place Rewe' })
    expect(input().closest(`.${DERIVED_CLASS}`)).not.toBeNull()
    expect(input().closest('[title]')?.getAttribute('title')).toBe('the place Rewe')
    // The picker's own dropdown Button is its only one (Pavel, 2026-11-03: no resets).
    expect(
      [...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Show merchants'])
  })

  it('TXN-14.7 sets the derived class once, on the wrapper that holds the source title', async () => {
    const cases: [ShortId | ShortId[], Record<string, unknown>][] = [
      [asShortId('rewe'), {}],
      [[asShortId('rewe')], { multiple: true }],
    ]
    for (const [start, props] of cases) {
      await mountPicker(start, { source: 'the place Rewe', ...props })
      const faint = [...document.querySelectorAll(`.${DERIVED_CLASS}`)]
      expect(faint).toHaveLength(1)
      expect(faint[0]!.getAttribute('title')).toBe('the place Rewe')
      expect(faint[0]!.contains(input())).toBe(true)
      wrapper?.unmount()
    }
  })

  it('TXN-14.8 a chip of a multiple picker carries its title: the source when derived, else its label', async () => {
    await mountPicker([asShortId('a')], { kind: 'tag', multiple: true })
    const chip = () => document.querySelector<HTMLElement>('.p-autocomplete-chip')!
    expect(chip().getAttribute('title')).toBe('trip')
    wrapper?.unmount()
    await mountPicker([asShortId('a')], { kind: 'tag', multiple: true, source: 'the journey' })
    expect(chip().getAttribute('title')).toBe('the journey')
  })

  it("TXN-14.14 a derived many-value picker names its source in its input's accessible description", async () => {
    const describedBy = () =>
      (input().getAttribute('aria-describedby') ?? '')
        .split(' ')
        .filter(Boolean)
        .map((id) => document.getElementById(id)?.textContent?.trim())
    await mountPicker([asShortId('a')], {
      kind: 'tag',
      multiple: true,
      source: 'the journey',
      describedby: 'reason',
    })
    // The chip's title shows on hover only; a keyboard user reaches the source through the input.
    expect(describedBy()).toContain('From the journey')
    expect(input().getAttribute('aria-describedby')?.split(' ')[0]).toBe('reason')
    wrapper?.unmount()
    await mountPicker([asShortId('a')], { kind: 'tag', multiple: true })
    expect(describedBy().filter(Boolean)).toEqual([])
  })

  it('shows a typed value plain', async () => {
    await mountPicker(asShortId('rewe'))
    expect(document.querySelector(`.${DERIVED_CLASS}`)).toBeNull()
  })

  it('Enter picks the highlighted option without submitting', async () => {
    await mountPicker(null)
    await typeText('rew')
    expect(await press('Enter')).toBe(true)
    expect(value.value).toBe('rewe')
    expect(events.submitted).toBe(0)
    // With the list shut there is nothing to pick: Enter is the form's (the dialog saves).
    expect(await press('Enter')).toBe(false)
  })

  it('reports the list opening and closing', async () => {
    await mountPicker(null)
    await typeText('rew')
    expect(events.open).toContain(true)
    await press('Escape')
    expect(events.open[events.open.length - 1]).toBe(false)
  })

  it('multiple holds several plain tags', async () => {
    await mountPicker([asShortId('a')], { kind: 'tag', multiple: true })
    const chips = () =>
      [...document.querySelectorAll('.p-autocomplete-chip-item')].map((c) => c.textContent?.trim())
    expect(chips()).toEqual(['trip'])
    await typeText('trip')
    // The held one is not offered again.
    expect(options()).toEqual(['tripod'])
    document.querySelector<HTMLElement>('.p-autocomplete-overlay [role=option]')!.click()
    await settle()
    expect(value.value).toEqual(['a', 'b'])
    expect(chips()).toEqual(['trip', 'tripod'])
    ;(document.querySelectorAll('.p-chip-remove-icon')[0] as HTMLElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    )
    await settle()
    expect(value.value).toEqual(['b'])
  })

  it('TXN-07.4 multiple holds a tag made in the dialog as a chip by its name, and does not offer it again', async () => {
    const lunch = asShortId('new-lunch')
    await mountPicker([asShortId('a'), lunch], { kind: 'tag', multiple: true }, [
      { id: lunch, kind: 'tag', name: 'lunch' },
    ])
    const chips = () =>
      [...document.querySelectorAll('.p-autocomplete-chip-item')].map((c) => c.textContent?.trim())
    expect(chips()).toEqual(['trip', 'lunch'])
    await typeText('lunch')
    // Held already, and a pending namesake: neither the tag nor Create is offered.
    expect(options()).toEqual([])
    // Taking it off the chips drops only that one.
    ;(document.querySelectorAll('.p-chip-remove-icon')[1] as HTMLElement).dispatchEvent(
      new MouseEvent('click', { bubbles: true }),
    )
    await settle()
    expect(value.value).toEqual(['a'])
  })

  it('multiple creates by name too', async () => {
    await mountPicker([], { kind: 'tag', multiple: true })
    await typeText('lunch')
    await press('Enter')
    expect(events.create).toEqual(['lunch'])
    expect(events.submitted).toBe(0)
  })

  it('focus with a query types it in and offers Create', async () => {
    await mountPicker(null)
    picker.value!.focus('Café Lisboa')
    await settle()
    expect(document.activeElement).toBe(input())
    expect(input().value).toBe('Café Lisboa')
    expect(input().selectionStart).toBe('Café Lisboa'.length)
    expect(options()).toEqual(['Create “Café Lisboa” New merchant, saved with this transaction'])
  })

  // A jsdom check of the class only: the widths themselves were measured in Chrome.
  it.each([
    ['one value', null, {}],
    ['many values', [], { kind: 'tag', multiple: true }],
  ])('its dropdown Button never shrinks (%s)', async (_, start, props) => {
    await mountPicker(start as ShortId | null | ShortId[], props)
    const dropdown = document.querySelector('.p-autocomplete-dropdown')!
    expect(dropdown.classList).toContain('shrink-0')
  })
})
