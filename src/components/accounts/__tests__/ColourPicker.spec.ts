import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import type { Database } from '@/db/Database'
import { LooksRepository } from '@/db/repositories/LooksRepository'
import { COLOUR_PRESETS } from '@/format/colours'
import { newMigratedDb } from '@/sync/__tests__/helpers'
import { settle } from '@/components/tags/__tests__/dom'
import ColourPicker from '../ColourPicker.vue'

let looks: LooksRepository
vi.mock('@/db/init', () => ({ getLooksRepository: () => looks }))

const T0 = '2026-11-01T10:00:00.000Z'

describe('ColourPicker', () => {
  let db: Database
  let wrapper: VueWrapper | null = null
  let next = 0
  const colour = ref('#3b82f6')

  beforeEach(async () => {
    db = await newMigratedDb()
    looks = new LooksRepository(db)
    next = 0
  })
  afterEach(async () => {
    wrapper?.unmount()
    wrapper = null
    await db.close()
  })

  async function tag(name: string, own: string | null) {
    await db.run(
      `INSERT INTO tags (id, kind, name, moved_at_utc, colour, created_at_utc, updated_at_utc)
       VALUES (?, 'category', ?, ?, ?, ?, ?)`,
      [`tag${String(next++).padStart(9, '0')}`, name, T0, own, T0, T0],
    )
  }

  async function open(start: string) {
    colour.value = start
    const Host = defineComponent(
      () => () =>
        h(ColourPicker, {
          modelValue: colour.value,
          'onUpdate:modelValue': (next: string) => (colour.value = next),
        }),
    )
    wrapper = mount(Host, { attachTo: document.body })
    await settle()
  }

  const root = () => wrapper!.element as HTMLElement
  /** Every swatch in its order: a button's colour, or `custom` for the custom one. */
  const swatches = () =>
    [...root().querySelectorAll<HTMLElement>('button, label')].map((el) =>
      el.tagName === 'LABEL' ? 'custom' : el.style.backgroundColor,
    )
  const swatch = (label: string) =>
    root().querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!
  const custom = () => root().querySelector<HTMLLabelElement>('label')!

  it('TAGS-04.13 offers the colours in use after the presets, most used first, and picks one', async () => {
    await tag('Revolut', '#7b2ff7')
    await tag('Food', '#0a0b0c')
    await tag('Fun', '#0a0b0c')
    await tag('Blue one', COLOUR_PRESETS[0]) // a preset in use is not repeated
    await open(COLOUR_PRESETS[1])

    expect(swatches()).toEqual([
      ...COLOUR_PRESETS.map((c) => hexToRgb(c)),
      hexToRgb('#0a0b0c'),
      hexToRgb('#7b2ff7'),
      'custom',
    ])
    const revolut = swatch('Colour #7b2ff7, used by Revolut')
    expect(revolut.title).toBe('#7b2ff7, used by Revolut')
    expect(swatch('Colour #0a0b0c, used by Food and Fun')).not.toBeNull()

    revolut.click()
    await settle()
    expect(colour.value).toBe('#7b2ff7')
    expect(revolut.getAttribute('aria-pressed')).toBe('true')
    // Selected on its own swatch: the custom one stays empty.
    expect(custom().style.backgroundColor).toBe('')
  })

  it('TAGS-04.13 a colour in use opens selected on its swatch, not as the custom colour', async () => {
    await tag('Revolut', '#7B2FF7')
    await open('#7b2ff7')
    expect(swatch('Colour #7b2ff7, used by Revolut').getAttribute('aria-pressed')).toBe('true')
    expect(custom().style.backgroundColor).toBe('')
  })

  it('TAGS-04.13 names at most three users, then how many more', async () => {
    for (const name of ['A', 'B', 'C', 'D', 'E']) await tag(name, '#0a0b0c')
    await open(COLOUR_PRESETS[0])
    expect(swatch('Colour #0a0b0c, used by A, B, C and 2 more')).not.toBeNull()
  })

  it('TAGS-04.13 shows the presets alone when the colours in use cannot be read', async () => {
    looks = { coloursInUse: () => Promise.reject(new Error('no database')) } as unknown as LooksRepository
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await open('#123456')
    expect(swatches()).toEqual([...COLOUR_PRESETS.map((c) => hexToRgb(c)), 'custom'])
    // The colour is not a preset: the custom swatch shows it.
    expect(custom().style.backgroundColor).toBe(hexToRgb('#123456'))
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

/** jsdom gives a style's colour back as rgb(…). */
function hexToRgb(hex: string): string {
  const n = (i: number) => parseInt(hex.slice(i, i + 2), 16)
  return `rgb(${n(1)}, ${n(3)}, ${n(5)})`
}
