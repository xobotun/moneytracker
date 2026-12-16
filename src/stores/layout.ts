import { type Ref, ref, computed } from 'vue'
import { defineStore } from 'pinia'
import { getSettingsRepository } from '@/db/init'
import type { BoundStyle } from '@/format/bound'
import {
  setDateTimeDisplay,
  type DateFormat,
  type ShortDateFormat,
  type TimeFormat,
} from '@/format/date'
import type { SettingsKey } from '@/db/SettingsKey'
import type { ShortId } from '@/db/shortId'
import type { Side } from '@/money/split'
import {
  LayoutKeys,
  isAmountKeyboard,
  isBalanceRows,
  isBudgetGaugeLook,
  isBudgetsPageView,
  isBudgetThresholds,
  isBoolean,
  isStringArray,
  isBoundStyle,
  isGroupNeighbours,
  isCollapseMode,
  isDateFormat,
  isShortDateFormat,
  isLastAccounts,
  isShortIdArray,
  isLocationsView,
  isNavPosition,
  isTagRowStyle,
  isTimeFormat,
  isThemePreset,
  isTransactionRowStyle,
  type AmountKeyboard,
  type BalanceRows,
  type BudgetGaugeLook,
  type BudgetsPageView,
  type GroupNeighbours,
  type LastAccounts,
  type NavPosition,
  type CollapseMode,
  type LocationsView,
  type TagRowStyle,
  type ThemePreset,
  type TransactionRowStyle,
} from './layout-types'

export {
  type AmountKeyboard,
  type BalanceRows,
  type BudgetGaugeLook,
  type BudgetsPageView,
  type GroupNeighbours,
  type LastAccounts,
  type NavPosition,
  type CollapseMode,
  type LocationsView,
  type TagRowStyle,
  type ThemePreset,
  type TransactionRowStyle,
} from './layout-types'

/**
 * Load a persisted value into a ref. Keeps the default when the key doesn't
 * exist or the stored value is not valid (stale or corrupt) — an unknown
 * theme name, for instance, would otherwise break app startup.
 */
async function hydrateRef<T>(
  key: SettingsKey<T>,
  target: Ref<T>,
  isValid: (value: unknown) => value is T,
): Promise<void> {
  const stored: unknown = await getSettingsRepository().get(key)
  if (stored === null) return
  if (isValid(stored)) target.value = stored
  else console.warn(`Ignoring invalid stored setting ${key.key}:`, stored)
}

/**
 * Optimistic save for visual settings: show the new value right away, then
 * persist; if persisting fails, put the old value back and rethrow so the UI
 * can say so. `apply` mirrors the value outside the store (e.g. a CSS class)
 * and is re-run with the old value on revert.
 *
 * Deliberately NOT the pattern for financial data, which stays write-through
 * (persist first, then update state).
 */
async function persistOptimistic<T>(
  key: SettingsKey<T>,
  target: Ref<T>,
  value: T,
  apply: (value: T) => void = () => {},
): Promise<void> {
  const previous = target.value
  target.value = value
  apply(value)
  try {
    await getSettingsRepository().set(key, value)
  } catch (e) {
    target.value = previous
    apply(previous)
    throw e
  }
}

function applyDarkClass(isDark: boolean): void {
  document.documentElement.classList.toggle('dark', isDark)
}

// Phone is below this width. Must equal Tailwind's `md` breakpoint (48rem): every class that tells
// phone from PC uses `md:`, so the nav and the pages switch at the same width.
export const MOBILE_BREAKPOINT = 768

