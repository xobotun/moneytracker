import { ref, computed } from 'vue'
import { usePreset } from '@primeuix/themes'
import { useLayoutStore } from '@/stores/layout'
import { useMoneySettingsStore } from '@/stores/moneySettings'
import { BOUND_STYLES, boundLead, boundedParts, type BoundStyle } from '@/format/bound'
import { formatApprox } from '@/format/currency'
import {
  formatDay,
  formatShortDate,
  formatTimeOfDay,
  type DateFormat,
  type ShortDateFormat,
  type TimeFormat,
} from '@/format/date'
import { todayLocal } from '@/money/dates'
import {
  themePresets,
  type AmountKeyboard,
  type BalanceRows,
  type GroupNeighbours,
  type NavPosition,
  type CollapseMode,
  type ThemePreset,
} from '@/stores/layout-types'
import type { Preset } from '@primeuix/themes/types'

interface SelectOption<T> {
  name: string
  value: T
}

interface PresetOption {
  name: ThemePreset
  preset: Preset
}

function findOrFirst<T>(options: T[], predicate: (o: T) => boolean): T {
  return options.find(predicate) ?? options[0]!
}

export function useSettingsOptions() {
  const layoutStore = useLayoutStore()

  // Visual settings save optimistically (the store applies the new value at
  // once and reverts it if persisting fails). This shows why it reverted —
  // under the Visual settings; `hideAmountsError` under its own toggle, which
  // sits with the money settings.
  const saveError = ref<string | null>(null)
  const hideAmountsError = ref<string | null>(null)
  const boundStyleError = ref<string | null>(null)
  const balanceRowsError = ref<string | null>(null)
  const groupNeighboursError = ref<string | null>(null)
  const amountKeyboardError = ref<string | null>(null)

  async function save(action: () => Promise<void>, error = saveError): Promise<void> {
    try {
      await action()
      error.value = null
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e)
      error.value = `Could not save the setting (${reason}); it was changed back.`
    }
  }

  // The selects are computed views of the store, not copies of it: a get/set
  // `computed` reads the store on every render, so a revert (or a change made
  // elsewhere) shows up in the select automatically. Its setter is what
  // v-model calls when the user picks an option.

  // --- Theme preset ---
  const themePresetOptions: PresetOption[] = (Object.keys(themePresets) as ThemePreset[]).map(
    (name) => ({ name, preset: themePresets[name] }),
  )
  const selectedPreset = computed<PresetOption>({
    get: () => findOrFirst(themePresetOptions, (p) => p.name === layoutStore.themePreset),
    set: (option) => {
      const previous = themePresets[layoutStore.themePreset]
      usePreset(option.preset)
      void save(async () => {
        try {
          await layoutStore.setThemePreset(option.name)
        } catch (e) {
          usePreset(previous) // the store reverted its value; revert the applied theme too
          throw e
        }
      })
    },
  })

  // --- Dark mode ---
  async function onDarkModeChange(value: boolean) {
    await save(() => layoutStore.setDarkMode(value))
  }

  // --- Hide amounts ---
  async function onHideAmountsChange(value: boolean) {
    await save(() => layoutStore.setHideAmounts(value), hideAmountsError)
  }

  // --- Partly-known totals ---
  // Each label is the example of €10 spent whose total is only a lower bound, as the style writes it.
  const moneySettings = useMoneySettingsStore()
  const BOUND_MEANINGS: Record<BoundStyle, string> = {
    'at-least': 'at least this much, before the minus',
    value: 'mathematically exact, before the minus',
    'after-sign': 'after the minus',
  }
  const boundStyleOptions = computed<SelectOption<BoundStyle>[]>(() =>
    BOUND_STYLES.map((style) => {
      // A spent total relates magnitudes ('≥'); the signed amount flips it, as in the day header.
      const parts = boundedParts(-10, '≤', false, style)
      const example = `${boundLead(parts, true)}${formatApprox({ value: 10, currency: moneySettings.baseCurrency })}`
      return { name: `${example} \u2014 ${BOUND_MEANINGS[style]}`, value: style }
    }),
  )
  const selectedBoundStyle = computed<SelectOption<BoundStyle>>({
    get: () => findOrFirst(boundStyleOptions.value, (o) => o.value === layoutStore.boundStyle),
    set: (option) => void save(() => layoutStore.setBoundStyle(option.value), boundStyleError),
  })

  // --- Balances: the rows after today, or not ---
  // Each option says what it does; both apply to every balance shown as the account's balance
  // (the Accounts page, "balance now"), never to the cache, day ends or running balances.
  const balanceRowsOptions: SelectOption<BalanceRows>[] = [
    { name: 'Up to today \u2014 rows dated after today are not counted yet', value: 'up-to-today' },
    {
      name: 'Including later rows \u2014 rows dated after today count too',
      value: 'including-later',
    },
  ]
  const selectedBalanceRows = computed<SelectOption<BalanceRows>>({
    get: () => findOrFirst(balanceRowsOptions, (o) => o.value === layoutStore.balanceRows),
    set: (option) => void save(() => layoutStore.setBalanceRows(option.value), balanceRowsError),
  })

  // --- Transactions: grouping neighbouring rows ---
  const groupNeighboursOptions: SelectOption<GroupNeighbours>[] = [
    { name: 'Always', value: 'always' },
    { name: 'Compact rows only', value: 'compact' },
    { name: 'Full rows only', value: 'full' },
    { name: 'Never', value: 'never' },
  ]
  const groupNeighboursHint =
    'When rows next to each other on the same day have the same category and tags, the later ones show only their description, joined to the first by a thin line \u2014 like items on one receipt.'
  const selectedGroupNeighbours = computed<SelectOption<GroupNeighbours>>({
    get: () => findOrFirst(groupNeighboursOptions, (o) => o.value === layoutStore.groupNeighbours),
    set: (option) =>
      void save(() => layoutStore.setGroupNeighbours(option.value), groupNeighboursError),
  })

  // --- Transactions: the amount keyboard ---
  const amountKeyboardOptions: SelectOption<AmountKeyboard>[] = [
    { name: 'Number pad', value: 'number-pad' },
    { name: 'Full keyboard', value: 'full' },
  ]
  const amountKeyboardHint =
    'The keyboard a phone opens for amounts. Pick Full keyboard if the number pad has no comma or point.'
  const selectedAmountKeyboard = computed<SelectOption<AmountKeyboard>>({
    get: () => findOrFirst(amountKeyboardOptions, (o) => o.value === layoutStore.amountKeyboard),
    set: (option) =>
      void save(() => layoutStore.setAmountKeyboard(option.value), amountKeyboardError),
  })

  // --- Nav position ---
  const navPositionOptions: SelectOption<NavPosition>[] = [
    { name: 'Auto (responsive)', value: 'auto' },
    { name: 'Top', value: 'top' },
    { name: 'Bottom', value: 'bottom' },
    { name: 'Left', value: 'left' },
    { name: 'Right', value: 'right' },
  ]
  const selectedNavPosition = computed<SelectOption<NavPosition>>({
    get: () => findOrFirst(navPositionOptions, (o) => o.value === layoutStore.navPosition),
    set: (option) => void save(() => layoutStore.setNavPosition(option.value)),
  })

  // --- Collapse mode ---
  const collapseModeOptions: SelectOption<CollapseMode>[] = [
    { name: 'Always collapsed', value: 'always-collapsed' },
    { name: 'Opens on hover', value: 'opens-on-hover' },
    { name: 'Always expanded', value: 'always-expanded' },
  ]
  const selectedCollapseMode = computed<SelectOption<CollapseMode>>({
    get: () => findOrFirst(collapseModeOptions, (o) => o.value === layoutStore.collapseMode),
    set: (option) => void save(() => layoutStore.setCollapseMode(option.value)),
  })

  // --- Time and date formats ---
  // Each label carries its example: dates as today's, times at a fixed 17:45 (so 24- and 12-hour
  // differ at any hour). Computed, so the 'System' examples follow nothing but the locale.
  const timeFormatOptions = computed<SelectOption<TimeFormat>[]>(() => {
    const example = (time: TimeFormat) =>
      formatTimeOfDay('2026-01-01T17:45:00', undefined, { ...display(), time })
    return [
      { name: `System \u2014 ${example('system')}`, value: 'system' },
      { name: `24-hour \u2014 ${example('24h')}`, value: '24h' },
      { name: `12-hour \u2014 ${example('12h')}`, value: '12h' },
    ]
  })
  const dateFormatOptions = computed<SelectOption<DateFormat>[]>(() => {
    const example = (date: DateFormat) => formatDay(todayLocal(), undefined, { ...display(), date })
    return [
      { name: `System \u2014 ${example('system')}`, value: 'system' },
      { name: `ISO 8601 \u2014 ${example('iso')}`, value: 'iso' },
      { name: `Day first \u2014 ${example('day-first')}`, value: 'day-first' },
      { name: `Month first \u2014 ${example('month-first')}`, value: 'month-first' },
    ]
  })
  const shortDateFormatOptions = computed<SelectOption<ShortDateFormat>[]>(() => {
    const today = todayLocal()
    const example = (short: ShortDateFormat) =>
      formatShortDate(today, today, undefined, { ...display(), short })
    return [
      { name: `Like the date format \u2014 ${example('like-full')}`, value: 'like-full' },
      { name: `System \u2014 ${example('system')}`, value: 'system' },
      { name: `Day first \u2014 ${example('day-first')}`, value: 'day-first' },
      { name: `Month first \u2014 ${example('month-first')}`, value: 'month-first' },
    ]
  })
  function display() {
    return {
      time: layoutStore.timeFormat,
      date: layoutStore.dateFormat,
      short: layoutStore.shortDateFormat,
    }
  }
  const selectedTimeFormat = computed<SelectOption<TimeFormat>>({
    get: () => findOrFirst(timeFormatOptions.value, (o) => o.value === layoutStore.timeFormat),
    set: (option) => void save(() => layoutStore.setTimeFormat(option.value)),
  })
  const selectedDateFormat = computed<SelectOption<DateFormat>>({
    get: () => findOrFirst(dateFormatOptions.value, (o) => o.value === layoutStore.dateFormat),
    set: (option) => void save(() => layoutStore.setDateFormat(option.value)),
  })
  const selectedShortDateFormat = computed<SelectOption<ShortDateFormat>>({
    get: () =>
      findOrFirst(shortDateFormatOptions.value, (o) => o.value === layoutStore.shortDateFormat),
    set: (option) => void save(() => layoutStore.setShortDateFormat(option.value)),
  })

  const showCollapseMode = computed(() => {
    const pos = layoutStore.navPosition
    return pos === 'left' || pos === 'right' || pos === 'auto'
  })

  return {
    layoutStore,
    saveError,
    themePresetOptions,
    selectedPreset,
    onDarkModeChange,
    hideAmountsError,
    onHideAmountsChange,
    boundStyleError,
    boundStyleOptions,
    selectedBoundStyle,
    balanceRowsError,
    balanceRowsOptions,
    selectedBalanceRows,
    groupNeighboursError,
    groupNeighboursOptions,
    groupNeighboursHint,
    selectedGroupNeighbours,
    amountKeyboardError,
    amountKeyboardOptions,
    amountKeyboardHint,
    selectedAmountKeyboard,
    navPositionOptions,
    selectedNavPosition,
    collapseModeOptions,
    selectedCollapseMode,
    showCollapseMode,
    timeFormatOptions,
    selectedTimeFormat,
    dateFormatOptions,
    selectedDateFormat,
    shortDateFormatOptions,
    selectedShortDateFormat,
  }
}
