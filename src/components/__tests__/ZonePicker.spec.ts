import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { config, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primevue/themes/aura'
import Dialog from 'primevue/dialog'
import { settle, stubBrowser } from '@/components/tags/__tests__/dom'
import { DERIVED_CLASS } from '@/components/derived'
import { held } from '@/components/budgets/__tests__/dbInitMock'
import { installSelectEscape } from '@/composables/selectEscape'
import { deviceZone } from '@/db/SyncedSettingKey'
import type { TransactionsRepository } from '@/db/repositories/TransactionsRepository'
import { localMoment } from '@/db/LocalMoment'
import { offsetAt, offsetWords, zoneName } from '@/format/zoneName'
import { useTimeSettingsStore } from '@/stores/timeSettings'
import ZonePicker from '../ZonePicker.vue'

vi.mock('@/db/init', async () => (await import('@/components/budgets/__tests__/dbInitMock')).dbInit)

// The one zone picker (stories-build design §8.2): its options in order, the search, the derived
// value, what a pick emits, and Escape inside a dialog (APP-08.5). The clock is fixed on 14 Jan
// 2026, so the offsets are winter's.

const NOW = new Date('2026-01-14T12:00:00Z')
const intl = Intl as { supportedValuesOf?: (key: 'timeZone') => string[] }

describe('ZonePicker', () => {
  let wrapper: VueWrapper | null = null
  let pinia: Pinia
  const zoneCounts = vi.fn<(limit: number) => Promise<{ zone: string; count: number }[]>>()

  beforeEach(() => {
    stubBrowser()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    pinia = createPinia()
    setActivePinia(pinia)
    zoneCounts.mockReset()
    zoneCounts.mockResolvedValue([
      { zone: 'Europe/Lisbon', count: 9 },
      { zone: 'Asia/Tbilisi', count: 4 },
    ])
    held.transactions = { zoneCounts } as unknown as TransactionsRepository
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    held.transactions = null
    vi.useRealTimers()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  function mountPicker(props: Record<string, unknown> = {}) {
    wrapper = mount(ZonePicker, {
      attachTo: document.body,
      props: { modelValue: 'Asia/Tbilisi', label: 'Time zone', inputId: 'zone', ...props },
      global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
    })
    return wrapper
  }

  const combobox = () => document.getElementById('zone')!
  async function openList() {
    ;(combobox().closest('.p-select') as HTMLElement).click()
    await settle()
  }
  const overlay = () => document.querySelector('.p-select-overlay')
  /** The picker's options (a group's heading is an option to PrimeVue too: left out). */
  const OPTION = '.p-select-overlay [role=option]:not(.p-select-option-group)'
  const optionTexts = () =>
    [...document.querySelectorAll<HTMLElement>(OPTION)].map((o) => (o.textContent ?? '').trim())
  const groupTexts = () =>
    [...document.querySelectorAll<HTMLElement>('.p-select-overlay .p-select-option-group')].map(
      (g) => (g.textContent ?? '').trim(),
    )
  async function search(text: string) {
    const filter = document.querySelector<HTMLInputElement>('.p-select-overlay input')!
    filter.value = text
    filter.dispatchEvent(new Event('input'))
    await settle()
  }
  async function pickOption(label: string, nth = 0) {
    const found = [...document.querySelectorAll<HTMLElement>(OPTION)].filter(
      (o) => (o.textContent ?? '').trim() === label,
    )[nth]
    if (!found) throw new Error(`no option "${label}": ${optionTexts().join(' | ')}`)
    found.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await settle()
  }
  /** The option a zone gets: "Tbilisi (UTC+4)", or "UTC+3" for a fixed offset. */
  const labelOf = (zone: string) => {
    const name = zoneName(zone)
    return name.startsWith('UTC') ? name : `${name} (${offsetWords(offsetAt(zone, NOW))})`
  }

  it("TXN-10.12 lists this device's zone, the frequent zones, every zone, then UTC−12 … UTC+14", async () => {
    useTimeSettingsStore().homeZone = 'America/New_York'
    mountPicker({ also: ['Asia/Yerevan'] })
    await openList()

    const device = deviceZone()!
    expect(groupTexts()).toEqual(['This device', 'Frequent', 'All zones', 'UTC offsets'])
    const options = optionTexts()
    expect(options[0]).toBe(
      device === 'UTC'
        ? "This device's zone (UTC)"
        : `This device's zone (${zoneName(device)}, ${offsetWords(offsetAt(device, NOW))})`,
    )
    // The file's own first, the zones of the most rows, the home zone, the device's, the value.
    const frequent = [
      ...new Set(['Asia/Yerevan', 'Europe/Lisbon', 'Asia/Tbilisi', 'America/New_York', device]),
    ]
    expect(options.slice(1, 1 + frequent.length)).toEqual(frequent.map(labelOf))
    const every = intl.supportedValuesOf!('timeZone')
    const allStart = 1 + frequent.length
    expect(options.slice(allStart, allStart + every.length)).toEqual(every.map(labelOf))
    const offsets = options.slice(allStart + every.length)
    expect(offsets).toHaveLength(27)
    expect(offsets[0]).toBe('UTC−12')
    expect(offsets[12]).toBe('UTC')
    expect(offsets[15]).toBe('UTC+3')
    expect(offsets[26]).toBe('UTC+14')
    expect(options).toContain('Tbilisi (UTC+4)')
    expect(zoneCounts).toHaveBeenCalledWith(5)
  })

  it('TXN-10.12 reads the zones used most once, when the list first opens, and does without them', async () => {
    mountPicker()
    expect(zoneCounts).not.toHaveBeenCalled()
    await openList()
    await openList() // closes
    await openList()
    expect(zoneCounts).toHaveBeenCalledTimes(1)
    wrapper!.unmount()
    document.body.innerHTML = ''

    zoneCounts.mockRejectedValue(new Error('no database'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mountPicker({ modelValue: 'Asia/Tokyo' })
    await openList()
    expect(optionTexts()).toContain('Tokyo (UTC+9)')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('TXN-10.12 the search matches a city, a region or an offset', async () => {
    mountPicker()
    await openList()
    await search('tbil')
    expect(optionTexts()).toContain('Tbilisi (UTC+4)')
    expect(optionTexts()).not.toContain('Tokyo (UTC+9)')
    await search('Asia')
    expect(optionTexts()).toContain('Tokyo (UTC+9)')
    expect(optionTexts()).not.toContain('Lisbon (UTC)')
    await search('+3')
    expect(optionTexts()).toContain('UTC+3')
    expect(optionTexts()).toContain('Moscow (UTC+3)')
    expect(optionTexts()).not.toContain('UTC+13')
    await search('UTC+3')
    expect(optionTexts()).toContain('UTC+3')
    // A hyphen for the minus, as a keyboard types it.
    await search('-3')
    expect(optionTexts()).toContain('UTC−3')
    expect(optionTexts()).toContain('Sao Paulo (UTC−3)')
    expect(optionTexts()).not.toContain('UTC+3')
  })

  it('TXN-10.12 TXN-10.14 a pick emits the zone: "UTC+3" is Etc/GMT-3, and the value shown counts too', async () => {
    const w = mountPicker()
    await openList()
    await pickOption('UTC+3')
    expect(w.emitted('update:modelValue')).toEqual([['Etc/GMT-3']])
    // Tbilisi is the value; picked again, it is still a pick (Settings stores it).
    await openList()
    await pickOption('Tbilisi (UTC+4)')
    const last = () => w.emitted('update:modelValue')!.slice(-1)[0]
    expect(last()).toEqual(['Asia/Tbilisi'])
    await openList()
    await pickOption(optionTexts()[0]!)
    expect(last()).toEqual([deviceZone()])
  })

  it("TXN-10.14 UTC−12, UTC+14 and a half-hour zone: the true sign in the list and closed, IANA's inverted one stored", async () => {
    const w = mountPicker()
    await openList()
    await pickOption('UTC−12')
    await openList()
    await pickOption('UTC+14')
    expect(w.emitted('update:modelValue')).toEqual([['Etc/GMT+12'], ['Etc/GMT-14']])
    await openList()
    expect(optionTexts().some((o) => /GMT/.test(o))).toBe(false)
    // A half-hour place is named with its half hour; the whole-hour list has none.
    const india = intl.supportedValuesOf!('timeZone').find((z) => /Calcutta|Kolkata/.test(z))!
    expect(optionTexts()).toContain(labelOf(india))
    expect(labelOf(india)).toMatch(/\(UTC\+5:30\)$/)
    expect(optionTexts().filter((o) => /^UTC[−+]\d+:30$/.test(o))).toEqual([])
    const shown = () => (document.querySelector('[data-zone-shown]')!.textContent ?? '').trim()
    await w.setProps({ modelValue: 'Etc/GMT+12' })
    expect(shown()).toBe('UTC−12 time')
    await w.setProps({ modelValue: 'Etc/GMT-14' })
    expect(shown()).toBe('UTC+14 time')
    await w.setProps({ modelValue: india })
    expect(shown()).toBe(`${zoneName(india)} time (UTC+5:30)`)
  })

  it('TXN-10.13 a derived value is faint with its source on hover; a typed one is not', async () => {
    mountPicker({ derived: true, source: "This device's zone" })
    const shown = () => document.querySelector('[data-zone-shown]')!
    expect(shown().classList.contains(DERIVED_CLASS)).toBe(true)
    expect(shown().closest('[title]')?.getAttribute('title')).toBe("This device's zone")
    wrapper!.unmount()
    document.body.innerHTML = ''
    mountPicker({ derived: false })
    expect(shown().classList.contains(DERIVED_CLASS)).toBe(false)
    expect(shown().closest('[title]')).toBeNull()
  })

  it('TXN-10.14 TZ-03.1 closed, it names the zone with the offset of its moment: "UTC+3 time" for Etc/GMT-3', async () => {
    mountPicker({ modelValue: 'Etc/GMT-3' })
    const shown = () => (document.querySelector('[data-zone-shown]')!.textContent ?? '').trim()
    expect(shown()).toBe('UTC+3 time')
    await wrapper!.setProps({ modelValue: 'Asia/Tbilisi' })
    expect(shown()).toBe('Tbilisi time (UTC+4)')
    // A row's own moment: Lisbon in summer, then in winter.
    await wrapper!.setProps({
      modelValue: 'Europe/Lisbon',
      moment: localMoment('2026-10-25T01:30:00.000+01:00', 'Europe/Lisbon'),
    })
    expect(shown()).toBe('Lisbon time (UTC+1)')
    await wrapper!.setProps({
      moment: localMoment('2026-10-26T12:00:00.000+00:00', 'Europe/Lisbon'),
    })
    expect(shown()).toBe('Lisbon time (UTC)')
    // A moment of another zone (the value just picked): the offset now.
    await wrapper!.setProps({ modelValue: 'Asia/Tokyo' })
    expect(shown()).toBe('Tokyo time (UTC+9)')
  })

  it("TXN-10.12 without Intl's zone list it still offers the device's zone, the frequent zones and the offsets", async () => {
    const saved = intl.supportedValuesOf
    intl.supportedValuesOf = undefined
    try {
      mountPicker({ also: ['Asia/Yerevan'] })
      await openList()
      expect(groupTexts()).toEqual(['This device', 'Frequent', 'UTC offsets'])
      expect(optionTexts()).toContain('Yerevan (UTC+4)')
      expect(optionTexts()).toContain('Tbilisi (UTC+4)')
      expect(optionTexts()).toContain('UTC+14')
    } finally {
      intl.supportedValuesOf = saved
    }
  })

  it('APP-08.5 TXN-10.12 Escape on the closed picker closes its dialog; with its list open, the list closes first', async () => {
    const stopEscape = installSelectEscape()
    const stubs = config.global.stubs
    config.global.stubs = { ...stubs, transition: false } // a Dialog listens for Escape once it has entered
    const closed = vi.fn()
    try {
      const Host = defineComponent({
        setup() {
          const zone = ref('Asia/Tbilisi')
          return () =>
            h(
              Dialog,
              { visible: true, modal: true, header: 'Edit', 'onUpdate:visible': closed },
              () =>
                h(ZonePicker, {
                  modelValue: zone.value,
                  label: 'Time zone',
                  inputId: 'zone',
                  'onUpdate:modelValue': (z: string) => (zone.value = z),
                }),
            )
        },
      })
      wrapper = mount(Host, {
        attachTo: document.body,
        global: { plugins: [pinia, [PrimeVue, { theme: { preset: Aura } }]] },
      })
      await settle()
      const escapeOn = (el: Element) =>
        el.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Escape',
            code: 'Escape',
            bubbles: true,
            cancelable: true,
          }),
        )

      await openList()
      expect(combobox().getAttribute('aria-expanded')).toBe('true')
      // The list's own search field has the focus: Escape there closes the list only.
      escapeOn(overlay()!.querySelector('input')!)
      await settle()
      expect(combobox().getAttribute('aria-expanded')).toBe('false')
      expect(closed).not.toHaveBeenCalled()

      escapeOn(combobox())
      await settle()
      expect(closed).toHaveBeenCalledWith(false)
    } finally {
      config.global.stubs = stubs
      stopEscape()
    }
  })
})