export const useLayoutStore = defineStore('layout', () => {
  const navPosition = ref<NavPosition>('auto')
  const collapseMode = ref<CollapseMode>('opens-on-hover')
  const isDark = ref(false)
  const themePreset = ref<ThemePreset>('Aura')
  const tagRows = ref<TagRowStyle>('detailed')
  const locationsView = ref<LocationsView>('list')
  const transactionRows = ref<TransactionRowStyle>('full')
  /** Read-only amounts show a placeholder until tapped (MoneyText). */
  const hideAmounts = ref(false)
  /** The Transactions list's rows after today are unfolded under the Later bar. */
  const transactionsLaterOpen = ref(false)
  /** Time and date display (src/format/date.ts follows them); 'system' = the device's locale. */
  const timeFormat = ref<TimeFormat>('system')
  const dateFormat = ref<DateFormat>('system')
  /** Dates shown without a year: 'like-full' follows `dateFormat`. */
  const shortDateFormat = ref<ShortDateFormat>('like-full')
  /** Where a partly-known total's comparison sign goes (MoneyText). */
  const boundStyle = ref<BoundStyle>('at-least')
  /** Whether the balances shown count the rows dated after today (the accounts store's shownBalance). */
  const balanceRows = ref<BalanceRows>('up-to-today')
  /** Which row densities group neighbouring rows of the Transactions list (rowModel's groupsNeighbours). */
  const groupNeighbours = ref<GroupNeighbours>('compact')
  /** The transaction dialog's per-device memory (keys `transactions.*`). */
  const amountKeyboard = ref<AmountKeyboard>('number-pad')
  const lastAccounts = ref<LastAccounts>({ from: null, to: null })
  /** Import-result waiting lists folded on this device (see LayoutKeys.collapsedWaitingLists). */
  const collapsedWaitingLists = ref<string[]>([])
  /** Accounts-page blocks folded on this device (see LayoutKeys.collapsedAccountBlocks). */
  const collapsedAccountBlocks = ref<string[]>([])
  /** Tags-page branches and Budgets-page groups folded on this device. */
  const collapsedTagBranches = ref<string[]>([])
  const collapsedBudgetGroups = ref<string[]>([])
  const onJourney = ref(false)
  const offeredJourneys = ref<ShortId[]>([])
  /** Settings → Budgets (keys `budgets.*`): how gauges are drawn and where they turn amber. */
  const budgetListGauge = ref<BudgetGaugeLook>('bar')
  const budgetPageGauge = ref<BudgetGaugeLook>('dial')
  const budgetThresholds = ref<number[]>([0.8, 1])
  const budgetsPageView = ref<BudgetsPageView>('list')
  // In memory only, on purpose: the sidebar's temporary pin resets on reload (APP-01.5; Pavel, 2026-12-13, MTKR-199: "Yup, they are very transient.").
  const isTemporarilyToggled = ref(false)

  const navItems = ref([
    { label: 'Transactions', icon: 'pi pi-list', route: '/transactions' },
    { label: 'Import', icon: 'pi pi-download', route: '/import' },
    { label: 'Budgets', icon: 'pi pi-chart-pie', route: '/budgets' },
    { label: 'Accounts', icon: 'pi pi-wallet', route: '/accounts' },
    { label: 'Tags', icon: 'pi pi-tags', route: '/tags' },
  ])

  async function hydrate(): Promise<void> {
    await Promise.all([
      hydrateRef(LayoutKeys.navPosition, navPosition, isNavPosition),
      hydrateRef(LayoutKeys.collapseMode, collapseMode, isCollapseMode),
      hydrateRef(LayoutKeys.isDark, isDark, isBoolean),
      hydrateRef(LayoutKeys.themePreset, themePreset, isThemePreset),
      hydrateRef(LayoutKeys.tagRows, tagRows, isTagRowStyle),
      hydrateRef(LayoutKeys.locationsView, locationsView, isLocationsView),
      hydrateRef(LayoutKeys.transactionRows, transactionRows, isTransactionRowStyle),
      hydrateRef(LayoutKeys.hideAmounts, hideAmounts, isBoolean),
      hydrateRef(LayoutKeys.transactionsLaterOpen, transactionsLaterOpen, isBoolean),
      hydrateRef(LayoutKeys.timeFormat, timeFormat, isTimeFormat),
      hydrateRef(LayoutKeys.dateFormat, dateFormat, isDateFormat),
      hydrateRef(LayoutKeys.shortDateFormat, shortDateFormat, isShortDateFormat),
      hydrateRef(LayoutKeys.boundStyle, boundStyle, isBoundStyle),
      hydrateRef(LayoutKeys.balanceRows, balanceRows, isBalanceRows),
      hydrateRef(LayoutKeys.groupNeighbours, groupNeighbours, isGroupNeighbours),
      hydrateRef(LayoutKeys.amountKeyboard, amountKeyboard, isAmountKeyboard),
      hydrateRef(LayoutKeys.lastAccounts, lastAccounts, isLastAccounts),
      hydrateRef(LayoutKeys.collapsedAccountBlocks, collapsedAccountBlocks, isStringArray),
      hydrateRef(LayoutKeys.collapsedTagBranches, collapsedTagBranches, isStringArray),
      hydrateRef(LayoutKeys.collapsedBudgetGroups, collapsedBudgetGroups, isStringArray),
      hydrateRef(LayoutKeys.collapsedWaitingLists, collapsedWaitingLists, isStringArray),
      hydrateRef(LayoutKeys.onJourney, onJourney, isBoolean),
      hydrateRef(LayoutKeys.offeredJourneys, offeredJourneys, isShortIdArray),
      hydrateRef(LayoutKeys.budgetListGauge, budgetListGauge, isBudgetGaugeLook),
      hydrateRef(LayoutKeys.budgetPageGauge, budgetPageGauge, isBudgetGaugeLook),
      hydrateRef(LayoutKeys.budgetThresholds, budgetThresholds, isBudgetThresholds),
      hydrateRef(LayoutKeys.budgetsPageView, budgetsPageView, isBudgetsPageView),
    ])
    mirrorDateTimeDisplay()
  }

  function mirrorDateTimeDisplay(): void {
    setDateTimeDisplay({
      time: timeFormat.value,
      date: dateFormat.value,
      short: shortDateFormat.value,
    })
  }

  async function setTimeFormat(value: TimeFormat): Promise<void> {
    await persistOptimistic(LayoutKeys.timeFormat, timeFormat, value, () => mirrorDateTimeDisplay())
  }

  async function setDateFormat(value: DateFormat): Promise<void> {
    await persistOptimistic(LayoutKeys.dateFormat, dateFormat, value, () => mirrorDateTimeDisplay())
  }

  async function setShortDateFormat(value: ShortDateFormat): Promise<void> {
    await persistOptimistic(LayoutKeys.shortDateFormat, shortDateFormat, value, () =>
      mirrorDateTimeDisplay(),
    )
  }

  async function setBoundStyle(value: BoundStyle): Promise<void> {
    await persistOptimistic(LayoutKeys.boundStyle, boundStyle, value)
  }

  async function setBalanceRows(value: BalanceRows): Promise<void> {
    await persistOptimistic(LayoutKeys.balanceRows, balanceRows, value)
  }

  async function setGroupNeighbours(value: GroupNeighbours): Promise<void> {
    await persistOptimistic(LayoutKeys.groupNeighbours, groupNeighbours, value)
  }

  async function setAmountKeyboard(value: AmountKeyboard): Promise<void> {
    await persistOptimistic(LayoutKeys.amountKeyboard, amountKeyboard, value)
  }

  /** Remembers the accounts a transaction used; a side not given keeps what it had. */
  async function rememberAccounts(sides: Partial<Record<Side, ShortId>>): Promise<void> {
    await persistOptimistic(LayoutKeys.lastAccounts, lastAccounts, {
      from: sides.from ?? lastAccounts.value.from,
      to: sides.to ?? lastAccounts.value.to,
    })
  }

  /** Folds or unfolds one entry of a folded-list setting; saved at once, put back if saving fails. */
  async function toggleFolded(
    key: SettingsKey<string[]>,
    folded: Ref<string[]>,
    id: string,
  ): Promise<void> {
    await persistOptimistic(
      key,
      folded,
      folded.value.includes(id) ? folded.value.filter((x) => x !== id) : [...folded.value, id],
    )
  }

  /** Folds or unfolds one Accounts-page block. */
  const toggleAccountBlock = (blockKey: string) =>
    toggleFolded(LayoutKeys.collapsedAccountBlocks, collapsedAccountBlocks, blockKey)
  /** Folds or unfolds one import-result waiting list. */
  const toggleWaitingList = (listKey: string) =>
    toggleFolded(LayoutKeys.collapsedWaitingLists, collapsedWaitingLists, listKey)
  /** Folds or unfolds one parent tag on the Tags page. */
  const toggleTagBranch = (tagId: string) =>
    toggleFolded(LayoutKeys.collapsedTagBranches, collapsedTagBranches, tagId)
  /** Folds or unfolds one group on the Budgets page. */
  const toggleBudgetGroup = (groupId: string) =>
    toggleFolded(LayoutKeys.collapsedBudgetGroups, collapsedBudgetGroups, groupId)

  async function setOnJourney(on: boolean): Promise<void> {
    await persistOptimistic(LayoutKeys.onJourney, onJourney, on)
  }

  /** Notes that a journey has been offered to join; once is enough. */
  async function markJourneyOffered(id: ShortId): Promise<void> {
    if (offeredJourneys.value.includes(id)) return
    await persistOptimistic(LayoutKeys.offeredJourneys, offeredJourneys, [
      ...offeredJourneys.value,
      id,
    ])
  }

  async function setBudgetListGauge(value: BudgetGaugeLook): Promise<void> {
    await persistOptimistic(LayoutKeys.budgetListGauge, budgetListGauge, value)
  }

  async function setBudgetPageGauge(value: BudgetGaugeLook): Promise<void> {
    await persistOptimistic(LayoutKeys.budgetPageGauge, budgetPageGauge, value)
  }

  /** `value` must pass `isBudgetThresholds` (`parseThresholds` gives such). */
  async function setBudgetThresholds(value: number[]): Promise<void> {
    await persistOptimistic(LayoutKeys.budgetThresholds, budgetThresholds, value)
  }

  async function setBudgetsPageView(value: BudgetsPageView): Promise<void> {
    await persistOptimistic(LayoutKeys.budgetsPageView, budgetsPageView, value)
  }

  async function setNavPosition(value: NavPosition): Promise<void> {
    await persistOptimistic(LayoutKeys.navPosition, navPosition, value)
  }

  async function setCollapseMode(value: CollapseMode): Promise<void> {
    await persistOptimistic(LayoutKeys.collapseMode, collapseMode, value)
  }

  async function setDarkMode(value: boolean): Promise<void> {
    await persistOptimistic(LayoutKeys.isDark, isDark, value, applyDarkClass)
  }

  async function setThemePreset(value: ThemePreset): Promise<void> {
    await persistOptimistic(LayoutKeys.themePreset, themePreset, value)
  }

  async function setTagRows(value: TagRowStyle): Promise<void> {
    await persistOptimistic(LayoutKeys.tagRows, tagRows, value)
  }

  async function setLocationsView(value: LocationsView): Promise<void> {
    await persistOptimistic(LayoutKeys.locationsView, locationsView, value)
  }

  async function setTransactionRows(value: TransactionRowStyle): Promise<void> {
    await persistOptimistic(LayoutKeys.transactionRows, transactionRows, value)
  }

  async function setHideAmounts(value: boolean): Promise<void> {
    await persistOptimistic(LayoutKeys.hideAmounts, hideAmounts, value)
  }

  async function setTransactionsLaterOpen(open: boolean): Promise<void> {
    await persistOptimistic(LayoutKeys.transactionsLaterOpen, transactionsLaterOpen, open)
  }

  function effectivePosition(windowWidth: number): Exclude<NavPosition, 'auto'> {
    if (navPosition.value !== 'auto') {
      return navPosition.value
    }
    return windowWidth >= MOBILE_BREAKPOINT ? 'left' : 'top'
  }

  /** The page puts its title and actions in the top bar: a narrow screen with the nav at the top. */
  function pageInBar(windowWidth: number): boolean {
    return effectivePosition(windowWidth) === 'top' && windowWidth < MOBILE_BREAKPOINT
  }

  const isVertical = computed(() => {
    return navPosition.value === 'left' || navPosition.value === 'right'
  })

  return {
    navPosition,
    collapseMode,
    isDark,
    themePreset,
    tagRows,
    locationsView,
    transactionRows,
    hideAmounts,
    transactionsLaterOpen,
    timeFormat,
    dateFormat,
    shortDateFormat,
    boundStyle,
    balanceRows,
    groupNeighbours,
    amountKeyboard,
    lastAccounts,
    collapsedAccountBlocks,
    collapsedTagBranches,
    collapsedBudgetGroups,
    collapsedWaitingLists,
    toggleWaitingList,
    onJourney,
    offeredJourneys,
    budgetListGauge,
    budgetPageGauge,
    budgetThresholds,
    budgetsPageView,
    isTemporarilyToggled,
    navItems,
    hydrate,
    setNavPosition,
    setCollapseMode,
    setDarkMode,
    setThemePreset,
    setTagRows,
    setLocationsView,
    setTransactionRows,
    setHideAmounts,
    setTransactionsLaterOpen,
    setTimeFormat,
    setDateFormat,
    setShortDateFormat,
    setBoundStyle,
    setBalanceRows,
    setGroupNeighbours,
    setAmountKeyboard,
    rememberAccounts,
    toggleAccountBlock,
    toggleTagBranch,
    toggleBudgetGroup,
    setOnJourney,
    markJourneyOffered,
    setBudgetListGauge,
    setBudgetPageGauge,
    setBudgetThresholds,
    setBudgetsPageView,
    effectivePosition,
    pageInBar,
    isVertical,
  }
})
