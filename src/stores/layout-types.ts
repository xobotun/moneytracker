import type { Preset } from '@primeuix/themes/types'
import Aura from '@primevue/themes/aura'
import Material from '@primevue/themes/material'
import Lara from '@primevue/themes/lara'
import Nora from '@primevue/themes/nora'
import { settingsKey } from '@/db/SettingsKey'
import { BOUND_STYLES, type BoundStyle } from '@/format/bound'
import { DATE_FORMATS, TIME_FORMATS, type DateFormat, type TimeFormat } from '@/format/date'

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
  /** The clock rows and times show: the system's, 24-hour or 12-hour. */
  timeFormat: settingsKey<TimeFormat>('layout.timeFormat'),
  /** The order and shape of dates: the system's, ISO 8601, day first or month first. */
  dateFormat: settingsKey<DateFormat>('layout.dateFormat'),
  /** Where the comparison sign of a partly-known total goes (src/format/bound.ts). */
  boundStyle: settingsKey<BoundStyle>('layout.boundStyle'),
  /** Whether the balances shown count the rows dated after today. */
  balanceRows: settingsKey<BalanceRows>('layout.balanceRows'),
  /** Which row densities group neighbouring rows of the Transactions list. */
  groupNeighbours: settingsKey<GroupNeighbours>('layout.groupNeighbours'),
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

export function isBoundStyle(value: unknown): value is BoundStyle {
  return (BOUND_STYLES as readonly unknown[]).includes(value)
}

export function isBalanceRows(value: unknown): value is BalanceRows {
  return (BALANCE_ROWS as readonly unknown[]).includes(value)
}

export function isGroupNeighbours(value: unknown): value is GroupNeighbours {
  return (GROUP_NEIGHBOURS as readonly unknown[]).includes(value)
}

export function isThemePreset(value: unknown): value is ThemePreset {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(themePresets, value)
}

export function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean'
}
