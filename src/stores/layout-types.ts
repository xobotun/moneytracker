import type { Preset } from '@primeuix/themes/types'
import Aura from '@primevue/themes/aura'
import Material from '@primevue/themes/material'
import Lara from '@primevue/themes/lara'
import Nora from '@primevue/themes/nora'
import { settingsKey } from '@/db/SettingsKey'
import { isShortId, type ShortId } from '@/db/shortId'
import { BOUND_STYLES, type BoundStyle } from '@/format/bound'
import {
  DATE_FORMATS,
  SHORT_DATE_FORMATS,
  TIME_FORMATS,
  type DateFormat,
  type ShortDateFormat,
  type TimeFormat,
} from '@/format/date'

// --- Domain types ---

export const NAV_POSITIONS = ['auto', 'top', 'bottom', 'left', 'right'] as const
export const COLLAPSE_MODES = ['always-collapsed', 'opens-on-hover', 'always-expanded'] as const
/** How the Tags page lists tags: one slim line each, or every detail over a few lines. */
export const TAG_ROW_STYLES = ['slim', 'detailed'] as const
/** How the Tags page shows locations: the tree list, or a map of every placed one. */
export const LOCATIONS_VIEWS = ['list', 'map'] as const
/** How the Transactions page lists transactions: every detail over a few lines, or one line each. */
export const TRANSACTION_ROW_STYLES = ['full', 'compact'] as const
/**
 * Which rows an account's balance counts where the app shows it (the Accounts page, "balance now"):
 * those up to today, or every row, the ones dated after today included. The cached balance counts
 * every row either way.
 */
export const BALANCE_ROWS = ['up-to-today', 'including-later'] as const

/**
 * Which rows of the Transactions list group with the row above (same day, same category and tags,
 * a description): both kinds, only compact rows (the default), only full rows, or none.
 */
export const GROUP_NEIGHBOURS = ['always', 'compact', 'full', 'never'] as const

/** How the Budgets page shows its budgets: as rows, as a month calendar of their periods, or as dials, a gauge for each in its group. */
export const BUDGETS_PAGE_VIEWS = ['list', 'calendar', 'dials'] as const

/** The keyboard a phone opens for an amount: the number pad, or the full one (a pad may lack the comma). */
export const AMOUNT_KEYBOARDS = ['number-pad', 'full'] as const

/** How a budget's gauge is drawn (Settings → Budgets, design §10.6): a bar or a dial. */
export const BUDGET_GAUGE_LOOKS = ['bar', 'dial'] as const

/**
 * The budget warning thresholds a device keeps (design §10.6): 1 to 5
 * fractions of the limit (0.8 = 80 %), strictly ascending, each from 1 % to
 * 1000 %. A gauge turns amber from the first.
 */
export const BUDGET_THRESHOLD_COUNT = { min: 1, max: 5 } as const
export const BUDGET_THRESHOLD_RANGE = { min: 0.01, max: 10 } as const

/** The accounts the transaction dialog last used, per side; null = none yet. */
export interface LastAccounts {
  from: ShortId | null
  to: ShortId | null
}

export type AmountKeyboard = (typeof AMOUNT_KEYBOARDS)[number]
export type BudgetGaugeLook = (typeof BUDGET_GAUGE_LOOKS)[number]
export type BudgetsPageView = (typeof BUDGETS_PAGE_VIEWS)[number]
export type NavPosition = (typeof NAV_POSITIONS)[number]
export type CollapseMode = (typeof COLLAPSE_MODES)[number]
export type TagRowStyle = (typeof TAG_ROW_STYLES)[number]
export type LocationsView = (typeof LOCATIONS_VIEWS)[number]
export type TransactionRowStyle = (typeof TRANSACTION_ROW_STYLES)[number]
export type BalanceRows = (typeof BALANCE_ROWS)[number]
export type GroupNeighbours = (typeof GROUP_NEIGHBOURS)[number]
export type ThemePreset = 'Aura' | 'Material' | 'Lara' | 'Nora'

