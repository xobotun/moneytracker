import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useLayoutStore } from '../layout'
import type { ShortId } from '@/db/shortId'
import { formatDay, formatShortDate, setDateTimeDisplay } from '@/format/date'

// Mock the db/init module — SettingsKey objects have a .key string property
const mockStore = new Map<string, unknown>()
// Controls the mocked repository's writes: "ok" stores, "fail" rejects, "hang" never settles.
const writeMode = { value: 'ok' as 'ok' | 'fail' | 'hang' }
vi.mock('@/db/init', () => ({
  getSettingsRepository: () => ({
    get: async (key: { key: string }) => mockStore.get(key.key) ?? null,
    set: async (key: { key: string }, value: unknown) => {
      if (writeMode.value === 'fail') throw new Error('disk full')
      if (writeMode.value === 'hang') return new Promise<void>(() => {})
      mockStore.set(key.key, value)
    },
    getAll: async () => Object.fromEntries(mockStore),
    delete: async (key: { key: string }) => {
      mockStore.delete(key.key)
    },
  }),
}))

/** Hydrates a store whose repository holds invalid values, and asserts that each named key was reported once and nothing else. */
async function hydrateReporting(store: { hydrate(): Promise<void> }, keys: string[]) {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await store.hydrate()
    expect(warn.mock.calls.map((call) => call[0])).toEqual(
      keys.map((key) => `Ignoring invalid stored setting ${key}:`),
    )
  } finally {
    warn.mockRestore()
  }
}

