import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useSettingsOptions } from '../useSettingsOptions'
import { useLayoutStore } from '@/stores/layout'
import { setDateTimeDisplay } from '@/format/date'
import { todayLocal } from '@/money/dates'

const writeMode = { value: 'ok' as 'ok' | 'fail' }
vi.mock('@/db/init', () => ({
  getSettingsRepository: () => ({
    get: async () => null,
    set: async () => {
      if (writeMode.value === 'fail') throw new Error('disk full')
    },
  }),
}))

const appliedPresets: unknown[] = []
vi.mock('@primeuix/themes', () => ({
  usePreset: (preset: unknown) => appliedPresets.push(preset),
}))

/** Lets the store's rejected save settle and the composable's catch run. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('useSettingsOptions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    writeMode.value = 'ok'
    appliedPresets.length = 0
  })

  afterEach(() => setDateTimeDisplay({ time: 'system', date: 'system' }))

  it('offers the three bound styles with a €10 example each', async () => {
    const options = useSettingsOptions()
    expect(options.boundStyleOptions.value.map((o) => o.name.split(' \u2014 ')[0])).toEqual([
      '≥ −10.00€',
      '≤ −10.00€',
      '−≥10.00€',
    ])
    expect(options.boundStyleOptions.value.map((o) => o.value)).toEqual([
      'at-least',
      'value',
      'after-sign',
    ])
    expect(options.selectedBoundStyle.value.value).toBe('at-least')
    options.selectedBoundStyle.value = options.boundStyleOptions.value[2]!
    await settle()
    expect(options.layoutStore.boundStyle).toBe('after-sign')
    expect(options.boundStyleError.value).toBeNull()

    writeMode.value = 'fail'
    options.selectedBoundStyle.value = options.boundStyleOptions.value[1]!
    await settle()
    expect(options.layoutStore.boundStyle).toBe('after-sign')
    expect(options.boundStyleError.value).toContain('disk full')
  })

  it('offers whether balances count the rows after today, saying what each choice does', async () => {
    const options = useSettingsOptions()
    expect(options.balanceRowsOptions).toEqual([
      { name: 'Up to today — rows dated after today are not counted yet', value: 'up-to-today' },
      {
        name: 'Including later rows — rows dated after today count too',
        value: 'including-later',
      },
    ])
    expect(options.selectedBalanceRows.value.value).toBe('up-to-today')
    options.selectedBalanceRows.value = options.balanceRowsOptions[1]!
    expect(options.layoutStore.balanceRows).toBe('including-later')
    await settle()
    expect(options.balanceRowsError.value).toBeNull()

    writeMode.value = 'fail'
    options.selectedBalanceRows.value = options.balanceRowsOptions[0]!
    await settle()
    expect(options.selectedBalanceRows.value.value).toBe('including-later')
    expect(options.balanceRowsError.value).toContain('disk full')
    expect(options.saveError.value).toBeNull()
  })

  it('Amount keyboard saves on this device and says when it could not', async () => {
    const options = useSettingsOptions()
    expect(options.amountKeyboardOptions).toEqual([
      { name: 'Number pad', value: 'number-pad' },
      { name: 'Full keyboard', value: 'full' },
    ])
    expect(options.selectedAmountKeyboard.value.value).toBe('number-pad')
    options.selectedAmountKeyboard.value = options.amountKeyboardOptions[1]!
    expect(options.layoutStore.amountKeyboard).toBe('full')
    await settle()
    expect(options.amountKeyboardError.value).toBeNull()

    writeMode.value = 'fail'
    options.selectedAmountKeyboard.value = options.amountKeyboardOptions[0]!
    await settle()
    expect(options.selectedAmountKeyboard.value.value).toBe('full')
    expect(options.amountKeyboardError.value).toContain('disk full')
    expect(options.saveError.value).toBeNull()
  })

  it('offers which rows group with their neighbours, with a description', async () => {
    const options = useSettingsOptions()
    expect(options.groupNeighboursOptions).toEqual([
      { name: 'Always', value: 'always' },
      { name: 'Compact rows only', value: 'compact' },
      { name: 'Full rows only', value: 'full' },
      { name: 'Never', value: 'never' },
    ])
    expect(options.groupNeighboursHint).toContain('same category and tags')
    expect(options.groupNeighboursHint).toContain('thin line')
    expect(options.selectedGroupNeighbours.value.value).toBe('compact')
    options.selectedGroupNeighbours.value = options.groupNeighboursOptions[0]!
    expect(options.layoutStore.groupNeighbours).toBe('always')
    await settle()
    expect(options.groupNeighboursError.value).toBeNull()

    writeMode.value = 'fail'
    options.selectedGroupNeighbours.value = options.groupNeighboursOptions[3]!
    await settle()
    expect(options.selectedGroupNeighbours.value.value).toBe('always')
    expect(options.groupNeighboursError.value).toContain('disk full')
    expect(options.saveError.value).toBeNull()
  })

  it('offers the time and date formats with an example each', async () => {
    const options = useSettingsOptions()
    const today = todayLocal()
    const iso = options.dateFormatOptions.value.find((o) => o.value === 'iso')!
    expect(iso.name).toBe(`ISO 8601 \u2014 ${today}`)
    expect(options.dateFormatOptions.value.map((o) => o.value)).toEqual([
      'system',
      'iso',
      'day-first',
      'month-first',
    ])
    expect(options.dateFormatOptions.value.find((o) => o.value === 'month-first')!.name).toMatch(
      /^Month first \u2014 [A-Z][a-z]{2} \d{1,2}, \d{4}$/,
    )
    const twelve = options.timeFormatOptions.value.find((o) => o.value === '12h')!
    expect(twelve.name).toMatch(/^12-hour \u2014 05:45\sPM$/)
    expect(options.timeFormatOptions.value.find((o) => o.value === '24h')!.name).toBe(
      '24-hour \u2014 17:45',
    )

    options.selectedDateFormat.value = iso
    options.selectedTimeFormat.value = twelve
    expect(useLayoutStore().dateFormat).toBe('iso')
    expect(useLayoutStore().timeFormat).toBe('12h')
    await settle()
    expect(options.selectedDateFormat.value.value).toBe('iso')
  })

  it('selects reflect the store, including changes made elsewhere', async () => {
    const options = useSettingsOptions()
    await useLayoutStore().setNavPosition('left')
    expect(options.selectedNavPosition.value.value).toBe('left')
  })

  it('choosing an option updates the store immediately', () => {
    const options = useSettingsOptions()
    options.selectedCollapseMode.value = options.collapseModeOptions[0]!
    expect(useLayoutStore().collapseMode).toBe('always-collapsed')
  })

  it('reverts the choice and shows an error when saving fails', async () => {
    writeMode.value = 'fail'
    const options = useSettingsOptions()
    options.selectedNavPosition.value = options.navPositionOptions.find((o) => o.value === 'top')!
    await settle()
    expect(options.selectedNavPosition.value.value).toBe('auto')
    expect(options.saveError.value).toMatch(/disk full/)
  })

  it('re-applies the previous theme preset when saving the new one fails', async () => {
    writeMode.value = 'fail'
    const options = useSettingsOptions()
    const aura = options.themePresetOptions.find((p) => p.name === 'Aura')!
    const lara = options.themePresetOptions.find((p) => p.name === 'Lara')!
    options.selectedPreset.value = lara
    await settle()
    expect(appliedPresets).toEqual([lara.preset, aura.preset])
    expect(options.selectedPreset.value.name).toBe('Aura')
  })

  it('clears a previous error after a successful save', async () => {
    writeMode.value = 'fail'
    const options = useSettingsOptions()
    await options.onDarkModeChange(true)
    expect(options.saveError.value).not.toBeNull()
    writeMode.value = 'ok'
    await options.onDarkModeChange(true)
    expect(options.saveError.value).toBeNull()
  })

  it('hides amounts at once, and reports a failed save under its own toggle', async () => {
    const options = useSettingsOptions()
    await options.onHideAmountsChange(true)
    expect(useLayoutStore().hideAmounts).toBe(true)
    expect(options.hideAmountsError.value).toBeNull()

    writeMode.value = 'fail'
    await options.onHideAmountsChange(false)
    expect(useLayoutStore().hideAmounts).toBe(true) // changed back
    expect(options.hideAmountsError.value).toMatch(/disk full/)
    expect(options.saveError.value).toBeNull()
  })
})