// --- Typed settings keys ---

export const LayoutKeys = {
  navPosition: settingsKey<NavPosition>('layout.navPosition'),
  collapseMode: settingsKey<CollapseMode>('layout.collapseMode'),
  isDark: settingsKey<boolean>('layout.isDark'),
  themePreset: settingsKey<ThemePreset>('layout.themePreset'),
  tagRows: settingsKey<TagRowStyle>('layout.tagRows'),
  locationsView: settingsKey<LocationsView>('layout.locationsView'),
  transactionRows: settingsKey<TransactionRowStyle>('layout.transactionRows'),
  /** Amounts show as a placeholder until tapped, for using the app where others can see. */
  hideAmounts: settingsKey<boolean>('layout.hideAmounts'),
  /** The Transactions list shows its rows dated after today, or keeps them folded in the Later bar. */
  transactionsLaterOpen: settingsKey<boolean>('layout.transactionsLaterOpen'),
  /** Accounts-page blocks folded on this device: group ids, and `currency:<code>` in "Show by currency". */
  collapsedAccountBlocks: settingsKey<string[]>('accounts.collapsedBlocks'),
  /** Tags-page parent tags folded on this device (tag ids; ids are unique across the five kinds). */
  collapsedTagBranches: settingsKey<string[]>('tags.collapsedBranches'),
  /** Budgets-page groups folded on this device (group ids). */
  collapsedBudgetGroups: settingsKey<string[]>('budgets.collapsedGroups'),
  /** Import-result "Lines still waiting" lists folded on this device, by their accounts (`waiting:<ids>`). */
  collapsedWaitingLists: settingsKey<string[]>('import.collapsedWaitingLists'),
  /** The clock rows and times show: the system's, 24-hour or 12-hour. */
  timeFormat: settingsKey<TimeFormat>('layout.timeFormat'),
  /** The order and shape of dates: the system's, ISO 8601, day first or month first. */
  dateFormat: settingsKey<DateFormat>('layout.dateFormat'),
  /** The shape of dates shown without a year ("12 Nov"): like the full date format, or its own. */
  shortDateFormat: settingsKey<ShortDateFormat>('layout.shortDateFormat'),
  /** Where the comparison sign of a partly-known total goes (src/format/bound.ts). */
  boundStyle: settingsKey<BoundStyle>('layout.boundStyle'),
  /** Whether the balances shown count the rows dated after today. */
  balanceRows: settingsKey<BalanceRows>('layout.balanceRows'),
  /** Which row densities group neighbouring rows of the Transactions list. */
  groupNeighbours: settingsKey<GroupNeighbours>('layout.groupNeighbours'),
  /** The keyboard a phone opens for the transaction dialog's amounts. */
  amountKeyboard: settingsKey<AmountKeyboard>('transactions.amountKeyboard'),
  /** The accounts the dialog last used, to start the next one with. */
  lastAccounts: settingsKey<LastAccounts>('transactions.lastAccounts'),
  /** The dialog's "On this journey on this device" switch. */
  onJourney: settingsKey<boolean>('transactions.onJourney'),
  /** Journeys the dialog has already offered to join, so each is offered once. */
  offeredJourneys: settingsKey<ShortId[]>('transactions.offeredJourneys'),
  /** How the Budgets page and pickers draw gauges: bars (default) or dials. */
  budgetListGauge: settingsKey<BudgetGaugeLook>('budgets.listGauge'),
  /** How a budget's own page draws its gauge: a dial (default) or a bar. */
  budgetPageGauge: settingsKey<BudgetGaugeLook>('budgets.pageGauge'),
  /** The warning thresholds, fractions of the limit: [0.8, 1] by default. */
  budgetThresholds: settingsKey<number[]>('budgets.thresholds'),
  /** How the Budgets page shows its budgets: 'list' by default. */
  budgetsPageView: settingsKey<BudgetsPageView>('budgets.pageView'),
}