describe('useLayoutStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mockStore.clear()
    writeMode.value = 'ok'
    document.documentElement.classList.remove('dark')
  })

  afterEach(() => setDateTimeDisplay({ time: 'system', date: 'system' }))

  it('keeps the time and date formats on this device and applies them', async () => {
    const store = useLayoutStore()
    expect(store.timeFormat).toBe('system')
    expect(store.dateFormat).toBe('system')

    mockStore.set('layout.timeFormat', '24h')
    mockStore.set('layout.dateFormat', 'iso')
    await store.hydrate()
    expect(store.timeFormat).toBe('24h')
    expect(store.dateFormat).toBe('iso')
    expect(formatShortDate('2026-11-01', '2026-10-28', 'en-GB')).toBe('2026-11-01')

    setActivePinia(createPinia())
    const other = useLayoutStore()
    mockStore.set('layout.timeFormat', 'weird')
    mockStore.set('layout.dateFormat', 7)
    await hydrateReporting(other, ['layout.timeFormat', 'layout.dateFormat'])
    expect(other.timeFormat).toBe('system')
    expect(other.dateFormat).toBe('system')
    expect(formatDay('2026-10-30', 'en-GB')).toBe('30 Oct 2026')
    vi.restoreAllMocks()

    await other.setDateFormat('iso')
    expect(mockStore.get('layout.dateFormat')).toBe('iso')
    expect(formatDay('2026-10-30', 'en-GB')).toBe('2026-10-30')
    await other.setTimeFormat('12h')
    expect(mockStore.get('layout.timeFormat')).toBe('12h')

    writeMode.value = 'fail'
    await expect(other.setDateFormat('month-first')).rejects.toThrow('disk full')
    expect(other.dateFormat).toBe('iso')
    expect(formatDay('2026-10-30', 'en-GB')).toBe('2026-10-30')
    await expect(other.setTimeFormat('24h')).rejects.toThrow('disk full')
    expect(other.timeFormat).toBe('12h')
  })

  it('keeps the format of dates without a year on this device and applies it', async () => {
    const store = useLayoutStore()
    expect(store.shortDateFormat).toBe('like-full')
    await store.setDateFormat('iso')

    await store.setShortDateFormat('day-first')
    expect(mockStore.get('layout.shortDateFormat')).toBe('day-first')
    expect(formatShortDate('2026-11-12', '2026-11-18', 'en-GB')).toBe('12 Nov')

    setActivePinia(createPinia())
    const other = useLayoutStore()
    mockStore.set('layout.shortDateFormat', 'weird')
    await hydrateReporting(other, ['layout.shortDateFormat'])
    expect(other.shortDateFormat).toBe('like-full')

    mockStore.set('layout.shortDateFormat', 'month-first')
    await other.hydrate()
    expect(other.shortDateFormat).toBe('month-first')
    expect(formatShortDate('2026-11-12', '2026-11-18', 'en-GB')).toBe('Nov 12')

    writeMode.value = 'fail'
    await expect(other.setShortDateFormat('day-first')).rejects.toThrow('disk full')
    expect(other.shortDateFormat).toBe('month-first')
  })

  it('keeps the bound style on this device', async () => {
    const store = useLayoutStore()
    expect(store.boundStyle).toBe('at-least')

    mockStore.set('layout.boundStyle', 'after-sign')
    await store.hydrate()
    expect(store.boundStyle).toBe('after-sign')

    setActivePinia(createPinia())
    const other = useLayoutStore()
    mockStore.set('layout.boundStyle', 'sideways')
    await hydrateReporting(other, ['layout.boundStyle'])
    expect(other.boundStyle).toBe('at-least')

    await other.setBoundStyle('value')
    expect(mockStore.get('layout.boundStyle')).toBe('value')

    writeMode.value = 'fail'
    await expect(other.setBoundStyle('after-sign')).rejects.toThrow('disk full')
    expect(other.boundStyle).toBe('value')
  })

  it('keeps on this device whether balances count the rows after today', async () => {
    const store = useLayoutStore()
    expect(store.balanceRows).toBe('up-to-today')

    mockStore.set('layout.balanceRows', 'including-later')
    await store.hydrate()
    expect(store.balanceRows).toBe('including-later')

    setActivePinia(createPinia())
    const other = useLayoutStore()
    mockStore.set('layout.balanceRows', 'tomorrow')
    await hydrateReporting(other, ['layout.balanceRows'])
    expect(other.balanceRows).toBe('up-to-today')

    writeMode.value = 'hang'
    void other.setBalanceRows('including-later')
    expect(other.balanceRows).toBe('including-later') // shown before the save settles
    writeMode.value = 'ok'
    await other.setBalanceRows('including-later')
    expect(mockStore.get('layout.balanceRows')).toBe('including-later')

    writeMode.value = 'fail'
    await expect(other.setBalanceRows('up-to-today')).rejects.toThrow('disk full')
    expect(other.balanceRows).toBe('including-later')
  })

  it('hydrates, validates and persists the transaction prefs', async () => {
    const store = useLayoutStore()
    expect(store.amountKeyboard).toBe('number-pad')
    expect(store.lastAccounts).toEqual({ from: null, to: null })
    expect(store.onJourney).toBe(false)
    expect(store.offeredJourneys).toEqual([])

    mockStore.set('transactions.amountKeyboard', 'full')
    mockStore.set('transactions.lastAccounts', { from: 'aaaaaaaaaaaa', to: null })
    mockStore.set('transactions.onJourney', true)
    mockStore.set('transactions.offeredJourneys', ['bbbbbbbbbbbb', 'cccccccccccc'])
    await store.hydrate()
    expect(store.amountKeyboard).toBe('full')
    expect(store.lastAccounts).toEqual({ from: 'aaaaaaaaaaaa', to: null })
    expect(store.onJourney).toBe(true)
    expect(store.offeredJourneys).toEqual(['bbbbbbbbbbbb', 'cccccccccccc'])

    for (const bad of [
      { from: 3 },
      { from: 'x' },
      { from: null, to: null, extra: null },
      { from: 'aaaaaaaaaaaa', to: 'short' },
      'x',
    ]) {
      setActivePinia(createPinia())
      const other = useLayoutStore()
      mockStore.set('transactions.lastAccounts', bad)
      mockStore.set('transactions.offeredJourneys', 'x')
      mockStore.set('transactions.amountKeyboard', 'qwerty')
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await other.hydrate()
      expect(warn).toHaveBeenCalledTimes(3)
      warn.mockRestore()
      expect(other.lastAccounts).toEqual({ from: null, to: null })
      expect(other.offeredJourneys).toEqual([])
      expect(other.amountKeyboard).toBe('number-pad')
    }
    mockStore.set('transactions.offeredJourneys', ['bbbbbbbbbbbb', 7])
    setActivePinia(createPinia())
    const third = useLayoutStore()
    // The earlier bad values are still in the repository; the new one is the third.
    await hydrateReporting(third, [
      'transactions.amountKeyboard',
      'transactions.lastAccounts',
      'transactions.offeredJourneys',
    ])
    expect(third.offeredJourneys).toEqual([])

    await third.setAmountKeyboard('full')
    await third.setOnJourney(true)
    expect(mockStore.get('transactions.amountKeyboard')).toBe('full')
    expect(mockStore.get('transactions.onJourney')).toBe(true)

    writeMode.value = 'fail'
    await expect(third.setAmountKeyboard('number-pad')).rejects.toThrow('disk full')
    expect(third.amountKeyboard).toBe('full')
  })

  it('keeps the budget gauge looks and thresholds on this device', async () => {
    const store = useLayoutStore()
    expect(store.budgetListGauge).toBe('bar')
    expect(store.budgetPageGauge).toBe('dial')
    expect(store.budgetThresholds).toEqual([0.8, 1])

    mockStore.set('budgets.listGauge', 'dial')
    mockStore.set('budgets.pageGauge', 'bar')
    mockStore.set('budgets.thresholds', [0.5, 0.9, 1.2])
    await store.hydrate()
    expect(store.budgetListGauge).toBe('dial')
    expect(store.budgetPageGauge).toBe('bar')
    expect(store.budgetThresholds).toEqual([0.5, 0.9, 1.2])

    for (const bad of [
      [1, 0.8],
      [],
      [0.8, 0.8],
      [0, 1],
      [0.8, 11],
      [0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
      ['0.8'],
      [NaN],
      0.8,
    ]) {
      setActivePinia(createPinia())
      const other = useLayoutStore()
      mockStore.set('budgets.listGauge', 'pie')
      mockStore.set('budgets.thresholds', bad)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await other.hydrate()
      expect(warn).toHaveBeenCalledTimes(2)
      warn.mockRestore()
      expect(other.budgetListGauge).toBe('bar')
      expect(other.budgetThresholds, JSON.stringify(bad)).toEqual([0.8, 1])
    }

    setActivePinia(createPinia())
    const third = useLayoutStore()
    await third.setBudgetListGauge('dial')
    await third.setBudgetPageGauge('bar')
    await third.setBudgetThresholds([0.5, 0.9])
    expect(mockStore.get('budgets.listGauge')).toBe('dial')
    expect(mockStore.get('budgets.pageGauge')).toBe('bar')
    expect(mockStore.get('budgets.thresholds')).toEqual([0.5, 0.9])

    writeMode.value = 'hang'
    void third.setBudgetThresholds([0.7, 1])
    expect(third.budgetThresholds).toEqual([0.7, 1]) // shown before the save settles
    writeMode.value = 'fail'
    await expect(third.setBudgetThresholds([0.6, 1])).rejects.toThrow('disk full')
    expect(third.budgetThresholds).toEqual([0.7, 1])
    await expect(third.setBudgetListGauge('bar')).rejects.toThrow('disk full')
    expect(third.budgetListGauge).toBe('dial')
    await expect(third.setBudgetPageGauge('dial')).rejects.toThrow('disk full')
    expect(third.budgetPageGauge).toBe('bar')
  })

  it("keeps the Budgets page's view on this device", async () => {
    const store = useLayoutStore()
    expect(store.budgetsPageView).toBe('list')

    mockStore.set('budgets.pageView', 'dials')
    await store.hydrate()
    expect(store.budgetsPageView).toBe('dials')

    mockStore.set('budgets.pageView', 'calendar')
    await store.hydrate()
    expect(store.budgetsPageView).toBe('calendar')

    setActivePinia(createPinia())
    const other = useLayoutStore()
    mockStore.set('budgets.pageView', 'table')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await other.hydrate()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    expect(other.budgetsPageView).toBe('list')

    mockStore.clear()
    await other.setBudgetsPageView('dials')
    expect(mockStore.get('budgets.pageView')).toBe('dials')

    writeMode.value = 'fail'
    await expect(other.setBudgetsPageView('list')).rejects.toThrow('disk full')
    expect(other.budgetsPageView).toBe('dials')
  })

  it('rememberAccounts keeps the other side', async () => {
    const store = useLayoutStore()
    await store.rememberAccounts({ from: 'aaaaaaaaaaaa' as ShortId })
    await store.rememberAccounts({ to: 'bbbbbbbbbbbb' as ShortId })
    expect(store.lastAccounts).toEqual({ from: 'aaaaaaaaaaaa', to: 'bbbbbbbbbbbb' })
    expect(mockStore.get('transactions.lastAccounts')).toEqual({
      from: 'aaaaaaaaaaaa',
      to: 'bbbbbbbbbbbb',
    })
  })

  it('markJourneyOffered adds once', async () => {
    const store = useLayoutStore()
    await store.markJourneyOffered('bbbbbbbbbbbb' as ShortId)
    await store.markJourneyOffered('bbbbbbbbbbbb' as ShortId)
    await store.markJourneyOffered('cccccccccccc' as ShortId)
    expect(store.offeredJourneys).toEqual(['bbbbbbbbbbbb', 'cccccccccccc'])
    expect(mockStore.get('transactions.offeredJourneys')).toEqual(['bbbbbbbbbbbb', 'cccccccccccc'])
  })

  it('keeps on this device which rows group with their neighbours', async () => {
    const store = useLayoutStore()
    expect(store.groupNeighbours).toBe('compact')

    mockStore.set('layout.groupNeighbours', 'always')
    await store.hydrate()
    expect(store.groupNeighbours).toBe('always')

    setActivePinia(createPinia())
    const other = useLayoutStore()
    mockStore.set('layout.groupNeighbours', 'sometimes')
    await hydrateReporting(other, ['layout.groupNeighbours'])
    expect(other.groupNeighbours).toBe('compact')

    writeMode.value = 'hang'
    void other.setGroupNeighbours('never')
    expect(other.groupNeighbours).toBe('never') // shown before the save settles
    writeMode.value = 'ok'
    await other.setGroupNeighbours('full')
    expect(mockStore.get('layout.groupNeighbours')).toBe('full')

    writeMode.value = 'fail'
    await expect(other.setGroupNeighbours('always')).rejects.toThrow('disk full')
    expect(other.groupNeighbours).toBe('full')
  })

  it('has correct defaults', () => {
    const store = useLayoutStore()
    expect(store.navPosition).toBe('auto')
    expect(store.collapseMode).toBe('opens-on-hover')
    expect(store.isTemporarilyToggled).toBe(false)
  })

  it('resolves effective position for desktop', () => {
    const store = useLayoutStore()
    store.navPosition = 'auto'
    expect(store.effectivePosition(1024)).toBe('left')
  })

  it('resolves effective position for mobile', () => {
    const store = useLayoutStore()
    store.navPosition = 'auto'
    expect(store.effectivePosition(500)).toBe('top')
  })

  it('uses explicit position when not auto', () => {
    const store = useLayoutStore()
    store.navPosition = 'bottom'
    expect(store.effectivePosition(1024)).toBe('bottom')
    expect(store.effectivePosition(500)).toBe('bottom')
  })

  it('puts the page header in the top bar only on a narrow screen with the nav at the top', () => {
    const store = useLayoutStore()
    for (const position of ['auto', 'top'] as const) {
      store.navPosition = position
      expect(store.pageInBar(390)).toBe(true)
    }
    for (const position of ['bottom', 'left', 'right'] as const) {
      store.navPosition = position
      expect(store.pageInBar(390)).toBe(false)
    }
    store.navPosition = 'top'
    expect(store.pageInBar(1280)).toBe(false)
  })

  it('computes isVertical correctly', () => {
    const store = useLayoutStore()
    store.navPosition = 'left'
    expect(store.isVertical).toBe(true)
    store.navPosition = 'right'
    expect(store.isVertical).toBe(true)
    store.navPosition = 'top'
    expect(store.isVertical).toBe(false)
  })

  it('provides nav items', () => {
    const store = useLayoutStore()
    expect(store.navItems.length).toBeGreaterThan(0)
    expect(store.navItems[0]).toHaveProperty('label')
    expect(store.navItems[0]).toHaveProperty('icon')
    expect(store.navItems[0]).toHaveProperty('route')
  })

  it('lists Import right after Transactions', () => {
    const store = useLayoutStore()
    expect(store.navItems[0]?.route).toBe('/transactions')
    expect(store.navItems[1]).toEqual({ label: 'Import', icon: 'pi pi-download', route: '/import' })
  })

  describe('hydrate', () => {
    it('loads saved navPosition from repository', async () => {
      mockStore.set('layout.navPosition', 'right')
      const store = useLayoutStore()
      await store.hydrate()
      expect(store.navPosition).toBe('right')
    })

    it('loads saved collapseMode from repository', async () => {
      mockStore.set('layout.collapseMode', 'always-collapsed')
      const store = useLayoutStore()
      await store.hydrate()
      expect(store.collapseMode).toBe('always-collapsed')
    })

    it('keeps defaults when repository has no values', async () => {
      const store = useLayoutStore()
      await store.hydrate()
      expect(store.navPosition).toBe('auto')
      expect(store.collapseMode).toBe('opens-on-hover')
    })
  })

  describe('setNavPosition', () => {
    it('persists and updates navPosition', async () => {
      const store = useLayoutStore()
      await store.setNavPosition('bottom')
      expect(store.navPosition).toBe('bottom')
      expect(mockStore.get('layout.navPosition')).toBe('bottom')
    })
  })

  describe('tagRows', () => {
    it('defaults to detailed rows, loads the saved style and persists a new one', async () => {
      const store = useLayoutStore()
      expect(store.tagRows).toBe('detailed')
      mockStore.set('layout.tagRows', 'slim')
      await store.hydrate()
      expect(store.tagRows).toBe('slim')
      await store.setTagRows('detailed')
      expect(store.tagRows).toBe('detailed')
      expect(mockStore.get('layout.tagRows')).toBe('detailed')
    })
  })

  describe('transactionRows', () => {
    it('defaults to full rows, loads the saved style and persists a new one', async () => {
      const store = useLayoutStore()
      expect(store.transactionRows).toBe('full')
      mockStore.set('layout.transactionRows', 'compact')
      await store.hydrate()
      expect(store.transactionRows).toBe('compact')
      await store.setTransactionRows('full')
      expect(store.transactionRows).toBe('full')
      expect(mockStore.get('layout.transactionRows')).toBe('full')
    })

    it('reverts when the save fails', async () => {
      writeMode.value = 'fail'
      const store = useLayoutStore()
      await expect(store.setTransactionRows('compact')).rejects.toThrow('disk full')
      expect(store.transactionRows).toBe('full')
    })
  })

  describe('locationsView', () => {
    it('defaults to the list, loads the saved view and persists a new one', async () => {
      const store = useLayoutStore()
      expect(store.locationsView).toBe('list')
      mockStore.set('layout.locationsView', 'map')
      await store.hydrate()
      expect(store.locationsView).toBe('map')
      await store.setLocationsView('list')
      expect(store.locationsView).toBe('list')
      expect(mockStore.get('layout.locationsView')).toBe('list')
    })
  })

  describe('hideAmounts', () => {
    it('defaults to showing amounts, loads the saved choice and persists a new one', async () => {
      const store = useLayoutStore()
      expect(store.hideAmounts).toBe(false)
      mockStore.set('layout.hideAmounts', true)
      await store.hydrate()
      expect(store.hideAmounts).toBe(true)
      await store.setHideAmounts(false)
      expect(store.hideAmounts).toBe(false)
      expect(mockStore.get('layout.hideAmounts')).toBe(false)
    })

    it('reverts when the save fails', async () => {
      writeMode.value = 'fail'
      const store = useLayoutStore()
      await expect(store.setHideAmounts(true)).rejects.toThrow('disk full')
      expect(store.hideAmounts).toBe(false)
    })
  })

  describe('transactionsLaterOpen', () => {
    it('keeps the Later rows open or closed on this device', async () => {
      const store = useLayoutStore()
      expect(store.transactionsLaterOpen).toBe(false)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      mockStore.set('layout.transactionsLaterOpen', 'yes')
      await store.hydrate()
      expect(store.transactionsLaterOpen).toBe(false)
      expect(warn).toHaveBeenCalledOnce()
      warn.mockRestore()
      mockStore.set('layout.transactionsLaterOpen', true)
      await store.hydrate()
      expect(store.transactionsLaterOpen).toBe(true)

      await store.setTransactionsLaterOpen(false)
      expect(store.transactionsLaterOpen).toBe(false)
      expect(mockStore.get('layout.transactionsLaterOpen')).toBe(false)
      await store.setTransactionsLaterOpen(true)
      expect(store.transactionsLaterOpen).toBe(true)
      expect(mockStore.get('layout.transactionsLaterOpen')).toBe(true)

      // A failed save puts the old value back and says so.
      writeMode.value = 'fail'
      await expect(store.setTransactionsLaterOpen(false)).rejects.toThrow('disk full')
      expect(store.transactionsLaterOpen).toBe(true)
    })
  })

  describe('setCollapseMode', () => {
    it('persists and updates collapseMode', async () => {
      const store = useLayoutStore()
      await store.setCollapseMode('always-expanded')
      expect(store.collapseMode).toBe('always-expanded')
      expect(mockStore.get('layout.collapseMode')).toBe('always-expanded')
    })
  })

  describe('hydrate ignores invalid stored values (keeps the default)', () => {
    it.each([
      ['layout.navPosition', 'diagonal', 'navPosition', 'auto'],
      ['layout.collapseMode', 42, 'collapseMode', 'opens-on-hover'],
      ['layout.tagRows', 'chunky', 'tagRows', 'detailed'],
      ['layout.transactionRows', 'chunky', 'transactionRows', 'full'],
      ['layout.locationsView', 'globe', 'locationsView', 'list'],
      ['layout.isDark', 'yes', 'isDark', false],
      ['layout.hideAmounts', 1, 'hideAmounts', false],
      ['layout.transactionsLaterOpen', 'open', 'transactionsLaterOpen', false],
      ['layout.balanceRows', true, 'balanceRows', 'up-to-today'],
      ['layout.groupNeighbours', 'tomorrow', 'groupNeighbours', 'compact'],
      ['layout.themePreset', 'RemovedTheme', 'themePreset', 'Aura'],
    ] as const)('%s = %j', async (storageKey, stored, field, expected) => {
      mockStore.set(storageKey, stored)
      const store = useLayoutStore()
      await store.hydrate()
      expect(store[field]).toBe(expected)
    })
  })

  describe('visual settings are optimistic (applied immediately, reverted if the save fails)', () => {
    it('shows the new value before the save completes', () => {
      writeMode.value = 'hang'
      const store = useLayoutStore()
      void store.setNavPosition('top')
      expect(store.navPosition).toBe('top')
    })

    it('reverts the value and rethrows when the save fails', async () => {
      writeMode.value = 'fail'
      const store = useLayoutStore()
      await expect(store.setCollapseMode('always-expanded')).rejects.toThrow('disk full')
      expect(store.collapseMode).toBe('opens-on-hover')
    })

    it('reverts the dark-mode class too when the save fails', async () => {
      writeMode.value = 'fail'
      const store = useLayoutStore()
      await expect(store.setDarkMode(true)).rejects.toThrow()
      expect(store.isDark).toBe(false)
      expect(document.documentElement.classList.contains('dark')).toBe(false)
    })
  })
})