// --- Theme presets map (used by bootstrap + settings UI) ---

export const themePresets: Record<ThemePreset, Preset> = {
  Aura: Aura as Preset,
  Material: Material as Preset,
  Lara: Lara as Preset,
  Nora: Nora as Preset,
}

// --- Validators for values read back from storage ---
// A stored value can be stale (e.g. a theme removed in a later build) or
// corrupt; hydration keeps the default instead of trusting it.

export function isNavPosition(value: unknown): value is NavPosition {
  return (NAV_POSITIONS as readonly unknown[]).includes(value)
}

export function isCollapseMode(value: unknown): value is CollapseMode {
  return (COLLAPSE_MODES as readonly unknown[]).includes(value)
}

export function isTagRowStyle(value: unknown): value is TagRowStyle {
  return (TAG_ROW_STYLES as readonly unknown[]).includes(value)
}

export function isLocationsView(value: unknown): value is LocationsView {
  return (LOCATIONS_VIEWS as readonly unknown[]).includes(value)
}

export function isTransactionRowStyle(value: unknown): value is TransactionRowStyle {
  return (TRANSACTION_ROW_STYLES as readonly unknown[]).includes(value)
}

export function isTimeFormat(value: unknown): value is TimeFormat {
  return (TIME_FORMATS as readonly unknown[]).includes(value)
}

export function isDateFormat(value: unknown): value is DateFormat {
  return (DATE_FORMATS as readonly unknown[]).includes(value)
}

export function isShortDateFormat(value: unknown): value is ShortDateFormat {
  return (SHORT_DATE_FORMATS as readonly unknown[]).includes(value)
}

export function isBoundStyle(value: unknown): value is BoundStyle {
  return (BOUND_STYLES as readonly unknown[]).includes(value)
}

export function isBalanceRows(value: unknown): value is BalanceRows {
  return (BALANCE_ROWS as readonly unknown[]).includes(value)
}

export function isGroupNeighbours(value: unknown): value is GroupNeighbours {
  return (GROUP_NEIGHBOURS as readonly unknown[]).includes(value)
}

export function isAmountKeyboard(value: unknown): value is AmountKeyboard {
  return (AMOUNT_KEYBOARDS as readonly unknown[]).includes(value)
}

export function isBudgetGaugeLook(value: unknown): value is BudgetGaugeLook {
  return (BUDGET_GAUGE_LOOKS as readonly unknown[]).includes(value)
}

export function isBudgetsPageView(value: unknown): value is BudgetsPageView {
  return (BUDGETS_PAGE_VIEWS as readonly unknown[]).includes(value)
}

/** 1 to 5 finite numbers, strictly ascending, each from 0.01 to 10 (1 % to 1000 %). */
export function isBudgetThresholds(value: unknown): value is number[] {
  if (!Array.isArray(value)) return false
  if (value.length < BUDGET_THRESHOLD_COUNT.min || value.length > BUDGET_THRESHOLD_COUNT.max) {
    return false
  }
  return value.every(
    (t, i) =>
      typeof t === 'number' &&
      Number.isFinite(t) &&
      t >= BUDGET_THRESHOLD_RANGE.min &&
      t <= BUDGET_THRESHOLD_RANGE.max &&
      (i === 0 || t > (value[i - 1] as number)),
  )
}

export function isLastAccounts(value: unknown): value is LastAccounts {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const keys = Object.keys(value)
  if (keys.length !== 2 || !keys.includes('from') || !keys.includes('to')) return false
  const { from, to } = value as Record<string, unknown>
  return (from === null || isShortId(from)) && (to === null || isShortId(to))
}

export function isShortIdArray(value: unknown): value is ShortId[] {
  return Array.isArray(value) && value.every(isShortId)
}

export function isThemePreset(value: unknown): value is ThemePreset {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(themePresets, value)
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean'
}
